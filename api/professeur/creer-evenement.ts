/// <reference types="node" />
import { waitUntil } from '@vercel/functions'
import { requireTeacherOrAdmin, TeacherAuthError } from '../_lib/teacherAuth.js'
import { creerEvenementVisio, integrationHoteReunion, noterErreurHote } from '../_lib/google.js'

export const config = { runtime: 'edge' }

interface Corps {
  titre?: string
  debut?: string
  dureeMinutes?: number
  obligatoiresIds?: string[]
  optionnelsIds?: string[]
  notes?: string
}

/**
 * Création d'un rendez-vous par le professeur depuis son propre agenda, quand il ne s'agit PAS
 * d'une séance de cours (entretien, séance d'information…) — demande client du 2026-09-23 :
 * « exactement comme dans l'espace admin ». Repris quasi à l'identique de
 * api/admin/creer-evenement.ts, seule l'authentification change (professeur ou admin, pas
 * uniquement admin) ; `evenements_admin` reste la même table, l'admin la voit donc aussi dans son
 * propre agenda (policy "evenements_admin_admin_all", 0044) sans rien y ajouter.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  try {
    const { serviceClient, profileId, etablissementId, roles } = await requireTeacherOrAdmin(request)
    if (!roles.includes('professeur')) {
      return Response.json({ error: 'Réservé à un professeur.' }, { status: 403 })
    }
    const corps = (await request.json()) as Corps

    const titre = corps.titre?.trim()
    const obligatoiresIds = [...new Set((corps.obligatoiresIds ?? []).filter(Boolean))]
    const optionnelsIds = [...new Set((corps.optionnelsIds ?? []).filter(Boolean))].filter((id) => !obligatoiresIds.includes(id))
    const dureeMinutes = corps.dureeMinutes

    if (!titre) {
      return Response.json({ error: 'Le titre est obligatoire.' }, { status: 400 })
    }
    if (!corps.debut || Number.isNaN(new Date(corps.debut).getTime())) {
      return Response.json({ error: 'Date et heure invalides.' }, { status: 400 })
    }
    // Calculée une seule fois : `corps.debut` est optionnel dans `Corps`, donc TypeScript ne
    // conserve pas le contrôle ci-dessus à travers la closure différée de `waitUntil` plus bas
    // (il ne peut pas garantir que `corps` n'est pas muté entre-temps). Une constante typée
    // `string` évite l'erreur de compilation ET le reparsing de la même date à deux endroits.
    const debutIso = new Date(corps.debut).toISOString()
    if (!dureeMinutes || dureeMinutes < 5 || dureeMinutes > 480) {
      return Response.json({ error: 'Durée invalide.' }, { status: 400 })
    }
    /* Un événement sans aucun participant est permis depuis le 2026-10-10, comme côté admin
       (api/admin/creer-evenement.ts) : c'est un créneau que le professeur se réserve
       (« Indisponible », « Préparation de cours »…). L'exiger l'obligeait à s'inviter un élève au
       hasard pour poser une indisponibilité, ou à sortir de HOC pour le faire — l'inverse de
       l'exigence « toutes les fonctionnalités de l'agenda du professeur similaires à celles de
       l'agenda de l'admin ». L'événement part quand même dans son agenda Google, simplement sans
       convocation à envoyer. */

    // Même contrôle que côté admin : les participants doivent appartenir au même établissement
    // que le professeur qui crée l'événement.
    const tousLesIds = [...obligatoiresIds, ...optionnelsIds]
    const { data: participants, error: erreurParticipants } = await serviceClient
      .from('profiles')
      .select('id, nom, prenom, email, role')
      .eq('etablissement_id', etablissementId)
      .in('id', tousLesIds)
    if (erreurParticipants) {
      return Response.json({ error: erreurParticipants.message }, { status: 500 })
    }
    const parId = new Map((participants ?? []).map((p) => [p.id, p]))
    if (tousLesIds.some((id) => !parId.has(id))) {
      return Response.json({ error: 'Un participant est introuvable dans cet établissement.' }, { status: 400 })
    }

    const { data: evenement, error: erreurInsert } = await serviceClient
      .from('evenements_admin')
      .insert({
        etablissement_id: etablissementId,
        titre,
        debut: debutIso,
        duree_minutes: dureeMinutes,
        participants_obligatoires: obligatoiresIds,
        participants_optionnels: optionnelsIds,
        notes: corps.notes?.trim() || null,
        cree_par: profileId,
      })
      .select('id')
      .single()
    if (erreurInsert || !evenement) {
      return Response.json({ error: erreurInsert?.message ?? "L'événement n'a pas pu être créé." }, { status: 500 })
    }

    /* Lien Meet en tâche de fond, jamais bloquant — même logique que creer-evenement.ts admin.
       Hôte = le professeur lui-même (0107) : le rendez-vous qu'il crée part de SON agenda et de
       SON adresse, l'admin n'en est pas destinataire sauf s'il figure dans les participants
       choisis ci-dessus. */
    const hote = await integrationHoteReunion(serviceClient, { organisateurId: profileId, etablissementId })
    if (hote) {
      waitUntil(
        (async () => {
          try {
            const emailsInvites = tousLesIds
              .map((id) => parId.get(id)?.email)
              .filter((email): email is string => !!email && email !== hote.googleEmail)
            const { eventId, lienVisio } = await creerEvenementVisio(hote, {
              titre,
              description: corps.notes?.trim() || undefined,
              debut: debutIso,
              dureeMinutes,
              emailsInvites,
              /* Meet, comme pour un rendez-vous créé par l'administration : la règle d'or ne
                 réserve Jitsi qu'aux réunions COLLECTIVES, et un rendez-vous n'en est pas une.
                 Voir FournisseurVisio. */
              fournisseur: 'google_meet',
            })
            await serviceClient.from('evenements_admin').update({ google_event_id: eventId, lien_meet: lienVisio }).eq('id', evenement.id)
            await noterErreurHote(serviceClient, hote, null)
          } catch (erreurGoogle) {
            await noterErreurHote(
              serviceClient,
              hote,
              erreurGoogle instanceof Error ? erreurGoogle.message : 'Échec de création du lien Meet.',
            )
          }
        })(),
      )
    }

    return Response.json({ id: evenement.id, lienMeet: null })
  } catch (erreur) {
    if (erreur instanceof TeacherAuthError) {
      return Response.json({ error: erreur.message }, { status: erreur.status })
    }
    return Response.json({ error: 'Erreur interne.' }, { status: 500 })
  }
}
