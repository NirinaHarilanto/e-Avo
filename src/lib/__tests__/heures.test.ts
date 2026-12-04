import { describe, expect, it } from 'vitest'
import {
  formaterHeures,
  formaterMinutes,
  totalHeuresCumulees,
  heuresRestantes,
  forfaitEntierementConsomme,
  mesurerParcoursAffiche,
  forfaitCourant,
} from '../heures'

describe('formaterHeures', () => {
  it('omet les minutes quand elles sont nulles', () => {
    expect(formaterHeures(2)).toBe('2h')
  })

  it('omet les heures quand il n’y en a pas', () => {
    expect(formaterHeures(0.75)).toBe('45m')
  })

  it('affiche les deux quand les deux existent', () => {
    expect(formaterHeures(1.5)).toBe('1h 30m')
    expect(formaterHeures(7.25)).toBe('7h 15m')
  })

  it('traite l’absence de valeur comme zéro', () => {
    expect(formaterHeures(null)).toBe('0h')
    expect(formaterHeures(undefined)).toBe('0h')
    expect(formaterHeures(0)).toBe('0h')
  })

  /* Les compteurs viennent de sommes de durées en minutes divisées par 60 : 1/3 d'heure ne
     tombe jamais juste en décimal. L'arrondi se fait à la minute, pas à l'heure. */
  it('arrondit à la minute', () => {
    expect(formaterHeures(1 / 3)).toBe('20m')
    expect(formaterHeures(0.999)).toBe('1h')
  })

  it('convertit depuis des minutes', () => {
    expect(formaterMinutes(90)).toBe('1h 30m')
    expect(formaterMinutes(45)).toBe('45m')
  })
})

/* Demande client du 2026-10-10 : un forfait ajouté en prolongation d'un précédent encore en
   cours doit cumuler ses heures avec celles qui restaient — jamais les remplacer. Bug réel trouvé
   dans DossierEtudiantVue.tsx : la jauge « Heures suivies » ne regardait que le dernier forfait
   souscrit (`forfait.total_heures`) plutôt que la somme de tous (`totalHeuresCumulees`), affichant
   par exemple « 18 / 10 h » (> 100 %) pour un élève ayant consommé 18 h sur un forfait de 20 h
   puis prolongé de 10 h, au lieu de « 18 / 30 h ». */
describe('totalHeuresCumulees', () => {
  it('additionne les heures de tous les forfaits', () => {
    expect(totalHeuresCumulees([{ total_heures: 20 }, { total_heures: 10 }])).toBe(30)
  })

  it('vaut 0 sans aucun forfait', () => {
    expect(totalHeuresCumulees([])).toBe(0)
  })

  it('ne compte pas que le dernier forfait souscrit', () => {
    // Le bug exact constaté : un seul forfait pris en compte plutôt que la somme.
    const packages = [{ total_heures: 10 }, { total_heures: 20 }]
    expect(totalHeuresCumulees(packages)).not.toBe(packages[0].total_heures)
    expect(totalHeuresCumulees(packages)).toBe(30)
  })

  /* Incident du 2026-12-04, capture à l'appui : la fiche de Larissa RAOELIMBOLOLONA, repassée du
     collectif à l'individuel (api/admin/changer-type-cours.ts), annonçait un forfait de 96h —
     la somme de TROIS forfaits collectifs clos, chacun d'une classe qu'elle avait quittée,
     alors qu'elle n'a encore souscrit aucun forfait individuel. Un forfait SOLDÉ (`clos_le`)
     appartient à un programme abandonné : il ne doit jamais rejoindre ce total. */
  it('ignore les forfaits soldés — ils appartiennent à un programme quitté', () => {
    const troisCollectifsClos = [
      { total_heures: 32, clos_le: '2026-12-01T08:52:06Z' },
      { total_heures: 32, clos_le: '2026-11-23T08:00:44Z' },
      { total_heures: 32, clos_le: '2026-11-23T07:25:37Z' },
    ]
    expect(totalHeuresCumulees(troisCollectifsClos)).toBe(0)
  })

  it('cumule les forfaits ouverts et ignore seulement les clos', () => {
    const packages = [
      { total_heures: 10, clos_le: null },
      { total_heures: 20, clos_le: '2026-11-01T00:00:00Z' },
      { total_heures: 5 }, // `clos_le` omis : traité comme ouvert, cas des anciennes lignes.
    ]
    expect(totalHeuresCumulees(packages)).toBe(15)
  })
})

describe('forfaitCourant', () => {
  it('rend le plus récent forfait OUVERT, pas simplement le plus récent souscrit', () => {
    const packages = [
      { id: 'recent-clos', total_heures: 32, clos_le: '2026-12-01T08:52:06Z' },
      { id: 'ancien-ouvert', total_heures: 20, clos_le: null },
    ]
    expect(forfaitCourant(packages)?.id).toBe('ancien-ouvert')
  })

  it('rend null quand tous les forfaits sont clos — cas de Larissa entre deux programmes', () => {
    const packages = [
      { id: 'a', total_heures: 32, clos_le: '2026-12-01T08:52:06Z' },
      { id: 'b', total_heures: 32, clos_le: '2026-11-23T08:00:44Z' },
    ]
    expect(forfaitCourant(packages)).toBeNull()
  })
})

describe('heuresRestantes', () => {
  it('cumule les forfaits avant de soustraire les heures consommées', () => {
    // 18 h consommées sur 20 h, puis +10 h de prolongation : 12 h restantes, pas -8 h.
    expect(heuresRestantes([{ total_heures: 20 }, { total_heures: 10 }], 18)).toBe(12)
  })

  it('ne descend jamais sous zéro', () => {
    expect(heuresRestantes([{ total_heures: 10 }], 15)).toBe(0)
  })

  it('vaut le total cumulé sans aucune heure consommée', () => {
    expect(heuresRestantes([{ total_heures: 20 }, { total_heures: 10 }], 0)).toBe(30)
  })
})

/* Cette règle décide de l'invitation à déposer un avis (0128). Une invitation envoyée trop tôt
   demande à quelqu'un de conclure un parcours qui continue : les cas limites comptent. */
describe('forfaitEntierementConsomme', () => {
  it('est vrai quand toutes les heures ont été consommées', () => {
    expect(forfaitEntierementConsomme(20, 20)).toBe(true)
  })

  it('est vrai au-delà du forfait — une heure offerte ne doit pas annuler la fin du parcours', () => {
    expect(forfaitEntierementConsomme(21, 20)).toBe(true)
  })

  it('est faux tant qu’il reste des heures, même une fraction', () => {
    expect(forfaitEntierementConsomme(19.5, 20)).toBe(false)
  })

  it('ne conclut jamais rien sans forfait connu', () => {
    expect(forfaitEntierementConsomme(10, null)).toBe(false)
    expect(forfaitEntierementConsomme(0, null)).toBe(false)
  })

  it('ne conclut jamais rien sur un forfait nul ou négatif, même à zéro heure consommée', () => {
    expect(forfaitEntierementConsomme(0, 0)).toBe(false)
    expect(forfaitEntierementConsomme(5, -1)).toBe(false)
  })

  it('s’accorde avec heuresRestantes : plus d’heures restantes = parcours terminé', () => {
    const forfaits = [{ total_heures: 20 }, { total_heures: 10 }]
    const total = totalHeuresCumulees(forfaits)
    expect(heuresRestantes(forfaits, 30)).toBe(0)
    expect(forfaitEntierementConsomme(30, total)).toBe(true)
    expect(heuresRestantes(forfaits, 29)).toBe(1)
    expect(forfaitEntierementConsomme(29, total)).toBe(false)
  })
})

/* Incident du 2026-11-30, capture à l'appui : le pop-up « Changer de type de cours » refusait la
   bascule de Larissa, à 0 h dans sa classe, au motif de « 32h suivies sur 96h » — le cumul de
   trois classes successives de 32 h, dont deux qu'elle avait quittées. La fiche, juste à côté,
   affichait bien 0 h. Deux écrans, deux chiffres, et c'est l'admin qui restait bloqué.

   Ces tests gardent la portée, qui est toute la règle : un collectif se mesure DANS SA CLASSE. */
describe('mesurerParcoursAffiche', () => {
  const troisForfaitsDe32 = [{ total_heures: 32 }, { total_heures: 32 }, { total_heures: 32 }]

  it('mesure un élève collectif dans sa classe, pas sur tout son dossier', () => {
    const mesure = mesurerParcoursAffiche({
      packages: troisForfaitsDe32,
      heuresForfaitVague: 32,
      heuresConsommees: 32,
      heuresConsommeesClasse: 0,
    })

    expect(mesure).toEqual({ consommees: 0, total: 32, porteeClasse: true })
    // Et c'est bien ce qui rouvre la bascule : rien n'a commencé dans cette classe.
    expect(forfaitEntierementConsomme(mesure.consommees, mesure.total)).toBe(false)
    expect(mesure.consommees).toBe(0)
  })

  it('additionne tous les forfaits d’un élève individuel, prolongations comprises', () => {
    expect(
      mesurerParcoursAffiche({
        packages: [{ total_heures: 20 }, { total_heures: 10 }],
        heuresConsommees: 24,
        heuresConsommeesClasse: null,
      }),
    ).toEqual({ consommees: 24, total: 30, porteeClasse: false })
  })

  /* Une vague qui n'annonce pas son volume : on retombe sur le forfait que le trigger
     d'inscription a posé pour cette classe, jamais sur le cumul. */
  it('retombe sur le forfait de la classe quand la vague n’annonce rien', () => {
    expect(
      mesurerParcoursAffiche({
        packages: troisForfaitsDe32,
        heuresForfaitVague: null,
        heuresConsommees: 32,
        heuresConsommeesClasse: 8,
      }),
    ).toEqual({ consommees: 8, total: 32, porteeClasse: true })
  })

  it('reste en portée dossier tant qu’aucune classe n’est affectée', () => {
    expect(
      mesurerParcoursAffiche({
        packages: [{ total_heures: 32 }],
        heuresForfaitVague: 32,
        heuresConsommees: 12,
        heuresConsommeesClasse: null,
      }).porteeClasse,
    ).toBe(false)
  })
})
