import { Router } from 'express'
import { db } from '../db'
import { requireMember } from '../middleware/projectAuth'
import { heuteISO } from '../lib/datum'
import { ohneGagen } from '../lib/gagenschutz'
import { ladeKonflikte } from '../lib/konflikteProjekt'

const router = Router()

// All /projects/:projectId/* routes require membership
router.use('/projects/:projectId', requireMember)

/**
 * Konfliktradar eines Projekts. Die Prüfungen stehen in
 * lib/konflikteProjekt.ts (Dashboard-Plan, AP DA3), damit Radar und
 * Dashboard dieselben Meldungen lesen.
 */
router.get('/projects/:projectId/conflicts', async (req, res) => {
  const data = await ladeKonflikte(db, Number(req.params.projectId), { ohneGagen: ohneGagen(req), heute: heuteISO() })
  res.json({ data, error: null })
})

export default router
