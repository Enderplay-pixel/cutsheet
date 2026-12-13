import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireAuth } from '../middleware/auth'
import { requireMember, getUserProjectRole } from '../middleware/projectAuth'
import { personenDesKontos, eigeneAbteilungen, istEigeneAufgabe } from '../lib/konto'
import { darfAendern, darfSehen, type AufgabenKonto } from '../lib/aufgabenRechte'
import { personMitNamen } from '../lib/zustaendige'

const router = Router()

// Aufgabenmanagement mit Abnahmeschleife (PreProducer-Parität):
// offen → in_arbeit → abnahme → erledigt
const VALID_STATUS = ['offen', 'in_arbeit', 'abnahme', 'erledigt']

/**
 * Rolle, Personen und Abteilungen des anfragenden Kontos für die Rechte an
 * einer Aufgabe (AU2). Ein globaler Admin gilt als Admin. Die Rolle wird hier
 * gelesen, nicht vom Schreibschutz übernommen: der lässt globale Admins ohne
 * Rolle durch und steht nicht vor jedem Aufruf.
 */
async function kontoLesen(req: Request, projektId: number): Promise<AufgabenKonto> {
  const user = (req as any).user
  const kontoId: number | undefined = user?.id
  const [rolle, personen, abteilungen] = await Promise.all([
    user?.role === 'admin' ? 'admin' : kontoId ? getUserProjectRole(kontoId, projektId) : null,
    personenDesKontos(db, projektId, kontoId),
    eigeneAbteilungen(db, projektId, kontoId),
  ])
  return { rolle, kontoId, personen: personen.crew, abteilungen }
}

/** 403 an einer Aufgabe, die das Konto nicht ändern darf (AU2). */
const nichtDeine = (res: Response) =>
  res.status(403).json({ data: null, error: 'Diese Aufgabe ändert, wer sie angelegt hat, wer zuständig ist, die Abteilung und die Produktion.' })

/**
 * Aufgaben mit ihrer Zuständigkeit (Aufgaben-Plan AU1): Name und Abteilung
 * kommen aus dem Stab, wenn die Person verknüpft ist - so gilt ein im Stab
 * geänderter Name auch hier. `eigene` nach Z3: die verknüpfte Person gehört
 * zum Konto (Stab über die E-Mail, Konto direkt); ohne verknüpfte Person
 * entscheidet die Abteilung, denn ein Name als bloßer Text lässt sich keinem
 * Konto zuordnen. Nur lesen sieht nur, was der eigenen Person zugewiesen ist;
 * `darf_aendern` sagt je Zeile, ob das Konto sie ändern und löschen darf (AU2).
 */
async function aufgabenLesen(bedingung: string, werte: any[], konto: AufgabenKonto): Promise<any[]> {
  const zeilen = await db.all(
    `SELECT t.*, u.name AS created_by_name, c.name AS stab_name, c.department AS stab_abteilung, k.name AS konto_name
       FROM project_tasks t
       LEFT JOIN users u ON u.id = t.created_by
       LEFT JOIN crew c ON c.id = t.assignee_crew_id
       LEFT JOIN users k ON k.id = t.assignee_user_id
      WHERE ${bedingung}
      ORDER BY CASE t.status WHEN 'erledigt' THEN 1 ELSE 0 END, t.due_date NULLS LAST, t.sort_order, t.id`,
    werte)
  return zeilen.filter((t) => darfSehen(konto, t)).map(({ stab_name, stab_abteilung, konto_name, ...t }) => {
    const crewId = t.assignee_crew_id == null ? null : Number(t.assignee_crew_id)
    const kontoId = t.assignee_user_id == null ? null : Number(t.assignee_user_id)
    const eigene = istEigeneAufgabe(t, { userId: konto.kontoId, crew: konto.personen, abteilungen: konto.abteilungen })
    return {
      ...t,
      zustaendig: {
        crew_id: crewId,
        user_id: kontoId,
        name: crewId !== null ? stab_name : kontoId !== null ? konto_name : t.assignee,
        abteilung: crewId !== null && stab_abteilung ? stab_abteilung : t.department,
        verknuepft: crewId !== null || kontoId !== null,
      },
      eigene,
      darf_aendern: darfAendern(konto, t),
    }
  })
}

type Zustaendig = { crew_id: number | null; user_id: number | null; assignee: string; abteilung: string }

/** Leer, null oder eine Kennung; alles andere ist keine gültige Angabe. */
function kennungAus(wert: unknown): number | null | 'ungueltig' {
  if (wert === null || wert === '' || wert === undefined) return null
  const n = Number(wert)
  return Number.isInteger(n) && n > 0 ? n : 'ungueltig'
}

/**
 * Die Zuständigkeit aus der Eingabe (AU1). Wer `assignee_crew_id` oder
 * `assignee_user_id` schickt, bestimmt die Person; die Person muss im Stab
 * des Projekts stehen, das Konto Mitglied sein. Kommt nur der Name (die Seite
 * bis AU5), wird er verknüpft wie beim Start: nur wenn genau eine Person im
 * Stab so heißt. `undefined`: die Eingabe sagt nichts zur Zuständigkeit.
 */
async function zustaendigAusEingabe(projektId: number, b: Record<string, unknown>): Promise<Zustaendig | { fehler: string } | undefined> {
  const mitPerson = 'assignee_crew_id' in b || 'assignee_user_id' in b
  if (!mitPerson && b.assignee === undefined) return undefined
  if (mitPerson) {
    const crewId = kennungAus(b.assignee_crew_id)
    const kontoId = kennungAus(b.assignee_user_id)
    if (crewId !== null && kontoId !== null) return { fehler: 'Zuständig ist eine Person aus dem Stab oder ein Konto, nicht beides' }
    if (crewId !== null) {
      const person = crewId === 'ungueltig' ? null
        : await db.get('SELECT id, name, department FROM crew WHERE id = ? AND project_id = ?', [crewId, projektId]) as any
      if (!person) return { fehler: 'Die Person gehört nicht zum Stab dieses Projekts' }
      return { crew_id: Number(person.id), user_id: null, assignee: String(person.name), abteilung: String(person.department ?? '') }
    }
    if (kontoId !== null) {
      const konto = kontoId === 'ungueltig' ? null
        : await db.get(
          `SELECT u.id, u.name FROM users u
            WHERE u.id = ? AND (u.id = (SELECT owner_id FROM projects WHERE id = ?)
               OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = ? AND m.user_id = u.id))`,
          [kontoId, projektId, projektId]) as any
      if (!konto) return { fehler: 'Das Konto ist kein Mitglied dieses Projekts' }
      return { crew_id: null, user_id: Number(konto.id), assignee: String(konto.name ?? ''), abteilung: '' }
    }
    // Beide leer: nur noch der Name als Text, oder nur die Abteilung
    return { crew_id: null, user_id: null, assignee: String(b.assignee ?? '').trim(), abteilung: '' }
  }
  const name = String(b.assignee ?? '').trim()
  const person = await personMitNamen(db, projektId, name)
  return person
    ? { crew_id: person.id, user_id: null, assignee: person.name, abteilung: person.department }
    : { crew_id: null, user_id: null, assignee: name, abteilung: '' }
}

// GET /api/projects/:projectId/tasks
router.get('/projects/:projectId/tasks', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projektId = Number(req.params.projectId)
  const rows = await aufgabenLesen('t.project_id = ?', [projektId], await kontoLesen(req, projektId))
  return res.json({ data: rows, error: null })
})

/**
 * GET /api/projects/:projectId/tasks/auswahl - wem eine Aufgabe gehören kann
 * (AU1): Personen des Stabs, Mitglieder ohne Stabeintrag, die Abteilungen des
 * Stabs. Ein Aufruf statt drei. `hat_konto`: ein Konto mit derselben E-Mail
 * ist Mitglied des Projekts - nur dann sieht die Person ihre Aufgaben.
 */
router.get('/projects/:projectId/tasks/auswahl', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projektId = Number(req.params.projectId)
  const MITGLIED = `(u.id = (SELECT owner_id FROM projects WHERE id = ?)
                     OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = ? AND m.user_id = u.id))`
  const [personen, mitglieder] = await Promise.all([
    db.all(
      `SELECT c.id AS crew_id, c.name, c.department AS abteilung,
              EXISTS (SELECT 1 FROM users u WHERE c.email <> '' AND LOWER(u.email) = LOWER(c.email) AND ${MITGLIED}) AS hat_konto
         FROM crew c WHERE c.project_id = ?`,
      [projektId, projektId, projektId]),
    db.all(
      `SELECT u.id AS user_id, u.name FROM users u
        WHERE ${MITGLIED}
          AND NOT EXISTS (SELECT 1 FROM crew c WHERE c.project_id = ? AND c.email <> '' AND LOWER(c.email) = LOWER(u.email))`,
      [projektId, projektId, projektId]),
  ])
  const nachName = (a: any, b: any) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'de')
  const abteilungen = [...new Set(personen.map((p) => String(p.abteilung ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'))
  return res.json({ data: { personen: personen.sort(nachName), mitglieder: mitglieder.sort(nachName), abteilungen }, error: null })
})

// POST /api/projects/:projectId/tasks
router.post('/projects/:projectId/tasks', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projektId = Number(req.params.projectId)
  const { title, description, department, due_date, status } = req.body as Record<string, string | undefined>
  if (!title?.trim()) return res.status(400).json({ data: null, error: 'Titel erforderlich' })
  const eingabe = await zustaendigAusEingabe(projektId, req.body ?? {})
  if (eingabe && 'fehler' in eingabe) return res.status(400).json({ data: null, error: eingabe.fehler })
  const zustaendig = eingabe as Zustaendig | undefined

  // Ohne Abteilung gilt die der Person
  const abteilung = String(department ?? '').trim() || zustaendig?.abteilung || ''
  const result = await db.run(
    `INSERT INTO project_tasks (project_id, title, description, department, assignee, assignee_crew_id, assignee_user_id, due_date, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [projektId, title.trim(), description || '', abteilung, zustaendig?.assignee ?? '',
     zustaendig?.crew_id ?? null, zustaendig?.user_id ?? null,
     due_date || null, VALID_STATUS.includes(String(status)) ? status : 'offen', req.user!.id]
  )
  const [task] = await aufgabenLesen('t.id = ?', [result.id], await kontoLesen(req, projektId))
  return res.status(201).json({ data: task, error: null })
})

// PUT /api/tasks/:id
router.put('/tasks/:id', requireAuth, async (req: Request, res: Response) => {
  const existing = await db.get('SELECT * FROM project_tasks WHERE id = ?', [req.params.id]) as any
  if (!existing) return res.status(404).json({ data: null, error: 'Aufgabe nicht gefunden' })
  const projektId = Number(existing.project_id)
  // Nach dem Schreibschutz (Stufe Abteilungsleitung) die Aufgabe selbst (AU2)
  const konto = await kontoLesen(req, projektId)
  if (!darfAendern(konto, existing)) return nichtDeine(res)

  const { title, description, department, due_date, status } = req.body as Record<string, string | undefined>
  const eingabe = await zustaendigAusEingabe(projektId, req.body ?? {})
  if (eingabe && 'fehler' in eingabe) return res.status(400).json({ data: null, error: eingabe.fehler })
  const zustaendig = eingabe as Zustaendig | undefined

  const newStatus = VALID_STATUS.includes(String(status)) ? String(status) : existing.status
  const completedAt = newStatus === 'erledigt'
    ? (existing.completed_at || new Date())
    : null
  // Ohne Abteilung gilt die der neu gewählten Person
  let abteilung = department ?? existing.department
  if (zustaendig && !String(abteilung ?? '').trim()) abteilung = zustaendig.abteilung

  await db.run(
    `UPDATE project_tasks SET title = ?, description = ?, department = ?, assignee = ?, assignee_crew_id = ?, assignee_user_id = ?,
            due_date = ?, status = ?, completed_at = ?
     WHERE id = ?`,
    [title?.trim() || existing.title, description ?? existing.description, abteilung,
     zustaendig ? zustaendig.assignee : existing.assignee,
     zustaendig ? zustaendig.crew_id : existing.assignee_crew_id,
     zustaendig ? zustaendig.user_id : existing.assignee_user_id,
     due_date !== undefined ? (due_date || null) : existing.due_date,
     newStatus, completedAt, req.params.id]
  )
  const [task] = await aufgabenLesen('t.id = ?', [req.params.id], konto)
  return res.json({ data: task, error: null })
})

// DELETE /api/tasks/:id
router.delete('/tasks/:id', requireAuth, async (req: Request, res: Response) => {
  // Wie PUT (AU2). Eine Aufgabe, die es nicht gibt, bleibt wie bisher "gelöscht".
  const existing = await db.get('SELECT * FROM project_tasks WHERE id = ?', [req.params.id]) as any
  if (existing && !darfAendern(await kontoLesen(req, Number(existing.project_id)), existing)) return nichtDeine(res)
  await db.run('DELETE FROM project_tasks WHERE id = ?', [req.params.id])
  return res.json({ data: { ok: true }, error: null })
})

export default router
