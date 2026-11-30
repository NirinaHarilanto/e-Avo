import { describe, expect, it } from 'vitest'
import {
  dureeMinimaleColonnesMinutes,
  estCouleurClaire,
  joursDeLaSemaine,
  libelleSemaine,
  lundiDeLaSemaine,
  minutesDuCreneauClique,
  placerEvenementsDuJour,
  plageHoraire,
  type EvenementAgenda,
} from '../agenda'

// Dates construites en heure locale (comme <input type="datetime-local"> et comme le rendu) :
// une chaîne ISO avec "Z" décalerait les tests selon le fuseau de la machine.
function evenement(id: string, jour: string, heure: string, dureeMinutes: number): EvenementAgenda {
  return { id, debut: new Date(`${jour}T${heure}`).toISOString(), dureeMinutes, titre: id }
}

describe('lundiDeLaSemaine', () => {
  it('remonte au lundi, y compris depuis un dimanche', () => {
    expect(lundiDeLaSemaine(new Date('2026-09-16T15:00')).getDate()).toBe(14) // mercredi -> lundi 14
    expect(lundiDeLaSemaine(new Date('2026-09-20T15:00')).getDate()).toBe(14) // dimanche -> lundi 14
    expect(lundiDeLaSemaine(new Date('2026-09-14T00:30')).getDate()).toBe(14) // lundi -> lui-même
  })

  it('remet l’heure à minuit', () => {
    const lundi = lundiDeLaSemaine(new Date('2026-09-16T15:42'))
    expect([lundi.getHours(), lundi.getMinutes(), lundi.getSeconds()]).toEqual([0, 0, 0])
  })
})

describe('joursDeLaSemaine', () => {
  it('produit 7 jours consécutifs, changement de mois compris', () => {
    const jours = joursDeLaSemaine(lundiDeLaSemaine(new Date('2026-09-30T10:00')))
    expect(jours).toHaveLength(7)
    expect(jours[0].getDate()).toBe(28)
    expect(jours[6].getDate()).toBe(4)
    expect(jours[6].getMonth()).toBe(9) // octobre
  })
})

describe('placerEvenementsDuJour', () => {
  const jour = new Date('2026-09-16T00:00')

  it('ne garde que les événements du jour demandé', () => {
    const places = placerEvenementsDuJour(
      [evenement('a', '2026-09-16', '09:00', 60), evenement('b', '2026-09-17', '09:00', 60)],
      jour,
    )
    expect(places.map((p) => p.id)).toEqual(['a'])
  })

  it('positionne à la minute depuis minuit', () => {
    const [place] = placerEvenementsDuJour([evenement('a', '2026-09-16', '09:30', 90)], jour)
    expect(place.debutMinutes).toBe(570)
    expect(place.finMinutes).toBe(660)
  })

  it('donne toute la largeur à un cours isolé', () => {
    const [place] = placerEvenementsDuJour([evenement('a', '2026-09-16', '09:00', 60)], jour)
    expect([place.colonne, place.colonnes]).toEqual([0, 1])
  })

  it('répartit deux cours qui se chevauchent côte à côte', () => {
    const places = placerEvenementsDuJour(
      [evenement('a', '2026-09-16', '09:00', 60), evenement('b', '2026-09-16', '09:30', 60)],
      jour,
    )
    expect(places.map((p) => p.colonnes)).toEqual([2, 2])
    expect(places.map((p) => p.colonne).sort()).toEqual([0, 1])
  })

  it('remet en pleine largeur après la fin d’un chevauchement', () => {
    const places = placerEvenementsDuJour(
      [
        evenement('a', '2026-09-16', '09:00', 60),
        evenement('b', '2026-09-16', '09:30', 60),
        evenement('c', '2026-09-16', '14:00', 60),
      ],
      jour,
    )
    expect(places.find((p) => p.id === 'c')?.colonnes).toBe(1)
  })

  it('réutilise une colonne libérée', () => {
    // a 9h-11h, b 9h-10h, c 10h-11h : c reprend la colonne de b, il n’en faut que deux.
    const places = placerEvenementsDuJour(
      [
        evenement('a', '2026-09-16', '09:00', 120),
        evenement('b', '2026-09-16', '09:00', 60),
        evenement('c', '2026-09-16', '10:00', 60),
      ],
      jour,
    )
    expect(new Set(places.map((p) => p.colonnes))).toEqual(new Set([2]))
  })

  it('garde une hauteur minimale lisible pour un cours très court', () => {
    const [place] = placerEvenementsDuJour([evenement('a', '2026-09-16', '09:00', 5)], jour)
    expect(place.finMinutes - place.debutMinutes).toBe(15)
  })

  it('tronque à minuit un cours qui déborde sur le lendemain', () => {
    const [place] = placerEvenementsDuJour([evenement('a', '2026-09-16', '23:30', 120)], jour)
    expect(place.finMinutes).toBe(1440)
  })

  // Bug réel constaté en production le 2026-10-05 (capture client à l'appui) : plusieurs
  // rendez-vous admin strictement consécutifs (donc jamais chevauchants au sens de la durée
  // réelle) se superposaient visuellement, parce que leur pastille à l'écran est bien plus haute
  // que leur créneau réel pour rester lisible. Sans le 3e paramètre, le calcul de chevauchement
  // ignore cette hauteur minimale — exactement le comportement d'AVANT le correctif.
  it('sans le plancher visuel, ne sépare pas deux rendez-vous courts strictement consécutifs (comportement historique)', () => {
    const places = placerEvenementsDuJour(
      [evenement('a', '2026-09-16', '10:00', 15), evenement('b', '2026-09-16', '10:15', 15)],
      jour,
    )
    expect(places.map((p) => p.colonnes)).toEqual([1, 1])
  })

  it('avec le plancher visuel, répartit en colonnes deux rendez-vous courts trop rapprochés pour ne pas se chevaucher à l’écran', () => {
    // hauteurHeure=54 (HAUTEUR_HEURE par défaut d'AgendaHebdo) : deux rendez-vous de 15 min,
    // strictement consécutifs, sont encore bien plus proches que ce que leur pastille (52 px +
    // 6 px de marge) occupe réellement à l'écran à cette échelle.
    const places = placerEvenementsDuJour(
      [evenement('a', '2026-09-16', '10:00', 15), evenement('b', '2026-09-16', '10:15', 15)],
      jour,
      dureeMinimaleColonnesMinutes(54),
    )
    expect(places.map((p) => p.colonnes)).toEqual([2, 2])
    expect(places.map((p) => p.colonne).sort()).toEqual([0, 1])
    // Les horaires réels affichés dans la pastille ne doivent pas bouger : seule la répartition
    // en colonnes change, jamais ce qui est montré à l'écran.
    expect(places.find((p) => p.id === 'a')?.finMinutes).toBe(615) // 10:15, durée réelle inchangée
  })

  it('avec le plancher visuel, deux rendez-vous assez espacés restent chacun pleine largeur', () => {
    // Même échelle (hauteurHeure=54), mais 2 heures d'écart : bien plus que ce que le plancher
    // visuel peut faire déborder.
    const places = placerEvenementsDuJour(
      [evenement('a', '2026-09-16', '09:00', 15), evenement('b', '2026-09-16', '11:00', 15)],
      jour,
      dureeMinimaleColonnesMinutes(54),
    )
    expect(places.map((p) => p.colonnes)).toEqual([1, 1])
  })
})

describe('dureeMinimaleColonnesMinutes', () => {
  it('convertit le plancher de hauteur en minutes équivalentes à l’échelle donnée', () => {
    // (52 + 6) px à 54 px/heure : un peu plus d'une heure équivalente.
    expect(dureeMinimaleColonnesMinutes(54)).toBeCloseTo((58 / 54) * 60, 5)
  })

  it('grandit quand la grille est compressée (hauteur d’heure plus petite)', () => {
    expect(dureeMinimaleColonnesMinutes(30)).toBeGreaterThan(dureeMinimaleColonnesMinutes(54))
  })

  it('reste à 0 si la hauteur d’heure est nulle ou négative, sans jamais diviser par zéro', () => {
    expect(dureeMinimaleColonnesMinutes(0)).toBe(0)
    expect(dureeMinimaleColonnesMinutes(-10)).toBe(0)
  })
})

describe('plageHoraire', () => {
  it('garde la fenêtre de bureau par défaut', () => {
    expect(plageHoraire([evenement('a', '2026-09-16', '09:00', 60)])).toEqual({ debut: 7, fin: 22 })
  })

  it('s’élargit pour ne couper ni un cours matinal ni un cours tardif', () => {
    expect(plageHoraire([evenement('a', '2026-09-16', '06:15', 60)]).debut).toBe(6)
    expect(plageHoraire([evenement('a', '2026-09-16', '22:30', 60)]).fin).toBe(24)
  })
})

describe('libelleSemaine', () => {
  it('abrège quand la semaine tient dans un seul mois', () => {
    expect(libelleSemaine(new Date('2026-09-14T00:00'))).toBe('14 – 20 septembre 2026')
  })

  it('nomme les deux mois à cheval', () => {
    expect(libelleSemaine(new Date('2026-09-28T00:00'))).toBe('28 septembre – 4 octobre 2026')
  })
})

/* Couleurs reprises de la palette officielle de Google Agenda : l'agenda HOC superpose les
   événements du compte Google en gardant leur teinte, et le libellé doit rester lisible sur
   chacune — c'est ce que demandait le client le 2026-10-09 (« des informations lisibles et
   claires »), capture de son agenda à l'appui. */
describe('estCouleurClaire', () => {
  it('réclame un texte sombre sur les teintes claires de Google', () => {
    expect(estCouleurClaire('#f6bf26')).toBe(true) // banane
    expect(estCouleurClaire('#ffffff')).toBe(true)
  })

  /* Le seuil est volontairement haut : Google lui-même garde un libellé blanc sur tout le reste
     de sa palette, y compris la sauge et le flamant, et l'agenda HOC doit se lire comme le sien.
     Un seuil purement mathématique (~0,18, le point où le noir devient plus contrasté) ferait
     basculer la moitié des couleurs et donnerait un agenda bariolé que le client ne
     reconnaîtrait pas. */
  it('garde un texte blanc sur le reste de la palette, comme Google', () => {
    expect(estCouleurClaire('#33b679')).toBe(false) // sauge
    expect(estCouleurClaire('#e67c73')).toBe(false) // flamant
    expect(estCouleurClaire('#d50000')).toBe(false) // tomate
    expect(estCouleurClaire('#039be5')).toBe(false) // myrtille
    expect(estCouleurClaire('#8e24aa')).toBe(false) // raisin
    expect(estCouleurClaire('#616161')).toBe(false) // graphite
  })

  it('ne se laisse pas piéger par une valeur inattendue', () => {
    expect(estCouleurClaire('bleu')).toBe(false)
    expect(estCouleurClaire('')).toBe(false)
    expect(estCouleurClaire('#fff')).toBe(false)
  })
})

describe('minutesDuCreneauClique', () => {
  /* Grille telle qu'elle s'affiche vraiment : de 7 h à 22 h, une heure = 54 px CSS. Le `zoom` de
     l'espace (0,82 professeur, 0,74 admin) multiplie ce que la souris et getBoundingClientRect
     rapportent — les deux de la même façon, d'où un résultat qui ne doit pas en dépendre.
     Bug signalé par le client le 2026-10-11 : un clic sur 18 h proposait 15 h dans l'espace
     admin, l'écart grandissant à mesure qu'on descendait la grille. */
  const plage = { debut: 7, fin: 22 }
  const HAUTEUR_HEURE = 54
  const hauteurLogique = (plage.fin - plage.debut) * HAUTEUR_HEURE

  function clicSurHeure(heure: number, zoom: number) {
    return minutesDuCreneauClique({
      offsetY: (heure - plage.debut) * HAUTEUR_HEURE * zoom,
      hauteurColonne: hauteurLogique * zoom,
      plage,
      pasMinutes: 15,
    })
  }

  it('rend l’heure cliquée, quel que soit le zoom de l’espace', () => {
    for (const zoom of [1, 0.9, 0.82, 0.74]) {
      expect(clicSurHeure(18, zoom)).toBe(18 * 60)
      expect(clicSurHeure(9, zoom)).toBe(9 * 60)
    }
  })

  /* Signalé par le client le 2026-11-30 : « quand l'utilisateur clique sur un créneau de 19h, le
     créneau proposé est de 19h15 au lieu de 19h précis ». L'arrondi au plus proche rendait
     l'heure impossible à viser — la grille ne trace que des lignes d'HEURE, rien n'y marque 19h15
     ni 19h30. On se cale désormais sur le DÉBUT de la bande cliquée. */
  it('rend l’heure de la bande cliquée, où qu’on clique dedans', () => {
    const minutesDepuisHaut = (m: number) => ((m - plage.debut * 60) / 60) * HAUTEUR_HEURE
    const auPoint = (m: number) =>
      minutesDuCreneauClique({ offsetY: minutesDepuisHaut(m), hauteurColonne: hauteurLogique, plage, pasMinutes: 60 })

    // Le cas signalé : n'importe où dans la bande « 19 h », on obtient 19 h précises.
    expect(auPoint(19 * 60)).toBe(19 * 60)
    expect(auPoint(19 * 60 + 1)).toBe(19 * 60)
    expect(auPoint(19 * 60 + 14)).toBe(19 * 60)
    expect(auPoint(19 * 60 + 30)).toBe(19 * 60)
    expect(auPoint(19 * 60 + 59)).toBe(19 * 60)
    // Et la bande suivante commence bien à 20 h, sans déborder vers le haut.
    expect(auPoint(20 * 60)).toBe(20 * 60)
  })

  /* Le plancher ne doit JAMAIS renvoyer la bande du dessous : c'est ce que faisait l'arrondi au
     plus proche, qui remontait un clic à 19h40 vers 20h. */
  it('ne renvoie jamais l’heure suivante pour un clic en bas de bande', () => {
    const minutesDepuisHaut = (m: number) => ((m - plage.debut * 60) / 60) * HAUTEUR_HEURE
    for (const minute of [40, 45, 50, 58]) {
      expect(
        minutesDuCreneauClique({
          offsetY: minutesDepuisHaut(19 * 60 + minute),
          hauteurColonne: hauteurLogique,
          plage,
          pasMinutes: 60,
        }),
      ).toBe(19 * 60)
    }
  })

  it('ne sort jamais de la plage affichée', () => {
    expect(minutesDuCreneauClique({ offsetY: -40, hauteurColonne: hauteurLogique, plage, pasMinutes: 15 })).toBe(plage.debut * 60)
    expect(
      minutesDuCreneauClique({ offsetY: hauteurLogique + 40, hauteurColonne: hauteurLogique, plage, pasMinutes: 15 }),
    ).toBe(plage.fin * 60)
  })

  it('reste au début de la plage tant que la colonne n’est pas mesurée', () => {
    expect(minutesDuCreneauClique({ offsetY: 300, hauteurColonne: 0, plage, pasMinutes: 15 })).toBe(plage.debut * 60)
  })
})
