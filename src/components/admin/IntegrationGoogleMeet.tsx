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
    let nonSync = 0
    let restant = 0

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
        restant?: number
        rapport?: { calendrier: string }[]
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
      nonSync += (corps?.rapport ?? []).filter((r) => r.calendrier !== 'mis a jour').length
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
          ? 'Toutes les réunions à venir utilisent déjà le bon service : rien à changer.'
          : `${total} réunion${total > 1 ? 's' : ''} mise${total > 1 ? 's' : ''} à jour (${detail}).` +
            (restant > 0 ? ` ${restant} n’${restant > 1 ? 'ont' : 'a'} pas pu être traitée${restant > 1 ? 's' : ''} : relancez le bouton.` : '') +
            (nonSync > 0
              ? ` ${nonSync} n’${nonSync > 1 ? 'ont' : 'a'} pas pu être mise${nonSync > 1 ? 's' : ''} à jour dans l’agenda Google : prévenez ces participants du nouveau lien.`
              : ' Les participants reçoivent l’invitation à jour par e-mail.'),
    })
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
                <strong style={{ color: 'var(--ink)' }}>Réunions déjà planifiées.</strong> Celles qui restent à venir
                peuvent encore utiliser l’ancien service — un cours individuel sur Jitsi, un cours collectif sur Meet
                — ou être hébergées par ce compte alors que le professeur a désormais le sien. Ce bouton remet chacune
                sur le bon service, <strong>déplace les cours vers l’agenda de leur professeur</strong> et renvoie
                l’invitation à jour à ses participants.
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
