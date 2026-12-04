/* Les compteurs d'heures (suivies, enseignées, restantes) sont stockés en heures décimales.
   Affichées telles quelles, « 1.5 h » ou « 7.25 h » se lisent mal — demande client du
   2026-09-23 : les présenter en heures et minutes, « 1h 30m ». Les minutes sont omises quand
   elles sont nulles (« 2h »), et les heures quand il n'y en a pas (« 45m »). */
export function formaterHeures(heuresDecimales: number | null | undefined): string {
  const total = Math.round((heuresDecimales ?? 0) * 60)
  if (total <= 0) return '0h'
  const heures = Math.floor(total / 60)
  const minutes = total % 60
  if (heures === 0) return `${minutes}m`
  if (minutes === 0) return `${heures}h`
  return `${heures}h ${minutes}m`
}

export function formaterMinutes(minutes: number | null | undefined): string {
  return formaterHeures((minutes ?? 0) / 60)
}

/* Heures totales d'un élève, TOUS forfaits cumulés — `packages` reste un historique de
   souscriptions successives, jamais un total qu'on réécrit (demande client du 2026-09-22) : un
   forfait ajouté en prolongation d'un précédent s'additionne, il ne le remplace pas. Centralisé
   ici le 2026-10-10 : deux copies de ce calcul avaient divergé — l'une l'utilisait déjà
   (DossierEtudiantVue.tsx pour les heures restantes), l'autre non (le même fichier pour la jauge
   « Heures suivies », qui ne regardait que le DERNIER forfait souscrit — « 18 / 10 h » plutôt que
   « 18 / 30 h » pour un élève ayant consommé 18 h sur 20 puis prolongé de 10 h). */
export function totalHeuresCumulees(packages: { total_heures: number; clos_le?: string | null }[]): number {
  /* Un forfait SOLDÉ (`clos_le`, 0146/0150) appartient à un programme que l'élève a QUITTÉ — une
     classe de niveau dépassée, ou le type de cours d'avant un changement (api/admin/changer-type-
     cours.ts). Le compter ici referait ressurgir l'incident du 2026-11-30 sous une autre forme :
     repéré le 2026-12-04 sur Larissa RAOELIMBOLOLONA, passée du collectif à l'individuel — ses
     TROIS forfaits collectifs clos (3 × 32 h, d'autant de classes quittées) s'additionnaient en
     « forfait » de 96 h pour un parcours individuel qui n'en a encore aucun. Une prolongation
     ORDINAIRE, elle, ne clôt jamais le forfait qu'elle prolonge (clos_le y reste null) : ce
     filtre ne touche donc jamais le cas qu'il faut garder cumulé. */
  return packages.reduce((somme, p) => (p.clos_le == null ? somme + p.total_heures : somme), 0)
}

export function heuresRestantes(
  packages: { total_heures: number; clos_le?: string | null }[],
  heuresConsommees: number,
): number {
  return Math.max(0, totalHeuresCumulees(packages) - heuresConsommees)
}

/** Le forfait EN COURS d'un élève hors parcours collectif : le plus récent qui n'a pas été soldé
 * (`clos_le`). PAS `packages[0]` seul — c'était la même faute que ci-dessus, trouvée aux trois
 * mêmes endroits (DossierEtudiantVue.tsx, EtudiantsAdmin.tsx, CompleterDossierEtudiant.tsx) : la
 * fiche de Larissa affichait le Montant, l'Échéance et le bouton « Modifier » d'un forfait
 * collectif clos depuis le 2026-12-01, qui ne la concerne plus. `packages` arrive déjà trié du
 * plus récent au plus ancien (useDossierEtudiant.ts) : le premier non clos EST le bon. */
export function forfaitCourant<T extends { clos_le?: string | null }>(packages: T[]): T | null {
  return packages.find((p) => p.clos_le == null) ?? null
}

/* Parcours arrivé à son terme ? C'est ce qui déclenche l'invitation à déposer un avis
   (api/_lib/finDeForfait.ts, demande client du 2026-10-13 : « quand un étudiant (DUO, collectif,
   individuel) finit toutes ses heures de forfait »). Posé ici, au même endroit que le calcul des
   heures restantes, pour que l'invitation et la jauge affichée à l'élève ne puissent pas dire
   deux choses différentes.

   `heuresForfait` vaut la somme des forfaits souscrits (individuel/duo, où les prolongations
   s'additionnent — voir totalHeuresCumulees), ou le forfait de la vague en collectif. `null` ou
   zéro ne termine JAMAIS rien : sans forfait connu, mieux vaut ne rien déclarer que d'inviter
   quelqu'un à conclure un parcours qui continue — même prudence que parcoursCollectifTermine. */
export function forfaitEntierementConsomme(heuresConsommees: number, heuresForfait: number | null): boolean {
  return heuresForfait != null && heuresForfait > 0 && heuresConsommees >= heuresForfait
}

/** Les deux chiffres du parcours d'un élève, DANS LA PORTÉE QUI LE CONCERNE. */
export interface ParcoursMesure {
  /** Heures suivies : dans la classe pour un collectif, sur tout le dossier sinon. */
  consommees: number
  /** Heures dues : le forfait de la vague pour un collectif, le cumul des forfaits sinon. */
  total: number
  /** Vrai quand la mesure est celle de la classe. */
  porteeClasse: boolean
}

/* La portée du compteur d'heures, en UN seul endroit — règle de 0146 (demande client du
   2026-10-30 : « quand un étudiant est déplacé dans une autre classe, son compteur d'heures
   suivies repart de 0 »).
 *
 * Un élève collectif ne lit NI le compteur global NI le cumul de ses forfaits : les deux
 * additionnent les classes qu'il a quittées. Il se mesure dans sa classe, sur le forfait de sa
 * vague. Un élève individuel ou DUO, lui, additionne bien tous ses forfaits : une prolongation
 * s'ajoute à un total déjà entamé.
 *
 * Posée ici parce qu'elle était déjà recopiée dans quatre écrans, et qu'un cinquième l'avait
 * manquée : le pop-up « Changer de type de cours » lisait le cumul global et refusait la bascule
 * d'une élève à 0 h dans sa classe, sous prétexte de 32 h suivies dans les deux classes
 * précédentes (signalé par le client le 2026-11-30, capture à l'appui). Deux écrans affichant
 * deux chiffres pour le même élève, c'est toujours l'un des deux qui a tort. */
export function mesurerParcoursAffiche(params: {
  packages: { total_heures: number; clos_le?: string | null }[]
  /** Forfait de la vague en cours, quand l'élève en suit une. */
  heuresForfaitVague?: number | null
  heuresConsommees: number
  /** `null` hors parcours collectif, ou tant qu'aucune classe n'est affectée. */
  heuresConsommeesClasse: number | null
}): ParcoursMesure {
  const porteeClasse = params.heuresConsommeesClasse !== null
  if (!porteeClasse) {
    return { consommees: params.heuresConsommees, total: totalHeuresCumulees(params.packages), porteeClasse: false }
  }
  /* Repli sur le premier forfait quand la vague n'annonce pas le sien : c'est celui que le
     trigger d'inscription (0071) a posé pour cette classe. */
  return {
    /* `?? heuresConsommees` et non `?? 0` : zéro est une valeur LÉGITIME de la portée classe
       (un élève qui vient d'y entrer), que le coalescing laisse passer telle quelle. Ce repli ne
       sert qu'à un appelant qui n'aurait pas renseigné le champ du tout. */
    consommees: params.heuresConsommeesClasse ?? params.heuresConsommees,
    /* Repli sur la classe : la première souscription encore OUVERTE, jamais une close — un
       forfait collectif soldé par un changement de type de cours (comme celui de Larissa) ne
       doit pas prêter son volume à une classe qu'il ne couvre plus. */
    total: params.heuresForfaitVague ?? forfaitCourant(params.packages)?.total_heures ?? 0,
    porteeClasse: true,
  }
}
