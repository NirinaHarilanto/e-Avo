import { useCallback, useEffect, useState } from 'react'
import { jetonAcces } from '../../lib/jetonAcces'
import { useSearchParams } from 'react-router-dom'
import { useProfileContext } from '../../context/ProfileContext'
import { supabase } from '../../lib/supabaseClient'
import type { Database } from '../../types/database.types'
import { Section } from '../ui/Section'
import { LigneInfo } from '../ui/Champ'
import { MessageErreur, MessageInfo, MessageSucces, EtatChargement } from '../ui/Etats'
import { boutonNeutreStyle, boutonPrimaireStyle, Bouton } from '../ui/Boutons'

type StatutGoogle = Database['public']['Views']['google_integration_statut']['Row']

/* Rapport d'intégrité des agendas Google — voir api/admin/verifier-agendas.ts, qui le produit en
   lecture seule. Demandé par le client le 2026-12-05, une professeure ayant perdu des
   événements. */
interface LigneAgenda {
  titre: string
  debut: string
  /* Seules les réunions à venir sont réparables : le réalignement ne reprend pas un cours déjà
     donné, et recréer son événement n'apprendrait rien à personne. */
  aVenir: boolean
  professeur: string | null
  detail?: string
}
interface RapportAgendas {
  comptes: { email: string; proprietaire: string; lisible: boolean; evenements: number; erreur: string | null }[]
  tousLisibles: boolean
  resume: {
    verifies: number
    intacts: number
    supprimes: number
    introuvables: number
    chezUnAutreCompte: number
    chezLAncienProfesseur: number
    sansEvenement: number
    orphelins: number
    aReparer: number
    /* Les cours fantômes À VENIR, seuls concernés par le nettoyage : l'historique d'un professeur
       lui appartient, même quand HOC ne le réclame plus. */
    fantomes: number
  }
  supprimes: LigneAgenda[]
  introuvables: LigneAgenda[]
  chezUnAutreCompte: LigneAgenda[]
  chezLAncienProfesseur: LigneAgenda[]
  sansEvenement: LigneAgenda[]
  orphelins: { titre: string; debut: string; compte: string; aVenir: boolean }[]
}

/* « 3 pour Faniry, 1 pour Ashley » : l'admin veut savoir QUI est touché, pas lire une liste de
   quarante lignes. Le détail complet reste dans la réponse de la route. */
function parProfesseur(lignes: LigneAgenda[]): string {
  const compte = new Map<string, number>()
  for (const l of lignes) {
    const nom = l.professeur ?? 'Administration'
    compte.set(nom, (compte.get(nom) ?? 0) + 1)
  }
  return [...compte]
    .sort((a, b) => b[1] - a[1])
    .map(([nom, n]) => `${n} pour ${nom}`)
    .join(', ')
}

/* Combien de professeurs DISTINCTS, et non combien de lignes : « ce professeur » au singulier
   quand les vingt-deux séances sont celles d'une seule personne. */
function nombreDeProfesseurs(lignes: LigneAgenda[]): number {
  return new Set(lignes.map((l) => l.professeur ?? 'Administration')).size
}

/* Connexion du compte Google de l'établissement.

   Il portait à l'origine l'agenda de TOUTES les séances. Depuis 0107 (2026-10-09), les cours
   partent du compte Google de chaque professeur — voir IntegrationGoogleCalendarPersonnel.tsx et
   AgendasProfesseursAdmin.tsx. Ce compte-ci garde les rendez-vous de l'administration (appels
   diagnostic, créneaux de test, événements d'agenda) et sert de repli pour les professeurs qui
   n'ont pas encore connecté le leur.

   Le jeton lui-même n'est jamais exposé ici : cette page lit une vue qui n'expose que l'e-mail
   connecté et la date (voir migration 0040). */
export function IntegrationGoogleMeet() {
  const { profile, session } = useProfileContext()
  const [parametresUrl, setParametresUrl] = useSearchParams()
  const [statut, setStatut] = useState<StatutGoogle | null>(null)
  const [loading, setLoading] = useState(true)
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [bascule, setBascule] = useState<{ enCours: boolean; resultat: string | null }>({ enCours: false, resultat: null })
  const [renommage, setRenommage] = useState<{ enCours: boolean; resultat: string | null }>({ enCours: false, resultat: null })
  const [verification, setVerification] = useState<{ enCours: boolean; rapport: RapportAgendas | null }>({
    enCours: false,
    rapport: null,
  })
  const [nettoyage, setNettoyage] = useState<{ enCours: boolean; resultat: string | null }>({
    enCours: false,
    resultat: null,
  })

  const retourGoogle = parametresUrl.get('google')
  const messageRetour = parametresUrl.get('message')

  const charger = useCallback(async () => {
    if (!profile) return
    const { data } = await supabase.from('google_integration_statut').select('*').maybeSingle()
    setStatut(data)
    setLoading(false)
  }, [profile])

  useEffect(() => {
    charger()
  }, [charger])

  /* Rattrapage des réunions à venir planifiées sous une règle antérieure : cours individuels
     restés sur Jitsi, réunions collectives restées sur Meet, réunions hébergées par
     l'établissement alors que leur professeur a désormais son propre compte (0107), ou liens
     pointant vers une instance Jitsi abandonnée. Déclenché à la main plutôt qu'automatiquement,
     parce que l'opération renvoie
     une invitation à jour à chaque participant concerné — ce n'est pas quelque chose qui doit
     partir sans que personne l'ait décidé. */
  /* Le serveur ne traite qu'une partie des réunions par appel, autant que sa durée d'exécution le
     permet, et dit combien il en reste (voir api/admin/realigner-visios.ts). L'écran enchaîne donc
     les appels jusqu'à épuisement en montrant l'avancement, plutôt que de laisser l'admin devant
     un bouton qui semble échouer alors que le travail progresse.
     Borne de sécurité sur le nombre de tours : si le serveur cessait de progresser, la boucle
     s'arrêterait d'elle-même au lieu de tourner indéfiniment. */
  async function realigner() {
    if (!session) return
    setBascule({ enCours: true, resultat: null })
    setErreur(null)

    let total = 0
    let versMeet = 0
    let versJitsi = 0
    let meetRefuse = 0
    let nonSync = 0
    let restant = 0
    /* Réunions que Google a refusé de déménager, quota du compte hôte épuisé. Elles gardent leur
       lien, donc rien ne change pour les participants — mais le travail reste à faire, et c'est
       une information, pas un détail à taire. */
    let bloquees = 0

    for (let tour = 0; tour < 60; tour += 1) {
      const reponse = await fetch('/api/admin/realigner-visios', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await jetonAcces()}` },
      }).catch(() => null)
      const corps = (await reponse?.json().catch(() => null)) as {
        error?: string
        basculees?: number
        versMeet?: number
        versJitsi?: number
        meetRefuse?: number
        restant?: number
        nonDeplacees?: { raison: string }[]
        rapport?: { calendrier: string; change: boolean }[]
      } | null

      if (!reponse?.ok) {
        setBascule({ enCours: false, resultat: null })
        setErreur(
          corps?.error ??
            (total > 0
              ? `${total} réunion(s) ont été mises à jour, puis la connexion a été interrompue. Relancez pour reprendre là où ça s’est arrêté.`
              : 'Le réalignement a échoué.'),
        )
        return
      }

      const traitees = corps?.basculees ?? 0
      total += traitees
      versMeet += corps?.versMeet ?? 0
      versJitsi += corps?.versJitsi ?? 0
      meetRefuse += corps?.meetRefuse ?? 0
      /* Seules les réunions dont le lien a VRAIMENT changé peuvent laisser des participants avec
         une ancienne adresse : une salle reprise telle quelle n'a personne à prévenir. */
      nonSync += (corps?.rapport ?? []).filter((r) => r.change && r.calendrier !== 'mis a jour').length
      bloquees += (corps?.nonDeplacees ?? []).length
      restant = corps?.restant ?? 0

      if (restant === 0) break
      /* Aucune progression alors qu'il reste du travail : inutile d'insister, chaque tour
         échouerait de la même façon. */
      if (traitees === 0) break
      setBascule({ enCours: true, resultat: `${total} réunion${total > 1 ? 's' : ''} traitée${total > 1 ? 's' : ''}, ${restant} restante${restant > 1 ? 's' : ''}…` })
    }

    const detail = [versMeet ? `${versMeet} vers Google Meet` : null, versJitsi ? `${versJitsi} vers Jitsi` : null].filter(Boolean).join(', ')
    setBascule({
      enCours: false,
      resultat:
        total === 0
          ? bloquees > 0
            ? `Aucun lien n’a pu être changé : Google a refusé ${bloquees > 1 ? `les ${bloquees} déplacements` : 'le déplacement'} demandé${bloquees > 1 ? 's' : ''}, le quota du compte hôte étant épuisé pour la journée. Les réunions gardent leur lien actuel, qui reste ouvrable — relancez ce bouton dans quelques heures.`
            : 'Toutes les réunions à venir utilisent déjà le bon service : rien à changer.'
          : `${total} réunion${total > 1 ? 's' : ''} mise${total > 1 ? 's' : ''} à jour (${detail}).` +
            (restant > 0 ? ` ${restant} n’${restant > 1 ? 'ont' : 'a'} pas pu être traitée${restant > 1 ? 's' : ''} : relancez le bouton.` : '') +
            (nonSync > 0
              ? ` ${nonSync} n’${nonSync > 1 ? 'ont' : 'a'} pas pu être mise${nonSync > 1 ? 's' : ''} à jour dans l’agenda Google : prévenez ces participants du nouveau lien.`
              : ' Les participants reçoivent l’invitation à jour par e-mail.') +
            /* Dire QUE le travail n'est pas fait, et non seulement ce qui a été fait : sans cette
               phrase, l'écran annonçait « 279 réunions mises à jour, 279 vers Jitsi » à un admin
               qui venait de demander Google Meet. Le quota Calendar de Google se recharge au bout
               de quelques heures ; les salles Jitsi en place restent ouvrables d'ici là. */
            (meetRefuse > 0
              ? ` ${meetRefuse} n’${meetRefuse > 1 ? 'ont' : 'a'} pas pu passer sur Google Meet : Google a refusé d’y attacher la visioconférence, en général parce que le quota du compte hôte est épuisé pour la journée. Elles gardent un lien Jitsi ouvrable — relancez ce bouton dans quelques heures.`
              : '') +
            /* Les réunions examinées que Google a refusé de déplacer. Distinctes de `meetRefuse` :
               ici le lien n'a pas bougé du tout, personne n'a été notifié, et le travail reste
               entier. Les taire ferait croire la bascule terminée alors qu'elle ne l'est pas. */
            (bloquees > 0
              ? ` ${bloquees} autre${bloquees > 1 ? 's' : ''} attend${bloquees > 1 ? 'ent' : ''} encore : Google a refusé de déplacer ${bloquees > 1 ? 'leurs événements' : 'son événement'} (quota du compte hôte épuisé pour la journée). ${bloquees > 1 ? 'Elles gardent leur lien' : 'Elle garde son lien'} actuel — relancez ce bouton demain.`
              : ''),
    })
  }

  /* DIAGNOSTIC, JAMAIS DE RÉPARATION : la route ne fait que lire les agendas et comparer. La
     remise en état passe par le bouton de réalignement ci-dessus, parce qu'elle renvoie une
     invitation à chaque participant concerné — ce n'est pas quelque chose qui doit partir comme
     effet de bord d'une vérification. */
  async function verifierAgendas() {
    if (!session) return
    setVerification({ enCours: true, rapport: null })
    setErreur(null)

    const reponse = await fetch('/api/admin/verifier-agendas', {
      headers: { Authorization: `Bearer ${await jetonAcces()}` },
    }).catch(() => null)
    const corps = (await reponse?.json().catch(() => null)) as (RapportAgendas & { error?: string }) | null

    if (!reponse?.ok || !corps || corps.error) {
      setVerification({ enCours: false, rapport: null })
      setErreur(corps?.error ?? 'La vérification des agendas a échoué.')
      return
    }
    setVerification({ enCours: false, rapport: corps })
  }

  /* RETIRE LES COURS FANTÔMES des agendas : les événements « HOC » à venir que plus aucune séance
     ne réclame. Geste séparé du réalignement, et séparé du diagnostic, parce qu'il SUPPRIME dans
     l'agenda personnel d'un professeur. La liste n'est pas celle affichée ici : la route la
     recalcule juste avant de supprimer, et refuse de toucher à quoi que ce soit si un seul agenda
     n'a pas pu être lu. */
  async function nettoyerFantomes() {
    if (!session) return
    setNettoyage({ enCours: true, resultat: null })
    setErreur(null)

    let supprimes = 0
    const parCompte = new Map<string, number>()
    const echecs: string[] = []

    /* Même boucle que le réalignement : la route travaille sur un budget de temps et dit combien
       de fantômes elle n'a pas eu le temps de traiter. Plafond de passages pour qu'un échec
       répété ne tourne pas indéfiniment. */
    for (let passage = 0; passage < 20; passage += 1) {
      const reponse = await fetch('/api/admin/nettoyer-evenements-fantomes', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await jetonAcces()}` },
      }).catch(() => null)
      const corps = (await reponse?.json().catch(() => null)) as
        | {
            error?: string
            supprimes?: { compte: string }[]
            echecs?: { compte: string; raison: string }[]
            restant?: number
          }
        | null

      if (!reponse?.ok || !corps || corps.error) {
        setNettoyage({ enCours: false, resultat: null })
        setErreur(corps?.error ?? 'Le nettoyage des agendas a échoué.')
        return
      }
      for (const s of corps.supprimes ?? []) {
        supprimes += 1
        parCompte.set(s.compte, (parCompte.get(s.compte) ?? 0) + 1)
      }
      for (const e of corps.echecs ?? []) echecs.push(`${e.compte} : ${e.raison}`)
      /* Rien supprimé et rien en attente : il n'y a plus de fantôme, ou aucun n'est accessible.
         Insister ferait boucler sur le même refus. */
      if (!corps.restant || (corps.supprimes ?? []).length === 0) break
    }

    const detail = [...parCompte].map(([compte, n]) => `${n} chez ${compte}`).join(', ')
    setNettoyage({
      enCours: false,
      resultat:
        supprimes === 0
          ? echecs.length > 0
            ? `Aucun cours fantôme retiré. ${echecs.slice(0, 3).join(' ; ')}`
            : 'Aucun cours fantôme à retirer : les agendas ne contiennent rien en trop.'
          : `${supprimes} cours fantôme${supprimes > 1 ? 's' : ''} retiré${supprimes > 1 ? 's' : ''} des agendas (${detail}).${
              echecs.length > 0 ? ` ${echecs.length} refus de Google : ${echecs.slice(0, 2).join(' ; ')}` : ''
            }`,
    })
    /* Le rapport affiché devient faux dès la première suppression : on le relit plutôt que de le
       laisser annoncer des fantômes qui n'existent plus. */
    await verifierAgendas()
  }

  async function connecter() {
    if (!session) return
    setEnCours(true)
    setErreur(null)
    const reponse = await fetch('/api/admin/google-oauth-demarrer', {
      method: 'POST',
      headers: { Authorization: `Bearer ${await jetonAcces()}` },
    })
    const corps = await reponse.json().catch(() => null)
    if (!reponse.ok || !corps?.url) {
      setEnCours(false)
      setErreur(corps?.error ?? 'Impossible de démarrer la connexion Google.')
      return
    }
    // Navigation plein écran plutôt qu'une fenêtre surgissante : Google refuse d'afficher son
    // écran de consentement dans une iframe, et les bloqueurs de pop-up cassent le parcours.
    window.location.href = corps.url
  }

  async function deconnecter() {
    if (!session) return
    setEnCours(true)
    setErreur(null)
    const reponse = await fetch('/api/admin/google-deconnecter', {
      method: 'POST',
      headers: { Authorization: `Bearer ${await jetonAcces()}` },
    })
    setEnCours(false)
    if (!reponse.ok) {
      const corps = await reponse.json().catch(() => null)
      setErreur(corps?.error ?? 'La déconnexion a échoué.')
      return
    }
    setStatut(null)
  }

  function effacerRetour() {
    parametresUrl.delete('google')
    parametresUrl.delete('message')
    setParametresUrl(parametresUrl, { replace: true })
  }

  if (loading) return <EtatChargement lignes={1} hauteur={180} />

  /* Google renvoie les permissions réellement cochées, pas celles demandées : un compte peut être
     branché sans que l'agenda ait été autorisé (voir migration 0106 et le garde-fou du callback).
     L'écran doit le dire, sans quoi l'admin cherche la panne ailleurs pendant des heures. */
  const permissionAgendaAccordee = (statut?.scope ?? '').includes('auth/calendar.events')

  /* Renomme les séances déjà inscrites dans les agendas au format demandé le 2026-11-04 :
     « HOC - <prénom> » ou « HOC - Cours co <niveau> ». Le changement du code ne vaut que pour les
     séances à naître ; celles de la semaine en cours gardent leur ancien titre jusqu'à ce qu'on
     les réécrive. Même boucle que le réalignement : le serveur traite ce qu'il peut par appel et
     dit combien il en reste. */
  async function renommer() {
    if (!session) return
    setRenommage({ enCours: true, resultat: null })
    setErreur(null)

    let renommees = 0
    let dejaBonnes = 0
    let restant = 0
    /* Curseur de reprise renvoyé par le serveur : sans lui, chaque tour repartait de la première
       séance et dépensait son budget à redemander à Google des titres déjà corrigés. */
    let apres: string | null = null
    let ignorer: string[] = []

    for (let tour = 0; tour < 60; tour += 1) {
      const reponse = await fetch('/api/admin/renommer-evenements-cours', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await jetonAcces()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(apres ? { apres, ignorer } : {}),
      }).catch(() => null)
      const corps = (await reponse?.json().catch(() => null)) as {
        error?: string
        renommees?: number
        dejaBonnes?: number
        restant?: number
        apres?: string | null
        ignorer?: string[]
      } | null

      if (!reponse?.ok) {
        setRenommage({ enCours: false, resultat: null })
        setErreur(corps?.error ?? 'Le renommage des séances a échoué.')
        return
      }

      const traitees = corps?.renommees ?? 0
      renommees += traitees
      dejaBonnes += corps?.dejaBonnes ?? 0
      restant = corps?.restant ?? 0
      apres = corps?.apres ?? null
      ignorer = corps?.ignorer ?? []

      if (restant === 0) break
      /* Le serveur n'a pas pu avancer d'une seule séance : relancer au même endroit tournerait
         en rond. */
      if (!apres) break
      /* Aucune progression alors qu'il reste du travail : chaque tour échouerait pareil. Les
         séances « déjà au bon titre » comptent comme une progression, sans quoi un second
         passage s'arrêterait au premier lot. */
      if (traitees === 0 && (corps?.dejaBonnes ?? 0) === 0) break
      setRenommage({ enCours: true, resultat: `${renommees} séance${renommees > 1 ? 's' : ''} renommée${renommees > 1 ? 's' : ''}, ${restant} restante${restant > 1 ? 's' : ''}…` })
    }

    setRenommage({
      enCours: false,
      resultat:
        renommees === 0
          ? dejaBonnes > 0
            ? `Les ${dejaBonnes} séances à venir portent déjà le bon titre : rien à changer.`
            : 'Aucune séance à venir n’est inscrite dans un agenda Google.'
          : `${renommees} séance${renommees > 1 ? 's' : ''} renommée${renommees > 1 ? 's' : ''} dans les agendas.` +
            (dejaBonnes > 0 ? ` ${dejaBonnes} portaient déjà le bon titre.` : '') +
            (restant > 0 ? ` ${restant} n’${restant > 1 ? 'ont' : 'a'} pas pu être traitée${restant > 1 ? 's' : ''} : relancez le bouton.` : ''),
    })
  }

  return (
    <Section
      titre="Agenda Google de l’établissement"
      style={{ maxWidth: 680 }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {retourGoogle === 'ok' && (
          <div onClick={effacerRetour}>
            <MessageSucces>
              Compte Google connecté. Les rendez-vous de l’administration seront inscrits à son agenda, avec invitation
              aux participants.
            </MessageSucces>
          </div>
        )}
        {retourGoogle === 'erreur' && (
          <div onClick={effacerRetour}>
            <MessageErreur>{messageRetour ?? 'La connexion Google a échoué.'}</MessageErreur>
          </div>
        )}
        {erreur && <MessageErreur>{erreur}</MessageErreur>}

        {statut ? (
          <>
            <LigneInfo label="Compte connecté" valeur={statut.google_email} />
            <LigneInfo label="Connecté le" valeur={new Date(statut.connecte_le).toLocaleDateString('fr-FR', { dateStyle: 'long' })} />
            {!permissionAgendaAccordee && (
              <MessageErreur>
                La permission « Afficher et modifier les événements de vos agendas » n’a pas été accordée à ce compte :
                rien n’est inscrit dans l’agenda et aucune invitation ne part, malgré la connexion. Cliquez sur
                « Reconnecter un autre compte » et cochez cette case sur l’écran Google.
              </MessageErreur>
            )}
            {statut.derniere_erreur && (
              <MessageErreur>
                Dernier incident signalé par Google : {statut.derniere_erreur}. Reconnectez le compte si les séances cessent d'apparaître dans l'agenda.
              </MessageErreur>
            )}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Bouton
                onClick={connecter}
                enCours={enCours}
                libelle="Reconnecter un autre compte"
                libelleEnCours="Ouverture de Google…"
                className="btn-shine"
                style={boutonPrimaireStyle}
              />
              <Bouton
                onClick={deconnecter}
                enCours={enCours}
                libelle="Déconnecter"
                libelleEnCours="Déconnexion…"
                style={{ ...boutonNeutreStyle, color: 'var(--danger)' }}
              />
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0, lineHeight: 1.6 }}>
                <strong style={{ color: 'var(--ink)' }}>État des agendas Google.</strong> Compare, séance par séance,
                ce que Hari Online Club annonce avec ce que les agendas contiennent réellement — celui de ce compte et
                celui de chaque professeur. <strong>Ne modifie rien</strong> : c’est une lecture. Un événement supprimé
                dans Google reste lisible par l’application pendant un temps, c’est pourquoi une séance peut sembler
                en place et n’apparaître dans l’agenda de personne.
              </p>
              {verification.rapport && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {verification.rapport.resume.aReparer === 0 ? (
                    <MessageSucces>
                      {verification.rapport.resume.verifies} réunion
                      {verification.rapport.resume.verifies > 1 ? 's' : ''} vérifiée
                      {verification.rapport.resume.verifies > 1 ? 's' : ''} : aucune réunion à venir ne manque dans
                      les agendas.
                    </MessageSucces>
                  ) : (
                    <MessageErreur>
                      <strong>
                        {verification.rapport.resume.aReparer} réunion
                        {verification.rapport.resume.aReparer > 1 ? 's' : ''} à venir manque
                        {verification.rapport.resume.aReparer > 1 ? 'nt' : ''} dans les agendas Google.
                      </strong>
                      <br />
                      {verification.rapport.supprimes.filter((a) => a.aVenir).length > 0 && (
                        <>
                          Événement effacé côté Google (
                          {parProfesseur(verification.rapport.supprimes.filter((a) => a.aVenir))}) : la séance existe
                          toujours ici, mais plus dans l’agenda.
                          <br />
                        </>
                      )}
                      {verification.rapport.introuvables.filter((a) => a.aVenir).length > 0 && (
                        <>
                          Introuvable dans tous les agendas (
                          {parProfesseur(verification.rapport.introuvables.filter((a) => a.aVenir))}).
                          <br />
                        </>
                      )}
                      {verification.rapport.sansEvenement.length > 0 && (
                        <>
                          Aucun événement n’a jamais été posé (
                          {parProfesseur(verification.rapport.sansEvenement)}) — en général parce que Google était
                          indisponible au moment de la planification.
                          <br />
                        </>
                      )}
                      Le bouton <strong>« Mettre à jour les réunions à venir »</strong> ci-dessous les recrée et
                      renvoie l’invitation.
                    </MessageErreur>
                  )}
                  {verification.rapport.resume.chezLAncienProfesseur > 0 && (
                    <MessageInfo>
                      <strong>
                        {verification.rapport.resume.chezLAncienProfesseur} cours à venir{' '}
                        {verification.rapport.resume.chezLAncienProfesseur > 1 ? 'sont restés' : 'est resté'} dans
                        l’agenda de l’ancien professeur
                      </strong>{' '}
                      ({parProfesseur(verification.rapport.chezLAncienProfesseur)}) : le professeur actuel ne les voit
                      pas dans son propre agenda. C’est ce qui arrive quand on change le professeur d’un élève — le
                      changement se fait dans Hari Online Club, pas dans Google.
                      <br />
                      <strong>Aucun bouton ne les répare pour l’instant</strong> : le déplacement n’est automatique
                      que vers l’agenda personnel d’un professeur, et{' '}
                      {nombreDeProfesseurs(verification.rapport.chezLAncienProfesseur) > 1
                        ? 'ces professeurs n’ont pas'
                        : 'ce professeur n’a pas'}{' '}
                      connecté le sien. Deux issues : faire connecter ce compte Google depuis « Mon profil », puis
                      relancer la mise à jour — ou garder le lien tel quel, qui fonctionne.
                    </MessageInfo>
                  )}
                  {verification.rapport.supprimes.filter((a) => !a.aVenir).length +
                    verification.rapport.introuvables.filter((a) => !a.aVenir).length >
                    0 && (
                    <MessageInfo>
                      {verification.rapport.supprimes.filter((a) => !a.aVenir).length +
                        verification.rapport.introuvables.filter((a) => !a.aVenir).length}{' '}
                      réunion(s) <strong>déjà passées</strong> n’ont plus d’événement dans l’agenda — souvent effacé
                      par le professeur après son cours. Rien à faire : recréer l’événement d’un cours donné
                      n’apporterait rien.
                    </MessageInfo>
                  )}
                  {verification.rapport.resume.chezUnAutreCompte > 0 && (
                    <MessageInfo>
                      {verification.rapport.resume.chezUnAutreCompte} réunion
                      {verification.rapport.resume.chezUnAutreCompte > 1 ? 's' : ''} se trouve
                      {verification.rapport.resume.chezUnAutreCompte > 1 ? 'nt' : ''} dans un autre agenda que celui
                      annoncé ({parProfesseur(verification.rapport.chezUnAutreCompte)}). Le lien fonctionne ; c’est le
                      déplacement vers l’agenda du professeur qui reste à faire.
                    </MessageInfo>
                  )}
                  {verification.rapport.resume.orphelins > 0 && (
                    <MessageInfo>
                      {verification.rapport.resume.orphelins} événement
                      {verification.rapport.resume.orphelins > 1 ? 's' : ''} « HOC » ne correspond
                      {verification.rapport.resume.orphelins > 1 ? 'ent' : ''} à aucune séance : ce sont des cours
                      fantômes, laissés dans l’agenda d’un professeur par un changement de professeur.
                      {verification.rapport.resume.fantomes > 0 ? (
                        <>
                          {' '}
                          <strong>
                            {verification.rapport.resume.fantomes} {verification.rapport.resume.fantomes > 1 ? 'sont' : 'est'}{' '}
                            encore à venir
                          </strong>{' '}
                          et {verification.rapport.resume.fantomes > 1 ? 'occupent' : 'occupe'} un créneau pour rien :
                          le bouton « Retirer les cours fantômes » {verification.rapport.resume.fantomes > 1 ? 'les' : 'le'}{' '}
                          efface. Les événements déjà passés ne sont jamais touchés.
                        </>
                      ) : (
                        <> Tous sont déjà passés : rien à retirer, l’historique d’un professeur lui appartient.</>
                      )}
                    </MessageInfo>
                  )}
                  {!verification.rapport.tousLisibles && (
                    <MessageInfo>
                      Certains agendas n’ont pas pu être lus — le compte concerné doit être reconnecté. Les séances qui
                      en dépendent ne sont donc pas déclarées perdues, faute de pouvoir le vérifier :{' '}
                      {verification.rapport.comptes
                        .filter((c) => !c.lisible)
                        .map((c) => `${c.proprietaire} (${c.erreur ?? 'illisible'})`)
                        .join(' ; ')}
                      .
                    </MessageInfo>
                  )}
                  <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: 0, lineHeight: 1.6 }}>
                    {verification.rapport.comptes.filter((c) => c.lisible).length} agenda(s) lu(s),{' '}
                    {verification.rapport.comptes.reduce((t, c) => t + c.evenements, 0)} événement(s) inventorié(s) sur
                    la fenêtre examinée.
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={verifierAgendas}
                disabled={verification.enCours}
                style={{ ...boutonNeutreStyle, alignSelf: 'flex-start' }}
              >
                {verification.enCours ? 'Vérification en cours…' : 'Vérifier les agendas'}
              </button>
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0, lineHeight: 1.6 }}>
                <strong style={{ color: 'var(--ink)' }}>Réunions déjà planifiées.</strong> Celles qui restent à venir
                peuvent encore utiliser l’ancien service — un cours individuel sur Jitsi, un cours collectif sur Meet
                — ou être hébergées par ce compte alors que le professeur a désormais le sien. Ce bouton remet chacune
                sur le bon service, <strong>recrée les événements disparus des agendas</strong>,{' '}
                <strong>déplace les cours vers l’agenda de leur professeur</strong> et renvoie l’invitation à jour à
                ses participants.
              </p>
              {bascule.resultat && <MessageSucces>{bascule.resultat}</MessageSucces>}
              <button
                type="button"
                onClick={realigner}
                disabled={bascule.enCours}
                style={{ ...boutonNeutreStyle, alignSelf: 'flex-start' }}
              >
                {bascule.enCours ? 'Mise à jour en cours…' : 'Mettre à jour les réunions à venir'}
              </button>
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0, lineHeight: 1.6 }}>
                <strong style={{ color: 'var(--ink)' }}>Cours fantômes dans les agendas.</strong> Quand un élève change
                de professeur, son cours passe au nouveau dans Hari Online Club mais reste dans l’agenda Google de
                l’ancien, qui continue de voir un rendez-vous qu’il n’a plus. Ce bouton{' '}
                <strong>retire des agendas les cours « HOC » à venir que plus aucune séance ne réclame</strong>. Les
                événements déjà passés ne sont jamais touchés, et rien n’est supprimé si un seul agenda n’a pas pu
                être lu. Lancez d’abord <strong>« Vérifier les agendas »</strong> pour voir ce qui est concerné.
              </p>
              {nettoyage.resultat && <MessageSucces>{nettoyage.resultat}</MessageSucces>}
              <button
                type="button"
                onClick={nettoyerFantomes}
                disabled={nettoyage.enCours}
                style={{ ...boutonNeutreStyle, alignSelf: 'flex-start' }}
              >
                {nettoyage.enCours ? 'Nettoyage en cours…' : 'Retirer les cours fantômes'}
              </button>
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0, lineHeight: 1.6 }}>
                <strong style={{ color: 'var(--ink)' }}>Titres des séances dans les agendas.</strong> Les cours
                planifiés avant le 4 novembre 2026 s’affichent encore « Hari Online Club · Cours · … », tronqué à
                « Hari Online Club » dans la grille de l’agenda. Ce bouton les renomme au format actuel —{' '}
                <strong>HOC - Prénom</strong> pour un cours individuel ou duo, <strong>HOC - Cours co Niveau</strong>{' '}
                pour un cours collectif. Aucune invitation n’est renvoyée : seul le titre change.
              </p>
              {renommage.resultat && <MessageSucces>{renommage.resultat}</MessageSucces>}
              <button
                type="button"
                onClick={renommer}
                disabled={renommage.enCours}
                style={{ ...boutonNeutreStyle, alignSelf: 'flex-start' }}
              >
                {renommage.enCours ? 'Renommage en cours…' : 'Renommer les séances à venir'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0, lineHeight: 1.6 }}>
              Aucun compte Google n’est connecté. Les rendez-vous de l’administration continuent d’être planifiés
              normalement, mais ils ne sont inscrits à aucun agenda et aucune invitation n’est envoyée à leurs
              participants. Les cours des professeurs qui ont connecté leur propre compte, eux, ne sont pas affectés.
            </p>
            <button type="button" onClick={connecter} disabled={enCours} className="btn-shine" style={{ ...boutonPrimaireStyle, alignSelf: 'flex-start' }}>
              {enCours ? 'Ouverture de Google…' : 'Connecter Google Calendar'}
            </button>
          </>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.65, borderTop: '1px solid var(--border-soft)', paddingTop: 12 }}>
          <p style={{ margin: 0 }}>
            Une séance de cours crée son événement dans l’agenda Google du <strong>professeur</strong>, qui en est donc
            l’organisateur et dont l’adresse invite les élèves. Vous n’en recevez pas de copie : pour suivre les
            plannings, utilisez « Séances &amp; visio », qui montre tout l’établissement. Un professeur qui n’a pas
            encore connecté son compte voit ses cours créés par ce compte-ci, comme avant.
          </p>
          <p style={{ margin: 0 }}>
            Une séance reprogrammée déplace l’événement Google sans changer le lien ; une séance annulée supprime
            l’événement et prévient les invités. Pour être présent à une réunion entre un professeur et un élève,
            ajoutez-vous aux participants au moment de la créer : rien ne vous y inscrit automatiquement.
          </p>
          <MessageInfo>
            Les cours individuels et les duos passent par Google Meet, comme les appels de diagnostic et les
            rendez-vous : demandez à vos élèves d’ouvrir le lien en étant connectés à l’adresse e-mail qui a reçu
            l’invitation, ils entrent alors directement. Un élève qui n’a pas de compte Google peut quand même
            rejoindre, mais le professeur devra l’accepter depuis la réunion. Les cours collectifs et les tests oraux,
            eux, restent sur Jitsi : le lien s’ouvre sans aucun compte.
          </MessageInfo>
        </div>
      </div>
    </Section>
  )
}
