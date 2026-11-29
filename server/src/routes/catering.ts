import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireMemberVia, projectIdFromTable } from '../middleware/projectAuth'
import { personAngaben, istPersonenart, PERSONEN_TABELLE } from '../lib/person'
import { drehtageBesetzung, drehtageStab } from '../lib/drehtage'

const router = Router()

// Verpflegungswuensche sind Gesundheitsangaben - nur fuer Projektbeteiligte
router.use('/shoot-days/:dayId', requireMemberVia(projectIdFromTable('shoot_days', 'dayId')))
router.use('/projects/:pid', requireMemberVia(async req => Number(req.params.pid) || null))

async function enrichWithPersonName(entry: any): Promise<any> {
  const person = await personAngaben(entry.person_type, entry.person_id)
  return { ...entry, person_name: person?.name || '' }
}

// GET /api/projects/:pid/catering-preferences
router.get('/projects/:pid/catering-preferences', async (req: Request, res: Response) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ data: null, error: 'Nicht authentifiziert' })

  const rows = await db.all(
    'SELECT * FROM catering_preferences WHERE project_id = ? ORDER BY person_type ASC, person_id ASC',
    [req.params.pid]
  ) as any[]

  const enriched = await Promise.all(rows.map(enrichWithPersonName))
  return res.json({ data: enriched, error: null })
})

// POST /api/projects/:pid/catering-preferences - upsert
router.post('/projects/:pid/catering-preferences', async (req: Request, res: Response) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ data: null, error: 'Nicht authentifiziert' })

  const { person_type, person_id, dietary = 'keine', allergies = '', notes = '' } = req.body

  if (!person_type || !person_id) {
    return res.status(400).json({ data: null, error: 'person_type und person_id erforderlich' })
  }

  if (!istPersonenart(person_type)) {
    return res.status(400).json({ data: null, error: 'Unbekannte Personenart' })
  }
  // Die Liste holt den Namen über die Kennung dazu - eine Person aus einem
  // fremden Projekt stünde sonst mit Namen in dieser Verpflegungsliste.
  const personenTabelle = PERSONEN_TABELLE[person_type]
  const person = await db.get(`SELECT id FROM ${personenTabelle} WHERE id = ? AND project_id = ?`, [person_id, req.params.pid])
  if (!person) return res.status(404).json({ data: null, error: 'Person nicht gefunden' })

  // Upsert: INSERT ... ON CONFLICT DO UPDATE
  const result = await db.run(
    `INSERT INTO catering_preferences (project_id, person_type, person_id, dietary, allergies, notes)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (project_id, person_type, person_id)
     DO UPDATE SET dietary=EXCLUDED.dietary, allergies=EXCLUDED.allergies, notes=EXCLUDED.notes`,
    [req.params.pid, person_type, person_id, dietary, allergies, notes]
  )

  // Retrieve the upserted row
  const row = await db.get(
    'SELECT * FROM catering_preferences WHERE project_id = ? AND person_type = ? AND person_id = ?',
    [req.params.pid, person_type, person_id]
  ) as any

  return res.status(200).json({ data: await enrichWithPersonName(row), error: null })
})

// DELETE /api/catering-preferences/:id
router.delete('/catering-preferences/:id', async (req: Request, res: Response) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ data: null, error: 'Nicht authentifiziert' })

  const existing = await db.get('SELECT * FROM catering_preferences WHERE id = ?', [req.params.id]) as any
  if (!existing) return res.status(404).json({ data: null, error: 'Eintrag nicht gefunden' })

  await db.run('DELETE FROM catering_preferences WHERE id = ?', [req.params.id])
  return res.json({ data: { id: parseInt(req.params.id) }, error: null })
})

// GET /api/shoot-days/:dayId/catering-list
router.get('/shoot-days/:dayId/catering-list', async (req: Request, res: Response) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ data: null, error: 'Nicht authentifiziert' })

  const day = await db.get('SELECT * FROM shoot_days WHERE id = ?', [req.params.dayId]) as any
  if (!day) return res.status(404).json({ data: null, error: 'Drehtag nicht gefunden' })

  // Get call sheet for this day
  const sheet = await db.get('SELECT id FROM call_sheets WHERE shoot_day_id = ?', [req.params.dayId]) as any

  let callEntries: any[] = []
  if (sheet) {
    callEntries = await db.all(
      'SELECT person_type, person_id, MAX(headcount) AS headcount FROM call_sheet_entries WHERE call_sheet_id = ? GROUP BY person_type, person_id',
      [sheet.id]
    ) as any[]
  } else {
    // Ohne Dispo (AP D6): Besetzung der Szenen und Stab der Unit, wie
    // Kalkulation und DOOD zählen (lib/drehtage.ts). Komparsen stehen immer
    // in einer Dispo - wer einen Tag hat, hat auch seine Dispo.
    const tag = Number(day.id)
    const [besetzung, stab] = [await drehtageBesetzung(db, day.project_id), await drehtageStab(db, day.project_id)]
    for (const [art, tage] of [['cast', besetzung], ['crew', stab]] as const) {
      for (const [id, s] of tage) if (s.has(tag)) callEntries.push({ person_type: art, person_id: id, headcount: 1 })
    }
  }

  // For each person, look up catering preference and name
  const entries = await Promise.all(callEntries.map(async (e: any) => {
    // Komparsen essen mit: Sie zählen für die Verpflegung des Tages
    const person = await personAngaben(e.person_type, e.person_id)
    const person_name = person?.name || ''
    // Eine Gruppe isst mit ihrer Kopfzahl (AP C1)
    const anzahl = person?.gruppe === true ? Number(e.headcount) || 1 : 1

    const pref = await db.get(
      'SELECT * FROM catering_preferences WHERE project_id = ? AND person_type = ? AND person_id = ?',
      [day.project_id, e.person_type, e.person_id]
    ) as any

    return {
      person_type: e.person_type,
      person_id: e.person_id,
      person_name,
      dietary: pref?.dietary || 'keine',
      allergies: pref?.allergies || '',
      notes: pref?.notes || '',
      catering_preference_id: pref?.id || null,
      anzahl,
      gruppe: person?.gruppe === true,
    }
  }))

  // Build summary counts by dietary
  const summary: Record<string, number> = {}
  for (const entry of entries) {
    const key = entry.dietary || 'keine'
    summary[key] = (summary[key] || 0) + entry.anzahl
  }

  return res.json({ data: { entries, summary, vorlaeufig: !sheet }, error: null })
})

export default router
