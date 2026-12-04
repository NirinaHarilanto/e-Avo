import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AdminLayout } from '../layout/AdminLayout'
import { useProfesseurDetailAdmin, type EleveDuProfesseur } from '../../hooks/useProfesseurDetailAdmin'
import { useTimesheets } from '../../hooks/useTimesheets'
import { useRafraichirSurNotification } from '../../hooks/useRafraichirSurNotification'
import { useProfileContext } from '../../context/ProfileContext'
import { InformationsPersonnelles } from '../shared/InformationsPersonnelles'
import { SupprimerCompte } from '../shared/SupprimerCompte'
import { BadgeStatutPaiement } from '../shared/BadgeStatutPaiement'
import { initiales } from '../etudiants/DossierEtudiantVue'
import { EnTetePage, BoutonRetour } from '../ui/EnTetePage'
import { GrilleStats, Stat } from '../ui/Stat'
import { boutonSecondaireStyle } from '../ui/Boutons'
import { Section } from '../ui/Section'
import { EtatVide } from '../ui/EtatVide'
import { EtatChargement, MessageErreur } from '../ui/Etats'
import { formaterHeures } from '../../lib/heures'
import { LABEL_TYPE_PROGRAMME } from '../../lib/paiements'
import { KpiSatisfaction } from './KpiSatisfaction'
import { AvisProfesseurModale } from './AvisProfesseurModale'
import { BonusProfesseurModale } from './BonusProfesseurModale'
import { PrestationsExtraModale } from './PrestationsExtraModale'
import { totalBonus } from '../../lib/bonusProfesseur'
import { totauxExtra } from '../../lib/prestationsExtra'
import { formaterMontant } from '../../lib/paiements'
import { PrestationsExternes } from './PrestationsExternes'
import { DetacherVisioEtablissement } from './DetacherVisioEtablissement'
import { TimesheetsAdmin } from '../admin/TimesheetsAdmin'
import { PhotoOuInitiales } from '../ui/PhotoOuInitiales'

export function ProfesseurDetailAdmin() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { detail, loading, erreur, recharger } = useProfesseurDetailAdmin(id)
  /* Même clé de cache que PaiementsAdmin.tsx (« admin ») : tous les TimeSheets de
     l'établissement sont déjà potentiellement en cache, filtrés ici sur ce seul professeur —
     aucune requête dupliquée si l'admin a déjà visité Paiements. */
  const { timesheets, loading: chargementTimesheets, recharger: rechargerTimesheets } = useTimesheets('admin')
  const { derniereNotification } = useProfileContext()
  useRafraichirSurNotification(derniereNotification, ['timesheet_soumis', 'timesheet_valide', 'timesheet_refuse'], rechargerTimesheets)
  const timesheetsProfesseur = timesheets.filter((t) => t.timesheet.teacher_id === id)
  /* Bonus (0162, demande client du 2026-11-17) : la tuile somme ce qui reste dû, le pop-up
     détaille et laisse l'admin en accorder, en corriger ou en retirer. */
  const [bonusOuvert, setBonusOuvert] = useState(false)
  const totauxBonus = totalBonus(detail?.bonus ?? [])
  /* Extra (0163, demande client du 2026-11-17) : prestations ponctuelles hors catalogue. La
     tuile somme ce qui est VALIDÉ et pas encore paye — pas le planifie, qui n'est pas encore du. */
  const [extraOuvert, setExtraOuvert] = useState(false)
  const totauxDesExtras = totauxExtra(detail?.extras ?? [])
  /* Détail des enquêtes de satisfaction (0179, demande client du 2026-12-04) : les avis reçus, et
     l'envoi d'une enquête à un ou plusieurs élèves de ce professeur. Réservé à cette fiche —
     l'espace du professeur affiche le même disque, sans ce bouton : il n'a pas à solliciter
     lui-même ceux qui le notent. */
  const [avisOuvert, setAvisOuvert] = useState(false)

  return (
    <AdminLayout actif="Professeurs">
      {loading ? (
        <EtatChargement lignes={3} hauteur={110} />
      ) : erreur || !detail ? (
        <MessageErreur>{erreur ?? 'Professeur introuvable.'}</MessageErreur>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <EnTetePage
            avant={<BoutonRetour onClick={() => navigate('/admin/professeurs')} label="Tous les professeurs" />}
            media={
              <span style={{ width: 54, height: 54, borderRadius: 999, background: 'var(--accent-blue-gradient)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 18, fontWeight: 800, flexShrink: 0 }}>
                <PhotoOuInitiales personne={detail.professeur} />
              </span>
            }
            titre={`${detail.professeur.prenom} ${detail.professeur.nom}`}
            actions={
              <SupprimerCompte personne={detail.professeur} onSupprime={() => navigate('/admin/professeurs')} />
            }
          />

          {/* 150 px et non les 190 par défaut : à huit tuiles, la dernière passait à la ligne.
              Demande client du 2026-11-17 — « tous les blocs devraient s'afficher sur une seule
              ligne même s'il faut réduire un peu les dimensions ». 8 × 150 + 7 × 14 d'écart =
              1 298 px, qui tiennent dans la zone de contenu de l'écran admin. En dessous, la
              grille `auto-fit` reprend la main et replie proprement. */}
          <GrilleStats min={140}>
            <Stat libelle="Élèves actifs" valeur={detail.eleves.length} ton="bleu" aide="Attributions en cours" />
            <Stat libelle="Heures enseignées" valeur={formaterHeures(detail.heuresTotalEnseignees)} ton="or" aide="Total depuis son arrivée" />
            <Stat
              libelle="Taux individuel"
              valeur={detail.professeur.taux_horaire_individuel ? `${detail.professeur.taux_horaire_individuel}` : '—'}
              unite={detail.professeur.taux_horaire_individuel ? 'Ar/h' : undefined}
              ton={detail.professeur.taux_horaire_individuel ? 'teal' : 'alerte'}
            />
            <Stat
              libelle="Taux duo"
              valeur={detail.professeur.taux_horaire_duo ? `${detail.professeur.taux_horaire_duo}` : '—'}
              unite={detail.professeur.taux_horaire_duo ? 'Ar/h' : undefined}
              ton={detail.professeur.taux_horaire_duo ? 'teal' : 'alerte'}
            />
            <Stat
              libelle="Taux collectif"
              valeur={detail.professeur.taux_horaire_collectif ? `${detail.professeur.taux_horaire_collectif}` : '—'}
              unite={detail.professeur.taux_horaire_collectif ? 'Ar/h' : undefined}
              ton={detail.professeur.taux_horaire_collectif ? 'teal' : 'alerte'}
            />
            {/* Les deux taux hors cursus (0131) : « neutre » et non « alerte » quand ils manquent,
                contrairement aux trois ci-dessus — un professeur qui ne donne aucune prestation
                corporate n'a aucune raison d'en avoir un, ce n'est donc pas une fiche incomplète. */}
            <Stat
              libelle="Taux corporate"
              valeur={detail.professeur.taux_horaire_corporate ? `${detail.professeur.taux_horaire_corporate}` : '—'}
              unite={detail.professeur.taux_horaire_corporate ? 'Ar/h' : undefined}
              ton={detail.professeur.taux_horaire_corporate ? 'teal' : 'neutre'}
            />
            <Stat
              libelle="Taux chat & chill"
              valeur={detail.professeur.taux_horaire_chat_chill ? `${detail.professeur.taux_horaire_chat_chill}` : '—'}
              unite={detail.professeur.taux_horaire_chat_chill ? 'Ar/h' : undefined}
              ton={detail.professeur.taux_horaire_chat_chill ? 'teal' : 'neutre'}
            />
            {/* Bonus (0162) — demande client du 2026-11-17. La tuile montre ce qui RESTE DÛ, pas
                le cumul de toujours : c'est le chiffre qui appelle une action. Ce qui a déjà été
                payé se lit juste en dessous, et le détail ligne par ligne dans le pop-up. */}
            <Stat
              libelle="Bonus"
              valeur={formaterMontant(totauxBonus.enAttente)}
              ton={totauxBonus.enAttente > 0 ? 'or' : 'neutre'}
              aide={totauxBonus.paye > 0 ? `${formaterMontant(totauxBonus.paye)} déjà payés` : 'En attente de paiement'}
              pied={
                <button onClick={() => setBonusOuvert(true)} style={{ ...boutonSecondaireStyle, fontSize: 11, padding: '5px 10px' }}>
                  Modifier
                </button>
              }
            />
            {/* Extra (0163) — demande client du 2026-11-17. La tuile montre ce qui est VALIDÉ et
                reste a payer : le planifie n'est pas encore du, l'afficher ici ferait croire a
                une dette qui n'existe pas. Le detail des trois etats est dans le pop-up. */}
            <Stat
              libelle="Extra"
              valeur={formaterMontant(totauxDesExtras.aPayer)}
              ton={totauxDesExtras.aPayer > 0 ? 'or' : 'neutre'}
              aide={
                totauxDesExtras.planifie > 0
                  ? `${formaterMontant(totauxDesExtras.planifie)} planifiés`
                  : totauxDesExtras.paye > 0
                    ? `${formaterMontant(totauxDesExtras.paye)} déjà payés`
                    : 'Prestations hors catalogue'
              }
              pied={
                <button onClick={() => setExtraOuvert(true)} style={{ ...boutonSecondaireStyle, fontSize: 11, padding: '5px 10px' }}>
                  Voir
                </button>
              }
            />
          </GrilleStats>

          {bonusOuvert && (
            <BonusProfesseurModale
              teacherId={detail.professeur.id}
              nomProfesseur={`${detail.professeur.prenom} ${detail.professeur.nom}`}
              etablissementId={detail.professeur.etablissement_id}
              eleves={detail.eleves.map((e) => ({ eleve: e.eleve, packages: e.packages }))}
              bonus={detail.bonus}
              onFermer={() => setBonusOuvert(false)}
              onChange={recharger}
            />
          )}

          {extraOuvert && (
            <PrestationsExtraModale
              teacherId={detail.professeur.id}
              nomProfesseur={`${detail.professeur.prenom} ${detail.professeur.nom}`}
              etablissementId={detail.professeur.etablissement_id}
              extras={detail.extras}
              onFermer={() => setExtraOuvert(false)}
              onChange={recharger}
            />
          )}

          <KpiSatisfaction
            teacherId={detail.professeur.id}
            action={
              <button type="button" onClick={() => setAvisOuvert(true)} style={boutonSecondaireStyle}>
                Voir les enquêtes
              </button>
            }
          />

          {avisOuvert && (
            <AvisProfesseurModale
              teacherId={detail.professeur.id}
              nomProfesseur={`${detail.professeur.prenom} ${detail.professeur.nom}`}
              eleves={detail.eleves.map((e) => ({
                id: e.eleve.id,
                libelle: `${e.eleve.prenom ?? ''} ${e.eleve.nom ?? ''}`.trim() || 'Sans nom',
                detail: e.eleve.email ?? undefined,
                initiales: initiales(e.eleve),
                photoPath: e.eleve.photo_path,
              }))}
              onFermer={() => setAvisOuvert(false)}
            />
          )}

          <DetacherVisioEtablissement
            teacherId={detail.professeur.id}
            nombreSeances={detail.seancesHergeesParEtablissement}
            onDetache={recharger}
          />

          <div className="grille-dossier">
            {/* Colonne de gauche : Élèves attribués, puis juste en dessous (demande client du
                2026-10-19, capture à l'appui) le bloc des cours corporate & chat & chill de ce
                professeur — regroupés dans le même conteneur flex que la colonne de droite,
                plutôt que deux lignes séparées de la grille, pour qu'il suive visuellement
                « Élèves attribués » sans dépendre de la largeur d'écran. */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <Section
                titre="Élèves attribués"
                compteur={detail.eleves.length}
                padding={22}
              >
                {detail.eleves.length === 0 ? (
                  <EtatVide
                    icone="etudiants"
                    titre="Aucun élève attribué"
                    description="L’attribution se fait depuis le dossier de l’élève, page Étudiants : ouvrez son dossier puis choisissez ce professeur dans la colonne de droite."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {detail.eleves.map((e) => (
                      <LigneEleve key={e.eleve.id} eleveDuProfesseur={e} />
                    ))}
                  </div>
                )}
              </Section>

              <PrestationsExternes professeur={detail.professeur} peutGerer peutCloturer padding={22} />
            </div>

            {/* Colonne de droite : Informations personnelles puis, juste en dessous (demande
                client du 2026-10-13), le résumé des TimeSheets de ce professeur. Empilés dans
                un même conteneur flex pour rester dans cette colonne de 320px plutôt que de
                retomber sur la ligne suivante de la grille — demande client du 2026-10-12 pour
                le bloc lui-même : « on doit retrouver un bloc qui résume le timesheet de chaque
                professeur ». Réutilise TimesheetsAdmin tel quel (filtré sur ce seul professeur) :
                même fenêtre de validation/refus/modification qu'à la page Paiements, un seul
                endroit à maintenir. */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <InformationsPersonnelles personne={detail.professeur} onChange={recharger} />

              <Section
                titre="TimeSheets"
                compteur={timesheetsProfesseur.length}
                padding={22}
              >
                <TimesheetsAdmin timesheets={timesheetsProfesseur} loading={chargementTimesheets} erreur={null} onChange={rechargerTimesheets} />
              </Section>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  )
}

function LigneEleve({ eleveDuProfesseur }: { eleveDuProfesseur: EleveDuProfesseur }) {
  const { eleve, affectation, heuresEnseignees, packages, reglementParPackage } = eleveDuProfesseur
  return (
    <div className="card card-lift" style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <span style={{ width: 38, height: 38, borderRadius: 999, background: 'var(--voile, rgba(255,255,255,.06))', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-blue)', fontSize: 13, fontWeight: 800, flexShrink: 0 }}>
          <PhotoOuInitiales personne={eleve} />
        </span>
        <div style={{ flexGrow: 1, minWidth: 160 }}>
          <span className="brand-font" style={{ fontSize: 14, color: 'var(--ink)' }}>
            {eleve.prenom} {eleve.nom}
          </span>
          {/* La langue n'est plus affichée (demande client du 2026-10-30) : HOC n'enseigne que
              l'anglais, la préciser n'apportait rien. */}
          <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
            Depuis le {new Date(affectation.date_debut).toLocaleDateString('fr-FR')}
          </div>
        </div>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--accent-gold, #e9cf94)' }}>{formaterHeures(heuresEnseignees)} enseignées</span>
      </div>
      {packages.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--border-soft)', paddingTop: 8 }}>
          {packages.map((pkg) => (
            <div key={pkg.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
              {/* Les trois types, pas seulement duo/individuel : un forfait collectif s'affichait
                  à tort « individuel » ici (incident du 2026-10-13). */}
              <span style={{ color: 'var(--muted)' }}>
                Forfait {LABEL_TYPE_PROGRAMME[pkg.type_programme]} · {pkg.total_heures} h
              </span>
              <BadgeStatutPaiement statut={reglementParPackage[pkg.id]} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
