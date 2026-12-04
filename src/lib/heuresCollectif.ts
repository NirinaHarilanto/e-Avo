/* À quelle classe appartient une heure déjà consommée — la règle, en un seul endroit.
 *
 * Elle existait en SIX exemplaires le 2026-11-20, et cinq d'entre eux étaient faux. Le défaut
 * s'est vu sur la fiche de Larissa RAOELIMBOLOLONA : son dossier annonçait 32h/32 (forfait
 * terminé) quand la fenêtre « Déplacer un étudiant » la présentait à 4h sur 32, donc à
 * mi-parcours, et lui aurait offert 28 h gratuites si l'administration avait choisi de conserver
 * son compteur. Mesuré ensuite sur toute la base : 21 élèves sur 25 avaient un compteur faussé,
 * et 286 h auraient pu être offertes de cette façon.
 *
 * La cause tient en une ligne. Le grand livre des heures (`hour_ledger`) contient DEUX natures
 * d'écritures de débit :
 *
 *   — celles qui décomptent une SÉANCE, et qui portent son `session_id`. C'est le cas courant ;
 *   — celles qui reprennent les heures déjà suivies AVANT la mise en service (migration 0140).
 *     Elles n'ont aucune séance derrière elles — ces cours ont eu lieu avant que HOC n'existe —
 *     et se rattachent au forfait qu'elles entament, par `package_id`.
 *
 * Une jointure qui ne passe que par `session_id` ignore donc en silence toute l'antériorité d'un
 * élève repris à l'import. Et comme l'écriture de reprise est la plus GROSSE (28 h sur 32 pour la
 * promotion de septembre), ce n'est pas un écart de détail : l'élève paraît commencer son
 * parcours alors qu'il le termine.
 *
 * `useDossierEtudiant.ts` était le seul à poser les deux questions. Cette fonction est sa règle,
 * extraite pour que les autres ne puissent plus en diverger.
 */

/* Une écriture de débit, réduite à ce qui situe la classe à laquelle elle appartient. */
export interface DebitSituable {
  heures: number | string
  session_id?: string | null
  package_id?: string | null
  /* Correction manuelle du compteur (0159) : ni séance ni forfait derrière elle, la contrainte
     `hour_ledger_une_seule_source` l'interdisant. C'est `cohort_class_id` qui la situe (0177). */
  ajustement_id?: string | null
  cohort_class_id?: string | null
}

/**
 * Les heures consommées DANS UNE CLASSE donnée (portée posée par 0146 : monter de niveau fait
 * repartir le compteur de zéro).
 *
 * Une écriture appartient à la classe si la séance qu'elle décompte est une séance de cette
 * classe, OU — à défaut de séance, cas des reprises d'antériorité — si le forfait qu'elle
 * alimente couvre cette classe, OU — cas d'une correction manuelle, qui n'a ni l'une ni l'autre
 * — si elle a été saisie POUR cette classe (0177).
 *
 * Une écriture qu'on ne sait rattacher à rien n'est jamais comptée : mieux vaut un compteur
 * prudent qu'un compteur qui gonfle avec les heures d'une autre classe.
 */
export function heuresDeLaClasse(
  debits: DebitSituable[],
  classeParSeance: Map<string, string | null>,
  classeParForfait: Map<string, string | null>,
  classeId: string,
): number {
  return debits.reduce((total, debit) => (classeDuDebit(debit, classeParSeance, classeParForfait) === classeId ? total + Number(debit.heures) : total), 0)
}

/** La classe à laquelle une écriture se rattache, ou `null` si rien ne permet de le dire. */
export function classeDuDebit(
  debit: DebitSituable,
  classeParSeance: Map<string, string | null>,
  classeParForfait: Map<string, string | null>,
): string | null {
  if (debit.session_id) return classeParSeance.get(debit.session_id) ?? null
  if (debit.package_id) return classeParForfait.get(debit.package_id) ?? null
  /* Une correction saisie avant 0177 n'a pas de classe : elle reste non située, comme elle
     l'était. Ne JAMAIS la rattacher par défaut à la classe en cours — l'élève a pu en changer
     depuis, et la correction gonflerait alors un compteur censé repartir de zéro. */
  if (debit.ajustement_id) return debit.cohort_class_id ?? null
  return null
}

/**
 * Les heures consommées dans une VAGUE entière — portée d'avant 0146, encore utilisée quand
 * l'élève n'est rattaché à aucune classe de niveau.
 *
 * Même règle en deux chemins, appliquée à l'ensemble des classes de la vague : une reprise
 * d'antériorité compte dès que le forfait qu'elle alimente relève d'une de ces classes. Un
 * forfait sans classe (souscrit avant 0146) est rattaché à la vague par défaut, faute de mieux —
 * l'ignorer effacerait l'antériorité des plus anciens dossiers, qui sont justement ceux qui en
 * ont.
 */
export function heuresDeLaVague(
  debits: DebitSituable[],
  seancesDeLaVague: Set<string>,
  forfaitsDeLaVague: Set<string>,
  /* Les classes de la portée mesurée (0177) : celles de la vague, ou la seule classe demandée.
     Une correction manuelle n'est comptée que si elle a été saisie pour l'une d'elles. Omise,
     aucune correction ne compte — c'est l'état d'avant 0177, et c'est aussi le bon pour une
     vague ancienne sans classes, où rien ne permet de situer la correction. */
  classesDeLaPortee?: Set<string>,
): number {
  return debits.reduce((total, debit) => {
    if (debit.session_id) return seancesDeLaVague.has(debit.session_id) ? total + Number(debit.heures) : total
    if (debit.package_id) return forfaitsDeLaVague.has(debit.package_id) ? total + Number(debit.heures) : total
    /* `cohort_class_id` et non « pas de classe donc c'est la vague » : un élève passé de
       l'individuel au collectif garde en base les corrections de sa période individuelle, et les
       compter ici ferait entrer dans son forfait collectif des heures qui n'en relèvent pas. */
    if (debit.ajustement_id && debit.cohort_class_id) {
      return classesDeLaPortee?.has(debit.cohort_class_id) ? total + Number(debit.heures) : total
    }
    return total
  }, 0)
}
