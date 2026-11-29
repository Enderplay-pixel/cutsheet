/**
 * Umweltdaten einer Produktion (Plan Kino-Ausbau, AP E9): die Tätigkeitsdaten
 * für einen CO2-Rechner als Tabelle, CSV und PDF. Gerechnet in
 * lib/umweltdaten.ts. Gagen stehen nicht darin, sichtbar für alle Mitglieder.
 */
import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireAuth } from '../middleware/auth'
import { requireMember } from '../middleware/projectAuth'
import { umweltdaten, umweltHtml } from '../lib/umweltdaten'
import { schreibeCsv } from '../lib/tabelle'
import { dateiname } from '../lib/dateiname'
import { generatePdf } from './pdf'

const router = Router()

router.get('/projects/:projectId/umweltdaten', requireAuth, requireMember, async (req: Request, res: Response) => {
  const d = await umweltdaten(db, Number(req.params.projectId))
  if (req.query.format !== 'csv') return res.json({ data: d, error: null })
  const csv = schreibeCsv(
    ['Bereich', 'Angabe', 'Wert', 'Einheit', 'Quelle'],
    d.abschnitte.flatMap((a) => a.zeilen.map((z) => [a.titel, z.angabe, String(z.wert).replace('.', ','), z.einheit, z.quelle]))
  )
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="umweltdaten-${d.stand}.csv"`)
  return res.send(csv)
})

router.get('/projects/:projectId/umweltdaten.pdf', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const projekt = (await db.get(
    'SELECT p.title, s.header_color FROM projects p LEFT JOIN project_settings s ON s.project_id = p.id WHERE p.id = ?', [projectId])) as any
  const pdf = await generatePdf(umweltHtml({ ...(await umweltdaten(db, projectId)), projekt: projekt?.title || '', akzent: projekt?.header_color || undefined }))
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="umweltdaten-${dateiname(projekt?.title, 'projekt')}.pdf"`)
  return res.send(pdf)
})

export default router
