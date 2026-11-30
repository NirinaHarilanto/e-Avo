import { Link } from 'react-router-dom'
import { BandeReferences } from './BandeReferences'
import { FlecheBouton, IcoHX } from './IconesHX'
import { AVIS_PROFESSEURS, AvatarsProfesseurs, CarteAvis, ChiffresCles } from './PreuveSociale'

/* Professeurs, d'après hoc-equipe.html. Deux grilles : l'équipe administrative, puis les
   professeurs, séparées par un intertitre souligné.

   La maquette dessine quatre personnes dans chaque grille et laisse un modèle en commentaire
   pour en ajouter ; ce sont les personnes réelles de l'établissement qui s'affichent ici, avec
   leurs photos (Pamella retirée le 2026-10-30, à la demande du client).

   Le hero a été retravaillé le 2026-10-29 d'après une nouvelle maquette du client : surtitre en
   pastille, deux chiffres clés, bouton d'appel diagnostic et avis d'un élève à côté du titre.
   Le surtitre « NOS PROFESSEURS » revient ainsi sur cette page, d'où il avait été retiré le
   2026-10-08 pour éviter de répéter l'entrée de menu — la nouvelle maquette le réintroduit
   explicitement, sous une forme différente (pastille et non ligne de texte).

   Toutes les cartes sont désormais identiques, fond blanc, le violet n'apparaissant qu'au
   survol (demande client du 2026-10-09) : la maquette réservait le fond sombre à la carte de
   la fondatrice, mais ce traitement permanent la faisait ressortir comme la carte « active »
   d'une grille où le survol joue déjà ce rôle. */

type Membre = {
  id?: number
  nom?: string
  role: string
  slogan: string
  niveau: 1 | 2 | 3 | 4
  linkedin?: string
}

const EQUIPE: Membre[] = [
  {
    id: 16,
    nom: 'Harinjo',
    role: 'Fondatrice',
    niveau: 1,
    slogan:
      'Elle a fondé Hari Online Club avec une conviction simple : aucune application ne remplace le regard d’un professeur qui croit en vous.',
    linkedin: 'https://www.linkedin.com/in/harinjo-andriamahenina-2488721b3/',
  },
  {
    id: 15,
    nom: 'Manda',
    role: 'Ingénieur pédagogique',
    niveau: 2,
    slogan:
      'Elle conçoit les parcours et les outils qui structurent chaque cours, pour que la pédagogie HOC reste cohérente du premier au dernier élève.',
  },
  {
    id: 11,
    nom: 'Anael',
    role: 'Assistante admin',
    niveau: 2,
    slogan:
      'Souvent le premier contact de chaque élève, elle veille à ce que chaque dossier avance sans accroc, du premier message à la première séance.',
  },
  {
    id: 12,
    nom: 'Koloina',
    role: 'Community Manager',
    niveau: 3,
    slogan: 'Elle anime la communauté HOC au quotidien et veille à ce que chaque élève se sente attendu, suivi et entendu.',
  },
  {
    id: 14,
    nom: 'Patricia',
    role: 'Professeure d’anglais',
    niveau: 4,
    slogan: 'Minutieuse et à l’écoute, elle construit avec chaque élève un parcours taillé pour son objectif réel.',
  },
  {
    id: 18,
    nom: 'Miangaly',
    role: 'Professeure d’anglais',
    niveau: 4,
    slogan: 'Souriante et rigoureuse, elle installe tout de suite un climat de confiance qui donne envie de prendre la parole.',
  },
  {
    id: 19,
    nom: 'Raissa',
    role: 'Professeure d’anglais',
    niveau: 4,
    slogan: 'À l’écoute et méthodique, elle avance pas à pas avec chaque élève pour consolider durablement ses acquis.',
  },
  {
    id: 20,
    nom: 'Rado',
    role: 'Professeur d’anglais',
    niveau: 4,
    slogan: 'Dynamique et bienveillant, il pousse chaque élève à oser parler, erreurs comprises, pour progresser plus vite.',
  },
  {
    id: 21,
    nom: 'Ashley',
    role: 'Professeure d’anglais',
    niveau: 4,
    slogan: 'Appliquée et chaleureuse, elle prend le temps de comprendre l’objectif de chaque élève avant de tracer son parcours.',
  },
]

export function initialesDe(nom: string) {
  return nom
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((mot) => mot[0]?.toUpperCase())
    .join('')
}

export function PageEquipe({ dossierAssets }: { dossierAssets: string }) {
  const administration = EQUIPE.filter((membre) => membre.niveau <= 3).sort((a, b) => a.niveau - b.niveau)
  const professeurs = EQUIPE.filter((membre) => membre.niveau === 4)

  return (
    <>
      <section className="dark phero">
        <div className="glow g1" />
        <div className="glow g2" />
        <div className="spot" />
        <div className="grain" />
        <div className="wrap reveal">
          <div className="tete-equipe">
            <div className="texte">
              <span className="pastille">Nos professeurs</span>
              <h1 className="h-xl">
                <span className="line">
                  <span>Notre</span>
                </span>
                <span className="line">
                  <span className="it" style={{ transitionDelay: '.12s' }}>
                    équipe
                  </span>
                </span>
              </h1>
              {/* « certifiés » ajouté le 2026-10-30 (brief SEO, point 6) : « Tous les professeurs
                  présentés par HOC sont certifiés. Merci de conserver et valoriser cette
                  information dans la présentation de l'équipe. » Le mot figurait déjà en pastille
                  sur l'accueil, mais pas sur la page qui présente justement l'équipe. */}
              <p className="sub rv" style={{ transitionDelay: '.3s' }}>
                Des professeurs d’anglais certifiés, choisis pour leur pédagogie, leur capacité d’adaptation et leur
                passion des langues.
              </p>

              <div className="rv" style={{ transitionDelay: '.38s' }}>
                <ChiffresCles />
              </div>

              {/* `?reserver=1` ouvre la page Cours & tarifs sur la formule individuelle, fenêtre
                  déjà posée sur l'onglet « Réserver » : le bouton promet une réservation, il ne
                  doit pas déposer le visiteur sur une page de présentation. */}
              <div className="action rv" style={{ transitionDelay: '.46s' }}>
                <Link className="btn btn-gold" to="/cours?reserver=1">
                  Réserver mon appel diagnostic <FlecheBouton />
                </Link>
                <span className="precision">Gratuit · 20 min · on vous oriente vers le bon prof</span>
              </div>
            </div>

            <div className="preuve rv" style={{ transitionDelay: '.24s' }}>
              <AvatarsProfesseurs mention="Ils vous accompagnent en visio, à votre rythme" />
              <CarteAvis {...AVIS_PROFESSEURS} />
            </div>
          </div>
        </div>
      </section>

      <section className="light team">
        <div className="wrap overlap">
          <div className="grid">
            {administration.map((membre, index) => (
              <CarteMembre key={membre.nom ?? membre.role} membre={membre} dossierAssets={dossierAssets} rang={index} />
            ))}
          </div>

          <div className="group-t rv">
            <h2 className="h-l">Nos professeurs et professeures</h2>
          </div>

          <div className="grid">
            {professeurs.map((membre, index) => (
              <CarteMembre key={membre.nom ?? membre.role} membre={membre} dossierAssets={dossierAssets} rang={index} />
            ))}
          </div>
        </div>
      </section>

      {/* Même bande de références que sur À propos — demande client du 2026-11-30 : « reprends
          tout ce qui est entouré en rouge et mets-les également dans les sections Cours & tarifs
          et Équipe ». Un seul composant partagé, pas une copie : les six logos et leur titre
          doivent rester identiques d'une page à l'autre. */}
      <BandeReferences dossierAssets={dossierAssets} />
    </>
  )
}

function CarteMembre({ membre, dossierAssets, rang }: { membre: Membre; dossierAssets: string; rang: number }) {
  /* La maquette échelonne les apparitions de 0,08 s par carte, en repartant de zéro à chaque
     rangée de quatre. */
  const delai = (rang % 4) * 0.08

  return (
    <article className="m rv" style={{ transitionDelay: `${delai}s` }}>
      <div className="ph">
        {membre.id ? (
          <img
            src={`${dossierAssets}/equipe/equipe-${membre.id}.webp`}
            alt={membre.nom ? `${membre.nom}, ${membre.role}` : membre.role}
            loading="lazy"
          />
        ) : (
          /* Filet de sécurité pour une fiche en attente de photo : initiales plutôt qu'une image
             cassée. Personne n'est dans ce cas aujourd'hui. */
          <span className="ini" aria-hidden="true">
            {initialesDe(membre.nom ?? membre.role)}
          </span>
        )}
        <span className="role">{membre.role}</span>
      </div>
      {membre.nom && <h3>{membre.nom}</h3>}
      <p>{membre.slogan}</p>
      {membre.linkedin && (
        <a className="li" href={membre.linkedin} target="_blank" rel="noopener noreferrer">
          <IcoHX nom="linkedin" />
          LinkedIn
        </a>
      )}
    </article>
  )
}
