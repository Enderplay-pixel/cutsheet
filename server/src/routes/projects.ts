import { Router, Request, Response } from 'express'
import { db } from '../db'
import { drehstand, istAktiv } from '../lib/drehstand'
import { effektiveUnit } from '../lib/units'
import { drehzeitraeume, drehzeitraumLaden, fertigstellungLaden } from '../lib/drehzeitraum'
import { koepfeFuerProjekte, koepfeLaden } from '../lib/koepfe'
import { ffgEinordnung, werkVorstopp } from '../lib/ffg'
import { phase } from '../lib/phase'
import { validate } from '../middleware/validate'
import { ProjectSchema } from '../schemas'
import { getUserProjectRole, requireMember, ROLE_RANK, EINSTELLUNGEN_STUFE, meldungFuerStufe } from '../middleware/projectAuth'
import { requireAuth } from '../middleware/auth'
import { heuteISO } from '../lib/datum'
import { wochentageAus } from '../lib/board'
import { BUNDESLAENDER } from '../services/holidays'
import { SATZ_ARTEN } from '../lib/arbeitszeit'
import { ueberstundenNeuRechnen } from '../lib/arbeitszeitProjekt'
import { massgeblicheKalkulation, massgeblicherFinanzierungsplan, ausKalkulation } from '../lib/kalkulation'
import { absicherungLaden } from '../lib/absicherung'
import { siehtGagen, GESPERRT } from '../lib/gagenschutz'

const router = Router()

/**
 * Den Drehzeitraum aus dem Drehplan an jedes Projekt der Liste hängen (Plan
 * Seitenaufbau Stammdaten, AP ST1). Gemessen am 05.12.2026: Die Liste zeigte
 * für SALZWIND den Drehschluss der Spalte (26.03.2027), der letzte aktive Tag
 * der Haupteinheit ist der 30.03.2027.
 */
async function mitDrehzeitraum(projekte: any[]) {
  // Dazu die Köpfe aus dem Stab (AP ST3): Die Liste nennt die Regie
  const [zeitraeume, koepfe] = await Promise.all([
    drehzeitraeume(db, projekte),
    koepfeFuerProjekte(db, projekte.map((p) => p.id)),
  ])
  return projekte.map((p) => ({ ...p, drehzeitraum: zeitraeume.get(Number(p.id)), koepfe: koepfe.get(Number(p.id)) }))
}

/**
 * Formate, die ein Creator-Projekt ergeben. Solche Projekte brauchen keinen
 * Drehplan und keine Tagesdispo, sondern Videos, Skript-Abschnitte und ein
 * Upload-Paket.
 */
export const CREATOR_FORMATS = ['YouTube-Video', 'YouTube Shorts', 'Reel / TikTok', 'Podcast', 'Stream / Live']

export function isCreatorFormat(format: string): boolean {
  return CREATOR_FORMATS.includes(String(format || '').trim())
}

/**
 * Gehört das Konto zur Firma (Inhaber oder Mitglied)? Anlegen, Firma setzen
 * und das Zurückspielen einer Sicherung (routes/backup.ts) prüfen hier.
 */
export async function gehoertZurFirma(userId: number, companyId: number): Promise<boolean> {
  const zeile = await db.get(
    `SELECT c.id FROM companies c
      LEFT JOIN company_members m ON m.company_id = c.id AND m.user_id = ?
     WHERE c.id = ? AND (c.owner_id = ? OR m.user_id IS NOT NULL)`,
    [userId, companyId, userId]
  )
  return !!zeile
}

// GET /api/projects - only show own projects + projects user is member of
router.get('/', requireAuth, async (req: Request, res: Response) => {
  const user = (req as any).user
  const showArchived = req.query.archived === '1'

  // Global admins see all projects
  if (user.role === 'admin') {
    const projects = await db.all(`
      SELECT DISTINCT p.*, 'admin' AS my_role FROM projects p WHERE p.archived = ? ORDER BY p.updated_at DESC
    `, [showArchived ? 1 : 0])
    return res.json({ data: await mitDrehzeitraum(projects), error: null })
  }

  // Die eigene Rolle je Projekt mitliefern: die Liste bietet Duplizieren,
  // Archivieren und Loeschen an, und ohne Rolle konnte sie das nicht
  // unterscheiden. Gemessen am 27.09.2026: ein Konto mit Lesezugriff bekam
  // alle drei Knoepfe fuer ein fremdes Projekt angeboten - jeder Klick waere
  // am Server gescheitert.
  const projects = await db.all(`
    SELECT DISTINCT p.*,
           CASE WHEN p.owner_id = ? THEN 'admin'
                ELSE (SELECT role FROM project_members WHERE project_id = p.id AND user_id = ?) END AS my_role
    FROM projects p
    WHERE (p.owner_id = ? OR p.id IN (SELECT project_id FROM project_members WHERE user_id = ?))
      AND p.archived = ?
    ORDER BY p.updated_at DESC
  `, [user.id, user.id, user.id, user.id, showArchived ? 1 : 0])
  res.json({ data: await mitDrehzeitraum(projects), error: null })
})

// PATCH /api/projects/:id/archive
router.patch('/:id/archive', requireAuth, async (req, res) => {
  const { archived } = req.body
  await db.run("UPDATE projects SET archived=?, updated_at=datetime('now') WHERE id=?", [archived ? 1 : 0, req.params.id])
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id])
  res.json({ data: project, error: null })
})

/**
 * Firma und Auftraggeber eines Projekts setzen nur Besitz, Projektadmin oder
 * Produktion (AP ST5, ST6). Die Meldung nennt die verlangte Stufe wie PUT /:id
 * (AP ST2).
 */
async function darfFirmaSetzen(user: any, projectId: number, ownerId: unknown): Promise<boolean> {
  if (user.role === 'admin' || ownerId === user.id) return true
  const rolle = await getUserProjectRole(user.id, projectId)
  return rolle === 'admin' || rolle === 'producer'
}

// PATCH /api/projects/:id/company - Projekt einer Firma zuordnen oder loesen.
// Eigene Route, damit niemand den ganzen Projektdatensatz mitschicken muss,
// nur um die Firma zu setzen.
router.patch('/:id/company', requireAuth, async (req, res) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)
  const projekt = await db.get('SELECT owner_id FROM projects WHERE id = ?', [projectId]) as any
  if (!projekt) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  // Die Seite Stammdaten setzt die Firma seit ST5 selbst
  if (!(await darfFirmaSetzen(user, projectId, projekt.owner_id))) {
    return res.status(403).json({ data: null, error: meldungFuerStufe(ROLE_RANK.producer) })
  }

  // Der Auftraggeber ist ein Kunde der verknüpften Firma (AP ST6): Mit der
  // Firma geht er, außer er gehört auch zur neuen
  const gewuenscht = req.body?.company_id == null ? null : Number(req.body.company_id)
  if (gewuenscht === null) {
    await db.run('UPDATE projects SET company_id = NULL, client_id = NULL, updated_at = NOW() WHERE id = ?', [projectId])
    return res.json({ data: { company_id: null }, error: null })
  }

  if (!(await gehoertZurFirma(user.id, gewuenscht)) && user.role !== 'admin') {
    return res.status(403).json({ data: null, error: 'Du gehörst nicht zu dieser Firma' })
  }
  await db.run(
    `UPDATE projects SET company_id = ?,
       client_id = CASE WHEN client_id IN (SELECT id FROM company_clients WHERE company_id = ?) THEN client_id END,
       updated_at = NOW() WHERE id = ?`,
    [gewuenscht, gewuenscht, projectId])
  return res.json({ data: { company_id: gewuenscht }, error: null })
})

// PATCH /api/projects/:id/client - Auftraggeber bei Werbe- und Imagefilm
// setzen oder lösen (Plan Seitenaufbau Stammdaten, E6, AP ST6). Eigene Route
// wie die Firma: Die Seite wählt ihn aus den Kunden der verknüpften Firma.
router.patch('/:id/client', requireAuth, async (req, res) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)
  const projekt = await db.get('SELECT owner_id, company_id FROM projects WHERE id = ?', [projectId]) as any
  if (!projekt) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })
  if (!(await darfFirmaSetzen(user, projectId, projekt.owner_id))) {
    return res.status(403).json({ data: null, error: meldungFuerStufe(ROLE_RANK.producer) })
  }

  const gewuenscht = req.body?.client_id == null ? null : Number(req.body.client_id)
  if (gewuenscht !== null) {
    // Nur ein Kunde der verknüpften Firma: Die Rechnung zum Projekt schlägt
    // ihn vor, ein fremder stünde dort mit Anschrift
    const kunde = Number.isInteger(gewuenscht) && gewuenscht > 0 && projekt.company_id
      ? await db.get('SELECT id FROM company_clients WHERE id = ? AND company_id = ?', [gewuenscht, projekt.company_id])
      : null
    if (!kunde) return res.status(400).json({ data: null, error: 'Der Auftraggeber gehört nicht zur Firma des Projekts' })
  }
  await db.run('UPDATE projects SET client_id = ?, updated_at = NOW() WHERE id = ?', [gewuenscht, projectId])
  return res.json({ data: { client_id: gewuenscht }, error: null })
})

// POST /api/projects - set owner, add creator as admin member
router.post('/', validate(ProjectSchema), async (req, res) => {
  const userId = (req as any).user?.id
  const { title = 'Neues Projekt', genre = '', format = 'Kurzfilm', length_minutes = 0, status = 'Vorproduktion',
    synopsis = '', director = '', producer = '', dop = '', production_company = '', shoot_start = null, shoot_end = null } = req.body

  // Projektart bestimmt Navigation und Feature-Set. Wird sie nicht mitgeschickt,
  // leitet der Server sie aus dem Format ab - damit ist sie unabhaengig davon
  // gesetzt, welcher Client das Projekt anlegt.
  const project_kind = req.body.project_kind ?? (isCreatorFormat(format) ? 'creator' : 'film')

  // Firma: nur zulaessig, wenn die anlegende Person wirklich dazugehoert.
  let companyId: number | null = null
  if (req.body.company_id && userId) {
    const gewuenscht = Number(req.body.company_id)
    if (!(await gehoertZurFirma(userId, gewuenscht))) {
      return res.status(403).json({ data: null, error: 'Du gehörst nicht zu dieser Firma' })
    }
    companyId = gewuenscht
  }

  const result = await db.run(`
    INSERT INTO projects (title, genre, format, length_minutes, status, synopsis, director, producer, dop, production_company, shoot_start, shoot_end, owner_id, project_kind, company_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [title, genre, format, length_minutes, status, synopsis, director, producer, dop, production_company, shoot_start, shoot_end, userId || null, project_kind, companyId])

  const id = result.id
  await db.run('INSERT INTO project_settings (project_id) VALUES (?)', [id])

  // Add creator as project admin
  if (userId) {
    await db.run('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role', [id, userId, 'admin'])
  }

  // Firmenleitung sichtbar eintragen, damit die Produktion Zugriff hat, ohne
  // dass die Firmenzugehoerigkeit still an der Projektpruefung vorbeigeht.
  if (companyId) {
    const leitung = await db.all(
      `SELECT user_id FROM company_members WHERE company_id = ? AND role IN ('inhaber', 'produktion')
       UNION SELECT owner_id AS user_id FROM companies WHERE id = ? AND owner_id IS NOT NULL`,
      [companyId, companyId]
    ) as any[]
    for (const person of leitung) {
      if (!person.user_id || person.user_id === userId) continue
      await db.run(
        `INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'producer')
         ON CONFLICT (project_id, user_id) DO NOTHING`,
        [id, person.user_id]
      )
    }
  }

  const project = await db.get('SELECT * FROM projects WHERE id = ?', [id])
  res.status(201).json({ data: project, error: null })
})

// GET /api/projects/:id
router.get('/:id', requireAuth, async (req: Request, res: Response) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)

  const project = await db.get('SELECT * FROM projects WHERE id = ?', [projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  if (user.role !== 'admin') {
    const role = await getUserProjectRole(user.id, projectId)
    if (role === null) return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
    ;(req as any).projectRole = role
  }

  const settings = await db.get('SELECT * FROM project_settings WHERE project_id = ?', [projectId])
  const my_role = (req as any).projectRole ?? 'admin'
  // Drehtage je Unit aus dem Drehplan, sonst der geplante Zeitraum der
  // Spalten; Fertigstellung aus dem Postplan (AP ST1, R-1 bis R-4)
  // Regie, Drehbuch, Produktion und Bildgestaltung aus dem Stab (AP ST3, R-8, R-9)
  // Vorstopp des Werks aus den Szenen, ohne entfallene (AP ST4, R-7)
  // Die verknüpfte Produktionsfirma (AP ST5) und der Auftraggeber (AP ST6)
  // Die Drehtage für die Phase wie das Dashboard (AP ST8, R-5)
  const [drehzeitraum, fertigstellung, koepfe, szenen, firma, auftraggeber, tage] = await Promise.all([
    drehzeitraumLaden(db, project),
    fertigstellungLaden(db, projectId),
    koepfeLaden(db, projectId),
    db.all('SELECT pretimed_seconds, eighths FROM scenes WHERE project_id = ? AND omitted = false', [projectId]) as Promise<any[]>,
    firmaLaden(project.company_id),
    auftraggeberLaden(project.client_id),
    db.all('SELECT id, date, status FROM shoot_days WHERE project_id = ?', [projectId]) as Promise<any[]>,
  ])
  // Einordnung nach FFG § 40 aus Laufzeit, Format und Herkunftsland (AP ST4, R-6)
  const ffg_einordnung = ffgEinordnung(project, (settings as any)?.country)
  const vorstopp = werkVorstopp(szenen ?? [])
  // Phase aus den Drehtagen und der Hinweis status_veraltet, dieselbe Rechnung
  // wie das Dashboard (lib/phase.ts, unverändert). Gemessen am 05.12.2026:
  // 173 von 179 Filmprojekten standen auf "Vorproduktion" (S8).
  const projektPhase = phase(project, tage ?? [], heuteISO())

  res.json({ data: { ...project as object, settings, my_role, drehzeitraum, fertigstellung, koepfe, ffg_einordnung, vorstopp, firma, auftraggeber, phase: projektPhase, schreibbare_felder: schreibbareFelder(my_role) }, error: null })
})

/**
 * Der Auftraggeber mit Namen - oder null (AP ST6). Mit Namen, weil nur die
 * Firma ihre Kundenliste lesen darf; die Regie sieht ihn trotzdem. Auch ein
 * archivierter Kunde bleibt stehen, wie auf seinen Rechnungen.
 */
async function auftraggeberLaden(clientId: unknown) {
  if (!clientId) return null
  const zeile = await db.get('SELECT id, name FROM company_clients WHERE id = ?', [clientId]) as any
  return zeile ? { id: Number(zeile.id), name: zeile.name ?? '' } : null
}

/**
 * Die verknüpfte Produktionsfirma mit Firmierung und Sitz - oder null (Plan
 * Seitenaufbau Stammdaten, E9, AP ST5). Gemessen am 05.12.2026: SALZWIND war
 * mit "Nordlicht Film" verknüpft, die Stammdaten zeigten nur das leere
 * Freitextfeld. Der Sitz ist der Ort der Anschrift (`companies.city`).
 */
async function firmaLaden(companyId: unknown) {
  if (!companyId) return null
  const zeile = await db.get('SELECT id, name, legal_name, city FROM companies WHERE id = ?', [companyId]) as any
  if (!zeile) return null
  return { id: Number(zeile.id), name: zeile.name ?? '', firmierung: zeile.legal_name ?? '', ort: zeile.city ?? '' }
}

/**
 * Wer welches Feld der Stammdaten ändern darf (Plan Seitenaufbau Stammdaten,
 * E3, AP ST2): Werk, Köpfe, Firma und geplanter Zeitraum ab Produktion, der
 * Kurzinhalt ab Regie, die Technik ab Abteilungsleitung (Spalten seit ST4).
 * PUT /:id prüft danach,
 * GET /:id schickt daraus `schreibbare_felder`.
 *
 * Gemessen am 05.12.2026 auf 767: Regie und Abteilungsleitung änderten Titel,
 * Status und Drehzeitraum, weil PUT /:id ab Abteilungsleitung alles annahm.
 */
export const FELD_STUFE: Record<string, number> = {
  title: ROLE_RANK.producer,
  genre: ROLE_RANK.producer,
  format: ROLE_RANK.producer,
  length_minutes: ROLE_RANK.producer,
  languages: ROLE_RANK.producer,
  status: ROLE_RANK.producer,
  director: ROLE_RANK.producer,
  producer: ROLE_RANK.producer,
  dop: ROLE_RANK.producer,
  production_company: ROLE_RANK.producer,
  shoot_start: ROLE_RANK.producer,
  shoot_end: ROLE_RANK.producer,
  synopsis: ROLE_RANK.director,
  shooting_format: ROLE_RANK.dept_head,
  aspect_ratio: ROLE_RANK.dept_head,
}

/**
 * Felder, die diese Rolle ändern darf. `settings` steht für den ganzen Block
 * PUT /:id/settings, dessen Stufe der Wächter prüft (`EINSTELLUNGEN_STUFE`).
 */
export function schreibbareFelder(rolle: string): string[] {
  const rang = ROLE_RANK[rolle] ?? 0
  const felder = Object.keys(FELD_STUFE).filter((feld) => rang >= FELD_STUFE[feld])
  return rang >= EINSTELLUNGEN_STUFE ? [...felder, 'settings'] : felder
}

/** Gleich im Sinne der Rechteprüfung: leer ist leer, 118 ist "118". */
function gleicherWert(alt: unknown, neu: unknown): boolean {
  const norm = (w: unknown) => (w === null || w === undefined ? '' : String(w))
  return norm(alt) === norm(neu)
}

/**
 * Die Mindeststufe für eine Änderung an PUT /:id - oder 0, wenn die Rolle
 * alles darf, was sich ändert. Geprüft wird nur, was sich gegenüber dem
 * gespeicherten Stand ändert: Ältere Oberflächen schicken den ganzen
 * Datensatz zurück, und der unveränderte Titel darf die Regie nicht daran
 * hindern, den Kurzinhalt zu speichern.
 */
export function fehlendeStufe(rolle: string, bisher: Record<string, unknown>, body: Record<string, unknown>): number {
  const rang = ROLE_RANK[rolle] ?? 0
  let noetig = 0
  for (const [feld, wert] of Object.entries(body)) {
    const stufe = FELD_STUFE[feld]
    if (stufe === undefined || wert === undefined || rang >= stufe) continue
    if (!gleicherWert(bisher[feld], wert)) noetig = Math.max(noetig, stufe)
  }
  return noetig
}

/** Ein Datum im Format JJJJ-MM-TT zwischen 1900 und 2200, sonst false. */
function gueltigesDatum(wert: unknown): boolean {
  const text = String(wert)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const d = new Date(`${text}T12:00:00Z`)
  const jahr = Number(text.slice(0, 4))
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text && jahr >= 1900 && jahr <= 2200
}

/** Was an Laufzeit und Drehzeitraum nicht stimmt - oder null. */
export function stammdatenFehler(laufzeit: unknown, beginn: unknown, ende: unknown): string | null {
  if (laufzeit !== null && laufzeit !== undefined && laufzeit !== '') {
    const minuten = Number(laufzeit)
    if (!Number.isFinite(minuten) || minuten < 0 || minuten > 10000) return 'Die Laufzeit muss zwischen 0 und 10.000 Minuten liegen'
  }
  const von = beginn ? String(beginn).slice(0, 10) : ''
  const bis = ende ? String(ende).slice(0, 10) : ''
  if (von && !gueltigesDatum(von)) return 'Der Drehbeginn ist kein gültiges Datum'
  if (bis && !gueltigesDatum(bis)) return 'Der Drehschluss ist kein gültiges Datum'
  if (von && bis && bis < von) return 'Der Drehschluss liegt vor dem Drehbeginn'
  return null
}

/** Freitexte des Werks und ihre Meldung, wenn einer länger als 200 Zeichen ist (AP ST4) */
const WERK_TEXTE: Array<[string, string]> = [
  ['languages', 'Die Sprachen haben höchstens 200 Zeichen'],
  ['shooting_format', 'Das Aufnahmeformat hat höchstens 200 Zeichen'],
  ['aspect_ratio', 'Das Bildformat hat höchstens 200 Zeichen'],
]

/** Was an Sprachen, Aufnahme- und Bildformat nicht stimmt - oder null. */
export function werkFehler(body: Record<string, unknown>): string | null {
  for (const [feld, meldung] of WERK_TEXTE) {
    const wert = body[feld]
    if (wert !== undefined && wert !== null && String(wert).length > 200) return meldung
  }
  return null
}

// PUT /api/projects/:id
router.put('/:id', requireAuth, async (req, res) => {
  const bisher = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]) as any
  if (!bisher) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  // Rechte je Feld (AP ST2, Tabelle FELD_STUFE)
  const user = (req as any).user
  const rolle = user.role === 'admin' ? 'admin' : await getUserProjectRole(user.id, Number(req.params.id))
  if (rolle === null) return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
  const stufe = fehlendeStufe(rolle, bisher, req.body ?? {})
  if (stufe > 0) return res.status(403).json({ data: null, error: meldungFuerStufe(stufe) })

  // Was nicht mitkommt, bleibt (vorher: NULL bzw. leere Synopsis)
  const b = { ...bisher, ...Object.fromEntries(Object.entries(req.body ?? {}).filter(([, w]) => w !== undefined)) }
  const { title, genre, format, length_minutes, status, synopsis, director, producer, dop, production_company, shoot_start, shoot_end } = b
  const text = (wert: unknown) => (wert === null || wert === undefined ? '' : String(wert))
  const languages = text(b.languages)
  const shooting_format = text(b.shooting_format)
  const aspect_ratio = text(b.aspect_ratio)

  // Plausibel oder gar nicht: Gemessen im Testbericht SALZWIND (09.11.2026)
  // speicherten die Stammdaten eine Laufzeit von -5 Minuten, einen Drehschluss
  // vor dem Drehbeginn und das Jahr 42027 - ohne jede Warnung.
  // Geprüft wird nur, was diese Anfrage ändert: Ein alter, schiefer Wert soll
  // nicht jede andere Änderung (etwa den Status) blockieren.
  const mit = (feld: string) => Object.prototype.hasOwnProperty.call(req.body ?? {}, feld)
  const fehler = stammdatenFehler(
    mit('length_minutes') ? length_minutes : null,
    mit('shoot_start') || mit('shoot_end') ? shoot_start : null,
    mit('shoot_start') || mit('shoot_end') ? shoot_end : null,
  )
  if (fehler) return res.status(400).json({ data: null, error: fehler })
  const zuLang = werkFehler(req.body ?? {})
  if (zuLang) return res.status(400).json({ data: null, error: zuLang })

  // Die Projektart wird beim Speichern immer aus dem Format abgeleitet - sie ist
  // abgeleiteter Zustand, nicht eigene Eingabe. Ein mitgeschicktes project_kind
  // wird bewusst ignoriert: Oberflaechen schicken den geladenen Datensatz
  // unveraendert zurueck, und der alte Wert wuerde den Formatwechsel aushebeln.
  const project_kind = isCreatorFormat(format) ? 'creator' : 'film'

  await db.run(`
    UPDATE projects SET title=?, genre=?, format=?, length_minutes=?, status=?, synopsis=?, director=?, producer=?, dop=?, production_company=?, shoot_start=?, shoot_end=?, project_kind=?,
      languages=?, shooting_format=?, aspect_ratio=?, updated_at=NOW()
    WHERE id=?
  `, [title, genre, format, length_minutes, status, synopsis, director, producer, dop, production_company, shoot_start, shoot_end, project_kind,
      languages, shooting_format, aspect_ratio, req.params.id])


  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id])
  res.json({ data: project, error: null })
})

// PUT /api/projects/:id/settings
router.put('/:id/settings', requireAuth, async (req, res) => {
  const existing = await db.get('SELECT * FROM project_settings WHERE project_id = ?', [req.params.id]) as any
  // Was nicht mitkommt, bleibt. Gemessen am 25.10.2026: Nur die Farbe zu
  // speichern setzte die Währung auf EUR zurück.
  const b = req.body ?? {}
  const {
    default_call_time = existing?.default_call_time ?? 480,
    default_wrap_time = existing?.default_wrap_time ?? 1200,
    turnaround_hours = existing?.turnaround_hours ?? 11,
    currency = existing?.currency ?? 'EUR',
    country = existing?.country ?? 'Deutschland',
    logo_url = existing?.logo_url ?? null,
    header_color = existing?.header_color ?? '#0071E3',
    work_weekdays = existing?.work_weekdays ?? '1,2,3,4,5',
    state = existing?.state ?? '',
    worktime_rule = existing?.worktime_rule ?? 'gesetz',
    hours_per_day_rate = existing?.hours_per_day_rate ?? 10,
    night_from = existing?.night_from ?? 1380,
    night_to = existing?.night_to ?? 360,
    travel_counts = existing?.travel_counts ?? false,
  } = b
  // Arbeitszeit-Prüfung (AP B3): Regel, Stunden je Tagesgage, Sätze, Nachtzeit
  if (worktime_rule !== 'gesetz' && worktime_rule !== 'tarif') return res.status(400).json({ data: null, error: 'Die Regel der Arbeitszeit ist "gesetz" oder "tarif"' })
  if (!Number.isInteger(Number(hours_per_day_rate)) || Number(hours_per_day_rate) < 1 || Number(hours_per_day_rate) > 24) {
    return res.status(400).json({ data: null, error: 'Stunden je Tagesgage liegen zwischen 1 und 24' })
  }
  if (typeof travel_counts !== 'boolean') return res.status(400).json({ data: null, error: 'Fahrzeit zählt oder zählt nicht - ja oder nein' })
  for (const n of [night_from, night_to]) {
    if (!Number.isInteger(Number(n)) || Number(n) < 0 || Number(n) > 1439) return res.status(400).json({ data: null, error: 'Die Nachtzeit ist eine Uhrzeit' })
  }
  let surcharges = existing?.surcharges ?? '{}'
  if (b.surcharges !== undefined) {
    const roh = typeof b.surcharges === 'string' ? (() => { try { return JSON.parse(b.surcharges) } catch { return null } })() : b.surcharges
    if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return res.status(400).json({ data: null, error: 'Zuschlagssätze sind Prozentwerte von 0 bis 500' })
    const sauber: Record<string, number> = {}
    for (const art of SATZ_ARTEN) {
      if (roh[art] === undefined || roh[art] === '' || roh[art] === null) continue
      const n = Number(roh[art])
      if (!Number.isFinite(n) || n < 0 || n > 500) return res.status(400).json({ data: null, error: 'Zuschlagssätze sind Prozentwerte von 0 bis 500' })
      sauber[art] = n
    }
    surcharges = JSON.stringify(sauber)
  }
  // Arbeitstage und Bundesland bestimmen, an welchen Tagen das Board des
  // Stäbchenplans Drehtage anlegt (Plan Kino-Ausbau, AP A2).
  const wochentage = wochentageAus(String(work_weekdays))
  if (wochentage.length === 0) return res.status(400).json({ data: null, error: 'Mindestens ein Wochentag muss ein Arbeitstag sein' })
  if (state !== '' && !BUNDESLAENDER.includes(String(state))) return res.status(400).json({ data: null, error: 'Unbekanntes Bundesland' })
  const arbeitstage = wochentage.join(',')
  if (existing) {
    await db.run(`
      UPDATE project_settings
      SET default_call_time=?, default_wrap_time=?, turnaround_hours=?, currency=?, country=?, logo_url=?, header_color=?, work_weekdays=?, state=?,
          worktime_rule=?, hours_per_day_rate=?, surcharges=?, night_from=?, night_to=?, travel_counts=?
      WHERE project_id=?
    `, [default_call_time, default_wrap_time, turnaround_hours, currency, country, logo_url, header_color, arbeitstage, state,
        worktime_rule, Number(hours_per_day_rate), surcharges, Number(night_from), Number(night_to), travel_counts, req.params.id])
  } else {
    await db.run(`
      INSERT INTO project_settings (project_id, default_call_time, default_wrap_time, turnaround_hours, currency, country, logo_url, header_color, work_weekdays, state,
        worktime_rule, hours_per_day_rate, surcharges, night_from, night_to, travel_counts)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [req.params.id, default_call_time, default_wrap_time, turnaround_hours, currency, country, logo_url, header_color, arbeitstage, state,
        worktime_rule, Number(hours_per_day_rate), surcharges, Number(night_from), Number(night_to), travel_counts])
  }

  // Zählt die Fahrzeit jetzt anders, stimmen die gespeicherten Überstunden nicht mehr (AP E8)
  if ((existing?.travel_counts === true) !== travel_counts) await ueberstundenNeuRechnen(db, req.params.id, travel_counts)

  const settings = await db.get('SELECT * FROM project_settings WHERE project_id = ?', [req.params.id])
  res.json({ data: settings, error: null })
})

// DELETE /api/projects/:id - owner or global admin only
router.delete('/:id', requireAuth, async (req: Request, res: Response) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)

  const project = await db.get('SELECT owner_id, title FROM projects WHERE id = ?', [projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })
  if (user.role !== 'admin' && project.owner_id !== user.id) {
    return res.status(403).json({ data: null, error: 'Nur der Projektinhaber kann das Projekt löschen' })
  }
  // Nur mit getipptem Titel (AP D2): Ein Projekt löschen nimmt alles mit, und
  // es gibt keinen Papierkorb dafür. Ohne Groß- und Kleinschreibung, ohne
  // Leerraum am Rand.
  const gleich = (t: unknown) => String(t ?? '').trim().toLocaleLowerCase('de')
  if (!req.body?.titel || gleich(req.body.titel) !== gleich(project.title)) {
    return res.status(400).json({ data: null, error: 'Zum Löschen den Titel des Projekts eintippen' })
  }

  await db.run('DELETE FROM projects WHERE id = ?', [projectId])
  res.json({ data: { ok: true }, error: null })
})

// ─── Member management ────────────────────────────────────────────────────────

// GET /api/projects/:id/members - list members with user info (owner always included)
/**
 * GET /api/projects/:id/absicherung - Geld und Absicherung auf den Stammdaten,
 * nur lesend (Plan Seitenaufbau Stammdaten, E7, AP ST7): Herstellungskosten,
 * Finanzierungsstand, Förderer, Versicherungen, Hinweise nach R-10 und R-11.
 * Nur ab Produktion: lib/gagenschutz.ts sperrt den Pfad (`NUR_PRODUKTION`);
 * hier noch einmal, wie bei `dashboard/geld`.
 */
router.get('/:id/absicherung', requireAuth, async (req: Request, res: Response) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)
  if (user.role !== 'admin') {
    const role = await getUserProjectRole(user.id, projectId)
    if (role === null) return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
    if (!siehtGagen(role)) return res.status(403).json({ data: null, error: GESPERRT })
  }
  const project = await db.get('SELECT id FROM projects WHERE id = ?', [projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })
  res.json({ data: await absicherungLaden(projectId), error: null })
})

router.get('/:id/members', requireAuth, async (req: Request, res: Response) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)

  if (user.role !== 'admin') {
    const role = await getUserProjectRole(user.id, projectId)
    if (role === null) return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
  }

  const project = await db.get('SELECT owner_id FROM projects WHERE id = ?', [projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const members = await db.all(`
    SELECT pm.user_id, pm.role, u.name, u.email
    FROM project_members pm
    JOIN users u ON pm.user_id = u.id
    WHERE pm.project_id = ?
  `, [projectId]) as any[]

  // Mark owner
  const result = members.map((m: any) => ({
    ...m,
    is_owner: m.user_id === project.owner_id,
  }))

  // If owner is not already in members list, add them
  if (project.owner_id && !members.find((m: any) => m.user_id === project.owner_id)) {
    const ownerUser = await db.get('SELECT id, name, email FROM users WHERE id = ?', [project.owner_id]) as any
    if (ownerUser) {
      result.unshift({ user_id: ownerUser.id, role: 'admin', name: ownerUser.name, email: ownerUser.email, is_owner: true })
    }
  }

  res.json({ data: result, error: null })
})

// Kein POST /api/projects/:id/members mehr. Der Weg in ein Projekt ist die
// Einladung (routes/invites.ts) - die Oberfläche hat die Route nie benutzt.
// Gemessen am 25.10.2026: Ein frisches Konto mit eigenem Projekt trug per
// Kontokennung beliebige Konten ungefragt ein und bekam deren Namen und
// Mailadresse zurück.

// PUT /api/projects/:id/members/:userId/role - change role
router.put('/:id/members/:userId/role', requireAuth, async (req: Request, res: Response) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)

  if (user.role !== 'admin') {
    const role = await getUserProjectRole(user.id, projectId)
    if (role === null) return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
    if ((ROLE_RANK[role] ?? 0) < ROLE_RANK.producer) {
      return res.status(403).json({ data: null, error: 'Nur Admins/Produzenten können Rollen ändern' })
    }
  }

  const targetUserId = Number(req.params.userId)
  const { role: newRole } = req.body
  if (!newRole) return res.status(400).json({ data: null, error: 'role fehlt' })
  // Nur bekannte Rollen. Gemessen am 25.10.2026: "Produzent" wurde gespeichert;
  // ohne bekannten Rang verlor das Mitglied still jedes Schreibrecht.
  if (!Object.prototype.hasOwnProperty.call(ROLE_RANK, String(newRole))) {
    return res.status(400).json({ data: null, error: 'Unbekannte Rolle' })
  }

  const member = await db.get('SELECT * FROM project_members WHERE project_id = ? AND user_id = ?', [projectId, targetUserId])
  if (!member) return res.status(404).json({ data: null, error: 'Mitglied nicht gefunden' })

  await db.run('UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?', [newRole, projectId, targetUserId])

  const updated = await db.get(`
    SELECT pm.user_id, pm.role, u.name, u.email
    FROM project_members pm JOIN users u ON pm.user_id = u.id
    WHERE pm.project_id = ? AND pm.user_id = ?
  `, [projectId, targetUserId])
  res.json({ data: updated, error: null })
})

// DELETE /api/projects/:id/members/:userId - remove member (can't remove owner)
router.delete('/:id/members/:userId', requireAuth, async (req: Request, res: Response) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)

  if (user.role !== 'admin') {
    const role = await getUserProjectRole(user.id, projectId)
    if (role === null) return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
    if ((ROLE_RANK[role] ?? 0) < ROLE_RANK.producer) {
      return res.status(403).json({ data: null, error: 'Nur Admins/Produzenten können Mitglieder entfernen' })
    }
  }

  const targetUserId = Number(req.params.userId)

  const project = await db.get('SELECT owner_id FROM projects WHERE id = ?', [projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  if (project.owner_id === targetUserId) {
    return res.status(400).json({ data: null, error: 'Der Projektinhaber kann nicht entfernt werden' })
  }

  await db.run('DELETE FROM project_members WHERE project_id = ? AND user_id = ?', [projectId, targetUserId])
  res.json({ data: { ok: true }, error: null })
})

// POST /api/projects/:id/duplicate
router.post('/:id/duplicate', requireAuth, async (req: Request, res: Response) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)

  if (user.role !== 'admin') {
    const role = await getUserProjectRole(user.id, projectId)
    if (role === null) return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
  }

  const original = await db.get('SELECT * FROM projects WHERE id = ?', [projectId]) as any
  if (!original) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const result = await db.run(`
    INSERT INTO projects (title, genre, format, length_minutes, status, director, producer, dop, production_company, owner_id, project_kind,
      languages, shooting_format, aspect_ratio)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    `${original.title} (Kopie)`, original.genre, original.format, original.length_minutes,
    'Entwicklung', original.director, original.producer, original.dop, original.production_company,
    user.id,
    // Gemessen am 25.10.2026: Die Kopie eines Creator-Projekts wurde ein Filmprojekt
    original.project_kind || (isCreatorFormat(original.format) ? 'creator' : 'film'),
    // Das Werk (AP ST4)
    original.languages ?? '', original.shooting_format ?? '', original.aspect_ratio ?? '',
  ])

  const newId = result.id
  await db.run('INSERT INTO project_settings (project_id) VALUES (?)', [newId])
  await db.run('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [newId, user.id, 'admin'])

  const project = await db.get('SELECT * FROM projects WHERE id = ?', [newId])
  res.status(201).json({ data: project, error: null })
})

// GET /api/projects/:id/stats
router.get('/:id/stats', requireAuth, async (req: Request, res: Response) => {
  const user = (req as any).user
  const projectId = Number(req.params.id)
  if (user.role !== 'admin') {
    const role = await getUserProjectRole(user.id, projectId)
    if (role === null) return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
  }

  const pid = req.params.id

  // Drehtage, Szenen und Seiten rechnet lib/drehstand.ts (Plan Seitenaufbau
  // Dashboard, AP DA1). Gemessen am 30.11.2026: Hier zählten Reserve- und
  // ausgefallene Tage und beide Units als Drehtage (SALZWIND 22 statt 20 und
  // 1 der 2. Unit) und Szenen auf ausgefallenen Tagen als eingeplant.
  const heute = heuteISO()
  const [tage, szenen, zuordnungen, berichte] = await Promise.all([
    db.all(`SELECT d.*, u.name AS unit_name, u.short AS unit_short, COALESCE(u.is_main, true) AS unit_is_main, u.sort_order AS unit_sort
              FROM shoot_days d LEFT JOIN units u ON u.id = ${effektiveUnit('d')}
             WHERE d.project_id = ? ORDER BY COALESCE(u.sort_order, 0), d.date, d.day_number, d.id`, [pid]),
    db.all('SELECT id, eighths, omitted, shot_status FROM scenes WHERE project_id = ?', [pid]),
    db.all(`SELECT sds.shoot_day_id, sds.scene_id FROM shoot_day_scenes sds
              JOIN shoot_days sd ON sd.id = sds.shoot_day_id WHERE sd.project_id = ?`, [pid]),
    db.all(`SELECT dr.shoot_day_id, dr.pages_shot, dr.total_setups FROM daily_reports dr
              JOIN shoot_days sd ON sd.id = dr.shoot_day_id WHERE sd.project_id = ?`, [pid]),
  ]) as any[][]
  const stand = drehstand({ tage, szenen, zuordnungen, berichte, heute })
  // Entfallene Szenen (AP A3) zählen nicht mit
  const total_scenes = szenen.filter((s) => !s.omitted).length
  const total_cast = ((await db.get('SELECT COUNT(*) as c FROM cast WHERE project_id = ?', [pid])) as any).c
  const total_crew = ((await db.get('SELECT COUNT(*) as c FROM crew WHERE project_id = ?', [pid])) as any).c
  // Die aktive Fassung, sonst die neueste (lib/kalkulation.ts)
  const budgetRow = { s: (await massgeblicheKalkulation(pid))?.total_cents ?? 0 }
  // Der Finanzierungsplan, der gilt - wie Konfliktradar und Kopf des Plans
  // (AP B2). Vorher die höchste Summe aller Fassungen.
  // Mit Rückstellungen und Beistellungen der Kalkulation (AP E4) - wie im Finanzierungsplan
  const aus = await ausKalkulation(pid)
  const finRow = { s: ((await massgeblicherFinanzierungsplan(pid))?.total_cents ?? 0) + aus.rueckstellungen_cents + aus.beistellungen_cents }

  // date ist Text: '' bei undatierten Tagen. Vorher date::date - ein einziger
  // undatierter Drehtag ließ die ganze Übersicht scheitern (gemessen am
  // 25.10.2026). "Heute" in deutscher Zeit, nicht in der der Datenbank.
  // Drehen zwei Units am selben Datum, kommt die Haupteinheit zuerst; vorher
  // war es irgendeiner der Tage (ORDER BY date LIMIT 1).
  const next_shoot_day = tage
    .filter((t) => istAktiv(t) && String(t.date).slice(0, 10) >= heute)
    .sort((a, b) => String(a.date).localeCompare(String(b.date))
      || Number(b.unit_is_main) - Number(a.unit_is_main)
      || (Number(a.unit_sort) || 0) - (Number(b.unit_sort) || 0)
      || a.day_number - b.day_number)[0]

  res.json({
    data: {
      total_scenes,
      shot_scenes: stand.gedrehteSzenen,
      scheduled_scenes: stand.eingeplant,
      unscheduled_scenes: total_scenes - stand.eingeplant,
      // Haupteinheit; die anderen Units getrennt mit Kürzel (Z1)
      total_shoot_days: stand.drehtage.haupt,
      weitere_drehtage: stand.drehtage.weitere,
      completed_shoot_days: stand.gedrehteTage.haupt,
      total_pages: stand.seiten.gesamt / 8,
      total_cast,
      total_crew,
      budget_total_cents: budgetRow.s,
      financing_total_cents: finRow.s,
      next_shoot_day: next_shoot_day || null,
    },
    error: null,
  })
})

export default router
