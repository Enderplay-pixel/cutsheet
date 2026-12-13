import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireAuth } from '../middleware/auth'
import { requireMember, getUserProjectRole } from '../middleware/projectAuth'
import { personenDesKontos, eigeneAbteilungen, istEigeneAufgabe } from '../lib/konto'
import { darfAendern, darfSehen, type AufgabenKonto } from '../lib/aufgabenRechte'
import { personMitNamen } from '../lib/zustaendige'
import { fristVon, FRIST_DREHTAG_SQL } from '../lib/aufgabenFrist'
import { effektiveUnit, unitKuerzelSql } from '../lib/units'
import { istIsoDatum } from '../lib/datum'
import { meldeZuweisung } from '../lib/aufgabenMeldung'

const router = Router()

// Aufgabenmanagement mit Abnahmeschleife (PreProducer-Parität):
// offen → in_arbeit → abnahme → erledigt
const VALID_STATUS = ['offen', 'in_arbeit', 'abnahme', 'erledigt']

/**
 * Rolle, Personen und Abteilungen des anfragenden Kontos für die Rechte an
 * einer Aufgabe (AU2). Ein globaler Admin gilt als Admin. Die Rolle wird hier
 * gelesen, nicht vom Schreibschutz übernommen: der lässt globale Admins ohne
 * Rolle durch und steht nicht vor jedem Aufruf. Das Kalender-Abo liest hier
 * mit (AU4), damit es dieselben Aufgaben sieht wie die Seite.
 */
export async function kontoLesen(req: Request, projektId: number): Promise<AufgabenKonto> {
  return kontoVon((req as any).user, projektId)
}

/** Wie `kontoLesen`, für das Abo mit eigener Adresse ohne Anmeldung (AU4b). */
export async function kontoVon(user: { id?: number; role?: string } | undefined, projektId: number): Promise<AufgabenKonto> {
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
 *
 * Seit AU3 dazu `frist` (Z2, lib/aufgabenFrist.ts), `bezug` (Szene, Drehtag,
 * Motiv, Rolle mit dem, woran man sie erkennt, und der Seite, auf der sie
 * gepflegt werden) und `drehtag_ausgefallen` (Z6). `text` ist der Wert aus
 * den Daten (Szenennummer, Name), den Satz baut der Client in seiner Sprache.
 * Sortiert wird nach der Frist, nicht nach `due_date`: das ist bei einer
 * Frist am Drehtag leer.
 */
async function aufgabenLesen(bedingung: string, werte: any[], konto: AufgabenKonto): Promise<any[]> {
  const zeilen = await db.all(
    `SELECT t.*, u.name AS created_by_name, c.name AS stab_name, c.department AS stab_abteilung, k.name AS konto_name,
            s.scene_number AS bezug_szene, l.name AS bezug_motiv, ch.name AS bezug_rolle,
            fd.day_number AS bezug_tag_nr, fd.date AS bezug_tag_datum, fd.status AS bezug_tag_status,
            ${unitKuerzelSql('fu')} AS bezug_tag_unit
       FROM project_tasks t
       LEFT JOIN users u ON u.id = t.created_by
       LEFT JOIN crew c ON c.id = t.assignee_crew_id
       LEFT JOIN users k ON k.id = t.assignee_user_id
       LEFT JOIN scenes s ON s.id = t.scene_id
       LEFT JOIN shoot_days fd ON fd.id = t.shoot_day_id
       LEFT JOIN units fu ON fu.id = ${effektiveUnit('fd')}
       LEFT JOIN locations l ON l.id = t.location_id
       LEFT JOIN characters ch ON ch.id = t.character_id
      WHERE ${bedingung}
      ORDER BY t.sort_order, t.id`,
    werte)
  const aufgaben = zeilen.filter((t) => darfSehen(konto, t)).map(({
    stab_name, stab_abteilung, konto_name,
    bezug_szene, bezug_motiv, bezug_rolle, bezug_tag_nr, bezug_tag_datum, bezug_tag_status, bezug_tag_unit, ...t
  }) => {
    const crewId = t.assignee_crew_id == null ? null : Number(t.assignee_crew_id)
    const kontoId = t.assignee_user_id == null ? null : Number(t.assignee_user_id)
    const eigene = istEigeneAufgabe(t, { userId: konto.kontoId, crew: konto.personen, abteilungen: konto.abteilungen })
    const bezug: Array<Record<string, unknown>> = []
    if (t.scene_id != null) bezug.push({ art: 'szene', id: Number(t.scene_id), text: String(bezug_szene ?? ''), pfad: 'drehbuch' })
    if (t.shoot_day_id != null) {
      bezug.push({
        art: 'drehtag', id: Number(t.shoot_day_id), text: String(bezug_tag_nr ?? ''), pfad: 'drehplan',
        nr: Number(bezug_tag_nr), unit: bezug_tag_unit ?? null, datum: istIsoDatum(bezug_tag_datum) ? String(bezug_tag_datum) : null,
      })
    }
    if (t.location_id != null) bezug.push({ art: 'motiv', id: Number(t.location_id), text: String(bezug_motiv ?? ''), pfad: 'motive' })
    if (t.character_id != null) bezug.push({ art: 'rolle', id: Number(t.character_id), text: String(bezug_rolle ?? ''), pfad: 'besetzung' })
    return {
      ...t,
      due_offset_days: t.shoot_day_id != null && t.due_offset_days != null ? Number(t.due_offset_days) : null,
      frist: fristVon(t, bezug_tag_datum),
      bezug,
      drehtag_ausgefallen: t.shoot_day_id != null && bezug_tag_status === 'Ausgefallen',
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
  // Erledigt zuletzt, dann nach Frist (ohne Frist hinten), sonst wie gespeichert
  const rang = (a: any) => (a.status === 'erledigt' ? 1 : 0)
  return aufgaben.sort((a, b) => rang(a) - rang(b)
    || (a.frist === b.frist ? 0 : a.frist === null ? 1 : b.frist === null ? -1 : a.frist < b.frist ? -1 : 1))
}

/** Worauf eine Aufgabe zeigen kann (AU3), je Art höchstens einmal */
const BEZUEGE = [
  { spalte: 'scene_id', tabelle: 'scenes', fehler: 'Die Szene gehört nicht zu diesem Projekt' },
  { spalte: 'shoot_day_id', tabelle: 'shoot_days', fehler: 'Der Drehtag gehört nicht zu diesem Projekt' },
  { spalte: 'location_id', tabelle: 'locations', fehler: 'Das Motiv gehört nicht zu diesem Projekt' },
  { spalte: 'character_id', tabelle: 'characters', fehler: 'Die Rolle gehört nicht zu diesem Projekt' },
] as const

type Bezug = { scene_id: number | null; shoot_day_id: number | null; location_id: number | null; character_id: number | null; due_date: string | null; due_offset_days: number | null }

/**
 * Bezüge und Frist aus der Eingabe (AU3), mit dem, was schon gespeichert ist.
 * Jede Kennung muss zum Projekt gehören. Eine Frist ist ein Datum oder "n Tage
 * vor dem Drehtag" (0 bis 365), nicht beides; mit Abstand ist `due_date` leer.
 * Ein Abstand ohne Drehtag wird abgewiesen. Löst die Eingabe den Drehtag,
 * bleibt die zuletzt errechnete Frist als Datum stehen - wie beim Löschen
 * des Drehtags (lib/aufgabenFrist.ts) - statt still zu verschwinden.
 */
async function bezugAusEingabe(projektId: number, b: Record<string, unknown>, bisher?: any): Promise<Bezug | { fehler: string }> {
  const neu: Record<string, number | null> = {}
  for (const { spalte, tabelle, fehler } of BEZUEGE) {
    if (!(spalte in b)) { neu[spalte] = bisher?.[spalte] == null ? null : Number(bisher[spalte]); continue }
    const id = kennungAus(b[spalte])
    if (id === null) { neu[spalte] = null; continue }
    if (id === 'ungueltig' || !(await db.get(`SELECT id FROM ${tabelle} WHERE id = ? AND project_id = ?`, [id, projektId]))) return { fehler }
    neu[spalte] = id
  }

  const mitAbstand = 'due_offset_days' in b && b.due_offset_days !== null && b.due_offset_days !== ''
  const mitDatum = b.due_date !== undefined && b.due_date !== null && b.due_date !== ''
  if (mitAbstand && mitDatum) return { fehler: 'Eine Frist ist ein Datum oder Tage vor dem Drehtag, nicht beides' }
  let abstand: number | null = bisher?.shoot_day_id != null && bisher?.due_offset_days != null ? Number(bisher.due_offset_days) : null
  if ('due_offset_days' in b) {
    if (mitAbstand) {
      const n = Number(b.due_offset_days)
      if (!Number.isInteger(n) || n < 0 || n > 365) return { fehler: 'Tage vor dem Drehtag: eine ganze Zahl von 0 bis 365' }
      abstand = n
    } else abstand = null
  }
  let datum: string | null = b.due_date !== undefined ? (mitDatum ? String(b.due_date) : null) : (bisher?.due_date ?? null)
  // Ein neues Datum ersetzt die Frist am Drehtag
  if (mitDatum) abstand = null
  if (abstand !== null && neu.shoot_day_id === null) {
    if (mitAbstand) return { fehler: 'Tage vor dem Drehtag gehen nur mit einem Drehtag' }
    // Die Eingabe hat den Drehtag gelöst: die letzte Frist bleibt als Datum
    const tag = await db.get('SELECT date FROM shoot_days WHERE id = ?', [bisher.shoot_day_id]) as any
    datum = fristVon(bisher, tag?.date)
    abstand = null
  }
  if (abstand !== null) datum = null
  return {
    scene_id: neu.scene_id, shoot_day_id: neu.shoot_day_id, location_id: neu.location_id, character_id: neu.character_id,
    due_date: datum, due_offset_days: abstand,
  }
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
 * `ich.crew_id` (AU5): die erste Person des anfragenden Kontos im Stab, für
 * die Vorbelegung in "Meine" und den Hinweis, dass das Konto mit keiner
 * Person verbunden ist.
 */
router.get('/projects/:projectId/tasks/auswahl', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projektId = Number(req.params.projectId)
  const MITGLIED = `(u.id = (SELECT owner_id FROM projects WHERE id = ?)
                     OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = ? AND m.user_id = u.id))`
  const [personen, mitglieder, eigene] = await Promise.all([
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
    personenDesKontos(db, projektId, (req as any).user?.id),
  ])
  const nachName = (a: any, b: any) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'de')
  const abteilungen = [...new Set(personen.map((p) => String(p.abteilung ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'))
  return res.json({ data: {
    personen: personen.sort(nachName), mitglieder: mitglieder.sort(nachName), abteilungen,
    ich: { crew_id: eigene.crew.length ? Math.min(...eigene.crew) : null },
  }, error: null })
})

// POST /api/projects/:projectId/tasks
router.post('/projects/:projectId/tasks', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projektId = Number(req.params.projectId)
  const { title, description, department, status } = req.body as Record<string, string | undefined>
  if (!title?.trim()) return res.status(400).json({ data: null, error: 'Titel erforderlich' })
  const eingabe = await zustaendigAusEingabe(projektId, req.body ?? {})
  if (eingabe && 'fehler' in eingabe) return res.status(400).json({ data: null, error: eingabe.fehler })
  const zustaendig = eingabe as Zustaendig | undefined
  const bezug = await bezugAusEingabe(projektId, req.body ?? {})
  if ('fehler' in bezug) return res.status(400).json({ data: null, error: bezug.fehler })

  // Ohne Abteilung gilt die der Person
  const abteilung = String(department ?? '').trim() || zustaendig?.abteilung || ''
  const result = await db.run(
    `INSERT INTO project_tasks (project_id, title, description, department, assignee, assignee_crew_id, assignee_user_id, due_date, status, created_by,
                                scene_id, shoot_day_id, location_id, character_id, due_offset_days)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [projektId, title.trim(), description || '', abteilung, zustaendig?.assignee ?? '',
     zustaendig?.crew_id ?? null, zustaendig?.user_id ?? null,
     bezug.due_date, VALID_STATUS.includes(String(status)) ? status : 'offen', req.user!.id,
     bezug.scene_id, bezug.shoot_day_id, bezug.location_id, bezug.character_id, bezug.due_offset_days]
  )
  const [task] = await aufgabenLesen('t.id = ?', [result.id], await kontoLesen(req, projektId))
  // Meldung an die zuständige Person mit Konto, nicht an sich selbst (AU7)
  await meldeZuweisung({
    id: result.id, project_id: projektId, title: title.trim(), frist: task?.frist ?? null,
    assignee_crew_id: zustaendig?.crew_id ?? null, assignee_user_id: zustaendig?.user_id ?? null,
  }, req.user!.id)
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

  const { title, description, department, status } = req.body as Record<string, string | undefined>
  const eingabe = await zustaendigAusEingabe(projektId, req.body ?? {})
  if (eingabe && 'fehler' in eingabe) return res.status(400).json({ data: null, error: eingabe.fehler })
  const zustaendig = eingabe as Zustaendig | undefined
  const bezug = await bezugAusEingabe(projektId, req.body ?? {}, existing)
  if ('fehler' in bezug) return res.status(400).json({ data: null, error: bezug.fehler })

  const newStatus = VALID_STATUS.includes(String(status)) ? String(status) : existing.status
  const completedAt = newStatus === 'erledigt'
    ? (existing.completed_at || new Date())
    : null
  // Ohne Abteilung gilt die der neu gewählten Person
  let abteilung = department ?? existing.department
  if (zustaendig && !String(abteilung ?? '').trim()) abteilung = zustaendig.abteilung

  await db.run(
    `UPDATE project_tasks SET title = ?, description = ?, department = ?, assignee = ?, assignee_crew_id = ?, assignee_user_id = ?,
            due_date = ?, status = ?, completed_at = ?,
            scene_id = ?, shoot_day_id = ?, location_id = ?, character_id = ?, due_offset_days = ?
     WHERE id = ?`,
    [title?.trim() || existing.title, description ?? existing.description, abteilung,
     zustaendig ? zustaendig.assignee : existing.assignee,
     zustaendig ? zustaendig.crew_id : existing.assignee_crew_id,
     zustaendig ? zustaendig.user_id : existing.assignee_user_id,
     bezug.due_date, newStatus, completedAt,
     bezug.scene_id, bezug.shoot_day_id, bezug.location_id, bezug.character_id, bezug.due_offset_days,
     req.params.id]
  )
  const [task] = await aufgabenLesen('t.id = ?', [req.params.id], konto)
  // Neu zuständig: nur, wer es vorher nicht war, bekommt eine Meldung (AU7)
  if (zustaendig && (zustaendig.crew_id !== (existing.assignee_crew_id ?? null) || zustaendig.user_id !== (existing.assignee_user_id ?? null))) {
    await meldeZuweisung({
      id: Number(existing.id), project_id: projektId, title: title?.trim() || existing.title, frist: task?.frist ?? null,
      assignee_crew_id: zustaendig.crew_id, assignee_user_id: zustaendig.user_id,
    }, req.user!.id, existing)
  }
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
