import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

/* Demande client du 2026-12-04 : « les petits logos des initiaux des personnes seront remplacés
 * par leurs photos de profils. »
 *
 * Ce que ce fichier garde :
 *   - la photo remplace les initiales, et les initiales reviennent dès qu'il n'y en a pas — une
 *     pastille ne doit jamais rester vide, c'est le seul repère visuel de la ligne ;
 *   - l'image épouse l'arrondi de son cadre sans que l'appelant ait à poser `overflow: hidden`.
 *     Les quinze pastilles de l'application ont chacune leur taille et leur arrondi (50 %, 999 px)
 *     et aucune n'a été modifiée ;
 *   - l'image ne répète pas le nom pour un lecteur d'écran : il est toujours écrit juste à côté. */

vi.mock('../../../lib/supabaseClient', () => ({
  supabase: {
    storage: {
      from: () => ({
        getPublicUrl: (chemin: string) => ({ data: { publicUrl: `https://sb.test/storage/${chemin}` } }),
      }),
    },
  },
}))

const { PhotoOuInitiales, initialesDe } = await import('../PhotoOuInitiales')

describe('PhotoOuInitiales', () => {
  it('affiche la photo quand la personne en a déposé une', () => {
    const { container } = render(
      <PhotoOuInitiales personne={{ prenom: 'Rado', nom: 'ANDRIANIRINA', photo_path: 'abc/photo.jpg' }} />,
    )

    const image = container.querySelector('img')
    expect(image?.getAttribute('src')).toBe('https://sb.test/storage/abc/photo.jpg')
    expect(container.textContent).toBe('')
  })

  it('retombe sur les initiales sans photo', () => {
    const { container } = render(<PhotoOuInitiales personne={{ prenom: 'Rado', nom: 'ANDRIANIRINA', photo_path: null }} />)

    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toBe('RA')
  })

  it('ne laisse jamais une pastille vide quand la personne est inconnue', () => {
    const { container } = render(<PhotoOuInitiales personne={null} />)

    expect(container.textContent).toBe('?')
  })

  it('épouse l’arrondi de son cadre, et ne redit pas le nom au lecteur d’écran', () => {
    const { container } = render(
      <PhotoOuInitiales personne={{ prenom: 'Anaïs', nom: 'RASOANAIVO', photo_path: 'x/photo.webp' }} />,
    )

    const image = container.querySelector('img') as HTMLImageElement
    expect(image.style.borderRadius).toBe('inherit')
    expect(image.style.objectFit).toBe('cover')
    expect(image.getAttribute('alt')).toBe('')
    expect(image.getAttribute('aria-hidden')).toBe('true')
  })

  it('tire les initiales du prénom et du nom, en majuscules', () => {
    expect(initialesDe({ prenom: 'anaïs', nom: 'rasoanaivo' })).toBe('AR')
    expect(initialesDe({ prenom: null, nom: 'MANANTSOA' })).toBe('M')
    expect(initialesDe(null)).toBe('')
  })
})
