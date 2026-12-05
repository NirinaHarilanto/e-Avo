import { requireAdmin, AdminAuthError } from '../_lib/adminAuth.js'
import {
  creerEvenementVisio,
  integrationDeLEtablissement,
  integrationDetentriceDeLEvenement,
  integrationHoteReunion,
  noterErreurHote,
  supprimerEvenement,
  type HoteReunion,
} from '../_lib/google.js'
import { emailsParticipants, messageErreur } from '../_lib/creerSeance.js'

export const config = { runtime: 'edge' }

interface Corps {
  sessionId?: string
  /* `etablissement` force l'hôte sur le compte de l'établissement au lieu du professeur de la
     séance. SECOURS DE QUOTA, et rien d'autre : le quota d'écriture Calendar est journalier et
     PAR COMPTE, donc celui de l'établissement reste disponible quand celui d'un professeur est
     épuisé. Demandé par le client le 2026-12-05 pour deux cours du jour, dont le compte hôte
     refusait toute création depuis la veille — sans quoi ils se donnaient sur un lien Jitsi,
     contre la règle d'or.
     Ce que ça change, et qu'il faut dire à l'admin : la réunion s'affiche dans l'agenda Gmail de
     l'établissement et c'est son nom qui apparaît comme organisateur, le professeur n'étant plus
     qu'invité (voir reference_organisateur_visio_non_modifiable). C'est l'inverse de 0107, donc
     un choix explicite, jamais un repli silencieux. */
  organisateur?: 'professeur' | 'etablissement'
}

// Rattrapage : crée (ou recrée) le lien Google Meet d'une séance déjà planifiée. Sert aux
// séances créées AVANT la connexion du compte Google — elles portent encore le lien interne —
// et aux rares cas où Google a refusé la création au moment de la planification (l'incident est
// alors visible dans les paramètres). Contrairement à la création de séance, l'erreur remonte
// ici à l'écran : l'admin a cliqué exprès sur ce bouton, il doit savoir si ça a marché.
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const { serviceClient, etablissementId } = await requireAdmin(request)
    const body = (await request.json()) as Corps
    if (!body.sessionId) {
      return Response.json({ error: 'Champs requis manquants.' }, { status: 400 })
    }

    const { data: session } = await serviceClient
      .from('sessions')
      .select('id, teacher_id, debut, duree_minutes, statut, etablissement_id, type, cohort_class_id')
      .eq('id', body.sessionId)
      .single()
    if (!session || session.etablissement_id !== etablissementId) {
      return Response.json({ error: 'Séance introuvable.' }, { status: 404 })
    }
    if (session.statut !== 'planifiee') {
      return Response.json({ error: 'Seule une séance encore planifiée peut recevoir un lien.' }, { status: 409 })
    }

    /* Hôte = le professeur de la séance dès qu'il a connecté son compte (0107), même si c'est
       l'admin qui déclenche ce rattrapage : le lien doit venir du compte qui donnera le cours.
       Sauf demande explicite de l'admin de passer par l'établissement — voir `organisateur`. */
    const parLEtablissement = body.organisateur === 'etablissement'
    const hote: HoteReunion | null = parLEtablissement
      ? await integrationDeLEtablissement(serviceClient, etablissementId)
          .then((etab) =>
            etab
              ? ({
                  type: 'etablissement',
                  etablissementId: etab.etablissementId,
                  accessToken: etab.accessToken,
                  googleEmail: etab.googleEmail,
                } satisfies HoteReunion)
              : null,
          )
          .catch(() => null)
      : await integrationHoteReunion(serviceClient, {
          organisateurId: session.teacher_id,
          etablissementId,
        })
    if (!hote) {
      return Response.json(
        {
          error: parLEtablissement
            ? "Le compte Google de l'établissement n'est pas connecté. Connectez-le dans Paramètres pour générer le lien depuis ce compte."
            : "Aucun compte Google n'est connecté. Connectez celui de l'établissement dans Paramètres, ou demandez au professeur de connecter le sien, pour générer de vrais liens Meet.",
        },
        { status: 409 },
      )
    }

    const { data: inscriptions } = await serviceClient
      .from('session_enrollments')
      .select('student_id')
      .eq('session_id', session.id)
    const studentIds = (inscriptions ?? []).map((i) => i.student_id)

    /* Événement déjà en place, relu AVANT d'en créer un nouveau : l'upsert plus bas écrase son
       identifiant, après quoi plus rien ne permettrait de le retrouver chez Google. Sans cette
       lecture, chaque clic de rattrapage laissait un événement orphelin de plus dans l'agenda,
       affiché en double à côté de la séance (signalé par le client le 2026-10-11). */
    const { data: visioExistante } = await serviceClient
      .from('video_sessions')
      .select('google_event_id, organisateur_email')
      .eq('session_id', session.id)
      .maybeSingle()

    try {
      const participants = await emailsParticipants(serviceClient, session.teacher_id, studentIds, session)
      const { eventId, lienVisio, fournisseur } = await creerEvenementVisio(hote, {
        titre: participants.titreCours,
        description: 'Cours planifié depuis Hari Online Club.',
        debut: session.debut,
        dureeMinutes: session.duree_minutes,
        // L'organisateur n'a pas à s'inviter lui-même — voir creerVisioconference.
        emailsInvites: participants.emails.filter((email) => email !== hote.googleEmail),
        /* Même règle d'or qu'à la création d'une séance : Meet pour l'individuel et le duo,
           Jitsi pour le collectif. Voir FournisseurVisio. */
        fournisseur: session.type === 'collectif' ? 'jitsi' : 'google_meet',
      })

      // upsert plutôt qu'insert : la séance a déjà une ligne visio (lien interne) dans
      // l'immense majorité des cas, c'est précisément celle qu'on remplace.
      const { error } = await serviceClient.from('video_sessions').upsert(
        {
          session_id: session.id,
          provider: fournisseur,
          room_ref: lienVisio,
          statut: 'planifiee',
          google_event_id: eventId,
          organisateur_email: hote.googleEmail,
        },
        { onConflict: 'session_id' },
      )
      if (error) {
        return Response.json({ error: error.message }, { status: 500 })
      }

      /* Trois comptes sont tentés : l'ancien événement a pu être posé par l'établissement (avant
         0107), par le professeur lui-même, ou — si la séance a changé de professeur — par le
         PRÉCÉDENT, que seul `organisateur_email` désigne. Chaque jeton n'ouvre que son propre
         agenda, donc aucune suppression ne peut atteindre celui d'un tiers, et une tentative sur
         le mauvais compte ne fait rien. Sans le troisième, chaque rattrapage laissait un cours
         fantôme de plus chez l'ancien professeur — voir nettoyer-evenements-fantomes.ts.
         Best effort, après l'écriture en base : le lien est généré, c'est l'essentiel. */
      if (visioExistante?.google_event_id && visioExistante.google_event_id !== eventId) {
        const etablissement = await integrationDeLEtablissement(serviceClient, etablissementId).catch(() => null)
        const detenteur = await integrationDetentriceDeLEvenement(
          serviceClient,
          visioExistante.organisateur_email,
          etablissementId,
        ).catch(() => null)
        const parAdresse = new Map(
          [hote, ...(etablissement ? [etablissement] : []), ...(detenteur ? [detenteur] : [])].map((c) => [
            c.googleEmail,
            c,
          ]),
        )
        await Promise.all(
          [...parAdresse.values()].map((compte) =>
            supprimerEvenement(compte, visioExistante.google_event_id!).catch(() => {}),
          ),
        )
      }

      await noterErreurHote(serviceClient, hote, null)
      return Response.json({ lienMeet: lienVisio })
    } catch (error) {
      await noterErreurHote(serviceClient, hote, messageErreur(error))
      return Response.json({ error: messageErreur(error) }, { status: 502 })
    }
  } catch (error) {
    if (error instanceof AdminAuthError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    return Response.json({ error: 'Erreur interne.' }, { status: 500 })
  }
}
