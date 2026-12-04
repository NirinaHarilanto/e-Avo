import { requireAdmin, AdminAuthError } from '../_lib/adminAuth.js'
import { creerNotification } from '../_lib/notifications.js'
import { envoyerDepuisModele } from '../_lib/templatesEmail.js'
import { LIBELLE_JALON } from '../../src/lib/jalonsParcours.js'
import { lireToutesLesLignes, selectionParLots } from '../../src/lib/requetesParLots.js'

export const config = { runtime: 'edge' }

/* Domaine canonique servi, le même que `api/auth/mot-de-passe-oublie.ts` : un lien relatif ne
   veut rien dire dans un e-mail. */
const ORIGINE = 'https://www.harionlineclub.app'
/* « 5.1 Recueil de satisfaction » (0091). Le modèle existait depuis l'origine et n'était appelé
   par AUCUN code : c'est cette route qui lui donne enfin un déclencheur. */
const MODELE = '5.1'

interface Corps {
  teacherId?: string
  studentIds?: string[]
}

/* Un NOMBRE nu, sans unité : le modèle 5.1 écrit lui-même « heures » juste après la variable
   (« Vous avez déjà suivi {{heures_suivies}} heures de formation »). `formaterHeures` y poserait
   « 12h heures ». Virgule décimale, et pas de « ,0 » inutile. */
function nombreDHeures(heures: number): string {
  const arrondi = Math.round(heures * 10) / 10
  return (Number.isInteger(arrondi) ? String(arrondi) : arrondi.toFixed(1)).replace('.', ',')
}

interface Resultat {
  studentId: string
  nom: string
  /* L'enquête elle-même : c'est ELLE qui compte, l'e-mail n'en est que le facteur. */
  enquetePosee: boolean
  emailEnvoye: boolean
  /* Pourquoi l'e-mail n'est pas parti, quand il n'est pas parti — jamais un silence. */
  raison?: string
}

/**
 * Envoie une enquête de satisfaction à un ou plusieurs élèves d'un professeur — demande client du
 * 2026-12-04 : « dans le même pop-up, on devrait pouvoir envoyer une enquête de satisfaction à un
 * ou plusieurs étudiants du professeur ».
 *
 * Jusqu'ici une enquête ne naissait que d'un seuil franchi (0130) : la moitié du forfait, puis
 * trois heures de la fin. L'administration ne pouvait pas en demander une.
 *
 * C'est la MÊME enquête, posée dans la MÊME table : la pop-up de l'élève s'ouvre à sa prochaine
 * connexion sans une ligne de code de plus (EnqueteParcours.tsx), et sa réponse alimente le même
 * disque de satisfaction. Seul le motif change — `jalon = 'ponctuel'` (0179).
 *
 * DEUX CANAUX, et ils ne se remplacent pas (voir la notification interne et l'e-mail plus bas) :
 * la notification est ce qui permet à l'élève de revenir à une enquête qu'il a refermée, l'e-mail
 * est ce qui le ramène dans l'application. L'échec de l'un ne doit jamais annuler l'autre, ni
 * empêcher l'enquête d'exister.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const { serviceClient, etablissementId, profileId } = await requireAdmin(request)
    const corps = (await request.json()) as Corps
    const studentIds = [...new Set((corps.studentIds ?? []).filter(Boolean))]
    if (!corps.teacherId || studentIds.length === 0) {
      return Response.json({ error: 'teacherId et au moins un étudiant sont requis.' }, { status: 400 })
    }

    const { data: professeur } = await serviceClient
      .from('profiles')
      .select('id, prenom, nom, status, etablissement_id')
      .eq('id', corps.teacherId)
      .maybeSingle()
    if (!professeur || professeur.etablissement_id !== etablissementId || professeur.status === 'suspended') {
      return Response.json({ error: 'Professeur introuvable pour cet établissement.' }, { status: 404 })
    }
    const nomProfesseur = [professeur.prenom, professeur.nom].filter(Boolean).join(' ') || 'votre formateur'

    /* L'ÉLÈVE DOIT ÊTRE CELUI DE CE PROFESSEUR, vérifié ici et pas seulement à l'écran : l'enquête
       demande un avis SUR quelqu'un, et `teacher_id` est figé sur la ligne. Une liste d'identifiants
       forgée ne doit pas pouvoir faire noter un professeur par un élève qu'il n'a jamais eu.
       `teacher_assignments` est la même source que « Mes étudiants » et que la fiche admin —
       le collectif y entre par le trigger de 0075. */
    const { data: affectations } = await serviceClient
      .from('teacher_assignments')
      .select('student_id')
      .eq('teacher_id', corps.teacherId)
      .is('date_fin', null)
      .in('student_id', studentIds)
    const autorises = new Set((affectations ?? []).map((a) => a.student_id))

    const { data: eleves } = await serviceClient
      .from('profiles')
      .select('id, prenom, nom, email, status')
      .in('id', studentIds)

    /* Heures réellement suivies AVEC CE PROFESSEUR — le même calcul que la fiche du professeur
       côté admin (useProfesseurDetailAdmin) : les séances terminées qu'il a données, et où
       l'élève était présent. L'e-mail 5.1 annonce ce nombre, il doit être celui que l'élève
       reconnaîtrait.
       Deux requêtes plutôt qu'un embed `sessions!inner` : PostgREST ne déclare pas cette relation
       dans les types du projet `api/`, et une jointure non résolue ne lève pas d'erreur — elle
       rend zéro ligne, donc « 0 heure » pour tout le monde, et l'e-mail ne partirait jamais.
       Pagination explicite : `sessions` dépassait 1300 lignes le 2026-12-04, et PostgREST
       s'arrête à 1000 sans le dire. */
    const { data: seancesTerminees } = await lireToutesLesLignes<{ id: string; duree_minutes: number | null }>(
      (debut, fin) =>
        serviceClient
          .from('sessions')
          .select('id, duree_minutes')
          .eq('teacher_id', corps.teacherId as string)
          .eq('statut', 'terminee')
          .order('id')
          .range(debut, fin),
    )
    const dureeParSeance = new Map(seancesTerminees.map((s) => [s.id, s.duree_minutes ?? 0]))

    /* Le filtre `.in()` sur les identifiants de séance part en lots : au-delà de quelques
       centaines d'UUID, l'URL dépasse ce que la passerelle accepte et la requête échoue en bloc. */
    const { data: inscriptions } = await selectionParLots<{ session_id: string; student_id: string }>(
      [...dureeParSeance.keys()],
      (lot) =>
        serviceClient
          .from('session_enrollments')
          .select('session_id, student_id')
          .eq('present', true)
          .in('student_id', studentIds)
          .in('session_id', lot),
    )

    const heuresParEleve = new Map<string, number>()
    for (const ligne of inscriptions) {
      const duree = dureeParSeance.get(ligne.session_id) ?? 0
      heuresParEleve.set(ligne.student_id, (heuresParEleve.get(ligne.student_id) ?? 0) + duree / 60)
    }

    const resultats: Resultat[] = []

    for (const studentId of studentIds) {
      const eleve = (eleves ?? []).find((e) => e.id === studentId)
      const nom = [eleve?.prenom, eleve?.nom].filter(Boolean).join(' ') || 'Étudiant'

      if (!eleve || eleve.status === 'suspended' || !autorises.has(studentId)) {
        resultats.push({
          studentId,
          nom,
          enquetePosee: false,
          emailEnvoye: false,
          raison: "Cet élève n'est pas rattaché à ce professeur.",
        })
        continue
      }

      /* `total_heures_reference` et `heures_consommees_au_declenchement` sont obligatoires en
         base. Pour une enquête ponctuelle, aucun seuil n'est en jeu : on y inscrit les heures
         suivies avec ce professeur, qui est l'information vraie dont on dispose, plutôt qu'un
         forfait auquel cette enquête ne se rapporte pas. */
      const heures = Math.round((heuresParEleve.get(studentId) ?? 0) * 100) / 100
      const { error: erreurJalon } = await serviceClient.from('jalons_parcours').insert({
        etablissement_id: etablissementId,
        student_id: studentId,
        jalon: 'ponctuel',
        total_heures_reference: heures,
        heures_consommees_au_declenchement: heures,
        /* Figé, comme pour les jalons automatiques : c'est ce professeur-là que l'avis évalue. */
        teacher_id: corps.teacherId,
        declenche_par: profileId,
      })
      if (erreurJalon) {
        resultats.push({ studentId, nom, enquetePosee: false, emailEnvoye: false, raison: erreurJalon.message })
        continue
      }

      /* Canal interne : la pop-up s'ouvre d'elle-même à la prochaine connexion, la notification
         est ce qui permet d'y revenir après l'avoir refermée. */
      await creerNotification(serviceClient, {
        etablissementId,
        destinataireProfileId: studentId,
        type: 'enquete_parcours',
        titre: 'Votre avis sur vos cours',
        message: `${LIBELLE_JALON.ponctuel} : dites-nous comment se passent vos cours avec ${nomProfesseur}. Quelques secondes suffisent.`,
        lien: '/mon-espace',
      }).catch(() => {})

      /* Canal e-mail. Le modèle 5.1 ouvre sur « Vous avez déjà suivi {{heures_suivies}} heures de
         formation avec {{nom_formateur}} : félicitations pour votre régularité ! » — une phrase
         qui devient absurde à zéro heure. On ne l'envoie donc pas dans ce cas, et on le DIT à
         l'administration plutôt que de la laisser croire qu'un courrier est parti.
         `lien_questionnaire` est fourni ici : la constante du même nom (`email_variables`) est
         vide en base, et le moteur de substitution vide silencieusement une variable non
         alimentée — l'e-mail serait parti en promettant un lien absent. */
      let emailEnvoye = false
      let raison: string | undefined
      if (!eleve.email) {
        raison = "Aucune adresse e-mail : l'enquête reste disponible dans son espace."
      } else if (heures <= 0) {
        raison = `Aucune heure encore suivie avec ${nomProfesseur} : l'enquête est posée, l'e-mail n'a pas été envoyé.`
      } else {
        const envoi = await envoyerDepuisModele(serviceClient, {
          etablissementId,
          reference: MODELE,
          destinataires: [eleve.email],
          valeurs: {
            prenom: eleve.prenom ?? nom,
            heures_suivies: nombreDHeures(heures),
            nom_formateur: nomProfesseur,
            lien_questionnaire: `${ORIGINE}/mon-espace`,
          },
        })
        emailEnvoye = envoi.envoye
        if (!envoi.envoye) raison = envoi.erreur ?? "L'e-mail n'a pas pu être envoyé."
      }

      resultats.push({ studentId, nom, enquetePosee: true, emailEnvoye, raison })
    }

    const posees = resultats.filter((r) => r.enquetePosee).length
    return Response.json({
      ok: posees > 0,
      posees,
      emails: resultats.filter((r) => r.emailEnvoye).length,
      resultats,
    })
  } catch (error) {
    if (error instanceof AdminAuthError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    return Response.json(
      { error: `Envoi impossible : ${error instanceof Error ? error.message : 'erreur inconnue'}` },
      { status: 500 },
    )
  }
}
