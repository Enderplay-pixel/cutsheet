import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireAuth } from '../middleware/auth'
import { requireMember } from '../middleware/projectAuth'
import { istKostenart } from '../lib/ffaSchema'
import { kostenstandLaden } from '../lib/kostenstandProjekt'

/**
 * Kostenart eines Belegs (AP B1): 1 bis 11 oder leer. Ohne Angabe, aber mit
 * Kalkulationszeile, gilt die Kostenart der Zeile. undefined heißt Unsinn.
 */
async function kostenartDesBelegs(wert: unknown, zeileId: unknown): Promise<number | null | undefined> {
  if (wert !== undefined && wert !== null && wert !== '') {
    const n = Number(wert)
    return istKostenart(n) ? n : undefined
  }
  if (wert === undefined && zeileId) {
    const z = await db.get('SELECT cost_group FROM budget_lines WHERE id = ?', [zeileId]) as any
    return istKostenart(Number(z?.cost_group)) ? Number(z.cost_group) : null
  }
  return null
}

const router = Router()

// Kostenstand: Ist-Kosten (Belege) gegen die aktive Kalkulation (PreProducer-Parität)

// GET /api/projects/:projectId/expenses
router.get('/projects/:projectId/expenses', requireAuth, requireMember, async (req: Request, res: Response) => {
  const rows = await db.all(
    'SELECT * FROM expenses WHERE project_id = ? ORDER BY expense_date DESC NULLS LAST, id DESC',
    [req.params.projectId]
  )
  return res.json({ data: rows, error: null })
})

// POST /api/projects/:projectId/expenses
router.post('/projects/:projectId/expenses', requireAuth, requireMember, async (req: Request, res: Response) => {
  const { description, category, amount_cents, receipt_no, expense_date, budget_line_id, paid } = req.body as any
  if (!description?.trim()) return res.status(400).json({ data: null, error: 'Beschreibung erforderlich' })
  const amount = Math.round(Number(amount_cents) || 0)
  // Nur eine Kalkulationszeile aus diesem Projekt
  if (budget_line_id) {
    const zeile = await db.get(
      'SELECT bl.id FROM budget_lines bl JOIN budget_versions bv ON bl.budget_version_id = bv.id WHERE bl.id = ? AND bv.project_id = ?',
      [budget_line_id, req.params.projectId]
    )
    if (!zeile) return res.status(404).json({ data: null, error: 'Kalkulationszeile nicht gefunden' })
  }
  const kostenart = await kostenartDesBelegs((req.body as any).cost_group, budget_line_id)
  if (kostenart === undefined) return res.status(400).json({ data: null, error: 'Unbekannte Kostenart' })

  const result = await db.run(
    `INSERT INTO expenses (project_id, description, category, amount_cents, receipt_no, expense_date, budget_line_id, paid, cost_group)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.params.projectId, description.trim(), category || '', amount, receipt_no || '',
     expense_date || null, budget_line_id || null, paid !== false, kostenart]
  )
  const row = await db.get('SELECT * FROM expenses WHERE id = ?', [result.id])
  return res.status(201).json({ data: row, error: null })
})

// PUT /api/expenses/:id
router.put('/expenses/:id', requireAuth, async (req: Request, res: Response) => {
  const existing = await db.get('SELECT * FROM expenses WHERE id = ?', [req.params.id]) as any
  if (!existing) return res.status(404).json({ data: null, error: 'Beleg nicht gefunden' })

  const { description, category, amount_cents, receipt_no, expense_date, budget_line_id, paid } = req.body as any
  // Nur eine Kalkulationszeile aus dem Projekt des Belegs
  if (budget_line_id) {
    const zeile = await db.get(
      'SELECT bl.id FROM budget_lines bl JOIN budget_versions bv ON bl.budget_version_id = bv.id WHERE bl.id = ? AND bv.project_id = ?',
      [budget_line_id, existing.project_id]
    )
    if (!zeile) return res.status(404).json({ data: null, error: 'Kalkulationszeile nicht gefunden' })
  }
  const kostenartNeu = (req.body as any).cost_group === undefined && budget_line_id === undefined
    ? existing.cost_group
    : await kostenartDesBelegs((req.body as any).cost_group, budget_line_id)
  if (kostenartNeu === undefined) return res.status(400).json({ data: null, error: 'Unbekannte Kostenart' })
  await db.run(
    `UPDATE expenses SET description = ?, category = ?, amount_cents = ?, receipt_no = ?, expense_date = ?, budget_line_id = ?, paid = ?, cost_group = ?
     WHERE id = ?`,
    [description?.trim() || existing.description, category ?? existing.category,
     amount_cents !== undefined ? Math.round(Number(amount_cents) || 0) : existing.amount_cents,
     receipt_no ?? existing.receipt_no,
     expense_date !== undefined ? (expense_date || null) : existing.expense_date,
     budget_line_id !== undefined ? (budget_line_id || null) : existing.budget_line_id,
     paid !== undefined ? paid !== false : existing.paid,
     kostenartNeu,
     req.params.id]
  )
  const row = await db.get('SELECT * FROM expenses WHERE id = ?', [req.params.id])
  return res.json({ data: row, error: null })
})

// DELETE /api/expenses/:id
router.delete('/expenses/:id', requireAuth, async (req: Request, res: Response) => {
  await db.run('DELETE FROM expenses WHERE id = ?', [req.params.id])
  return res.json({ data: { ok: true }, error: null })
})

// GET /api/projects/:projectId/kostenstand - Kalkulation, Ist, noch zu erwarten
// und Endstand je Kostenart (FFA) oder Kategorie, darunter je Zeile (AP B1, E1)
router.get('/projects/:projectId/kostenstand', requireAuth, requireMember, async (req: Request, res: Response) => {
  return res.json({ data: await kostenstandLaden(String(req.params.projectId)), error: null })
})

export default router
