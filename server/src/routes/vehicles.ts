import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireAuth } from '../middleware/auth'
import { requireMember } from '../middleware/projectAuth'

const router = Router()

// All /projects/:projectId/* routes require membership
router.use('/projects/:projectId', requireAuth, requireMember)

// Fehler gehen an den Übersetzer (middleware/eingabe.ts) - vorher fing jede
// Route sie selbst ab und meldete auch eine falsche Eingabe als 500.

/**
 * Fahrzeuge mit Fahrer (AP D6): Kommt der Fahrer aus dem Stab, stehen Name
 * und Telefon dort - eine geänderte Nummer gilt auch hier. Der Text gehört
 * nur Fremdfahrern.
 */
const MIT_FAHRER = `SELECT v.*,
    CASE WHEN v.driver_crew_id IS NULL THEN v.driver_name ELSE c.name END AS driver_name,
    CASE WHEN v.driver_crew_id IS NULL THEN v.driver_phone ELSE c.phone END AS driver_phone
  FROM vehicles v LEFT JOIN crew c ON c.id = v.driver_crew_id`

/**
 * Wer fährt: Stabmitglied dieses Projekts (`driver_crew_id`) oder Text. Eine
 * Seite, die nur den Text kennt, schickt den Namen des Stabmitglieds zurück -
 * dann bleibt die Verknüpfung; ein anderer Name löst sie. `null` heißt: diese
 * Person gibt es im Stab nicht.
 */
async function fahrer(projectId: number, body: any, vorher: any): Promise<{ crew: number | null; name: string; telefon: string } | null> {
  const name = body?.driver_name === undefined ? String(vorher?.driver_name ?? '') : String(body.driver_name ?? '').trim()
  const telefon = body?.driver_phone === undefined ? String(vorher?.driver_phone ?? '') : String(body.driver_phone ?? '').trim()
  let crew = vorher?.driver_crew_id ?? null
  if (body?.driver_crew_id !== undefined) crew = body.driver_crew_id === null || body.driver_crew_id === '' ? null : Number(body.driver_crew_id)
  else if (crew && name !== vorher.driver_name) crew = null
  if (crew === null) return { crew, name, telefon }
  const person = Number.isInteger(crew) ? await db.get('SELECT id FROM crew WHERE id = ? AND project_id = ?', [crew, projectId]) : null
  return person ? { crew, name: '', telefon: '' } : null
}

// GET /api/projects/:projectId/vehicles
router.get('/projects/:projectId/vehicles', requireAuth, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const rows = await db.all(`${MIT_FAHRER} WHERE v.project_id = ? ORDER BY v.id ASC`, [projectId])
  return res.json({ data: rows, error: null })
})

// POST /api/projects/:projectId/vehicles
router.post('/projects/:projectId/vehicles', requireAuth, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const {
    name = '',
    license_plate = '',
    type = 'PKW',
    capacity = 4,
    notes = '',
  } = req.body as {
    name?: string
    license_plate?: string
    type?: string
    capacity?: number
    notes?: string
  }
  const f = await fahrer(projectId, req.body, null)
  if (!f) return res.status(404).json({ data: null, error: 'Person nicht gefunden' })
  const result = await db.run(`
    INSERT INTO vehicles (project_id, name, license_plate, type, capacity, driver_crew_id, driver_name, driver_phone, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [projectId, name, license_plate, type, capacity, f.crew, f.name, f.telefon, notes])
  const row = await db.get(`${MIT_FAHRER} WHERE v.id = ?`, [result.id])
  return res.status(201).json({ data: row, error: null })
})

// PUT /api/projects/:projectId/vehicles/:id
router.put('/projects/:projectId/vehicles/:id', requireAuth, async (req: Request, res: Response) => {
  const id = Number(req.params.id)
  // Nur eine Zeile aus dem Projekt im Pfad. Sonst ließ sich über eine
  // fremde Kennung die Zeile eines anderen Projekts ändern und auslesen.
  const existing = await db.get(`${MIT_FAHRER} WHERE v.id = ? AND v.project_id = ?`, [id, Number(req.params.projectId)])
  if (!existing) return res.status(404).json({ data: null, error: 'Fahrzeug nicht gefunden' })

  const {
    name,
    license_plate,
    type,
    capacity,
    notes,
  } = req.body as {
    name?: string
    license_plate?: string
    type?: string
    capacity?: number
    notes?: string
  }

  const f = await fahrer(Number(req.params.projectId), req.body, existing)
  if (!f) return res.status(404).json({ data: null, error: 'Person nicht gefunden' })
  await db.run(`
    UPDATE vehicles SET
      name = COALESCE(?, name),
      license_plate = COALESCE(?, license_plate),
      type = COALESCE(?, type),
      capacity = COALESCE(?, capacity),
      driver_crew_id = ?,
      driver_name = ?,
      driver_phone = ?,
      notes = COALESCE(?, notes)
    WHERE id = ?
  `, [name ?? null, license_plate ?? null, type ?? null, capacity ?? null, f.crew, f.name, f.telefon, notes ?? null, id])

  const row = await db.get(`${MIT_FAHRER} WHERE v.id = ?`, [id])
  return res.json({ data: row, error: null })
})

// DELETE /api/projects/:projectId/vehicles/:id
router.delete('/projects/:projectId/vehicles/:id', requireAuth, async (req: Request, res: Response) => {
  const id = Number(req.params.id)
  // Nur aus dem Projekt im Pfad: sonst löschte eine fremde Kennung im fremden Projekt
  const result = await db.run('DELETE FROM vehicles WHERE id = ? AND project_id = ?', [id, Number(req.params.projectId)])
  if (result.changes === 0) return res.status(404).json({ data: null, error: 'Fahrzeug nicht gefunden' })
  return res.json({ data: { id }, error: null })
})

export default router
