// Types écrits à la main en attendant la génération officielle depuis le schéma réel :
//   npx supabase gen types typescript --project-id <ref> > src/types/database.types.ts
// Reflètent le schéma des migrations 0001-0012 (voir supabase/migrations/).
// À régénérer et remplacer dès que l'accès direct au projet Supabase est disponible.

export type Role = 'etudiant' | 'professeur' | 'admin_etablissement'
export type ProfileStatus = 'pending' | 'approved' | 'suspended' | 'en_pause'
export type ProspectStatut = 'prospect' | 'diagnostic_planifie' | 'diagnostic_fait' | 'etudiant'
export type TypeProgrammeProspect = 'individuel' | 'duo' | 'collectif'
export type SessionType = 'individuel' | 'collectif'
/* Cycle de vie d'un avis (0128) : déposé par l'élève, il attend la validation de l'admin avant
   d'apparaître sur la page publique Témoignages. */
export type StatutTemoignage = 'en_attente' | 'publie' | 'refuse'
/* Un événement reste invisible du public tant qu'il est en brouillon (0130). */
export type StatutEvent = 'brouillon' | 'publie'
/* Les trois motifs de relance tracés (0130) : le prospect qui n'a pas encore choisi son forfait,
   celui qui ne s'est pas présenté à son appel diagnostic, et l'étudiant à rappeler après une
   pause. */
/* `paiement_a_regler` ajouté en 0133 : tout est tranché (diagnostic passé, formule choisie), il
   ne manque que le règlement pour que la personne devienne étudiante. */
export type MotifRelance = 'forfait_a_choisir' | 'absence_diagnostic' | 'reprise_apres_pause' | 'paiement_a_regler'
/* Les deux instants du parcours où l'admin fait son suivi pédagogique et où l'élève remplit son
   enquête de satisfaction (0130) : la moitié des heures, puis 3 h avant la fin. */
/* `ponctuel` depuis 0179 : une enquête que l'administration demande elle-même depuis la fiche du
   professeur, sans qu'aucun seuil du forfait soit franchi. */
export type JalonParcours = 'mi_parcours' | 'fin_parcours' | 'ponctuel'
// 'reportee' (0085) : absence à la clôture, séance reportée — distincte de 'annulee' (n'aura
// jamais lieu) et de 'terminee' (effectivement comptée, présence ou non).
export type SessionStatut = 'planifiee' | 'terminee' | 'annulee' | 'reportee'
export type InvitationStatut = 'en_attente' | 'acceptee' | 'excusee'
export type LedgerType = 'credit_professeur' | 'debit_etudiant'
/* Type de séance au moment de la clôture (0126) — pas le même alias que `TypeFacturation` de
   src/lib/remuneration.ts (celui-ci admet `null`, jamais lui). */
/* 'corporate' et 'chat_chill' (0131) ne viennent pas d'une séance mais d'une prestation externe,
   sans élève ni forfait : seul leur crédit d'heures rejoint ce registre, pour être facturé sur le
   même TimeSheet. */
export type TypeFacturationLedger = 'individuel' | 'collectif' | 'duo' | 'corporate' | 'chat_chill'
/* Les deux types de prestation facturés hors cursus HOC (0131). */
export type TypePrestationExterne = 'corporate' | 'chat_chill'
export type StatutPrestationExterne = 'planifiee' | 'terminee' | 'annulee'
export type CategorieDocument =
  | 'identite'
  | 'diplome_certification'
  | 'justificatif_domicile'
  | 'devis'
  | 'facture'
  | 'contrat'
  | 'support_pedagogique'
  | 'confidentiel'
  | 'autre'
export type StatutPaiement = 'attendu' | 'paye' | 'en_retard' | 'annule'
export type StatutDevis = 'brouillon' | 'envoye' | 'accepte' | 'refuse' | 'expire'
export type StatutFacture = 'emise' | 'envoyee' | 'payee' | 'en_retard' | 'annulee'
export type StatutContrat = 'brouillon' | 'envoye' | 'signe' | 'resilie'
export type StatutCohorte = 'a_venir' | 'en_cours' | 'terminee'
/* Niveau d'une classe au sein d'une promotion (0074), dérivé automatiquement du niveau CECRL
   estimé au quiz écrit — voir src/lib/classesCollectif.ts. */
export type NiveauClasse = 'beginner' | 'intermediate' | 'advanced'
/* Créneau horaire d'une classe (0074), réglé au niveau établissement (etablissements.creneau_*). */
/* Clé d'un créneau horaire de classe. Simple texte depuis 0150 : la liste n'est plus figée à
   matin/midi/soir, l'administration l'allonge depuis l'écran Paramètres. Les trois clés
   d'origine restent celles des classes déjà créées. */
export type CreneauClasse = string
export type StatutRendezVous = 'en_attente' | 'confirme' | 'refuse' | 'annule'

/* Pièce déposée par un candidat formateur (0082), dans le bucket privé `candidatures`. */
export interface FichierCandidature {
  chemin: string
  nom: string
  type: 'cv' | 'diplome'
}

export type StatutTimesheet = 'soumis' | 'valide' | 'refuse'

/* Une séance déclarée sur un TimeSheet (0081), figée au moment de l'envoi. */
export interface LigneTimesheet {
  hour_ledger_id: string
  /* Null pour une prestation externe (0131), qui n'a pas de séance : `prestation_externe_id`
     prend alors le relais et `eleves` porte le nom du client. */
  session_id: string | null
  prestation_externe_id?: string | null
  debut: string | null
  /* Les élèves de la séance, ou — pour une prestation externe — « Corporate · <client> » : c'est
     l'intitulé de la ligne, affiché tel quel sur le relevé et sur la facture. */
  eleves: string
  heures: number
  /* Depuis 0126 (2026-10-12) : absents sur les relevés créés avant ce chantier. `type` vient de
     `hour_ledger.type_facturation` ; `taux`/`montant` sont l'estimation à l'envoi, puis la valeur
     figée dès la validation (voir api/admin/traiter-timesheet.ts). */
  type?: TypeFacturationLedger
  taux?: number | null
  montant?: number | null
}

export interface LigneFacturation {
  description: string
  quantite: number
  prix_unitaire_ht: number
  tva_pct: number
}

export interface VariableTemplate {
  cle: string
  label: string
  // Origine automatique de la valeur (voir `SourceVariable` dans lib/contrats.ts) : absent ou
  // vide quand la variable doit être ressaisie à chaque contrat.
  source?: string
  // Valeur suggérée quand `source` est absent — reprise telle quelle dans le champ de saisie au
  // lancement de l'approbation, mais reste modifiable par l'admin.
  valeur_defaut?: string
}

export interface Database {
  public: {
    Tables: {
      etablissements: {
        Row: {
          id: string
          nom: string
          slug: string
          specialite: string | null
          couleur_accent: string | null
          logo_url: string | null
          /* Forfait d'heures par défaut d'un étudiant en cours collectif (0069). */
          heures_forfait_collectif: number
          /* Nombre de jours avant une échéance à partir duquel la relance part (0070). */
          relance_echeance_jours: number
          /* Seuil de déclenchement de l'alerte « fin du volume d'heures » (modèle 5.3, 0095),
             en heures restantes. 5 par défaut, soit deux à trois séances. */
          seuil_alerte_heures_restantes: number
          /* Créneaux horaires des classes de cours collectif, réglables (0074) : 7h/12h/19h
             par défaut. */
          creneau_matin: string
          creneau_midi: string
          creneau_soir: string
          /* Section « Profil HOC » (0097, demande client du 2026-10-05) : identité
             administrative de l'établissement, réutilisée sur factures/devis/reçus/contrats.
             Colonnes publiques (même policy de lecture que `nom`/`specialite`) : le CIN de la
             directrice, lui, vit à part dans `etablissement_identite_privee`, admin seul. */
          directrice: string | null
          adresse: string | null
          telephone: string | null
          email: string | null
          site_web: string | null
          nif: string | null
          stat: string | null
          /* Forme juridique (0100, demande client du 2026-10-07) : dernière mention d'identité
             figée en dur dans les modèles de contrat (« [forme juridique à compléter] »). */
          forme_juridique: string | null
          /* Tampon de l'établissement (0104, demande client du 2026-10-09) : chemin dans le
             bucket Storage `tampons`, affiché sur factures/devis/contrats. `null` tant
             qu'aucun admin n'en a déposé un — aucun document n'en affiche alors. */
          tampon_path: string | null
          created_at: string
        }
        Insert: {
          id?: string
          nom: string
          slug: string
          specialite?: string | null
          couleur_accent?: string | null
          logo_url?: string | null
          heures_forfait_collectif?: number
          relance_echeance_jours?: number
          seuil_alerte_heures_restantes?: number
          creneau_matin?: string
          creneau_midi?: string
          creneau_soir?: string
          directrice?: string | null
          adresse?: string | null
          telephone?: string | null
          email?: string | null
          site_web?: string | null
          nif?: string | null
          stat?: string | null
          forme_juridique?: string | null
          tampon_path?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['etablissements']['Insert']>
        Relationships: []
      }
      profiles: {
        Row: {
          id: string
          etablissement_id: string
          prospect_id: string | null
          role: Role
          status: ProfileStatus
          nom: string | null
          prenom: string | null
          email: string | null
          telephone: string | null
          adresse: string | null
          ville: string | null
          /* Pays de résidence (0144, demande client du 2026-10-30), distinct de `ville`. */
          pays: string | null
          date_naissance: string | null
          lieu_naissance: string | null
          whatsapp: string | null
          /* Trois taux (0126, demande client du 2026-10-12), facturés selon le type de la
             séance — professeur uniquement, jamais pour un étudiant. */
          taux_horaire_individuel: number | null
          taux_horaire_duo: number | null
          taux_horaire_collectif: number | null
          /* Deux taux de plus (0130, demande client du 2026-10-19). Saisis et affichés sur la
             fiche, mais encore appliqués à aucune rémunération automatique : `type_facturation`
             ne connaît pas ces deux types de séance (voir le commentaire de 0130). */
          taux_horaire_corporate: number | null
          taux_horaire_chat_chill: number | null
          signature_path: string | null
          photo_path: string | null
          mot_de_passe_defini: boolean
          /* DUO (0054) : renseigné uniquement sur le profil « secondaire » (converti en second),
             pointe vers le profil « principal » qui porte réellement packages/sessions/
             paiements/contrats. Voir src/lib/duo.ts. */
          duo_partenaire_id: string | null
          duo_nom_groupe: string | null
          /* Mise en pause (0063, demande client du 2026-09-23) : motif obligatoire à la pause,
             conservé après une réactivation comme historique — jamais remis à null. */
          motif_pause: string | null
          pause_le: string | null
          pause_par: string | null
          /* Date à laquelle rappeler un étudiant mis en pause (0130, demande client du
             2026-10-19). Conservée après réactivation, comme `motif_pause`. */
          relance_prevue_le: string | null
          /* Professeur recruté encore en phase d'intégration (0082). */
          statut_integration: 'en_integration' | null
          /* Confirmation manuelle par l'admin, bouton « Complet ? » (0145, demande client du
             2026-10-30) — fait taire le badge « Dossier incomplet » même si téléphone/adresse/
             ville ne sont pas tous les trois renseignés. Étudiant uniquement. */
          dossier_complet_confirme: boolean
          created_at: string
        }
        Insert: {
          id: string
          etablissement_id: string
          prospect_id?: string | null
          role?: Role
          status?: ProfileStatus
          nom?: string | null
          prenom?: string | null
          email?: string | null
          telephone?: string | null
          adresse?: string | null
          ville?: string | null
          pays?: string | null
          date_naissance?: string | null
          lieu_naissance?: string | null
          whatsapp?: string | null
          taux_horaire_individuel?: number | null
          taux_horaire_duo?: number | null
          taux_horaire_collectif?: number | null
          taux_horaire_corporate?: number | null
          taux_horaire_chat_chill?: number | null
          signature_path?: string | null
          photo_path?: string | null
          mot_de_passe_defini?: boolean
          duo_partenaire_id?: string | null
          duo_nom_groupe?: string | null
          dossier_complet_confirme?: boolean
          motif_pause?: string | null
          pause_le?: string | null
          pause_par?: string | null
          relance_prevue_le?: string | null
          statut_integration?: 'en_integration' | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['profiles']['Insert']>
        Relationships: []
      }
      prospects: {
        Row: {
          id: string
          etablissement_id: string
          statut: ProspectStatut
          nom: string
          prenom: string
          email: string
          telephone: string | null
          langue_visee: string | null
          objectif: string | null
          disponibilites: string | null
          type_programme: TypeProgrammeProspect | null
          /* Tarif choisi par le prospect (0054), repris automatiquement en packages à la
             conversion pour individuel/duo. */
          tarif_choisi_id: string | null
          /* Le prospect commence par une heure d'essai avant de s'engager (0057). */
          essai_demande: boolean
          /* Durée de la séance d'essai (1 à 3 h), facturée à l'heure hors forfait (0078). */
          essai_heures: number
          duo_partenaire_id: string | null
          duo_nom_groupe: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          statut?: ProspectStatut
          nom: string
          prenom: string
          email: string
          telephone?: string | null
          langue_visee?: string | null
          objectif?: string | null
          disponibilites?: string | null
          type_programme?: TypeProgrammeProspect | null
          tarif_choisi_id?: string | null
          essai_demande?: boolean
          essai_heures?: number
          duo_partenaire_id?: string | null
          duo_nom_groupe?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['prospects']['Insert']>
        Relationships: []
      }
      diagnostic_calls: {
        Row: {
          id: string
          etablissement_id: string
          /* Exclusifs depuis 0158 : un diagnostic porte sur un PROSPECT (parcours commercial) ou
             sur un ÉTUDIANT créé à la main, jamais les deux, jamais aucun. */
          prospect_id: string | null
          student_id: string | null
          mene_par: string
          date_appel: string
          niveau_evalue: string | null
          notes: string | null
          rythme_convenu: string | null
          /* Questionnaire structuré rempli pendant l'appel (0050). Voir `ReponsesDiagnostic`
             dans src/lib/diagnostic.ts pour la liste des clés. */
          reponses: Record<string, string | string[] | undefined>
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          prospect_id?: string | null
          student_id?: string | null
          mene_par: string
          date_appel: string
          niveau_evalue?: string | null
          notes?: string | null
          rythme_convenu?: string | null
          reponses?: Record<string, string | string[] | undefined>
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['diagnostic_calls']['Insert']>
        Relationships: []
      }
      tarifs: {
        Row: {
          id: string
          etablissement_id: string
          type_programme: TypeProgrammeProspect
          titre: string
          prix: number
          unite: string
          heures: number | null
          description: string | null
          ordre: number
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          type_programme: TypeProgrammeProspect
          titre: string
          prix: number
          unite?: string
          heures?: number | null
          description?: string | null
          ordre?: number
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['tarifs']['Insert']>
        Relationships: []
      }
      temoignages: {
        Row: {
          id: string
          etablissement_id: string
          auteur_profile_id: string | null
          nom_affiche: string
          texte: string
          annee: number | null
          /* Fichier livré avec le site (témoignages historiques) OU chemin dans le bucket
             `photos-profil` (avis déposé par un élève) — jamais les deux (contrainte 0128). */
          photo_fichier: string | null
          photo_path: string | null
          statut: StatutTemoignage
          motif_refus: string | null
          ordre: number
          soumis_le: string
          decide_le: string | null
          decide_par: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          auteur_profile_id?: string | null
          nom_affiche: string
          texte: string
          annee?: number | null
          photo_fichier?: string | null
          photo_path?: string | null
          statut?: StatutTemoignage
          motif_refus?: string | null
          ordre?: number
          soumis_le?: string
          decide_le?: string | null
          decide_par?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['temoignages']['Insert']>
        Relationships: []
      }
      /* Section Events de la vitrine, alimentée depuis l'espace admin (0130, demande client du
         2026-10-19). Même principe que `temoignages` : seul un événement `publie` est lisible
         sans être connecté. */
      events: {
        Row: {
          id: string
          etablissement_id: string
          titre: string
          accroche: string | null
          description: string
          debut: string
          fin: string | null
          lieu: string | null
          /* Chemin dans le bucket public `events` — null pour une carte sans visuel. */
          image_path: string | null
          /* Les deux vont ensemble (contrainte `events_lien_complet`) : pas de bouton sans
             libellé, pas de libellé sans destination. */
          lien_url: string | null
          lien_libelle: string | null
          statut: StatutEvent
          ordre: number
          cree_par: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          titre: string
          accroche?: string | null
          description: string
          debut: string
          fin?: string | null
          lieu?: string | null
          image_path?: string | null
          lien_url?: string | null
          lien_libelle?: string | null
          statut?: StatutEvent
          ordre?: number
          cree_par?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['events']['Insert']>
        Relationships: []
      }
      /* Historique des relances (0130, demandes client 2, 4 et 7 du 2026-10-19) : un même
         prospect peut être relancé plusieurs fois, et chaque envoi laisse sa trace. Journal
         interne : ni l'élève relancé ni son professeur n'y ont accès. */
      relances: {
        Row: {
          id: string
          etablissement_id: string
          /* Exactement l'une des deux cibles est renseignée (contrainte
             `relances_une_seule_cible`) : un prospect, ou un étudiant déjà inscrit. */
          prospect_id: string | null
          student_id: string | null
          motif: MotifRelance
          destinataire_email: string
          modele_reference: string | null
          /* Un envoi refusé par Resend est tracé lui aussi : sans cela l'admin conclurait à tort
             qu'il n'a jamais relancé. */
          succes: boolean
          erreur: string | null
          envoyee_le: string
          envoyee_par: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          prospect_id?: string | null
          student_id?: string | null
          motif: MotifRelance
          destinataire_email: string
          modele_reference?: string | null
          succes?: boolean
          erreur?: string | null
          envoyee_le?: string
          envoyee_par?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['relances']['Insert']>
        Relationships: []
      }
      /* Jalons du parcours (0130, demandes client 5 et 8 du 2026-10-19) : la ligne naît quand le
         cron constate la moitié des heures consommées ou les 3 h restantes, elle notifie l'admin
         pour son suivi pédagogique, et c'est elle que l'élève remplit comme enquête de
         satisfaction. `total_heures_reference` entre dans la clé d'unicité : une prolongation de
         forfait déplace la moitié du parcours, donc rouvre un jalon. */
      jalons_parcours: {
        Row: {
          id: string
          etablissement_id: string
          student_id: string
          jalon: JalonParcours
          total_heures_reference: number
          heures_consommees_au_declenchement: number
          /* Professeur attitré au moment du déclenchement, figé : c'est lui que l'enquête
             évalue, même s'il change ensuite. */
          teacher_id: string | null
          /* Admin qui a demandé cette enquête (0179) ; null pour les jalons automatiques. */
          declenche_par: string | null
          declenche_le: string
          /* Null tant que l'élève n'a pas répondu — c'est ce qui fait qu'on le lui redemande. */
          note_globale: number | null
          note_pedagogie: number | null
          commentaire: string | null
          repondu_le: string | null
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_id: string
          jalon: JalonParcours
          total_heures_reference: number
          heures_consommees_au_declenchement: number
          teacher_id?: string | null
          declenche_par?: string | null
          declenche_le?: string
          note_globale?: number | null
          note_pedagogie?: number | null
          commentaire?: string | null
          repondu_le?: string | null
        }
        Update: Partial<Database['public']['Tables']['jalons_parcours']['Insert']>
        Relationships: []
      }
      /* Cours corporate et chat & chill (0131, demande client du 2026-10-19) : des prestations
         données hors cursus HOC, sans élève inscrit ni forfait. L'admin les crée depuis la fiche
         du professeur ; une fois terminées, elles créditent ses heures et se facturent sur son
         TimeSheet comme n'importe quelle séance. */
      prestations_externes: {
        Row: {
          id: string
          etablissement_id: string
          teacher_id: string
          type: TypePrestationExterne
          /* L'entreprise ou la personne pour qui la prestation est donnée — c'est l'intitulé de
             la ligne au TimeSheet. */
          client: string
          debut: string
          duree_minutes: number
          lieu: string | null
          notes: string | null
          statut: StatutPrestationExterne
          terminee_le: string | null
          terminee_par: string | null
          motif_annulation: string | null
          /* Rempli par le professeur APRÈS la clôture (0134) — à ne pas confondre avec `notes`,
             rempli avant, verrouillé dès que la prestation est terminée. */
          compte_rendu: string | null
          compte_rendu_le: string | null
          cree_par: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          teacher_id: string
          type: TypePrestationExterne
          client: string
          debut: string
          duree_minutes: number
          lieu?: string | null
          notes?: string | null
          statut?: StatutPrestationExterne
          terminee_le?: string | null
          terminee_par?: string | null
          motif_annulation?: string | null
          compte_rendu?: string | null
          compte_rendu_le?: string | null
          cree_par?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['prestations_externes']['Insert']>
        Relationships: []
      }
      teacher_assignments: {
        Row: {
          id: string
          etablissement_id: string
          student_id: string
          teacher_id: string
          langue: string | null
          date_debut: string
          date_fin: string | null
          motif_changement: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_id: string
          teacher_id: string
          langue?: string | null
          date_debut: string
          date_fin?: string | null
          motif_changement?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['teacher_assignments']['Insert']>
        Relationships: []
      }
      sessions: {
        Row: {
          id: string
          etablissement_id: string
          teacher_id: string
          type: SessionType
          debut: string
          duree_minutes: number
          statut: SessionStatut
          /* Vague (promotion) à laquelle la séance appartient (0069) : planning commun au
             groupe, et décompte d'heures appliqué à tous ses inscrits à la clôture. Toujours
             renseigné pour une séance de classe (dérivé de cohort_classes.cohort_id, 0074),
             pour ne pas casser la clôture ni le décompte existants. */
          cohort_id: string | null
          /* Classe de niveau au sein de la promotion (0074), si la séance en vient une. */
          cohort_class_id: string | null
          /* Identifiant partagé par toutes les séances créées dans le même lot (0123) — Planning
             prévisionnel ou récurrence créée depuis l'agenda. `null` pour une séance isolée. */
          serie_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          teacher_id: string
          type: SessionType
          debut: string
          duree_minutes: number
          statut?: SessionStatut
          cohort_id?: string | null
          cohort_class_id?: string | null
          serie_id?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['sessions']['Insert']>
        Relationships: []
      }
      session_modifications: {
        Row: {
          id: string
          session_id: string
          etablissement_id: string
          modifie_par: string
          // 'reportee'/'absence_comptabilisee' (0085) : décision prise à la clôture d'une séance en
          // présence d'un absent, voir api/professeur/cloturer-seance.ts.
          // 'presence_corrigee' (0178) : émargement repris APRÈS la clôture, voir
          // api/professeur/corriger-presence.ts.
          type_modification: 'reprogrammee' | 'annulee' | 'reportee' | 'absence_comptabilisee' | 'presence_corrigee'
          ancien_debut: string
          nouveau_debut: string | null
          ancienne_duree_minutes: number
          nouvelle_duree_minutes: number | null
          justificatif: string | null
          /* Capacité réelle de l'acteur au moment d'agir (0132), jamais recalculée à la lecture :
             un admin plateforme garde une ligne `profiles` rattachée à SON établissement
             d'origine, invisible via RLS à un autre admin dès que la séance appartient à un
             établissement différent — d'où « Utilisateur inconnu » affiché à tort. */
          modifie_par_est_admin: boolean
          created_at: string
        }
        Insert: {
          id?: string
          session_id: string
          etablissement_id: string
          modifie_par: string
          type_modification: 'reprogrammee' | 'annulee' | 'reportee' | 'absence_comptabilisee' | 'presence_corrigee'
          ancien_debut: string
          nouveau_debut?: string | null
          ancienne_duree_minutes: number
          nouvelle_duree_minutes?: number | null
          justificatif?: string | null
          modifie_par_est_admin?: boolean
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['session_modifications']['Insert']>
        Relationships: []
      }
      session_enrollments: {
        Row: {
          id: string
          session_id: string
          student_id: string
          teacher_assignment_id: string | null
          invitation_statut: InvitationStatut
          present: boolean | null
          minutes_connecte: number | null
          created_at: string
        }
        Insert: {
          id?: string
          session_id: string
          student_id: string
          teacher_assignment_id?: string | null
          invitation_statut?: InvitationStatut
          present?: boolean | null
          minutes_connecte?: number | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['session_enrollments']['Insert']>
        /* Déclarée pour que `sessions.select('*, session_enrollments(*)')` se type : ce fichier
           est tenu à la main, et `Relationships: []` partout empêchait toute jointure côté
           types, alors que PostgREST la fait très bien (la clé étrangère existe depuis 0012). */
        Relationships: [
          {
            foreignKeyName: 'session_enrollments_session_id_fkey'
            columns: ['session_id']
            isOneToOne: false
            referencedRelation: 'sessions'
            referencedColumns: ['id']
          },
        ]
      }
      demandes_forfait: {
        Row: {
          id: string
          etablissement_id: string
          student_id: string
          heures_demandees: number
          message: string | null
          statut: 'en_attente' | 'validee' | 'refusee'
          package_id: string | null
          motif_refus: string | null
          created_at: string
          decidee_le: string | null
          decidee_par_profile_id: string | null
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_id: string
          heures_demandees: number
          message?: string | null
          statut?: 'en_attente' | 'validee' | 'refusee'
          package_id?: string | null
          motif_refus?: string | null
          created_at?: string
          decidee_le?: string | null
          decidee_par_profile_id?: string | null
        }
        Update: Partial<Database['public']['Tables']['demandes_forfait']['Insert']>
        Relationships: []
      }
      packages: {
        Row: {
          id: string
          etablissement_id: string
          student_id: string
          type_programme: TypeProgrammeProspect
          total_heures: number
          montant: number | null
          echeance: string | null
          essai: boolean
          tarif_vise_id: string | null
          /* 'prolonge' (0115) : cette tranche d'essai est close parce qu'une tranche
             supplémentaire a pris le relais — ce n'est pas une décision finale, qui se prend
             toujours sur la dernière tranche. */
          essai_resultat: 'poursuivi' | 'arrete' | 'prolonge' | null
          essai_decide_le: string | null
          /* Horodatage de l'e-mail « il vous reste X heures » (modèle 5.3, 0095) — null = jamais
             alerté. Marqué une seule fois par forfait, sinon le cron enverrait l'alerte chaque
             matin tant que le restant reste sous le seuil. */
          email_fin_heures_le: string | null
          /* Classe de niveau que couvre ce forfait collectif (0146). Informatif et financier :
             les heures suivies se comptent toujours sur `sessions.cohort_class_id`, jamais ici
             (voir lib/classesCollectif.ts). Null pour un forfait individuel/DUO. */
          cohort_class_id: string | null
          /* Forfait soldé parce qu'un suivant a pris le relais lors d'une montée de classe
             (0146). Jamais remis à null : c'est un historique, pas un état. */
          clos_le: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_id: string
          type_programme?: TypeProgrammeProspect
          total_heures: number
          montant?: number | null
          echeance?: string | null
          essai?: boolean
          tarif_vise_id?: string | null
          essai_resultat?: 'poursuivi' | 'arrete' | 'prolonge' | null
          essai_decide_le?: string | null
          email_fin_heures_le?: string | null
          cohort_class_id?: string | null
          clos_le?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['packages']['Insert']>
        Relationships: []
      }
      cohorts: {
        Row: {
          id: string
          etablissement_id: string
          nom: string
          langue: string | null
          date_debut: string
          date_fin: string
          capacite_max: number | null
          statut: StatutCohorte
          /* Professeur qui accompagne la vague (0069). */
          teacher_id: string | null
          /* Surcharge du forfait d'heures de l'établissement pour cette vague (0069). */
          heures_forfait: number | null
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          nom: string
          langue?: string | null
          date_debut: string
          date_fin: string
          capacite_max?: number | null
          statut?: StatutCohorte
          teacher_id?: string | null
          heures_forfait?: number | null
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['cohorts']['Insert']>
        Relationships: []
      }
      /* Classe de niveau au sein d'une promotion (0074) : niveau, créneau et professeur
         propres, plusieurs classes du même niveau pouvant coexister (règle des 3-7 élèves). */
      cohort_classes: {
        Row: {
          id: string
          etablissement_id: string
          cohort_id: string
          niveau: NiveauClasse
          nom: string | null
          creneau: CreneauClasse
          teacher_id: string | null
          created_by_profile_id: string
          created_at: string
          /* Période de cours propre à la classe (0143) : nullable, distincte de celle de la
             vague (cohorts.date_debut/date_fin). */
          date_debut: string | null
          date_fin: string | null
        }
        Insert: {
          id?: string
          etablissement_id: string
          cohort_id: string
          niveau: NiveauClasse
          nom?: string | null
          creneau?: CreneauClasse
          teacher_id?: string | null
          created_by_profile_id: string
          created_at?: string
          date_debut?: string | null
          date_fin?: string | null
        }
        Update: Partial<Database['public']['Tables']['cohort_classes']['Insert']>
        Relationships: []
      }
      /* Co-professeur(s) d'une classe de niveau (0142, « co-enseignant actif ») : additionnels
         au titulaire (cohort_classes.teacher_id), sur le modèle de teacher_assignments (0138). */
      cohort_class_teachers: {
        Row: {
          id: string
          etablissement_id: string
          cohort_class_id: string
          teacher_id: string
          assigned_by_profile_id: string
          motif: string | null
          created_at: string
          removed_at: string | null
          removed_motif: string | null
          removed_by_profile_id: string | null
        }
        Insert: {
          id?: string
          etablissement_id: string
          cohort_class_id: string
          teacher_id: string
          assigned_by_profile_id: string
          motif?: string | null
          created_at?: string
          removed_at?: string | null
          removed_motif?: string | null
          removed_by_profile_id?: string | null
        }
        Update: Partial<Database['public']['Tables']['cohort_class_teachers']['Insert']>
        Relationships: []
      }
      quiz_questions: {
        Row: {
          id: string
          etablissement_id: string
          ordre: number
          enonce: string
          options: string[]
          /* Index dans `options`, jamais exposé au visiteur (0051). */
          bonne_reponse: number
          actif: boolean
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          ordre: number
          enonce: string
          options: string[]
          bonne_reponse: number
          actif?: boolean
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['quiz_questions']['Insert']>
        Relationships: []
      }
      creneaux_test_positionnement: {
        Row: {
          id: string
          etablissement_id: string
          cohort_id: string
          debut: string
          duree_minutes: number
          capacite_max: number | null
          lien_visio: string | null
          /* Événement Google Calendar correspondant, pour déplacer/supprimer le lien Meet
             quand le créneau est modifié ou retiré (0053). */
          google_event_id: string | null
          actif: boolean
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          cohort_id: string
          debut: string
          duree_minutes?: number
          capacite_max?: number | null
          lien_visio?: string | null
          google_event_id?: string | null
          actif?: boolean
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['creneaux_test_positionnement']['Insert']>
        Relationships: []
      }
      test_positionnement_inscriptions: {
        Row: {
          id: string
          etablissement_id: string
          creneau_id: string
          prospect_id: string
          reponses: { question_id: string; choix: number | null }[]
          score: number
          total: number
          niveau_estime: string | null
          /* Niveau arrêté par l'admin au test oral (0118) : fait foi sur `niveau_estime`. */
          niveau_final: string | null
          bilan: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          creneau_id: string
          prospect_id: string
          reponses?: { question_id: string; choix: number | null }[]
          score?: number
          total?: number
          niveau_estime?: string | null
          niveau_final?: string | null
          bilan?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['test_positionnement_inscriptions']['Insert']>
        Relationships: []
      }
      cohort_enrollments: {
        Row: {
          id: string
          etablissement_id: string
          cohort_id: string
          /* Classe de niveau assignée au sein de la promotion (0074). Nullable : vague legacy
             sans classes, ou étudiant en attente d'affectation. */
          cohort_class_id: string | null
          student_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          cohort_id: string
          cohort_class_id?: string | null
          student_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['cohort_enrollments']['Insert']>
        Relationships: []
      }
      /* Corrections manuelles du compteur d'heures d'un élève (0159), saisies depuis l'espace
         admin. Une correction donne UNE ou DEUX écritures dans `hour_ledger` — celle de
         l'élève, et celle du professeur si l'admin a choisi de répercuter. */
      ajustements_heures: {
        Row: {
          id: string
          etablissement_id: string
          student_id: string
          /* Renseigné seulement si la correction a été répercutée sur un professeur, désigné
             par l'admin — jamais deviné (un élève peut en avoir plusieurs depuis 0138). */
          teacher_id: string | null
          heures_avant: number
          heures_apres: number
          justification: string
          ajuste_par: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_id: string
          teacher_id?: string | null
          heures_avant: number
          heures_apres: number
          justification: string
          ajuste_par: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['ajustements_heures']['Insert']>
        Relationships: []
      }
      hour_ledger: {
        Row: {
          id: string
          etablissement_id: string
          /* Null pour une prestation externe (0131) ou une reprise d'antériorité (0140) :
             l'écriture porte alors `prestation_externe_id` ou `package_id`. Exactement une des
             trois sources est renseignée. */
          session_id: string | null
          prestation_externe_id: string | null
          /* Heures suivies AVANT la mise en service, reprises sur le forfait lui-même (0140).
             Toujours un débit d'élève, une seule reprise par forfait. */
          package_id: string | null
          /* Correction manuelle du compteur, saisie par un admin (0159). Quatrième origine,
             exclusive avec les trois autres. `heures` peut être NÉGATIF : c'est ainsi qu'on
             retire des heures sans réécrire les écritures d'origine. */
          ajustement_id: string | null
          /* Classe de niveau dans laquelle une CORRECTION s'applique (0177) — renseignée sur les
             seules écritures qui portent `ajustement_id`, contrainte en base. Sans elle, la
             correction d'un élève collectif restait invisible : la portée classe de 0146 ne
             savait la rattacher ni à une séance ni à un forfait. */
          cohort_class_id: string | null
          student_id: string | null
          teacher_id: string | null
          type_ecriture: LedgerType
          heures: number
          teacher_payment_id: string | null
          /* TimeSheet sur lequel ce crédit a été déclaré (0081). */
          timesheet_id: string | null
          /* Type de séance figé à la clôture, pour choisir le taux horaire applicable (0126).
             OBLIGATOIRE depuis 0127, et requis à l'insertion ci-dessous : tant qu'il pouvait être
             omis, une écriture sans type retombait en silence sur le taux individuel et
             sous-payait les séances collectives (incident du 2026-10-13). Le compilateur refuse
             désormais tout `insert` qui l'oublierait. */
          type_facturation: TypeFacturationLedger
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          session_id?: string | null
          prestation_externe_id?: string | null
          package_id?: string | null
          ajustement_id?: string | null
          cohort_class_id?: string | null
          student_id?: string | null
          teacher_id?: string | null
          type_ecriture: LedgerType
          heures: number
          teacher_payment_id?: string | null
          timesheet_id?: string | null
          type_facturation: TypeFacturationLedger
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['hour_ledger']['Insert']>
        Relationships: []
      }
      candidatures_formateurs: {
        Row: {
          id: string
          etablissement_id: string
          prenom: string
          nom: string
          email: string
          telephone: string | null
          ville: string | null
          motivation: string
          experiences: string
          diplome_declare: 'licence_anglais' | 'tefl' | 'licence_et_tefl' | 'autre'
          diplome_autre_precision: string | null
          fichiers: FichierCandidature[]
          statut: 'recue' | 'preselection' | 'tests' | 'simulation' | 'integration' | 'integre' | 'refusee'
          documents_verifies: boolean
          preselection: Record<string, string | number | boolean | null | undefined>
          tests: Record<string, unknown>
          simulation: Record<string, string | number | boolean | null | undefined>
          integration: Record<string, { fait?: boolean; date?: string | null } | undefined>
          notes: string | null
          motif_refus: string | null
          professeur_id: string | null
          /* Retrait de la candidature du recrutement (0156), à n'importe quelle étape. Non nul =
             hors des listes et des compteurs. Ne supprime pas la personne. */
          supprime_le: string | null
          supprime_par: string | null
          motif_suppression: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          prenom: string
          nom: string
          email: string
          telephone?: string | null
          ville?: string | null
          motivation: string
          experiences: string
          diplome_declare: 'licence_anglais' | 'tefl' | 'licence_et_tefl' | 'autre'
          diplome_autre_precision?: string | null
          fichiers?: FichierCandidature[]
          statut?: 'recue' | 'preselection' | 'tests' | 'simulation' | 'integration' | 'integre' | 'refusee'
          documents_verifies?: boolean
          preselection?: Record<string, string | number | boolean | null | undefined>
          tests?: Record<string, unknown>
          simulation?: Record<string, string | number | boolean | null | undefined>
          integration?: Record<string, { fait?: boolean; date?: string | null } | undefined>
          notes?: string | null
          motif_refus?: string | null
          professeur_id?: string | null
          supprime_le?: string | null
          supprime_par?: string | null
          motif_suppression?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['candidatures_formateurs']['Insert']>
        Relationships: []
      }
      /* Bonus accordé à un professeur au renouvellement ou au prolongement du forfait d'un de
         ses élèves (0162, demande client du 2026-11-17). Pas d'heures : un bonus ne peut pas
         vivre dans `hour_ledger`, dont chaque ligne est un volume horaire qui sert aussi à
         calculer les heures restantes d'un élève. Il emprunte en revanche sa convention de
         « payé » — `teacher_payment_id` renseigné (0029). */
      bonus_professeur: {
        Row: {
          id: string
          etablissement_id: string
          teacher_id: string
          montant: number
          motif: string
          /* Le forfait qui a motivé le bonus. Null pour un bonus saisi librement, ou dont le
             forfait d'origine a été supprimé depuis (`on delete set null`). */
          package_id: string | null
          student_id: string | null
          /* Renseigné à la validation du relevé qui porte ce bonus : c'est ce qui le rend
             « payé », et ce qui interdit dès lors d'en modifier le montant (trigger 0162). */
          teacher_payment_id: string | null
          timesheet_id: string | null
          accorde_le: string
          accorde_par: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          teacher_id: string
          montant: number
          motif: string
          package_id?: string | null
          student_id?: string | null
          teacher_payment_id?: string | null
          timesheet_id?: string | null
          accorde_le?: string
          accorde_par: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['bonus_professeur']['Insert']>
        Relationships: []
      }
      /* Prestation ponctuelle attribuee par l'administration a un professeur, hors catalogue
         (0163, demande client du 2026-11-17). A ne pas confondre avec `prestations_externes`
         (0131) : celle-la se remunere AUX HEURES au taux corporate/chat & chill, celle-ci porte
         son PROPRE montant, decide au cas par cas — c'est precisement ce qui la fait sortir de
         ce qui est deja defini dans HOC. Payee comme un bonus : `teacher_payment_id` renseigne
         a la validation du releve (0029). */
      prestations_extra: {
        Row: {
          id: string
          etablissement_id: string
          teacher_id: string
          /* Libre : la table existe pour accueillir ce qu'aucune liste fermee ne prevoit. */
          type_prestation: string
          montant: number
          /* Informative : elle decrit la prestation, elle ne calcule pas le montant. */
          duree_minutes: number | null
          date_prestation: string
          lieu: string | null
          /* Seule `validee` part au releve d'heures. */
          statut: 'planifiee' | 'validee' | 'annulee'
          notes: string | null
          teacher_payment_id: string | null
          timesheet_id: string | null
          cree_par: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          teacher_id: string
          type_prestation: string
          montant: number
          duree_minutes?: number | null
          date_prestation: string
          lieu?: string | null
          statut?: 'planifiee' | 'validee' | 'annulee'
          notes?: string | null
          teacher_payment_id?: string | null
          timesheet_id?: string | null
          cree_par: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['prestations_extra']['Insert']>
        Relationships: []
      }
      timesheets: {
        Row: {
          id: string
          etablissement_id: string
          teacher_id: string
          numero: string
          periode_debut: string
          periode_fin: string
          total_heures: number
          taux_horaire: number | null
          montant: number | null
          lignes: LigneTimesheet[]
          commentaire: string | null
          statut: StatutTimesheet
          motif_refus: string | null
          /* Modification par l'admin à la validation (0126, demande client du 2026-10-12) : motif
             obligatoire dès qu'au moins une ligne est retirée avant de valider. NULL si le relevé
             a été validé sans y toucher. */
          justificatif_modification: string | null
          lignes_retirees: LigneTimesheet[]
          soumis_le: string
          traite_le: string | null
          traite_par: string | null
          teacher_payment_id: string | null
          invoice_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          teacher_id: string
          numero: string
          periode_debut: string
          periode_fin: string
          total_heures: number
          taux_horaire?: number | null
          montant?: number | null
          lignes?: LigneTimesheet[]
          commentaire?: string | null
          statut?: StatutTimesheet
          motif_refus?: string | null
          justificatif_modification?: string | null
          lignes_retirees?: LigneTimesheet[]
          soumis_le?: string
          traite_le?: string | null
          traite_par?: string | null
          teacher_payment_id?: string | null
          invoice_id?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['timesheets']['Insert']>
        Relationships: []
      }
      google_integrations: {
        Row: {
          etablissement_id: string
          google_email: string
          refresh_token_chiffre: string
          scope: string | null
          connecte_par: string | null
          connecte_le: string
          derniere_erreur: string | null
        }
        Insert: {
          etablissement_id: string
          google_email: string
          refresh_token_chiffre: string
          scope?: string | null
          connecte_par?: string | null
          connecte_le?: string
          derniere_erreur?: string | null
        }
        Update: Partial<Database['public']['Tables']['google_integrations']['Insert']>
        Relationships: []
      }
      etablissement_identite_privee: {
        Row: {
          etablissement_id: string
          cin_directrice: string | null
          updated_at: string
        }
        Insert: {
          etablissement_id: string
          cin_directrice?: string | null
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['etablissement_identite_privee']['Insert']>
        Relationships: []
      }
      google_integrations_personnelles: {
        Row: {
          profile_id: string
          etablissement_id: string
          google_email: string
          refresh_token_chiffre: string
          scope: string | null
          connecte_le: string
          derniere_erreur: string | null
        }
        Insert: {
          profile_id: string
          etablissement_id: string
          google_email: string
          refresh_token_chiffre: string
          scope?: string | null
          connecte_le?: string
          derniere_erreur?: string | null
        }
        Update: Partial<Database['public']['Tables']['google_integrations_personnelles']['Insert']>
        Relationships: []
      }
      video_sessions: {
        Row: {
          id: string
          session_id: string
          provider: string | null
          room_ref: string | null
          statut: string | null
          enregistrement_url: string | null
          google_event_id: string | null
          organisateur_email: string | null
          created_at: string
        }
        Insert: {
          id?: string
          session_id: string
          provider?: string | null
          room_ref?: string | null
          statut?: string | null
          enregistrement_url?: string | null
          google_event_id?: string | null
          organisateur_email?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['video_sessions']['Insert']>
        /* `session_id` est UNIQUE (0013) : une séance a au plus une visio, d'où `isOneToOne`. */
        Relationships: [
          {
            foreignKeyName: 'video_sessions_session_id_fkey'
            columns: ['session_id']
            isOneToOne: true
            referencedRelation: 'sessions'
            referencedColumns: ['id']
          },
        ]
      }
      documents: {
        Row: {
          id: string
          etablissement_id: string
          owner_profile_id: string
          owner_role: Role
          uploaded_by_profile_id: string
          categorie: CategorieDocument
          /* Étiquette libre d'une catégorie personnalisée (0109) — n'a de sens que lorsque
             `categorie === 'autre'`, sinon toujours `null`. */
          categorie_libre: string | null
          nom_original: string
          mime_type: string
          taille_octets: number
          storage_path: string
          etablissement_wide: boolean
          /* Dossier de classement (0058). Nul = racine de l'espace documentaire. */
          dossier_id: string | null
          /* Support de cours joint à un compte rendu (0087, demande client du 2026-09-30) — nul
             pour tout document déposé autrement. `on delete set null` : supprimer le compte
             rendu ne doit pas faire disparaître la ligne à l'aveugle côté base, voir
             api/admin/supprimer-compte-rendu.ts pour le nettoyage explicite. */
          session_report_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          owner_profile_id: string
          // Écrasé par le trigger documents_before_insert (migration 0018) : jamais fait
          // confiance depuis le client, mais requis par le type Row — envoyer une valeur
          // quelconque, elle sera recalculée côté serveur.
          owner_role?: Role
          uploaded_by_profile_id: string
          categorie?: CategorieDocument
          categorie_libre?: string | null
          nom_original: string
          mime_type: string
          taille_octets: number
          // Écrasé par le même trigger — ne jamais fournir de valeur côté client.
          storage_path?: string
          etablissement_wide?: boolean
          dossier_id?: string | null
          session_report_id?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['documents']['Insert']>
        Relationships: []
      }
      /* Créneaux horaires proposés aux classes de niveau (0150) : liste libre, tenue par
         l'administration depuis l'écran Paramètres. `cle` est ce que porte
         `cohort_classes.creneau`. */
      creneaux_classes: {
        Row: {
          id: string
          etablissement_id: string
          cle: string
          libelle: string
          heure: string
          ordre: number
          actif: boolean
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          cle: string
          libelle: string
          heure: string
          ordre?: number
          actif?: boolean
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['creneaux_classes']['Insert']>
        Relationships: []
      }
      document_dossiers: {
        Row: {
          id: string
          etablissement_id: string
          proprietaire_profile_id: string
          proprietaire_role: Role
          parent_id: string | null
          nom: string
          /* Dossier de la bibliothèque commune (0149) : il appartient à l'établissement, pas à
             `proprietaire_profile_id`, qui n'y garde que la trace de qui l'a créé. */
          etablissement_wide: boolean
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          proprietaire_profile_id: string
          etablissement_wide?: boolean
          // Recalculé par le trigger document_dossiers_avant_ecriture (0058), comme
          // documents.owner_role : jamais fait confiance depuis le navigateur.
          proprietaire_role?: Role
          parent_id?: string | null
          nom: string
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['document_dossiers']['Insert']>
        Relationships: []
      }
      document_partages: {
        Row: {
          id: string
          document_id: string
          destinataire_profile_id: string
          partage_par_profile_id: string
          /* Figé à l'insertion par trigger (0060) : le destinataire ne peut pas toujours lire
             le profil de l'émetteur. */
          partage_par_nom: string | null
          /* Symétrique côté destinataire (0114) : l'émetteur, ou le propriétaire du document
             consultant la liste de ses partages, ne peut pas toujours lire le profil du
             destinataire. */
          destinataire_nom: string | null
          message: string | null
          created_at: string
        }
        Insert: {
          id?: string
          document_id: string
          destinataire_profile_id: string
          partage_par_profile_id: string
          partage_par_nom?: string | null
          destinataire_nom?: string | null
          message?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['document_partages']['Insert']>
        Relationships: []
      }
      /* Partage d'un DOSSIER (0155), à ne pas confondre avec `document_partages` juste au-dessus,
         qui ne porte que sur un fichier. Un dossier partagé couvre aussi ses sous-dossiers et ce
         qui y sera déposé plus tard, et peut accorder le droit d'y écrire. */
      document_dossier_partages: {
        Row: {
          id: string
          dossier_id: string
          destinataire_profile_id: string
          partage_par_profile_id: string
          niveau: 'lecture' | 'ecriture'
          message: string | null
          /* Figés à l'insertion par trigger, même raison qu'en 0060/0114 pour les fichiers :
             chacun des deux ne peut pas toujours lire le profil de l'autre. */
          partage_par_nom: string | null
          destinataire_nom: string | null
          created_at: string
        }
        Insert: {
          id?: string
          dossier_id: string
          destinataire_profile_id: string
          partage_par_profile_id: string
          niveau: 'lecture' | 'ecriture'
          message?: string | null
          partage_par_nom?: string | null
          destinataire_nom?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['document_dossier_partages']['Insert']>
        Relationships: []
      }
      document_permissions: {
        Row: {
          id: string
          document_id: string
          profile_id: string
          niveau: 'lecture' | 'ecriture'
          created_at: string
        }
        Insert: {
          id?: string
          document_id: string
          profile_id: string
          niveau: 'lecture' | 'ecriture'
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['document_permissions']['Insert']>
        Relationships: []
      }
      session_reports: {
        Row: {
          id: string
          etablissement_id: string
          session_id: string
          teacher_id: string
          /* Template structuré du compte rendu (0052) — voir src/lib/compteRendu.ts pour le
             détail des champs et des valeurs autorisées. */
          objectifs: string[]
          lecons_abordees: string | null
          contenu_cours: string | null
          nouveau_vocabulaire: string | null
          erreurs_importantes: string | null
          points_forts: string | null
          points_a_ameliorer: string | null
          devoirs: string | null
          progres: string | null
          priorites_prochain_cours: string | null
          conseils_prochain_professeur: string | null
          remarques: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          session_id: string
          teacher_id: string
          objectifs?: string[]
          lecons_abordees?: string | null
          contenu_cours?: string | null
          nouveau_vocabulaire?: string | null
          erreurs_importantes?: string | null
          points_forts?: string | null
          points_a_ameliorer?: string | null
          devoirs?: string | null
          progres?: string | null
          priorites_prochain_cours?: string | null
          conseils_prochain_professeur?: string | null
          remarques?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['session_reports']['Insert']>
        Relationships: []
      }
      student_payments: {
        Row: {
          id: string
          etablissement_id: string
          student_id: string | null
          prospect_id: string | null
          package_id: string | null
          montant: number
          devise: string
          statut: StatutPaiement
          moyen_paiement: string | null
          date_echeance: string | null
          date_paiement: string | null
          reference: string | null
          notes: string | null
          /* Cumul des versements enregistrés, tenu à jour par trigger (0049). Le statut
             « payé partiellement » s'en déduit, il n'existe pas dans l'enum. */
          montant_regle: number
          supprime_le: string | null
          supprime_par: string | null
          motif_suppression: string | null
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_id?: string | null
          prospect_id?: string | null
          package_id?: string | null
          montant: number
          devise?: string
          statut?: StatutPaiement
          moyen_paiement?: string | null
          date_echeance?: string | null
          date_paiement?: string | null
          reference?: string | null
          notes?: string | null
          montant_regle?: number
          supprime_le?: string | null
          supprime_par?: string | null
          motif_suppression?: string | null
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['student_payments']['Insert']>
        Relationships: []
      }
      teacher_payments: {
        Row: {
          id: string
          etablissement_id: string
          teacher_id: string
          periode_debut: string | null
          periode_fin: string | null
          montant: number
          devise: string
          statut: StatutPaiement
          moyen_paiement: string | null
          date_echeance: string | null
          date_paiement: string | null
          reference: string | null
          notes: string | null
          mode_remuneration: 'horaire' | 'mensuel'
          montant_regle: number
          supprime_le: string | null
          supprime_par: string | null
          motif_suppression: string | null
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          teacher_id: string
          periode_debut?: string | null
          periode_fin?: string | null
          montant: number
          devise?: string
          statut?: StatutPaiement
          moyen_paiement?: string | null
          date_echeance?: string | null
          date_paiement?: string | null
          reference?: string | null
          notes?: string | null
          mode_remuneration?: 'horaire' | 'mensuel'
          montant_regle?: number
          supprime_le?: string | null
          supprime_par?: string | null
          motif_suppression?: string | null
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['teacher_payments']['Insert']>
        Relationships: []
      }
      paiement_versements: {
        Row: {
          id: string
          etablissement_id: string
          /* Exactement l'un des deux est renseigné (contrainte
             paiement_versements_une_seule_cible, 0049). */
          student_payment_id: string | null
          teacher_payment_id: string | null
          montant: number
          date_versement: string
          moyen_paiement: string | null
          reference: string | null
          notes: string | null
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_payment_id?: string | null
          teacher_payment_id?: string | null
          montant: number
          date_versement?: string
          moyen_paiement?: string | null
          reference?: string | null
          notes?: string | null
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['paiement_versements']['Insert']>
        Relationships: []
      }
      paiement_echeances: {
        Row: {
          id: string
          etablissement_id: string
          student_payment_id: string
          libelle: string | null
          montant: number
          date_echeance: string
          relance_envoyee_le: string | null
          reglee_le: string | null
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_payment_id: string
          libelle?: string | null
          montant: number
          date_echeance: string
          relance_envoyee_le?: string | null
          reglee_le?: string | null
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['paiement_echeances']['Insert']>
        Relationships: []
      }
      quotes: {
        Row: {
          id: string
          etablissement_id: string
          student_id: string
          numero: string
          statut: StatutDevis
          objet: string | null
          lignes: LigneFacturation[]
          montant_ht: number
          montant_tva: number
          montant_ttc: number
          date_emission: string
          date_validite: string | null
          notes: string | null
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_id: string
          numero: string
          statut?: StatutDevis
          objet?: string | null
          lignes?: LigneFacturation[]
          montant_ht?: number
          montant_tva?: number
          montant_ttc?: number
          date_emission?: string
          date_validite?: string | null
          notes?: string | null
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['quotes']['Insert']>
        Relationships: []
      }
      invoices: {
        Row: {
          id: string
          etablissement_id: string
          /* Exactement l'un des deux est renseigné (contrainte invoices_destinataire_unique,
             0029) : student_id pour une facture/reçu étudiant, teacher_id pour une facture
             professeur. */
          student_id: string | null
          teacher_id: string | null
          quote_id: string | null
          payment_id: string | null
          teacher_payment_id: string | null
          numero: string
          statut: StatutFacture
          objet: string | null
          lignes: LigneFacturation[]
          montant_ht: number
          montant_tva: number
          montant_ttc: number
          date_emission: string
          date_echeance: string | null
          date_paiement: string | null
          notes: string | null
          /* Horodatage de l'e-mail annonçant ce reçu/facture à l'élève (modèle 2.3, 0095) —
             null = jamais annoncé. Le reçu naît d'un trigger (0030), qui ne peut pas envoyer
             d'e-mail : c'est le cron quotidien qui reprend les reçus non marqués. */
          email_envoye_le: string | null
          notifie_le: string | null
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_id?: string | null
          teacher_id?: string | null
          quote_id?: string | null
          payment_id?: string | null
          teacher_payment_id?: string | null
          numero: string
          statut?: StatutFacture
          objet?: string | null
          lignes?: LigneFacturation[]
          montant_ht?: number
          montant_tva?: number
          montant_ttc?: number
          date_emission?: string
          date_echeance?: string | null
          date_paiement?: string | null
          notes?: string | null
          email_envoye_le?: string | null
          notifie_le?: string | null
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['invoices']['Insert']>
        Relationships: []
      }
      notifications: {
        Row: {
          id: string
          etablissement_id: string
          destinataire_profile_id: string
          type: string
          titre: string
          message: string | null
          lien: string | null
          lu: boolean
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          destinataire_profile_id: string
          type: string
          titre: string
          message?: string | null
          lien?: string | null
          lu?: boolean
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['notifications']['Insert']>
        Relationships: []
      }
      /* Messagerie interne (0090) : un humain écrit à un humain, avec objet et fil de réponses —
         à ne pas confondre avec `notifications`, signal système à sens unique. Le contenu est
         immuable après envoi (trigger `messages_contenu_immuable`), seul `lu` bouge. */
      messages: {
        Row: {
          id: string
          etablissement_id: string
          expediteur_profile_id: string
          destinataire_profile_id: string
          objet: string
          corps: string
          parent_id: string | null
          lu: boolean
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          expediteur_profile_id: string
          destinataire_profile_id: string
          objet: string
          corps: string
          parent_id?: string | null
          lu?: boolean
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['messages']['Insert']>
        Relationships: []
      }
      /* Modèles d'e-mails du parcours apprenant (0091), repris du document client
         « HOC_Templates_emails_apprenants ». `reference` (« 1.1 », « 4.6 »…) est la clé stable
         par laquelle les envois automatiques retrouvent leur modèle. */
      email_templates: {
        Row: {
          id: string
          etablissement_id: string
          reference: string | null
          categorie: string
          nom: string
          objet: string
          corps: string
          quand: string | null
          piece_jointe_attendue: string | null
          /* Document de la bibliothèque commune attaché à chaque envoi (0152) — distinct de
             `piece_jointe_attendue`, qui n'est qu'un rappel écrit pour l'administration. */
          piece_jointe_document_id: string | null
          ordre: number
          actif: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          reference?: string | null
          categorie: string
          nom: string
          objet: string
          corps: string
          quand?: string | null
          piece_jointe_attendue?: string | null
          piece_jointe_document_id?: string | null
          ordre?: number
          actif?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['email_templates']['Insert']>
        Relationships: []
      }
      /* Journal des envois, qui sert aussi de tiroir à brouillons (choix client du 2026-10-01 :
         « Enregistrer » met le mail préparé de côté sans toucher au modèle). */
      email_envois: {
        Row: {
          id: string
          etablissement_id: string
          template_id: string | null
          destinataires_profile_ids: string[]
          copies_profile_ids: string[]
          destinataires_emails: string[]
          objet: string
          corps: string
          piece_jointe_nom: string | null
          piece_jointe_chemin: string | null
          statut: 'brouillon' | 'envoye' | 'echec' | 'prepare' | 'interne'
          erreur: string | null
          envoye_le: string | null
          cree_par_profile_id: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          template_id?: string | null
          destinataires_profile_ids?: string[]
          copies_profile_ids?: string[]
          destinataires_emails?: string[]
          objet: string
          corps: string
          piece_jointe_nom?: string | null
          piece_jointe_chemin?: string | null
          statut?: 'brouillon' | 'envoye' | 'echec' | 'prepare' | 'interne'
          erreur?: string | null
          envoye_le?: string | null
          cree_par_profile_id: string
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['email_envois']['Insert']>
        Relationships: []
      }
      /* Journal des erreurs rencontrées par les utilisateurs (0121) : écrit par leur navigateur
         (FrontiereErreur + capture globale, voir src/lib/journalErreurs.ts), lu par le seul
         administrateur de l'établissement depuis Paramètres. */
      journal_erreurs: {
        Row: {
          id: string
          etablissement_id: string | null
          profile_id: string | null
          source: string
          message: string
          pile: string | null
          chemin: string | null
          navigateur: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id?: string | null
          profile_id?: string | null
          source: string
          message: string
          pile?: string | null
          chemin?: string | null
          navigateur?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['journal_erreurs']['Insert']>
        Relationships: []
      }
      /* Compteurs de débit des routes publiques (0101), par IP hachée. Écrits UNIQUEMENT par la
         fonction `verifier_limite_debit` : le serveur ne fait que lire `expire_le` pour annoncer
         au visiteur refusé l'attente qui reste (api/_lib/limiteDebit.ts). Aucune policy, donc
         invisible aux rôles anon/authenticated. */
      limites_debit: {
        Row: {
          cle: string
          compteur: number
          expire_le: string
        }
        Insert: {
          cle: string
          compteur?: number
          expire_le: string
        }
        Update: Partial<Database['public']['Tables']['limites_debit']['Insert']>
        Relationships: []
      }
      /* Constantes de la maison injectées dans les modèles (0093) : liens de réservation, numéros
         Orange Money/Mvola, dates de test oral. Une valeur vide fait tomber la ligne qui la porte
         plutôt que d'exposer un gabarit nu (voir src/lib/templatesEmail.ts). */
      email_variables: {
        Row: {
          id: string
          etablissement_id: string
          cle: string
          libelle: string
          valeur: string | null
          ordre: number
          updated_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          cle: string
          libelle: string
          valeur?: string | null
          ordre?: number
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['email_variables']['Insert']>
        Relationships: []
      }
      contract_templates: {
        Row: {
          id: string
          etablissement_id: string
          nom: string
          public_cible: Role
          corps_template: string
          variables_disponibles: VariableTemplate[]
          actif: boolean
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          nom: string
          public_cible: Role
          corps_template: string
          variables_disponibles?: VariableTemplate[]
          actif?: boolean
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['contract_templates']['Insert']>
        Relationships: []
      }
      contracts: {
        Row: {
          id: string
          etablissement_id: string
          template_id: string | null
          destinataire_profile_id: string
          destinataire_role: Role
          /* Second membre d'un binôme DUO devant aussi signer ce contrat (0066). Null pour tout
             contrat individuel/professeur. */
          destinataire_secondaire_profile_id: string | null
          titre: string
          corps_genere: string
          variables_valeurs: Record<string, string>
          statut: StatutContrat
          date_envoi: string | null
          date_signature: string | null
          date_resiliation: string | null
          document_id: string | null
          notes: string | null
          signe_etablissement_at: string | null
          signe_etablissement_par: string | null
          signe_destinataire_at: string | null
          ip_signature_destinataire: string | null
          user_agent_signature_destinataire: string | null
          signe_destinataire_secondaire_at: string | null
          ip_signature_destinataire_secondaire: string | null
          user_agent_signature_destinataire_secondaire: string | null
          date_limite_signature: string | null
          created_by_profile_id: string
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          template_id?: string | null
          destinataire_profile_id: string
          destinataire_role: Role
          destinataire_secondaire_profile_id?: string | null
          titre: string
          corps_genere: string
          variables_valeurs?: Record<string, string>
          statut?: StatutContrat
          date_envoi?: string | null
          date_signature?: string | null
          date_resiliation?: string | null
          document_id?: string | null
          notes?: string | null
          signe_etablissement_at?: string | null
          signe_etablissement_par?: string | null
          signe_destinataire_at?: string | null
          ip_signature_destinataire?: string | null
          user_agent_signature_destinataire?: string | null
          signe_destinataire_secondaire_at?: string | null
          ip_signature_destinataire_secondaire?: string | null
          user_agent_signature_destinataire_secondaire?: string | null
          date_limite_signature?: string | null
          created_by_profile_id: string
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['contracts']['Insert']>
        Relationships: []
      }
      platform_admins: {
        Row: {
          id: string
          email: string | null
          nom: string | null
          prenom: string | null
          created_at: string
        }
        Insert: {
          id: string
          email?: string | null
          nom?: string | null
          prenom?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['platform_admins']['Insert']>
        Relationships: []
      }
      niveau_evaluations: {
        Row: {
          id: string
          etablissement_id: string
          student_id: string
          niveau: string
          date_evaluation: string
          evalue_par: string
          notes: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          student_id: string
          niveau: string
          date_evaluation?: string
          evalue_par: string
          notes?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['niveau_evaluations']['Insert']>
        Relationships: []
      }
      session_satisfaction: {
        Row: {
          id: string
          etablissement_id: string
          session_id: string
          student_id: string
          note_globale: number
          note_pedagogie: number | null
          commentaire: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          session_id: string
          student_id: string
          note_globale: number
          note_pedagogie?: number | null
          commentaire?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['session_satisfaction']['Insert']>
        Relationships: []
      }
      reservation_parametres: {
        Row: {
          etablissement_id: string
          duree_minutes: number
          delai_minimum_heures: number
          horizon_jours: number
          pause_minutes: number
          fuseau: string
          validation_requise: boolean
          updated_at: string
        }
        Insert: {
          etablissement_id: string
          duree_minutes?: number
          delai_minimum_heures?: number
          horizon_jours?: number
          pause_minutes?: number
          fuseau?: string
          validation_requise?: boolean
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['reservation_parametres']['Insert']>
        Relationships: []
      }
      creneaux_disponibilites: {
        Row: {
          id: string
          etablissement_id: string
          jour_semaine: number
          heure_debut: string
          heure_fin: string
          actif: boolean
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          jour_semaine: number
          heure_debut: string
          heure_fin: string
          actif?: boolean
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['creneaux_disponibilites']['Insert']>
        Relationships: []
      }
      rendez_vous: {
        Row: {
          id: string
          etablissement_id: string
          prospect_id: string
          debut: string
          duree_minutes: number
          statut: StatutRendezVous
          google_event_id: string | null
          lien_meet: string | null
          message: string | null
          motif_refus: string | null
          valide_par: string | null
          valide_le: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          prospect_id: string
          debut: string
          duree_minutes: number
          statut?: StatutRendezVous
          google_event_id?: string | null
          lien_meet?: string | null
          message?: string | null
          motif_refus?: string | null
          valide_par?: string | null
          valide_le?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['rendez_vous']['Insert']>
        Relationships: []
      }
      evenements_admin: {
        Row: {
          id: string
          etablissement_id: string
          titre: string
          debut: string
          duree_minutes: number
          participants_obligatoires: string[]
          participants_optionnels: string[]
          notes: string | null
          google_event_id: string | null
          lien_meet: string | null
          annule: boolean
          cree_par: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          titre: string
          debut: string
          duree_minutes: number
          participants_obligatoires?: string[]
          participants_optionnels?: string[]
          notes?: string | null
          google_event_id?: string | null
          lien_meet?: string | null
          annule?: boolean
          cree_par?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['evenements_admin']['Insert']>
        Relationships: []
      }
      /* Demande, par un professeur, de changer l'adresse Gmail reliée à son agenda HOC (0112) :
         lui seul peut la déposer, l'admin seul la tranche. Il n'a aucune policy d'update, c'est ce
         qui rend « la validation uniquement par l'admin » structurel. */
      demandes_agenda_google: {
        Row: {
          id: string
          etablissement_id: string
          profile_id: string
          google_email_actuel: string | null
          google_email_souhaite: string
          motif: string | null
          statut: 'en_attente' | 'approuvee' | 'refusee' | 'utilisee'
          decide_par: string | null
          decide_le: string | null
          motif_refus: string | null
          created_at: string
        }
        Insert: {
          id?: string
          etablissement_id: string
          profile_id: string
          google_email_actuel?: string | null
          google_email_souhaite: string
          motif?: string | null
          statut?: 'en_attente' | 'approuvee' | 'refusee' | 'utilisee'
          decide_par?: string | null
          decide_le?: string | null
          motif_refus?: string | null
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['demandes_agenda_google']['Insert']>
        Relationships: []
      }
    }
    Views: {
      /* Liste des personnes à qui écrire un message (0090). Vue `security definer` à dessein :
         `profiles` ne laisse voir à un élève que lui-même et son professeur, cette vue n'expose
         que le nom et le rôle de chacun — jamais e-mail, téléphone ni taux horaire. */
      annuaire_etablissement: {
        Row: {
          id: string
          prenom: string | null
          nom: string | null
          role: Role
          etablissement_id: string
        }
        Relationships: []
      }
      google_integration_statut: {
        Row: {
          etablissement_id: string
          google_email: string
          connecte_le: string
          derniere_erreur: string | null
          /* Permissions effectivement accordées par Google, exposées par la migration 0106 :
             l'écran doit pouvoir dire qu'un compte est branché SANS la permission d'agenda. */
          scope: string | null
        }
        Relationships: []
      }
      google_integration_personnelle_statut: {
        Row: {
          google_email: string
          connecte_le: string
          derniere_erreur: string | null
          /* Permissions accordées par Google (0107) : sans `calendar.events`, le compte est resté
             en lecture seule et ne peut pas héberger les réunions de ses cours. */
          scope: string | null
        }
        Relationships: []
      }
      /* Qui, parmi les professeurs, a connecté son agenda Google — et avec quelles permissions
         (0107). Réservée aux admins par la clause WHERE de la vue. */
      google_agendas_professeurs_statut: {
        Row: {
          profile_id: string
          prenom: string | null
          nom: string | null
          email: string | null
          google_email: string | null
          connecte_le: string | null
          derniere_erreur: string | null
          scope: string | null
        }
        Relationships: []
      }
      /* Demandes de changement de compte Google, avec le nom du professeur (0112) — réservée aux
         admins de l'établissement par la clause WHERE de la vue. */
      demandes_agenda_google_admin: {
        Row: {
          id: string
          profile_id: string
          prenom: string | null
          nom: string | null
          email: string | null
          google_email_actuel: string | null
          google_email_souhaite: string
          motif: string | null
          statut: 'en_attente' | 'approuvee' | 'refusee' | 'utilisee'
          motif_refus: string | null
          decide_le: string | null
          created_at: string
        }
        Relationships: []
      }
      etablissement_cin_directrice: {
        Row: {
          etablissement_id: string
          cin_directrice: string | null
        }
        Relationships: []
      }
      student_hours_summary: {
        Row: {
          student_id: string
          etablissement_id: string
          heures_consommees: number
        }
        Relationships: []
      }
      teacher_hours_summary: {
        Row: {
          teacher_id: string
          etablissement_id: string
          heures_enseignees: number
        }
        Relationships: []
      }
    }
    Functions: {
      attribuer_professeur: {
        Args: {
          p_student_id: string
          p_teacher_id: string
          p_langue?: string | null
          p_motif?: string | null
        }
        Returns: {
          nouvelle_affectation_id: string
          seances_individuelles_transferees: number
          seances_collectives_desinscrites: number
        }[]
      }
      /* Remplace UNE affectation désignée par un ou plusieurs professeurs (0148). Là où
         `attribuer_professeur` refuse de choisir quand l'élève en a déjà plusieurs, celle-ci
         reçoit l'affectation à clôturer de l'appelant. Les séances individuelles encore à venir
         passent au PREMIER identifiant de `p_teacher_ids` — une séance n'a qu'un professeur. */
      remplacer_professeur: {
        Args: {
          p_affectation_id: string
          p_teacher_ids: string[]
          p_motif?: string | null
        }
        Returns: {
          seances_individuelles_transferees: number
          seances_collectives_desinscrites: number
        }[]
      }
      /* Ajoute un professeur SANS clôturer les autres (0138) — là où `attribuer_professeur`
         remplace et transfère les séances à venir. Retourne l'id de la nouvelle affectation.
         Le retrait n'a pas d'équivalent ici : il passe par api/admin/retirer-professeur.ts,
         qui doit aussi annuler les séances et les réunions Google. */
      ajouter_professeur: {
        Args: {
          p_student_id: string
          p_teacher_id: string
          p_motif?: string | null
        }
        Returns: string
      }
      /* Pendant collectif de `ajouter_professeur` (0142, co-enseignant d'une classe de niveau) :
         ajoute un co-professeur SANS toucher au titulaire (cohort_classes.teacher_id). Le retrait
         n'a pas d'équivalent ici : il passe par api/admin/retirer-professeur-classe.ts. */
      ajouter_professeur_classe: {
        Args: {
          p_cohort_class_id: string
          p_teacher_id: string
          p_motif?: string | null
        }
        Returns: string
      }
      current_etablissement_id: {
        Args: Record<string, never>
        Returns: string
      }
      /* Date de démarrage de la prochaine vague « à venir » (0102) : seule information des vagues
         ouverte au public, pour la carte Collectif de la page Cours & tarifs. */
      prochaine_vague_publique: {
        Args: { p_slug: string }
        Returns: string | null
      }
      is_admin_etablissement: {
        Args: Record<string, never>
        Returns: boolean
      }
      /* Première étape de l'écran de connexion, appelée sans compte (0176) — remplace la route
         Vercel du même nom, dont le démarrage à froid coûtait plusieurs secondes.
         Rend 'inconnu', 'pret', 'sans_mot_de_passe', 'invalide' ou 'trop_de_tentatives'. */
      statut_connexion_email: {
        Args: { p_email: string }
        Returns: string
      }
      numero_prochain_recu: {
        Args: { p_payment_id: string }
        Returns: string
      }
      /* Dépose un message automatique dans la messagerie du destinataire (0174). `p_expediteur`
         omis : l'administration de l'établissement signe. */
      creer_message_systeme: {
        Args: {
          p_etablissement_id: string
          p_destinataire: string
          p_objet: string
          p_corps: string
          p_expediteur?: string
        }
        Returns: undefined
      }
      verifier_limite_debit: {
        Args: { p_cle: string; p_max: number; p_fenetre_secondes: number }
        Returns: boolean
      }
      /* Les deux fonctions du garde-fou « changement de promotion » (0074, assoupli par 0147).
         Appelées telles quelles par api/admin/deplacer-etudiants-classe.ts plutôt que réécrites
         en TypeScript : c'est le trigger qui tranche en dernier ressort, l'écran doit donner
         exactement la même réponse que lui. */
      etudiant_a_consomme_heures_promotion: {
        Args: { p_student_id: string; p_cohort_id: string }
        Returns: boolean
      }
      forfait_collectif_entierement_consomme: {
        Args: { p_student_id: string; p_cohort_id: string; p_cohort_class_id: string | null }
        Returns: boolean
      }
    }
  }
}
