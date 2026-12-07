/**
 * Wettervorhersage eines Drehtags (Plan "CutSheet Seitenaufbau - Dashboard",
 * AP DA10). Jedes Mitglied des Projekts darf sie sehen; sie verrät nur, was
 * Dispo und Motiv ohnehin zeigen. Die Rechnung steht in services/wetter.ts.
 *
 * Antwort: Werte der Drehzeit, `stand` (Zeit des Abrufs), `ort`, `punkt`,
 * oder ein `grund`: kein_ort, zu_weit_weg, vergangen, nicht_erreichbar,
 * keine_werte. Fällt der Dienst aus, kommen alte Werte mit ihrem Stand und
 * dem Grund nicht_erreichbar.
 */
import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireMemberVia, projectIdFromTable } from '../middleware/projectAuth'
import { heuteISO } from '../lib/datum'
import { wetterDerTage } from '../services/wetter'

const router = Router()

router.get('/shoot-days/:dayId/wetter', requireMemberVia(projectIdFromTable('shoot_days', 'dayId')), async (req: Request, res: Response) => {
  const id = Number(req.params.dayId)
  const wetter = (await wetterDerTage(db, [id], heuteISO())).get(id)
  if (!wetter) return res.status(404).json({ data: null, error: 'Drehtag nicht gefunden' })
  return res.json({ data: wetter, error: null })
})

export default router
