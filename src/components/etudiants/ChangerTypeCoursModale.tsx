import { useState } from 'react'
import { jetonAcces } from '../../lib/jetonAcces'
import { formaterHeures } from '../../lib/heures'
import { useCohortes } from '../../hooks/useCohortes'
import { useCohortClasses } from '../../hooks/useCohortClasses'
import { useCreneauxClasses } from '../../hooks/useCreneauxClasses'
import { LABEL_NIVEAU_CLASSE, libelleCreneau } from '../../lib/classesCollectif'
import { Modale } from '../ui/Modale'
import { boutonNeutreStyle, boutonPrimaireStyle } from '../ui/Boutons'
import { MessageErreur, MessageInfo, MessageSucces } from '../ui/Etats'

export type TypeCours = 'individuel' | 'collectif'

interface Resultat {
  seancesAnnulees: number
  inscriptionsRetirees: number
  forfaitsSoldes: { heures: number; type: string; reglementATraiter: boolean }[]
  forfaitsSupprimes: number
  /* Renseignée par la route quand l'élève vient d'être rattaché (passage en collectif). */
  vagueRejointe: { nom: string; classe: string | null } | null
}

const champStyle = {
  border: '1px solid var(--border)',
  borderRadius: 8,
  padding: '9px 10px',
  fontSize: 12.5,
  color: 'var(--ink)',
  background: 'var(--fond-champ, rgba(0,0,0,.22))',
  fontFamily: 'inherit',
  width: '100%',
}

/* Changement de type de cours — demande client du 2026-11-08 : « quand un étudiant a complètement
   fini son forfait de cours ou n'a pas encore commencé une séance de cours, on doit pouvoir
   changer de type de cours. Par exemple, un étudiant en individuel voudrait changer en cours
   collectif, ou un étudiant en cours collectif. Il faut le rendre techniquement possible de faire
   le basculement sans casser la logique et les mécanismes. »

   La fenêtre ANNONCE avant de faire : un basculement touche l'agenda (séances à venir), le
   professeur attribué et le forfait en cours, et aucune de ces trois conséquences ne se devine
   depuis un bouton. Elle ne RATTACHE rien ensuite — c'est volontaire, et dit en toutes lettres à
   l'admin : choisir une vague et une classe, ou un forfait et un professeur, se fait avec les
   boutons déjà présents sur ce même onglet, qui portent leurs propres garde-fous (capacité d'une
   classe, tarifs, triggers 0071/0074). */
export function ChangerTypeCoursModale({
  studentId,
  nomEleve,
  typeActuel,
  heuresConsommees,
  heuresForfait,
  onChange,
}: {
  studentId: string
  nomEleve: string
  typeActuel: TypeCours
  heuresConsommees: number
  /* Total du forfait en cours, `null` quand aucun n'est connu — un élève sans forfait du tout
     n'a évidemment rien commencé. */
  heuresForfait: number | null
  onChange: () => void
}) {
  const [ouvert, setOuvert] = useState(false)
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [resultat, setResultat] = useState<Resultat | null>(null)
  const [cohortId, setCohortId] = useState('')
  const [cohortClassId, setCohortClassId] = useState('')

  const cible: TypeCours = typeActuel === 'collectif' ? 'individuel' : 'collectif'

  /* Vagues et classes chargées en permanence, pas seulement à l'ouverture : les deux crochets
     mettent en cache et l'écran les a souvent déjà demandées ailleurs. */
  const { cohortes, loading: chargementCohortes } = useCohortes()
  const { classes, loading: chargementClasses } = useCohortClasses(cohortId || null)
  const { creneaux: creneauxClasses } = useCreneauxClasses()

  /* La classe n'est exigée que si la vague en propose : une vague toute neuve n'en a parfois
     aucune, et il serait absurde de bloquer le basculement pour un choix qui n'existe pas. */
  const classeExigee = Boolean(cohortId) && !chargementClasses && classes.length > 0
  const destinationChoisie = cible !== 'collectif' || (Boolean(cohortId) && (!classeExigee || Boolean(cohortClassId)))
  const pasCommence = heuresConsommees === 0
  const termine = heuresForfait != null && heuresForfait > 0 && heuresConsommees >= heuresForfait
  const possible = pasCommence || termine

  async function basculer() {
    setEnCours(true)
    setErreur(null)
    const reponse = await fetch('/api/admin/changer-type-cours', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await jetonAcces()}` },
      body: JSON.stringify({
        studentId,
        cible,
        ...(cible === 'collectif' ? { cohortId, cohortClassId: cohortClassId || null } : {}),
      }),
    })
    const corps = await reponse.json().catch(() => null)
    setEnCours(false)
    if (!reponse.ok) {
      setErreur(corps?.error ?? 'Le changement de type de cours a échoué.')
      return
    }
    setResultat(corps as Resultat)
    onChange()

    /* Même e-mail de bienvenue qu'une affectation faite depuis « Assigner une vague » (modèle
       3.4) : pour l'élève, c'est exactement le même événement — il entre dans une classe. Ne pas
       l'envoyer ici aurait créé un angle mort, l'élève rattaché par ce chemin étant le seul à ne
       rien recevoir. Appel non bloquant, comme à l'affectation. */
    if (cible === 'collectif') {
      fetch('/api/admin/email-demarrage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await jetonAcces()}` },
        body: JSON.stringify({ studentId }),
      }).catch(() => undefined)
    }
  }

  /* En-tête du dossier, à côté de « Résumer les comptes rendus » — demande client du 2026-11-08,
     capture à l'appui. Il vivait jusque-là en tête de l'onglet Programme, où il se lisait comme
     une ligne de formulaire parmi d'autres : le client ne l'a d'abord pas vu, puis l'a trouvé
     mais délavé. Mêmes dimensions que son voisin, et le dégradé violet plutôt que l'or, pour que
     deux boutons mis en avant côte à côte ne se disputent pas le regard.

     TOUJOURS actif, même quand la bascule est fermée (« le bouton passer en cours collectif n'est
     actif que lorsque les conditions sont remplies ») : c'est la fenêtre qui explique la règle et
     dit où en est l'élève. Un bouton grisé dans un en-tête n'explique rien. */
  if (!ouvert) {
    return (
      <button
        type="button"
        onClick={() => setOuvert(true)}
        className="btn-shine btn-secondary"
        style={{ fontSize: 12.5, padding: '9px 16px' }}
      >
        Changer de type de cours
      </button>
    )
  }

  const titreCible = cible === 'collectif' ? 'cours collectif' : 'cours individuel'

  return (
    <Modale
      titre={`Changer de type de cours · ${nomEleve}`}
      onFermer={() => {
        if (enCours) return
        setOuvert(false)
        setErreur(null)
        setResultat(null)
        setCohortId('')
        setCohortClassId('')
      }}
      largeurMax={520}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {resultat ? (
          <>
            <MessageSucces>
              {nomEleve} passe en {titreCible}.
            </MessageSucces>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.7 }}>
              {resultat.seancesAnnulees > 0 && (
                <li>
                  {resultat.seancesAnnulees} séance{resultat.seancesAnnulees > 1 ? 's' : ''} à venir annulée
                  {resultat.seancesAnnulees > 1 ? 's' : ''}, retirée{resultat.seancesAnnulees > 1 ? 's' : ''} de l'agenda.
                </li>
              )}
              {resultat.inscriptionsRetirees > 0 && (
                <li>
                  Retiré·e de {resultat.inscriptionsRetirees} séance{resultat.inscriptionsRetirees > 1 ? 's' : ''} à venir, qui
                  restent au programme des autres élèves.
                </li>
              )}
              {resultat.forfaitsSupprimes > 0 && (
                <li>
                  {resultat.forfaitsSupprimes} forfait{resultat.forfaitsSupprimes > 1 ? 's' : ''} jamais entamé
                  {resultat.forfaitsSupprimes > 1 ? 's' : ''} supprimé{resultat.forfaitsSupprimes > 1 ? 's' : ''}.
                </li>
              )}
              {resultat.forfaitsSoldes.map((f, index) => (
                <li key={index}>
                  Forfait {f.type} de {formaterHeures(f.heures)} soldé.
                  {f.reglementATraiter
                    ? ' Son règlement reste à traiter depuis l’onglet Paiements : il n’a pas été touché.'
                    : ''}
                </li>
              ))}
            </ul>
            <MessageInfo>
              {cible === 'collectif'
                ? resultat.vagueRejointe
                  ? `Rattaché·e à la vague ${resultat.vagueRejointe.nom}${
                      resultat.vagueRejointe.classe ? `, classe ${resultat.vagueRejointe.classe}` : ''
                    } — visible dès maintenant dans Cours collectifs.`
                  : 'Il reste à lui assigner une vague et une classe, juste en dessous.'
                : 'Il reste à lui créer un forfait et à lui affecter un professeur, juste en dessous.'}
            </MessageInfo>
            <button
              onClick={() => {
                setOuvert(false)
                setResultat(null)
              }}
              style={boutonPrimaireStyle}
            >
              Fermer
            </button>
          </>
        ) : (
          <>
            <p style={{ fontSize: 12.5, color: 'var(--ink-2)', margin: 0, lineHeight: 1.6 }}>
              {nomEleve} passe de <strong>{typeActuel === 'collectif' ? 'cours collectif' : 'cours individuel'}</strong> à{' '}
              <strong>{titreCible}</strong>.
            </p>
            <div>
              <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase', color: 'var(--accent-blue)' }}>
                Ce qui va se passer
              </span>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.7 }}>
                {cible === 'collectif' ? (
                  <>
                    <li>Ses séances individuelles encore à venir sont annulées et retirées de l'agenda.</li>
                    <li>Son professeur actuel est retiré ; ses séances passées restent dans son parcours.</li>
                    <li>Son forfait individuel est soldé, ou supprimé s'il n'a jamais été entamé ni réglé.</li>
                  </>
                ) : (
                  <>
                    <li>Il quitte sa vague et sa classe ; les séances à venir de la classe continuent sans lui.</li>
                    <li>Son forfait collectif est soldé, ou supprimé s'il n'a jamais été entamé ni réglé.</li>
                    <li>Les heures déjà suivies et les comptes rendus restent dans son parcours.</li>
                  </>
                )}
              </ul>
            </div>
            <MessageInfo>
              Aucun règlement déjà encaissé n'est modifié — s'il y en a un sur le forfait quitté, il reste à traiter depuis
              l'onglet Paiements.
            </MessageInfo>
            {/* Vague et classe d'arrivée, demandées ici même — client du 2026-11-30. Avant, la
                fenêtre détachait puis renvoyait vers « Assigner une vague » : entre les deux
                gestes l'élève n'appartenait à rien et n'apparaissait nulle part dans Cours
                collectifs. Le choix se fait donc AVANT de valider, et le rattachement part dans
                le même appel. */}
            {cible === 'collectif' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase', color: 'var(--accent-blue)' }}>
                  Où va-t-il·elle ?
                </span>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5, color: 'var(--ink-2)' }}>
                  Vague
                  <select
                    value={cohortId}
                    onChange={(e) => {
                      setCohortId(e.target.value)
                      setCohortClassId('')
                    }}
                    disabled={enCours}
                    style={champStyle}
                  >
                    <option value="">{chargementCohortes ? 'Chargement…' : 'Choisir une vague'}</option>
                    {cohortes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nom}
                      </option>
                    ))}
                  </select>
                </label>
                {cohortId && (
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5, color: 'var(--ink-2)' }}>
                    Classe
                    <select
                      value={cohortClassId}
                      onChange={(e) => setCohortClassId(e.target.value)}
                      disabled={enCours}
                      style={champStyle}
                    >
                      <option value="">
                        {chargementClasses
                          ? 'Chargement des classes…'
                          : classes.length === 0
                            ? 'Aucune classe dans cette vague'
                            : 'Choisir une classe'}
                      </option>
                      {classes.map((c) => (
                        <option key={c.id} value={c.id}>
                          {LABEL_NIVEAU_CLASSE[c.niveau]}
                          {c.nom ? ` — ${c.nom}` : ''} · {libelleCreneau(creneauxClasses, c.creneau)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {cohortes.length === 0 && !chargementCohortes && (
                  <MessageInfo>Aucune vague n’est encore paramétrée — créez-en une depuis Cours collectifs.</MessageInfo>
                )}
              </div>
            )}
            {!possible && (
              <MessageInfo>
                Possible uniquement avant la première séance, ou une fois le forfait terminé
                {heuresForfait != null
                  ? ` — ${formaterHeures(heuresConsommees)} suivies sur ${formaterHeures(heuresForfait)}.`
                  : '.'}
              </MessageInfo>
            )}
            {erreur && <MessageErreur>{erreur}</MessageErreur>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                onClick={() => {
                  setOuvert(false)
                  setErreur(null)
                }}
                disabled={enCours}
                style={boutonNeutreStyle}
              >
                Annuler
              </button>
              <button
                onClick={basculer}
                disabled={enCours || !possible || !destinationChoisie}
                className="btn-shine"
                style={{
                  ...boutonPrimaireStyle,
                  flexGrow: 1,
                  opacity: enCours || !possible || !destinationChoisie ? 0.6 : 1,
                  cursor: possible && destinationChoisie ? 'pointer' : 'not-allowed',
                }}
              >
                {enCours ? 'Basculement…' : `Passer en ${titreCible}`}
              </button>
            </div>
          </>
        )}
      </div>
    </Modale>
  )
}
