import { Router, Request, Response } from 'express'
import crypto from 'crypto'
import ical from 'ical-generator'
import { db } from '../db'
import { optionalAuth } from '../middleware/auth'
import { requireMember, getUserProjectRole } from '../middleware/projectAuth'
import { berlinZeitpunkt } from '../lib/datum'
import { fristVon, FRIST_DREHTAG_SQL } from '../lib/aufgabenFrist'
import { darfSehen } from '../lib/aufgabenRechte'
import { istEigeneAufgabe } from '../lib/konto'
import { plusTage } from '../lib/board'
import { kontoVon } from './tasks'

const router = Router()

/** Das Konto, für das der Kalender gebaut wird: angemeldet (Knopf) oder aus dem Abo. */
type KalenderKonto = { id: number; role?: string }

// GET /api/projects/:pid/calendar/export.ics
// Optional query: ?from=YYYY-MM-DD&to=YYYY-MM-DD
router.get('/projects/:pid/calendar/export.ics', optionalAuth, async (req: Request, res: Response) => {
  const { from, to } = req.query as { from?: string; to?: string }
  const kalender = await kalenderBauen(parseInt(req.params.pid), (req as any).user, from, to)
  if (kalender === null) {
    return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })
  }
  return kalenderSenden(res, kalender)
})

// ── Kalender-Abo mit eigener Adresse (Aufgaben-Plan AU4b) ────────────────────
//
// Florian, 13.12.2026: "Ja, echtes Abo", je Konto und Projekt. Bis dahin gab es
// die Datei nur hinter dem Knopf mit Anmeldung; ein Kalenderprogramm kann so
// nichts abonnieren und holt nie von selbst nach. Die Adresse trägt einen
// Schlüssel mit 256 Bit Zufall, gespeichert ist nur sein SHA-256. Hinter ihr
// steht dieselbe Funktion wie hinter dem Knopf (`kalenderBauen`), kein zweiter
// Weg zu den Daten; die Rolle wird bei jedem Abruf neu gelesen.

/** base64url von 32 Byte: 43 Zeichen. Alles andere ist kein Schlüssel. */
const SCHLUESSEL = /^[A-Za-z0-9_-]{43}$/
const hashVon = (schluessel: string) => crypto.createHash('sha256').update(schluessel, 'utf8').digest('hex')

// GET /api/projects/:projectId/kalender-abo - ob das eigene Abo besteht. Die
// Adresse selbst gibt es nur beim Erzeugen, danach steht nur ihr Hash da.
router.get('/projects/:projectId/kalender-abo', requireMember, async (req: Request, res: Response) => {
  const abo = await db.get('SELECT created_at FROM kalender_abos WHERE user_id = ? AND project_id = ?',
    [(req as any).user.id, Number(req.params.projectId)])
  return res.json({ data: { aktiv: !!abo, angelegt_am: abo?.created_at ?? null }, error: null })
})

// POST /api/projects/:projectId/kalender-abo - neue Adresse. Gab es schon
// eine, gilt sie ab sofort nicht mehr ("Link erneuern").
router.post('/projects/:projectId/kalender-abo', requireMember, async (req: Request, res: Response) => {
  const schluessel = crypto.randomBytes(32).toString('base64url')
  const abo = await db.get(
    `INSERT INTO kalender_abos (user_id, project_id, schluessel_hash) VALUES (?, ?, ?)
     ON CONFLICT (user_id, project_id) DO UPDATE SET schluessel_hash = EXCLUDED.schluessel_hash, created_at = NOW()
     RETURNING created_at`,
    [(req as any).user.id, Number(req.params.projectId), hashVon(schluessel)])
  return res.json({ data: { aktiv: true, angelegt_am: abo.created_at, pfad: `/api/kalender-abo/${schluessel}.ics` }, error: null })
})

// DELETE /api/projects/:projectId/kalender-abo - Abo beenden, die Adresse gilt ab sofort nicht mehr
router.delete('/projects/:projectId/kalender-abo', requireMember, async (req: Request, res: Response) => {
  await db.run('DELETE FROM kalender_abos WHERE user_id = ? AND project_id = ?',
    [(req as any).user.id, Number(req.params.projectId)])
  return res.json({ data: { aktiv: false, angelegt_am: null }, error: null })
})

// GET /api/kalender-abo/:schluessel.ics - ohne Anmeldung, für das Kalenderprogramm.
// Wer nicht mehr Mitglied ist, bekommt 404 wie bei einem unbekannten
// Schlüssel; wessen Rolle gesunken ist, bekommt, was die neue Rolle sieht.
router.get('/kalender-abo/:schluessel.ics', async (req: Request, res: Response) => {
  const { schluessel } = req.params
  const abo = SCHLUESSEL.test(schluessel)
    ? await db.get(
        `SELECT a.project_id, u.id, u.role FROM kalender_abos a JOIN users u ON u.id = a.user_id
          WHERE a.schluessel_hash = ?`, [hashVon(schluessel)])
    : null
  const mitglied = abo && (abo.role === 'admin' || await getUserProjectRole(abo.id, abo.project_id) !== null)
  const kalender = mitglied ? await kalenderBauen(abo.project_id, { id: abo.id, role: abo.role }) : null
  if (kalender === null) {
    return res.status(404).json({ data: null, error: 'Kalender-Abo nicht gefunden' })
  }
  return kalenderSenden(res, kalender)
})

function kalenderSenden(res: Response, kalender: string) {
  res.set('Content-Type', 'text/calendar; charset=utf-8')
  res.set('Content-Disposition', 'attachment; filename="cutsheet.ics"')
  return res.send(kalender)
}

/**
 * Der Kalender eines Projekts, wie ihn ein Konto sieht: Termine und Drehtage
 * für alle, Call Times und Fristen des Kontos. Knopf und Abo (AU4b) lesen
 * beide hier. `null`, wenn es das Projekt nicht gibt.
 */
async function kalenderBauen(projectId: number, konto: KalenderKonto | undefined, from?: string, to?: string): Promise<string | null> {
  const project = await db.get('SELECT id, title FROM projects WHERE id = ?', [projectId])
  if (!project) return null

  const cal = ical({ name: project.title || 'CutSheet Kalender' })

  // ── Project events ────────────────────────────────────────────────────────
  let eventSql = 'SELECT * FROM project_events WHERE project_id = ?'
  const eventParams: any[] = [projectId]
  if (from) { eventSql += ' AND start_date >= ?'; eventParams.push(from) }
  if (to)   { eventSql += ' AND start_date <= ?'; eventParams.push(to) }

  const projectEvents = await db.all(eventSql, eventParams)
  for (const ev of projectEvents) {
    const startDate = new Date(ev.start_date)
    const endDate = ev.end_date ? new Date(ev.end_date) : new Date(ev.start_date)

    // Make end inclusive for all-day events (add 1 day)
    if (ev.all_day) {
      endDate.setDate(endDate.getDate() + 1)
    }

    cal.createEvent({
      start: startDate,
      end: endDate,
      summary: ev.title || '',
      description: ev.notes || '',
      allDay: !!ev.all_day,
    })
  }

  // ── Shoot days (all-day events) ───────────────────────────────────────────
  let daySql = 'SELECT * FROM shoot_days WHERE project_id = ?'
  const dayParams: any[] = [projectId]
  if (from) { daySql += ' AND date >= ?'; dayParams.push(from) }
  if (to)   { daySql += ' AND date <= ?'; dayParams.push(to) }

  const shootDays = await db.all(daySql, dayParams)
  for (const day of shootDays) {
    const dayDate = new Date(day.date)
    const dayEnd = new Date(day.date)
    dayEnd.setDate(dayEnd.getDate() + 1)

    cal.createEvent({
      start: dayDate,
      end: dayEnd,
      summary: `Drehtag ${day.day_number}${day.unit !== 'Haupteinheit' ? ` (${day.unit})` : ''}`,
      description: day.notes || '',
      allDay: true,
    })
  }

  // ── Authenticated user's call sheet entries ───────────────────────────────
  if (konto) {
    const userId = konto.id

    // Find all crew/cast records linked to this user (by email match)
    const userRecord = await db.get('SELECT email FROM users WHERE id = ?', [userId])
    if (userRecord?.email) {
      const crewMembers = await db.all(
        'SELECT id FROM crew WHERE project_id = ? AND email = ?',
        [projectId, userRecord.email]
      )
      const castMembers = await db.all(
        'SELECT id FROM "cast" WHERE project_id = ? AND email = ?',
        [projectId, userRecord.email]
      )

      for (const cm of crewMembers) {
        await appendCallEntries(cal, cm.id, 'crew', shootDays, from, to)
      }
      for (const cm of castMembers) {
        await appendCallEntries(cal, cm.id, 'cast', shootDays, from, to)
      }
    }

    await appendAufgabenFristen(cal, konto, projectId, from, to)
  }

  return cal.toString()
}

/**
 * Fristen der eigenen offenen Aufgaben als ganztägige Termine (Aufgaben-Plan
 * AU4, Entscheidung E7). Gemessen am 05.12.2026: Aufgaben standen weder im
 * Kalender noch im Abo; wer ohne App arbeitet, erfuhr keine Frist.
 *
 * Eigene nach Z3 (`istEigeneAufgabe`), aber nur, was das Konto auch auf der
 * Seite sieht (AU2: Nur lesen nicht die der eigenen Abteilung). Die Frist
 * rechnet `lib/aufgabenFrist.ts` wie die Seite, sie wandert also mit dem
 * Drehtag. Die UID ist je Aufgabe fest: ein Kalender, der die Datei neu
 * einliest, verschiebt den Termin, statt einen zweiten anzulegen.
 */
async function appendAufgabenFristen(cal: ReturnType<typeof ical>, wer: KalenderKonto, projectId: number, from?: string, to?: string) {
  const konto = await kontoVon(wer, projectId)
  const eigen = { userId: konto.kontoId, crew: konto.personen, abteilungen: konto.abteilungen }
  const aufgaben = await db.all(
    `SELECT t.id, t.title, t.description, t.due_date, t.due_offset_days, t.shoot_day_id,
            t.assignee_crew_id, t.assignee_user_id, t.department, ${FRIST_DREHTAG_SQL}
       FROM project_tasks t
      WHERE t.project_id = ? AND t.status <> 'erledigt'`,
    [projectId])
  for (const t of aufgaben) {
    if (!darfSehen(konto, t) || !istEigeneAufgabe(t, eigen)) continue
    const frist = fristVon(t, t.frist_drehtag)
    if (!frist || (from && frist < from) || (to && frist > to)) continue
    cal.createEvent({
      id: `aufgabe-${t.id}@cutsheet`,
      start: new Date(`${frist}T00:00:00Z`),
      end: new Date(`${plusTage(frist, 1)}T00:00:00Z`),
      allDay: true,
      summary: `Frist: ${t.title}`,
      description: t.description || '',
    })
  }
}

async function appendCallEntries(
  cal: ReturnType<typeof ical>,
  personId: number,
  personType: string,
  shootDays: any[],
  from?: string,
  to?: string
) {
  // Build a lookup map of shoot_day_id → date from already-fetched shoot days
  const dayMap = new Map<number, string>()
  for (const d of shootDays) {
    dayMap.set(d.id, d.date)
  }

  // Get entries joined through call_sheets → shoot_days
  const entries = await db.all(
    `SELECT cse.*, cs.shoot_day_id, cs.general_call
     FROM call_sheet_entries cse
     JOIN call_sheets cs ON cse.call_sheet_id = cs.id
     WHERE cse.person_type = ? AND cse.person_id = ?`,
    [personType, personId]
  )

  for (const entry of entries) {
    const dayDate = dayMap.get(entry.shoot_day_id)
    if (!dayDate) continue
    if (from && dayDate < from) continue
    if (to && dayDate > to) continue

    // call_time sind Minuten ab Mitternacht, in deutscher Zeit. Vorher über
    // setHours in der Zeitzone des Servers - beim Hoster UTC, also eine bis
    // zwei Stunden zu spät im Kalender.
    const callMinutes: number = entry.call_time ?? entry.general_call ?? 480
    const start = berlinZeitpunkt(dayDate, callMinutes)
    const end = new Date(start.getTime() + 60 * 60 * 1000) // 1-hour placeholder

    cal.createEvent({
      start,
      end,
      summary: `Call Time - ${personType === 'cast' ? 'Darsteller' : 'Crew'}`,
      description: entry.notes || entry.pickup_location || '',
      allDay: false,
    })
  }
}

export default router
