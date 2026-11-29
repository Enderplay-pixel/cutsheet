import { Router, Request, Response } from 'express'
import { arbeitszeitEinstellung, feiertageFuer } from '../lib/arbeitszeitProjekt'
import { fahrtenDerDispo, zeitplanDesTages } from './fahrdispo'
import { verschiebeZeiten } from '../lib/fahrdispo'
import { pruefeTag, sonnFeiertag } from '../lib/arbeitszeit'
import crypto from 'crypto'
import { istStromquelle, STROMEINHEITEN } from '../lib/umweltdaten'
import { db } from '../db'
import { requireMember, getUserProjectRole, requireMemberVia, projectIdFromTable, ROLE_RANK } from '../middleware/projectAuth'
import { sendEmail, isSmtpConfigured, appBaseUrl } from './emailService'
import { reiheEin, sendeFaellige, versandMoeglich } from '../lib/mailversand'
import { maskiere } from '../lib/mailvorlagen'
import { sendPushToUser } from './push'
import { personAngaben, istPersonenart, PERSONEN_TABELLE } from '../lib/person'
import { dispoFuellen, drehortDesTages, vomMotiv } from '../lib/dispo'
import { abteilungszeilen } from '../lib/callSheetLayout'

const router = Router()

/** Push an alle Projektmitglieder außer dem Auslöser. Fehler werden geschluckt. */
export async function notifyProjectMembers(projectId: number, actorUserId: number | null, payload: { title: string; body: string; url: string }) {
  try {
    const rows = await db.all(
      `SELECT user_id FROM project_members WHERE project_id = ?
       UNION SELECT owner_id as user_id FROM projects WHERE id = ? AND owner_id IS NOT NULL`,
      [projectId, projectId]
    ) as Array<{ user_id: number }>
    for (const r of rows) {
      if (r.user_id && r.user_id !== actorUserId) {
        sendPushToUser(r.user_id, payload).catch(() => null)
      }
    }
  } catch (err) {
    console.error('[notifyProjectMembers]', err)
  }
}

const fmtCallTime = (mins: number | null) =>
  mins == null ? '-' : `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')} Uhr`

async function getCallSheet(id: number, mitLinks = true) {
  const sheet = await db.get('SELECT cs.*, l.name as location_name FROM call_sheets cs LEFT JOIN locations l ON cs.location_id = l.id WHERE cs.id = ?', [id]) as any
  if (!sheet) return null
  const entries = await db.all('SELECT * FROM call_sheet_entries WHERE call_sheet_id = ? ORDER BY sort_order ASC', [id]) as any[]

  // Name und Funktion dazu - für Stab, Besetzung und Komparserie
  const enriched = await Promise.all(entries.map(async (e: any) => {
    const person = await personAngaben(e.person_type, e.person_id)
    return { ...e, person_name: person?.name || '', role: person?.rolle || '', gruppe: person?.gruppe === true }
  }))

  // Arbeitszeit nach eingestellter Regel im Kopf der Dispo (AP B3): Call der
  // Person bis geplanter Drehschluss, sonst der aus den Stammdaten
  const tag = await db.get('SELECT project_id, date FROM shoot_days WHERE id = ?', [sheet.shoot_day_id]) as any
  const einstellung = tag ? await arbeitszeitEinstellung(db, tag.project_id) : null
  const wrap = sheet.planned_wrap ?? einstellung?.defaultWrap ?? null
  const befunde: any[] = []
  if (einstellung && wrap !== null) {
    const gesehen = new Set<string>()
    for (const e of enriched) {
      if (e.person_type === 'extra') continue
      for (const b of pruefeTag({ call: e.call_time ?? sheet.general_call, wrap }, einstellung.regel)) {
        const key = `${b.quelle}|${b.art}`
        if (gesehen.has(key)) { befunde.find((x) => `${x.quelle}|${x.art}` === key)?.personen.push(e.person_name); continue }
        gesehen.add(key)
        befunde.push({ ...b, personen: [e.person_name] })
      }
    }
    for (const b of sonnFeiertag(String(tag.date ?? ''), feiertageFuer(einstellung.land, [String(tag.date ?? '')]), einstellung.regel)) befunde.push({ ...b, personen: [] })
  }

  // Was die Dispo vom Motiv übernehmen kann, und die Abteilungszeilen aus dem
  // Breakdown der Szenen des Tages - als Vorschlag (AP C4)
  const ort = await drehortDesTages(sheet.shoot_day_id, sheet.location_id)
  const szenen = await db.all(
    `SELECT s.id, s.scene_number FROM shoot_day_scenes sds JOIN scenes s ON s.id = sds.scene_id
      WHERE sds.shoot_day_id = ? AND NOT s.omitted ORDER BY sds.sort_order, sds.id`, [sheet.shoot_day_id]) as any[]
  const inventar = szenen.length
    ? await db.all('SELECT scene_id, item, category, quantity FROM scene_inventory WHERE scene_id = ANY(?::int[]) ORDER BY id', [szenen.map((s) => s.id)]) as any[]
    : []

  // Den Bestätigungslink einer Person sieht nur, wer schreiben darf - ein
  // Nur-lesen-Mitglied bekam ihn vorher mit jeder Zeile (AP C4)
  const eintraege = mitLinks ? enriched : enriched.map(({ public_token: _t, ...rest }: any) => rest)
  return {
    ...sheet, entries: eintraege, arbeitszeit: { wrap, regel: einstellung?.regel ?? 'gesetz', befunde },
    vom_motiv: ort ? { motiv: ort.name, ...vomMotiv(ort) } : null,
    dept_vorschlag: abteilungszeilen(szenen, inventar),
    // Fahrdispo und Zeitplan der Szenen (AP E7)
    fahrten: await fahrtenDerDispo(db, id),
    zeitplan: await zeitplanDesTages(db, Number(sheet.shoot_day_id), Number(sheet.shooting_call), sheet.lunch_call || null),
  }
}

// GET /api/shoot-days/:dayId/call-sheet
router.get('/shoot-days/:dayId/call-sheet', requireMemberVia(projectIdFromTable('shoot_days', 'dayId')), async (req: Request, res: Response) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ data: null, error: 'Nicht authentifiziert' })
  if (user.role !== 'admin') {
    const day = await db.get('SELECT project_id FROM shoot_days WHERE id = ?', [req.params.dayId]) as any
    if (day && (await getUserProjectRole(user.id, day.project_id)) === null)
      return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
  }
  const sheet = await db.get('SELECT * FROM call_sheets WHERE shoot_day_id = ?', [req.params.dayId]) as any
  if (!sheet) return res.json({ data: null, error: null })
  let mitLinks = user.role === 'admin'
  if (!mitLinks) {
    const day = await db.get('SELECT project_id FROM shoot_days WHERE id = ?', [req.params.dayId]) as any
    const rolle = day ? await getUserProjectRole(user.id, day.project_id) : null
    mitLinks = (ROLE_RANK[rolle ?? ''] ?? 0) >= ROLE_RANK.dept_head
  }
  res.json({ data: await getCallSheet(sheet.id, mitLinks), error: null })
})

// POST /api/shoot-days/:dayId/call-sheet
router.post('/shoot-days/:dayId/call-sheet', async (req, res) => {
  // Look up project settings to get default call time
  const shootDay = await db.get('SELECT project_id FROM shoot_days WHERE id = ?', [req.params.dayId]) as any
  const settings = shootDay
    ? await db.get('SELECT default_call_time FROM project_settings WHERE project_id = ?', [shootDay.project_id]) as any
    : null
  const settingsCallTime = settings?.default_call_time ?? 480

  // Was nicht mitkommt, bleibt bei einer bestehenden Dispo (AP C4). Vorher
  // setzte jedes Speichern ohne ein Feld es auf leer - eine Seite, die
  // Krankenhaus und Basecamp nicht kannte, hätte sie bei jedem Tippen gelöscht.
  const vorher = await db.get('SELECT * FROM call_sheets WHERE shoot_day_id = ?', [req.params.dayId]) as any
  const wert = <T,>(k: string, vorgabe: T): T => (req.body?.[k] !== undefined ? req.body[k] : vorher?.[k] !== undefined && vorher?.[k] !== null ? vorher[k] : vorgabe)
  const general_call = wert('general_call', settingsCallTime)
  const shooting_call = wert('shooting_call', settingsCallTime + 30)
  const location_id = wert<number | null>('location_id', null)
  const weather_forecast = wert('weather_forecast', '')
  const sunrise = wert('sunrise', '')
  const sunset = wert('sunset', '')
  const notes = wert('notes', '')
  // Felder des Call Sheets im Branchenstandard; Krankenhaus, Basecamp und
  // Parken beim Anlegen und beim Wechsel des Motivs vom Motiv (AP C4)
  const motivWechsel = !vorher || (req.body?.location_id !== undefined && Number(req.body.location_id || 0) !== Number(vorher.location_id || 0))
  const vomOrt = motivWechsel ? vomMotiv(await drehortDesTages(req.params.dayId, location_id)) : null
  const ausMotiv = (k: 'hospital_name' | 'hospital_address' | 'crew_parking' | 'basecamp') =>
    vorher && vomOrt ? vomOrt[k] : !vorher && req.body?.[k] === undefined ? (vomOrt?.[k] ?? '') : wert(k, '')
  const hospital_name = ausMotiv('hospital_name')
  const hospital_address = ausMotiv('hospital_address')
  const crew_parking = ausMotiv('crew_parking')
  const basecamp = ausMotiv('basecamp')
  const breakfast_call = wert('breakfast_call', 0)
  const lunch_call = wert('lunch_call', 0)
  const weather_high = wert('weather_high', '')
  const weather_low = wert('weather_low', '')
  const walkie_channels = wert('walkie_channels', '')
  const dept_notes = wert('dept_notes', '')
  for (const [k, v] of [['breakfast_call', breakfast_call], ['lunch_call', lunch_call]] as const) {
    if (!(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) < 1440)) {
      return res.status(400).json({ data: null, error: k === 'breakfast_call' ? 'Frühstück ist eine Uhrzeit' : 'Mittag ist eine Uhrzeit' })
    }
  }
  // Strom des Drehtags (AP E9): Quelle und Menge für die Umweltdaten
  const power_source = wert('power_source', '')
  const power_unit = wert('power_unit', '')
  const stromRoh = req.body?.power_amount !== undefined ? req.body.power_amount : vorher?.power_amount ?? null
  const power_amount = stromRoh === null || stromRoh === '' ? null : Number(stromRoh)
  if (!istStromquelle(power_source)) return res.status(400).json({ data: null, error: 'Unbekannte Stromquelle' })
  if (power_unit !== '' && !(STROMEINHEITEN as readonly unknown[]).includes(power_unit)) return res.status(400).json({ data: null, error: 'Strom wird in kWh oder Liter angegeben' })
  if (power_amount !== null && !(Number.isFinite(power_amount) && power_amount >= 0 && power_amount <= 1_000_000)) {
    return res.status(400).json({ data: null, error: 'Die Strommenge ist eine Zahl ab 0' })
  }
  // Geplanter Drehschluss (AP B3): ohne Angabe bleibt der bisherige stehen
  const plannedWrapRoh = req.body.planned_wrap === undefined ? (vorher?.planned_wrap ?? null) : req.body.planned_wrap
  const planned_wrap = plannedWrapRoh === null || plannedWrapRoh === '' ? null : Number(plannedWrapRoh)
  if (planned_wrap !== null && !(Number.isInteger(planned_wrap) && planned_wrap >= 0 && planned_wrap < 1440)) {
    return res.status(400).json({ data: null, error: 'Der geplante Drehschluss ist eine Uhrzeit' })
  }

  // Die Dispo holt den Motivnamen per JOIN. Ein Motiv aus einem fremden
  // Projekt stünde sonst mit Namen auf dieser Dispo.
  if (location_id) {
    const motiv = await db.get(
      'SELECT l.id FROM locations l JOIN shoot_days sd ON sd.project_id = l.project_id WHERE l.id = ? AND sd.id = ?',
      [location_id, req.params.dayId]
    )
    if (!motiv) {
      return res.status(404).json({ data: null, error: 'Motiv nicht gefunden' })
    }
  }

  const extraCols = [hospital_name, hospital_address, crew_parking, basecamp,
    breakfast_call, lunch_call, weather_high, weather_low, walkie_channels, dept_notes, power_source, power_amount, power_unit]

  const existing = await db.get('SELECT id FROM call_sheets WHERE shoot_day_id = ?', [req.params.dayId]) as any
  let sheetId: number

  if (existing) {
    // NOW() statt datetime("now"): Doppelte Anfuehrungszeichen sind in Postgres
    // ein Bezeichner, keine Zeichenkette - das UPDATE lief in einen Fehler und
    // jede Aenderung nach dem ersten Anlegen ging still verloren.
    await db.run(`
      UPDATE call_sheets SET
        general_call=?, shooting_call=?, location_id=?, weather_forecast=?, sunrise=?, sunset=?, notes=?,
        hospital_name=?, hospital_address=?, crew_parking=?, basecamp=?,
        breakfast_call=?, lunch_call=?, weather_high=?, weather_low=?, walkie_channels=?, dept_notes=?,
        power_source=?, power_amount=?, power_unit=?,
        planned_wrap=?, updated_at=NOW()
      WHERE id=?
    `, [general_call, shooting_call, location_id, weather_forecast, sunrise, sunset, notes, ...extraCols, planned_wrap, existing.id])
    sheetId = existing.id
  } else {
    const result = await db.run(`
      INSERT INTO call_sheets (
        shoot_day_id, general_call, shooting_call, location_id, weather_forecast, sunrise, sunset, notes,
        hospital_name, hospital_address, crew_parking, basecamp,
        breakfast_call, lunch_call, weather_high, weather_low, walkie_channels, dept_notes,
        power_source, power_amount, power_unit, planned_wrap
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [req.params.dayId, general_call, shooting_call, location_id, weather_forecast, sunrise, sunset, notes, ...extraCols, planned_wrap])
    sheetId = result.id

    // Der Stab, dazu die Besetzung der Szenen des Tages (lib/dispo.ts)
    if (shootDay) await dispoFuellen(db, sheetId, shootDay.project_id, Number(req.params.dayId), general_call)
  }

  res.json({ data: await getCallSheet(sheetId), error: null })
})

/**
 * POST /api/call-sheet-entries/:id/link - der persönliche Bestätigungslink
 * einer Person (AP C4). Vorher entstand er nur beim Versand: Ohne Mailserver
 * erreichte niemand seine Bestätigungsseite. Schreiben dürfen ab
 * Abteilungsleitung (projectWriteGuard), wie beim Versand.
 */
router.post('/call-sheet-entries/:id/link', async (req, res) => {
  const eintrag = await db.get('SELECT id, public_token FROM call_sheet_entries WHERE id = ?', [req.params.id]) as any
  if (!eintrag) return res.status(404).json({ data: null, error: 'Eintrag nicht gefunden' })
  let token = eintrag.public_token
  if (!token) {
    token = crypto.randomBytes(20).toString('hex')
    await db.run('UPDATE call_sheet_entries SET public_token = ? WHERE id = ?', [token, eintrag.id])
  }
  res.json({ data: { token, pfad: `/dispo/${token}` }, error: null })
})

// PUT /api/call-sheets/:id/entries
router.put('/call-sheets/:id/entries', async (req, res) => {
  const { entries } = req.body // array of entry objects
  // Ohne Liste vorher 500 ("entries is not iterable").
  if (!Array.isArray(entries)) {
    return res.status(400).json({ data: null, error: 'entries muss eine Liste sein' })
  }
  // Das UPDATE geht über die Eintrags-Kennung. Ohne diese Prüfung ließen sich
  // Call-Zeiten und Notizen in der Dispo eines fremden Projekts ändern.
  for (const e of entries as any[]) {
    const eintrag = await db.get('SELECT id FROM call_sheet_entries WHERE id = ? AND call_sheet_id = ?', [e.id, req.params.id])
    if (!eintrag) {
      return res.status(404).json({ data: null, error: 'Eintrag nicht gefunden' })
    }
  }
  // Zeiten je Person (AP E7): Abholung, Maske, Kostüm, Probe, am Set, Ende -
  // mitgeschickt gesetzt (leer heißt keine), sonst bleibt es
  const ZEITEN = ['pickup_time', 'makeup_time', 'wardrobe_time', 'blk_reh', 'on_set', 'lose_at'] as const
  for (const e of entries as any[]) {
    for (const f of ZEITEN) {
      const w = e[f]
      if (w === undefined || w === null || w === '') continue
      const n = Number(w)
      if (!Number.isInteger(n) || n < 0 || n > 1440) return res.status(400).json({ data: null, error: 'Eine Zeit liegt zwischen 00:00 und 24:00' })
    }
  }
  await db.transaction(async (tx) => {
    for (const e of entries as any[]) {
      // Nur was mitgeschickt ist (AP D1): Die Dispo speichert je Eintrag von
      // selbst und schickt nur die geänderten Felder. Vorher setzte ein
      // fehlender Hinweis den gespeicherten auf leer.
      if (e.call_time !== undefined) await tx.run('UPDATE call_sheet_entries SET call_time = ? WHERE id = ?', [e.call_time, e.id])
      if (e.pickup_location !== undefined) await tx.run('UPDATE call_sheet_entries SET pickup_location = ? WHERE id = ?', [e.pickup_location || '', e.id])
      if (e.notes !== undefined) await tx.run('UPDATE call_sheet_entries SET notes = ? WHERE id = ?', [e.notes || '', e.id])
      for (const f of ZEITEN) {
        if (e[f] === undefined) continue
        await tx.run(`UPDATE call_sheet_entries SET ${f} = ? WHERE id = ?`, [e[f] === null || e[f] === '' ? null : Number(e[f]), e.id])
      }
    }
  })
  res.json({ data: await getCallSheet(parseInt(req.params.id)), error: null })
})

// POST /api/call-sheets/:id/entries/add  - add a person not yet on the sheet
router.post('/call-sheets/:id/entries/add', async (req, res) => {
  const { person_type, person_id, call_time = 480 } = req.body
  const sheet = await db.get('SELECT id FROM call_sheets WHERE id = ?', [req.params.id]) as any
  if (!sheet) return res.status(404).json({ data: null, error: 'Call Sheet nicht gefunden' })

  // Vorher galt alles außer 'cast' als Stab: Eine unbekannte Art wurde mit
  // der Kennung eines Stabmitglieds gespeichert.
  if (!istPersonenart(person_type)) {
    return res.status(400).json({ data: null, error: 'Unbekannte Personenart' })
  }
  // Die Dispo holt Name und Rolle der Person per Kennung dazu, der Versand
  // ihre Mailadresse. Eine Person aus einem fremden Projekt wäre so sichtbar.
  const personenTabelle = PERSONEN_TABELLE[person_type]
  const person = await db.get(
    `SELECT p.id FROM ${personenTabelle} p JOIN shoot_days sd ON sd.project_id = p.project_id
       JOIN call_sheets cs ON cs.shoot_day_id = sd.id WHERE p.id = ? AND cs.id = ?`,
    [person_id, req.params.id]
  )
  if (!person) {
    return res.status(404).json({ data: null, error: 'Person nicht gefunden' })
  }

  // Check not already on sheet
  const existing = await db.get('SELECT id FROM call_sheet_entries WHERE call_sheet_id = ? AND person_type = ? AND person_id = ?', [req.params.id, person_type, person_id])
  if (existing) return res.status(409).json({ data: null, error: 'Person bereits im Call Sheet' })

  const maxOrderRow = await db.get('SELECT COALESCE(MAX(sort_order), -1) as m FROM call_sheet_entries WHERE call_sheet_id = ?', [req.params.id]) as any
  await db.run('INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time, sort_order) VALUES (?, ?, ?, ?, ?)', [req.params.id, person_type, person_id, call_time, maxOrderRow.m + 1])
  res.status(201).json({ data: await getCallSheet(parseInt(req.params.id)), error: null })
})

// DELETE /api/call-sheets/:id/entries/:entryId
router.delete('/call-sheets/:id/entries/:entryId', async (req, res) => {
  await db.run('DELETE FROM call_sheet_entries WHERE id = ? AND call_sheet_id = ?', [req.params.entryId, req.params.id])
  res.json({ data: await getCallSheet(parseInt(req.params.id)), error: null })
})

// POST /api/call-sheets/:id/shift-times
router.post('/call-sheets/:id/shift-times', async (req, res) => {
  const { minutes = 0 } = req.body
  // Alle Zeiten der Dispo nach einer Regel (AP E7): Kopf, Einzelzeiten, Fahrten;
  // nichts rutscht vor 00:00 oder nach 24:00
  const sheet = await db.get('SELECT * FROM call_sheets WHERE id = ?', [req.params.id]) as any
  if (!sheet) return res.status(404).json({ data: null, error: 'Dispo nicht gefunden' })
  const entries = await db.all('SELECT id, call_time, pickup_time, makeup_time, wardrobe_time, blk_reh, on_set, lose_at FROM call_sheet_entries WHERE call_sheet_id = ?', [sheet.id]) as any[]
  const rides = await db.all('SELECT id, depart_time FROM call_sheet_rides WHERE call_sheet_id = ?', [sheet.id]) as any[]
  const { aenderungen, fehler } = verschiebeZeiten({ ...sheet, entries, rides }, Number(minutes) || 0)
  if (fehler) return res.status(400).json({ data: null, error: fehler })
  await db.transaction(async (tx) => {
    for (const a of aenderungen) {
      if (a.wo === 'kopf') await tx.run(`UPDATE call_sheets SET ${a.feld} = ?, updated_at = NOW() WHERE id = ?`, [a.neu, sheet.id])
      else if (a.wo === 'eintrag') await tx.run(`UPDATE call_sheet_entries SET ${a.feld} = ? WHERE id = ?`, [a.neu, a.id])
      else await tx.run('UPDATE call_sheet_rides SET depart_time = ? WHERE id = ?', [a.neu, a.id])
    }
  })

  // Crew sofort informieren - verschobene Drehbeginne sind die wichtigste Set-Info
  const ctx = await db.get(
    'SELECT sd.project_id, sd.day_number, sd.id as day_id FROM call_sheets cs JOIN shoot_days sd ON cs.shoot_day_id = sd.id WHERE cs.id = ?',
    [req.params.id]
  ) as any
  if (ctx && minutes !== 0) {
    const dir = minutes > 0 ? 'nach hinten' : 'nach vorne'
    notifyProjectMembers(ctx.project_id, (req as any).user?.id ?? null, {
      title: `Drehtag ${ctx.day_number}: Zeiten verschoben`,
      body: `Alle Call Times wurden um ${Math.abs(minutes)} Minuten ${dir} verschoben.`,
      url: `/projects/${ctx.project_id}/tagesdispo/${ctx.day_id}`,
    })
  }
  res.json({ data: await getCallSheet(parseInt(req.params.id)), error: null })
})

// POST /api/shoot-days/:dayId/call-sheet/send - Dispo per E-Mail an alle Beteiligten.
// Personalisierte Mail mit Call Time, Public-Link und PDF-Anhang. Der Versand
// laeuft ueber den Postausgang: Was hier zurueckkommt, ist gemessen und nicht
// geraten. Mit `scheduled_for` im Rumpf geht die Dispo erst spaeter raus -
// der Vorabend-Versand um 20 Uhr ist der haeufigste Fall.
router.post('/shoot-days/:dayId/call-sheet/send', async (req: Request, res: Response) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ data: null, error: 'Nicht authentifiziert' })

  const day = await db.get(
    'SELECT sd.*, p.title as project_title, p.id as project_id FROM shoot_days sd JOIN projects p ON sd.project_id = p.id WHERE sd.id = ?',
    [req.params.dayId]
  ) as any
  if (!day) return res.status(404).json({ data: null, error: 'Drehtag nicht gefunden' })
  if (user.role !== 'admin' && await getUserProjectRole(user.id, day.project_id) === null) {
    return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
  }

  const smtpConfigured = isSmtpConfigured()
  if (!smtpConfigured) {
    return res.status(400).json({
      data: { smtp_configured: false },
      error: 'Es ist kein Mailserver eingerichtet. Ohne SMTP-Zugang geht nichts raus - die Dispo lässt sich aber als PDF herunterladen und über den Link teilen.',
    })
  }

  const sheet = await db.get('SELECT * FROM call_sheets WHERE shoot_day_id = ?', [req.params.dayId]) as any
  if (!sheet) return res.status(404).json({ data: null, error: 'Keine Dispo für diesen Drehtag angelegt' })

  // Gewähltes Motiv, sonst das der ersten Szene des Tages
  const location = await drehortDesTages(req.params.dayId, sheet.location_id)

  // PDF einmal bauen (lazy import vermeidet Zirkularität beim Modul-Load)
  const { buildTagesdispoHtml, generatePdf } = require('./pdf')
  const built = await buildTagesdispoHtml(req.params.dayId)
  if (!built) return res.status(404).json({ data: null, error: 'Drehtag nicht gefunden' })
  let pdfBuffer: Buffer | null = null
  try {
    pdfBuffer = await generatePdf(built.html)
  } catch (err: any) {
    console.error('[callsheet/send] PDF-Generierung fehlgeschlagen, sende ohne Anhang:', err.message)
  }

  const entries = await db.all(
    'SELECT * FROM call_sheet_entries WHERE call_sheet_id = ? ORDER BY sort_order ASC',
    [sheet.id]
  ) as any[]

  // Empfänger auflösen + fehlende Tokens erzeugen
  const recipients: Array<{ entry: any; name: string; email: string; token: string }> = []
  const skipped: string[] = []
  for (const entry of entries) {
    const person = await personAngaben(entry.person_type, entry.person_id)
    const name = person?.name || 'Unbekannt'
    if (!person?.email) { skipped.push(name); continue }

    let token = entry.public_token
    if (!token) {
      token = crypto.randomBytes(20).toString('hex')
      await db.run('UPDATE call_sheet_entries SET public_token = ? WHERE id = ?', [token, entry.id])
    }
    recipients.push({ entry, name, email: person.email, token })
  }

  const base = appBaseUrl()
  const dateStr = day.date ? new Date(day.date).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''

  // Geplanter Versand: ein Zeitpunkt im Rumpf schiebt die Mails in die
  // Warteschlange, statt sie sofort rauszuschicken.
  const geplant = req.body?.scheduled_for ? new Date(req.body.scheduled_for) : null
  if (geplant && Number.isNaN(geplant.getTime())) {
    return res.status(400).json({ data: null, error: 'Der Versandzeitpunkt ist kein gültiges Datum' })
  }

  const eingereiht = await reiheEin({
    projectId: day.project_id,
    betreff: `Tagesdispo Drehtag ${day.day_number} - ${day.project_title}`,
    anlass: 'dispo',
    bezugId: Number(req.params.dayId),
    geplantFuer: geplant,
    erstelltVon: user.id,
    anhang: pdfBuffer ? { dateiname: `tagesdispo-tag${day.day_number}.pdf`, inhalt: pdfBuffer } : null,
    empfaenger: recipients.map(r => ({ email: r.email, name: r.name, werte: { token: r.token } })),
    // Zuordnung über den Token, nicht über die Adresse: Gemessen am 25.10.2026
    // bekam bei geteilter Adresse (Eltern mehrerer Kinder, ein Haushalt) jede
    // Mail Name, Call-Time, Hinweis und Bestätigungslink der ersten Person.
    // Freitext entschärft wie in abnahme.ts - "<Tor 2>" kam roh ins HTML.
    html: (person) => {
      const r = recipients.find(x => x.token === person.werte?.token)!
      const m = (w: any) => maskiere(String(w ?? ''))
      return `
          <div style="font-family:Arial,sans-serif;max-width:520px;">
            <h2 style="color:#111;margin-bottom:4px;">Drehtag ${day.day_number} - ${m(day.project_title)}</h2>
            <p style="color:#6b7280;margin-top:0;">${dateStr}</p>
            <p>Hallo ${m(r.name)},</p>
            <p>hier ist deine Tagesdisposition:</p>
            <table style="border-collapse:collapse;margin:16px 0;">
              <tr><td style="padding:4px 12px 4px 0;color:#6b7280;">Deine Call Time:</td>
                  <td style="padding:4px 0;font-weight:bold;font-size:18px;">${fmtCallTime(r.entry.call_time)}</td></tr>
              ${location ? `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;">Motiv:</td>
                  <td style="padding:4px 0;">${m(location.name)}${location.address ? `, ${m(location.address)}` : ''}${location.city ? `, ${m(location.city)}` : ''}</td></tr>` : ''}
              ${r.entry.notes ? `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;">Hinweis:</td>
                  <td style="padding:4px 0;">${m(r.entry.notes)}</td></tr>` : ''}
            </table>
            <p style="margin:24px 0;">
              <a href="${base}/dispo/${r.token}" style="background:#0a84ff;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;">Online ansehen und bestätigen</a>
            </p>
            <p style="color:#6b7280;font-size:13px;">Die vollständige Dispo findest du im PDF-Anhang.</p>
          </div>`
    },
  })

  for (const r of recipients) {
    if (eingereiht.some(e => e.email === r.email)) {
      await db.run('UPDATE call_sheet_entries SET sent_at = NOW() WHERE id = ?', [r.entry.id])
    }
  }

  // Sofort-Versand gleich anstossen, damit die Antwort den wahren Stand kennt
  const lauf = geplant ? { gesendet: 0, fehlgeschlagen: 0, ohneVersand: 0 } : await sendeFaellige(eingereiht.length + 5)
  const sent = lauf.gesendet
  const failed = recipients
    .filter(r => !eingereiht.some(e => e.email === r.email))
    .map(r => r.name)

  // In-App-Push an alle Projektmitglieder
  notifyProjectMembers(day.project_id, user.id, {
    title: `Neue Tagesdispo: Drehtag ${day.day_number}`,
    body: `Die Dispo für ${dateStr} wurde versendet.`,
    url: `/projects/${day.project_id}/tagesdispo/${day.id}`,
  })

  return res.json({
    data: {
      sent,
      // Was der Versandlauf nicht vorgelegt hat (Testadressen), wartet auch
      // nicht - es geht nie raus.
      queued: Math.max(0, eingereiht.length - sent - lauf.ohneVersand),
      nicht_zustellbar: lauf.ohneVersand,
      failed,
      skipped_no_email: skipped,
      // Ohne Mailserver geht nichts hinaus - die Seite sagt das, statt die
      // Mails als "Testadresse" zu zählen (Testbericht SALZWIND)
      smtp_configured: versandMoeglich(),
      scheduled_for: geplant ? geplant.toISOString() : null,
    },
    error: null,
  })
})

export default router
