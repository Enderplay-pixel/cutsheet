/**
 * Alles, was nur eine echte PostgreSQL-Instanz zeigen kann.
 *
 * Die übrigen Tests fälschen die Datenbank - schnell, aber blind für alles,
 * was erst Postgres entscheidet: `ON CONFLICT`, `::interval`, BYTEA, die
 * Reihenfolge der Express-Routen und ob `toPg` die Abfrage heil lässt. In
 * diesem Projekt sind daran schon mehrere Fehler erst in der Produktion
 * aufgefallen.
 *
 * Eine Instanz für alle Prüfungen: Drei Dateien mit je eigener Instanz
 * blockierten sich gegenseitig, und eine wurde ohne Meldung übersprungen.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import express from 'express'
import http from 'http'
import path from 'path'
import os from 'os'
import fs from 'fs'

let PORT = 0
const datenverzeichnis = path.join(os.tmpdir(), `cutsheet-dbtest-${process.pid}-${Date.now()}`)

/**
 * Einen freien Port vom Betriebssystem erfragen.
 *
 * Ein fester Port geht schief, sobald ein Postgres aus einem frueheren Lauf
 * noch darauf liegt: Die neue Instanz startet nicht, und vitest meldet einen
 * Fehler ohne Text.
 */
async function freierPort(): Promise<number> {
  const net = await import('net')
  return new Promise((aufloesen, ablehnen) => {
    const horcher = net.createServer()
    horcher.unref()
    horcher.on('error', ablehnen)
    horcher.listen(0, '127.0.0.1', () => {
      const port = (horcher.address() as any).port
      horcher.close(() => aufloesen(port))
    })
  })
}

let postgres: any
let db: any
let mailversand: typeof import('../lib/mailversand')
let aufbewahrung: typeof import('../lib/mailaufbewahrung')
let server: http.Server
let basis = ''
let tokenInhaber = ''
let tokenFremd = ''
let nutzerId = 0
let fremdeId = 0
let projektId = 0

/** Hält höchstens so lange die Luft an, wie angegeben. */
function mitZeitgrenze<T>(versprechen: Promise<T>, ms: number): Promise<T | 'abgelaufen'> {
  return Promise.race([
    versprechen,
    new Promise<'abgelaufen'>((aufloesen) => setTimeout(() => aufloesen('abgelaufen'), ms)),
  ])
}

beforeAll(async () => {
  PORT = await freierPort()
  const { default: EmbeddedPostgres } = await import('embedded-postgres')
  postgres = new EmbeddedPostgres({
    databaseDir: datenverzeichnis,
    user: 'cutsheet',
    password: 'cutsheet',
    port: PORT,
    persistent: false,
  })
  await postgres.initialise()
  await postgres.start()
  // UTF-8 erzwingen: initdb nimmt unter Windows sonst die Locale des Rechners
  // (WIN1252), und der Test liefe gegen eine andere Kodierung als die
  // Produktion.
  const { Client } = await import('pg')
  const verwaltung = new Client({ connectionString: `postgresql://cutsheet:cutsheet@localhost:${PORT}/postgres` })
  await verwaltung.connect()
  await verwaltung.query(`CREATE DATABASE cutsheet WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`)
  await verwaltung.end()

  // Muss vor dem Import stehen: der Pool entsteht beim Laden des Moduls.
  process.env.DATABASE_URL = `postgresql://cutsheet:cutsheet@localhost:${PORT}/cutsheet`
  process.env.NODE_ENV = 'test'
  process.env.JWT_SECRET = 'test-geheimnis-fuer-die-datenbanktests-0123456789'

  const modul = await import('../db')
  db = modul.db
  mailversand = await import('../lib/mailversand')
  aufbewahrung = await import('../lib/mailaufbewahrung')
  await modul.initDatabase()

  const inhaberin = await db.run(
    "INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, 'user')",
    ['inhaberin@example.com', 'x', 'Inhaberin']
  )
  nutzerId = inhaberin.id
  const fremde = await db.run(
    "INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, 'user')",
    ['fremde@example.com', 'x', 'Fremde Person']
  )
  fremdeId = fremde.id
  const projekt = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Testprojekt', nutzerId])
  projektId = projekt.id

  // Echter Server mit echten Tokens: so läuft die ganze Kette mit - Token
  // prüfen, Rolle bestimmen, Abfrage ausführen. Fehlerbehandlung wie in
  // index.ts, sonst hängt eine Anfrage, deren Route wirft, bis zum Zeitlimit.
  await import('express-async-errors')
  const { signToken } = await import('../middleware/auth')
  const { default: companiesRouter } = await import('../routes/companies')
  const { default: invoicesRouter } = await import('../routes/invoices')
  const { default: dateienRouter } = await import('../routes/dateien')
  const { default: sperrzeitenRouter } = await import('../routes/blackoutDates')
  const { default: authRouter } = await import('../routes/auth')
  const app = express()
  app.use(express.json())
  app.use('/api/auth', authRouter)
  const { default: adminRouter } = await import('../routes/admin')
  app.use('/api/admin', adminRouter)
  app.use('/api', companiesRouter)
  app.use('/api', invoicesRouter)
  const { default: mahnwesenRouter } = await import('../routes/mahnwesen')
  app.use('/api', mahnwesenRouter)
  const { default: angeboteRouter } = await import('../routes/angebote')
  app.use('/api', angeboteRouter)
  const { default: einstellungenRouter } = await import('../routes/einstellungen')
  app.use('/api', einstellungenRouter)
  app.use('/api', dateienRouter)
  const { default: anliegenRouter } = await import('../routes/anliegen')
  app.use('/api', anliegenRouter)
  // Der echte Server setzt req.user global per optionalAuth; dieser Router verlässt sich darauf
  const { optionalAuth } = await import('../middleware/auth')
  app.use('/api', optionalAuth, sperrzeitenRouter)
  const { default: vertraegeRouter } = await import('../routes/vertraege')
  const { default: abnahmeRouter } = await import('../routes/abnahme')
  const { default: agenturenRouter } = await import('../routes/agenturen')
  app.use('/api', optionalAuth, vertraegeRouter, abnahmeRouter, agenturenRouter)
  const loeschRouter = await Promise.all(
    ['cameraPresets', 'extras', 'insurances', 'musicCues', 'postplan', 'stickyNotes', 'vehicles', 'vfx']
      .map(async (name) => (await import(`../routes/${name}`)).default)
  )
  app.use('/api', optionalAuth, ...loeschRouter)
  const { default: belegeRouter } = await import('../routes/expenses')
  const { default: auswertungenRouter } = await import('../routes/auswertungen')
  app.use('/api', optionalAuth, belegeRouter, auswertungenRouter)
  const { default: motivvertragRouter } = await import('../routes/locationRelease')
  app.use('/api', optionalAuth, motivvertragRouter)
  const { default: drehbuchRouter } = await import('../routes/screenplay')
  app.use('/api', optionalAuth, drehbuchRouter)
  const { default: suchRouter } = await import('../routes/search')
  app.use('/api', optionalAuth, suchRouter)
  const { default: abschlussRouter } = await import('../routes/abschluss')
  app.use('/api', optionalAuth, abschlussRouter)
  const { default: kontakteRouter } = await import('../routes/contactsExport')
  app.use('/api', optionalAuth, kontakteRouter)
  const { default: einladungRouter } = await import('../routes/invites')
  app.use('/api', einladungRouter)
  const { default: dispoLinkRouter } = await import('../routes/confirmation')
  app.use('/api', dispoLinkRouter)
  const { default: kommentarRouter } = await import('../routes/sceneComments')
  app.use('/api', optionalAuth, kommentarRouter)
  // Szenen anlegen, ändern, entfallen lassen (AP A3)
  const { default: szenenRouter } = await import('../routes/scenes')
  app.use('/api', optionalAuth, szenenRouter)
  // Sicherung vor den Stundenzetteln, wie in index.ts: Die nimmt "import" sonst für ein Projekt
  const { default: sicherungRouter } = await import('../routes/backup')
  app.use('/api', optionalAuth, sicherungRouter)
  // Drehplan vor den Stundenzetteln, wie in index.ts: Deren Wächter auf
  // /shoot-days/:dayId nähme "move-scene" sonst für einen Drehtag (AP DA2)
  const { default: drehplanRouter } = await import('../routes/drehplan')
  app.use('/api', optionalAuth, drehplanRouter)
  // Arbeitszeit-Prüfung (AP B3)
  const { default: stundenzettelRouter } = await import('../routes/timesheets')
  const { default: lohnRouter } = await import('../routes/payroll')
  const { default: dispoRouter } = await import('../routes/callsheets')
  app.use('/api', optionalAuth, stundenzettelRouter, lohnRouter, dispoRouter)
  const { default: konfliktRouter } = await import('../routes/conflicts')
  const { default: sonnenRouter } = await import('../routes/sun')
  const { default: wetterRouter } = await import('../routes/wetter')
  app.use('/api', optionalAuth, konfliktRouter, sonnenRouter, wetterRouter)
  const { default: datenschutzRouter } = await import('../routes/datenschutz')
  app.use('/api', optionalAuth, datenschutzRouter)
  const { default: umweltRouter } = await import('../routes/umweltdaten')
  app.use('/api', optionalAuth, umweltRouter)
  const { default: kiRouter } = await import('../routes/aiScheduling')
  app.use('/api', optionalAuth, kiRouter)
  const { default: tagesberichtRouter } = await import('../routes/dailyreports')
  app.use('/api', optionalAuth, tagesberichtRouter)
  const { default: kalkulationRouter } = await import('../routes/budget')
  app.use('/api', optionalAuth, kalkulationRouter)
  const { default: doodRouter } = await import('../routes/dood')
  const { default: kalenderRouter } = await import('../routes/calendar')
  const { default: besetzungRouter } = await import('../routes/characters')
  app.use('/api', optionalAuth, doodRouter, kalenderRouter, besetzungRouter)
  // Förderantrag und Projektübersicht rechnen die Finanzierung mit (AP E4)
  const { default: foerderRouter } = await import('../routes/foerderantrag')
  app.use('/api', optionalAuth, foerderRouter)
  // Check-in und Verpflegung zählen Köpfe (AP C1)
  const { default: checkinRouter } = await import('../routes/checkin')
  const { default: cateringRouter } = await import('../routes/catering')
  app.use('/api', optionalAuth, checkinRouter, cateringRouter)
  // Fahrdispo und Zeiten der Dispo (AP E7)
  const { default: fahrdispoRouter } = await import('../routes/fahrdispo')
  const { default: fahrzeugRouter } = await import('../routes/vehicles')
  app.use('/api', optionalAuth, fahrdispoRouter, fahrzeugRouter)
  const { default: reiseRouter } = await import('../routes/reise')
  app.use('/api', optionalAuth, reiseRouter)
  // Units und Stab je Unit (AP C2)
  const { default: unitsRouter } = await import('../routes/units')
  const { default: stabRouter } = await import('../routes/crew')
  app.use('/api', optionalAuth, unitsRouter, stabRouter)
  // Motive, Sets und Genehmigungen (AP C3)
  const { default: motivRouter } = await import('../routes/locations')
  const { default: genehmigungRouter } = await import('../routes/permits')
  app.use('/api', optionalAuth, motivRouter, genehmigungRouter)
  const { default: papierkorbRouter } = await import('../routes/papierkorb')
  app.use('/api', optionalAuth, papierkorbRouter)
  // Zuständige aus dem Stab (Aufgaben-Plan AU1)
  const { default: aufgabenRouter } = await import('../routes/tasks')
  app.use('/api', optionalAuth, aufgabenRouter)
  // Fristen eigener Aufgaben im Kalender-Abo (Aufgaben-Plan AU4)
  const { default: icalRouter } = await import('../routes/ical')
  app.use('/api', optionalAuth, icalRouter)
  // Route des Dashboards (Dashboard-Plan, AP DA5)
  const { default: dashboardRouter } = await import('../routes/dashboard')
  app.use('/api', optionalAuth, dashboardRouter)
  // Kameraberichte übernehmen das Aufnahmeformat (Seitenaufbau Stammdaten, AP ST4)
  const { default: kameraberichtRouter } = await import('../routes/cameraReports')
  app.use('/api', optionalAuth, kameraberichtRouter)
  const { default: projekteRouter } = await import('../routes/projects')
  app.use('/api/projects', optionalAuth, projekteRouter)
  const { uebersetzeDatenbankfehler } = await import('../middleware/eingabe')
  app.use(uebersetzeDatenbankfehler)
  await new Promise<void>((aufloesen) => {
    server = app.listen(0, () => {
      basis = `http://127.0.0.1:${(server.address() as any).port}`
      aufloesen()
    })
  })
  tokenInhaber = signToken({ id: nutzerId, email: 'inhaberin@example.com', name: 'Inhaberin', role: 'user' })
  tokenFremd = signToken({ id: fremdeId, email: 'fremde@example.com', name: 'Fremde Person', role: 'user' })
}, 180_000)

afterAll(async () => {
  // Offene Verbindungen kappen: fetch hält sie per keep-alive offen, und
  // close() wartet sonst auf ihr Ende.
  server?.closeAllConnections?.()
  server?.close()
  try {
    const modul = await import('../db')
    await modul.pool.end()
  } catch { /* schon zu */ }
  // Gemessen: stop() kommt nicht immer zurück. Der Lauf darf daran nicht hängen.
  await mitZeitgrenze((postgres?.stop?.() ?? Promise.resolve()).catch(() => undefined), 5_000)
  try { fs.rmSync(datenverzeichnis, { recursive: true, force: true }) } catch { /* egal */ }
}, 90_000)

/** Anfrage mit Token; gibt Status, Rumpf und Fehlertext zurück. */
async function hole(pfad: string, token: string, optionen: RequestInit = {}) {
  const antwort = await fetch(`${basis}${pfad}`, {
    ...optionen,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...((optionen.headers as Record<string, string>) || {}),
    },
  })
  const rumpf: any = await antwort.json().catch(() => null)
  return { status: antwort.status, daten: rumpf?.data, fehler: rumpf?.error }
}

describe('Schema für den Mailbetrieb', () => {
  it('legt alle sieben Tabellen an', async () => {
    const zeilen = await db.all(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name LIKE 'email%'
        ORDER BY table_name`
    )
    expect(zeilen.map((z: any) => z.table_name)).toEqual([
      'email_attachments',
      'email_group_members',
      'email_groups',
      'email_identities',
      'email_log',
      'email_outbox',
      'email_templates',
    ])
  })

  it('lässt eine Mail ohne Projekt zu - Passwort-Mails gehören zu keinem Dreh', async () => {
    const zeile = await db.run(
      "INSERT INTO email_outbox (project_id, subject, html, recipient_email, purpose) VALUES (?, ?, ?, ?, 'passwort')",
      [null, 'Passwort', '<p>x</p>', 'jemand@example.com']
    )
    expect(zeile.id).toBeGreaterThan(0)
    await db.run('DELETE FROM email_outbox WHERE id = ?', [zeile.id])
  })
})

describe('Postausgang', () => {
  it('reiht eine Zeile je Empfänger ein und verwirft ungültige Adressen', async () => {
    const eingereiht = await mailversand.reiheEin({
      projectId: projektId,
      betreff: 'Dispo Drehtag 1',
      html: (person) => `<p>Hallo ${person.name}</p>`,
      empfaenger: [
        { email: 'sarah@example.com', name: 'Sarah Müller' },
        { email: 'lars@example.com', name: 'Lars Weber' },
        { email: 'kaputt', name: 'Niemand' },
      ],
      anlass: 'dispo',
      erstelltVon: nutzerId,
    })
    expect(eingereiht).toHaveLength(2)

    const zeilen = await db.all(
      'SELECT recipient_email, html, status FROM email_outbox WHERE project_id = ? ORDER BY id',
      [projektId]
    )
    expect(zeilen.map((z: any) => z.recipient_email)).toEqual(['sarah@example.com', 'lars@example.com'])
    expect(zeilen[0].html).toContain('Sarah Müller')
    expect(zeilen[1].html).toContain('Lars Weber')
    expect(zeilen[0].status).toBe('wartet')
  })

  it('sagt ohne Mailserver, dass nichts rausgegangen ist - und behauptet nichts anderes', async () => {
    delete process.env.SMTP_HOST
    mailversand.vergissTransport()
    const lauf = await mailversand.sendeFaellige()
    expect(lauf.gesendet).toBe(0)
    expect(lauf.ohneVersand).toBeGreaterThanOrEqual(2)

    const zeilen = await db.all('SELECT status, last_error FROM email_outbox WHERE project_id = ?', [projektId])
    for (const zeile of zeilen) {
      expect(zeile.status).toBe('ohne_versand')
      expect(zeile.last_error).toContain('SMTP_HOST')
    }
  })

  it('legt eine nicht versendete Mail zurück in die Warteschlange', async () => {
    const mail = await db.get('SELECT id FROM email_outbox WHERE project_id = ? ORDER BY id LIMIT 1', [projektId])
    expect(await mailversand.erneutVersuchen(mail.id, projektId)).toBe(true)
    const danach = await db.get('SELECT status, attempts FROM email_outbox WHERE id = ?', [mail.id])
    expect(danach.status).toBe('wartet')
    expect(Number(danach.attempts)).toBe(0)
  })

  it('erneuert nichts aus einem fremden Projekt', async () => {
    const mail = await db.get('SELECT id FROM email_outbox WHERE project_id = ? ORDER BY id LIMIT 1', [projektId])
    expect(await mailversand.erneutVersuchen(mail.id, projektId + 999)).toBe(false)
  })

  it('stellt eine wartende Mail nur einmal zu, auch bei zwei gleichzeitigen Läufen', async () => {
    // Schleife und Route laufen gleichzeitig. Mit einem langsamen Mailserver
    // griffen beide dieselbe Zeile, und die Mail kam zweimal an.
    const net = await import('net')
    const empfangen: string[] = []
    const falle = net.createServer((sock) => {
      let daten = false
      const antworte = (t: string) => setTimeout(() => sock.write(t + '\r\n'), 100)
      sock.write('220 falle\r\n')
      sock.on('data', (chunk) => {
        for (const zeile of chunk.toString().split('\r\n').filter(Boolean)) {
          if (daten) { if (zeile === '.') { daten = false; antworte('250 ok') } continue }
          if (/^RCPT/i.test(zeile)) empfangen.push(zeile)
          if (/^DATA/i.test(zeile)) { daten = true; antworte('354 los') } else if (/^QUIT/i.test(zeile)) sock.end('221 tschüss\r\n')
          else antworte('250 ok')
        }
      })
      sock.on('error', () => undefined)
    })
    await new Promise<void>((fertig) => falle.listen(0, '127.0.0.1', () => fertig()))
    const alt = { host: process.env.SMTP_HOST, port: process.env.SMTP_PORT }
    process.env.SMTP_HOST = '127.0.0.1'
    process.env.SMTP_PORT = String((falle.address() as any).port)
    mailversand.vergissTransport()
    try {
      // Andere wartende Zeilen aus früheren Tests stören die Zählung nicht
      await db.run("UPDATE email_outbox SET status = 'ohne_versand' WHERE status = 'wartet'")
      await mailversand.reiheEin({
        projectId: projektId, betreff: 'Doppelt?', html: '<p>x</p>',
        empfaenger: [{ email: 'doppelt@cutsheet-falle.de' }], anlass: 'test',
      })
      await Promise.all([mailversand.sendeFaellige(), mailversand.sendeFaellige()])
      expect(empfangen).toHaveLength(1)
    } finally {
      process.env.SMTP_HOST = alt.host ?? ''
      if (!alt.host) delete process.env.SMTP_HOST
      if (alt.port) process.env.SMTP_PORT = alt.port
      else delete process.env.SMTP_PORT
      mailversand.vergissTransport()
      falle.close()
    }
  })

  it('speichert einen Anhang einmal, auch bei mehreren Empfängern', async () => {
    const vorher = await db.get('SELECT COUNT(*) AS c FROM email_attachments')
    await mailversand.reiheEin({
      projectId: projektId,
      betreff: 'Mit Anhang',
      html: '<p>x</p>',
      empfaenger: [{ email: 'a@example.com' }, { email: 'b@example.com' }, { email: 'c@example.com' }],
      anlass: 'dispo',
      anhang: { dateiname: 'dispo.pdf', inhalt: Buffer.from('%PDF-1.4 Test') },
    })
    const nachher = await db.get('SELECT COUNT(*) AS c FROM email_attachments')
    expect(Number(nachher.c) - Number(vorher.c)).toBe(1)

    const zeilen = await db.all(
      "SELECT attachment_id FROM email_outbox WHERE subject = 'Mit Anhang'"
    )
    expect(zeilen).toHaveLength(3)
    expect(new Set(zeilen.map((z: any) => z.attachment_id)).size).toBe(1)

    const datei = await db.get('SELECT filename, content FROM email_attachments ORDER BY id DESC LIMIT 1')
    expect(datei.filename).toBe('dispo.pdf')
    expect(Buffer.from(datei.content).toString()).toBe('%PDF-1.4 Test')
  })

  it('setzt den Quittungslink ein, bevor die Mail abgelegt wird', async () => {
    const eingereiht = await mailversand.reiheEin({
      projectId: projektId,
      betreff: 'Mit Quittung',
      html: '<p>Bitte bestätigen: <a href="{{quittung_link}}">hier</a></p>',
      empfaenger: [{ email: 'quittung@example.com' }],
      anlass: 'manuell',
      mitQuittung: true,
    })
    const token = eingereiht[0].quittungToken!
    expect(token).toMatch(/^[0-9a-f]{32}$/)

    const zeile = await db.get('SELECT html, read_at FROM email_outbox WHERE id = ?', [eingereiht[0].id])
    expect(zeile.html).toContain(`/api/email/receipt/${token}`)
    expect(zeile.html).not.toContain('{{quittung_link}}')
    expect(zeile.read_at).toBeNull()

    const bestaetigt = await mailversand.quittiere(token)
    expect(bestaetigt?.betreff).toBe('Mit Quittung')
    const danach = await db.get('SELECT read_at FROM email_outbox WHERE id = ?', [eingereiht[0].id])
    expect(danach.read_at).not.toBeNull()
  })

  it('quittiert nichts auf einen erfundenen Token', async () => {
    expect(await mailversand.quittiere('gibtsnicht')).toBeNull()
  })
})

describe('Absender je Projekt', () => {
  it('legt die Angaben an und überschreibt sie beim zweiten Speichern', async () => {
    const speichern = (name: string, antwort: string) =>
      db.run(
        `INSERT INTO email_identities (project_id, sender_name, reply_to, signature, logo_url, accent_color, footer_note, updated_at)
         VALUES (?, ?, ?, '', '', '#0A84FF', '', NOW())
         ON CONFLICT (project_id) DO UPDATE SET
           sender_name = EXCLUDED.sender_name,
           reply_to = EXCLUDED.reply_to,
           updated_at = NOW()`,
        [projektId, name, antwort]
      )
    await speichern('Produktion Eins', 'eins@example.com')
    await speichern('Produktion Zwei', 'zwei@example.com')

    const zeilen = await db.all('SELECT sender_name, reply_to FROM email_identities WHERE project_id = ?', [projektId])
    expect(zeilen).toHaveLength(1)
    expect(zeilen[0].sender_name).toBe('Produktion Zwei')

    const absender = await mailversand.holeAbsender(projektId)
    expect(absender.from).toContain('Produktion Zwei')
    expect(absender.replyTo).toBe('zwei@example.com')
  })

  it('fällt ohne eigene Angaben auf den Standard zurück', async () => {
    const absender = await mailversand.holeAbsender(null)
    expect(absender.from).toBeTruthy()
    expect(absender.replyTo).toBeUndefined()
  })
})

describe('Aufbewahrung', () => {
  it('entfernt alte Anhänge und lässt frische stehen', async () => {
    await db.run(
      `INSERT INTO email_attachments (project_id, filename, content, created_at)
       VALUES (?, ?, ?, NOW() - INTERVAL '400 days')`,
      [projektId, 'uralt.pdf', Buffer.from('alt')]
    )
    const vorher = await db.get('SELECT COUNT(*) AS c FROM email_attachments')
    const ergebnis = await aufbewahrung.raeumeMailanhaengeAuf()
    const nachher = await db.get('SELECT COUNT(*) AS c FROM email_attachments')

    expect(ergebnis.anhaenge).toBe(1)
    expect(Number(nachher.c)).toBe(Number(vorher.c) - 1)
    expect(await db.get("SELECT id FROM email_attachments WHERE filename = 'uralt.pdf'")).toBeUndefined()
    expect(await db.get("SELECT id FROM email_attachments WHERE filename = 'dispo.pdf'")).toBeTruthy()
  })

  it('behält Mahnungen samt Anhang sechs Jahre, Dispos nicht', async () => {
    // § 257 HGB: abgesandte Handelsbriefe sechs Jahre - vorher nach 365 Tagen
    // gelöscht, das PDF nach 60
    const alt = async (anlass: string, tage: number) => {
      const anhang = (await db.run(
        `INSERT INTO email_attachments (project_id, filename, content, created_at) VALUES (?, ?, ?, NOW() - (? * INTERVAL '1 day'))`,
        [projektId, `${anlass}-${tage}.pdf`, Buffer.from('x'), tage])).id
      return (await db.run(
        `INSERT INTO email_outbox (project_id, subject, html, recipient_email, purpose, attachment_id, created_at)
         VALUES (?, ?, '<p>x</p>', 'k@example.com', ?, ?, NOW() - (? * INTERVAL '1 day'))`,
        [projektId, `${anlass} ${tage}`, anlass, anhang, tage])).id
    }
    const mahnung = await alt('mahnung', 400)
    const dispo = await alt('dispo', 400)
    const uralt = await alt('mahnung', 365 * 8)
    await aufbewahrung.raeumeMailanhaengeAuf()
    expect(await db.get('SELECT id FROM email_outbox WHERE id = ?', [mahnung])).toBeTruthy()
    expect(await db.get("SELECT id FROM email_attachments WHERE filename = 'mahnung-400.pdf'")).toBeTruthy()
    expect(await db.get('SELECT id FROM email_outbox WHERE id = ?', [dispo])).toBeUndefined()
    expect(await db.get("SELECT id FROM email_attachments WHERE filename = 'dispo-400.pdf'")).toBeUndefined()
    expect(await db.get('SELECT id FROM email_outbox WHERE id = ?', [uralt])).toBeUndefined()
  })
})

describe('Die Firma über den Projekten', () => {
  let firmaId = 0

  it('legt eine Firma an und führt die anlegende Person als Inhaberin', async () => {
    const angelegt = await hole('/api/companies', tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ name: 'Nordlicht Film' }),
    })
    expect(angelegt.status).toBe(200)
    firmaId = angelegt.daten.id

    const gelesen = await hole(`/api/companies/${firmaId}`, tokenInhaber)
    expect(gelesen.daten.name).toBe('Nordlicht Film')
    expect(gelesen.daten.meine_rolle).toBe('inhaber')
  })

  it('weist jeden ab, der nicht zur Firma gehört', async () => {
    const versuche: Array<[string, RequestInit]> = [
      [`/api/companies/${firmaId}`, {}],
      [`/api/companies/${firmaId}/contacts`, {}],
      [`/api/companies/${firmaId}/members`, {}],
      [`/api/companies/${firmaId}/rates`, {}],
      [`/api/companies/${firmaId}`, { method: 'PUT', body: JSON.stringify({ name: 'Uebernommen' }) }],
      [`/api/companies/${firmaId}/contacts`, { method: 'POST', body: JSON.stringify({ name: 'Eindringling' }) }],
    ]
    for (const [pfad, optionen] of versuche) {
      const antwort = await hole(pfad, tokenFremd, optionen)
      expect(antwort.status, `${optionen.method || 'GET'} ${pfad}`).toBe(403)
    }
  })

  it('listet die Firma nur bei denen auf, die dazugehören', async () => {
    const meine = await hole('/api/companies', tokenInhaber)
    expect(meine.daten.map((f: any) => f.id)).toContain(firmaId)
    const fremde = await hole('/api/companies', tokenFremd)
    expect(fremde.daten.map((f: any) => f.id)).not.toContain(firmaId)
  })

  it('führt das Adressbuch und archiviert, statt zu löschen', async () => {
    const angelegt = await hole(`/api/companies/${firmaId}/contacts`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({
        name: 'Sarah Müller', role: 'Regie', department: 'Regie',
        email: 'sarah@example.com', day_rate_cents: 45000,
      }),
    })
    expect(angelegt.status).toBe(200)
    const kontaktId = angelegt.daten.id

    const liste = await hole(`/api/companies/${firmaId}/contacts`, tokenInhaber)
    expect(liste.daten).toHaveLength(1)
    expect(liste.daten[0].day_rate_cents).toBe(45000)

    const treffer = await hole(`/api/companies/${firmaId}/contacts?q=regie`, tokenInhaber)
    expect(treffer.daten).toHaveLength(1)
    const daneben = await hole(`/api/companies/${firmaId}/contacts?q=kamera`, tokenInhaber)
    expect(daneben.daten).toHaveLength(0)

    await hole(`/api/companies/${firmaId}/contacts/${kontaktId}`, tokenInhaber, { method: 'DELETE' })
    const danach = await hole(`/api/companies/${firmaId}/contacts`, tokenInhaber)
    expect(danach.daten).toHaveLength(0)
    const zeile = await db.get('SELECT archived FROM company_contacts WHERE id = ?', [kontaktId])
    expect(zeile.archived).toBe(true)
  })

  it('weist eine unbrauchbare Adresse zurück', async () => {
    const antwort = await hole(`/api/companies/${firmaId}/contacts`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ name: 'Kaputt', email: 'keine-adresse' }),
    })
    expect(antwort.status).toBe(400)
  })

  it('übernimmt nur in Projekte derselben Firma und niemanden doppelt', async () => {
    const kontakt = await hole(`/api/companies/${firmaId}/contacts`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ name: 'Lars Weber', role: 'Aufnahmeleitung', email: 'lars@example.com' }),
    })
    const kontaktId = kontakt.daten.id

    const abgelehnt = await hole(`/api/companies/${firmaId}/contacts/import`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ project_id: projektId, contact_ids: [kontaktId] }),
    })
    expect(abgelehnt.status, 'Projekt gehoert noch zu keiner Firma').toBe(400)

    await db.run('UPDATE projects SET company_id = ? WHERE id = ?', [firmaId, projektId])

    const erster = await hole(`/api/companies/${firmaId}/contacts/import`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ project_id: projektId, contact_ids: [kontaktId] }),
    })
    expect(erster.daten.stab).toBe(1)

    const zweiter = await hole(`/api/companies/${firmaId}/contacts/import`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ project_id: projektId, contact_ids: [kontaktId] }),
    })
    expect(zweiter.daten.stab).toBe(0)
    expect(zweiter.daten.uebersprungen).toBe(1)

    const stab = await db.all('SELECT name, contact_id FROM crew WHERE project_id = ?', [projektId])
    expect(stab).toHaveLength(1)
    expect(stab[0].name).toBe('Lars Weber')
    expect(stab[0].contact_id).toBe(kontaktId)
  })

  it('öffnet über die Firmenzugehörigkeit kein fremdes Projekt', async () => {
    await db.run(
      "INSERT INTO company_members (company_id, user_id, role) VALUES (?, ?, 'mitarbeiter')",
      [firmaId, fremdeId]
    )
    const stammdaten = await hole(`/api/companies/${firmaId}/contacts`, tokenFremd)
    expect(stammdaten.status, 'Stammdaten der Firma sind offen').toBe(200)

    const insProjekt = await hole(`/api/companies/${firmaId}/contacts/import`, tokenFremd, {
      method: 'POST',
      body: JSON.stringify({ project_id: projektId, contact_ids: [1] }),
    })
    expect(insProjekt.status, 'das Projekt bleibt zu').toBe(403)

    const ausProjekt = await hole(`/api/companies/${firmaId}/contacts/from-project`, tokenFremd, {
      method: 'POST',
      body: JSON.stringify({ project_id: projektId }),
    })
    expect(ausProjekt.status, 'auch lesend bleibt es zu').toBe(403)
  })

  it('lässt Profil und Sätze nur von der Firmenleitung ändern', async () => {
    const profil = await hole(`/api/companies/${firmaId}`, tokenFremd, {
      method: 'PUT',
      body: JSON.stringify({ name: 'Umbenannt' }),
    })
    expect(profil.status).toBe(403)

    const satzVersuch = await hole(`/api/companies/${firmaId}/rates`, tokenFremd, {
      method: 'POST',
      body: JSON.stringify({ role: 'Kamera', day_rate_cents: 1 }),
    })
    expect(satzVersuch.status).toBe(403)

    const erlaubt = await hole(`/api/companies/${firmaId}/rates`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ role: 'Kamera', department: 'Kamera', day_rate_cents: 52000 }),
    })
    expect(erlaubt.status).toBe(200)

    const saetze = await hole(`/api/companies/${firmaId}/rates`, tokenFremd)
    expect(saetze.status, 'lesen darf die Mitarbeit').toBe(200)
    expect(saetze.daten).toHaveLength(1)
  })

  it('sammelt den Stab eines Projekts ein, ohne Doppelte anzulegen', async () => {
    await db.run(
      'INSERT INTO crew (project_id, name, role, department, email) VALUES (?, ?, ?, ?, ?)',
      [projektId, 'Felix Wagner', 'Ton', 'Ton', 'felix@example.com']
    )
    const erster = await hole(`/api/companies/${firmaId}/contacts/from-project`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ project_id: projektId }),
    })
    expect(erster.daten.uebernommen).toBe(1)

    const zweiter = await hole(`/api/companies/${firmaId}/contacts/from-project`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ project_id: projektId }),
    })
    expect(zweiter.daten.uebernommen).toBe(0)
  })

  it('beantwortet die Verfügbarkeit mit Terminen, nicht mit Projektinhalten', async () => {
    const kontakt = await db.get(
      "SELECT id FROM company_contacts WHERE company_id = ? AND name = 'Lars Weber'",
      [firmaId]
    )
    const tag = await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, ?)', [
      projektId, '2026-11-12',
    ])
    const dispo = await db.run('INSERT INTO call_sheets (shoot_day_id, general_call) VALUES (?, 420)', [tag.id])
    const person = await db.get('SELECT id FROM crew WHERE contact_id = ?', [kontakt.id])
    await db.run(
      'INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time) VALUES (?, ?, ?, 420)',
      [dispo.id, 'crew', person.id]
    )

    const antwort = await hole(`/api/companies/${firmaId}/contacts/${kontakt.id}/availability`, tokenInhaber)
    expect(antwort.status).toBe(200)
    expect(antwort.daten).toHaveLength(1)
    expect(String(antwort.daten[0].date)).toContain('2026-11-12')
    expect(antwort.daten[0].day_number).toBe(1)
    expect(Object.keys(antwort.daten[0]).sort()).toEqual(['date', 'day_number', 'project_id', 'title'])
  })

  it('gibt zu einem Eintrag einer fremden Firma nichts heraus', async () => {
    const andere = await hole('/api/companies', tokenFremd, {
      method: 'POST',
      body: JSON.stringify({ name: 'Andere Firma' }),
    })
    const andereId = andere.daten.id
    const kontakt = await db.get(
      "SELECT id FROM company_contacts WHERE company_id = ? AND name = 'Lars Weber'",
      [firmaId]
    )
    const antwort = await hole(`/api/companies/${andereId}/contacts/${kontakt.id}/availability`, tokenFremd)
    expect(antwort.status).toBe(404)
  })
})

describe('Rechnungen', () => {
  let firmaId = 0
  let kundeId = 0

  beforeAll(async () => {
    const firma = await hole('/api/companies', tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ name: 'Rechnungsfirma' }),
    })
    firmaId = firma.daten.id
    await db.run(
      "UPDATE companies SET tax_number = '123/456/789', address = 'Hauptstr. 1', zip = '44787', city = 'Bochum' WHERE id = ?",
      [firmaId]
    )
    const kunde = await hole(`/api/companies/${firmaId}/clients`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({
        name: 'Sender Nord', address: 'Sendeplatz 1', zip: '20095', city: 'Hamburg', vat_id: 'DE123456789',
      }),
    })
    kundeId = kunde.daten.id
  }, 60_000)

  /** Legt einen Entwurf mit einer Position an und gibt die Kennung zurück. */
  async function entwurfMitPosition(betragCents = 10000, leistung: string | null = '2026-10-01'): Promise<number> {
    const entwurf = await hole(`/api/companies/${firmaId}/invoices`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ client_id: kundeId, issue_date: '2026-10-08', service_from: leistung }),
    })
    const id = entwurf.daten.id
    await hole(`/api/companies/${firmaId}/invoices/${id}/items`, tokenInhaber, {
      method: 'PUT',
      body: JSON.stringify({
        items: [{ description: 'Pauschale', quantity_milli: 1000, unit: 'Pauschale', unit_price_cents: betragCents, tax_percent: 19 }],
      }),
    })
    return id
  }

  it('schreibt ohne Leistungsdatum nicht fest (§ 14 Abs. 4 Nr. 6 UStG)', async () => {
    // Testbericht SALZWIND: Entwurf ohne "Leistung von" bekam Nummer 2026-0001
    const id = await entwurfMitPosition(10000, null)
    const antwort = await hole(`/api/companies/${firmaId}/invoices/${id}/issue`, tokenInhaber, { method: 'POST' })
    expect(antwort.status).toBe(400)
    expect(antwort.fehler).toContain('Leistungsdatum')
    const gelesen = await hole(`/api/companies/${firmaId}/invoices/${id}`, tokenInhaber)
    expect(gelesen.daten.status).toBe('entwurf')
    expect(gelesen.daten.number ?? '').toBe('')
  })

  it('legt einen Entwurf ohne Nummer an und rechnet die Fälligkeit', async () => {
    const entwurf = await hole(`/api/companies/${firmaId}/invoices`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ client_id: kundeId, issue_date: '2026-10-08' }),
    })
    expect(entwurf.status).toBe(200)
    const gelesen = await hole(`/api/companies/${firmaId}/invoices/${entwurf.daten.id}`, tokenInhaber)
    expect(gelesen.daten.number).toBe('')
    expect(gelesen.daten.status).toBe('entwurf')
    expect(String(gelesen.daten.due_date)).toContain('2026-10-22')
  })

  it('schreibt ohne Position nicht fest', async () => {
    const entwurf = await hole(`/api/companies/${firmaId}/invoices`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ client_id: kundeId, issue_date: '2026-10-08' }),
    })
    const versuch = await hole(`/api/companies/${firmaId}/invoices/${entwurf.daten.id}/issue`, tokenInhaber, {
      method: 'POST',
    })
    expect(versuch.status).toBe(400)
    expect(versuch.fehler).toContain('Position')
  })

  it('schreibt ohne Auftraggeber nicht fest', async () => {
    const entwurf = await hole(`/api/companies/${firmaId}/invoices`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ issue_date: '2026-10-08' }),
    })
    await hole(`/api/companies/${firmaId}/invoices/${entwurf.daten.id}/items`, tokenInhaber, {
      method: 'PUT',
      body: JSON.stringify({ items: [{ description: 'x', quantity_milli: 1000, unit_price_cents: 100, tax_percent: 19 }] }),
    })
    const versuch = await hole(`/api/companies/${firmaId}/invoices/${entwurf.daten.id}/issue`, tokenInhaber, {
      method: 'POST',
    })
    expect(versuch.status).toBe(400)
    expect(versuch.fehler).toContain('Auftraggeber')
  })

  it('rechnet die Summen aus den Positionen', async () => {
    const entwurf = await hole(`/api/companies/${firmaId}/invoices`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ client_id: kundeId, issue_date: '2026-10-08' }),
    })
    const mit = await hole(`/api/companies/${firmaId}/invoices/${entwurf.daten.id}/items`, tokenInhaber, {
      method: 'PUT',
      body: JSON.stringify({
        items: [
          { description: 'Drehtag Kamera', quantity_milli: 2000, unit: 'Tag', unit_price_cents: 50000, tax_percent: 19 },
          { description: 'Fahrtkosten', quantity_milli: 1000, unit: 'Pauschale', unit_price_cents: 10000, tax_percent: 19 },
        ],
      }),
    })
    expect(mit.daten.net_cents).toBe(110000)
    expect(mit.daten.tax_cents).toBe(20900)
    expect(mit.daten.gross_cents).toBe(130900)
  })

  it('vergibt fortlaufende Nummern', async () => {
    const nummern: string[] = []
    for (let i = 0; i < 3; i++) {
      const id = await entwurfMitPosition()
      const fest = await hole(`/api/companies/${firmaId}/invoices/${id}/issue`, tokenInhaber, { method: 'POST' })
      expect(fest.status).toBe(200)
      nummern.push(fest.daten.number)
    }
    expect(nummern).toEqual(['2026-0001', '2026-0002', '2026-0003'])
  })

  it('vergibt auch bei gleichzeitigen Anfragen keine Nummer doppelt', async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => entwurfMitPosition(5000)))
    const ergebnisse = await Promise.all(
      ids.map((id) => hole(`/api/companies/${firmaId}/invoices/${id}/issue`, tokenInhaber, { method: 'POST' }))
    )
    const nummern = ergebnisse.map((e) => e.daten?.number)
    expect(nummern.every(Boolean), `Antworten: ${JSON.stringify(ergebnisse.map(e => e.fehler))}`).toBe(true)
    expect(new Set(nummern).size, `Nummern: ${nummern.join(', ')}`).toBe(5)
  })

  it('ändert eine festgeschriebene Rechnung nicht mehr', async () => {
    const rechnung = await db.get(
      "SELECT id FROM invoices WHERE company_id = ? AND status = 'versendet' ORDER BY id LIMIT 1",
      [firmaId]
    )
    const kopf = await hole(`/api/companies/${firmaId}/invoices/${rechnung.id}`, tokenInhaber, {
      method: 'PUT',
      body: JSON.stringify({ intro: 'nachtraeglich' }),
    })
    expect(kopf.status).toBe(400)

    const posten = await hole(`/api/companies/${firmaId}/invoices/${rechnung.id}/items`, tokenInhaber, {
      method: 'PUT',
      body: JSON.stringify({ items: [] }),
    })
    expect(posten.status).toBe(400)

    const geloescht = await hole(`/api/companies/${firmaId}/invoices/${rechnung.id}`, tokenInhaber, { method: 'DELETE' })
    expect(geloescht.status).toBe(400)
  })

  it('erfasst Teilzahlung und Restzahlung', async () => {
    const rechnung = await db.get(
      "SELECT id FROM invoices WHERE company_id = ? AND status = 'versendet' ORDER BY id LIMIT 1",
      [firmaId]
    )
    const teil = await hole(`/api/companies/${firmaId}/invoices/${rechnung.id}/payment`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ amount_cents: 1000 }),
    })
    expect(teil.daten.zahlungsstand).toBe('teilweise')
    expect(teil.daten.status).toBe('versendet')

    const rest = await hole(`/api/companies/${firmaId}/invoices/${rechnung.id}/payment`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({}),
    })
    expect(rest.daten.zahlungsstand).toBe('bezahlt')
    expect(rest.daten.status).toBe('bezahlt')
  })

  it('behält die Nummer beim Stornieren', async () => {
    const rechnung = await db.get(
      "SELECT id, number FROM invoices WHERE company_id = ? AND status = 'versendet' ORDER BY id DESC LIMIT 1",
      [firmaId]
    )
    const storniert = await hole(`/api/companies/${firmaId}/invoices/${rechnung.id}/cancel`, tokenInhaber, {
      method: 'POST',
    })
    expect(storniert.status).toBe(200)
    const danach = await db.get('SELECT number, status FROM invoices WHERE id = ?', [rechnung.id])
    expect(danach.number).toBe(rechnung.number)
    expect(danach.status).toBe('storniert')
  })

  it('zeigt die Rechnungen niemandem von aussen', async () => {
    const liste = await hole(`/api/companies/${firmaId}/invoices`, tokenFremd)
    expect(liste.status).toBe(403)
    const kunden = await hole(`/api/companies/${firmaId}/clients`, tokenFremd)
    expect(kunden.status).toBe(403)
  })

  it('weist ein Projekt zurück, das nicht zu dieser Firma gehört', async () => {
    const versuch = await hole(`/api/companies/${firmaId}/invoices`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ client_id: kundeId, project_id: projektId }),
    })
    expect(versuch.status).toBe(400)
  })

  it('wertet die Umsatzsteuer nach Sätzen aus', async () => {
    const bericht = await hole(
      `/api/companies/${firmaId}/invoices/report/vat?von=2026-01-01&bis=2026-12-31`,
      tokenInhaber
    )
    expect(bericht.status).toBe(200)
    expect(bericht.daten.anzahl).toBeGreaterThan(0)
    const satz19 = bericht.daten.nach_satz.find((z: any) => z.satz === 19)
    expect(satz19.steuer).toBe(Math.round((satz19.netto * 19) / 100))
  })

  it('gibt die Rechnung als HTML mit allen Pflichtangaben aus', async () => {
    const rechnung = await db.get(
      "SELECT id, number FROM invoices WHERE company_id = ? AND number <> '' ORDER BY id LIMIT 1",
      [firmaId]
    )
    const antwort = await fetch(`${basis}/api/companies/${firmaId}/invoices/${rechnung.id}/pdf?format=html`, {
      headers: { Authorization: `Bearer ${tokenInhaber}` },
    })
    expect(antwort.status).toBe(200)
    const html = await antwort.text()
    for (const pflicht of [
      rechnung.number,          // fortlaufende Nummer
      '123/456/789',            // Steuernummer der Firma
      'Sender Nord',            // Name des Auftraggebers
      'DE123456789',            // USt-IdNr. des Auftraggebers
      'Rechnungsdatum',
      'Nettobetrag',
      'Umsatzsteuer 19',
      'Gesamtbetrag',
    ]) {
      expect(html, `fehlt: ${pflicht}`).toContain(pflicht)
    }
  })

  it('zählt den Jahreswechsel neu', async () => {
    const entwurf = await hole(`/api/companies/${firmaId}/invoices`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ client_id: kundeId, issue_date: '2027-01-03', service_from: '2026-12-20' }),
    })
    await hole(`/api/companies/${firmaId}/invoices/${entwurf.daten.id}/items`, tokenInhaber, {
      method: 'PUT',
      body: JSON.stringify({ items: [{ description: 'Neues Jahr', quantity_milli: 1000, unit_price_cents: 10000, tax_percent: 19 }] }),
    })
    const fest = await hole(`/api/companies/${firmaId}/invoices/${entwurf.daten.id}/issue`, tokenInhaber, {
      method: 'POST',
    })
    expect(fest.daten.number).toBe('2027-0001')
  })
})


describe('Persönliche Einstellungen', () => {
  // Florian (03.11.2026): je Nutzer gespeichert und sicher voneinander getrennt
  it('trennt die Einstellungen zweier Konten', async () => {
    const anordnung = { kategorien: [{ id: 'planung', bereiche: ['drehplan', 'motive'] }], ausgeblendet: [] }
    expect((await hole('/api/einstellungen/arbeitsplatz:film', tokenInhaber, { method: 'PUT', body: JSON.stringify({ wert: anordnung }) })).status).toBe(200)
    expect((await hole('/api/einstellungen', tokenInhaber)).daten['arbeitsplatz:film']).toEqual(anordnung)
    // Die andere Person sieht nichts davon und überschreibt nur ihre eigene
    expect((await hole('/api/einstellungen', tokenFremd)).daten['arbeitsplatz:film']).toBeUndefined()
    await hole('/api/einstellungen/arbeitsplatz:film', tokenFremd, { method: 'PUT', body: JSON.stringify({ wert: { kategorien: [] } }) })
    expect((await hole('/api/einstellungen', tokenInhaber)).daten['arbeitsplatz:film']).toEqual(anordnung)
    expect((await hole('/api/einstellungen', tokenFremd)).daten['arbeitsplatz:film']).toEqual({ kategorien: [] })
    // Ohne Anmeldung nichts
    expect((await hole('/api/einstellungen', '')).status).toBe(401)
  })

  // AP DA6: Welche Kacheln das Dashboard zeigt, gilt je Konto
  it('trennt die Sicht des Dashboards zweier Konten', async () => {
    const pfad = '/api/einstellungen/seite:dashboard:sicht'
    expect((await hole(pfad, tokenInhaber, { method: 'PUT', body: JSON.stringify({ wert: { neues: false } }) })).status).toBe(200)
    expect((await hole('/api/einstellungen', tokenInhaber)).daten['seite:dashboard:sicht']).toEqual({ neues: false })
    expect((await hole('/api/einstellungen', tokenFremd)).daten['seite:dashboard:sicht']).toBeUndefined()
    await hole(pfad, tokenFremd, { method: 'PUT', body: JSON.stringify({ wert: { zutun: true } }) })
    expect((await hole('/api/einstellungen', tokenInhaber)).daten['seite:dashboard:sicht']).toEqual({ neues: false })
    expect((await hole('/api/einstellungen', tokenFremd)).daten['seite:dashboard:sicht']).toEqual({ zutun: true })
  })

  it('weist unbrauchbare Namen und zu große Werte ab und löscht auf Wunsch', async () => {
    expect((await hole('/api/einstellungen/Mit%20Leerzeichen', tokenInhaber, { method: 'PUT', body: JSON.stringify({ wert: 1 }) })).status).toBe(400)
    expect((await hole('/api/einstellungen/leer', tokenInhaber, { method: 'PUT', body: '{}' })).status).toBe(400)
    expect((await hole('/api/einstellungen/gross', tokenInhaber, { method: 'PUT', body: JSON.stringify({ wert: 'x'.repeat(40_000) }) })).status).toBe(413)
    await hole('/api/einstellungen/einfuehrungen', tokenInhaber, { method: 'PUT', body: JSON.stringify({ wert: { drehplan: true } }) })
    expect((await hole('/api/einstellungen/einfuehrungen', tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    expect((await hole('/api/einstellungen', tokenInhaber)).daten.einfuehrungen).toBeUndefined()
  })

  it('verschwindet mit dem Konto', async () => {
    const konto = await hole('/api/auth/register', '', {
      method: 'POST', body: JSON.stringify({ name: 'Geht', email: 'einstellung-weg@example.com', password: 'Einstellung-123' }),
    })
    await hole('/api/einstellungen/arbeitsplatz:film', konto.daten.token, { method: 'PUT', body: JSON.stringify({ wert: { kategorien: [] } }) })
    await hole('/api/auth/me', konto.daten.token, { method: 'DELETE', body: JSON.stringify({ password: 'Einstellung-123' }) })
    expect(await db.get('SELECT id FROM user_einstellungen WHERE user_id = ?', [konto.daten.user.id])).toBeUndefined()
  })
})

describe('Angebote nach dem Festschreiben', () => {
  // Bis zum 03.11.2026 bis zur Annahme änderbar, obwohl der Dialog beim
  // Festschreiben "lässt sich danach nicht mehr ändern" sagt.
  it('sperrt das Festgeschriebene und kopiert es als neuen Entwurf', async () => {
    const firma = (await hole('/api/companies', tokenInhaber, { method: 'POST', body: JSON.stringify({ name: 'Angebotsfirma' }) })).daten.id
    const kunde = (await hole(`/api/companies/${firma}/clients`, tokenInhaber, { method: 'POST', body: JSON.stringify({ name: 'Sender' }) })).daten.id
    const angebot = (await hole(`/api/companies/${firma}/quotes`, tokenInhaber, { method: 'POST', body: JSON.stringify({ client_id: kunde }) })).daten.id
    const posten = { items: [{ description: 'Drehtag', quantity_milli: 2000, unit: 'Tag', unit_price_cents: 90000, tax_percent: 19 }] }
    expect((await hole(`/api/companies/${firma}/quotes/${angebot}/items`, tokenInhaber, { method: 'PUT', body: JSON.stringify(posten) })).status).toBe(200)
    expect((await hole(`/api/companies/${firma}/quotes/${angebot}/issue`, tokenInhaber, { method: 'POST' })).status).toBe(200)

    expect((await hole(`/api/companies/${firma}/quotes/${angebot}/items`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ items: [] }) })).status).toBe(400)
    expect((await hole(`/api/companies/${firma}/quotes/${angebot}`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ intro: 'nachträglich' }) })).status).toBe(400)

    const kopie = await hole(`/api/companies/${firma}/quotes/${angebot}/kopie`, tokenInhaber, { method: 'POST' })
    expect(kopie.status).toBe(200)
    expect(kopie.daten).toMatchObject({ status: 'entwurf', number: '', client_id: kunde })
    expect(kopie.daten.items.map((p: any) => [p.description, p.quantity_milli, p.unit_price_cents])).toEqual([['Drehtag', 2000, 90000]])
    expect(Number(kopie.daten.net_cents)).toBe(180000)
    expect((await hole(`/api/companies/${firma}/quotes/${kopie.daten.id}/items`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ items: [] }) })).status).toBe(200)
  })
})

describe('Zweiter Faktor und Sitzungen', () => {
  let totpModul: typeof import('../lib/zweiterFaktor')
  let konto = { email: 'faktor@example.com', passwort: 'ein-langes-passwort-123' }
  let token = ''
  let schluessel = ''

  beforeAll(async () => {
    totpModul = await import('../lib/zweiterFaktor')
    const { hashPasswort } = await import('../lib/passwort')
    const hash = await hashPasswort(konto.passwort, 10)
    await db.run(
      "INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, 'user')",
      [konto.email, hash, 'Faktor Test']
    )
  }, 60_000)

  /** Anmeldung ohne Token - gibt die ganze Antwort zurück. */
  async function melde(code?: string) {
    const antwort = await fetch(`${basis}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: konto.email, password: konto.passwort, code }),
    })
    const rumpf: any = await antwort.json().catch(() => null)
    return { status: antwort.status, daten: rumpf?.data, fehler: rumpf?.error }
  }

  it('meldet ohne zweiten Faktor wie bisher an', async () => {
    const ergebnis = await melde()
    expect(ergebnis.status).toBe(200)
    expect(ergebnis.daten.token).toBeTruthy()
    token = ergebnis.daten.token
  })

  it('legt bei der Anmeldung eine Sitzung an', async () => {
    const sitzungen = await hole('/api/auth/sessions', token)
    expect(sitzungen.status).toBe(200)
    expect(sitzungen.daten.length).toBeGreaterThan(0)
    expect(sitzungen.daten.some((s: any) => s.diese)).toBe(true)
  })

  it('richtet den zweiten Faktor ein, aber erst der Code schaltet ihn scharf', async () => {
    const einrichtung = await hole('/api/auth/2fa/setup', token, { method: 'POST' })
    expect(einrichtung.status).toBe(200)
    schluessel = einrichtung.daten.schluessel
    expect(einrichtung.daten.url).toContain('otpauth://totp/')

    const stand = await hole('/api/auth/2fa', token)
    expect(stand.daten.eingerichtet).toBe(true)
    expect(stand.daten.aktiv, 'ohne Bestaetigung nicht scharf').toBe(false)

    // Anmeldung geht weiterhin ohne Code
    expect((await melde()).status).toBe(200)
  })

  it('weist einen falschen Code bei der Bestätigung zurück', async () => {
    const versuch = await hole('/api/auth/2fa/confirm', token, {
      method: 'POST',
      body: JSON.stringify({ code: '000000' }),
    })
    // Eins zu einer Million, dass 000000 gerade stimmt - dann waere der Test
    // zu Recht rot und beim naechsten Lauf wieder gruen.
    expect(versuch.status).toBe(400)
  })

  /**
   * Ein Code gilt nur einmal. Statt 30 Sekunden auf das nächste Zeitfenster
   * zu warten, vergisst der Test das zuletzt verwendete.
   */
  const neuesFenster = () => db.run('UPDATE user_totp SET last_step = NULL')

  it('schaltet mit richtigem Code scharf und gibt Wiederherstellungscodes aus', async () => {
    const code = totpModul.totp(schluessel)
    const bestaetigt = await hole('/api/auth/2fa/confirm', token, {
      method: 'POST',
      body: JSON.stringify({ code }),
    })
    expect(bestaetigt.status).toBe(200)
    expect(bestaetigt.daten.wiederherstellungscodes).toHaveLength(8)
    ;(globalThis as any).__codes = bestaetigt.daten.wiederherstellungscodes
    // Gespeichert ist nur die Ablageform, nicht der Code selbst.
    const zeile = await db.get('SELECT recovery_codes FROM user_totp WHERE recovery_codes LIKE ?', ['%scrypt$%'])
    for (const c of bestaetigt.daten.wiederherstellungscodes) {
      expect(zeile.recovery_codes).not.toContain(c)
      expect(zeile.recovery_codes).not.toContain(c.replace('-', ''))
    }
  })

  it('verlangt ab jetzt den Code bei der Anmeldung', async () => {
    const ohne = await melde()
    expect(ohne.status).toBe(401)
    expect(ohne.daten.zweiter_faktor).toBe(true)

    const falsch = await melde('123456')
    expect([400, 401]).toContain(falsch.status)

    await neuesFenster()
    const code = totpModul.totp(schluessel)
    const richtig = await melde(code)
    expect(richtig.status).toBe(200)
    expect(richtig.daten.token).toBeTruthy()
    token = richtig.daten.token

    // Derselbe Code ein zweites Mal: abgelehnt (RFC 6238, 5.2). Vorher galt
    // ein abgefangener Code rund 90 Sekunden lang beliebig oft.
    expect((await melde(code)).status).toBe(401)
  })

  it('nimmt einen Wiederherstellungscode an - und nur einmal', async () => {
    const codes: string[] = (globalThis as any).__codes
    const einer = codes[0]
    expect((await melde(einer)).status).toBe(200)
    expect((await melde(einer)).status, 'derselbe Code ein zweites Mal').toBe(401)

    const stand = await hole('/api/auth/2fa', token)
    expect(stand.daten.codes_uebrig).toBe(codes.length - 1)
  })

  it('hält den Anmeldeverlauf fest', async () => {
    const verlauf = await hole('/api/auth/login-events', token)
    expect(verlauf.status).toBe(200)
    expect(verlauf.daten.length).toBeGreaterThan(2)
    expect(verlauf.daten.some((e: any) => e.result === 'ok')).toBe(true)
    expect(verlauf.daten.some((e: any) => e.result !== 'ok'), 'auch Fehlversuche').toBe(true)
  })

  it('beendet eine Sitzung, und das Token gilt sofort nicht mehr', async () => {
    await neuesFenster()
    const zweite = await melde(totpModul.totp(schluessel))
    const zweitesToken = zweite.daten.token

    const sitzungen = await hole('/api/auth/sessions', token)
    const andere = sitzungen.daten.find((s: any) => !s.diese)
    expect(andere, 'es gibt eine zweite Sitzung').toBeTruthy()

    const beendet = await hole(`/api/auth/sessions/${andere.id}`, token, { method: 'DELETE' })
    expect(beendet.status).toBe(200)

    // Das Token der beendeten Sitzung ist sofort wertlos - irgendeines der
    // beiden muss es sein.
    const eins = await hole('/api/auth/sessions', zweitesToken)
    const zwei = await hole('/api/auth/sessions', token)
    expect([eins.status, zwei.status]).toContain(401)
  })

  it('schaltet den zweiten Faktor nur mit Passwort ab', async () => {
    await neuesFenster()
    const gueltig = await melde(totpModul.totp(schluessel))
    const frisch = gueltig.daten.token

    const ohne = await hole('/api/auth/2fa', frisch, {
      method: 'DELETE',
      body: JSON.stringify({ password: 'falsch' }),
    })
    expect(ohne.status).toBe(401)

    const mit = await hole('/api/auth/2fa', frisch, {
      method: 'DELETE',
      body: JSON.stringify({ password: konto.passwort }),
    })
    expect(mit.status).toBe(200)
    expect((await melde()).status, 'danach wieder ohne Code').toBe(200)
  })
})

describe('Tabellen ohne Spalte id', () => {
  /**
   * `db.run` haengt an jedes INSERT ohne RETURNING ein `RETURNING id` an.
   * Bei einer Tabelle mit zusammengesetztem Schluessel bricht das ab - zweimal
   * schon passiert (invoice_counters, user_totp). Dieser Test zaehlt die
   * betroffenen Tabellen auf, damit die naechste nicht erst in der Produktion
   * auffaellt.
   */
  it('nennt jede Tabelle, deren INSERT ein eigenes RETURNING braucht', async () => {
    const ohneId = await db.all(`
      SELECT t.table_name
        FROM information_schema.tables t
       WHERE t.table_schema = 'public'
         AND t.table_type = 'BASE TABLE'
         AND NOT EXISTS (
           SELECT 1 FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = t.table_name AND c.column_name = 'id'
         )
       ORDER BY t.table_name
    `)
    const namen = ohneId.map((z: any) => z.table_name)
    // Wer hier etwas ergaenzt, muss im Code ein eigenes RETURNING setzen.
    // wetter_vorhersagen (AP DA10): Schlüssel aus Punkt und Datum, RETURNING in services/wetter.ts
    expect(namen).toEqual(['creator_youtube_ignored', 'invoice_counters',
      'notification_settings', 'quote_counters', 'user_totp', 'wetter_vorhersagen'])
  })
})


describe('Papierkorb', () => {
  let papierkorb: typeof import('../lib/papierkorb')

  beforeAll(async () => {
    papierkorb = await import('../lib/papierkorb')
  })

  /** Loeschen, wie es die Middleware tut: erst sichern, dann entfernen. */
  async function loesche(tabelle: string, id: number) {
    await papierkorb.inDenPapierkorb(tabelle, id, { userId: nutzerId })
    await db.run(`DELETE FROM ${tabelle === 'cast' ? '"cast"' : tabelle} WHERE id = ?`, [id])
  }

  it('legt eine geloeschte Szene mit allen Feldern ab', async () => {
    const szene = await db.run(
      'INSERT INTO scenes (project_id, scene_number, title, int_ext, day_night) VALUES (?, ?, ?, ?, ?)',
      [projektId, '12', 'Am Fluss, Abend', 'EXT', 'NACHT']
    )
    await loesche('scenes', szene.id)

    expect(await db.get('SELECT id FROM scenes WHERE id = ?', [szene.id])).toBeUndefined()

    const liste = await papierkorb.inhalt(projektId)
    const eintrag = liste.find(e => e.row_id === szene.id)
    expect(eintrag, 'die Szene liegt im Papierkorb').toBeTruthy()
    expect(eintrag.bezeichnung).toBe('Szene')
    expect(eintrag.label).toBe('Am Fluss, Abend')
    ;(globalThis as any).__szene = szene.id
  })

  it('holt sie mit derselben Kennung zurueck', async () => {
    const szeneId = (globalThis as any).__szene
    const liste = await papierkorb.inhalt(projektId)
    const eintrag = liste.find(e => e.row_id === szeneId)

    const ergebnis = await papierkorb.ausDemPapierkorb(eintrag.id, projektId)
    expect(ergebnis.wiederhergestellt).toBe(true)

    // Dieselbe Kennung, damit alles, was auf sie zeigt, wieder passt.
    const wieder = await db.get('SELECT * FROM scenes WHERE id = ?', [szeneId]) as any
    expect(wieder).toBeTruthy()
    expect(wieder.title).toBe('Am Fluss, Abend')
    expect(wieder.int_ext).toBe('EXT')
    expect(wieder.day_night).toBe('NACHT')
    expect(wieder.scene_number).toBe('12')
  })

  it('zeigt den zurueckgeholten Eintrag nicht mehr', async () => {
    const liste = await papierkorb.inhalt(projektId)
    expect(liste.some(e => e.row_id === (globalThis as any).__szene)).toBe(false)
  })

  it('findet Budget- und Equipment-Posten ueber die Elternzeile im Projekt', async () => {
    // Beide Tabellen haben keine eigene project_id. Vorher lagen sie mit
    // project_id NULL im Papierkorb und tauchten in keinem Projekt auf.
    const fassung = await db.run('INSERT INTO budget_versions (project_id, name) VALUES (?, ?)', [projektId, 'Papierkorb'])
    const posten = await db.run(
      'INSERT INTO budget_lines (budget_version_id, category, description, quantity, unit_price_cents, total_cents) VALUES (?, ?, ?, ?, ?, ?)',
      [fassung.id, '1000 - Stab', 'Kameraassistenz', 1, 25000, 25000])
    await db.run('UPDATE budget_versions SET total_cents = 25000 WHERE id = ?', [fassung.id])
    const liste = await db.run('INSERT INTO equipment_lists (project_id, name) VALUES (?, ?)', [projektId, 'Kamera'])
    const geraet = await db.run('INSERT INTO equipment_items (equipment_list_id, item) VALUES (?, ?)', [liste.id, 'Stativ'])

    await loesche('budget_lines', posten.id)
    await db.run('UPDATE budget_versions SET total_cents = 0 WHERE id = ?', [fassung.id])
    await loesche('equipment_items', geraet.id)

    const inhalt = await papierkorb.inhalt(projektId)
    const budget = inhalt.find(e => e.table_name === 'budget_lines' && e.row_id === posten.id)
    const equipment = inhalt.find(e => e.table_name === 'equipment_items' && e.row_id === geraet.id)
    expect(budget?.label).toBe('Kameraassistenz')
    expect(equipment?.label).toBe('Stativ')

    // Zurueckgeholt zaehlt die Position wieder zur Summe der Fassung
    expect((await papierkorb.ausDemPapierkorb(budget.id, projektId)).wiederhergestellt).toBe(true)
    const summe = await db.get('SELECT total_cents FROM budget_versions WHERE id = ?', [fassung.id]) as any
    expect(Number(summe.total_cents)).toBe(25000)
  })

  it('holt nichts zweimal zurueck', async () => {
    const szene = await db.run(
      'INSERT INTO scenes (project_id, scene_number, title) VALUES (?, ?, ?)',
      [projektId, '13', 'Zweimal']
    )
    await loesche('scenes', szene.id)
    const eintrag = (await papierkorb.inhalt(projektId)).find(e => e.row_id === szene.id)

    expect((await papierkorb.ausDemPapierkorb(eintrag.id, projektId)).wiederhergestellt).toBe(true)
    const zweiter = await papierkorb.ausDemPapierkorb(eintrag.id, projektId)
    expect(zweiter.wiederhergestellt).toBe(false)
  })

  it('haelt die Papierkoerbe zweier Projekte auseinander', async () => {
    const fremdesProjekt = await db.run(
      'INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Fremd', fremdeId])
    const szene = await db.run(
      'INSERT INTO scenes (project_id, scene_number, title) VALUES (?, ?, ?)',
      [fremdesProjekt.id, '1', 'Geheim'])
    await loesche('scenes', szene.id)

    const eigener = await papierkorb.inhalt(projektId)
    expect(eigener.some(e => e.label === 'Geheim')).toBe(false)
    const anderer = await papierkorb.inhalt(fremdesProjekt.id)
    expect(anderer.some(e => e.label === 'Geheim')).toBe(true)
  })

  it('sichert nichts, was nicht beobachtet wird', async () => {
    const vorher = await db.get('SELECT COUNT(*) AS c FROM deleted_items')
    expect(await papierkorb.inDenPapierkorb('invoices', 1, {})).toBeNull()
    const nachher = await db.get('SELECT COUNT(*) AS c FROM deleted_items')
    expect(Number(nachher.c)).toBe(Number(vorher.c))
  })

  it('meldet ehrlich, wenn es nichts zu sichern gibt', async () => {
    expect(await papierkorb.inDenPapierkorb('scenes', 999999, {})).toBeNull()
  })
})

describe('Suche', () => {
  /**
   * In SQLite war `LIKE` fuer ASCII unempfindlich gegenueber Gross- und
   * Kleinschreibung, in PostgreSQL ist es das nicht. Nach dem Umzug fand
   * "Jana" fuenfzig Treffer und "jana" keinen - gemessen an einer
   * Grossproduktion mit 896 Drehbuchbloecken.
   */
  it('findet unabhaengig von Gross- und Kleinschreibung', async () => {
    const projekt = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Suchprojekt', nutzerId])
    await db.run(
      'INSERT INTO scenes (project_id, scene_number, title, description) VALUES (?, ?, ?, ?)',
      [projekt.id, '1', 'Jana im Praesidium', 'Jana betritt das Polizeipraesidium']
    )
    await db.run(
      'INSERT INTO crew (project_id, name, role) VALUES (?, ?, ?)',
      [projekt.id, 'Mara Lindqvist', 'Szenenbild']
    )

    const treffer = async (wort: string) => {
      const zeilen = await db.all(
        `SELECT id FROM scenes WHERE project_id = ? AND (title ILIKE ? OR description ILIKE ?)`,
        [projekt.id, `%${wort}%`, `%${wort}%`]
      )
      return zeilen.length
    }

    expect(await treffer('Jana')).toBe(1)
    expect(await treffer('jana'), 'klein geschrieben').toBe(1)
    expect(await treffer('JANA'), 'gross geschrieben').toBe(1)
    expect(await treffer('praesidium'), 'mitten im Wort und klein').toBe(1)
    expect(await treffer('gibtsnicht')).toBe(0)

    // Zum Vergleich: so war es vorher
    const empfindlich = await db.all(
      `SELECT id FROM scenes WHERE project_id = ? AND title LIKE ?`,
      [projekt.id, '%jana%']
    )
    expect(empfindlich.length, 'LIKE bleibt empfindlich - deshalb ILIKE').toBe(0)
  })
})

describe('Drehplan laedt in zwei Abfragen', () => {
  /**
   * Vorher lief je Drehtag ein eigenes Laden, also zwei Abfragen pro Tag.
   * Gemessen an 45 Drehtagen: 1,95 Sekunden. Mit zwei Abfragen sind es
   * Millisekunden, und die Dauer waechst nicht mehr mit der Zahl der Tage.
   */
  it('ordnet jedem Tag seine Szenen zu und rechnet Achtel und Minuten', async () => {
    const { ladeDrehtageMitSzenen } = await import('../routes/drehplan')
    const projekt = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Drehplanprojekt', nutzerId])

    const motiv = await db.run('INSERT INTO locations (project_id, name) VALUES (?, ?)', [projekt.id, 'Wohnkueche'])
    const szenen: number[] = []
    for (const [nummer, achtel, minuten] of [['1', 4, 30], ['2', 8, 60], ['3', 2, 15]] as Array<[string, number, number]>) {
      const s = await db.run(
        'INSERT INTO scenes (project_id, scene_number, title, eighths, estimated_minutes, location_id) VALUES (?, ?, ?, ?, ?, ?)',
        [projekt.id, nummer, `Szene ${nummer}`, achtel, minuten, motiv.id]
      )
      szenen.push(s.id)
    }

    const tag1 = await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, ?)', [projekt.id, '2026-11-02'])
    const tag2 = await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 2, ?)', [projekt.id, '2026-11-03'])
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [tag1.id, szenen[0]])
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 1)', [tag1.id, szenen[1]])
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [tag2.id, szenen[2]])

    const tage = await ladeDrehtageMitSzenen(projekt.id)
    expect(tage).toHaveLength(2)

    expect(tage[0].scenes).toHaveLength(2)
    expect(tage[0].total_eighths).toBe(12)
    expect(tage[0].estimated_minutes).toBe(90)
    expect(tage[0].scenes[0].location_name).toBe('Wohnkueche')

    expect(tage[1].scenes).toHaveLength(1)
    expect(tage[1].total_eighths).toBe(2)
  })

  it('gibt einen Tag ohne Szenen mit leerer Liste zurueck', async () => {
    const { ladeDrehtageMitSzenen } = await import('../routes/drehplan')
    const projekt = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Leerer Plan', nutzerId])
    await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, ?)', [projekt.id, '2026-11-05'])

    const tage = await ladeDrehtageMitSzenen(projekt.id)
    expect(tage).toHaveLength(1)
    expect(tage[0].scenes).toEqual([])
    expect(tage[0].total_eighths).toBe(0)
  })

  it('gibt bei einem Projekt ohne Drehtage eine leere Liste zurueck', async () => {
    const { ladeDrehtageMitSzenen } = await import('../routes/drehplan')
    const projekt = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Ohne Plan', nutzerId])
    expect(await ladeDrehtageMitSzenen(projekt.id)).toEqual([])
  })
})

describe('Abfragen zaehlen', () => {
  /**
   * Nicht die Laufzeit messen - die schwankt -, sondern die Zahl der
   * Abfragen. Genau daran lagen die drei Flaschenhaelse: eine Abfrage je
   * Zeile statt einer fuer alle.
   *
   * Gemessen an der Grossproduktion vor dem Umbau: Drehplan 1,95 s bei 45
   * Tagen, Arbeitszeiten-Export 2,9 s bei 2060 Zeilen, Honoraruebersicht
   * 1,3 s bei 135 Personen. Danach: 0,02 s, 0,06 s und 0,05 s.
   */
  async function zaehleAbfragen<T>(lauf: () => Promise<T>): Promise<{ ergebnis: T; abfragen: number }> {
    const modul = await import('../db')
    const echtesAll = modul.db.all.bind(modul.db)
    const echtesGet = modul.db.get.bind(modul.db)
    let abfragen = 0
    ;(modul.db as any).all = (...args: any[]) => { abfragen++; return (echtesAll as any)(...args) }
    ;(modul.db as any).get = (...args: any[]) => { abfragen++; return (echtesGet as any)(...args) }
    try {
      const ergebnis = await lauf()
      return { ergebnis, abfragen }
    } finally {
      ;(modul.db as any).all = echtesAll
      ;(modul.db as any).get = echtesGet
    }
  }

  it('laedt den Drehplan mit zwei Abfragen, egal wie viele Tage', async () => {
    const { ladeDrehtageMitSzenen } = await import('../routes/drehplan')
    const projekt = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Viele Tage', nutzerId])

    // Je Tag eine eigene Szene: Eine Szene gehoert immer nur zu einem Drehtag,
    // dafuer sorgt eine eindeutige Bedingung in der Datenbank.
    for (let tag = 1; tag <= 30; tag++) {
      const szene = await db.run(
        'INSERT INTO scenes (project_id, scene_number, title, eighths) VALUES (?, ?, ?, 4)',
        [projekt.id, String(tag), `Szene ${tag}`]
      )
      const d = await db.run(
        'INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, ?, ?)',
        [projekt.id, tag, `2026-11-${String(tag).padStart(2, '0')}`]
      )
      await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [d.id, szene.id])
    }

    const { ergebnis, abfragen } = await zaehleAbfragen(() => ladeDrehtageMitSzenen(projekt.id))
    expect(ergebnis).toHaveLength(30)
    expect(abfragen, 'eine Abfrage fuer die Tage, eine fuer die Szenen').toBe(2)
  })

  it('zaehlt auch bei einem leeren Plan nicht mehr als noetig', async () => {
    const { ladeDrehtageMitSzenen } = await import('../routes/drehplan')
    const projekt = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Leer', nutzerId])
    const { abfragen } = await zaehleAbfragen(() => ladeDrehtageMitSzenen(projekt.id))
    expect(abfragen, 'ohne Tage braucht es die zweite Abfrage nicht').toBe(1)
  })
})

/**
 * Die Protokollsuche.
 *
 * Das Protokoll lieferte vorher die letzten 200 Zeilen und sonst nichts. Bei
 * einer Produktion mit taeglichen Aenderungen sind 200 Zeilen zwei Tage - was
 * davor passiert ist, war von aussen nicht erreichbar, obwohl es in der
 * Datenbank stand.
 *
 * Geprueft wird hier die Einschraenkung selbst, nicht die Route: Sie ist der
 * Teil, der falsch sein kann, ohne dass es auffaellt - ein Filter, der
 * stillschweigend zu viel oder zu wenig findet, sieht in der Oberflaeche aus
 * wie eine korrekte Antwort.
 */
describe('Protokollsuche', () => {
  let projekt: any

  beforeAll(async () => {
    projekt = await db.run('INSERT INTO projects (title) VALUES (?)', ['Protokollprojekt'])
    const zeilen: Array<[string, string, string, string]> = [
      ['2026-09-01 08:00:00+00', 'Jana Berg', 'update', 'shoot_days'],
      ['2026-09-15 09:30:00+00', 'Jana Berg', 'create', 'scenes'],
      ['2026-10-01 10:00:00+00', 'Tom Klein', 'delete', 'scenes'],
      ['2026-10-12 23:30:00+00', 'Tom Klein', 'update', 'call_sheets'],
    ]
    for (const [wann, wer, was, wo] of zeilen) {
      await db.run(
        `INSERT INTO audit_log (project_id, user_name, action, entity_type, new_value, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [projekt.id, wer, was, wo, JSON.stringify({ title: `${was} in ${wo}` }), wann]
      )
    }
  })

  /**
   * Die Einschraenkung der Route selbst. Bis zum 03.11.2026 stand hier eine
   * nachgebaute Kopie - eine Aenderung an der Route waere dem Test entgangen.
   */
  const finde = async (q: Record<string, string>) => {
    const { einschraenkung } = await import('../routes/audit')
    const { sql, werte } = einschraenkung(projekt.id, q)
    return (await db.all(
      `SELECT * FROM audit_log WHERE ${sql} ORDER BY created_at DESC`,
      werte
    )) as any[]
  }

  it('findet ohne Filter alles aus dem Projekt', async () => {
    expect((await finde({})).length).toBe(4)
  })

  it('sucht Namen unabhaengig von Gross- und Kleinschreibung', async () => {
    // Der Grund fuer ILIKE: In PostgreSQL findet LIKE 'jana%' niemanden, der
    // Jana heisst. In SQLite fand es sie - deshalb fiel es lange nicht auf.
    expect((await finde({ nutzer: 'jana' })).length).toBe(2)
    expect((await finde({ nutzer: 'JANA' })).length).toBe(2)
  })

  it('grenzt den Tag in Berliner Zeit ab, nicht in der des Servers', async () => {
    // Der letzte Eintrag steht auf 23:30 Uhr UTC - in Berlin ist das 01:30 am
    // 13. Oktober. Er gehoert also **nicht** zum 12., und genau das ist der
    // Punkt: Ohne `AT TIME ZONE` entscheidet die Zeitzone der Datenbank-
    // sitzung darueber, und dieselbe Suche liefert lokal und beim Hoster
    // verschiedene Mengen.
    const bisZwoelfter = await finde({ von: '2026-10-01', bis: '2026-10-12' })
    expect(bisZwoelfter.map((z) => z.entity_type)).toEqual(['scenes'])

    const bisDreizehnter = await finde({ von: '2026-10-01', bis: '2026-10-13' })
    expect(bisDreizehnter.map((z) => z.entity_type)).toEqual(['call_sheets', 'scenes'])
  })

  it('nimmt den ersten Tag des Zeitraums ganz mit', async () => {
    // 00:00:00 als untere Grenze: Ein Eintrag um 08:00 Uhr am 1. September
    // muss bei von=2026-09-01 dabei sein.
    const treffer = await finde({ von: '2026-09-01', bis: '2026-09-01' })
    expect(treffer.map((z) => z.entity_type)).toEqual(['shoot_days'])
  })

  it('verknuepft mehrere Angaben mit UND', async () => {
    expect((await finde({ nutzer: 'Tom', aktion: 'update' })).length).toBe(1)
    expect((await finde({ nutzer: 'Tom', bereich: 'scenes' })).length).toBe(1)
    expect((await finde({ nutzer: 'Jana', aktion: 'delete' })).length).toBe(0)
  })

  it('zaehlt die Treffer unabhaengig von der Seitengrenze', async () => {
    const summe = (await db.get('SELECT COUNT(*) AS anzahl FROM audit_log WHERE project_id = ?', [projekt.id])) as any
    const seite = (await db.all(
      'SELECT * FROM audit_log WHERE project_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?',
      [projekt.id, 2, 2]
    )) as any[]
    // Die Oberflaeche zeigt "2 von 4" - die Gesamtzahl darf nicht die
    // Seitenlaenge sein.
    expect(Number(summe.anzahl)).toBe(4)
    expect(seite.length).toBe(2)
    expect(seite[0].entity_type).toBe('scenes')
  })
})

describe('Ablaufende Nachweise einer Firma', () => {
  // Gefunden mit src/scripts/zugriffsscan.ts: Die Route hatte nur requireAuth.
  // Jede angemeldete Person sah Dateinamen und Projekttitel jeder Firma.
  let firma = 0
  let tokenAussen = ''

  beforeAll(async () => {
    firma = (await db.run('INSERT INTO companies (name, owner_id) VALUES (?, ?)', ['Nachweis GmbH', nutzerId])).id
    const projekt = await db.run('INSERT INTO projects (title, owner_id, company_id) VALUES (?, ?, ?)', ['Nachtdreh', nutzerId, firma])
    await db.run(
      "INSERT INTO project_files (project_id, filename, title, content, bytes, valid_until) VALUES (?, 'genehmigung.pdf', 'Drehgenehmigung Hafen', ?, 4, CURRENT_DATE - 1)",
      [projekt.id, Buffer.from('test')]
    )
    const aussen = await db.run(
      "INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', 'Außenstehende', 'user')",
      ['aussen@example.com']
    )
    const { signToken } = await import('../middleware/auth')
    tokenAussen = signToken({ id: aussen.id, email: 'aussen@example.com', name: 'Außenstehende', role: 'user' })
  })

  it('zeigt der Inhaberin den abgelaufenen Nachweis', async () => {
    const antwort = await hole(`/api/companies/${firma}/dateien/fristen`, tokenInhaber)
    expect(antwort.status).toBe(200)
    expect(antwort.daten.abgelaufen).toBe(1)
    expect(antwort.daten.dateien[0].title).toBe('Drehgenehmigung Hafen')
  })

  it('verweigert ihn einer Person außerhalb der Firma', async () => {
    const antwort = await hole(`/api/companies/${firma}/dateien/fristen`, tokenAussen)
    expect(antwort.status).toBe(403)
    expect(antwort.daten ?? null).toBeNull()
  })
})

describe('Sperrzeiten nur für die eigene Besetzung', () => {
  // Gefunden mit dem schreibenden Teil von src/scripts/zugriffsscan.ts: Die
  // Route nahm jede castId an. Die Liste holt den Namen per JOIN dazu - so
  // landete der Name einer fremden Darstellerin im eigenen Projekt.
  it('lehnt eine Darstellerin aus einem fremden Projekt ab', async () => {
    const fremdesProjekt = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Geheimdreh', nutzerId])
    const darstellerin = await db.run('INSERT INTO "cast" (project_id, actor_name) VALUES (?, ?)', [fremdesProjekt.id, 'Geheime Hauptrolle'])
    const eigenes = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Eigener Dreh', fremdeId])

    const antwort = await hole(`/api/projects/${eigenes.id}/cast/${darstellerin.id}/blackout-dates`, tokenFremd, {
      method: 'POST',
      body: JSON.stringify({ start_date: '2026-11-01', end_date: '2026-11-02' }),
    })
    expect(antwort.status).toBe(404)

    const liste = await hole(`/api/projects/${eigenes.id}/blackout-dates`, tokenFremd)
    expect(JSON.stringify(liste.daten)).not.toContain('Geheime Hauptrolle')
  })

  it('nimmt die eigene Darstellerin an', async () => {
    const projekt = await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Mit Besetzung', nutzerId])
    const darstellerin = await db.run('INSERT INTO "cast" (project_id, actor_name) VALUES (?, ?)', [projekt.id, 'Lena Hoffmann'])
    const antwort = await hole(`/api/projects/${projekt.id}/cast/${darstellerin.id}/blackout-dates`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ start_date: '2026-11-01', end_date: '2026-11-02' }),
    })
    expect(antwort.status).toBe(201)
  })
})

describe('Sperrtage im Konfliktradar', () => {
  // Bis 03.11.2026 prüfte nur die Sperrtage-Seite, und nur über die Szenen
  // der Rolle. Der Radar - Seitenleiste, Hauptseite - schwieg.
  let projekt = 0
  beforeAll(async () => {
    projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Mit Sperrtagen', nutzerId])).id
    const figur = await db.run('INSERT INTO characters (project_id, name) VALUES (?, ?)', [projekt, 'Kommissarin'])
    const szene = await db.run('INSERT INTO scenes (project_id, scene_number) VALUES (?, ?)', [projekt, '1'])
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene.id, figur.id])
    const ueberRolle = await db.run('INSERT INTO "cast" (project_id, actor_name, character_id) VALUES (?, ?, ?)', [projekt, 'Jana Petersen', figur.id])
    const vonHand = await db.run('INSERT INTO "cast" (project_id, actor_name) VALUES (?, ?)', [projekt, 'Tom Berger'])
    const frei = await db.run('INSERT INTO "cast" (project_id, actor_name) VALUES (?, ?)', [projekt, 'Ohne Drehtag'])

    const tag = await db.run("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 1, '2026-12-01', 'Geplant')", [projekt])
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tag.id, szene.id])
    const dispo = await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [tag.id])
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id) VALUES (?, 'cast', ?)", [dispo.id, vonHand.id])
    // Ausgefallen: niemand wird gebraucht
    const ausgefallen = await db.run("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 2, '2026-12-02', 'Ausgefallen')", [projekt])
    const szene2 = await db.run('INSERT INTO scenes (project_id, scene_number) VALUES (?, ?)', [projekt, '2'])
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene2.id, figur.id])
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [ausgefallen.id, szene2.id])

    const sperre = 'INSERT INTO cast_blackout_dates (project_id, cast_id, start_date, end_date, reason) VALUES (?, ?, ?, ?, ?)'
    await db.run(sperre, [projekt, ueberRolle.id, '2026-11-30', '2026-12-02', 'Theaterpremiere'])
    await db.run(sperre, [projekt, vonHand.id, '2026-12-01', '', ''])
    await db.run(sperre, [projekt, frei.id, '2026-12-01', '2026-12-01', ''])
  })

  it('meldet Sperrtage über die Rolle und über die Dispo, sonst keine', async () => {
    const antwort = await hole(`/api/projects/${projekt}/conflicts`, tokenInhaber)
    expect(antwort.status).toBe(200)
    const sperrtage = antwort.daten.filter((k: any) => k.link === 'sperrtage')
    expect(sperrtage.map((k: any) => k.message).sort()).toEqual([
      'Jana Petersen ist am 01.12.2026 gesperrt',
      'Tom Berger ist am 01.12.2026 gesperrt',
    ])
    expect(sperrtage.every((k: any) => k.severity === 'error')).toBe(true)
    expect(sperrtage.find((k: any) => k.message.startsWith('Jana')).detail).toBe('Drehtag 1 - Theaterpremiere')
    expect(antwort.daten.some((k: any) => k.category === 'Prüfung')).toBe(false)
  })

  it('zeigt der Sperrtage-Seite dieselben Konflikte', async () => {
    const antwort = await hole(`/api/projects/${projekt}/blackout-dates/conflicts`, tokenInhaber)
    expect(antwort.status).toBe(200)
    expect(antwort.daten.map((k: any) => k.cast_name).sort()).toEqual(['Jana Petersen', 'Tom Berger'])
  })
})

describe('Abgedreht im Tagesbericht', () => {
  // Fund 264: Der Bericht führte eine eigene Liste, Hauptseite und
  // Szenenliste lasen den Haken an der Szene - abgehakt am Set, und der
  // Fortschritt des Projekts blieb stehen.
  it('setzt den Haken an der Szene und nimmt ihn nur weg, wenn kein Bericht sie mehr führt', async () => {
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Mit Bericht', nutzerId])).id
    const szene = (await db.run('INSERT INTO scenes (project_id, scene_number) VALUES (?, ?)', [projekt, '1'])).id
    const andere = (await db.run('INSERT INTO scenes (project_id, scene_number) VALUES (?, ?)', [projekt, '2'])).id
    const tag1 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2026-12-01')", [projekt])).id
    const tag2 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 2, '2026-12-02')", [projekt])).id
    const status = async (id: number) => (await db.get('SELECT shot_status FROM scenes WHERE id = ?', [id])).shot_status
    const bericht = (tag: number, fertig: number[]) => hole(`/api/shoot-days/${tag}/daily-report`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ scenes_completed: fertig, scenes_partial: [] }),
    })

    expect((await bericht(tag1, [szene])).status).toBe(200)
    expect(await status(szene)).toBe('abgedreht')
    expect(await status(andere)).not.toBe('abgedreht')

    // An Tag 2 ein zweites Mal abgedreht, an Tag 1 zurückgenommen: bleibt abgedreht
    await bericht(tag2, [szene])
    await bericht(tag1, [])
    expect(await status(szene)).toBe('abgedreht')

    // Kein Bericht führt sie mehr: wieder offen
    await bericht(tag2, [])
    expect(await status(szene)).toBe('offen')

    // Eine Szene eines anderen Projekts bleibt unberührt
    const fremd = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Fremd', fremdeId])).id
    const fremdeSzene = (await db.run('INSERT INTO scenes (project_id, scene_number) VALUES (?, ?)', [fremd, '9'])).id
    await bericht(tag1, [fremdeSzene])
    expect(await status(fremdeSzene)).not.toBe('abgedreht')
  })
})

describe('Verschickte Links zurückziehen', () => {
  // Vorher gab es keinen Weg zurück: Ein Vertrag an die falsche Adresse oder
  // ein überholter Text blieb über den Link für immer bestätigbar.
  let projekt = 0
  beforeAll(async () => {
    projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Links zurück', nutzerId])).id
  })

  it('Vertrag: zurückgezogen gilt der Link nicht mehr und lässt sich nicht neu schicken', async () => {
    const vertrag = await db.run(
      "INSERT INTO contracts (project_id, person_type, person_id, title, status, token) VALUES (?, 'cast', 1, 'Darstellervertrag', 'versendet', ?)",
      [projekt, 'v'.repeat(48)]
    )
    expect((await hole(`/api/vertrag/${'v'.repeat(48)}`, '')).status).toBe(200)
    const zurueck = await hole(`/api/projects/${projekt}/vertraege/${vertrag.id}/zurueckziehen`, tokenInhaber, { method: 'POST', body: '{}' })
    expect(zurueck.status).toBe(200)
    expect((await hole(`/api/vertrag/${'v'.repeat(48)}`, '')).status).toBe(404)
    const bestaetigen = await hole(`/api/vertrag/${'v'.repeat(48)}/bestaetigen`, '', { method: 'POST', body: JSON.stringify({ name: 'Zu spät' }) })
    expect(bestaetigen.status).toBe(404)
    const neu = await hole(`/api/projects/${projekt}/vertraege/${vertrag.id}/senden`, tokenInhaber, { method: 'POST', body: '{}' })
    expect(neu.status).toBe(400)
  })

  it('Vertrag: ein bestätigter bleibt, wie er ist', async () => {
    const vertrag = await db.run(
      "INSERT INTO contracts (project_id, person_type, person_id, title, status) VALUES (?, 'cast', 1, 'Bestätigt', 'bestaetigt')",
      [projekt]
    )
    const zurueck = await hole(`/api/projects/${projekt}/vertraege/${vertrag.id}/zurueckziehen`, tokenInhaber, { method: 'POST', body: '{}' })
    expect(zurueck.status).toBe(400)
    expect((await db.get('SELECT status FROM contracts WHERE id = ?', [vertrag.id])).status).toBe('bestaetigt')
  })

  it('Vertrag: Fremde können nicht zurückziehen', async () => {
    const vertrag = await db.run(
      "INSERT INTO contracts (project_id, person_type, person_id, title, status) VALUES (?, 'cast', 1, 'Fremd', 'versendet')",
      [projekt]
    )
    const zurueck = await hole(`/api/projects/${projekt}/vertraege/${vertrag.id}/zurueckziehen`, tokenFremd, { method: 'POST', body: '{}' })
    expect(zurueck.status).toBe(403)
  })

  it('Abnahme: zurückgezogen gilt der Link nicht mehr', async () => {
    const runde = await db.run(
      "INSERT INTO reviews (project_id, recipient_name, status, token) VALUES (?, 'Kundin', 'versendet', ?)",
      [projekt, 'a'.repeat(48)]
    )
    expect((await hole(`/api/abnahme/${'a'.repeat(48)}`, '')).status).toBe(200)
    const zurueck = await hole(`/api/projects/${projekt}/abnahmen/${runde.id}/zurueckziehen`, tokenInhaber, { method: 'POST', body: '{}' })
    expect(zurueck.status).toBe(200)
    expect((await hole(`/api/abnahme/${'a'.repeat(48)}`, '')).status).toBe(404)
    const entscheiden = await hole(`/api/abnahme/${'a'.repeat(48)}/entscheiden`, '', { method: 'POST', body: JSON.stringify({ name: 'X', abgenommen: true }) })
    expect(entscheiden.status).toBe(404)
  })

  it('Casting: Link weg nach Zurückziehen, fremde role_id wird nicht übernommen', async () => {
    const anfrage = await db.run(
      "INSERT INTO casting_requests (project_id, subject, status, token) VALUES (?, 'Hauptrolle', 'versendet', ?)",
      [projekt, 'c'.repeat(48)]
    )
    const rolle = await db.run("INSERT INTO casting_request_roles (request_id, role_name) VALUES (?, 'Lena')", [anfrage.id])
    const andere = await db.run("INSERT INTO casting_requests (project_id, subject) VALUES (?, 'Andere')", [projekt])
    const fremdeRolle = await db.run("INSERT INTO casting_request_roles (request_id, role_name) VALUES (?, 'Fremd')", [andere.id])

    const antwort = await hole(`/api/casting/${'c'.repeat(48)}/antwort`, '', {
      method: 'POST',
      body: JSON.stringify({ vorschlaege: [
        { role_id: rolle.id, actor_name: 'Passt' },
        { role_id: fremdeRolle.id, actor_name: 'Daneben' },
      ] }),
    })
    expect(antwort.status).toBe(200)
    const gespeichert = (await db.all('SELECT actor_name, role_id FROM casting_proposals WHERE request_id = ? ORDER BY id', [anfrage.id])) as any[]
    expect(gespeichert).toEqual([
      { actor_name: 'Passt', role_id: rolle.id },
      { actor_name: 'Daneben', role_id: null },
    ])

    const zurueck = await hole(`/api/projects/${projekt}/casting-anfragen/${anfrage.id}/zurueckziehen`, tokenInhaber, { method: 'POST', body: '{}' })
    expect(zurueck.status).toBe(200)
    expect((await hole(`/api/casting/${'c'.repeat(48)}`, '')).status).toBe(404)
  })
})

describe('Löschen nur im eigenen Projekt', () => {
  // Gemeldet vom Arbeiter in Runde 3: Diese Routen löschten per
  // `DELETE ... WHERE id = ?`. Wer in irgendeinem Projekt Mitglied war, konnte
  // über das eigene Projekt im Pfad Zeilen fremder Projekte löschen.
  const faelle: Array<[string, string]> = [
    ['camera-presets', 'camera_presets'], ['extras', 'extras'], ['insurances', 'insurances'],
    ['music-cues', 'music_cues'], ['post-phases', 'post_phases'], ['sticky-notes', 'sticky_notes'],
    ['vehicles', 'vehicles'], ['vfx', 'vfx_shots'], ['vertragsvorlagen', 'contract_templates'],
  ]
  let opferProjekt = 0
  let eigenesProjekt = 0
  beforeAll(async () => {
    opferProjekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Opfer', nutzerId])).id
    eigenesProjekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Täter', fremdeId])).id
  })

  for (const [pfad, tabelle] of faelle) {
    it(`${pfad}: fremde Zeile bleibt stehen, eigene lässt sich löschen`, async () => {
      const fremd = await db.run(`INSERT INTO ${tabelle} (project_id) VALUES (?)`, [opferProjekt])
      const quer = await hole(`/api/projects/${eigenesProjekt}/${pfad}/${fremd.id}`, tokenFremd, { method: 'DELETE' })
      expect(quer.status).not.toBe(200)
      expect(await db.get(`SELECT id FROM ${tabelle} WHERE id = ?`, [fremd.id])).toBeTruthy()

      const eigen = await db.run(`INSERT INTO ${tabelle} (project_id) VALUES (?)`, [eigenesProjekt])
      const weg = await hole(`/api/projects/${eigenesProjekt}/${pfad}/${eigen.id}`, tokenFremd, { method: 'DELETE' })
      expect(weg.status).toBe(200)
      expect(await db.get(`SELECT id FROM ${tabelle} WHERE id = ?`, [eigen.id])).toBeFalsy()
    })
  }
})

describe('Mahnung trägt die Anschrift', () => {
  // Gefunden mit src/scripts/pdfprobe.ts: Die Mahnung druckte nur Name und
  // Ansprechperson. Die Abfrage holte Straße, PLZ und Ort nicht ab - im
  // Fensterumschlag käme der Brief nicht an.
  it('liefert Straße, PLZ und Ort des Auftraggebers mit', async () => {
    const { OFFENE_RECHNUNGEN } = await import('../routes/mahnwesen')
    const firma = (await db.run('INSERT INTO companies (name, owner_id) VALUES (?, ?)', ['Mahn GmbH', nutzerId])).id
    const kunde = await db.run(
      "INSERT INTO company_clients (company_id, name, address, zip, city) VALUES (?, 'Stadtwerke', 'Königsstraße 12', '45879', 'Gelsenkirchen')",
      [firma]
    )
    await db.run("INSERT INTO invoices (company_id, client_id, number, status) VALUES (?, ?, 'M-1', 'versendet')", [firma, kunde.id])
    const zeile = (await db.get(OFFENE_RECHNUNGEN, [firma])) as any
    expect(zeile.address).toBe('Königsstraße 12')
    expect(zeile.zip).toBe('45879')
    expect(zeile.city).toBe('Gelsenkirchen')
  })
})

describe('Eine Zahlung zählt überall gleich', () => {
  // Die Rechnungsseite erfasste über POST .../payment nur paid_cents, ohne
  // Zeile in invoice_payments. Offene Posten und Mahnwesen rechnen aber mit
  // invoice_payments - die bezahlte Rechnung stand dort weiter offen und
  // wurde zur Mahnung vorgeschlagen. Die nächste Teilzahlung über die
  // Offene-Posten-Seite überschrieb paid_cents dann mit der eigenen Summe.
  let firma = 0
  let rechnung = 0
  beforeAll(async () => {
    firma = (await db.run('INSERT INTO companies (name, owner_id) VALUES (?, ?)', ['Zahl GmbH', nutzerId])).id
    const kunde = await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Kunde')", [firma])
    rechnung = (await db.run(
      "INSERT INTO invoices (company_id, client_id, number, status, gross_cents, net_cents, due_date) VALUES (?, ?, 'Z-1', 'versendet', 11900, 10000, CURRENT_DATE - 40)",
      [firma, kunde.id]
    )).id
  })

  it('der Knopf auf der Rechnung legt eine Zahlungszeile an', async () => {
    const antwort = await hole(`/api/companies/${firma}/invoices/${rechnung}/payment`, tokenInhaber, { method: 'POST', body: '{}' })
    expect(antwort.status).toBe(200)
    const zeilen = (await db.all('SELECT amount_cents FROM invoice_payments WHERE invoice_id = ?', [rechnung])) as any[]
    expect(zeilen.map((z) => Number(z.amount_cents))).toEqual([11900])
    const stand = (await db.get('SELECT paid_cents, status FROM invoices WHERE id = ?', [rechnung])) as any
    expect(Number(stand.paid_cents)).toBe(11900)
    expect(stand.status).toBe('bezahlt')
  })
})


describe('DATEV: Storno bucht zum eigenen Datum zurück', () => {
  // Vorher: Eine stornierte Rechnung stand nur noch als Habenbuchung zum
  // Rechnungsdatum im Export. Ein neuer Export des Rechnungsmonats zeigte
  // negativen Umsatz statt null, und im Monat des Stornos fehlte er ganz.
  let firma = 0
  beforeAll(async () => {
    firma = (await db.run(
      "INSERT INTO companies (name, owner_id, datev_berater, datev_mandant) VALUES ('Storno GmbH', ?, 1001, 1)",
      [nutzerId]
    )).id
    const kunde = await db.run("INSERT INTO company_clients (company_id, name, debitor_number) VALUES (?, 'Kunde', '10001')", [firma])
    const rechnung = await db.run(
      "INSERT INTO invoices (company_id, client_id, number, status, issue_date, tax_mode) VALUES (?, ?, 'S-1', 'versendet', '2026-09-15', 'regel')",
      [firma, kunde.id]
    )
    await db.run(
      'INSERT INTO invoice_items (invoice_id, quantity_milli, unit_price_cents, tax_percent) VALUES (?, 1000, 10000, 19)',
      [rechnung.id]
    )
    // Storniert im Oktober, über die echte Route
    const antwort = await hole(`/api/companies/${firma}/invoices/${rechnung.id}/cancel`, tokenInhaber, { method: 'POST', body: '{}' })
    expect(antwort.status).toBe(200)
    await db.run("UPDATE invoices SET cancelled_on = '2026-10-05' WHERE id = ?", [rechnung.id])
  })

  it('September: die Rechnung im Soll, wie damals gebucht', async () => {
    const { buchungenBauen } = await import('../routes/buchhaltung')
    const { buchungen } = await buchungenBauen(firma, '2026-09-01', '2026-09-30')
    expect(buchungen.map((b: any) => [b.sollHaben, b.betragCents, b.datum])).toEqual([['S', 11900, '2026-09-15']])
  })

  it('Oktober: der Storno im Haben, zum Datum des Stornos', async () => {
    const { buchungenBauen } = await import('../routes/buchhaltung')
    const { buchungen } = await buchungenBauen(firma, '2026-10-01', '2026-10-31')
    expect(buchungen.map((b: any) => [b.sollHaben, b.betragCents, b.datum])).toEqual([['H', 11900, '2026-10-05']])
  })
})

describe('Debitorennummer (AP B4)', () => {
  it('ohne Nummer nennt die Prüfung, wo sie hingehört; mit Nummer steht die Rechnung im Export', async () => {
    const firma = (await db.run(
      "INSERT INTO companies (name, owner_id, datev_berater, datev_mandant) VALUES ('Debitor GmbH', ?, 1001, 1)", [nutzerId])).id
    const kunde = await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Nordlicht')", [firma])
    const r = await db.run(
      "INSERT INTO invoices (company_id, client_id, number, status, issue_date, tax_mode) VALUES (?, ?, 'D-1', 'versendet', '2026-09-15', 'regel')",
      [firma, kunde.id])
    await db.run('INSERT INTO invoice_items (invoice_id, quantity_milli, unit_price_cents, tax_percent) VALUES (?, 1000, 10000, 19)', [r.id])
    const { buchungenBauen } = await import('../routes/buchhaltung')
    const ohne = await buchungenBauen(firma, '2026-09-01', '2026-09-30')
    expect(ohne.buchungen).toHaveLength(0)
    expect(ohne.fehlt).toContain('Debitorennummer für: Nordlicht - einzutragen unter Rechnungen, Reiter Auftraggeber')
    // Eintragen über die Route, die die Seite benutzt
    const antwort = await hole(`/api/companies/${firma}/clients/${kunde.id}`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ debitor_number: '10001' }) })
    expect(antwort.status).toBe(200)
    const mit = await buchungenBauen(firma, '2026-09-01', '2026-09-30')
    expect(mit.buchungen.map((b: any) => [b.konto, b.belegfeld1])).toEqual([['10001', 'D-1']])
  })
})

describe('Umsatzsteuer: Storno mindert im eigenen Monat', () => {
  it('September behält die Steuer, Oktober zieht sie ab', async () => {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('USt GmbH', ?)", [nutzerId])).id
    const kunde = await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Kunde')", [firma])
    const r = await db.run(
      "INSERT INTO invoices (company_id, client_id, number, status, issue_date, tax_mode, cancelled_on) VALUES (?, ?, 'U-1', 'storniert', '2026-09-15', 'regel', '2026-10-05')",
      [firma, kunde.id]
    )
    await db.run('INSERT INTO invoice_items (invoice_id, quantity_milli, unit_price_cents, tax_percent) VALUES (?, 1000, 10000, 19)', [r.id])
    const sept = await hole(`/api/companies/${firma}/invoices/report/vat?von=2026-09-01&bis=2026-09-30`, tokenInhaber)
    const okt = await hole(`/api/companies/${firma}/invoices/report/vat?von=2026-10-01&bis=2026-10-31`, tokenInhaber)
    const beide = await hole(`/api/companies/${firma}/invoices/report/vat?von=2026-09-01&bis=2026-10-31`, tokenInhaber)
    expect(sept.daten.steuer_cents).toBe(1900)
    expect(okt.daten.steuer_cents).toBe(-1900)
    expect(beide.daten.steuer_cents).toBe(0)
  })
})

describe('SQLite-Zeitangaben bedeuten in Postgres dasselbe', () => {
  // toPg machte aus datetime('now', '-7 days') ein NOW() - INTERVAL '-7 days',
  // also sieben Tage in der Zukunft. Die Admin-Statistik "neu in den letzten
  // sieben Tagen" zählte damit nie jemanden.
  it("datetime('now', '-7 days') liegt sieben Tage in der Vergangenheit", async () => {
    const { toPg } = await import('../db')
    const zeile = (await db.get(
      toPg("SELECT EXTRACT(EPOCH FROM (NOW() - (datetime('now', '-7 days')))) / 86400 AS tage")
    )) as any
    expect(Math.round(Number(zeile.tage))).toBe(7)
  })
})

describe('Drehbuch-Import gegen echte Datenbank', () => {
  const fountain = 'Title: Nachtfalter\n\nINT. WOHNKÜCHE - NACHT\n\nLena sitzt am Tisch.\n\nLENA\nHörst du das?\n\nEXT. HINTERHOF - NACHT\n\nEin Falter.\n'
  let projekt = 0
  beforeAll(async () => {
    projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Import', nutzerId])).id
  })

  it('legt genau die Szenen des Drehbuchs an, ohne Phantomszene', async () => {
    const antwort = await hole(`/api/projects/${projekt}/fdx-import`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ xml: fountain, filename: 'nachtfalter.fountain' }),
    })
    expect(antwort.status).toBe(200)
    const szenen = (await db.all('SELECT scene_number, title FROM scenes WHERE project_id = ? ORDER BY sort_order', [projekt])) as any[]
    expect(szenen).toEqual([{ scene_number: '1', title: 'WOHNKÜCHE' }, { scene_number: '2', title: 'HINTERHOF' }])
  })

  it('hinterlässt bei einem Abbruch mittendrin keine halben Szenen', async () => {
    const leer = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Abbruch', nutzerId])).id
    // Szenenkopf geht durch, der Absatz danach scheitert in Postgres am Nullbyte
    const antwort = await hole(`/api/projects/${leer}/fdx-import`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ xml: 'INT. FLUR - TAG\n\nText\u0000kaputt\n', filename: 'kaputt.txt' }),
    })
    expect(antwort.status).toBe(400)
    const anzahl = (await db.get('SELECT COUNT(*) AS c FROM scenes WHERE project_id = ?', [leer])) as any
    expect(Number(anzahl.c)).toBe(0)
  })

  it('fragt vor einem zweiten Import, statt still alles doppelt anzulegen', async () => {
    // Testbericht SALZWIND: 20 Szenen wurden ohne Rückfrage 40
    const ohne = await hole(`/api/projects/${projekt}/fdx-import`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ xml: fountain, filename: 'nochmal.fountain' }),
    })
    expect(ohne.status).toBe(409)
    expect(ohne.daten).toEqual({ vorhanden: 2, im_import: 2 })
    const anzahl = (await db.get('SELECT COUNT(*) AS c FROM scenes WHERE project_id = ?', [projekt])) as any
    expect(Number(anzahl.c)).toBe(2)
  })

  it('nummeriert einen gewollten zweiten Import weiter statt doppelt', async () => {
    const mit = await hole(`/api/projects/${projekt}/fdx-import`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ xml: fountain, filename: 'nochmal.fountain', anhaengen: true }),
    })
    expect(mit.status).toBe(200)
    const nummern = ((await db.all('SELECT scene_number FROM scenes WHERE project_id = ? ORDER BY sort_order', [projekt])) as any[])
      .map((z) => z.scene_number)
    expect(nummern).toEqual(['1', '2', '3', '4'])
  })

  it('übernimmt Nummern, INT./EXT. und Sonderzeichen aus Final Draft, ohne Titelseite als Szene', async () => {
    const leer = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Salzwind', nutzerId])).id
    const fdx = `<?xml version="1.0" encoding="UTF-8"?>
<FinalDraft DocumentType="Script" Version="5">
  <Content>
    <Paragraph Type="Transition"><Text>FADE IN:</Text></Paragraph>
    <Paragraph Number="13" Type="Scene Heading"><Text>EXT. DEICH - NACHT</Text></Paragraph>
    <Paragraph Type="Action"><Text>Johanna&#x27;s Lampe flackert. Wasser &amp; Wind.</Text></Paragraph>
    <Paragraph Type="Action"/>
    <Paragraph Number="13A" Type="Scene Heading"><Text>INT./EXT. LKW - NACHT</Text></Paragraph>
    <Paragraph Type="Character"><Text>JOHANNA</Text></Paragraph>
    <Paragraph Type="Dialogue"><Text>Fahr!</Text></Paragraph>
  </Content>
  <TitlePage><Content><Paragraph Type="Text"><Text>SALZWIND</Text></Paragraph></Content></TitlePage>
</FinalDraft>`
    const antwort = await hole(`/api/projects/${leer}/fdx-import`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ xml: fdx, filename: 'salzwind.fdx' }),
    })
    expect(antwort.status).toBe(200)
    expect(antwort.daten).toMatchObject({ scenes_created: 2, vorspann_uebersprungen: 1, nummern_uebernommen: 2 })
    const szenen = (await db.all('SELECT scene_number, int_ext, day_night, title FROM scenes WHERE project_id = ? ORDER BY sort_order', [leer])) as any[]
    expect(szenen).toEqual([
      { scene_number: '13', int_ext: 'EXT', day_night: 'NACHT', title: 'DEICH' },
      { scene_number: '13A', int_ext: 'INT/EXT', day_night: 'NACHT', title: 'LKW' },
    ])
    const text = (await db.all("SELECT content FROM screenplay_blocks WHERE project_id = ? AND block_type = 'action'", [leer])) as any[]
    expect(text.map((z) => z.content)).toEqual(["Johanna's Lampe flackert. Wasser & Wind."])
  })
})

describe('Auswertungen ohne Abfrage je Zeile', () => {
  async function zaehle(lauf: () => Promise<unknown>): Promise<number> {
    const modul = await import('../db')
    const echtesAll = modul.db.all.bind(modul.db)
    const echtesGet = modul.db.get.bind(modul.db)
    let abfragen = 0
    ;(modul.db as any).all = (...args: any[]) => { abfragen++; return (echtesAll as any)(...args) }
    ;(modul.db as any).get = (...args: any[]) => { abfragen++; return (echtesGet as any)(...args) }
    try { await lauf() } finally {
      ;(modul.db as any).all = echtesAll
      ;(modul.db as any).get = echtesGet
    }
    return abfragen
  }

  it('Umsatzsteuer: gleich viele Abfragen bei 5 und bei 40 Rechnungen', async () => {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Last GmbH', ?)", [nutzerId])).id
    const kunde = await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Kunde')", [firma])
    const anlegen = async (n: number) => {
      for (let i = 0; i < n; i++) {
        const r = await db.run(
          "INSERT INTO invoices (company_id, client_id, number, status, issue_date, tax_mode) VALUES (?, ?, ?, 'versendet', '2026-06-15', 'regel')",
          [firma, kunde.id, `L-${Math.random()}`]
        )
        await db.run('INSERT INTO invoice_items (invoice_id, quantity_milli, unit_price_cents, tax_percent) VALUES (?, 1000, 1000, 19)', [r.id])
      }
    }
    const pfad = `/api/companies/${firma}/invoices/report/vat?von=2026-06-01&bis=2026-06-30`
    await anlegen(5)
    const bei5 = await zaehle(() => hole(pfad, tokenInhaber))
    await anlegen(35)
    let antwort: any
    const bei40 = await zaehle(async () => { antwort = await hole(pfad, tokenInhaber) })
    expect(antwort.daten.anzahl).toBe(40)
    expect(antwort.daten.steuer_cents).toBe(40 * 190)
    expect(bei40).toBe(bei5)
  })
})

describe('Auswertung: Kosten wie im Kostenstand', () => {
  // Testbericht SALZWIND 09.11.2026: Belege erfasst, Rechnung festgeschrieben,
  // Auswertung "Kosten 0 €, Marge 100 %". Der Kostenstand speichert einen Beleg
  // ohne Datum, wenn das Feld leer bleibt - die Auswertung filterte nach Datum.
  // Und Umsatz zählte über die Rechnung, Kosten nur bei Projekten der Firma.
  it('zählt Belege ohne Datum und Projekte, die nur über die Rechnung zur Firma gehören', async () => {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Kosten GmbH', ?)", [nutzerId])).id
    const kunde = (await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Sender')", [firma])).id
    const projekt = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Ohne Firma', ?)", [nutzerId])).id
    const heute = new Date().toISOString().slice(0, 10)
    const rechnung = (await db.run(
      "INSERT INTO invoices (company_id, client_id, project_id, number, status, issue_date, tax_mode, net_cents) VALUES (?, ?, ?, ?, 'versendet', ?, 'regel', 100000)",
      [firma, kunde, projekt, `K-${Math.random()}`, heute]
    )).id
    expect(rechnung).toBeGreaterThan(0)
    const beleg = await hole(`/api/projects/${projekt}/expenses`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ description: 'Kamera', category: 'Equipment', amount_cents: 22190 }),
    })
    expect(beleg.status).toBe(201)

    const auswertung = await hole(`/api/companies/${firma}/auswertungen`, tokenInhaber)
    expect(auswertung.status).toBe(200)
    expect(auswertung.daten.kosten_cents).toBe(22190)
    const zeile = auswertung.daten.je_projekt.find((p: any) => Number(p.id) === projekt)
    expect(zeile.kosten_cents).toBe(22190)
    expect(zeile.marge_promille).toBe(778)
  })
})

describe('Kostenstand gegen die maßgebliche Kalkulation', () => {
  // Testbericht SALZWIND: Kalkulation gefüllt, aber als "Entwurf" -
  // Kostenstand "Kalkuliert 0,00 €" und "Überzogen".
  it('rechnet ohne aktive Fassung gegen die neueste und sagt, welche', async () => {
    const projekt = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Soll', ?)", [nutzerId])).id
    const alt = (await db.run("INSERT INTO budget_versions (project_id, name, created_at) VALUES (?, 'Erste', NOW() - interval '1 day')", [projekt])).id
    const neu = (await db.run("INSERT INTO budget_versions (project_id, name) VALUES (?, 'Zweite')", [projekt])).id
    await db.run("INSERT INTO budget_lines (budget_version_id, category, description, total_cents) VALUES (?, 'Equipment', 'alt', 100)", [alt])
    await db.run("INSERT INTO budget_lines (budget_version_id, category, description, total_cents) VALUES (?, 'Equipment', 'Kamera', 7418000)", [neu])
    const stand = await hole(`/api/projects/${projekt}/kostenstand`, tokenInhaber)
    expect(stand.status).toBe(200)
    expect(stand.daten.budget_version).toMatchObject({ id: neu, name: 'Zweite', status: 'Entwurf' })
    expect(stand.daten.totals.soll_cents).toBe(7418000)

    // Ist eine Fassung aktiv, zählt sie - auch wenn sie älter ist
    await db.run("UPDATE budget_versions SET status = 'Aktiv' WHERE id = ?", [alt])
    const aktiv = await hole(`/api/projects/${projekt}/kostenstand`, tokenInhaber)
    expect(aktiv.daten.budget_version.id).toBe(alt)
    expect(aktiv.daten.totals.soll_cents).toBe(100)
  })
})

describe('Konten, die es so nicht mehr gibt', () => {
  /**
   * Gemessen am 24.10.2026: Die Rolle kam 30 Tage lang aus dem Token. Ein
   * gelöschtes Admin-Konto kam mit seinem alten Token weiter in die
   * Verwaltung, ein herabgestuftes ebenso.
   */
  it('kommen mit ihrem alten Token nicht mehr in die Verwaltung', async () => {
    const { signToken } = await import('../middleware/auth')
    const anlegen = async (mail: string) => {
      const r = await db.run(
        "INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, 'admin')", [mail, mail]
      )
      return { id: r.id, token: signToken({ id: r.id, email: mail, name: mail, role: 'admin' }) }
    }
    const chefin = await anlegen('chefin@example.com')
    const zweite = await anlegen('zweite@example.com')

    expect((await hole('/api/admin/users', zweite.token)).status).toBe(200)

    const umstufen = await hole(`/api/admin/users/${zweite.id}/role`, chefin.token, {
      method: 'PUT', body: JSON.stringify({ role: 'user' }),
    })
    expect(umstufen.status).toBe(200)
    expect((await hole('/api/admin/users', zweite.token)).status).toBe(403)

    expect((await hole(`/api/admin/users/${zweite.id}`, chefin.token, { method: 'DELETE' })).status).toBe(200)
    const danach = await hole('/api/admin/users', zweite.token)
    expect(danach.status).toBe(401)
    expect(danach.fehler).toBe('Dieses Konto gibt es nicht mehr')
  })

  it('verlieren ihre Anmeldung, wenn ein Admin das Passwort zurücksetzt', async () => {
    const { signToken } = await import('../middleware/auth')
    const admin = await db.run(
      "INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, 'admin')", ['reset-chef@example.com', 'Chef']
    )
    const chefToken = signToken({ id: admin.id, email: 'reset-chef@example.com', name: 'Chef', role: 'admin' })
    const konto = await hole('/api/auth/register', '', {
      method: 'POST',
      body: JSON.stringify({ name: 'Übernommen', email: 'uebernommen@example.com', password: 'Alt-Passwort-123' }),
    })
    expect(konto.status).toBe(201)
    const altesToken = konto.daten.token
    expect((await hole('/api/auth/me', altesToken)).status).toBe(200)

    const reset = await hole(`/api/admin/users/${konto.daten.user.id}/reset-password`, chefToken, {
      method: 'POST', body: JSON.stringify({ new_password: 'Neu-Passwort-456' }),
    })
    expect(reset.status).toBe(200)
    expect((await hole('/api/auth/me', altesToken)).status).toBe(401)
  })
})

describe('Projekte gelöschter Konten', () => {
  /**
   * Florian, 03.11.2026: nur 30 Tage behalten, bei erneuter Anmeldung mit
   * derselben Adresse zurückgeben. Vorher blieben sie nach einer
   * Admin-Löschung ohne Inhaber für immer stehen.
   */
  it('übergibt Teamprojekte, merkt Soloprojekte vor und gibt sie bei erneuter Anmeldung zurück', async () => {
    const { signToken } = await import('../middleware/auth')
    const chef = await db.run("INSERT INTO users (email, password_hash, name, role) VALUES ('konto-chef@example.com', 'x', 'Chef', 'admin')")
    const chefToken = signToken({ id: chef.id, email: 'konto-chef@example.com', name: 'Chef', role: 'admin' })
    const geht = await db.run("INSERT INTO users (email, password_hash, name, role) VALUES ('Geht@Example.com', 'x', 'Geht', 'user')")
    const bleibt = await db.run("INSERT INTO users (email, password_hash, name, role) VALUES ('bleibt@example.com', 'x', 'Bleibt', 'user')")
    const leser = await db.run("INSERT INTO users (email, password_hash, name, role) VALUES ('liest@example.com', 'x', 'Liest', 'user')")
    const solo = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Solo', geht.id])).id
    const team = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Team', geht.id])).id
    const nurLeser = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Nur Leser', geht.id])).id
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'read_only')", [team, leser.id])
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'producer')", [team, bleibt.id])
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'read_only')", [nurLeser, leser.id])

    const weg = await hole(`/api/admin/users/${geht.id}`, chefToken, { method: 'DELETE' })
    expect(weg.status).toBe(200)
    expect(weg.daten).toMatchObject({ uebergeben: 1, vorgemerkt: 2 })
    const stand = async (id: number) => db.get('SELECT owner_id, verwaist_seit, verwaist_email FROM projects WHERE id = ?', [id])
    expect((await stand(team)).owner_id).toBe(bleibt.id)
    expect(await stand(solo)).toMatchObject({ owner_id: null, verwaist_email: 'geht@example.com' })
    expect((await stand(nurLeser)).verwaist_seit).not.toBeNull()

    // Neu angemeldet mit derselben Adresse, anders geschrieben
    const neu = await hole('/api/auth/register', '', {
      method: 'POST', body: JSON.stringify({ name: 'Wieder da', email: 'geht@example.com', password: 'Wieder-da-12345' }),
    })
    expect(neu.status).toBe(201)
    expect(await stand(solo)).toMatchObject({ owner_id: neu.daten.user.id, verwaist_seit: null, verwaist_email: null })
    expect((await stand(nurLeser)).owner_id).toBe(neu.daten.user.id)
  })

  it('löscht vorgemerkte Projekte nach 30 Tagen, vorher nicht', async () => {
    const { raeumeVerwaisteProjekteAuf } = await import('../lib/kontoloeschung')
    const alt = (await db.run(
      "INSERT INTO projects (title, verwaist_seit, verwaist_email) VALUES ('Alt', NOW() - INTERVAL '31 days', 'alt@example.com')")).id
    const frisch = (await db.run(
      "INSERT INTO projects (title, verwaist_seit, verwaist_email) VALUES ('Frisch', NOW() - INTERVAL '29 days', 'frisch@example.com')")).id
    await raeumeVerwaisteProjekteAuf()
    expect(await db.get('SELECT id FROM projects WHERE id = ?', [alt])).toBeUndefined()
    expect(await db.get('SELECT id FROM projects WHERE id = ?', [frisch])).toBeTruthy()
  })

  it('löscht bei der Selbstlöschung Soloprojekte nicht sofort', async () => {
    const konto = await hole('/api/auth/register', '', {
      method: 'POST', body: JSON.stringify({ name: 'Selbst', email: 'selbst@example.com', password: 'Selbst-geht-123' }),
    })
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Eigenes', konto.daten.user.id])).id
    const weg = await hole('/api/auth/me', konto.daten.token, { method: 'DELETE', body: JSON.stringify({ password: 'Selbst-geht-123' }) })
    expect(weg.status).toBe(200)
    expect(await db.get('SELECT owner_id, verwaist_email FROM projects WHERE id = ?', [projekt]))
      .toEqual({ owner_id: null, verwaist_email: 'selbst@example.com' })
  })

  it('verlangt beim Registrieren mindestens 8 Zeichen', async () => {
    const versuch = (password: string, email: string) =>
      hole('/api/auth/register', '', { method: 'POST', body: JSON.stringify({ name: 'Kurz', email, password }) })
    expect((await versuch('1234567', 'sieben@example.com')).status).toBe(400)
    expect((await versuch('12345678', 'acht@example.com')).status).toBe(201)
  })

  it('macht das Konto aus ADMIN_EMAIL sofort und dauerhaft zum Admin', async () => {
    const vorher = process.env.ADMIN_EMAIL
    process.env.ADMIN_EMAIL = 'Dauer-Admin@example.com'
    try {
      const { signToken } = await import('../middleware/auth')
      const chef = await db.run("INSERT INTO users (email, password_hash, name, role) VALUES ('dauer-chef@example.com', 'x', 'Chef', 'admin')")
      const chefToken = signToken({ id: chef.id, email: 'dauer-chef@example.com', name: 'Chef', role: 'admin' })
      const konto = await hole('/api/auth/register', '', {
        method: 'POST', body: JSON.stringify({ name: 'Dauer', email: 'dauer-admin@example.com', password: 'Dauer-Admin-123' }),
      })
      expect(konto.daten.user.role).toBe('admin')
      const id = konto.daten.user.id
      expect((await hole(`/api/admin/users/${id}/role`, chefToken, { method: 'PUT', body: JSON.stringify({ role: 'user' }) })).status).toBe(400)
      expect((await hole(`/api/admin/users/${id}`, chefToken, { method: 'DELETE' })).status).toBe(400)
      expect((await db.get('SELECT role FROM users WHERE id = ?', [id])).role).toBe('admin')
    } finally {
      if (vorher === undefined) delete process.env.ADMIN_EMAIL
      else process.env.ADMIN_EMAIL = vorher
    }
  })

  it('kennt global nur Admin und Nutzer', async () => {
    const { signToken } = await import('../middleware/auth')
    const chef = await db.run("INSERT INTO users (email, password_hash, name, role) VALUES ('rollen-chef@example.com', 'x', 'Chef', 'admin')")
    const chefToken = signToken({ id: chef.id, email: 'rollen-chef@example.com', name: 'Chef', role: 'admin' })
    const jemand = await db.run("INSERT INTO users (email, password_hash, name, role) VALUES ('rolle@example.com', 'x', 'Rolle', 'user')")
    expect((await hole(`/api/admin/users/${jemand.id}/role`, chefToken, { method: 'PUT', body: JSON.stringify({ role: 'producer' }) })).status).toBe(400)
    expect((await hole(`/api/admin/users/${jemand.id}/role`, chefToken, { method: 'PUT', body: JSON.stringify({ role: 'admin' }) })).status).toBe(200)
  })
})

describe('Projekt-Guard: Pfad vor Body', () => {
  /**
   * Gemessen am 24.10.2026: Ein Konto ohne Zugang schickte
   * POST /scenes/{fremde Szene}/blocks mit der Nummer seines eigenen Projekts
   * im Body. Der Guard prüfte gegen das eigene Projekt, der Block landete im
   * fremden Drehbuch.
   */
  it('prüft gegen das Projekt des Eintrags im Pfad, nicht gegen den Body', async () => {
    const { extractProjectId } = await import('../middleware/projectAuth')
    const fremdesProjekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Fremd', fremdeId])).id
    const szene = (await db.run(
      "INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'Ziel')", [projektId]
    )).id

    expect(await extractProjectId('POST', `/scenes/${szene}/blocks`, { project_id: fremdesProjekt }))
      .toBe(projektId)
    // Ohne Eintrag im Pfad gilt der Body weiter - so legen Routen wie
    // POST /tasks ihre Einträge an.
    expect(await extractProjectId('POST', '/tasks', { project_id: fremdesProjekt })).toBe(fremdesProjekt)
  })
})

describe('Neustart', () => {
  /**
   * Gemessen am 24.10.2026: Bei jedem Start bekam jedes Projekt ohne Inhaber
   * das erste Konto als Inhaber. Ohne Inhaber sind die Projekte gelöschter
   * Konten - nach jedem Deploy gehörten sie still jemand anderem.
   */
  it('gibt Projekte gelöschter Konten niemand anderem', async () => {
    const modul = await import('../db')
    const verwaist = (await db.run(
      'INSERT INTO projects (title, owner_id, is_demo) VALUES (?, NULL, false)', ['Verwaist']
    )).id
    const demo = (await db.run(
      'INSERT INTO projects (title, owner_id, is_demo) VALUES (?, NULL, true)', ['Demo vom ersten Start']
    )).id

    await modul.initDatabase()

    const zeilen = await db.all('SELECT id, owner_id FROM projects WHERE id IN (?, ?)', [verwaist, demo])
    const inhaber = new Map(zeilen.map((z: any) => [z.id, z.owner_id]))
    expect(inhaber.get(verwaist)).toBeNull()
    // Auch das Demo-Projekt vom ersten Start bleibt ohne Inhaber - sonst
    // findet der Reseed es nicht wieder und legt ein weiteres an.
    expect(inhaber.get(demo)).toBeNull()
  }, 60_000)
})

describe('Testadressen im Versand', () => {
  /**
   * Gemessen am 24.10.2026: "Dispo versenden" im Demo-Projekt schrieb sieben
   * Adressen bei echten Mailanbietern an. Die Demo-Daten stehen jetzt unter
   * .test - und der Versand legt solche Adressen keinem Mailserver vor.
   */
  it('verbindet für eine Testadresse gar nicht erst mit dem Mailserver', async () => {
    // Port 1: Dort hört niemand. Versuchte der Versand es, stünde ein
    // Verbindungsfehler in der Zeile und sie wartete auf den nächsten Versuch.
    process.env.SMTP_HOST = '127.0.0.1'
    process.env.SMTP_PORT = '1'
    process.env.SMTP_USER = 'niemand'
    process.env.SMTP_PASS = 'niemand'
    mailversand.vergissTransport()
    try {
      await db.run("UPDATE email_outbox SET status = 'ohne_versand' WHERE status = 'wartet'")
      const [mail] = await mailversand.reiheEin({
        projectId: projektId,
        betreff: 'Dispo Demo',
        html: '<p>Hallo</p>',
        empfaenger: [{ email: 'felix.wagner@demo.test', name: 'Felix Wagner' }],
        anlass: 'dispo',
      })
      const lauf = await mailversand.sendeFaellige()
      expect(lauf.gesendet).toBe(0)
      const zeile = await db.get('SELECT status, last_error FROM email_outbox WHERE id = ?', [mail.id])
      expect(zeile.status).toBe('ohne_versand')
      expect(zeile.last_error).toContain('Testadresse')
    } finally {
      delete process.env.SMTP_HOST
      delete process.env.SMTP_PORT
      delete process.env.SMTP_USER
      delete process.env.SMTP_PASS
      mailversand.vergissTransport()
    }
  }, 30_000)
})

describe('Was anliegt', () => {
  /**
   * Gemessen am 24.10.2026: Kein unbeantworteter Vertrag kam je auf die
   * Liste (Zeitstempel als "Mon Oct 12" gelesen), Komparsen ohne Bewilligung
   * fehlten, jede Firma zählte die Passwort-Mails der ganzen Installation,
   * abgeschlossene Projekte meldeten ihre Genehmigungen als dringend, und ein
   * Mitarbeiter sah Rechnungen, die ihm die Rechnungsseite verweigert.
   */
  it('zeigt, was die Firma angeht, und nur das', async () => {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Anliegen GmbH', ?)", [nutzerId])).id
    const projekt = (await db.run(
      "INSERT INTO projects (title, owner_id, company_id) VALUES ('Laufend', ?, ?)", [nutzerId, firma]
    )).id
    const archiv = (await db.run(
      "INSERT INTO projects (title, owner_id, company_id, archived) VALUES ('Fertig', ?, ?, 1)", [nutzerId, firma]
    )).id
    await db.run(
      `INSERT INTO contracts (project_id, person_type, person_id, kind, title, body, status, token, sent_at)
       VALUES (?, 'crew', 0, 'crew', 'Kameravertrag', '', 'versendet', 'anliegen-vertrag', NOW() - INTERVAL '12 days')`,
      [projekt]
    )
    await db.run(
      "INSERT INTO extras (project_id, name, birthdate, permit_granted) VALUES (?, 'Mila', CURRENT_DATE - INTERVAL '11 years', false)",
      [projekt]
    )
    await db.run(
      `INSERT INTO project_files (project_id, kind, filename, content, title, valid_until)
       VALUES (?, 'genehmigung', 'g.pdf', decode('00', 'hex'), 'Alte Drehgenehmigung', CURRENT_DATE - 20)`,
      [archiv]
    )
    await db.run(
      "INSERT INTO email_outbox (project_id, subject, recipient_email, purpose, status) VALUES (NULL, 'Passwort', 'wer@demo.test', 'system', 'fehlgeschlagen')"
    )
    await db.run(
      `INSERT INTO invoices (company_id, number, kind, status, issue_date, due_date, gross_cents, paid_cents)
       VALUES (?, 'A-1', 'rechnung', 'versendet', CURRENT_DATE - 40, CURRENT_DATE - 26, 119000, 0)`,
      [firma]
    )
    await db.run("INSERT INTO company_members (company_id, user_id, role) VALUES (?, ?, 'mitarbeiter')", [firma, fremdeId])

    const inhaberin = await hole(`/api/companies/${firma}/anliegen`, tokenInhaber)
    expect(inhaberin.status).toBe(200)
    const punkte: any[] = inhaberin.daten.punkte
    const titel = punkte.map((p) => p.titel)
    expect(punkte.find((p) => p.art === 'vertrag')?.tage).toBe(12)
    expect(titel).toContain('Mila (Komparserie): Bewilligung fehlt')
    expect(titel).toContain('Rechnung A-1 überfällig')
    expect(punkte.some((p) => p.art === 'nachweis')).toBe(false)
    expect(punkte.some((p) => p.art === 'mail')).toBe(false)

    const mitarbeiter = await hole(`/api/companies/${firma}/anliegen`, tokenFremd)
    expect(mitarbeiter.status).toBe(200)
    expect(mitarbeiter.daten.punkte.some((p: any) => p.art === 'rechnung')).toBe(false)
  })
})

describe('Passwort und Sitzungen', () => {
  /**
   * Gemessen am 24.10.2026: Nach dem Zurücksetzen per Link galten alle alten
   * Anmeldungen weiter, nach dem Passwortwechsel die der anderen Geräte, und
   * das Token aus der Registrierung überstand beides. Der Rücksetz-Link stand
   * im Klartext in der Datenbank.
   */
  it('beendet Anmeldungen, wenn das Passwort neu ist', async () => {
    const adresse = 'sitzungen@demo.test'
    const melde = async (passwort: string) =>
      (await hole('/api/auth/login', '', { method: 'POST', body: JSON.stringify({ email: adresse, password: passwort }) })).daten.token
    const gilt = async (t: string) => (await hole('/api/auth/me', t)).status

    const registriert = await hole('/api/auth/register', '', {
      method: 'POST', body: JSON.stringify({ email: adresse, password: 'erstes-passwort', name: 'Sitzung' }),
    })
    expect(registriert.status).toBe(201)
    const ausRegistrierung = registriert.daten.token
    const hier = await melde('erstes-passwort')
    expect((await hole('/api/auth/sessions/revoke-others', hier, { method: 'POST' })).status).toBe(200)
    expect(await gilt(ausRegistrierung), 'Token der Registrierung nach "alle anderen abmelden"').toBe(401)

    const anderesGeraet = await melde('erstes-passwort')
    const wechsel = await hole('/api/auth/me/password', hier, {
      method: 'PUT', body: JSON.stringify({ current_password: 'erstes-passwort', new_password: 'zweites-passwort' }),
    })
    expect(wechsel.status).toBe(200)
    expect(await gilt(anderesGeraet), 'anderes Gerät nach dem Passwortwechsel').toBe(401)
    expect(await gilt(hier), 'dieses Gerät bleibt angemeldet').toBe(200)

    await hole('/api/auth/forgot-password', '', { method: 'POST', body: JSON.stringify({ email: adresse }) })
    const mail = await db.get('SELECT html FROM email_outbox WHERE recipient_email = ? ORDER BY id DESC LIMIT 1', [adresse])
    const link = String(mail.html).match(/reset-password\/([0-9a-f]+)/)![1]
    const gespeichert = await db.get(
      'SELECT token FROM password_reset_tokens t JOIN users u ON t.user_id = u.id WHERE u.email = ? ORDER BY t.id DESC LIMIT 1',
      [adresse]
    )
    expect(gespeichert.token, 'der Link steht nicht im Klartext in der Datenbank').not.toBe(link)

    const zurueck = await hole('/api/auth/reset-password', '', {
      method: 'POST', body: JSON.stringify({ token: link, password: 'drittes-passwort' }),
    })
    expect(zurueck.status).toBe(200)
    expect(await gilt(hier), 'nach dem Zurücksetzen ist jede Anmeldung beendet').toBe(401)
    const nochmal = await hole('/api/auth/reset-password', '', {
      method: 'POST', body: JSON.stringify({ token: link, password: 'viertes-passwort' }),
    })
    expect(nochmal.status).toBe(400)
  }, 60_000)
})

describe('Sicherung zurückspielen', () => {
  /**
   * Gemessen am 25.10.2026: Jedes Konto außer einem globalen Admin bekam beim
   * Zurückspielen 403 - requireMember hielt "import" für eine Projektnummer.
   * Für Admins übernahm es Verweise in fremde Firmen wörtlich und legte
   * Rechnungen als Doppel an.
   */
  it('lässt /projects/import durch, aber kein fremdes Projekt', async () => {
    const { requireMember } = await import('../middleware/projectAuth')
    const antwort = () => {
      const r: any = { code: 0 }
      r.status = (c: number) => { r.code = c; return r }
      r.json = () => r
      return r
    }
    const nutzer = { id: fremdeId, role: 'user' }
    let weiter = false
    await requireMember({ user: nutzer, params: { projectId: 'import' } } as any, antwort(), () => { weiter = true })
    expect(weiter).toBe(true)
    const fremd = antwort()
    weiter = false
    await requireMember({ user: nutzer, params: { projectId: String(projektId) } } as any, fremd, () => { weiter = true })
    expect(weiter).toBe(false)
    expect(fremd.code).toBe(403)
  })

  it('übernimmt keine Verweise in Firmen und keine Rechnungen', async () => {
    const { importiereInhalt } = await import('../lib/wiederherstellung')
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Fremde Firma', ?)", [fremdeId])).id
    const kontakt = (await db.run("INSERT INTO company_contacts (company_id, name) VALUES (?, 'Geheimer Kontakt')", [firma])).id
    const ziel = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Import-Ziel', ?)", [nutzerId])).id
    const bericht = await importiereInhalt({
      invoices: [{ id: 1, company_id: firma, number: 'DOPPEL-1', kind: 'rechnung', status: 'versendet' }],
      crew: [{ id: 1, name: 'Mit Kontakt', contact_id: kontakt }],
      contract_templates: [{ id: 1, company_id: firma, name: 'Vorlage', body: 'x' }],
    }, ziel, nutzerId)
    expect(bericht.uebernommen.invoices).toBeUndefined()
    expect(Number((await db.get("SELECT COUNT(*) AS c FROM invoices WHERE number = 'DOPPEL-1'")).c)).toBe(0)
    expect((await db.get('SELECT contact_id FROM crew WHERE project_id = ?', [ziel])).contact_id).toBeNull()
    expect((await db.get('SELECT company_id FROM contract_templates WHERE project_id = ?', [ziel])).company_id).toBeNull()
  })

  it('bildet Verweise auf die Kopie ab und lässt den Postausgang beim alten Projekt', async () => {
    const { importiereInhalt } = await import('../lib/wiederherstellung')
    const ziel = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Import-Ziel 2', ?)", [nutzerId])).id
    const bericht = await importiereInhalt({
      shoot_days: [{ id: 501, day_number: 1, date: '2026-11-02' }],
      email_groups: [{ id: 601, name: 'Drehtag 1', rule: 'drehtag', parameter: '501' }],
      email_group_members: [{ id: 1, group_id: 601, name: 'Ana', email: 'ana@demo.test' }],
      email_outbox: [{ id: 1, subject: 'Alt', recipient_email: 'wer@demo.test', status: 'wartet' }],
    }, ziel, nutzerId)
    expect(bericht.uebernommen.email_outbox).toBeUndefined()
    const tag = await db.get('SELECT id FROM shoot_days WHERE project_id = ?', [ziel])
    const gruppe = await db.get('SELECT id, parameter FROM email_groups WHERE project_id = ?', [ziel])
    expect(gruppe.parameter).toBe(String(tag.id))
    expect((await db.get('SELECT group_id FROM email_group_members WHERE project_id = ?', [ziel])).group_id).toBe(gruppe.id)
  })

  it('bildet Komparsen in Dispo und Vertrag auf die Kopie ab', async () => {
    // Seit Fund 119 stehen Komparsen in der Dispo (person_type 'extra')
    const { importiereInhalt } = await import('../lib/wiederherstellung')
    const ziel = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Import-Ziel Komparsen', ?)", [nutzerId])).id
    await importiereInhalt({
      shoot_days: [{ id: 901, day_number: 1, date: '2026-11-02' }],
      extras: [{ id: 902, name: 'Ida Probe' }],
      call_sheets: [{ id: 903, shoot_day_id: 901 }],
      call_sheet_entries: [{ id: 904, call_sheet_id: 903, person_type: 'extra', person_id: 902, call_time: 420 }],
      timesheets: [{ id: 905, shoot_day_id: 901, person_type: 'extra', person_id: 902 }],
    }, ziel, nutzerId)
    const komparse = await db.get('SELECT id FROM extras WHERE project_id = ?', [ziel])
    const dispo = await db.get(
      `SELECT e.person_id FROM call_sheet_entries e JOIN call_sheets s ON s.id = e.call_sheet_id
         JOIN shoot_days d ON d.id = s.shoot_day_id WHERE d.project_id = ?`, [ziel])
    expect(dispo.person_id).toBe(komparse.id)
    expect((await db.get('SELECT person_id FROM timesheets WHERE project_id = ?', [ziel])).person_id).toBe(komparse.id)
  })

  it('spielt Dateien mit ihrem Inhalt zurück und schreibt die Bildadresse um', async () => {
    const { importiereInhalt } = await import('../lib/wiederherstellung')
    const ziel = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Import-Ziel 3', ?)", [nutzerId])).id
    // So steht ein Buffer nach JSON.stringify in der Sicherung
    const inhalt = JSON.parse(JSON.stringify(Buffer.from('%PDF-1')))
    await importiereInhalt({
      project_files: [{ id: 701, kind: 'grundriss', filename: 'plan.png', mime: 'image/png', content: inhalt }],
      floorplans: [{ id: 801, name: 'Plan', image_url: '/api/projects/1/dateien/701/inhalt' }],
    }, ziel, nutzerId)
    const datei = await db.get('SELECT id, content FROM project_files WHERE project_id = ?', [ziel])
    expect(Buffer.from(datei.content).toString()).toBe('%PDF-1')
    const plan = await db.get('SELECT image_url FROM floorplans WHERE project_id = ?', [ziel])
    expect(plan.image_url).toBe(`/api/projects/${ziel}/dateien/${datei.id}/inhalt`)
  })
})

describe('Motivvertrag', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo='

  it('behält beim Speichern, was nicht mitkommt, und lässt sich unterschreiben', async () => {
    const motiv = (await db.run("INSERT INTO locations (project_id, name) VALUES (?, 'Hafen')", [projektId])).id
    const pfad = `/api/locations/${motiv}/release`
    await hole(pfad, tokenInhaber, { method: 'POST', body: JSON.stringify({ owner_name: 'Erna', owner_address: 'Hafenstr. 1', fee_cents: 50000 }) })
    // So speichert die Oberfläche: nur der Name
    const gespeichert = await hole(pfad, tokenInhaber, { method: 'POST', body: JSON.stringify({ owner_name: 'Erna Meyer', status: 'Entwurf' }) })
    expect(gespeichert.daten).toMatchObject({ owner_name: 'Erna Meyer', owner_address: 'Hafenstr. 1', fee_cents: 50000 })
    expect((await hole(`${pfad}/sign`, tokenInhaber, { method: 'PATCH', body: JSON.stringify({ signature_data: 'https://example.com/a.png' }) })).status).toBe(400)
    // Wie die Oberfläche: ohne Namen
    const unterschrieben = await hole(`${pfad}/sign`, tokenInhaber, { method: 'PATCH', body: JSON.stringify({ signature_data: png }) })
    expect(unterschrieben.status).toBe(200)
    expect(unterschrieben.daten.status).toBe('Unterschrieben')
    expect((await hole(pfad, tokenInhaber, { method: 'POST', body: JSON.stringify({ owner_name: 'Jemand' }) })).status).toBe(409)
    expect((await hole(`${pfad}/sign`, tokenInhaber, { method: 'PATCH', body: JSON.stringify({ signature_data: png }) })).status).toBe(409)
  })

  it('setzt "Unterschrieben" nur mit Unterschrift und keine negative Vergütung', async () => {
    const motiv = (await db.run("INSERT INTO locations (project_id, name) VALUES (?, 'Halle')", [projektId])).id
    const pfad = `/api/locations/${motiv}/release`
    expect((await hole(pfad, tokenInhaber, { method: 'POST', body: JSON.stringify({ status: 'Unterschrieben' }) })).status).toBe(400)
    expect((await hole(pfad, tokenInhaber, { method: 'POST', body: JSON.stringify({ fee_cents: -100 }) })).status).toBe(400)
    expect(await db.get('SELECT id FROM location_releases WHERE location_id = ?', [motiv])).toBeUndefined()
  })
})

describe('Mahnwesen', () => {
  let firmaId = 0
  let kundeId = 0

  beforeAll(async () => {
    firmaId = (await hole('/api/companies', tokenInhaber, { method: 'POST', body: JSON.stringify({ name: 'Mahnfirma' }) })).daten.id
    kundeId = (await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Kunde')", [firmaId])).id
  }, 60_000)

  /** Eine versendete, seit August fällige Rechnung oder ein Angebot. */
  const offen = async (kind: string, nummer: string) => (await db.run(
    `INSERT INTO invoices (company_id, client_id, kind, status, number, gross_cents, issue_date, due_date)
     VALUES (?, ?, ?, 'versendet', ?, 100000, '2026-08-01', '2026-08-15')`,
    [firmaId, kundeId, kind, nummer]
  )).id

  it('nimmt auf ein Angebot keine Zahlung an', async () => {
    const angebot = await offen('angebot', 'A-1')
    const antwort = await hole(`/api/companies/${firmaId}/invoices/${angebot}/payments`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ amount_cents: 100000, paid_on: '2026-10-01' }),
    })
    expect(antwort.status).toBe(404)
    expect((await db.get('SELECT status FROM invoices WHERE id = ?', [angebot])).status).toBe('versendet')
  })

  it('mahnt bei gleichzeitigen Anfragen nur einmal', async () => {
    const rechnung = await offen('rechnung', 'R-1')
    const antworten = await Promise.all([1, 2, 3].map(() => hole(`/api/companies/${firmaId}/invoices/${rechnung}/mahnung`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ mail: false }),
    })))
    expect(antworten.filter((a) => a.status === 200)).toHaveLength(1)
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM invoice_reminders WHERE invoice_id = ?', [rechnung])).c)).toBe(1)
  })

  it('mahnt nicht bei abgeschaltetem Mahnwesen und weist einen falschen Stichtag ab', async () => {
    const rechnung = await offen('rechnung', 'R-2')
    await db.run('UPDATE companies SET dunning_enabled = false WHERE id = ?', [firmaId])
    const antwort = await hole(`/api/companies/${firmaId}/invoices/${rechnung}/mahnung`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ mail: false }),
    })
    await db.run('UPDATE companies SET dunning_enabled = true WHERE id = ?', [firmaId])
    expect(antwort.status).toBe(409)
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM invoice_reminders WHERE invoice_id = ?', [rechnung])).c)).toBe(0)
    expect((await hole(`/api/companies/${firmaId}/mahnlauf?stichtag=abc`, tokenInhaber)).status).toBe(400)
  })
})

describe('Musikliste', () => {
  it('zeigt die Szenennummer und lässt die Szene wieder lösen', async () => {
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '12', 'Hafen')", [projektId])).id
    const pfad = `/api/projects/${projektId}/music-cues`
    const cue = (await hole(pfad, tokenInhaber, { method: 'POST', body: JSON.stringify({ title: 'Lied', scene_id: szene }) })).daten
    const liste = (await hole(pfad, tokenInhaber)).daten
    expect(liste.find((c: any) => c.id === cue.id).scene_number).toBe('12')
    const geloest = await hole(`${pfad}/${cue.id}`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ scene_id: null }) })
    expect(geloest.daten.scene_id).toBeNull()
    // Ohne scene_id im Rumpf bleibt die Szene, wie sie ist
    await hole(`${pfad}/${cue.id}`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ scene_id: szene }) })
    expect((await hole(`${pfad}/${cue.id}`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ title: 'Neu' }) })).daten.scene_id).toBe(szene)
  })
})

describe('Papierkorb', () => {
  /** Sichern und löschen, wie es der Wächter vor der Löschroute tut. */
  async function loesche(tabelle: string, id: number) {
    const { inDenPapierkorb } = await import('../lib/papierkorb')
    await inDenPapierkorb(tabelle, id, { userId: nutzerId })
    await db.run(`DELETE FROM ${tabelle === 'cast' ? '"cast"' : tabelle} WHERE id = ?`, [id])
    return (await db.get('SELECT id FROM deleted_items WHERE table_name = ? AND row_id = ? ORDER BY id DESC LIMIT 1', [tabelle, id])).id
  }

  it('holt einen Drehtag mit Dispo, Einträgen und Szenen zurück', async () => {
    const { ausDemPapierkorb } = await import('../lib/papierkorb')
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2026-11-02')", [projektId])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number) VALUES (?, '1')", [projektId])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [tag, szene])
    const dispo = (await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [tag])).id
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time) VALUES (?, 'crew', 1, 420)", [dispo])

    const eintrag = await loesche('shoot_days', tag)
    expect(await db.get('SELECT id FROM call_sheets WHERE id = ?', [dispo])).toBeUndefined()
    const ergebnis = await ausDemPapierkorb(eintrag, projektId)

    expect(ergebnis).toMatchObject({ wiederhergestellt: true, ohne: 0 })
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM shoot_day_scenes WHERE shoot_day_id = ?', [tag])).c)).toBe(1)
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM call_sheet_entries WHERE call_sheet_id = ?', [dispo])).c)).toBe(1)
  })

  it('lässt weg, was auf inzwischen Gelöschtes zeigt, ohne das Zurückholen zu verhindern', async () => {
    const { ausDemPapierkorb } = await import('../lib/papierkorb')
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number) VALUES (?, '4')", [projektId])).id
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Ole')", [projektId])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, rolle])
    // Erst die Szene - ihre Sicherung enthält die Zuordnung -, dann die Rolle
    const szeneWeg = await loesche('scenes', szene)
    await loesche('characters', rolle)
    expect(await ausDemPapierkorb(szeneWeg, projektId)).toMatchObject({ wiederhergestellt: true, ohne: 1 })
    expect(await db.get('SELECT id FROM scenes WHERE id = ?', [szene])).toBeTruthy()
  })

  it('holt eine Zuordnung zurück, wenn in umgekehrter Reihenfolge zurückgeholt wird', async () => {
    const { ausDemPapierkorb } = await import('../lib/papierkorb')
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number) VALUES (?, '2')", [projektId])).id
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Jana')", [projektId])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, rolle])

    const rolleWeg = await loesche('characters', rolle)
    const szeneWeg = await loesche('scenes', szene)
    // Die Szene kommt zurück, ihre Rolle gibt es noch nicht wieder
    expect(await ausDemPapierkorb(szeneWeg, projektId)).toMatchObject({ wiederhergestellt: true })
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM scene_characters WHERE scene_id = ?', [szene])).c)).toBe(0)
    // Mit der Rolle kommt die Zuordnung zurück
    expect(await ausDemPapierkorb(rolleWeg, projektId)).toMatchObject({ wiederhergestellt: true })
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM scene_characters WHERE scene_id = ? AND character_id = ?', [szene, rolle])).c)).toBe(1)
  })

  it('knüpft gelöste Verweise wieder an', async () => {
    const { ausDemPapierkorb } = await import('../lib/papierkorb')
    const motiv = (await db.run("INSERT INTO locations (project_id, name) VALUES (?, 'Hafen')", [projektId])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, location_id) VALUES (?, '3', ?)", [projektId, motiv])).id
    const eintrag = await loesche('locations', motiv)
    expect((await db.get('SELECT location_id FROM scenes WHERE id = ?', [szene])).location_id).toBeNull()
    await ausDemPapierkorb(eintrag, projektId)
    expect((await db.get('SELECT location_id FROM scenes WHERE id = ?', [szene])).location_id).toBe(motiv)
  })
})

describe('Komparsen an Drehtagen', () => {
  it('trägt den Komparsen in die Dispo des Tages ein - die Jugendschutzprüfung sieht den Tag', async () => {
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 7, '2026-11-20')", [projektId])).id
    const stab = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Kim', 'Ton')", [projektId])).id
    const komparse = (await db.run(
      "INSERT INTO extras (project_id, name, tariff_group, birthdate) VALUES (?, 'Lio', 'Standard', '2016-03-01')", [projektId]
    )).id

    const zugeordnet = await hole(`/api/projects/${projektId}/extras/${komparse}/drehtage`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ drehtage: [tag] }) })
    expect(zugeordnet.status).toBe(200)
    expect(zugeordnet.daten.drehtage).toEqual([tag])
    // Die Dispo gab es noch nicht: angelegt wie von Hand, mit dem Stab
    const dispo = await db.get('SELECT id FROM call_sheets WHERE shoot_day_id = ?', [tag])
    const eintraege = await db.all('SELECT person_type, person_id FROM call_sheet_entries WHERE call_sheet_id = ?', [dispo.id])
    expect(eintraege).toEqual(expect.arrayContaining([
      { person_type: 'crew', person_id: stab },
      { person_type: 'extra', person_id: komparse },
    ]))

    const pruefung = await hole(`/api/projects/${projektId}/jugendschutz`, tokenInhaber)
    const lio = pruefung.daten.personen.find((p: any) => p.person_type === 'extra' && p.person_id === komparse)
    expect(lio.tage.map((t: any) => t.datum)).toEqual(['2026-11-20'])

    // Abwählen nimmt ihn aus der Dispo, Löschen räumt den Rest
    await hole(`/api/projects/${projektId}/extras/${komparse}/drehtage`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ drehtage: [] }) })
    expect(await db.get("SELECT id FROM call_sheet_entries WHERE person_type = 'extra' AND person_id = ?", [komparse])).toBeUndefined()
    await hole(`/api/projects/${projektId}/extras/${komparse}/drehtage`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ drehtage: [tag] }) })
    expect((await hole(`/api/projects/${projektId}/extras/${komparse}`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    expect(await db.get("SELECT id FROM call_sheet_entries WHERE person_type = 'extra' AND person_id = ?", [komparse])).toBeUndefined()
  })

  it('fragt das fehlende Geburtsdatum mit Namen ab und prüft, was eingetragen wird (Fund 263)', async () => {
    // Vorher lieferte die Prüfung nur eine Zahl, und keine Seite hatte ein
    // Feld für das Datum - ein Kind im Projekt blieb unsichtbar.
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Mit Kind', nutzerId])).id
    const kind = (await db.run('INSERT INTO "cast" (project_id, actor_name) VALUES (?, ?)', [projekt, 'Mila Brandt'])).id
    const pfad = `/api/projects/${projekt}/jugendschutz/cast/${kind}`

    const vorher = await hole(`/api/projects/${projekt}/jugendschutz`, tokenInhaber)
    expect(vorher.daten.ohne_geburtsdatum).toBe(1)
    expect(vorher.daten.ohne_geburtsdatum_liste).toEqual([{ person_type: 'cast', person_id: kind, name: 'Mila Brandt' }])

    for (const falsch of [{ birthdate: 'abc' }, { birthdate: '2999-01-01' }, { birthdate: '2015-02-30' },
      { guardian_email: 'keine adresse' }, { permit_granted: 'ja' }, { school_bound: 'vielleicht' }]) {
      expect((await hole(pfad, tokenInhaber, { method: 'PUT', body: JSON.stringify(falsch) })).status).toBe(400)
    }
    expect((await db.get('SELECT birthdate FROM "cast" WHERE id = ?', [kind])).birthdate).toBeNull()

    expect((await hole(pfad, tokenInhaber, { method: 'PUT', body: JSON.stringify({ birthdate: '2015-06-01' }) })).status).toBe(200)
    const nachher = await hole(`/api/projects/${projekt}/jugendschutz`, tokenInhaber)
    expect(nachher.daten.ohne_geburtsdatum_liste).toEqual([])
    expect(nachher.daten.personen.map((p: any) => p.name)).toEqual(['Mila Brandt'])

    // Ein Kind eines anderen Projekts lässt sich über diesen Pfad nicht ändern
    const fremdes = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Fremd', fremdeId])).id
    const fremdesKind = (await db.run('INSERT INTO "cast" (project_id, actor_name) VALUES (?, ?)', [fremdes, 'Fremdes Kind'])).id
    const quer = await hole(`/api/projects/${projekt}/jugendschutz/cast/${fremdesKind}`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ birthdate: '2015-06-01' }) })
    expect(quer.status).toBe(404)
  })

  it('nimmt keinen Drehtag eines anderen Projekts und keine Liste ohne Kennungen', async () => {
    const anderes = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Anderes', fremdeId])).id
    const fremderTag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '')", [anderes])).id
    const komparse = (await db.run("INSERT INTO extras (project_id, name) VALUES (?, 'Ida')", [projektId])).id
    const pfad = `/api/projects/${projektId}/extras/${komparse}/drehtage`
    expect((await hole(pfad, tokenInhaber, { method: 'PUT', body: JSON.stringify({ drehtage: [fremderTag] }) })).status).toBe(404)
    expect((await hole(pfad, tokenInhaber, { method: 'PUT', body: JSON.stringify({ drehtage: '1' }) })).status).toBe(400)
    expect(await db.get('SELECT id FROM call_sheets WHERE shoot_day_id = ?', [fremderTag])).toBeUndefined()
  })
})

describe('Kontakt-Export', () => {
  it('nimmt Komparsen und die Mail der Motiv-Kontakte mit und entschärft Formeln', async () => {
    await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, '=1+1', 'Licht')", [projektId])
    await db.run("INSERT INTO extras (project_id, name, phone, tariff_group) VALUES (?, 'Kim Komparse', '0151 1', 'Standard')", [projektId])
    await db.run("INSERT INTO locations (project_id, name, contact_name, contact_email) VALUES (?, 'Hafen', 'Hanna Hafen', 'hanna@beispiel.de')", [projektId])

    const antwort = await fetch(`${basis}/api/projects/${projektId}/kontakte/export.csv`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })
    expect(antwort.status).toBe(200)
    const zeilen = (await antwort.text()).split('\r\n')
    expect(zeilen).toContain("'=1+1;Licht;Stab;;;;;")
    expect(zeilen).toContain('Kim Komparse;Komparse (Standard);Komparserie;;0151 1;;;')
    expect(zeilen.find(z => z.startsWith('Hanna Hafen'))).toContain('hanna@beispiel.de')
  })
})

describe('Projektabschluss zurücknehmen', () => {
  it('stellt den Status von vor dem Abschluss wieder her und öffnet nur Abgeschlossenes', async () => {
    const projekt = (await db.run("INSERT INTO projects (title, owner_id, status) VALUES (?, ?, 'Drehphase')", ['Abschlussprobe', nutzerId])).id
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'admin')", [projekt, nutzerId])

    const zu = await hole(`/api/projects/${projekt}/abschluss`, tokenInhaber, { method: 'POST', body: JSON.stringify({ trotzdem: true }) })
    expect(zu.status).toBe(200)
    expect((await db.get('SELECT status FROM projects WHERE id = ?', [projekt])).status).toBe('Abgeschlossen')

    const auf = await hole(`/api/projects/${projekt}/abschluss/zuruecknehmen`, tokenInhaber, { method: 'POST' })
    expect(auf.status).toBe(200)
    expect(auf.daten.status).toBe('Drehphase')
    expect(await db.get('SELECT status, archived FROM projects WHERE id = ?', [projekt])).toEqual({ status: 'Drehphase', archived: 0 })

    // Ein offenes Projekt lässt sich nicht "wieder öffnen" - vorher wurde es still Postproduktion
    const nochmal = await hole(`/api/projects/${projekt}/abschluss/zuruecknehmen`, tokenInhaber, { method: 'POST' })
    expect(nochmal.status).toBe(409)
    expect((await db.get('SELECT status FROM projects WHERE id = ?', [projekt])).status).toBe('Drehphase')
  })
})

describe('Suche: alles zur Figur', () => {
  it('findet über die Darstellerin die Figur, ihre Szenen und Drehtage - und nichts aus fremden Projekten', async () => {
    const figur = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Wanda')", [projektId])).id
    await db.run("INSERT INTO cast (project_id, character_id, actor_name) VALUES (?, ?, 'Greta Gans')", [projektId, figur])
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '12', 'Am Hafen')", [projektId])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, figur])
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 4, '2026-12-01')", [projektId])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tag, szene])
    // Gleichnamige Figur in einem fremden Projekt darf nicht auftauchen
    const fremdes = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Fremd', fremdeId])).id
    await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Wanda')", [fremdes])

    const ueberDarstellerin = await hole(`/api/projects/${projektId}/search?q=greta`, tokenInhaber)
    expect(ueberDarstellerin.status).toBe(200)
    const arten = ueberDarstellerin.daten.map((r: any) => r.type)
    expect(arten).toEqual(['character', 'cast', 'shoot_day', 'scene'])
    expect(ueberDarstellerin.daten[0]).toMatchObject({ id: figur, title: 'Wanda', darsteller: ['Greta Gans'] })
    expect(ueberDarstellerin.daten[1]).toMatchObject({ title: 'Greta Gans', figur: 'Wanda' })
    expect(ueberDarstellerin.daten[2]).toMatchObject({ id: tag, day_number: 4, figuren: ['Wanda'], szenen: ['12'], url: `/projects/${projektId}/tagesdispo/${tag}` })
    expect(ueberDarstellerin.daten[3]).toMatchObject({ id: szene, scene_number: '12', figur: 'Wanda' })

    const ueberFigur = await hole(`/api/projects/${projektId}/search?q=wanda`, tokenInhaber)
    expect(ueberFigur.daten.filter((r: any) => r.type === 'character').map((r: any) => r.id)).toEqual([figur])
    expect(ueberFigur.daten.some((r: any) => r.type === 'shoot_day' && r.id === tag)).toBe(true)
  })
})

describe('Motive aus der Szenenüberschrift', () => {
  const szene = async (titel: string) => (await db.run(
    "INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', ?)", [projektId, titel]
  )).id

  it('legt das Motiv an und findet es ohne Groß- und Kleinschreibung wieder', async () => {
    const { motivVerknuepfen } = await import('../lib/motive')
    const erste = await szene('LEUCHTTURM')
    const neu = await motivVerknuepfen(db, projektId, erste, 'LEUCHTTURM - TREPPE')
    expect(neu).toMatchObject({ name: 'Leuchtturm', neu: true })
    const zweite = await szene('leuchtturm')
    expect(await motivVerknuepfen(db, projektId, zweite, 'leuchtturm')).toMatchObject({ id: neu!.id, neu: false })
    expect((await db.get('SELECT location_id FROM scenes WHERE id = ?', [zweite])).location_id).toBe(neu!.id)
  })

  it('lässt ein ausgefülltes Motiv stehen - dort steht der reale Drehort', async () => {
    const { motivVerknuepfen } = await import('../lib/motive')
    const halle = (await db.run("INSERT INTO locations (project_id, name, address) VALUES (?, 'Lagerhalle', 'Hafenstr. 9')", [projektId])).id
    const id = await szene('WERFT')
    await db.run('UPDATE scenes SET location_id = ? WHERE id = ?', [halle, id])
    expect(await motivVerknuepfen(db, projektId, id, 'WERFT')).toBeNull()
    expect((await db.get('SELECT location_id FROM scenes WHERE id = ?', [id])).location_id).toBe(halle)
    expect(await db.get("SELECT id FROM locations WHERE project_id = ? AND name = 'Werft'", [projektId])).toBeUndefined()
  })

  it('heilt einen Tippfehler: die leere Hülle wird umbenannt oder geht', async () => {
    const { motivVerknuepfen } = await import('../lib/motive')
    const id = await szene('KAPELLLE')
    const huelle = await motivVerknuepfen(db, projektId, id, 'KAPELLLE')
    expect(await motivVerknuepfen(db, projektId, id, 'KAPELLE')).toMatchObject({ id: huelle!.id, name: 'Kapelle' })

    // Das richtige Motiv gibt es schon: Die Szene wechselt, die Hülle geht
    const andere = await szene('KAPELLE ZWEI')
    const tippfehler = await motivVerknuepfen(db, projektId, andere, 'KAPPELE')
    const richtig = await motivVerknuepfen(db, projektId, andere, 'KAPELLE')
    expect(richtig!.id).toBe(huelle!.id)
    expect(await db.get('SELECT id FROM locations WHERE id = ?', [tippfehler!.id])).toBeUndefined()
  })
})

describe('Zweite Überschrift in einer Szene', () => {
  it('lässt den Datensatz der Szene stehen - nur die erste Überschrift führt ihn nach', async () => {
    const szene = (await db.run(
      "INSERT INTO scenes (project_id, scene_number, title, int_ext, day_night) VALUES (?, '1', 'KÜCHE', 'INT', 'TAG')", [projektId]
    )).id
    const zeile = async (platz: number, inhalt: string) => (await db.run(
      "INSERT INTO screenplay_blocks (scene_id, project_id, sort_order, block_type, content) VALUES (?, ?, ?, 'scene_heading', ?)",
      [szene, projektId, platz, inhalt]
    )).id
    const erste = await zeile(0, 'INT. KÜCHE - TAG')
    const zweite = await zeile(2, '')

    const antwort = await hole(`/api/blocks/${zweite}`, tokenInhaber, {
      method: 'PUT', body: JSON.stringify({ content: 'EXT. HAFEN - NACHT', motiv_fertig: true }),
    })
    expect(antwort.status).toBe(200)
    expect(antwort.daten.szene).toBeUndefined()
    expect(antwort.daten.motiv).toBeUndefined()
    expect(await db.get('SELECT int_ext, title, day_night, location_id FROM scenes WHERE id = ?', [szene]))
      .toEqual({ int_ext: 'INT', title: 'KÜCHE', day_night: 'TAG', location_id: null })

    const kopf = await hole(`/api/blocks/${erste}`, tokenInhaber, {
      method: 'PUT', body: JSON.stringify({ content: 'INT. KÜCHE - NACHT' }),
    })
    expect(kopf.daten.szene).toMatchObject({ title: 'KÜCHE', day_night: 'NACHT' })
  })
})

describe('Dispo aus dem Projekt', () => {
  it('ruft die Besetzung der Szenen des Tages, nicht alle Darsteller, und zieht sie nach', async () => {
    const { dispoFuerDrehtag, besetzungNachziehen, drehortDesTages } = await import('../lib/dispo')
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 8, '2026-11-21')", [projektId])).id
    const motiv = (await db.run("INSERT INTO locations (project_id, name) VALUES (?, 'Mole')", [projektId])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, location_id) VALUES (?, '30', ?)", [projektId, motiv])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [tag, szene])
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Fischer')", [projektId])).id
    const andere = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Wirtin')", [projektId])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, rolle])
    const fischer = (await db.run("INSERT INTO \"cast\" (project_id, character_id, actor_name) VALUES (?, ?, 'Ole')", [projektId, rolle])).id
    const wirtin = (await db.run("INSERT INTO \"cast\" (project_id, character_id, actor_name) VALUES (?, ?, 'Gesa')", [projektId, andere])).id

    const dispo = await dispoFuerDrehtag(tag)
    const besetzung = async () => (await db.all(
      "SELECT person_id FROM call_sheet_entries WHERE call_sheet_id = ? AND person_type = 'cast'", [dispo!.id]
    )).map((e: any) => e.person_id)
    expect(await besetzung()).toEqual([fischer])
    expect((await drehortDesTages(tag, null))?.name).toBe('Mole')

    // Die Wirtin kommt in die Szene: Ihre Darstellerin kommt nach, einmal
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, andere])
    expect(await besetzungNachziehen(db, { szene })).toBe(1)
    expect(await besetzungNachziehen(db, { rolle: andere })).toBe(0)
    expect((await besetzung()).sort()).toEqual([fischer, wirtin].sort())
  })
})

describe('Drehtage je Person - eine Zählung für Kalkulation, DOOD und Besetzung', () => {
  it('zählt Szenen der Rolle und Dispo-Einträge, beim Stab auch Tage ohne Dispo', async () => {
    const { drehtageBesetzung, drehtageStab } = await import('../lib/drehtage')
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Zählprobe', nutzerId])).id
    const tag = async (n: number) => (await db.run(
      "INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, ?, ?)", [projekt, n, `2026-12-0${n}`])).id
    const [t1, t2, t3] = [await tag(1), await tag(2), await tag(3)]
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Kapitänin')", [projekt])).id
    const darstellerin = (await db.run('INSERT INTO "cast" (project_id, character_id, actor_name) VALUES (?, ?, ?)', [projekt, rolle, 'Rike'])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number) VALUES (?, '1')", [projekt])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, rolle])
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [t1, szene])
    const stab = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Ton', 'Ton')", [projekt])).id

    // Tag 2 hat eine Dispo: Rike von Hand dazugesetzt, der Stab gestrichen
    const dispo = (await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [t2])).id
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id) VALUES (?, 'cast', ?)", [dispo, darstellerin])

    // Rike: Tag 1 über die Szene (ohne Dispo), Tag 2 über die Dispo
    expect([...(await drehtageBesetzung(db, projekt)).get(darstellerin)!].sort()).toEqual([t1, t2].sort())
    // Stab: Tag 1 und 3 haben keine Dispo - eine neue riefe den ganzen Stab;
    // auf der Dispo von Tag 2 steht er nicht
    expect([...(await drehtageStab(db, projekt)).get(stab)!].sort()).toEqual([t1, t3].sort())

    // Ein Sperrtag ist kein Drehtag - auch nicht für den Stab (Testbericht SALZWIND)
    await db.run("UPDATE shoot_days SET status = 'Sperrtag' WHERE id = ?", [t3])
    expect([...(await drehtageStab(db, projekt)).get(stab)!]).toEqual([t1])

    // Der Vertrag zählt genauso - ohne jede Dispo für Tag 1 stand dort vorher
    // "im Zeitraum ." und "insgesamt ."
    await db.run('UPDATE "cast" SET fee_per_day = 60000 WHERE id = ?', [darstellerin])
    const firma = (await db.run(
      "INSERT INTO companies (name, legal_name, owner_id) VALUES ('Nordlicht Film', 'Nordlicht Filmproduktion GmbH', ?)", [nutzerId])).id
    await db.run('UPDATE projects SET company_id = ? WHERE id = ?', [firma, projekt])
    const vorschau = await hole(`/api/projects/${projekt}/vertraege/vorschau`, tokenInhaber, {
      method: 'POST',
      body: JSON.stringify({ person_type: 'cast', person_id: darstellerin, body: '{{drehtage}} Tage, {{drehzeitraum}}, {{gage_gesamt}}, {{produktion}}' }),
    })
    expect(vorschau.status).toBe(200)
    expect(vorschau.daten.text).toBe('2 Tage, 01.12.2026 bis 02.12.2026, 1.200,00\u00a0€, Nordlicht Filmproduktion GmbH')
    expect(vorschau.daten.fehlt).toEqual([])

    // Drehorte aus denselben Tagen: Vorher nur aus Dispos - ohne Dispo standen
    // die ersten acht Motive des ganzen Projekts im Vertrag (Fund 351)
    const ort = async (name: string) => (await db.run('INSERT INTO locations (project_id, name) VALUES (?, ?)', [projekt, name])).id
    const [deich, stall, archiv] = [await ort('Deich'), await ort('Stall'), await ort('Archiv')]
    await db.run('UPDATE scenes SET location_id = ? WHERE id = ?', [deich, szene])
    const fremdeSzene = (await db.run("INSERT INTO scenes (project_id, scene_number, location_id) VALUES (?, '2', ?)", [projekt, stall])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 1)', [t1, fremdeSzene])
    const orte = async (person_type: string, person_id: number) => (await hole(`/api/projects/${projekt}/vertraege/vorschau`, tokenInhaber, {
      method: 'POST', body: JSON.stringify({ person_type, person_id, body: '{{drehorte}}' }),
    })).daten.text
    expect(archiv).toBeGreaterThan(0)
    expect(await orte('cast', darstellerin)).toBe('Deich')
    expect(await orte('crew', stab)).toBe('Deich, Stall')
    // Ganz ohne Drehtage bleibt es beim Projekt
    const ohne = (await db.run('INSERT INTO "cast" (project_id, actor_name) VALUES (?, ?)', [projekt, 'Ohne Tage'])).id
    expect(await orte('cast', ohne)).toBe('Archiv, Deich, Stall')
  })
})

describe('Vertrag als PDF-Text', () => {
  it('hält einen Listenpunkt über mehrere Zeilen zusammen und zählt über Absätze weiter', async () => {
    const { listenpunkte } = await import('../routes/vertraege')
    expect(listenpunkte('1. Die Mitwirkung bedarf zusätzlich der Bewilligung der zuständigen\n   Aufsichtsbehörde nach § 6 JArbSchG.'))
      .toEqual(['Die Mitwirkung bedarf zusätzlich der Bewilligung der zuständigen Aufsichtsbehörde nach § 6 JArbSchG.'])
    expect(listenpunkte('- eins\n- zwei\n  weiter')).toEqual(['eins', 'zwei weiter'])
  })
})

describe('Anonymisierung nach DSGVO', () => {
  it('entfernt auch Geburtsdatum und Erziehungsberechtigte und nennt die Funktion', async () => {
    const { anonymisiere } = await import('../lib/datenschutz')
    const kind = (await db.run(
      `INSERT INTO extras (project_id, name, email, birthdate, guardian_name, guardian_email, notes)
       VALUES (?, 'Lina Probe', 'l@example.com', '2014-05-02', 'Petra Probe', 'petra@example.com', 'Brille')`, [projektId]
    )).id
    const ergebnis = await anonymisiere(projektId, 'extra', kind, 'Test')
    expect(ergebnis?.ersatzname).toBe('Komparse (entfernt)')
    expect(await db.get('SELECT name, email, birthdate, guardian_name, guardian_email, notes FROM extras WHERE id = ?', [kind]))
      .toEqual({ name: 'Komparse (entfernt)', email: '', birthdate: null, guardian_name: '', guardian_email: '', notes: '' })

    const figur = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Lotsin')", [projektId])).id
    const darstellerin = (await db.run(
      `INSERT INTO "cast" (project_id, character_id, actor_name, agent, guardian_phone, birthdate)
       VALUES (?, ?, 'Mara Probe', 'Agent Pohl', '0170 9', '2012-01-01')`, [projektId, figur]
    )).id
    expect((await anonymisiere(projektId, 'cast', darstellerin))?.ersatzname).toBe('Lotsin (entfernt)')
    expect(await db.get('SELECT agent, guardian_phone, birthdate FROM "cast" WHERE id = ?', [darstellerin]))
      .toEqual({ agent: '', guardian_phone: '', birthdate: null })
  })
})

describe('Anonymisierung: der Name steht nirgends mehr', () => {
  it('Reise, Unterkunft, Verteiler, Casting und Sperrtage tragen keinen Namen mehr; andere Personen und Verträge bleiben', async () => {
    const { anonymisiere } = await import('../lib/datenschutz')
    const { auskunft } = await import('../lib/auskunft')
    const p = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Entfernen', ?)", [nutzerId])).id
    const weg = (await db.run(`INSERT INTO cast (project_id, actor_name, email) VALUES (?, 'Wanda Weg', 'wanda@weg.test')`, [p])).id
    const bleibt = (await db.run(`INSERT INTO cast (project_id, actor_name, email) VALUES (?, 'Bodo Bleibt', 'bodo@bleibt.test')`, [p])).id
    for (const [id, name] of [[weg, 'Wanda Weg'], [bleibt, 'Bodo Bleibt']] as const) {
      await db.run("INSERT INTO trips (project_id, person_type, person_id, person_name, purpose, from_date, to_date, notes) VALUES (?, 'cast', ?, ?, 'Dreh Husum', '2027-05-11', '2027-05-12', ?)", [p, id, name, `${name} holt den Schlüssel`])
      await db.run("INSERT INTO cast_blackout_dates (project_id, cast_id, start_date, end_date, reason) VALUES (?, ?, '2027-06-01', '2027-06-01', ?)", [p, id, `Hochzeit ${name}`])
      await db.run("INSERT INTO contracts (project_id, person_type, person_id, title, body, status, confirmed_name) VALUES (?, 'cast', ?, 'Vertrag', ?, 'bestaetigt', ?)", [p, id, `Zwischen Produktion und ${name}`, name])
    }
    const haus = (await db.run("INSERT INTO accommodations (project_id, name) VALUES (?, 'Hotel Deich')", [p])).id
    await db.run("INSERT INTO accommodation_rooms (accommodation_id, person_type, person_id, person_name, nights) VALUES (?, 'cast', ?, 'Wanda Weg', 2), (?, 'cast', ?, 'Bodo Bleibt', 1)", [haus, weg, haus, bleibt])
    const gruppe = (await db.run("INSERT INTO email_groups (project_id, name) VALUES (?, 'Alle')", [p])).id
    await db.run("INSERT INTO email_group_members (group_id, project_id, kind, person_id, name, email) VALUES (?, ?, 'cast', ?, 'Wanda Weg', 'wanda@weg.test'), (?, ?, 'extern', NULL, 'Wanda', 'WANDA@weg.test'), (?, ?, 'cast', ?, 'Bodo Bleibt', 'bodo@bleibt.test')", [gruppe, p, weg, gruppe, p, gruppe, p, bleibt])
    const anfrage = (await db.run("INSERT INTO casting_requests (project_id, subject) VALUES (?, 'Casting')", [p])).id
    await db.run("INSERT INTO casting_proposals (request_id, actor_name, showreel_url, note, taken_cast_id) VALUES (?, 'Wanda Weg', 'https://weg.test/wanda', 'Wanda kann reiten', ?)", [anfrage, weg])

    const e = (await anonymisiere(p, 'cast', weg, 'Test'))!
    expect(e.ersatzname).toBe('Darsteller (entfernt)')
    expect(e.betroffen).toMatchObject({ reisen: 1, zimmer: 1, verteiler: 2, casting: 1, sperrtage: 1 })

    const danach = (await auskunft(p, 'cast', weg))!
    const ohneVertraege = danach.posten.filter((x) => x.bereich !== 'Verträge')
    expect(JSON.stringify([danach.name, danach.person, ohneVertraege])).not.toMatch(/wanda/i)
    expect(Number((await db.get("SELECT COUNT(*) AS n FROM email_group_members WHERE project_id = ?", [p])).n)).toBe(1)
    // Was bleibt: die Produktionsunterlage ohne Namen, der Vertrag als Beleg
    expect(await db.get("SELECT purpose, person_name, notes FROM trips WHERE person_id = ? AND project_id = ?", [weg, p])).toEqual({ purpose: 'Dreh Husum', person_name: 'Darsteller (entfernt)', notes: '' })
    expect((await db.get('SELECT nights, person_name FROM accommodation_rooms WHERE person_id = ?', [weg]))).toEqual({ nights: 2, person_name: 'Darsteller (entfernt)' })
    expect((await db.get('SELECT start_date, reason FROM cast_blackout_dates WHERE cast_id = ?', [weg]))).toEqual({ start_date: '2027-06-01', reason: '' })
    expect((await db.get("SELECT confirmed_name FROM contracts WHERE person_id = ? AND project_id = ?", [weg, p])).confirmed_name).toBe('Wanda Weg')

    // Die andere Person ist unberührt
    const andere = JSON.stringify(await auskunft(p, 'cast', bleibt))
    for (const t of ['Bodo Bleibt holt den Schlüssel', 'Hochzeit Bodo Bleibt', 'bodo@bleibt.test']) expect(andere).toContain(t)
    expect((await db.get('SELECT person_name FROM accommodation_rooms WHERE person_id = ?', [bleibt])).person_name).toBe('Bodo Bleibt')
  })
})

describe('Einladung annehmen', () => {
  it('stuft niemanden herab, der schon mehr Rechte hat - und hebt an, wenn die Einladung mehr gibt', async () => {
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Einladungsprobe', nutzerId])).id
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'producer')", [projekt, fremdeId])
    await db.run("INSERT INTO project_invites (project_id, token, role) VALUES (?, 'lese-link', 'read_only')", [projekt])
    await db.run("INSERT INTO project_invites (project_id, token, role) VALUES (?, 'admin-link', 'admin')", [projekt])
    const rolle = async () => (await db.get('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?', [projekt, fremdeId])).role

    // Die Seite nimmt angemeldet automatisch an - ein weitergeleiteter
    // Lese-Link machte so aus der Produktion still einen Lesezugriff
    const lesen = await hole('/api/invites/lese-link/accept', tokenFremd, { method: 'POST' })
    expect(lesen.status).toBe(200)
    expect(await rolle()).toBe('producer')
    expect(lesen.daten.role).toBe('producer')

    const mehr = await hole('/api/invites/admin-link/accept', tokenFremd, { method: 'POST' })
    expect(mehr.status).toBe(200)
    expect(await rolle()).toBe('admin')
  })
})

describe('Dispo-Link mit vorhandenem Konto', () => {
  it('bringt die angemeldete Person mit der E-Mail des Eintrags ins Projekt - sonst niemanden', async () => {
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Dispoprobe', nutzerId])).id
    const person = (await db.run("INSERT INTO crew (project_id, name, role, email) VALUES (?, 'Fremde Person', 'Ton', 'Fremde@Example.com')", [projekt])).id
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2026-12-02')", [projekt])).id
    const dispo = (await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [tag])).id
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, public_token) VALUES (?, 'crew', ?, 'dispo-link-0123456789')", [dispo, person])

    // Die Seite sagt "hier anmelden, um das ganze Projekt zu sehen" - das muss stimmen
    const ansicht = await hole('/api/cse/t/dispo-link-0123456789', tokenFremd)
    expect(ansicht.daten.has_account).toBe(true)

    // Wer den Link nur weitergeleitet bekommen hat, kommt nicht hinein
    const falsch = await hole('/api/cse/t/dispo-link-0123456789/beitreten', tokenInhaber, { method: 'POST' })
    expect(falsch.status).toBe(403)

    const rein = await hole('/api/cse/t/dispo-link-0123456789/beitreten', tokenFremd, { method: 'POST' })
    expect(rein.status).toBe(200)
    expect(rein.daten.project_id).toBe(projekt)
    expect((await db.get('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?', [projekt, fremdeId])).role).toBe('read_only')
  })
})

describe('Offene Szenenkommentare je Szene', () => {
  it('zählt in einer Abfrage nur offene Kommentare und nur im eigenen Projekt', async () => {
    const a = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '30', 'Kommentarprobe A')", [projektId])).id
    const b = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '31', 'Kommentarprobe B')", [projektId])).id
    const neu = (szene: number, erledigt: number) => db.run(
      "INSERT INTO comments (project_id, entity_type, entity_id, author, content, resolved) VALUES (?, 'scene', ?, 'Probe', 'Text', ?)",
      [projektId, szene, erledigt])
    await neu(a, 0); await neu(a, 0); await neu(a, 1); await neu(b, 1)

    const antwort = await hole(`/api/projects/${projektId}/scene-comments/open`, tokenInhaber)
    expect(antwort.status).toBe(200)
    expect(antwort.daten[a]).toBe(2)
    expect(antwort.daten[b]).toBeUndefined()

    // Fremde sehen nichts
    const fremd = await hole(`/api/projects/${projektId}/scene-comments/open`, tokenFremd)
    expect(fremd.status).toBe(403)
  })
})

describe('Drehplan-Version wiederherstellen', () => {
  it('sichert den aktuellen Plan vorher und behält gemessene Minuten', async () => {
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Versionsprobe', nutzerId])).id
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'admin')", [projekt, nutzerId])
    const a = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'A')", [projekt])).id
    const b = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '2', 'B')", [projekt])).id
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2026-11-02')", [projekt])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [tag, a])
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 1)', [tag, b])

    const version = await hole(`/api/projects/${projekt}/drehplan/snapshot`, tokenInhaber, { method: 'POST', body: JSON.stringify({ name: 'Stand A+B' }) })
    expect(version.status).toBe(201)

    // Danach gedreht und gemessen, Szene B verschoben
    await db.run('UPDATE shoot_day_scenes SET actual_minutes = 75 WHERE shoot_day_id = ? AND scene_id = ?', [tag, a])
    await db.run('DELETE FROM shoot_day_scenes WHERE shoot_day_id = ? AND scene_id = ?', [tag, b])

    const zurueck = await hole(`/api/projects/${projekt}/drehplan/restore/${version.daten.id}`, tokenInhaber, { method: 'POST' })
    expect(zurueck.status).toBe(200)

    const zeilen = await db.all('SELECT scene_id, actual_minutes FROM shoot_day_scenes WHERE shoot_day_id = ? ORDER BY scene_id', [tag]) as any[]
    expect(zeilen.map(z => Number(z.scene_id))).toEqual([a, b])
    // Die Messung vom Set geht beim Zurückholen nicht verloren
    expect(zeilen.find(z => Number(z.scene_id) === a)?.actual_minutes).toBe(75)
    // Der Stand vor dem Zurückholen liegt als Version bereit
    const versionen = await db.all('SELECT name FROM drehplan_versions WHERE project_id = ? ORDER BY id', [projekt]) as any[]
    expect(versionen.length).toBe(2)
    expect(versionen[1].name).toContain('Stand A+B')
  })
})

describe('Sicherung vor KI-Optimierung wiederherstellen', () => {
  it('liest auch das ältere Format { shoot_days, scenes }', async () => {
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['KI-Sicherungsprobe', nutzerId])).id
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'admin')", [projekt, nutzerId])
    const a = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'A')", [projekt])).id
    const tag1 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2026-11-02')", [projekt])).id
    const tag2 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 2, '2026-11-03')", [projekt])).id
    // So legte die KI-Optimierung ihre Sicherung an: Szene A an Tag 1
    const alt = JSON.stringify({
      shoot_days: [{ id: tag1, day_number: 1 }, { id: tag2, day_number: 2 }],
      scenes: [{ id: a, shoot_day_id: tag1, day_sort_order: 0 }],
      created_at: '2026-10-31T12:00:00Z',
    })
    const version = (await db.run('INSERT INTO drehplan_versions (project_id, name, snapshot_json) VALUES (?, ?, ?)', [projekt, 'Vor KI-Optimierung', alt])).id
    // Die KI hatte A an Tag 2 gelegt
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [tag2, a])

    const zurueck = await hole(`/api/projects/${projekt}/drehplan/restore/${version}`, tokenInhaber, { method: 'POST' })
    expect(zurueck.status).toBe(200)
    const zeilen = await db.all('SELECT shoot_day_id FROM shoot_day_scenes WHERE scene_id = ?', [a]) as any[]
    expect(zeilen.map(z => Number(z.shoot_day_id))).toEqual([tag1])
  })
})

describe('Geld über der alten Grenze von INTEGER', () => {
  // Gemessen am 12.11.2026: Alle Geldspalten waren INTEGER. Über
  // 21.474.836,47 € Summe antwortete die Kalkulation mit 400, hatte die Zeile
  // aber gespeichert, und die Summe der Fassung blieb falsch.
  const sende = (pfad: string, koerper: any, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const zeile = (extra: Record<string, any> = {}) =>
    ({ category: 'Gagen', description: 'Probe', unit: 'pauschal', quantity: 1, unit_price_cents: 2_000_000_000, ...extra })

  it('jede Geldspalte ist BIGINT, auch eine, die jemand neu anlegt', async () => {
    const { GELDSPALTEN } = await import('../lib/geld')
    const spalten = await db.all(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
        WHERE table_schema = current_schema()`
    ) as Array<{ table_name: string; column_name: string; data_type: string }>
    const typ = new Map(spalten.map(s => [`${s.table_name}.${s.column_name}`, s.data_type]))

    const falsch: string[] = []
    for (const [tabelle, namen] of Object.entries(GELDSPALTEN)) {
      for (const name of namen) {
        if (typ.get(`${tabelle}.${name}`) !== 'bigint') falsch.push(`${tabelle}.${name}: ${typ.get(`${tabelle}.${name}`)}`)
      }
    }
    expect(falsch).toEqual([])

    // Eine neue Spalte mit _cents im Namen, die nicht in der Liste steht,
    // bliebe INTEGER und fiele erst bei einem großen Film auf.
    const vergessen = spalten
      .filter(s => s.column_name.endsWith('_cents') && s.data_type !== 'bigint')
      .map(s => `${s.table_name}.${s.column_name}`)
    expect(vergessen).toEqual([])
  })

  it('Summen und Zählungen kommen als Zahl, nicht als Text', async () => {
    const z = await db.get('SELECT COUNT(*) AS c, COALESCE(SUM(total_cents), 0) AS s FROM budget_lines') as any
    expect(typeof z.c).toBe('number')
    expect(typeof z.s).toBe('number')
  })

  it('zwei Zeilen zu je 20 Mio. € ergeben 40 Mio. €', async () => {
    const projekt = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Groß', ?)", [nutzerId])).id
    const fassung = (await sende(`/api/projects/${projekt}/budget-versions`, { name: 'Groß', schema: 'frei' })).daten.id
    const a = await sende(`/api/budget-versions/${fassung}/lines`, zeile())
    const b = await sende(`/api/budget-versions/${fassung}/lines`, zeile({ description: 'Probe 2' }))
    expect([a.status, b.status]).toEqual([201, 201])
    expect(b.daten.total_cents).toBe(2_000_000_000)

    const fassungen = await hole(`/api/projects/${projekt}/budget-versions`, tokenInhaber)
    expect(fassungen.daten.find((f: any) => f.id === fassung).total_cents).toBe(4_000_000_000)

    // Belege über der alten Grenze: die Übersicht rechnet und liefert Zahlen
    await db.run("INSERT INTO expenses (project_id, description, amount_cents) VALUES (?, 'A', 2000000000), (?, 'B', 2000000000)", [projekt, projekt])
    const uebersicht = await hole(`/api/projects/${projekt}/budget-summary`, tokenInhaber)
    expect(uebersicht.daten.total_spent_cents).toBe(4_000_000_000)
    expect(uebersicht.daten.budget_total_cents).toBe(4_000_000_000)
  })

  it('eine abgelehnte Zeile ist nicht gespeichert', async () => {
    const projekt = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Unsinn', ?)", [nutzerId])).id
    const fassung = (await sende(`/api/projects/${projekt}/budget-versions`, { name: 'Unsinn', schema: 'frei' })).daten.id
    const pfad = `/api/budget-versions/${fassung}/lines`

    const zuGross = await sende(pfad, zeile({ quantity: 3, unit_price_cents: 99_999_999_999 }))
    expect(zuGross.status).toBe(400)
    expect(zuGross.fehler).toContain('999.999.999,99 €')

    const negativ = await sende(pfad, zeile({ quantity: -5, unit_price_cents: 10000 }))
    expect(negativ.status).toBe(400)
    expect(negativ.fehler).toBe('Die Menge muss eine Zahl ab 0 sein.')

    // Vorher HTTP 500 "Unerwarteter Serverfehler"
    const text = await sende(pfad, zeile({ quantity: 'abc' }))
    expect(text.status).toBe(400)
    expect(text.fehler).toBe('Die Menge muss eine Zahl ab 0 sein.')

    // Vorher 400 mit dem falschen Grund "Eine Zahl wurde als Text übergeben."
    const krumm = await sende(pfad, zeile({ unit_price_cents: 100.5 }))
    expect(krumm.status).toBe(400)
    expect(krumm.fehler).toBe('Der Preis muss ein Betrag in ganzen Cent sein.')

    const gespeichert = await db.get('SELECT COUNT(*) AS c FROM budget_lines WHERE budget_version_id = ?', [fassung]) as any
    expect(gespeichert.c).toBe(0)

    // Ändern einer vorhandenen Zeile auf Unsinn lässt sie, wie sie war
    const gut = await sende(pfad, zeile({ unit_price_cents: 10000 }))
    const geaendert = await sende(`/api/budget-lines/${gut.daten.id}`, { ...gut.daten, quantity: -1 }, 'PUT')
    expect(geaendert.status).toBe(400)
    const danach = await db.get('SELECT quantity, total_cents FROM budget_lines WHERE id = ?', [gut.daten.id]) as any
    expect(danach).toMatchObject({ quantity: 1, total_cents: 10000 })
  })

  it('ein Abzug mit negativem Preis bleibt möglich', async () => {
    const projekt = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Abzug', ?)", [nutzerId])).id
    const fassung = (await sende(`/api/projects/${projekt}/budget-versions`, { name: 'Abzug', schema: 'frei' })).daten.id
    await sende(`/api/budget-versions/${fassung}/lines`, zeile({ unit_price_cents: 50000 }))
    const abzug = await sende(`/api/budget-versions/${fassung}/lines`, zeile({ description: 'Rabatt', quantity: 2, unit_price_cents: -10000 }))
    expect(abzug.status).toBe(201)
    const f = await db.get('SELECT total_cents FROM budget_versions WHERE id = ?', [fassung]) as any
    expect(f.total_cents).toBe(30000)

    // Löschen rechnet die Summe in derselben Transaktion neu
    const weg = await hole(`/api/budget-lines/${abzug.daten.id}`, tokenInhaber, { method: 'DELETE' })
    expect(weg.status).toBe(200)
    const g = await db.get('SELECT total_cents FROM budget_versions WHERE id = ?', [fassung]) as any
    expect(g.total_cents).toBe(50000)
  })

  it('im FFA-Schema gibt es keinen negativen Preis: Anlegen, Ändern und Umstellen lehnen ab (Soll 5)', async () => {
    const projekt = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Abzug FFA', ?)", [nutzerId])).id
    const fassung = (await sende(`/api/projects/${projekt}/budget-versions`, { name: 'FFA', schema: 'ffa' })).daten.id
    const pfad = `/api/budget-versions/${fassung}/lines`
    const grund = 'Im FFA-Schema gibt es keinen negativen Preis. Ein Abzug steht mit positivem Betrag in Kostenart 11 "Kostenmindernde Erträge".'
    for (const cost_group of [5, 11, null]) {
      const r = await sende(pfad, zeile({ unit_price_cents: -5000, cost_group }))
      expect([r.status, r.fehler]).toEqual([400, grund])
    }
    expect((await db.get('SELECT COUNT(*) AS c FROM budget_lines WHERE budget_version_id = ?', [fassung])).c).toBe(0)

    // Der Weg aus der Meldung geht: positiv in Kostenart 11 mindert
    const kosten = await sende(pfad, zeile({ unit_price_cents: 50000, cost_group: 5 }))
    const ertrag = await sende(pfad, zeile({ description: 'Erlös', unit_price_cents: 5000, cost_group: 11 }))
    expect([kosten.status, ertrag.status]).toEqual([201, 201])
    const aus = (await hole(`/api/budget-versions/${fassung}/auswertung`, tokenInhaber)).daten
    expect(aus.rechenwerk.fertigungskosten).toBe(45000)

    const geaendert = await sende(`/api/budget-lines/${kosten.daten.id}`, { ...kosten.daten, unit_price_cents: -100 }, 'PUT')
    expect([geaendert.status, geaendert.fehler]).toEqual([400, grund])
    expect((await db.get('SELECT unit_price_cents FROM budget_lines WHERE id = ?', [kosten.daten.id])).unit_price_cents).toBe(50000)

    // Umstellen brächte den negativen Preis durch die Hintertür hinein
    const frei = (await sende(`/api/projects/${projekt}/budget-versions`, { name: 'Frei', schema: 'frei' })).daten.id
    const abzug = await sende(`/api/budget-versions/${frei}/lines`, zeile({ description: 'Rabatt', unit_price_cents: -5000 }))
    expect(abzug.status).toBe(201)
    const um = await sende(`/api/budget-versions/${frei}/schema`, { schema: 'ffa', zuordnung: { Technik: 5 } })
    expect(um.status).toBe(400)
    expect(um.fehler).toContain('Kostenart 11 "Kostenmindernde Erträge"')
    expect((await db.get('SELECT schema FROM budget_versions WHERE id = ?', [frei])).schema).toBe('frei')
    expect((await db.get('SELECT cost_group FROM budget_lines WHERE id = ?', [abzug.daten.id])).cost_group).toBeNull()
    await sende(`/api/budget-lines/${abzug.daten.id}`, { ...abzug.daten, unit_price_cents: 5000 }, 'PUT')
    expect((await sende(`/api/budget-versions/${frei}/schema`, { schema: 'ffa', zuordnung: {} })).status).toBe(200)
  })

  it('Geldgeber: große Beträge ja, negative nein', async () => {
    const projekt = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Geldgeber', ?)", [nutzerId])).id
    const plan = (await sende(`/api/projects/${projekt}/financing-versions`, { name: 'Plan' })).daten.id
    const pfad = `/api/financing-versions/${plan}/entries`
    const a = await sende(pfad, { source: 'Förderung A', amount_cents: 2_000_000_000 })
    const b = await sende(pfad, { source: 'Förderung B', amount_cents: 2_000_000_000 })
    expect([a.status, b.status]).toEqual([201, 201])

    const negativ = await sende(pfad, { source: 'Minus', amount_cents: -500000 })
    expect(negativ.status).toBe(400)
    expect(negativ.fehler).toBe('Der Betrag eines Geldgebers kann nicht negativ sein.')

    const geaendert = await sende(`/api/financing-entries/${a.daten.id}`, { ...a.daten, amount_cents: -1 }, 'PUT')
    expect(geaendert.status).toBe(400)

    const stand = await db.get(
      'SELECT total_cents, (SELECT COUNT(*) FROM financing_entries WHERE financing_version_id = ?) AS zahl FROM financing_plan_versions WHERE id = ?',
      [plan, plan]) as any
    expect(stand).toMatchObject({ total_cents: 4_000_000_000, zahl: 2 })
  })
})

describe('DOOD nach Branchenregel und Haltetage (AP A1)', () => {
  const sende = (pfad: string, koerper: any, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  /** Projekt mit einer Darstellerin, die an den genannten Tagen einer Woche (Mo = 0) spielt. */
  async function woche(titel: string, tage: number, spielt: number[], darstellerin: Record<string, any>) {
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [titel, nutzerId])).id
    const figur = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Johanna')", [projekt])).id
    const spalten = Object.keys(darstellerin)
    const cast = (await db.run(
      `INSERT INTO "cast" (project_id, character_id, actor_name${spalten.map(s => ', ' + s).join('')})
       VALUES (?, ?, 'Mara Lind'${spalten.map(() => ', ?').join('')})`,
      [projekt, figur, ...spalten.map(s => darstellerin[s])])).id
    const ids: number[] = []
    for (let i = 0; i < tage; i++) {
      const datum = `2026-11-${String(16 + i).padStart(2, '0')}`
      ids.push((await db.run("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, ?, ?, 'Geplant')", [projekt, i + 1, datum])).id)
      if (spielt.includes(i)) {
        const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, ?, 'DEICH')", [projekt, String(i + 1)])).id
        await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, figur])
        await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [ids[i], szene])
      }
    }
    return { projekt, cast, ids }
  }

  it('Kürzel, Sperr- und Reservetage, Reise und Probe', async () => {
    const { projekt, cast, ids } = await woche('DOOD', 5, [0, 4], { fee_per_day: 60000, hold_allowed: true, hold_fee_per_day: 30000 })
    const bericht = async () => (await hole(`/api/projects/${projekt}/dood-report`, tokenInhaber)).daten
    let r = await bericht()
    expect(r.cast[0].days.map((d: any) => d.code)).toEqual(['SW', 'H', 'H', 'H', 'WF'])
    expect(r.cast[0]).toMatchObject({ total_work_days: 2, total_hold_days: 3, total_hold_cost_cents: 90000, total_cost_cents: 210000 })

    // Sperrtag und Reservetag sind frei: kein Halt, keine Zählung
    await db.run("UPDATE shoot_days SET status = 'Sperrtag' WHERE id = ?", [ids[2]])
    await db.run("UPDATE shoot_days SET status = 'Reserve' WHERE id = ?", [ids[1]])
    r = await bericht()
    expect(r.cast[0].days.map((d: any) => d.code)).toEqual(['SW', '', '', 'H', 'WF'])
    expect(r.spalten.map((s: any) => s.frei)).toEqual([false, true, true, false, false])
    expect(r.cast[0].total_hold_days).toBe(1)

    // Anreise am Sonntag davor und eine Probe am Samstag erweitern die Spalten
    const reise = (await db.run(
      "INSERT INTO trips (project_id, person_type, person_id, from_date, to_date) VALUES (?, 'cast', ?, '2026-11-15', '2026-11-15')",
      [projekt, cast])).id
    await db.run("INSERT INTO trip_days (trip_id, day_date, kind) VALUES (?, '2026-11-15', 'anreise')", [reise])
    const probe = await sende(`/api/projects/${projekt}/events`, { title: 'Leseprobe', start_date: '2026-11-14', type: 'Probe', cast_ids: [cast] })
    expect(probe.status).toBe(201)
    expect(probe.daten.cast_ids).toEqual([cast])
    r = await bericht()
    expect(r.spalten[0].datum).toBe('2026-11-14')
    expect(r.cast[0].days.slice(0, 3).map((d: any) => d.code)).toEqual(['R', 'TR', 'SW'])
    expect(r.cast[0]).toMatchObject({ total_work_days: 2, total_worked_days: 4, total_travel_days: 1, total_rehearsal_days: 1 })
  })

  it('andere Elemente aus dem Breakdown: Drehtage über den Drehplan, ohne Geld, nur eigenes Projekt', async () => {
    const { projekt, ids } = await woche('DOOD Elemente', 5, [1, 3], { fee_per_day: 60000, hold_allowed: true, hold_fee_per_day: 30000 })
    const fremd = await woche('DOOD fremd', 1, [0], {})
    const szene = async (tag: number) => (await db.get('SELECT scene_id FROM shoot_day_scenes WHERE shoot_day_id = ?', [tag])).scene_id
    const [s2, s4, sFremd] = [await szene(ids[1]), await szene(ids[3]), await szene(fremd.ids[0])]
    const ungeplant = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '9', 'WATT')", [projekt])).id
    const entfallen = (await db.run("INSERT INTO scenes (project_id, scene_number, title, omitted) VALUES (?, '10', 'WATT', true)", [projekt])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 1)', [ids[0], entfallen])
    for (const [sz, item, category] of [
      [s2, 'VW Bus', 'Fahrzeuge'], [s4, 'vw bus', 'Fahrzeuge'], [s4, 'Schäferhund', 'Tiere'], [ungeplant, 'Möwe', 'Tiere'],
      [entfallen, 'Traktor', 'Fahrzeuge'], [sFremd, 'Fremder Wagen', 'Fahrzeuge'],
    ]) await db.run('INSERT INTO scene_inventory (scene_id, item, category) VALUES (?, ?, ?)', [sz, item, category])

    const bericht = async () => (await hole(`/api/projects/${projekt}/dood-report`, tokenInhaber)).daten
    let r = await bericht()
    const zeilen = () => r.elemente.map((e: any) => [e.category, e.item, e.days.map((d: any) => d.code).join(), e.total_work_days])
    expect(zeilen()).toEqual([
      ['Fahrzeuge', 'VW Bus', ',SW,,WF,', 2],
      ['Tiere', 'Schäferhund', ',,,SWF,', 1],
      ['Tiere', 'Möwe', ',,,,', 0],
    ])
    expect(JSON.stringify(r.elemente)).not.toMatch(/cost|fee|Fremder/)

    // Ein Sperrtag ist für niemanden ein Drehtag - auch nicht für den Bus
    await db.run("UPDATE shoot_days SET status = 'Sperrtag' WHERE id = ?", [ids[3]])
    r = await bericht()
    expect(zeilen()).toEqual([
      ['Fahrzeuge', 'VW Bus', ',SWF,,,', 1],
      ['Tiere', 'Schäferhund', ',,,,', 0],
      ['Tiere', 'Möwe', ',,,,', 0],
    ])
  })

  it('Termine nehmen nur Darsteller aus dem eigenen Projekt', async () => {
    const eigen = await woche('Eigen', 1, [0], {})
    const fremd = await woche('Fremd', 1, [0], {})
    const vorher = await db.get('SELECT COUNT(*) AS c FROM project_events WHERE project_id = ?', [eigen.projekt]) as any
    const r = await sende(`/api/projects/${eigen.projekt}/events`, { title: 'Probe', start_date: '2026-11-14', type: 'Probe', cast_ids: [eigen.cast, fremd.cast] })
    expect(r.status).toBe(404)
    const nachher = await db.get('SELECT COUNT(*) AS c FROM project_events WHERE project_id = ?', [eigen.projekt]) as any
    expect(nachher.c).toBe(vorher.c)
  })

  it('Drop nur mit Haltetagen und mit Mindestzahl', async () => {
    const { cast } = await woche('Drop', 1, [0], {})
    // Die Seite schickt immer die ganze Zeile; ohne die neuen Felder bleiben sie, wie sie sind
    const zeile = async () => {
      const z = await db.get('SELECT * FROM "cast" WHERE id = ?', [cast]) as any
      const { hold_allowed, hold_fee_per_day, drop_allowed, drop_min_days, ...rest } = z
      return rest
    }
    const speichere = async (aenderung: Record<string, any>) => sende(`/api/cast/${cast}`, { ...(await zeile()), ...aenderung }, 'PUT')

    expect((await speichere({ drop_allowed: true, drop_min_days: 10 })).status).toBe(400)
    const ohneTage = await speichere({ hold_allowed: true, drop_allowed: true })
    expect(ohneTage.fehler).toBe('Für Drop und Pickup fehlt die Mindestzahl an Kalendertagen.')
    const gut = await speichere({ hold_allowed: true, drop_allowed: true, drop_min_days: 10, hold_fee_per_day: 25000 })
    expect(gut.fehler ?? '').toBe('')
    expect(gut.daten).toMatchObject({ hold_allowed: true, drop_allowed: true, drop_min_days: 10, hold_fee_per_day: 25000 })
    const ohneFelder = await speichere({ actor_name: 'Mara L.' })
    expect(ohneFelder.daten).toMatchObject({ actor_name: 'Mara L.', hold_allowed: true, drop_allowed: true, drop_min_days: 10, hold_fee_per_day: 25000 })
    // Haltetage aus nimmt den Drop mit
    const aus = await speichere({ hold_allowed: false })
    expect(aus.daten).toMatchObject({ hold_allowed: false, drop_allowed: false })
  })

  it('Kosten übernehmen: Haltetage als eigener Posten, Reservetage zählen für niemanden', async () => {
    const { projekt, cast, ids } = await woche('Kalkulation Halt', 4, [0, 2], { fee_per_day: 60000, hold_allowed: true, hold_fee_per_day: 30000 })
    const stab = (await db.run("INSERT INTO crew (project_id, name, role, fee_per_day) VALUES (?, 'Kai Brehm', 'Kamera', 10000)", [projekt])).id
    const fassung = (await db.run("INSERT INTO budget_versions (project_id, name) VALUES (?, 'K')", [projekt])).id
    const uebernehmen = async () => (await sende(`/api/budget-versions/${fassung}/kosten-uebernehmen`, {})).daten
    const zeile = async (schluessel: string) =>
      await db.get('SELECT quantity, total_cents FROM budget_lines WHERE budget_version_id = ? AND source_key = ?', [fassung, schluessel]) as any

    const erst = await uebernehmen()
    expect(await zeile(`cast:${cast}`)).toMatchObject({ quantity: 2, total_cents: 120000 })
    expect(await zeile(`cast-halt:${cast}`)).toMatchObject({ quantity: 1, total_cents: 30000 })
    // Tag 2 und 4 haben keine Szene und keine Dispo: Sie zählen für den Stab und werden genannt
    expect(await zeile(`crew:${stab}`)).toMatchObject({ quantity: 4 })
    expect(erst.leere_drehtage).toEqual([2, 4])

    // Ein zweiter Lauf ändert nichts
    const zweit = await uebernehmen()
    expect([zweit.neu, zweit.geaendert, zweit.entfallen]).toEqual([0, 0, 0])

    // Tag 4 als Reserve: zählt für niemanden, der Hinweis nennt ihn nicht mehr
    await db.run("UPDATE shoot_days SET status = 'Reserve' WHERE id = ?", [ids[3]])
    const reserve = await uebernehmen()
    expect(await zeile(`crew:${stab}`)).toMatchObject({ quantity: 3 })
    expect(reserve.leere_drehtage).toEqual([2])

    // Haltegage 0: kein Posten mehr
    await db.run('UPDATE "cast" SET hold_fee_per_day = 0 WHERE id = ?', [cast])
    const ohne = await uebernehmen()
    expect(ohne.entfallen).toBe(1)
    expect(await zeile(`cast-halt:${cast}`)).toBeUndefined()
  })
})

describe('Vertrag vor dem Versand prüfen und danach (AP A4, A5)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const VORLAGE = '# Darstellervertrag\n\nRolle: {{rolle}}. Gage je Drehtag: **{{gage}}**, insgesamt {{gage_gesamt}}.'

  async function projektMitDarstellerin(gage: number | null) {
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Verträge A4', nutzerId])).id
    const figur = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Johanna')", [projekt])).id
    const cast = (await db.run(
      `INSERT INTO "cast" (project_id, character_id, actor_name, email, fee_per_day) VALUES (?, ?, 'Mara Lind', 'mara@demo.test', ?)`,
      [projekt, figur, gage ?? 0])).id
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 1, '2026-11-16', 'Geplant')", [projekt])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'DEICH')", [projekt])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, figur])
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [tag, szene])
    return { projekt, cast }
  }

  it('merkt sich die Lücken, sendet nicht still und füllt neu', async () => {
    const { projekt, cast } = await projektMitDarstellerin(null)
    // Wie die Seite: erst die Vorschau, dann der gefüllte Text samt Vorlage
    const vorschau = await sende(`/api/projects/${projekt}/vertraege/vorschau`, { person_type: 'cast', person_id: cast, body: VORLAGE })
    expect(vorschau.daten.text).not.toContain('{{')
    const angelegt = await sende(`/api/projects/${projekt}/vertraege`,
      { person_type: 'cast', person_id: cast, body: vorschau.daten.text, vorlage: VORLAGE, kind: 'darsteller' })
    expect(angelegt.status).toBe(200)
    expect(angelegt.daten.fehlt).toEqual(['gage', 'gage_gesamt'])
    const id = angelegt.daten.id

    const gesperrt = await sende(`/api/projects/${projekt}/vertraege/${id}/senden`)
    expect(gesperrt.status).toBe(409)
    expect(gesperrt.fehler).toContain('Gage je Drehtag')
    expect((await db.get('SELECT status FROM contracts WHERE id = ?', [id])).status).toBe('entwurf')

    await db.run('UPDATE "cast" SET fee_per_day = 60000 WHERE id = ?', [cast])
    const neu = await sende(`/api/projects/${projekt}/vertraege/${id}/neu-fuellen`)
    expect(neu.status).toBe(200)
    expect(neu.daten.fehlt).toEqual([])
    expect(neu.daten.body).toContain('600,00 €')

    const gesendet = await sende(`/api/projects/${projekt}/vertraege/${id}/senden`)
    expect(gesendet.status).toBe(200)
    // Ein verschickter Vertrag wird nicht neu gefüllt
    expect((await sende(`/api/projects/${projekt}/vertraege/${id}/neu-fuellen`)).status).toBe(400)
  })

  it('mit "trotzdem" geht es sofort und steht im Protokoll', async () => {
    const { projekt, cast } = await projektMitDarstellerin(null)
    const id = (await sende(`/api/projects/${projekt}/vertraege`, { person_type: 'cast', person_id: cast, body: VORLAGE })).daten.id
    const r = await sende(`/api/projects/${projekt}/vertraege/${id}/senden`, { trotzdem: true })
    expect(r.status).toBe(200)
    // Das Protokoll wird ohne Warten geschrieben (routes/audit.ts)
    let eintrag: any
    for (let i = 0; i < 20 && !eintrag; i++) {
      eintrag = await db.get(
        "SELECT new_value FROM audit_log WHERE project_id = ? AND action = 'vertrag versendet' AND entity_id = ?", [projekt, id])
      if (!eintrag) await new Promise(r => setTimeout(r, 50))
    }
    expect(String(eintrag?.new_value)).toContain('gage_gesamt')
  })

  it('Liste mit Link und unterschriebenem Exemplar, Text ohne Auszeichnung, Vermerk im Blatt', async () => {
    const { projekt, cast } = await projektMitDarstellerin(50000)
    const id = (await sende(`/api/projects/${projekt}/vertraege`, { person_type: 'cast', person_id: cast, body: VORLAGE })).daten.id
    const liste = async () => (await hole(`/api/projects/${projekt}/vertraege`, tokenInhaber)).daten.personen
      .flatMap((p: any) => p.vertraege).find((v: any) => v.id === id)

    expect((await liste()).link).toBeNull()
    await sende(`/api/projects/${projekt}/vertraege/${id}/senden`)
    const v = await liste()
    expect(v.link).toMatch(/\/vertrag\/[0-9a-f]{48}$/)
    expect(v.unterschrieben).toBeNull()

    await db.run(
      "INSERT INTO project_files (project_id, kind, filename, mime, bytes, content, entity_type, entity_id) VALUES (?, 'vertrag', 'scan.pdf', 'application/pdf', 3, ?, 'contract', ?)",
      [projekt, Buffer.from('pdf'), id])
    expect((await liste()).unterschrieben).toMatchObject({ dateiname: 'scan.pdf' })

    const text = await hole(`/api/projects/${projekt}/vertraege/${id}/text`, tokenInhaber)
    expect(text.status).toBe(200)
    expect(text.daten.text).toContain('Gage je Drehtag: 500,00 €')
    expect(text.daten.text).not.toContain('**')

    // Bestätigt über den Link: der Vermerk steht im Text des Blatts
    const token = (await db.get('SELECT token FROM contracts WHERE id = ?', [id])).token
    await hole(`/api/vertrag/${token}/bestaetigen`, '', { method: 'POST', body: JSON.stringify({ name: 'Mara Lind' }) })
    const { vertragsBlatt } = await import('../routes/vertraege')
    expect(await vertragsBlatt(id)).toContain('von Mara Lind über den persönlichen Link')
  })

  it('eine Ablehnung über den Link trägt Name und Grund: Blatt, Liste, Seite, Auskunft, Protokoll (Soll 3)', async () => {
    const { projekt, cast } = await projektMitDarstellerin(50000)
    const id = (await sende(`/api/projects/${projekt}/vertraege`, { person_type: 'cast', person_id: cast, body: VORLAGE })).daten.id
    await sende(`/api/projects/${projekt}/vertraege/${id}/senden`)
    const token = (await db.get('SELECT token FROM contracts WHERE id = ?', [id])).token
    const lehneAb = (koerper: any) => hole(`/api/vertrag/${token}/ablehnen`, '', { method: 'POST', body: JSON.stringify(koerper) })
    const zeile = async () => db.get('SELECT status, declined_name, decline_reason FROM contracts WHERE id = ?', [id])

    // Ein leerer Name wird abgelehnt, nichts ist gespeichert
    const leer = await lehneAb({ name: '  ', reason: 'Gage zu niedrig' })
    expect([leer.status, leer.fehler]).toEqual([400, 'Bitte den Namen eintragen, der ablehnt'])
    expect(await zeile()).toMatchObject({ status: 'versendet', declined_name: '' })

    expect((await lehneAb({ name: ' Mara Lind ', reason: 'Gage zu niedrig' })).status).toBe(200)
    expect(await zeile()).toEqual({ status: 'abgelehnt', declined_name: 'Mara Lind', decline_reason: 'Gage zu niedrig' })
    const { vertragsBlatt } = await import('../routes/vertraege')
    expect(await vertragsBlatt(id)).toMatch(/Abgelehnt am \d{2}\.\d{2}\.\d{4} um \d{2}:\d{2} Uhr von Mara Lind über den persönlichen Link\. Grund: Gage zu niedrig/)

    const inListe = (await hole(`/api/projects/${projekt}/vertraege`, tokenInhaber)).daten.personen
      .flatMap((p: any) => p.vertraege).find((v: any) => v.id === id)
    expect(inListe).toMatchObject({ status: 'abgelehnt', declined_name: 'Mara Lind', decline_reason: 'Gage zu niedrig' })
    expect(inListe.declined_at).toBeTruthy()
    expect((await hole(`/api/vertrag/${token}`, '')).daten).toMatchObject({ status: 'abgelehnt', abgelehnt_von: 'Mara Lind' })

    const auskunft = JSON.stringify((await hole(`/api/projects/${projekt}/datenschutz/auskunft?art=cast&person=${cast}`, tokenInhaber)).daten)
    expect(auskunft).toMatch(/\d{2}:\d{2} von Mara Lind/)
    const protokoll = await db.get("SELECT new_value FROM audit_log WHERE project_id = ? AND action = 'vertrag abgelehnt' ORDER BY id DESC LIMIT 1", [projekt])
    expect(JSON.parse(protokoll.new_value)).toMatchObject({ von: 'Mara Lind', grund: 'Gage zu niedrig' })
  })

  it('eine Seite von vor der Auslieferung schickt keinen Namen: Die Ablehnung zählt trotzdem', async () => {
    const { projekt, cast } = await projektMitDarstellerin(50000)
    const id = (await sende(`/api/projects/${projekt}/vertraege`, { person_type: 'cast', person_id: cast, body: VORLAGE })).daten.id
    await sende(`/api/projects/${projekt}/vertraege/${id}/senden`)
    const token = (await db.get('SELECT token FROM contracts WHERE id = ?', [id])).token
    expect((await hole(`/api/vertrag/${token}/ablehnen`, '', { method: 'POST', body: JSON.stringify({ reason: 'Termin' }) })).status).toBe(200)
    expect(await db.get('SELECT status, declined_name FROM contracts WHERE id = ?', [id])).toEqual({ status: 'abgelehnt', declined_name: '' })
  })

  it('Abschluss zählt einen Vertrag mit unterschriebenem Exemplar nicht als offen', async () => {
    const { projekt, cast } = await projektMitDarstellerin(50000)
    const id = (await sende(`/api/projects/${projekt}/vertraege`, { person_type: 'cast', person_id: cast, body: VORLAGE })).daten.id
    await sende(`/api/projects/${projekt}/vertraege/${id}/senden`)
    const offen = async () => ((await hole(`/api/projects/${projekt}/abschluss`, tokenInhaber)).daten.punkte as any[])
      .find((p: any) => p.schluessel === 'vertraege')?.anzahl ?? 0
    expect(await offen()).toBe(1)
    await db.run(
      "INSERT INTO project_files (project_id, kind, filename, mime, bytes, content, entity_type, entity_id) VALUES (?, 'vertrag', 'scan.pdf', 'application/pdf', 3, ?, 'contract', ?)",
      [projekt, Buffer.from('pdf'), id])
    expect(await offen()).toBe(0)
  })
})

describe('Stäbchenplan als Board (AP A2)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const anzahl = async (sql: string, werte: any[]) => Number(((await db.get(sql, werte)) as any).n)

  /** Projekt mit Drehtagen (Datum, Szenennummern, Status). Szenen ohne Tag liegen in der Ablage. */
  async function plan(titel: string, tage: Array<{ datum: string; szenen: string[]; status?: string }>, ablage: string[] = []) {
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [titel, nutzerId])).id
    const szene: Record<string, number> = {}
    const neu = async (nr: string) => {
      szene[nr] = (await db.run(
        "INSERT INTO scenes (project_id, scene_number, title, eighths, estimated_minutes) VALUES (?, ?, 'DEICH', 8, 60)",
        [projekt, nr])).id
    }
    const tag: number[] = []
    for (const [i, t] of tage.entries()) {
      const id = (await db.run('INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, ?, ?, ?)',
        [projekt, i + 1, t.datum, t.status ?? 'Geplant'])).id
      tag.push(id)
      for (const [j, nr] of t.szenen.entries()) {
        await neu(nr)
        await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, ?)', [id, szene[nr], j])
      }
    }
    for (const nr of ablage) await neu(nr)
    return { projekt, szene, tag }
  }

  /** Was in einem Tag steht, in seiner Reihenfolge: Szenennummern, Banner als "B:Text". */
  async function reihe(tagId: number) {
    const zeilen = (await db.all(
      `SELECT sds.sort_order, 'S' AS art, s.scene_number AS wert
         FROM shoot_day_scenes sds JOIN scenes s ON s.id = sds.scene_id WHERE sds.shoot_day_id = ?
       UNION ALL
       SELECT sort_order, 'B', text FROM shoot_day_banners WHERE shoot_day_id = ?
       ORDER BY 1`, [tagId, tagId])) as any[]
    return {
      werte: zeilen.map((z) => (z.art === 'B' ? `B:${z.wert}` : z.wert)),
      ordnung: zeilen.map((z) => Number(z.sort_order)),
    }
  }
  const daten = async (projekt: number) =>
    ((await db.all('SELECT date FROM shoot_days WHERE project_id = ? ORDER BY day_number', [projekt])) as any[]).map((t) => t.date)

  it('verschiebt mehrere Szenen in ihrer Reihenfolge an eine Stelle und nummeriert beide Tage neu', async () => {
    const { projekt, szene, tag } = await plan('Board verschieben', [
      { datum: '2026-11-16', szenen: ['1', '2', '3'] },
      { datum: '2026-11-17', szenen: ['4', '5'] },
    ], ['6'])
    const banner = await sende(`/api/shoot-days/${tag[1]}/banner`, { text: 'Umzug zum Hafen', minutes: 45 })
    expect(banner.status).toBe(201)

    const pfad = `/api/projects/${projekt}/drehplan/verschieben`
    const r = await sende(pfad, { szenen: [szene['6'], szene['1'], szene['3']], zielTag: tag[1], vor: { art: 'szene', id: szene['5'] } })
    expect(r.status).toBe(200)
    expect(await reihe(tag[1])).toEqual({ werte: ['4', '6', '1', '3', '5', 'B:Umzug zum Hafen'], ordnung: [0, 1, 2, 3, 4, 5] })
    expect(await reihe(tag[0])).toEqual({ werte: ['2'], ordnung: [0] })

    // Vor einen Banner, dann zurück in die Ablage
    expect((await sende(pfad, { szenen: [szene['2']], zielTag: tag[1], vor: { art: 'banner', id: banner.daten.id } })).status).toBe(200)
    expect((await reihe(tag[1])).werte).toEqual(['4', '6', '1', '3', '5', '2', 'B:Umzug zum Hafen'])
    expect((await sende(pfad, { szenen: [szene['6']], zielTag: null, vor: null })).status).toBe(200)
    expect(await reihe(tag[1])).toEqual({ werte: ['4', '1', '3', '5', '2', 'B:Umzug zum Hafen'], ordnung: [0, 1, 2, 3, 4, 5] })
    expect(await anzahl('SELECT COUNT(*) AS n FROM shoot_day_scenes WHERE scene_id = ?', [szene['6']])).toBe(0)
  })

  it('verschieben behält die Messung vom Set, wenn eine Szene im selben Tag bleibt', async () => {
    const { projekt, szene, tag } = await plan('Board Messung', [{ datum: '2026-11-16', szenen: ['1', '2'] }])
    await db.run('UPDATE shoot_day_scenes SET actual_minutes = 75 WHERE scene_id = ?', [szene['2']])
    await sende(`/api/projects/${projekt}/drehplan/verschieben`, { szenen: [szene['2']], zielTag: tag[0], vor: { art: 'szene', id: szene['1'] } })
    expect((await reihe(tag[0])).werte).toEqual(['2', '1'])
    expect(Number(((await db.get('SELECT actual_minutes FROM shoot_day_scenes WHERE scene_id = ?', [szene['2']])) as any).actual_minutes)).toBe(75)
  })

  it('lehnt fremde Szenen und Tage mit 404, einen Sperrtag und eine leere Auswahl mit 400 ab', async () => {
    const eigen = await plan('Board eigen', [
      { datum: '2026-11-16', szenen: ['1'] },
      { datum: '2026-11-17', szenen: [], status: 'Sperrtag' },
    ])
    const fremd = await plan('Board fremd', [{ datum: '2026-11-16', szenen: ['9'] }])
    const pfad = `/api/projects/${eigen.projekt}/drehplan/verschieben`
    expect((await sende(pfad, { szenen: [fremd.szene['9']], zielTag: eigen.tag[0], vor: null })).status).toBe(404)
    expect((await sende(pfad, { szenen: [eigen.szene['1']], zielTag: fremd.tag[0], vor: null })).status).toBe(404)
    expect((await sende(pfad, { szenen: [eigen.szene['1']], zielTag: eigen.tag[1], vor: null })).status).toBe(400)
    expect((await sende(pfad, { szenen: [], zielTag: eigen.tag[0], vor: null })).status).toBe(400)
    expect((await reihe(eigen.tag[0])).werte).toEqual(['1'])
    expect((await reihe(fremd.tag[0])).werte).toEqual(['9'])
  })

  it('verschieben zieht die Besetzung in die Dispo des Zieltags nach', async () => {
    const { dispoFuerDrehtag } = await import('../lib/dispo')
    const { projekt, szene, tag } = await plan('Board Dispo', [{ datum: '2026-11-16', szenen: ['1'] }], ['2'])
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Fischer')", [projekt])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene['2'], rolle])
    const ole = (await db.run('INSERT INTO "cast" (project_id, character_id, actor_name) VALUES (?, ?, \'Ole\')', [projekt, rolle])).id
    const dispo = await dispoFuerDrehtag(tag[0])
    await sende(`/api/projects/${projekt}/drehplan/verschieben`, { szenen: [szene['2']], zielTag: tag[0], vor: null })
    const besetzung = ((await db.all("SELECT person_id FROM call_sheet_entries WHERE call_sheet_id = ? AND person_type = 'cast'", [dispo!.id])) as any[])
      .map((e) => Number(e.person_id))
    expect(besetzung).toEqual([Number(ole)])
  })

  it('zählt einen Banner zur Drehzeit des Tages und liefert ihn mit dem Tag', async () => {
    const { projekt, tag } = await plan('Board Banner', [{ datum: '2026-11-16', szenen: ['1', '2'] }])
    expect((await sende(`/api/shoot-days/${tag[0]}/banner`, { text: ' ', minutes: 10 })).status).toBe(400)
    expect((await sende(`/api/shoot-days/${tag[0]}/banner`, { text: 'Umzug', minutes: -5 })).status).toBe(400)
    const b = await sende(`/api/shoot-days/${tag[0]}/banner`, { text: 'Umzug', minutes: 45 })
    expect(b.status).toBe(201)
    const tagLesen = async () => (await hole(`/api/projects/${projekt}/shoot-days`, tokenInhaber)).daten[0]
    let t = await tagLesen()
    expect(t.estimated_minutes).toBe(165)
    expect(t.banner).toEqual([expect.objectContaining({ id: b.daten.id, text: 'Umzug', minutes: 45, sort_order: 2 })])
    expect((await sende(`/api/shoot-day-banners/${b.daten.id}`, { minutes: 30 }, 'PUT')).status).toBe(200)
    t = await tagLesen()
    expect(t.estimated_minutes).toBe(150)
    expect(t.banner[0].text).toBe('Umzug')
    expect((await sende(`/api/shoot-day-banners/${b.daten.id}`, {}, 'DELETE')).status).toBe(200)
    t = await tagLesen()
    expect(t.banner).toEqual([])
    expect(t.estimated_minutes).toBe(120)
  })

  it('Tagesgrenze einfügen: der Rest des Tages kommt auf den nächsten freien Arbeitstag', async () => {
    // Fr 20.11. und Di 24.11. - der nächste Arbeitstag nach dem Freitag ist Montag, der 23.
    const { projekt, szene } = await plan('Board teilen', [
      { datum: '2026-11-20', szenen: ['1', '2', '3'] },
      { datum: '2026-11-24', szenen: ['4'] },
    ])
    const r = await sende(`/api/projects/${projekt}/drehplan/tagesgrenze`, { nachSzene: szene['1'] })
    expect(r.status).toBe(201)
    const tage = (await db.all('SELECT id, day_number, date FROM shoot_days WHERE project_id = ? ORDER BY day_number', [projekt])) as any[]
    expect(tage.map((t) => [t.day_number, t.date])).toEqual([[1, '2026-11-20'], [2, '2026-11-23'], [3, '2026-11-24']])
    expect((await reihe(tage[0].id)).werte).toEqual(['1'])
    expect(await reihe(tage[1].id)).toEqual({ werte: ['2', '3'], ordnung: [0, 1] })
    expect(Number(r.daten.id)).toBe(Number(tage[1].id))
  })

  it('Tagesgrenze einfügen: einen belegten Folgetag nur auf Nachfrage verschieben, Abgedrehtes und verschickte Dispo nie', async () => {
    const { projekt, szene, tag } = await plan('Board schieben', [
      { datum: '2026-11-16', szenen: ['1', '2'] },
      { datum: '2026-11-17', szenen: ['3'] },
      { datum: '2026-11-18', szenen: ['4'] },
    ])
    const pfad = `/api/projects/${projekt}/drehplan/tagesgrenze`
    const frage = await sende(pfad, { nachSzene: szene['1'] })
    expect(frage.status).toBe(409)
    expect(frage.fehler).toContain('Drehtag 2')
    expect(frage.daten).toEqual(expect.objectContaining({ belegt: true, verschiebbar: true }))
    expect(await anzahl('SELECT COUNT(*) AS n FROM shoot_days WHERE project_id = ?', [projekt])).toBe(3)

    // Ein abgedrehter Tag steht im Weg
    await db.run("UPDATE shoot_days SET status = 'Abgedreht' WHERE id = ?", [tag[2]])
    const abgedreht = await sende(pfad, { nachSzene: szene['1'], folgetageVerschieben: true })
    expect(abgedreht.status).toBe(409)
    expect(abgedreht.fehler).toContain('Drehtag 3')
    expect(abgedreht.daten).toEqual(expect.objectContaining({ verschiebbar: false }))

    // Eine verschickte Dispo genauso
    await db.run("UPDATE shoot_days SET status = 'Geplant' WHERE id = ?", [tag[2]])
    const dispo = (await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [tag[2]])).id
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, sent_at) VALUES (?, 'crew', 1, NOW())", [dispo])
    const verschickt = await sende(pfad, { nachSzene: szene['1'], folgetageVerschieben: true })
    expect(verschickt.status).toBe(409)
    expect(verschickt.fehler).toContain('Drehtag 3')
    expect(await daten(projekt)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18'])

    await db.run('UPDATE call_sheet_entries SET sent_at = NULL WHERE call_sheet_id = ?', [dispo])
    const ok = await sende(pfad, { nachSzene: szene['1'], folgetageVerschieben: true })
    expect(ok.status).toBe(201)
    const tage = (await db.all('SELECT id, date FROM shoot_days WHERE project_id = ? ORDER BY day_number', [projekt])) as any[]
    expect(tage.map((t) => t.date)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'])
    expect((await reihe(tage[1].id)).werte).toEqual(['2'])
    expect(Number(tage[2].id)).toBe(Number(tag[1]))
    expect(Number(tage[3].id)).toBe(Number(tag[2]))
  })

  it('Tagesgrenze entfernen: der folgende Tag geht im Tag auf, bei Dispo erst nach Rückfrage', async () => {
    const { projekt, tag } = await plan('Board zusammen', [
      { datum: '2026-11-16', szenen: ['1'] },
      { datum: '2026-11-17', szenen: ['2', '3'] },
    ])
    await sende(`/api/shoot-days/${tag[1]}/banner`, { text: 'Umzug', minutes: 30 })
    await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [tag[1]])
    const pfad = `/api/projects/${projekt}/drehplan/tagesgrenze/${tag[0]}`

    const frage = await hole(pfad, tokenInhaber, { method: 'DELETE' })
    expect(frage.status).toBe(409)
    expect(frage.daten).toEqual(expect.objectContaining({ folgen: ['dispo'] }))
    expect((await reihe(tag[0])).werte).toEqual(['1'])

    const ok = await hole(`${pfad}?bestaetigt=1`, tokenInhaber, { method: 'DELETE' })
    expect(ok.status).toBe(200)
    expect(await reihe(tag[0])).toEqual({ werte: ['1', '2', '3', 'B:Umzug'], ordnung: [0, 1, 2, 3] })
    expect(await db.get('SELECT id FROM shoot_days WHERE id = ?', [tag[1]])).toBeFalsy()
    // Der aufgelöste Tag liegt im Papierkorb, ohne die Szenen, die jetzt im ersten Tag stehen
    const korb = (await db.get("SELECT dependents FROM deleted_items WHERE table_name = 'shoot_days' AND row_id = ?", [tag[1]])) as any
    expect(korb).toBeTruthy()
    expect(korb.dependents).not.toContain('shoot_day_scenes')

    // Nach dem letzten Tag gibt es nichts zum Zusammenlegen
    expect((await hole(pfad, tokenInhaber, { method: 'DELETE' })).status).toBe(400)
  })

  it('Automatisch einteilen: nurZeigen schreibt nichts, danach Tage an Arbeitstagen und eine Sicherung', async () => {
    // Start Do 19.11.; Fr 20.11. ist ein leerer Tag, Mo 23.11. ein Reservetag
    const { projekt, tag } = await plan('Board einteilen', [
      { datum: '2026-11-20', szenen: [] },
      { datum: '2026-11-23', szenen: [], status: 'Reserve' },
    ], ['1', '2', '3', '4', '5', '6'])
    const pfad = `/api/projects/${projekt}/drehplan/einteilen`
    const koerper = { nach: 'achtel', hoechstens: 16, start: '2026-11-19' }

    const vorschau = await sende(pfad, { ...koerper, nurZeigen: true })
    expect(vorschau.status).toBe(200)
    expect(vorschau.daten).toEqual(expect.objectContaining({ tage: 3, neu: 2, von: '2026-11-19', bis: '2026-11-24' }))
    expect(await anzahl('SELECT COUNT(*) AS n FROM shoot_days WHERE project_id = ?', [projekt])).toBe(2)
    expect(await anzahl('SELECT COUNT(*) AS n FROM shoot_day_scenes sds JOIN shoot_days d ON d.id = sds.shoot_day_id WHERE d.project_id = ?', [projekt])).toBe(0)
    expect(await anzahl('SELECT COUNT(*) AS n FROM drehplan_versions WHERE project_id = ?', [projekt])).toBe(0)

    expect((await sende(pfad, koerper)).status).toBe(200)
    const tage = (await db.all('SELECT id, date, status FROM shoot_days WHERE project_id = ? ORDER BY day_number', [projekt])) as any[]
    expect(tage.map((t) => t.date)).toEqual(['2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24'])
    expect(Number(tage[1].id)).toBe(Number(tag[0]))
    expect((await reihe(tage[0].id)).werte).toEqual(['1', '2'])
    expect((await reihe(tage[1].id)).werte).toEqual(['3', '4'])
    expect((await reihe(tage[2].id)).werte).toEqual([])
    expect((await reihe(tage[3].id)).werte).toEqual(['5', '6'])
    const versionen = (await db.all('SELECT name FROM drehplan_versions WHERE project_id = ?', [projekt])) as any[]
    expect(versionen.length).toBe(1)
    expect(versionen[0].name).toContain('Vor dem automatischen Einteilen')
  })

  it('Automatisch einteilen nimmt die Ablage in der übergebenen Reihenfolge und rechnet auch nach Minuten', async () => {
    const { projekt, szene } = await plan('Board Reihenfolge', [], ['1', '2', '3'])
    const r = await sende(`/api/projects/${projekt}/drehplan/einteilen`,
      { nach: 'minuten', hoechstens: 120, start: '2026-11-16', szenen: [szene['3'], szene['1']], nurZeigen: true })
    expect(r.status).toBe(200)
    expect(r.daten.verteilung.map((t: any) => t.szenen.map(Number))).toEqual([[Number(szene['3']), Number(szene['1'])]])
  })

  it('Automatisch einteilen: Feiertage kommen aus dem Bundesland des Projekts', async () => {
    // Fronleichnam, Do 04.06.2026, ist in Nordrhein-Westfalen frei, in Niedersachsen nicht
    const { projekt } = await plan('Board Feiertag', [], ['1', '2'])
    const pfad = `/api/projects/${projekt}/drehplan/einteilen`
    const koerper = { nach: 'achtel', hoechstens: 8, start: '2026-06-03', nurZeigen: true }
    await db.run("INSERT INTO project_settings (project_id, state) VALUES (?, 'NI')", [projekt])
    expect((await sende(pfad, koerper)).daten.bis).toBe('2026-06-04')
    await db.run("UPDATE project_settings SET state = 'NW' WHERE project_id = ?", [projekt])
    expect((await sende(pfad, koerper)).daten.bis).toBe('2026-06-05')
    // Nur Montag bis Mittwoch: aus dem Donnerstag wird der Montag danach
    await db.run("UPDATE project_settings SET state = 'NI', work_weekdays = '1,2,3' WHERE project_id = ?", [projekt])
    expect((await sende(pfad, koerper)).daten.bis).toBe('2026-06-08')
  })

  it('Zeitraum anlegen schlägt die Arbeitstage des Projekts vor, auf Wunsch mit Wochenenden', async () => {
    const { projekt } = await plan('Board Zeitraum', [])
    const tage = (von: string, bis: string, mehr = '') =>
      hole(`/api/projects/${projekt}/drehplan/arbeitstage?von=${von}&bis=${bis}${mehr}`, tokenInhaber)
    // Montag bis Freitag der Folgewoche: 10 Tage, nicht 12 (Nachtrag zu AP A2)
    const zwei = await tage('2026-11-16', '2026-11-27')
    expect(zwei.status).toBe(200)
    expect(zwei.daten.length).toBe(10)
    expect([zwei.daten[0], zwei.daten[9]]).toEqual(['2026-11-16', '2026-11-27'])
    expect((await tage('2026-11-16', '2026-11-27', '&wochenenden=1')).daten.length).toBe(12)
    // Feiertage fallen auch mit Wochenenden weg: 21. bis 31.12. ohne den 25. und 26.
    expect((await tage('2026-12-21', '2026-12-31', '&wochenenden=1')).daten.length).toBe(9)
    expect((await tage('2026-11-27', '2026-11-16')).status).toBe(400)
    expect((await tage('gestern', '2026-11-16')).status).toBe(400)
  })

  it('Automatisch einteilen lehnt Unsinn ab', async () => {
    const { projekt } = await plan('Board Unsinn', [], ['1'])
    const pfad = `/api/projects/${projekt}/drehplan/einteilen`
    expect((await sende(pfad, { nach: 'achtel', hoechstens: 0, start: '2026-06-03' })).status).toBe(400)
    expect((await sende(pfad, { nach: 'seiten', hoechstens: 8, start: '2026-06-03' })).status).toBe(400)
    expect((await sende(pfad, { nach: 'achtel', hoechstens: 8, start: 'morgen' })).status).toBe(400)
  })
})

describe('Drehbuch-Fassungen mit gesperrten Nummern (AP A3)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const anzahl = async (sql: string, werte: any[]) => Number(((await db.get(sql, werte)) as any).n)

  type Szene = [string | null, string, string]
  /** Ein Drehbuch als Fountain-Text: Überschrift (mit Nummer, wenn angegeben) und eine Zeile Handlung. */
  const drehbuch = (szenen: Szene[]) =>
    szenen.map(([nr, kopf, text]) => `${kopf}${nr ? ` #${nr}#` : ''}\n\n${text}\n`).join('\n')
  const ERSTE: Szene[] = [
    ['1', 'INT. KÜCHE - TAG', 'Mara kocht.'],
    ['2', 'EXT. HOF - NACHT', 'Ole raucht.'],
    ['3', 'INT. FLUR - TAG', 'Jemand klingelt.'],
    ['4', 'EXT. STRASSE - TAG', 'Ein Bus fährt vorbei.'],
    ['5', 'INT. KELLER - NACHT', 'Licht geht aus.'],
  ]
  const mit = (aendern: (s: Szene[]) => Szene[]) => drehbuch(aendern(ERSTE.map((s) => [...s] as Szene)))

  async function projektMitDrehbuch(titel: string) {
    const projekt = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [titel, nutzerId])).id
    const r = await sende(`/api/projects/${projekt}/fdx-import`, { xml: drehbuch(ERSTE), filename: 'erste.fountain' })
    expect(r.status).toBe(200)
    const szenen = (await db.all('SELECT id, scene_number FROM scenes WHERE project_id = ? ORDER BY sort_order', [projekt])) as any[]
    const id: Record<string, number> = Object.fromEntries(szenen.map((s) => [s.scene_number, Number(s.id)]))
    return { projekt, id }
  }
  const einlesen = (projekt: number, xml: string, mehr: Record<string, any> = {}) =>
    sende(`/api/projects/${projekt}/fdx-import`, { xml, filename: 'zweite.fountain', modus: 'fassung', ...mehr })
  const reihenfolge = async (projekt: number) =>
    ((await db.all('SELECT scene_number FROM scenes WHERE project_id = ? ORDER BY sort_order', [projekt])) as any[]).map((s) => s.scene_number)

  it('ohne Modus bleibt die Rückfrage, "Anhängen" hängt an wie bisher', async () => {
    const { projekt } = await projektMitDrehbuch('Fassung Rückfrage')
    const frage = await sende(`/api/projects/${projekt}/fdx-import`, { xml: drehbuch(ERSTE), filename: 'x.fountain' })
    expect(frage.status).toBe(409)
    const dran = await sende(`/api/projects/${projekt}/fdx-import`, { xml: drehbuch([[null, 'INT. DACH - TAG', 'Oben.']]), filename: 'x.fountain', modus: 'anhaengen' })
    expect(dran.status).toBe(200)
    expect((await reihenfolge(projekt)).length).toBe(6)
  })

  it('eine geänderte Szene behält ihre Zeile und ihren Drehtag, die Blöcke sind neu und tragen die Fassung', async () => {
    const { projekt, id } = await projektMitDrehbuch('Fassung geändert')
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2026-11-16')", [projekt])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [tag, id['2']])
    const xml = mit((s) => { s[1][2] = 'Ole raucht nicht mehr.'; return s })

    const vorschau = await einlesen(projekt, xml, { nurZeigen: true })
    expect(vorschau.status).toBe(200)
    expect(vorschau.daten.zahlen).toEqual({ unveraendert: 4, geaendert: 1, neu: 0, fehlt: 0 })
    expect(vorschau.daten.geaendert.map((g: any) => g.nummer)).toEqual(['2'])
    expect(await anzahl('SELECT COUNT(*) AS n FROM script_revisions WHERE project_id = ?', [projekt])).toBe(0)
    expect(await anzahl("SELECT COUNT(*) AS n FROM screenplay_blocks WHERE scene_id = ? AND content = 'Ole raucht nicht mehr.'", [id['2']])).toBe(0)

    const r = await einlesen(projekt, xml)
    expect(r.status).toBe(200)
    expect(r.daten.fassung).toEqual(expect.objectContaining({ number: 1, color: 'blau' }))
    expect(Number(((await db.get("SELECT id FROM scenes WHERE project_id = ? AND scene_number = '2'", [projekt])) as any).id)).toBe(id['2'])
    expect(await anzahl('SELECT COUNT(*) AS n FROM shoot_day_scenes WHERE scene_id = ?', [id['2']])).toBe(1)
    const bloecke = (await db.all('SELECT block_type, content, revision_id FROM screenplay_blocks WHERE scene_id = ? ORDER BY sort_order', [id['2']])) as any[]
    expect(bloecke.map((b) => b.content)).toEqual(['EXT. HOF - NACHT', 'Ole raucht nicht mehr.'])
    // Nur der geänderte Block trägt die neue Fassung, die Überschrift blieb gleich
    expect(bloecke.map((b) => b.revision_id === null ? null : Number(b.revision_id))).toEqual([null, Number(r.daten.fassung.id)])
    const fassungen = (await db.all('SELECT number, color FROM script_revisions WHERE project_id = ? ORDER BY number', [projekt])) as any[]
    expect(fassungen.map((f) => [f.number, f.color])).toEqual([[0, 'weiss'], [1, 'blau']])
  })

  it('eine neue Szene ohne Nummer steht hinter ihrer Vorgängerin und bekommt deren Nummer mit Buchstaben', async () => {
    const { projekt } = await projektMitDrehbuch('Fassung neu')
    const xml = drehbuch([
      ...ERSTE.slice(0, 3).map(([, k, t]) => [null, k, t] as Szene),
      [null, 'EXT. GARTEN - TAG', 'Ein neuer Ort.'],
      ...ERSTE.slice(3).map(([, k, t]) => [null, k, t] as Szene),
    ])
    const r = await einlesen(projekt, xml)
    expect(r.status).toBe(200)
    expect(r.daten.zahlen).toEqual({ unveraendert: 5, geaendert: 0, neu: 1, fehlt: 0 })
    expect(await reihenfolge(projekt)).toEqual(['1', '2', '3', '3A', '4', '5'])
    const neu = (await db.get("SELECT title, int_ext, day_night FROM scenes WHERE project_id = ? AND scene_number = '3A'", [projekt])) as any
    expect([neu.title, neu.int_ext, neu.day_night]).toEqual(['GARTEN', 'EXT', 'TAG'])
  })

  it('eine fehlende Szene bleibt im offenen Drehbuch stehen und wird genannt', async () => {
    const { projekt, id } = await projektMitDrehbuch('Fassung fehlt offen')
    const r = await einlesen(projekt, mit((s) => s.filter(([nr]) => nr !== '4')))
    expect(r.status).toBe(200)
    expect(r.daten.fehlt.map((f: any) => f.nummer)).toEqual(['4'])
    const vier = (await db.get('SELECT omitted FROM scenes WHERE id = ?', [id['4']])) as any
    expect(vier.omitted).toBe(false)
  })

  it('im gesperrten Drehbuch entfällt eine fehlende Szene: Nummer bleibt, aus Plan und Prüfungen heraus', async () => {
    const { projekt, id } = await projektMitDrehbuch('Fassung fehlt gesperrt')
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2026-11-16')", [projekt])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, 0)', [tag, id['4']])
    expect((await sende(`/api/projects/${projekt}/drehbuch/sperren`)).status).toBe(200)

    const r = await einlesen(projekt, mit((s) => s.filter(([nr]) => nr !== '4')))
    expect(r.status).toBe(200)
    expect(r.daten.entfallen.map((f: any) => f.nummer)).toEqual(['4'])
    const vier = (await db.get('SELECT scene_number, omitted FROM scenes WHERE id = ?', [id['4']])) as any
    expect([vier.scene_number, vier.omitted]).toEqual(['4', true])
    expect(await anzahl('SELECT COUNT(*) AS n FROM shoot_day_scenes WHERE scene_id = ?', [id['4']])).toBe(0)

    // Nicht mehr in der Prüfung "Nicht eingeplante Szenen", nicht in der Ablage, nicht planbar
    const konflikte = (await hole(`/api/projects/${projekt}/conflicts`, tokenInhaber)).daten as any[]
    const ungeplant = konflikte.find((k) => /noch nicht im Drehplan/.test(k.message))
    expect(ungeplant).toBeTruthy()
    expect(ungeplant?.detail ?? '').not.toMatch(/\b4\b/)
    const vorschau = await sende(`/api/projects/${projekt}/drehplan/einteilen`, { nach: 'achtel', hoechstens: 80, start: '2026-11-23', nurZeigen: true })
    expect(vorschau.daten.verteilung.flatMap((t: any) => t.szenen).map(Number)).not.toContain(id['4'])
    expect((await sende(`/api/projects/${projekt}/drehplan/verschieben`, { szenen: [id['4']], zielTag: tag, vor: null })).status).toBe(400)
  })

  it('dieselbe Datei zweimal: beim zweiten Mal nichts zu übernehmen, keine neue Fassung', async () => {
    const { projekt } = await projektMitDrehbuch('Fassung doppelt')
    const xml = mit((s) => { s[4][2] = 'Licht flackert.'; return s })
    expect((await einlesen(projekt, xml)).status).toBe(200)
    const zweites = await einlesen(projekt, xml)
    expect(zweites.status).toBe(200)
    expect(zweites.daten.nichts).toBe(true)
    expect(zweites.daten.zahlen).toEqual({ unveraendert: 5, geaendert: 0, neu: 0, fehlt: 0 })
    expect(await anzahl('SELECT COUNT(*) AS n FROM script_revisions WHERE project_id = ?', [projekt])).toBe(2)
  })

  it('gesperrt: Nummer ändern abgelehnt, Löschen heißt entfällt, neue Szene bekommt einen Buchstaben, Zurückholen geht', async () => {
    const { projekt, id } = await projektMitDrehbuch('Fassung Sperre')
    expect((await sende(`/api/projects/${projekt}/drehbuch/sperren`)).status).toBe(200)
    // Ohne updated_at: Der zweite PUT unten käme sonst als veralteter Stand (409)
    const { updated_at: _stand, ...zwei } = (await db.get('SELECT * FROM scenes WHERE id = ?', [id['2']])) as any

    const umbenannt = await sende(`/api/scenes/${id['2']}`, { ...zwei, scene_number: '99' }, 'PUT')
    expect(umbenannt.status).toBe(400)
    expect(umbenannt.fehler).toMatch(/gesperrt/)
    expect((await sende(`/api/scenes/${id['2']}`, { ...zwei, title: 'HOF HINTEN' }, 'PUT')).status).toBe(200)

    expect((await sende(`/api/scenes/${id['3']}`, {}, 'DELETE')).status).toBe(200)
    const drei = (await db.get('SELECT omitted FROM scenes WHERE id = ?', [id['3']])) as any
    expect(drei.omitted).toBe(true)

    const neu = await sende(`/api/projects/${projekt}/scenes`, { title: 'DACH' })
    expect(neu.status).toBe(201)
    expect(neu.daten.scene_number).toBe('5A')

    expect((await sende(`/api/scenes/${id['3']}`, { omitted: false }, 'PUT')).status).toBe(200)
    const zurueck = (await db.get('SELECT omitted, title FROM scenes WHERE id = ?', [id['3']])) as any
    expect([zurueck.omitted, zurueck.title]).toEqual([false, 'FLUR'])

    expect((await sende(`/api/projects/${projekt}/drehbuch/entsperren`)).status).toBe(200)
    expect((await sende(`/api/scenes/${id['2']}`, { ...zwei, scene_number: '99' }, 'PUT')).status).toBe(200)
  })

  it('der Fountain-Export schreibt eine entfallene Szene als OMITTED mit Nummer, ohne Inhalt', async () => {
    const { projekt, id } = await projektMitDrehbuch('Fassung Export')
    await sende(`/api/projects/${projekt}/drehbuch/sperren`)
    await sende(`/api/scenes/${id['3']}`, {}, 'DELETE')
    const antwort = await fetch(`${basis}/api/projects/${projekt}/screenplay/export.fountain`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })
    const text = await antwort.text()
    expect(text).toContain('.OMITTED #3#')
    expect(text).not.toContain('Jemand klingelt.')
    expect(text).toContain('INT. KÜCHE - TAG #1#')
  })

  it('Liste der Fassungen mit Zahlen und Vergleich einer Szene alt gegen neu', async () => {
    const { projekt, id } = await projektMitDrehbuch('Fassung Vergleich')
    const r = await einlesen(projekt, mit((s) => { s[1][2] = 'Ole raucht nicht mehr.'; return s }))
    const liste = await hole(`/api/projects/${projekt}/drehbuch/fassungen`, tokenInhaber)
    expect(liste.status).toBe(200)
    expect(liste.daten.map((f: any) => [f.number, f.color, f.geaendert, f.neu, f.entfaellt])).toEqual([[0, 'weiss', 0, 0, 0], [1, 'blau', 1, 0, 0]])
    expect(liste.daten[1].name).toBe('Blaue Fassung')
    expect(liste.daten[1].aenderungen.map((a: any) => [a.scene_number, a.change])).toEqual([['2', 'geaendert']])

    const v = await hole(`/api/projects/${projekt}/drehbuch/fassungen/${r.daten.fassung.id}/szenen/${id['2']}`, tokenInhaber)
    expect(v.status).toBe(200)
    expect(v.daten.zeilen.filter((z: any) => z.art !== 'gleich').map((z: any) => `${z.art}:${z.zeile}`))
      .toEqual(['weg:Ole raucht.', 'neu:Ole raucht nicht mehr.'])
  })

  it('Erzähltag und Vorstopp stehen im Stand jeder Fassung und im Vergleich (AP E5)', async () => {
    const { projekt, id } = await projektMitDrehbuch('Fassung Erzähltag')
    await db.run("UPDATE scenes SET story_day = '3', pretimed_seconds = 95 WHERE id = ?", [id['2']])
    await einlesen(projekt, mit((s) => { s[0][2] = 'Mara kocht Tee.'; return s }))
    await db.run("UPDATE scenes SET story_day = '4' WHERE id = ?", [id['2']])
    const r = await einlesen(projekt, mit((s) => { s[0][2] = 'Mara kocht Kaffee.'; return s }))
    expect(await db.get('SELECT story_day, pretimed_seconds FROM script_revision_scenes WHERE revision_id = ? AND scene_id = ?', [r.daten.fassung.id, id['2']]))
      .toEqual({ story_day: '4', pretimed_seconds: 95 })
    const v = await hole(`/api/projects/${projekt}/drehbuch/fassungen/${r.daten.fassung.id}/szenen/${id['2']}`, tokenInhaber)
    expect(v.daten.zeilen.filter((z: any) => z.art !== 'gleich').map((z: any) => `${z.art}:${z.zeile}`))
      .toEqual(['weg:Erzähltag: 3', 'neu:Erzähltag: 4'])
    expect(v.daten.neu).toContain('Vorstopp: 1:35')
  })
})

describe('Arbeitszeit-Prüfung und Überstunden in Euro (AP B3)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  /** Projekt mit Regel, einem Stabmitglied (400 € Tagesgage) und zwei Drehtagen Mo/Di. */
  async function projekt(regel: 'gesetz' | 'tarif', saetze: Record<string, number> = {}) {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [`Arbeitszeit ${regel}`, nutzerId])).id
    await db.run("INSERT INTO project_settings (project_id, default_call_time, default_wrap_time, state, worktime_rule, surcharges) VALUES (?, 420, 1140, 'NW', ?, ?)",
      [p, regel, JSON.stringify(saetze)])
    const kamera = (await db.run("INSERT INTO crew (project_id, name, role, fee_per_day) VALUES (?, 'Ida Kamera', 'Kamera', 40000)", [p])).id
    const tag1 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2026-11-16')", [p])).id
    const tag2 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 2, '2026-11-17')", [p])).id
    return { p, kamera, tag1, tag2 }
  }

  it('der Konfliktradar meldet eine Dispo mit 13 Stunden nach eingestellter Regel, mit Fundstelle', async () => {
    const { p, kamera, tag1 } = await projekt('gesetz')
    const dispo = (await db.run('INSERT INTO call_sheets (shoot_day_id, general_call, planned_wrap) VALUES (?, 420, 1200)', [tag1])).id
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time) VALUES (?, 'crew', ?, 420)", [dispo, kamera])
    const konflikte = (await hole(`/api/projects/${p}/conflicts`, tokenInhaber)).daten as any[]
    const az = konflikte.find((k) => k.category === 'Arbeitszeit')
    expect(az).toBeTruthy()
    expect(`${az.message} ${az.detail}`).toMatch(/§ 3 ArbZG/)
    expect(`${az.message} ${az.detail}`).toMatch(/Ida Kamera/)
    // Die Dispo selbst nennt den Befund im Kopf
    const blatt = (await hole(`/api/shoot-days/${tag1}/call-sheet`, tokenInhaber)).daten
    expect(blatt.planned_wrap).toBe(1200)
    expect(blatt.arbeitszeit.befunde.map((b: any) => b.quelle)).toContain('§ 3 ArbZG')
  })

  it('geplanter Drehschluss lässt sich an der Dispo setzen und bleibt bei einer Änderung ohne ihn stehen', async () => {
    const { tag1 } = await projekt('gesetz')
    expect((await sende(`/api/shoot-days/${tag1}/call-sheet`, { general_call: 420, planned_wrap: 1110 })).daten.planned_wrap).toBe(1110)
    expect((await sende(`/api/shoot-days/${tag1}/call-sheet`, { general_call: 450 })).daten.planned_wrap).toBe(1110)
  })

  it('Stundenzettel: Pause wird abgezogen, Befunde je Zeile, Zuschlag in Euro für die Produktion', async () => {
    const { kamera, tag1 } = await projekt('tarif', { elfte: 25, ab_zwoelfte: 50 })
    const r = await sende(`/api/shoot-days/${tag1}/timesheets`, { person_type: 'crew', person_id: kamera, call_time: 420, wrap_time: 1140, break_minutes: 45 })
    expect(r.status).toBe(201)
    expect(r.daten.break_minutes).toBe(45)
    // 07:00 bis 19:00 mit 45 Minuten Pause: 11,25 Stunden, 1,25 über zehn
    expect(Number(r.daten.overtime_hours)).toBeCloseTo(1.25, 5)
    expect(r.daten.befunde.map((b: any) => `${b.art}:${b.quelle}`)).toContain('zuschlag:TV FFS')
    expect(r.daten.surcharge_cents).toBe(6500)
    const liste = (await hole(`/api/shoot-days/${tag1}/timesheets`, tokenInhaber)).daten
    expect(liste[0].surcharge_cents).toBe(6500)
  })

  it('Ruhezeit unter elf Stunden zwischen zwei Stundenzetteln wird gemeldet', async () => {
    const { kamera, tag1, tag2 } = await projekt('gesetz')
    await sende(`/api/shoot-days/${tag1}/timesheets`, { person_type: 'crew', person_id: kamera, call_time: 420, wrap_time: 1140, break_minutes: 45 })
    const r = await sende(`/api/shoot-days/${tag2}/timesheets`, { person_type: 'crew', person_id: kamera, call_time: 300, wrap_time: 900, break_minutes: 30 })
    expect(r.daten.befunde.map((b: any) => b.quelle)).toContain('§ 5 ArbZG')
  })

  it('der Lohnexport enthält die Zuschlagsstunden je Art und den Betrag', async () => {
    const { p, kamera, tag1 } = await projekt('tarif', { elfte: 25, ab_zwoelfte: 50 })
    const z = await sende(`/api/shoot-days/${tag1}/timesheets`, { person_type: 'crew', person_id: kamera, call_time: 420, wrap_time: 1140, break_minutes: 45 })
    // Seit AP E8 nimmt der Lohnexport nur freigegebene Zettel
    expect((await sende(`/api/timesheets/${z.daten.id}/stand`, { status: 'freigegeben' })).status).toBe(200)
    const antwort = await fetch(`${basis}/api/projects/${p}/payroll/export.csv?type=crew`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })
    const text = await antwort.text()
    const [kopf, zeile] = text.replace(/^\ufeff/, '').split(/\r?\n/)
    const spalten = kopf.split(';')
    const werte = zeile.split(';')
    const wert = (name: string) => werte[spalten.indexOf(name)]
    expect(spalten).toContain('Zuschlag Überstunden und Zeiten')
    expect(wert('Std. erste Überstunde')).toBe('1,00')
    expect(wert('Std. ab zweiter Überstunde')).toBe('0,25')
    expect(wert('Zuschlag Überstunden und Zeiten')).toBe('65,00')
  })

  it('der Lohnexport nennt die Befunde der freigegebenen Zettel, dieselben wie die Timesheets (Soll 3)', async () => {
    const { p, kamera, tag1, tag2 } = await projekt('gesetz')
    const z1 = (await sende(`/api/shoot-days/${tag1}/timesheets`, { person_type: 'crew', person_id: kamera, call_time: 420, wrap_time: 1140, break_minutes: 45 })).daten
    const z2 = (await sende(`/api/shoot-days/${tag2}/timesheets`, { person_type: 'crew', person_id: kamera, call_time: 300, wrap_time: 900, break_minutes: 30 })).daten
    const tagesdatum = async (tag: number) => {
      const [j, m, t] = String((await db.get('SELECT date FROM shoot_days WHERE id = ?', [tag])).date).slice(0, 10).split('-')
      return { iso: `${j}-${m}-${t}`, text: `${t}.${m}.${j}` }
    }
    const [d1, d2] = [await tagesdatum(tag1), await tagesdatum(tag2)]
    const befunde = async (suche = '') => {
      const text = await (await fetch(`${basis}/api/projects/${p}/payroll/export.csv?type=crew${suche}`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })).text()
      const [kopf, zeile] = text.replace(/^\ufeff/, '').split(/\r?\n/)
      const spalten = kopf.split(';')
      // Die Spalte steht hinten, damit vorhandene Importe ihre Spalten behalten
      expect(spalten[spalten.length - 1]).toBe('Befunde Arbeitszeit')
      return zeile.split(';')[spalten.length - 1]
    }
    // Nicht freigegebene Zettel zählen im Export nicht
    expect(await befunde()).toBe('')

    // Der Vortag ist noch nicht freigegeben - die Ruhezeit des zweiten Tags stimmt trotzdem
    await sende(`/api/timesheets/${z2.id}/stand`, { status: 'freigegeben' })
    const nurZwei = await befunde()
    expect(nurZwei).toBe(z2.befunde.map((b: any) => `${d2.text} Verstoß ${b.quelle}: ${b.text}`).join(' | '))
    expect(nurZwei).toContain('§ 5 ArbZG')

    await sende(`/api/timesheets/${z1.id}/stand`, { status: 'freigegeben' })
    const beide = await befunde()
    expect(beide.split(' | ').map((x) => x.slice(0, 10))).toEqual([d1.text, ...z2.befunde.map(() => d2.text)])
    expect(beide).toContain(`${d1.text} Verstoß § 3 ArbZG: Arbeitszeit 11,3 Stunden, mehr als 10 Stunden`)

    // Der Zeitraum wirkt, ohne dass der Vortag aus der Ruhezeit fällt
    expect(await befunde(`&from=${d2.iso}`)).toBe(nurZwei)
    expect(await befunde(`&to=${d1.iso}`)).not.toContain(d2.text)
  })

  it('Gesetz: keine Sätze eingetragen heißt Zuschläge 0, die Überstunde zahlt den Stundensatz', async () => {
    const { kamera, tag1 } = await projekt('gesetz')
    const r = await sende(`/api/shoot-days/${tag1}/timesheets`, { person_type: 'crew', person_id: kamera, call_time: 420, wrap_time: 1140, break_minutes: 45 })
    expect(r.daten.befunde.map((b: any) => `${b.art}:${b.quelle}`)).toContain('verstoss:§ 3 ArbZG')
    // 75 Minuten zu je 40 €/Stunde ohne Zuschlag
    expect(r.daten.surcharge_cents).toBe(5000)
  })

  /** Drehtage ab Montag, 02.11.2026, je einer pro Kalendertag, mit Stundenzettel. */
  async function drehtageMitZettel(p: number, kamera: number, anzahl: number, wrap: number) {
    const tage: number[] = []
    for (let i = 0; i < anzahl; i++) {
      const datum = new Date(Date.UTC(2026, 10, 2 + i)).toISOString().slice(0, 10)
      const tag = (await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, ?, ?)', [p, 10 + i, datum])).id
      await db.run("INSERT INTO timesheets (project_id, shoot_day_id, person_type, person_id, call_time, wrap_time, break_minutes) VALUES (?, ?, 'crew', ?, 420, ?, 45)",
        [p, tag, kamera, wrap])
      tage.push(tag)
    }
    return tage
  }

  it('Tarifvertrag: eine Woche über 50 Stunden steht am letzten Zettel der Woche', async () => {
    const { p, kamera } = await projekt('tarif')
    // Montag bis Freitag je 11 Stunden: 07:00 bis 18:45 mit 45 Minuten Pause
    const tage = await drehtageMitZettel(p, kamera, 5, 1125)
    const quellenAm = async (tag: number) => ((await hole(`/api/shoot-days/${tag}/timesheets`, tokenInhaber)).daten[0].befunde as any[])
      .filter((b) => /^Woche/.test(b.text))
    expect(await quellenAm(tage[0])).toEqual([])
    const freitag = await quellenAm(tage[4])
    expect(freitag.map((b) => `${b.art}:${b.quelle}`)).toEqual(['zuschlag:TV FFS'])
    expect(freitag[0].text).toMatch(/55 Stunden/)
  })

  it('Tarifvertrag: am 20. Drehtag einer Person der Hinweis auf den freien Tag', async () => {
    const { p, kamera } = await projekt('tarif')
    const tage = await drehtageMitZettel(p, kamera, 20, 1005)
    const freiAm = async (tag: number) => ((await hole(`/api/shoot-days/${tag}/timesheets`, tokenInhaber)).daten[0].befunde as any[])
      .filter((b) => /freier Tag/.test(b.text))
    expect(await freiAm(tage[18])).toEqual([])
    const zwanzig = await freiAm(tage[19])
    expect(zwanzig.map((b) => `${b.art}:${b.quelle}`)).toEqual(['hinweis:TV FFS'])
    expect(zwanzig[0].text).toMatch(/^20\. Drehtag/)
  })
})

describe('Kalkulation nach FFA-Schema (AP B1)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const projekt = async () => (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Kalkulation FFA', nutzerId])).id

  it('eine neue Fassung eines Films beginnt im FFA-Schema; die Sätze sind änderbar und geprüft', async () => {
    const p = await projekt()
    const f = await sende(`/api/projects/${p}/budget-versions`, { name: 'Fassung 1' })
    expect(f.status).toBe(201)
    expect(f.daten.schema).toBe('ffa')
    expect(f.daten.reserve_percent_bp).toBe(800)
    expect((await sende(`/api/projects/${p}/budget-versions`, { name: 'Frei', schema: 'frei' })).daten.schema).toBe('frei')
    const geaendert = await sende(`/api/budget-versions/${f.daten.id}`, { reserve_percent_bp: 1000, social_percent_bp: 2100 }, 'PUT')
    expect(geaendert.status).toBe(200)
    expect(geaendert.daten).toMatchObject({ reserve_percent_bp: 1000, social_percent_bp: 2100 })
    expect((await sende(`/api/budget-versions/${f.daten.id}`, { producer_fee_percent_bp: 10_000 }, 'PUT')).status).toBe(400)
  })

  it('Summe der Fassung sind die Herstellungskosten; die Auswertung nennt Rechenwerk und Hinweise', async () => {
    const p = await projekt()
    const f = (await sende(`/api/projects/${p}/budget-versions`, { name: 'F' })).daten
    await sende(`/api/budget-versions/${f.id}/lines`, { description: 'Kamera', cost_group: 5, quantity: 1, unit_price_cents: 300_000_000 })
    const z = await sende(`/api/budget-versions/${f.id}/lines`, { description: 'Regie', cost_group: 3, social: true, quantity: 1, unit_price_cents: 100 })
    expect(z.daten).toMatchObject({ cost_group: 3, social: true })
    expect((await sende(`/api/budget-versions/${f.id}/lines`, { description: 'x', cost_group: 12, quantity: 1, unit_price_cents: 1 })).status).toBe(400)
    const a = (await hole(`/api/budget-versions/${f.id}/auswertung`, tokenInhaber)).daten
    expect(a.rechenwerk.fertigungskosten).toBe(300_000_100)
    expect(a.hinweise).toContain('Zusatzkosten Gagen fehlen')
    const version = await db.get('SELECT total_cents FROM budget_versions WHERE id = ?', [f.id])
    expect(Number(version.total_cents)).toBe(a.rechenwerk.herstellungskosten)
  })

  it('Umstellen von "frei" auf "FFA" behält alle Zeilen und ordnet Kategorien zu', async () => {
    const p = await projekt()
    const f = (await sende(`/api/projects/${p}/budget-versions`, { name: 'Alt', schema: 'frei' })).daten
    for (const [kategorie, cent] of [['2000 - Kamera', 50_000], ['1000 - Stab', 70_000], ['Sonstiges', 5_000]] as const) {
      await sende(`/api/budget-versions/${f.id}/lines`, { category: kategorie, description: kategorie, quantity: 1, unit_price_cents: cent })
    }
    const um = await sende(`/api/budget-versions/${f.id}/schema`, { schema: 'ffa', zuordnung: { '2000 - Kamera': 5, '1000 - Stab': 3 } })
    expect(um.status).toBe(200)
    expect(um.daten.schema).toBe('ffa')
    const zeilen = (await hole(`/api/budget-versions/${f.id}/lines`, tokenInhaber)).daten as any[]
    expect(zeilen).toHaveLength(3)
    expect(zeilen.map((z) => [z.category, z.cost_group])).toEqual([['2000 - Kamera', 5], ['1000 - Stab', 3], ['Sonstiges', null]])
    expect((await hole(`/api/budget-versions/${f.id}/auswertung`, tokenInhaber)).daten.hinweise).toContain('1 Zeile ohne Kostenart')
  })

  it('Kosten übernehmen ordnet in Kostenarten: Wochengage mit Vorbereitung, Verleih je Woche, Motivmiete', async () => {
    const p = await projekt()
    await db.run("INSERT INTO project_settings (project_id, work_weekdays) VALUES (?, '1,2,3,4,5')", [p])
    const ole = (await db.run("INSERT INTO crew (project_id, name, role, contract_type, fee_per_week, prep_days) VALUES (?, 'Ole', 'Szenenbild', 'Wochengage', 250000, 5)", [p])).id
    const motiv = (await db.run("INSERT INTO locations (project_id, name, rental_fee) VALUES (?, 'Mole', 50000)", [p])).id
    // Zwei Drehtage am Motiv, je mit einer eigenen Szene (eine Szene steht an genau einem Tag)
    for (let i = 0; i < 20; i++) {
      const tag = (await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, ?, ?)', [p, i + 1, `2026-12-${String(i + 1).padStart(2, '0')}`])).id
      if (i < 2) {
        const szene = (await db.run('INSERT INTO scenes (project_id, scene_number, location_id) VALUES (?, ?, ?)', [p, String(i + 1), motiv])).id
        await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tag, szene])
      }
    }
    const liste = (await db.run("INSERT INTO equipment_lists (project_id, name) VALUES (?, 'Kamera')", [p])).id
    await db.run("INSERT INTO equipment_items (equipment_list_id, item, quantity, rental_per_day_cents, total_days, total_cents, rate_unit) VALUES (?, 'Kamerapaket', 1, 420000, 3, 1260000, 'woche')", [liste])
    const f = (await sende(`/api/projects/${p}/budget-versions`, { name: 'F' })).daten
    expect((await sende(`/api/budget-versions/${f.id}/kosten-uebernehmen`, {})).status).toBe(200)
    const zeilen = (await hole(`/api/budget-versions/${f.id}/lines`, tokenInhaber)).daten as any[]
    const zu = (schluessel: string) => zeilen.find((z) => z.source_key === schluessel)
    // 20 Drehtage plus 5 Vorbereitung: 5 Wochen zu 2.500 €
    expect(zu(`crew:${ole}`)).toMatchObject({ cost_group: 3, unit: 'Woche', total_cents: 1_250_000 })
    expect(zu(`crew:${ole}`).description).toBe('Ole (Szenenbild), Vorbereitung 5 Tage')
    expect(zu(`motiv:${motiv}`)).toMatchObject({ cost_group: 4, unit: 'Tag', total_cents: 100_000 })
    const kamera = zeilen.find((z) => String(z.source_key).startsWith('equipment:'))
    expect(kamera).toMatchObject({ cost_group: 5, description: 'Kamerapaket, 3 Wochen zu 4.200,00 €', total_cents: 1_260_000 })
    // Ein zweiter Lauf ändert nichts
    const zweimal = await sende(`/api/budget-versions/${f.id}/kosten-uebernehmen`, {})
    expect(zweimal.daten).toMatchObject({ neu: 0, geaendert: 0, entfallen: 0 })
  })

  it('die CSV hat den Aufbau des Schemas und dieselbe Summe wie die Fassung', async () => {
    const p = await projekt()
    const f = (await sende(`/api/projects/${p}/budget-versions`, { name: 'F' })).daten
    await sende(`/api/budget-versions/${f.id}/lines`, { description: 'Kamera', cost_group: 5, quantity: 2, unit_price_cents: 150_000_000 })
    await sende(`/api/budget-versions/${f.id}/lines`, { description: 'Verkauf Requisiten', cost_group: 11, quantity: 1, unit_price_cents: 1_000_000 })
    const antwort = await fetch(`${basis}/api/budget-versions/${f.id}/export.csv`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })
    expect(antwort.status).toBe(200)
    const zeilen = (await antwort.text()).replace(/^\ufeff/, '').split(/\r?\n/).map((z) => z.split(';'))
    expect(zeilen[0]).toEqual(['Kostenart', 'Konto', 'Bezeichnung', 'Einheit', 'Menge', 'Einzelpreis', 'Gesamt', 'Hinweis'])
    // Die elf Kostenarten in ihrer Reihenfolge, je mit Summe; Erträge abgezogen
    const summen = zeilen.filter((z) => z[2]?.startsWith('Summe '))
    expect(summen.map((z) => z[0])).toEqual(['1 Vorkosten', '2 Rechte und Manuskript', '3 Gagen', '4 Atelier', '5 Ausstattung und Technik',
      '6 Reise- und Transportkosten', '7 Filmmaterial und Bearbeitung', '8 Endfertigung', '9 Versicherungen', '10 Allgemeine Kosten', '11 Kostenmindernde Erträge'])
    expect(summen.find((z) => z[0] === '11 Kostenmindernde Erträge')![6]).toBe('-10000,00')
    const rechenwerk = zeilen.filter((z) => z[0] === 'Rechenwerk').map((z) => [z[2], z[6]])
    expect(rechenwerk[0]).toEqual(['Fertigungskosten', '2990000,00'])
    const fassung = await db.get('SELECT total_cents FROM budget_versions WHERE id = ?', [f.id])
    expect(rechenwerk[4]).toEqual(['Herstellungskosten', (Number(fassung.total_cents) / 100).toFixed(2).replace('.', ',')])
  })

  it('Endstand (AP E1): 100.000 € kalkuliert, 60.000 € Ist; Rest setzen, abschließen; wer und wann', async () => {
    const p = await projekt()
    const f = (await sende(`/api/projects/${p}/budget-versions`, { name: 'F' })).daten
    const z = (await sende(`/api/budget-versions/${f.id}/lines`, { description: 'Kamera', cost_group: 5, quantity: 1, unit_price_cents: 10_000_000 })).daten
    await sende(`/api/projects/${p}/expenses`, { description: 'Verleih', amount_cents: 6_000_000, budget_line_id: z.id })
    const zeileVon = async () => ((await hole(`/api/projects/${p}/kostenstand`, tokenInhaber)).daten.rows as any[]).find((r) => r.cost_group === 5).zeilen[0]
    expect(await zeileVon()).toMatchObject({ rest_cents: 4_000_000, endstand_cents: 10_000_000, abweichung_cents: 0, ueber: false })
    expect((await sende(`/api/budget-lines/${z.id}/prognose`, { rest_cents: 5_500_000 }, 'PUT')).status).toBe(200)
    expect(await zeileVon()).toMatchObject({ rest_cents: 5_500_000, endstand_cents: 11_500_000, abweichung_cents: 1_500_000, abweichung_prozent: 15, ueber: true, rest_gesetzt: true, gesetzt_von: 'Inhaberin' })
    expect((await zeileVon()).gesetzt_am).toBeTruthy()
    await sende(`/api/budget-lines/${z.id}/prognose`, { abgeschlossen: true }, 'PUT')
    expect(await zeileVon()).toMatchObject({ rest_cents: 0, endstand_cents: 6_000_000, abgeschlossen: true })
    // Zurück auf die Vorgabe
    await sende(`/api/budget-lines/${z.id}/prognose`, { rest_cents: null, abgeschlossen: false }, 'PUT')
    expect(await zeileVon()).toMatchObject({ rest_cents: 4_000_000, rest_gesetzt: false, gesetzt_von: null })
    expect((await sende(`/api/budget-lines/${z.id}/prognose`, { rest_cents: -1 }, 'PUT')).status).toBe(400)
  })

  it('Fassung kopieren, eine Zeile ändern, eine löschen: der Vergleich zeigt genau diese zwei', async () => {
    const p = await projekt()
    const f = (await sende(`/api/projects/${p}/budget-versions`, { name: 'Vorkalkulation' })).daten
    for (const [d, art, cent] of [['Kamera', 5, 3_000_000], ['Regie', 3, 8_000_000], ['Büro', 10, 400_000]] as const) {
      await sende(`/api/budget-versions/${f.id}/lines`, { description: d, cost_group: art, quantity: 1, unit_price_cents: cent })
    }
    const kopie = await sende(`/api/budget-versions/${f.id}/kopie`, { name: 'Abschlusskalkulation' })
    expect(kopie.status).toBe(201)
    expect(kopie.daten).toMatchObject({ name: 'Abschlusskalkulation', schema: 'ffa', status: 'Entwurf' })
    const zeilen = (await hole(`/api/budget-versions/${kopie.daten.id}/lines`, tokenInhaber)).daten as any[]
    expect(zeilen).toHaveLength(3)
    const kamera = zeilen.find((z) => z.description === 'Kamera')
    await sende(`/api/budget-lines/${kamera.id}`, { ...kamera, unit_price_cents: 3_500_000 }, 'PUT')
    await hole(`/api/budget-lines/${zeilen.find((z) => z.description === 'Büro').id}`, tokenInhaber, { method: 'DELETE' })
    const v = (await hole(`/api/projects/${p}/budget-versions/vergleich?a=${f.id}&b=${kopie.daten.id}`, tokenInhaber)).daten
    expect(v.unterschiede).toBe(2)
    const alle = v.gruppen.flatMap((g: any) => g.zeilen)
    expect(alle.filter((z: any) => z.art !== 'beide' || z.diff_cents !== 0).map((z: any) => [z.description, z.art, z.diff_cents]))
      .toEqual([['Kamera', 'beide', 500_000], ['Büro', 'nur_a', -400_000]])
    // CSV im selben Aufbau, und eine fremde Fassung ergibt 404
    const csv = await (await fetch(`${basis}/api/projects/${p}/budget-versions/vergleich?a=${f.id}&b=${kopie.daten.id}&format=csv`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })).text()
    expect(csv.replace(/^\ufeff/, '').split(/\r?\n/)[0]).toBe('Kostenart;Zeile;Vorkalkulation;Abschlusskalkulation;Differenz;Stand')
    expect(csv).toContain('10 Allgemeine Kosten;Büro;4000,00;;-4000,00;nur in A')
    const anderes = await projekt()
    const fremd = (await sende(`/api/projects/${anderes}/budget-versions`, { name: 'Fremd' })).daten
    expect((await hole(`/api/projects/${p}/budget-versions/vergleich?a=${f.id}&b=${fremd.id}`, tokenInhaber)).status).toBe(404)
  })

  it('Kostenstand je Kostenart, Belege ohne Kostenart in ihrer eigenen Zeile', async () => {
    const p = await projekt()
    const f = (await sende(`/api/projects/${p}/budget-versions`, { name: 'F' })).daten
    const technik = await sende(`/api/budget-versions/${f.id}/lines`, { description: 'Kamera', cost_group: 5, quantity: 1, unit_price_cents: 3_000_000 })
    await sende(`/api/budget-versions/${f.id}/lines`, { description: 'Gagen', cost_group: 3, quantity: 1, unit_price_cents: 10_000_000 })
    // Zwei Belege über zusammen 22.190 € in Kostenart 5 - einer über die Zeile, einer direkt
    await sende(`/api/projects/${p}/expenses`, { description: 'Verleih Rechnung 1', amount_cents: 1_500_000, budget_line_id: technik.daten.id })
    await sende(`/api/projects/${p}/expenses`, { description: 'Verleih Rechnung 2', amount_cents: 719_000, cost_group: 5 })
    await sende(`/api/projects/${p}/expenses`, { description: 'Taxi', amount_cents: 4_200 })
    expect((await sende(`/api/projects/${p}/expenses`, { description: 'x', amount_cents: 1, cost_group: 0 })).status).toBe(400)
    const k = (await hole(`/api/projects/${p}/kostenstand`, tokenInhaber)).daten
    expect(k.budget_version.schema).toBe('ffa')
    const art5 = k.rows.find((r: any) => r.cost_group === 5)
    expect(art5).toMatchObject({ soll_cents: 3_000_000, ist_cents: 2_219_000, diff_cents: 781_000 })
    // Seit AP E1 steht der Beleg ohne Zeile als eigene Zeile der Kostenart
    expect(art5.zeilen).toEqual([
      expect.objectContaining({ description: 'Kamera', soll_cents: 3_000_000, ist_cents: 1_500_000, rest_cents: 1_500_000 }),
      expect.objectContaining({ description: 'Belege ohne Zeile', soll_cents: 0, ist_cents: 719_000, rest_cents: 0 }),
    ])
    expect(k.rows.find((r: any) => r.category === 'Ohne Kostenart')).toMatchObject({ soll_cents: 0, ist_cents: 4_200 })
    expect(k.rows.filter((r: any) => r.cost_group !== null)).toHaveLength(11)
    expect(k.rechenwerk.fertigungskosten).toBe(13_000_000)
  })
})

describe('Finanzierungsplan mit Status, Lücke und Raten (AP B2)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  /** Firma, Projekt, freie Kalkulation über 430.000 € und ein Finanzierungsplan mit sieben Geldgebern. */
  async function aufbau() {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Finanzierung GmbH', ?)", [nutzerId])).id
    const p = (await db.run('INSERT INTO projects (title, owner_id, company_id) VALUES (?, ?, ?)', ['Finanzierung B2', nutzerId, firma])).id
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K', schema: 'frei' })).daten
    await sende(`/api/budget-versions/${k.id}/lines`, { category: 'Alles', description: 'Alles', quantity: 1, unit_price_cents: 43_000_000 })
    const plan = (await sende(`/api/projects/${p}/financing-versions`, { name: 'Plan' })).daten
    const geldgeber: any[] = []
    for (const [quelle, cent, status] of [['FFA', 10_000_000, 'zugesagt'], ['DFFF', 8_500_000, 'ausgezahlt'], ['Sender', 12_000_000, 'zugesagt'],
      ['Nordmedia', 3_000_000, 'beantragt'], ['Verleih', 4_500_000, 'beantragt'], ['Weltvertrieb', 2_000_000, 'geplant'], ['Eigenmittel', 3_000_000, 'geplant']] as const) {
      geldgeber.push((await sende(`/api/financing-versions/${plan.id}/entries`, { source: quelle, type: 'Förderung', amount_cents: cent, status })).daten)
    }
    return { firma, p, plan, geldgeber }
  }

  it('eine Sicherung bringt Geldgeber mit allen Angaben und ihren Raten zurück', async () => {
    const a = await aufbau()
    const region = (await sende(`/api/projects/${a.p}/regionen`, { name: 'Hamburg' })).daten
    const regionId = (region.regionen ?? [region])[0].id
    const [ffa, dfff] = a.geldgeber
    await sende(`/api/financing-entries/${ffa.id}`, {
      ...ffa, applied_on: '2026-10-01', granted_on: '2026-11-01', reference: 'AZ 4711',
      recoupment_rank: 2, recoupment_terms: 'nach Erlösen', region_id: regionId, regional_effect_bp: 15000,
    }, 'PUT')
    await sende(`/api/financing-entries/${ffa.id}/raten`, { label: 'Drehbeginn', due_on: '2027-03-01', amount_cents: 6_000_000, received_on: '2027-03-05' })
    await sende(`/api/financing-entries/${ffa.id}/raten`, { label: 'Rohschnitt', due_on: '2027-06-01', amount_cents: 4_000_000 })
    await sende(`/api/financing-entries/${dfff.id}/raten`, { label: 'Vertrag', amount_cents: 8_500_000 })

    const sicherung = (await hole(`/api/projects/${a.p}/backup`, tokenInhaber)).daten
    expect(sicherung.data.financing_installments).toHaveLength(3)
    const zurueck = await sende('/api/projects/import', { data: sicherung })
    expect(zurueck.status).toBe(201)
    expect(zurueck.daten.bericht.ausgelassen.filter((x: any) => x.tabelle.startsWith('financing'))).toEqual([])

    const kopie = zurueck.daten.projectId
    const plan = (await hole(`/api/projects/${kopie}/financing-versions`, tokenInhaber)).daten[0]
    const liste = (await hole(`/api/financing-versions/${plan.id}/entries`, tokenInhaber)).daten as any[]
    expect(liste.map((e) => [e.source, e.amount_cents, e.status])).toEqual(
      (await hole(`/api/financing-versions/${a.plan.id}/entries`, tokenInhaber)).daten.map((e: any) => [e.source, e.amount_cents, e.status]))
    const regionKopie = (await db.get('SELECT id FROM regions WHERE project_id = ?', [kopie])).id
    expect(liste[0]).toMatchObject({
      applied_on: '2026-10-01', granted_on: '2026-11-01', reference: 'AZ 4711', recoupment_rank: 2,
      recoupment_terms: 'nach Erlösen', region_id: regionKopie, regional_effect_bp: 15000,
    })
    // Jede Rate steht am selben Geldgeber wie vorher, nicht am alten Eintrag
    expect(liste.slice(0, 3).map((e) => e.raten.map((r: any) => [r.label, r.due_on, r.amount_cents, r.received_on]))).toEqual([
      [['Drehbeginn', '2027-03-01', 6_000_000, '2027-03-05'], ['Rohschnitt', '2027-06-01', 4_000_000, null]],
      [['Vertrag', null, 8_500_000, null]],
      [],
    ])
    // Und das Original hat seine noch
    expect((await db.get('SELECT COUNT(*)::int AS n FROM financing_installments WHERE entry_id IN (?, ?)', [ffa.id, dfff.id])).n).toBe(3)
  })

  it('eine Sicherung bringt Motivvertrag, Kamerabericht, Casting, Zimmer, Reisetage und Anmerkungen zurück (Fund 361)', async () => {
    const { p } = await aufbau()
    const neu = async (sql: string, werte: any[]) => (await db.run(sql, werte)).id
    const motiv = await neu('INSERT INTO locations (project_id, name) VALUES (?, ?)', [p, 'Deich'])
    await neu('INSERT INTO location_releases (location_id, owner_name, fee_cents, special_conditions) VALUES (?, ?, ?, ?)', [motiv, 'Hinnerk Boie', 25_000, 'Nur bei Ebbe'])
    const tag = await neu("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-03-01')", [p])
    const szene = await neu("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'DEICH')", [p])
    const shot = await neu('INSERT INTO shots (project_id, scene_id, shot_number) VALUES (?, ?, ?)', [p, szene, '1'])
    const bericht = await neu("INSERT INTO camera_reports (shoot_day_id, camera, magazine) VALUES (?, 'A', 'A001')", [tag])
    await neu("INSERT INTO camera_takes (camera_report_id, shot_id, scene_number, take_number, circle, notes) VALUES (?, ?, '1', 3, true, 'Möwe im Bild')", [bericht, shot])
    const figur = await neu("INSERT INTO characters (project_id, name) VALUES (?, 'Johanna')", [p])
    const mara = await neu('INSERT INTO "cast" (project_id, character_id, actor_name) VALUES (?, ?, ?)', [p, figur, 'Mara Lind'])
    const anfrage = await neu("INSERT INTO casting_requests (project_id, subject) VALUES (?, 'Gesucht')", [p])
    const rolle = await neu("INSERT INTO casting_request_roles (request_id, character_id, role_name, fee_per_day_cents) VALUES (?, ?, 'Johanna', 60000)", [anfrage, figur])
    await neu("INSERT INTO casting_proposals (request_id, role_id, actor_name, taken_cast_id) VALUES (?, ?, 'Mara Lind', ?)", [anfrage, rolle, mara])
    const haus = await neu("INSERT INTO accommodations (project_id, name, check_in, check_out) VALUES (?, 'Pension Priel', '2027-02-28', '2027-03-05')", [p])
    await neu("INSERT INTO accommodation_rooms (accommodation_id, room_label, person_type, person_id, nights) VALUES (?, '12', 'cast', ?, 5)", [haus, mara])
    const reise = await neu("INSERT INTO trips (project_id, person_type, person_id, purpose, from_date, to_date) VALUES (?, 'cast', ?, 'Dreh', '2027-03-01', '2027-03-02')", [p, mara])
    await neu("INSERT INTO trip_days (trip_id, day_date, lunch, lunch_manual) VALUES (?, '2027-03-01', true, true)", [reise])
    const schnitt = await neu("INSERT INTO cuts (project_id, label) VALUES (?, 'Rohschnitt 1')", [p])
    const runde = await neu('INSERT INTO reviews (project_id, cut_id, recipient_name) VALUES (?, ?, ?)', [p, schnitt, 'Redaktion'])
    await neu("INSERT INTO review_notes (review_id, at_seconds, body, author) VALUES (?, 134, 'Ton zu laut', 'Redaktion')", [runde])

    const sicherung = (await hole(`/api/projects/${p}/backup`, tokenInhaber)).daten
    const acht = ['location_releases', 'camera_reports', 'camera_takes', 'casting_request_roles', 'casting_proposals', 'accommodation_rooms', 'trip_days', 'review_notes']
    expect(Object.fromEntries(acht.map((t) => [t, sicherung.data[t]?.length ?? 0]))).toEqual(Object.fromEntries(acht.map((t) => [t, 1])))
    const zurueck = await sende('/api/projects/import', { data: sicherung })
    expect(zurueck.status).toBe(201)
    expect(zurueck.daten.bericht.ausgelassen.filter((x: any) => acht.includes(x.tabelle))).toEqual([])

    // Alles hängt an den neuen Zeilen, nichts am alten Projekt
    const k = zurueck.daten.projectId
    const eins = async (sql: string) => db.get(sql, [k]) as Promise<any>
    expect(await eins('SELECT r.owner_name, r.fee_cents, r.special_conditions FROM location_releases r JOIN locations l ON l.id = r.location_id WHERE l.project_id = ?'))
      .toMatchObject({ owner_name: 'Hinnerk Boie', fee_cents: 25_000, special_conditions: 'Nur bei Ebbe' })
    expect(await eins(`SELECT t.take_number, t.notes, t.circle, s.project_id AS shot_projekt FROM camera_takes t JOIN camera_reports b ON b.id = t.camera_report_id
      JOIN shoot_days d ON d.id = b.shoot_day_id JOIN shots s ON s.id = t.shot_id WHERE d.project_id = ?`)).toMatchObject({ take_number: 3, notes: 'Möwe im Bild', shot_projekt: k })
    expect(await eins(`SELECT v.actor_name, r.role_name, c.project_id AS figur_projekt, b.project_id AS besetzung_projekt FROM casting_proposals v JOIN casting_requests a ON a.id = v.request_id
      JOIN casting_request_roles r ON r.id = v.role_id AND r.request_id = a.id JOIN characters c ON c.id = r.character_id JOIN "cast" b ON b.id = v.taken_cast_id WHERE a.project_id = ?`))
      .toMatchObject({ actor_name: 'Mara Lind', role_name: 'Johanna', figur_projekt: k, besetzung_projekt: k })
    expect(await eins('SELECT z.room_label, z.nights, b.project_id AS person_projekt FROM accommodation_rooms z JOIN accommodations h ON h.id = z.accommodation_id JOIN "cast" b ON b.id = z.person_id WHERE h.project_id = ?'))
      .toMatchObject({ room_label: '12', nights: 5, person_projekt: k })
    expect(await eins('SELECT t.lunch_manual FROM trip_days t JOIN trips r ON r.id = t.trip_id WHERE r.project_id = ?')).toBeTruthy()
    expect(await eins('SELECT n.body, n.at_seconds FROM review_notes n JOIN reviews r ON r.id = n.review_id WHERE r.project_id = ?')).toMatchObject({ body: 'Ton zu laut', at_seconds: 134 })
    // Und das Original hat seines noch
    for (const [t, spalte, id] of [['camera_takes', 'camera_report_id', bericht], ['trip_days', 'trip_id', reise], ['review_notes', 'review_id', runde]] as const) {
      expect((await db.get(`SELECT COUNT(*)::int AS n FROM ${t} WHERE ${spalte} = ?`, [id])).n, t).toBe(1)
    }
  })

  it('keine Kindtabelle fehlt in der Sicherung, und jeder Verweis findet beim Zurückspielen sein Ziel', async () => {
    const { p } = await aufbau()
    const drin = new Set(Object.keys((await hole(`/api/projects/${p}/backup`, tokenInhaber)).daten.data))
    const verweise = ((await db.all(`SELECT c.conrelid::regclass::text AS kind, a.attname AS spalte, c.confrelid::regclass::text AS eltern, c.confdeltype AS weg, a.attnotnull AS pflicht
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1] WHERE c.contype = 'f'`, [])) as any[])
      .map((v) => ({ ...v, kind: v.kind.replace(/"/g, ''), eltern: v.eltern.replace(/"/g, '') }))
    // Rechnungen gehören der Firma, Mails dem alten Projekt - mit Absicht nicht in der Kopie
    const ABSICHT = new Set(['invoice_items', 'invoice_payments', 'invoice_reminders', 'email_outbox', 'email_attachments', 'email_log', 'deleted_items'])
    const fehlt = verweise.filter((v) => v.weg === 'c' && v.pflicht && drin.has(v.eltern) && v.eltern !== 'projects' && !drin.has(v.kind) && !ABSICHT.has(v.kind))
    expect([...new Set(fehlt.map((v) => `${v.kind} (an ${v.eltern})`))]).toEqual([])

    const { zielVon } = await import('../lib/wiederherstellung')
    const sonderfall = new Set(['project_id', 'company_id', 'client_id', 'contact_id', 'agency_id', 'user_id', 'created_by', 'owner_id'])
    const ohneZiel = verweise.filter((v) => drin.has(v.kind) && drin.has(v.eltern) && !ABSICHT.has(v.kind) && !sonderfall.has(v.spalte) && zielVon(v.kind, v.spalte) !== v.eltern)
    expect(ohneZiel.map((v) => `${v.kind}.${v.spalte} -> ${v.eltern}`)).toEqual([])
  })

  it('sieben Geldgeber decken die Kalkulation: Lücke 0, zugesagt, ausgezahlt, nicht zugesagt; kein Konflikt', async () => {
    const a = await aufbau()
    expect(a.geldgeber[0]).toMatchObject({ status: 'zugesagt', confirmed: true })
    expect(a.geldgeber[3]).toMatchObject({ status: 'beantragt', confirmed: false })
    const stand = (await hole(`/api/financing-versions/${a.plan.id}/stand`, tokenInhaber)).daten
    expect(stand).toMatchObject({
      herstellungskosten_cents: 43_000_000, summe_cents: 43_000_000, luecke_cents: 0,
      zugesagt_cents: 30_500_000, ausgezahlt_cents: 8_500_000, nicht_zugesagt_cents: 12_500_000, ueberfinanziert_cents: 0,
    })
    const konflikte = (await hole(`/api/projects/${a.p}/conflicts`, tokenInhaber)).daten as any[]
    expect(konflikte.some((k) => /Finanzierungslücke/.test(k.message))).toBe(false)
    // Um 10.000 € erhöht: überfinanziert
    await sende(`/api/financing-entries/${a.geldgeber[6].id}`, { ...a.geldgeber[6], amount_cents: 4_000_000 }, 'PUT')
    expect((await hole(`/api/financing-versions/${a.plan.id}/stand`, tokenInhaber)).daten.ueberfinanziert_cents).toBe(1_000_000)
    // Unbekannter Stand und falsches Datum werden abgelehnt
    expect((await sende(`/api/financing-entries/${a.geldgeber[6].id}`, { ...a.geldgeber[6], status: 'erledigt' }, 'PUT')).status).toBe(400)
    expect((await sende(`/api/financing-entries/${a.geldgeber[6].id}`, { ...a.geldgeber[6], granted_on: '15.11.2026' }, 'PUT')).status).toBe(400)
  })

  it('der alte Schalter "bestätigt" wird "zugesagt"', async () => {
    const a = await aufbau()
    // Wie die Seite vor AP B2: der ganze Eintrag, mit dem Schalter statt des Stands
    const { status: _status, ...ohneStand } = a.geldgeber[5]
    const alt = await sende(`/api/financing-entries/${a.geldgeber[5].id}`, { ...ohneStand, confirmed: true }, 'PUT')
    expect(alt.daten).toMatchObject({ status: 'zugesagt', confirmed: true })
  })

  it('Raten: über dem Betrag meldet sich; eine überfällige Rate steht in Abschlussprüfung und "Was anliegt"', async () => {
    const a = await aufbau()
    const ffa = a.geldgeber[0]
    expect((await sende(`/api/financing-entries/${ffa.id}/raten`, { label: 'Drehbeginn', due_on: '2026-03-01', amount_cents: 6_000_000, received_on: '2026-03-05' })).status).toBe(201)
    const ueberfaellig = await sende(`/api/financing-entries/${ffa.id}/raten`, { label: 'Rohschnittabnahme', due_on: '2026-06-01', amount_cents: 4_000_000 })
    expect(ueberfaellig.status).toBe(201)
    let liste = (await hole(`/api/financing-versions/${a.plan.id}/entries`, tokenInhaber)).daten as any[]
    expect(liste[0]).toMatchObject({ raten_summe_cents: 10_000_000, raten_ueber_betrag: false })
    expect(liste[0].raten.map((r: any) => r.label)).toEqual(['Drehbeginn', 'Rohschnittabnahme'])
    await sende(`/api/financing-entries/${ffa.id}/raten`, { label: 'Schluss', amount_cents: 100 })
    liste = (await hole(`/api/financing-versions/${a.plan.id}/entries`, tokenInhaber)).daten as any[]
    expect(liste[0].raten_ueber_betrag).toBe(true)
    expect((await hole(`/api/financing-versions/${a.plan.id}/stand`, tokenInhaber)).daten.ausgezahlt_cents).toBe(8_500_000 + 6_000_000)

    const abschluss = (await hole(`/api/projects/${a.p}/abschluss`, tokenInhaber)).daten
    const raten = (abschluss.punkte ?? abschluss.offen ?? []).find((x: any) => x.schluessel === 'raten')
    expect(raten).toMatchObject({ anzahl: 1, blockiert: true })
    const anliegen = (await hole(`/api/companies/${a.firma}/anliegen`, tokenInhaber)).daten.punkte as any[]
    expect(anliegen.find((x) => x.art === 'rate')).toMatchObject({ titel: 'Rate von FFA überfällig', stufe: 'dringend' })
    // Eingegangen: nicht mehr überfällig
    await sende(`/api/financing-raten/${ueberfaellig.daten.id}`, { received_on: '2026-06-10' }, 'PUT')
    expect(((await hole(`/api/companies/${a.firma}/anliegen`, tokenInhaber)).daten.punkte as any[]).some((x) => x.art === 'rate')).toBe(false)
    expect((await sende(`/api/financing-raten/${ueberfaellig.daten.id}`, { due_on: 'Drehbeginn' }, 'PUT')).status).toBe(400)
  })
})

describe('Cashflowplan (AP E2)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  it('zwei Zeilen auf "Drehzeit", eine ohne Zeitraum; zweite Rate nach Drehende - Unterdeckung, vorgezogen keine', async () => {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Cashflow GmbH', ?)", [nutzerId])).id
    const p = (await db.run('INSERT INTO projects (title, owner_id, company_id) VALUES (?, ?, ?)', ['Cashflow E2', nutzerId, firma])).id
    // Drehzeit 02.03. bis 13.03.2026; der Reservetag am 15.03. zählt nicht
    for (const [nr, datum, stand] of [[1, '2026-03-02', 'Geplant'], [2, '2026-03-13', 'Geplant'], [3, '2026-03-15', 'Reserve']] as const) {
      await db.run('INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, ?, ?, ?)', [p, nr, datum, stand])
    }
    await db.run("INSERT INTO project_events (project_id, title, start_date, type) VALUES (?, 'Rohschnittabnahme', '2026-03-27', 'Meilenstein')", [p])
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K', schema: 'frei' })).daten
    const kamera = (await sende(`/api/budget-versions/${k.id}/lines`, { category: 'Technik', description: 'Kamera', quantity: 1, unit_price_cents: 3_000_000 })).daten
    const gagen = (await sende(`/api/budget-versions/${k.id}/lines`, { category: 'Gagen', description: 'Gagen', quantity: 1, unit_price_cents: 6_000_000 })).daten
    await sende(`/api/budget-versions/${k.id}/lines`, { category: 'Versicherung', description: 'Versicherung', quantity: 1, unit_price_cents: 500_000 })
    const gesetzt = await sende(`/api/budget-versions/${k.id}/zeitraum`, { ids: [kamera.id, gagen.id], phase: 'drehzeit' })
    expect(gesetzt.daten).toEqual({ geaendert: 2, von: '2026-03-02', bis: '2026-03-13' })

    const plan = (await sende(`/api/projects/${p}/financing-versions`, { name: 'Plan' })).daten
    const sender = (await sende(`/api/financing-versions/${plan.id}/entries`, { source: 'Sender', type: 'Förderung', amount_cents: 10_000_000, status: 'zugesagt' })).daten
    await sende(`/api/financing-entries/${sender.id}/raten`, { label: 'Drehbeginn', due_on: '2026-03-02', amount_cents: 4_000_000 })
    const zweite = (await sende(`/api/financing-entries/${sender.id}/raten`, { label: 'Abnahme', due_on: '2026-04-01', amount_cents: 6_000_000 })).daten

    const cf = (await hole(`/api/projects/${p}/cashflow?raster=woche`, tokenInhaber)).daten
    // 90.000 € über 12 Tage: 7 Tage in der ersten Woche, 5 in der zweiten
    expect(cf.perioden.map((x: any) => [x.schluessel, x.einnahmen_cents, x.ausgaben_plan_cents, x.saldo_aufgelaufen_cents, x.unterdeckung])).toEqual([
      ['2026-03-02', 4_000_000, 5_250_000, -1_250_000, true],
      ['2026-03-09', 0, 3_750_000, -5_000_000, true],
      ['2026-03-16', 0, 0, -5_000_000, true],
      ['2026-03-23', 0, 0, -5_000_000, true],
      ['2026-03-30', 6_000_000, 0, 1_000_000, false],
    ])
    expect(cf.perioden[0].ereignisse.map((x: any) => x.titel)).toEqual(['Drehbeginn'])
    expect(cf.perioden[1].ereignisse.map((x: any) => x.titel)).toEqual(['Drehende'])
    expect(cf.perioden[3].ereignisse.map((x: any) => x.titel)).toEqual(['Rohschnittabnahme'])
    expect(cf.nicht_terminiert.ausgaben).toEqual([{ bezeichnung: 'Versicherung', cents: 500_000 }])
    expect(cf.drehzeit).toEqual({ von: '2026-03-02', bis: '2026-03-13' })
    // Im Monatsraster dieselben Summen
    const monat = (await hole(`/api/projects/${p}/cashflow?raster=monat`, tokenInhaber)).daten
    expect(monat.perioden.map((x: any) => x.schluessel)).toEqual(['2026-03', '2026-04'])
    expect(monat.summen).toEqual(cf.summen)

    // Zweite Rate vorziehen: das Minus verschwindet
    expect((await sende(`/api/financing-raten/${zweite.id}`, { due_on: '2026-03-02' }, 'PUT')).status).toBe(200)
    const danach = (await hole(`/api/projects/${p}/cashflow?raster=woche`, tokenInhaber)).daten
    expect(danach.erste_unterdeckung).toBeNull()

    // CSV im Aufbau der Tabelle
    const csv = await (await fetch(`${basis}/api/projects/${p}/cashflow?raster=woche&format=csv`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })).text()
    const zeilen = csv.replace(/^\ufeff/, '').split(/\r?\n/)
    expect(zeilen[0]).toBe('Woche;Ereignisse;Einnahmen;Ausgaben laut Plan;Ausgaben laut Belegen;Saldo;Saldo aufgelaufen;Stand')
    expect(zeilen[1]).toBe('2026-03-02 bis 2026-03-08;Drehbeginn;100000,00;52500,00;0,00;47500,00;47500,00;')
    expect(csv).toContain('Nicht terminiert;Versicherung;;5000,00;;;;')
  })

  it('der Zeitraum einer Zeile: beide Enden oder keins, Ende nicht vor Anfang; wer ihn nicht schickt, behält ihn', async () => {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Zeitraum GmbH', ?)", [nutzerId])).id
    const p = (await db.run('INSERT INTO projects (title, owner_id, company_id) VALUES (?, ?, ?)', ['Zeitraum E2', nutzerId, firma])).id
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K', schema: 'frei' })).daten
    const z = (await sende(`/api/budget-versions/${k.id}/lines`, { category: 'Technik', description: 'Licht', quantity: 1, unit_price_cents: 100_000 })).daten
    expect((await sende(`/api/budget-lines/${z.id}`, { ...z, spend_from: '2026-05-04' }, 'PUT')).status).toBe(400)
    expect((await sende(`/api/budget-lines/${z.id}`, { ...z, spend_from: '2026-05-10', spend_until: '2026-05-04' }, 'PUT')).status).toBe(400)
    expect((await sende(`/api/budget-lines/${z.id}`, { ...z, spend_from: '04.05.2026', spend_until: '2026-05-10' }, 'PUT')).status).toBe(400)
    const ok = await sende(`/api/budget-lines/${z.id}`, { ...z, spend_from: '2026-05-04', spend_until: '2026-05-10' }, 'PUT')
    expect(ok.daten).toMatchObject({ spend_from: '2026-05-04', spend_until: '2026-05-10' })
    // Wie die Zeile vor AP E2: ohne die zwei Felder - der Zeitraum bleibt
    const { spend_from: _a, spend_until: _b, ...ohne } = ok.daten
    expect((await sende(`/api/budget-lines/${z.id}`, { ...ohne, description: 'Licht und Strom' }, 'PUT')).daten).toMatchObject({ description: 'Licht und Strom', spend_from: '2026-05-04' })
    // Die Kopie einer Fassung übernimmt den Zeitraum
    const kopie = (await sende(`/api/budget-versions/${k.id}/kopie`, {})).daten
    const zeilen = (await hole(`/api/budget-versions/${kopie.id}/lines`, tokenInhaber)).daten as any[]
    expect(zeilen[0]).toMatchObject({ spend_from: '2026-05-04', spend_until: '2026-05-10' })
    // Leeren geht; ohne Drehtag gibt es keine Drehzeit
    expect((await sende(`/api/budget-lines/${z.id}`, { ...ohne, spend_from: null, spend_until: '' }, 'PUT')).daten).toMatchObject({ spend_from: null, spend_until: null })
    const ohneDreh = await sende(`/api/budget-versions/${k.id}/zeitraum`, { ids: [z.id], phase: 'drehzeit' })
    expect(ohneDreh.status).toBe(400)
    expect(ohneDreh.fehler).toMatch(/kein Drehtag/)
  })
})

describe('Rückstellungen, Beistellungen, Rückflussrang (AP E4)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  async function projektMitFirma(titel: string) {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Rückstellung GmbH', ?)", [nutzerId])).id
    return (await db.run('INSERT INTO projects (title, owner_id, company_id) VALUES (?, ?, ?)', [titel, nutzerId, firma])).id
  }

  it('50.000 €, davon 20.000 € zurückgestellt: Finanzierungsplan, Lücke, Kostenstand, Cashflow; 60.000 € abgelehnt', async () => {
    const p = await projektMitFirma('Rückstellung E4')
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K', schema: 'frei' })).daten
    const z = (await sende(`/api/budget-versions/${k.id}/lines`, { category: 'Gagen', description: 'Regie', quantity: 1, unit_price_cents: 5_000_000 })).daten
    const plan = (await sende(`/api/projects/${p}/financing-versions`, { name: 'Plan' })).daten
    await sende(`/api/financing-versions/${plan.id}/entries`, { source: 'Sender', type: 'Förderung', amount_cents: 1_000_000, status: 'zugesagt' })
    const vorher = (await hole(`/api/financing-versions/${plan.id}/stand`, tokenInhaber)).daten
    expect(vorher.luecke_cents).toBe(4_000_000)

    const gesetzt = await sende(`/api/budget-lines/${z.id}`, { ...z, deferred_cents: 2_000_000 }, 'PUT')
    expect(gesetzt.daten).toMatchObject({ deferred_cents: 2_000_000, in_kind_cents: 0 })
    const stand = (await hole(`/api/financing-versions/${plan.id}/stand`, tokenInhaber)).daten
    expect(stand.aus_kalkulation).toEqual([{ art: 'rueckstellungen', source: 'Rückstellungen (aus der Kalkulation)', amount_cents: 2_000_000 }])
    expect(stand).toMatchObject({ luecke_cents: 2_000_000, summe_cents: 3_000_000, zugesagt_cents: 3_000_000 })
    // Dashboard und Konfliktradar rechnen genauso
    expect((await hole(`/api/projects/${p}/stats`, tokenInhaber)).daten.financing_total_cents).toBe(3_000_000)

    // Zusammen mehr als die Zeile: abgelehnt, auch über die Beistellung
    expect((await sende(`/api/budget-lines/${z.id}`, { ...z, deferred_cents: 6_000_000 }, 'PUT')).status).toBe(400)
    // 20.000 € zurückgestellt plus 35.000 € beigestellt sind mehr als 50.000 €
    expect((await sende(`/api/budget-lines/${z.id}`, { ...gesetzt.daten, in_kind_cents: 3_500_000 }, 'PUT')).status).toBe(400)
    expect((await sende(`/api/budget-lines/${z.id}`, { ...z, deferred_cents: -1 }, 'PUT')).status).toBe(400)
    // Wer die Felder nicht schickt, behält sie
    const { deferred_cents: _r, in_kind_cents: _b, ...ohne } = gesetzt.daten
    expect((await sende(`/api/budget-lines/${z.id}`, { ...ohne, description: 'Regie und Buch' }, 'PUT')).daten.deferred_cents).toBe(2_000_000)
    // Die Zeilensumme unter die Rückstellung senken geht nicht
    expect((await sende(`/api/budget-lines/${z.id}`, { ...ohne, unit_price_cents: 1_000_000 }, 'PUT')).status).toBe(400)

    // Kostenstand: noch zu erwarten 30.000 €, Endstand bleibt 50.000 €
    const ks = (await hole(`/api/projects/${p}/kostenstand`, tokenInhaber)).daten
    const zeile = ks.rows.flatMap((r: any) => r.zeilen).find((x: any) => x.id === z.id)
    expect(zeile).toMatchObject({ rest_cents: 3_000_000, zurueckgestellt_cents: 2_000_000, endstand_cents: 5_000_000, abweichung_cents: 0 })
    expect(ks.totals).toMatchObject({ rest_cents: 3_000_000, endstand_cents: 5_000_000 })

    // Cashflow: 30.000 € fließen
    await sende(`/api/budget-lines/${z.id}`, { ...ohne, description: 'Regie', spend_from: '2027-01-04', spend_until: '2027-01-10' }, 'PUT')
    const cf = (await hole(`/api/projects/${p}/cashflow?raster=woche`, tokenInhaber)).daten
    expect(cf.summen.ausgaben_plan_cents).toBe(3_000_000)
  })

  it('Rückflussrang je Geldgeber: Zahl und Bedingungen, im Förderantrag; ungültig abgelehnt', async () => {
    const p = await projektMitFirma('Rang E4')
    const plan = (await sende(`/api/projects/${p}/financing-versions`, { name: 'Plan' })).daten
    const g = (await sende(`/api/financing-versions/${plan.id}/entries`, { source: 'Verleih', type: 'Verleih', amount_cents: 500_000, recoupment_rank: 1, recoupment_terms: 'Vorkosten zuerst' })).daten
    expect(g).toMatchObject({ recoupment_rank: 1, recoupment_terms: 'Vorkosten zuerst' })
    expect((await sende(`/api/financing-entries/${g.id}`, { ...g, recoupment_rank: 0 }, 'PUT')).status).toBe(400)
    expect((await sende(`/api/financing-entries/${g.id}`, { ...g, recoupment_rank: 1.5 }, 'PUT')).status).toBe(400)
    // Wer den Rang nicht schickt, behält ihn
    const { recoupment_rank: _r, recoupment_terms: _t, ...ohne } = g
    expect((await sende(`/api/financing-entries/${g.id}`, { ...ohne, amount_cents: 600_000 }, 'PUT')).daten).toMatchObject({ recoupment_rank: 1, recoupment_terms: 'Vorkosten zuerst' })
    expect((await sende(`/api/financing-entries/${g.id}`, { ...g, recoupment_rank: null }, 'PUT')).daten.recoupment_rank).toBeNull()
    await sende(`/api/financing-entries/${g.id}`, { ...g, recoupment_rank: 2 }, 'PUT')
    const antrag = (await hole(`/api/projects/${p}/foerderantrag/export`, tokenInhaber)).daten
    expect(antrag.financing.entries[0]).toMatchObject({ source: 'Verleih', recoupment_rank: 2, recoupment_terms: 'Vorkosten zuerst' })
  })

  it('Kosten übernehmen kürzt eine Rückstellung, die nicht mehr in die Zeile passt', async () => {
    const p = await projektMitFirma('Kürzen E4')
    const motiv = (await db.run("INSERT INTO locations (project_id, name, rental_fee) VALUES (?, 'Hafen', 50000)", [p])).id
    const tage: number[] = []
    for (let i = 0; i < 2; i++) {
      const tag = (await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, ?, ?)', [p, i + 1, `2027-02-0${i + 1}`])).id
      const szene = (await db.run('INSERT INTO scenes (project_id, scene_number, location_id) VALUES (?, ?, ?)', [p, String(i + 1), motiv])).id
      await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tag, szene])
      tage.push(tag)
    }
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K' })).daten
    await sende(`/api/budget-versions/${k.id}/kosten-uebernehmen`, {})
    let zeile = ((await hole(`/api/budget-versions/${k.id}/lines`, tokenInhaber)).daten as any[]).find((x) => x.source_key === `motiv:${motiv}`)
    expect(zeile.total_cents).toBe(100_000)
    await sende(`/api/budget-lines/${zeile.id}`, { ...zeile, deferred_cents: 70_000, in_kind_cents: 30_000 }, 'PUT')
    // Ein Drehtag fällt weg: 50.000 Cent - die Rückstellung passt noch, die Beistellung nicht mehr
    await db.run('DELETE FROM shoot_day_scenes WHERE shoot_day_id = ?', [tage[1]])
    await sende(`/api/budget-versions/${k.id}/kosten-uebernehmen`, {})
    zeile = ((await hole(`/api/budget-versions/${k.id}/lines`, tokenInhaber)).daten as any[]).find((x) => x.source_key === `motiv:${motiv}`)
    expect(zeile).toMatchObject({ total_cents: 50_000, deferred_cents: 50_000, in_kind_cents: 0 })
  })
})

describe('Regionaleffekt und deutsche Kosten (AP E3)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  async function projektMitFirma(titel: string) {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Region GmbH', ?)", [nutzerId])).id
    return (await db.run('INSERT INTO projects (title, owner_id, company_id) VALUES (?, ?, ?)', [titel, nutzerId, firma])).id
  }

  it('Förderung 200.000 € mit 150 % in NRW: 250.000 € zugeordnet nicht erfüllt, weitere 50.000 € erfüllt', async () => {
    const p = await projektMitFirma('Region E3')
    const nrw = (await sende(`/api/projects/${p}/regionen`, { name: 'NRW' })).daten
    const hh = (await sende(`/api/projects/${p}/regionen`, { name: 'Hamburg' })).daten
    expect((await sende(`/api/projects/${p}/regionen`, { name: 'nrw' })).status).toBe(400)
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K', schema: 'frei' })).daten
    const a = (await sende(`/api/budget-versions/${k.id}/lines`, { category: 'Gagen', description: 'Stab Köln', quantity: 1, unit_price_cents: 25_000_000 })).daten
    const b = (await sende(`/api/budget-versions/${k.id}/lines`, { category: 'Technik', description: 'Licht', quantity: 1, unit_price_cents: 10_000_000 })).daten
    expect((await sende(`/api/budget-lines/${a.id}/regionen`, { anteile: [{ region_id: nrw.id, share_bp: 10_000 }] }, 'PUT')).status).toBe(200)
    // 60 % NRW und 50 % Hamburg: abgelehnt, mit Grund
    const zuviel = await sende(`/api/budget-lines/${b.id}/regionen`, { anteile: [{ region_id: nrw.id, share_bp: 6_000 }, { region_id: hh.id, share_bp: 5_000 }] }, 'PUT')
    expect(zuviel.status).toBe(400)
    expect(zuviel.fehler).toBe('Die Anteile ergeben zusammen 110 % - höchstens 100 %')
    // Eine Region aus einem fremden Projekt gilt nicht
    const fremd = await projektMitFirma('Fremd E3')
    const fremdeRegion = (await sende(`/api/projects/${fremd}/regionen`, { name: 'Bayern' })).daten
    expect((await sende(`/api/budget-lines/${b.id}/regionen`, { anteile: [{ region_id: fremdeRegion.id, share_bp: 1_000 }] }, 'PUT')).status).toBe(400)

    const plan = (await sende(`/api/projects/${p}/financing-versions`, { name: 'Plan' })).daten
    const foerderung = (await sende(`/api/financing-versions/${plan.id}/entries`, { source: 'Film- und Medienstiftung NRW', type: 'Förderung', amount_cents: 20_000_000, region_id: nrw.id, regional_effect_bp: 15_000 })).daten
    expect(foerderung).toMatchObject({ region_id: nrw.id, regional_effect_bp: 15_000 })
    expect((await sende(`/api/financing-entries/${foerderung.id}`, { ...foerderung, region_id: fremdeRegion.id }, 'PUT')).status).toBe(400)

    let u = (await hole(`/api/projects/${p}/regionen`, tokenInhaber)).daten.uebersicht
    expect(u.regionen.find((r: any) => r.name === 'NRW')).toMatchObject({ geplant_cents: 25_000_000, gefordert_cents: 30_000_000, differenz_cents: -5_000_000, erfuellt: false })
    expect(u.ohne_region.geplant_cents).toBe(10_000_000)
    // Weitere 50.000 € nach NRW: erfüllt
    await sende(`/api/budget-lines/${b.id}/regionen`, { anteile: [{ region_id: nrw.id, share_bp: 5_000 }, { region_id: hh.id, share_bp: 2_000 }] }, 'PUT')
    u = (await hole(`/api/projects/${p}/regionen`, tokenInhaber)).daten.uebersicht
    expect(u.regionen.map((r: any) => [r.name, r.geplant_cents, r.erfuellt])).toEqual([['NRW', 30_000_000, true], ['Hamburg', 2_000_000, null]])
    // Ein Beleg erbt die Aufteilung seiner Zeile
    await sende(`/api/projects/${p}/expenses`, { description: 'Lampen', amount_cents: 1_000_000, budget_line_id: b.id })
    u = (await hole(`/api/projects/${p}/regionen`, tokenInhaber)).daten.uebersicht
    expect(u.regionen.map((r: any) => r.bisher_cents)).toEqual([500_000, 200_000])
    expect(u.ohne_region.bisher_cents).toBe(300_000)

    // Die Zeilenliste trägt die Anteile, die Kopie nimmt sie und die Kennzeichen mit
    await sende(`/api/budget-lines/${b.id}`, { ...b, german_spend: false, internal: true }, 'PUT')
    const zeilen = (await hole(`/api/budget-versions/${k.id}/lines`, tokenInhaber)).daten as any[]
    expect(zeilen.find((z) => z.id === b.id)).toMatchObject({ german_spend: false, internal: true, regionen: [{ region_id: nrw.id, share_bp: 5_000 }, { region_id: hh.id, share_bp: 2_000 }] })
    expect(zeilen.find((z) => z.id === a.id)).toMatchObject({ german_spend: true, internal: false })
    const kopie = (await sende(`/api/budget-versions/${k.id}/kopie`, {})).daten
    const kopierte = (await hole(`/api/budget-versions/${kopie.id}/lines`, tokenInhaber)).daten as any[]
    expect(kopierte.find((z) => z.description === 'Licht')).toMatchObject({ german_spend: false, internal: true, regionen: [{ region_id: nrw.id, share_bp: 5_000 }, { region_id: hh.id, share_bp: 2_000 }] })
    // Wer die Kennzeichen nicht schickt, behält sie
    const { german_spend: _d, internal: _i, regionen: _r, ...ohne } = zeilen.find((z) => z.id === b.id)
    expect((await sende(`/api/budget-lines/${b.id}`, { ...ohne, description: 'Licht und Strom' }, 'PUT')).daten).toMatchObject({ german_spend: false, internal: true })

    // Region löschen: Anteile gehen mit, der Geldgeber verliert die Region
    expect((await hole(`/api/regionen/${hh.id}`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    expect((await db.all('SELECT * FROM budget_line_regions WHERE region_id = ?', [hh.id])).length).toBe(0)
  })

  it('Papierkorb: eine zurückgeholte Budgetzeile hat ihre Anteile wieder', async () => {
    const papierkorb = await import('../lib/papierkorb')
    const p = await projektMitFirma('Papierkorb E3')
    const nrw = (await sende(`/api/projects/${p}/regionen`, { name: 'NRW' })).daten
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K', schema: 'frei' })).daten
    const z = (await sende(`/api/budget-versions/${k.id}/lines`, { category: 'Gagen', description: 'Regie', quantity: 1, unit_price_cents: 1_000_000 })).daten
    await sende(`/api/budget-lines/${z.id}/regionen`, { anteile: [{ region_id: nrw.id, share_bp: 7_500 }] }, 'PUT')
    await papierkorb.inDenPapierkorb('budget_lines', z.id, { userId: nutzerId })
    await db.run('DELETE FROM budget_lines WHERE id = ?', [z.id])
    expect((await db.all('SELECT * FROM budget_line_regions WHERE budget_line_id = ?', [z.id])).length).toBe(0)
    const eintrag = (await papierkorb.inhalt(p)).find((e: any) => e.row_id === z.id)
    expect((await papierkorb.ausDemPapierkorb(eintrag.id, p)).wiederhergestellt).toBe(true)
    expect(await db.all('SELECT region_id, share_bp FROM budget_line_regions WHERE budget_line_id = ?', [z.id])).toEqual([{ region_id: nrw.id, share_bp: 7_500 }])
  })
})

describe('Motiv und Sets, Drehort-Angaben, Genehmigungen (AP C3)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const inTagen = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  async function projektMitFirma(titel: string) {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Motiv GmbH', ?)", [nutzerId])).id
    return (await db.run('INSERT INTO projects (title, owner_id, company_id) VALUES (?, ?, ?)', [titel, nutzerId, firma])).id
  }

  it('die Überschrift legt Motiv und Set an, findet das Set wieder und heilt einen Tippfehler', async () => {
    const { motivVerknuepfen } = await import('../lib/motive')
    const p = await projektMitFirma('Sets C3')
    const szene = async (titel: string) => {
      const id = (await db.run('INSERT INTO scenes (project_id, scene_number, title) VALUES (?, ?, ?)', [p, String(Math.random()).slice(2, 6), titel])).id
      await motivVerknuepfen(db, p, id, titel)
      return db.get('SELECT s.location_id, s.set_id, l.name AS motiv, st.name AS set_name FROM scenes s LEFT JOIN locations l ON l.id = s.location_id LEFT JOIN location_sets st ON st.id = s.set_id WHERE s.id = ?', [id]) as Promise<any>
    }
    const a = await szene('DEICH - KRONE')
    expect(a).toMatchObject({ motiv: 'Deich', set_name: 'Krone' })
    const b = await szene('Deich - krone')
    expect(b.set_id).toBe(a.set_id)
    // Tippfehler im Set einer Szene, die es allein benutzt: das Set folgt
    const c = await szene('DEICH - FUSS')
    const cId = (await db.get('SELECT id FROM scenes WHERE set_id = ?', [c.set_id]) as any).id
    await db.run('UPDATE scenes SET title = ? WHERE id = ?', ['DEICH - FUSSWEG', cId])
    await motivVerknuepfen(db, p, cId, 'DEICH - FUSSWEG')
    expect((await db.get('SELECT name FROM location_sets WHERE id = ?', [c.set_id]) as any).name).toBe('Fussweg')
    // Auf ein vorhandenes Set korrigiert: die Szene wechselt, das leere Set geht
    await motivVerknuepfen(db, p, cId, 'DEICH - KRONE')
    expect((await db.get('SELECT set_id FROM scenes WHERE id = ?', [cId]) as any).set_id).toBe(a.set_id)
    expect(await db.get('SELECT id FROM location_sets WHERE id = ?', [c.set_id])).toBeUndefined()
    // In der Szenenliste steht das Set
    const liste = (await hole(`/api/projects/${p}/scenes`, tokenInhaber)).daten as any[]
    expect(liste.every((x) => x.set_name === 'Krone')).toBe(true)
    // Ein Motiv mit Krankenhaus ist keine leere Hülle mehr: Es bleibt, wenn die Überschrift wechselt
    const einzeln = (await db.run('INSERT INTO scenes (project_id, scene_number, title) VALUES (?, ?, ?)', [p, '99', 'MOLE - ENDE'])).id
    await motivVerknuepfen(db, p, einzeln, 'MOLE - ENDE')
    const mole = (await db.get('SELECT location_id FROM scenes WHERE id = ?', [einzeln]) as any).location_id
    await db.run("UPDATE locations SET hospital_name = 'Klinikum Nord' WHERE id = ?", [mole])
    await motivVerknuepfen(db, p, einzeln, 'HAFENMOLE - ENDE')
    expect((await db.get('SELECT name FROM locations WHERE id = ?', [mole]) as any).name).toBe('Mole')
  })

  it('Sets von Hand: doppelt abgelehnt, umbenennen, löschen löst die Szenen; Drehort-Angaben bleiben, wenn sie nicht mitkommen', async () => {
    const p = await projektMitFirma('Sets Hand C3')
    const motiv = (await sende(`/api/projects/${p}/locations`, { name: 'Villa', hospital_name: 'St. Marien', basecamp: 'Parkplatz Süd', permit_required: true })).daten
    expect(motiv).toMatchObject({ hospital_name: 'St. Marien', basecamp: 'Parkplatz Süd', permit_required: true })
    const garten = (await sende(`/api/locations/${motiv.id}/sets`, { name: 'Garten' })).daten
    expect((await sende(`/api/locations/${motiv.id}/sets`, { name: 'garten' })).status).toBe(400)
    expect((await sende(`/api/location-sets/${garten.id}`, { name: 'Wintergarten', notes: 'Glasdach' }, 'PUT')).daten).toMatchObject({ name: 'Wintergarten', notes: 'Glasdach' })
    const szene = (await db.run('INSERT INTO scenes (project_id, scene_number, title, location_id, set_id) VALUES (?, ?, ?, ?, ?)', [p, '1', 'VILLA', motiv.id, garten.id])).id
    // Die alte Seite schickt die neuen Felder nicht mit - sie bleiben
    const { hospital_name: _h, basecamp: _b, permit_required: _g, sets: _s, ...alt } = motiv
    const geaendert = (await sende(`/api/locations/${motiv.id}`, { ...alt, notes: 'Schlüssel beim Nachbarn' }, 'PUT')).daten
    expect(geaendert).toMatchObject({ hospital_name: 'St. Marien', basecamp: 'Parkplatz Süd', permit_required: true, notes: 'Schlüssel beim Nachbarn' })
    const liste = (await hole(`/api/projects/${p}/locations`, tokenInhaber)).daten as any[]
    expect(liste[0]).toMatchObject({ szenen_anzahl: 1, sets: [expect.objectContaining({ name: 'Wintergarten', szenen: 1 })] })
    expect((await hole(`/api/location-sets/${garten.id}`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    expect((await db.get('SELECT set_id FROM scenes WHERE id = ?', [szene]) as any).set_id).toBeNull()
  })

  it('Genehmigung: Drehtag in zehn Tagen warnt, eine vorliegende über das Datum beendet es, gekürzt kommt es wieder', async () => {
    const p = await projektMitFirma('Genehmigung C3')
    const deich = (await sende(`/api/projects/${p}/locations`, { name: 'Deich', permit_required: true })).daten
    const ohne = (await sende(`/api/projects/${p}/locations`, { name: 'Küche' })).daten
    const tag = (await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, ?)', [p, inTagen(10)])).id
    for (const [nr, loc] of [['1', deich.id], ['2', ohne.id]] as const) {
      const sz = (await db.run('INSERT INTO scenes (project_id, scene_number, title, location_id) VALUES (?, ?, ?, ?)', [p, nr, 'X', loc])).id
      await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tag, sz])
    }
    const meldungen = async () => ((await hole(`/api/projects/${p}/conflicts`, tokenInhaber)).daten as any[]).filter((k) => /Genehmigung/.test(k.message))
    expect((await meldungen()).map((k) => [k.severity, k.message])).toEqual([['warning', `Keine Genehmigung für „Deich" am ${inTagen(10).split('-').reverse().join('.')}`]])

    const g = (await sende(`/api/projects/${p}/genehmigungen`, { location_id: deich.id, title: 'Sondernutzung Deich', authority: 'Deichverband', status: 'liegt vor', valid_from: inTagen(5), valid_until: inTagen(15) })).daten
    expect(g).toMatchObject({ status: 'liegt vor', authority: 'Deichverband' })
    expect(await meldungen()).toEqual([])
    await sende(`/api/genehmigungen/${g.id}`, { valid_until: inTagen(8) }, 'PUT')
    expect((await meldungen()).map((k) => k.severity)).toEqual(['warning'])
    // Ungültiges abgelehnt: Status, Ende vor Beginn, Motiv eines anderen Projekts
    expect((await sende(`/api/genehmigungen/${g.id}`, { status: 'erledigt' }, 'PUT')).status).toBe(400)
    expect((await sende(`/api/genehmigungen/${g.id}`, { valid_from: inTagen(9) }, 'PUT')).status).toBe(400)
    // Von und Bis kurz nacheinander: Beide Anfragen laufen gleichzeitig, keine nimmt die andere zurück (Fund 347)
    for (let i = 0; i < 5; i++) {
      const paar = { valid_from: inTagen(1 + i), valid_until: inTagen(20 + i) }
      await Promise.all(Object.entries(paar).map(([k, v]) => sende(`/api/genehmigungen/${g.id}`, { [k]: v }, 'PUT')))
      const da = ((await hole(`/api/projects/${p}/genehmigungen`, tokenInhaber)).daten as any[]).find((x) => x.id === g.id)
      expect([String(da.valid_from).slice(0, 10), String(da.valid_until).slice(0, 10)]).toEqual(Object.values(paar))
    }
    await sende(`/api/genehmigungen/${g.id}`, { valid_from: inTagen(5) }, 'PUT')
    await sende(`/api/genehmigungen/${g.id}`, { valid_until: inTagen(8) }, 'PUT')
    const fremd = await projektMitFirma('Fremd C3')
    const fremdesMotiv = (await sende(`/api/projects/${fremd}/locations`, { name: 'Fremd' })).daten
    expect((await sende(`/api/projects/${p}/genehmigungen`, { location_id: fremdesMotiv.id, title: 'X' })).status).toBe(400)
    // Am Drehtag ohne Genehmigung: Fehler; im Abschluss steht ein gedrehter Tag ohne Genehmigung
    await db.run('UPDATE shoot_days SET date = ? WHERE id = ?', [inTagen(-2), tag])
    expect((await meldungen()).map((k) => k.severity)).toEqual(['error'])
    const abschluss = (await hole(`/api/projects/${p}/abschluss`, tokenInhaber)).daten
    expect(abschluss.punkte.find((x: any) => x.schluessel === 'genehmigungen')).toMatchObject({ anzahl: 1, blockiert: false })
  })
})

describe('Dispo-Kopf vollständig, Breakdown in die Dispo (AP C4)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST', token = tokenInhaber) =>
    hole(pfad, token, { method: methode, body: JSON.stringify(koerper) })

  it('neue Dispo trägt Krankenhaus, Basecamp und Parken des Motivs; später am Motiv geändert, bleibt die Dispo', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Dispo C4', nutzerId])).id
    const deich = (await db.run(
      "INSERT INTO locations (project_id, name, hospital_name, hospital_address, basecamp, parking_info) VALUES (?, 'Deich', 'Klinikum Husum', 'Erichsenweg 16', 'Deichtor', 'Wiese am Sielzug') RETURNING id", [p])).id
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-03-01')", [p])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title, location_id) VALUES (?, '12', 'DEICH', ?)", [p, deich])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tag, szene])
    for (const [ding, art, menge] of [['Sturmlaterne', 'Requisite', 1], ['Sandsäcke', 'Requisite', 40], ['Ölzeug', 'Kostüm', 2]] as const) {
      await db.run('INSERT INTO scene_inventory (scene_id, item, category, quantity) VALUES (?, ?, ?, ?)', [szene, ding, art, menge])
    }
    // Wie die Seite: nur die Felder, die sie kennt
    const dispo = (await sende(`/api/shoot-days/${tag}/call-sheet`, { general_call: 420, shooting_call: 450 })).daten
    expect(dispo).toMatchObject({ hospital_name: 'Klinikum Husum', hospital_address: 'Erichsenweg 16', basecamp: 'Deichtor', crew_parking: 'Wiese am Sielzug' })
    expect(dispo.vom_motiv).toMatchObject({ motiv: 'Deich', hospital_name: 'Klinikum Husum' })
    expect(dispo.dept_vorschlag).toEqual({ PROPS: 'Sturmlaterne (Sz. 12), Sandsäcke ×40 (Sz. 12)', KOSTÜM: 'Ölzeug ×2 (Sz. 12)' })
    // Am Tag geändert bleibt am Tag; ein Speichern ohne das Feld löscht es nicht
    await sende(`/api/shoot-days/${tag}/call-sheet`, { hospital_name: 'Notaufnahme Nord', breakfast_call: 390, walkie_channels: '1 Regie, 2 Technik' })
    const nachher = (await sende(`/api/shoot-days/${tag}/call-sheet`, { general_call: 430 })).daten
    expect(nachher).toMatchObject({ hospital_name: 'Notaufnahme Nord', basecamp: 'Deichtor', breakfast_call: 390, walkie_channels: '1 Regie, 2 Technik', general_call: 430 })
    // Später am Motiv geändert: die Dispo bleibt
    await db.run("UPDATE locations SET basecamp = 'Hafen' WHERE id = ?", [deich])
    expect((await hole(`/api/shoot-days/${tag}/call-sheet`, tokenInhaber)).daten).toMatchObject({ basecamp: 'Deichtor', vom_motiv: expect.objectContaining({ basecamp: 'Hafen' }) })
    expect((await sende(`/api/shoot-days/${tag}/call-sheet`, { lunch_call: 2000 })).status).toBe(400)
  })

  it('Bestätigungslink je Person ohne Versand; ein Nur-lesen-Mitglied bekommt keine Links', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Link C4', nutzerId])).id
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'read_only')", [p, fremdeId])
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-03-02')", [p])).id
    await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Mia Licht', 'Oberbeleuchterin')", [p])
    const dispo = (await sende(`/api/shoot-days/${tag}/call-sheet`, {})).daten
    const eintrag = dispo.entries[0]
    expect(eintrag.public_token ?? null).toBeNull()
    const link = (await sende(`/api/call-sheet-entries/${eintrag.id}/link`)).daten
    expect(link.pfad).toBe(`/dispo/${link.token}`)
    expect(link.token).toMatch(/^[0-9a-f]{40}$/)
    // Ein zweites Mal derselbe Link
    expect((await sende(`/api/call-sheet-entries/${eintrag.id}/link`)).daten.token).toBe(link.token)
    // Die Bestätigungsseite kennt ihn
    expect((await hole(`/api/cse/t/${link.token}`, '')).status).toBe(200)
    // Lesen: Inhaber mit Token, Nur-lesen ohne
    expect((await hole(`/api/shoot-days/${tag}/call-sheet`, tokenInhaber)).daten.entries[0].public_token).toBe(link.token)
    const leser = (await hole(`/api/shoot-days/${tag}/call-sheet`, tokenFremd)).daten
    expect(leser.entries).toHaveLength(1)
    expect('public_token' in leser.entries[0]).toBe(false)
  })
})

describe('Dispo: Zeiten je Darsteller, Fahrdispo, alle Zeiten verschieben (AP E7)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  it('zwei Abholungen 05:45 am selben Ort und eine um 06:15 ergeben zwei Fahrten; drei in zwei Plätzen ein Hinweis; eine Person löschen nimmt ihre Mitfahrt mit', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Fahrdispo E7', nutzerId])).id
    const tag = (await sende(`/api/projects/${p}/shoot-days`, { date: '2027-11-02' })).daten
    const rolle = async (name: string, darstellerin: string) => {
      const ch = (await db.run('INSERT INTO characters (project_id, name) VALUES (?, ?)', [p, name])).id
      return (await db.run('INSERT INTO "cast" (project_id, character_id, actor_name) VALUES (?, ?, ?)', [p, ch, darstellerin])).id
    }
    const [a, b, c] = [await rolle('Elke', 'Anna Berg'), await rolle('Wienke', 'Ben Claus'), await rolle('Trin', 'Cem Dogan')]
    const dispo = (await sende(`/api/shoot-days/${tag.id}/call-sheet`, {})).daten
    for (const id of [a, b, c]) await sende(`/api/call-sheets/${dispo.id}/entries/add`, { person_type: 'cast', person_id: id })
    let stand = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten
    const eintrag = (id: number) => stand.entries.find((e: any) => e.person_type === 'cast' && e.person_id === id)
    // Zeiten je Darsteller: Abholung, Maske, Kostüm, Probe, am Set, Ende
    expect((await sende(`/api/call-sheets/${dispo.id}/entries`, { entries: [{ ...eintrag(a), pickup_time: 2000 }] }, 'PUT')).status).toBe(400)
    await sende(`/api/call-sheets/${dispo.id}/entries`, { entries: [
      { ...eintrag(a), pickup_time: 345, pickup_location: 'Hotel Friesenhof', makeup_time: 390, wardrobe_time: 420, blk_reh: 450, on_set: 480, lose_at: 1080 },
      { ...eintrag(b), pickup_time: 345, pickup_location: 'Hotel Friesenhof' },
      { ...eintrag(c), pickup_time: 375, pickup_location: 'Hotel Friesenhof' },
    ] }, 'PUT')
    stand = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten
    expect(eintrag(a)).toMatchObject({ pickup_time: 345, makeup_time: 390, wardrobe_time: 420, blk_reh: 450, on_set: 480, lose_at: 1080 })

    const vorschlag = (await sende(`/api/call-sheets/${dispo.id}/rides/vorschlag`, {})).daten
    expect(vorschlag.neu).toBe(2)
    expect(vorschlag.fahrten.map((f: any) => [f.depart_time, f.entry_ids.length])).toEqual([[345, 2], [375, 1]])

    // Fahrzeug mit zwei Plätzen, drei Mitfahrende: Hinweis an der Fahrt und im Radar
    const bus = (await sende(`/api/projects/${p}/vehicles`, { name: 'Bulli', license_plate: 'NF-AB 12', capacity: 2 })).daten
    const erste = vorschlag.fahrten[0]
    const voll = (await sende(`/api/call-sheet-rides/${erste.id}`, { vehicle_id: bus.id, entry_ids: [eintrag(a).id, eintrag(b).id, eintrag(c).id] }, 'PUT')).daten
    expect(voll.hinweise).toEqual(['3 Mitfahrende, das Fahrzeug hat 2 Plätze'])
    const radar = (await hole(`/api/projects/${p}/conflicts`, tokenInhaber)).daten as any[]
    expect(radar.some((k) => k.category === 'Fahrdispo' && k.message.endsWith('3 Mitfahrende, das Fahrzeug hat 2 Plätze'))).toBe(true)

    // Die persönliche Dispo-Seite zeigt der Person ihre Fahrt
    const { daten: link } = await sende(`/api/call-sheet-entries/${eintrag(b).id}/link`, {})
    const oeffentlich = (await hole(`/api/cse/t/${link.token}`, tokenInhaber)).daten
    expect(oeffentlich.me.fahrt).toMatchObject({ abfahrt: '05:45', from_place: 'Hotel Friesenhof', fahrzeug: 'Bulli · NF-AB 12' })
    expect(oeffentlich.me.zeiten.pickup_time).toBe(345)

    // PDF: Abholung, Maske, Kostüm und der Block der Fahrten
    const { buildTagesdispoHtml } = await import('../routes/pdf')
    const html = (await buildTagesdispoHtml(tag.id))!.html
    expect(html).toContain('05:45 Hotel Friesenhof')
    expect(html).toContain('<th style="width:6%">Maske</th>')
    expect(html).toContain('Anna Berg, Ben Claus, Cem Dogan')

    // Person löschen: ihre Mitfahrt geht mit
    await hole(`/api/cast/${c}`, tokenInhaber, { method: 'DELETE' })
    const nachher = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten
    expect(nachher.fahrten.find((f: any) => f.id === erste.id).entry_ids).toHaveLength(2)
  })

  it('alle Zeiten 30 Minuten später: Vorschau, Ausführen, Rückgängig; vor 00:00 abgelehnt; Zeitplan der Szenen; Übersicht', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Verschieben E7', nutzerId])).id
    const tag = (await sende(`/api/projects/${p}/shoot-days`, { date: '2027-11-03' })).daten
    const dispo = (await sende(`/api/shoot-days/${tag.id}/call-sheet`, { general_call: 390, shooting_call: 420, lunch_call: 780 })).daten
    const crew = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Kai Jensen', 'Kamera')", [p])).id
    await sende(`/api/call-sheets/${dispo.id}/entries/add`, { person_type: 'crew', person_id: crew, call_time: 390 })
    await sende(`/api/call-sheets/${dispo.id}/rides`, { depart_time: 360, from_place: 'Basecamp', to_place: 'Deich' })

    const vorschau = (await sende(`/api/call-sheets/${dispo.id}/zeiten-verschieben`, { minuten: 30, nurZeigen: true })).daten
    expect(vorschau).toMatchObject({ general_call: { alt: 390, neu: 420 }, minuten: 30 })
    const n = vorschau.anzahl
    expect((await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten.general_call).toBe(390)
    expect((await sende(`/api/call-sheets/${dispo.id}/zeiten-verschieben`, { minuten: 30 })).daten.anzahl).toBe(n)
    let stand = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten
    expect([stand.general_call, stand.shooting_call, stand.lunch_call, stand.fahrten[0].depart_time]).toEqual([420, 450, 810, 390])
    await sende(`/api/call-sheets/${dispo.id}/zeiten-verschieben`, { minuten: -30 })
    stand = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten
    expect([stand.general_call, stand.shooting_call, stand.lunch_call, stand.fahrten[0].depart_time]).toEqual([390, 420, 780, 360])
    expect((await sende(`/api/call-sheets/${dispo.id}/zeiten-verschieben`, { minuten: -400 })).status).toBe(400)

    // Zeitplan: ab Shooting Call, eine Zeit von Hand
    const szene = async (nr: string, minuten: number) => (await db.run('INSERT INTO scenes (project_id, scene_number, estimated_minutes) VALUES (?, ?, ?)', [p, nr, minuten])).id
    const [s1, s2] = [await szene('1', 90), await szene('2', 60)]
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [s1, s2], zielTag: tag.id })
    stand = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten
    expect(stand.zeitplan.map((z: any) => [z.id, z.beginn])).toEqual([[s1, 420], [s2, 510]])
    await sende(`/api/shoot-days/${tag.id}/zeitplan`, { scene_id: s2, beginn: 600 }, 'PUT')
    stand = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten
    expect(stand.zeitplan.find((z: any) => z.id === s2)).toMatchObject({ beginn: 600, von_hand: true })

    // Übersicht aller Dispos
    const uebersicht = (await hole(`/api/projects/${p}/dispos`, tokenInhaber)).daten
    expect(uebersicht[0]).toMatchObject({ dispo_id: dispo.id, general_call: 390, personen: 1, verschickt: 0, bestaetigt: 0, szenen: ['1', '2'] })
  })

  it('Dispo-Einträge speichern nur, was mitgeschickt ist (AP D1): ein Hinweis allein lässt Call-Zeit und Abholort stehen', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Speichern D1', nutzerId])).id
    const tag = (await sende(`/api/projects/${p}/shoot-days`, { date: '2027-11-04' })).daten
    const dispo = (await sende(`/api/shoot-days/${tag.id}/call-sheet`, {})).daten
    const crew = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Kai Jensen', 'Kamera')", [p])).id
    await sende(`/api/call-sheets/${dispo.id}/entries/add`, { person_type: 'crew', person_id: crew, call_time: 390 })
    const id = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten.entries[0].id
    await sende(`/api/call-sheets/${dispo.id}/entries`, { entries: [{ id, pickup_location: 'Hotel Friesenhof' }] }, 'PUT')
    await sende(`/api/call-sheets/${dispo.id}/entries`, { entries: [{ id, notes: 'Brille mitbringen' }] }, 'PUT')
    const eintrag = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten.entries[0]
    expect(eintrag).toMatchObject({ call_time: 390, pickup_location: 'Hotel Friesenhof', notes: 'Brille mitbringen' })
  })
})

describe('Ein Löschmodell: alles in den Papierkorb, Projekt nur mit Titel (AP D2)', () => {
  // Eigener Server mit dem Wächter davor, wie in index.ts
  let wbasis = ''
  let wserver: http.Server
  let p = 0
  beforeAll(async () => {
    const { optionalAuth } = await import('../middleware/auth')
    const { projectWriteGuard } = await import('../middleware/projectAuth')
    const { papierkorbWaechter } = await import('../middleware/papierkorbWaechter')
    const router = await Promise.all(
      ['calendar', 'expenses', 'blackoutDates', 'moodboard', 'timesheets', 'musicCues', 'emailRoutes', 'cameraReports', 'dateien', 'units', 'papierkorb']
        .map(async (name) => (await import(`../routes/${name}`)).default))
    const wapp = express()
    wapp.use(express.json())
    wapp.use(optionalAuth)
    wapp.use('/api', projectWriteGuard)
    wapp.use('/api', papierkorbWaechter)
    wapp.use('/api', ...router)
    await new Promise<void>((fertig) => { wserver = wapp.listen(0, () => { wbasis = `http://127.0.0.1:${(wserver.address() as any).port}`; fertig() }) })
    p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Löschen D2', nutzerId])).id
  })
  afterAll(() => wserver?.close())

  const anfrage = async (pfad: string, methode = 'GET', koerper?: any) => {
    const r = await fetch(`${wbasis}${pfad}`, {
      method: methode, body: koerper ? JSON.stringify(koerper) : undefined,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenInhaber}` },
    })
    const rumpf: any = await r.json().catch(() => null)
    return { status: r.status, daten: rumpf?.data, fehler: rumpf?.error, kopf: (k: string) => r.headers.get(k) }
  }
  /** Löschen über die Route, Kopf lesen, zurückholen, nachsehen: dieselbe Kennung ist wieder da. */
  const rundgang = async (tabelle: string, id: number, pfad: string, art: string) => {
    const weg = await anfrage(pfad, 'DELETE')
    expect(weg.status, pfad).toBeLessThan(300)
    expect(await db.get(`SELECT id FROM ${tabelle} WHERE id = ?`, [id]), pfad).toBeUndefined()
    const eintrag = Number(weg.kopf('X-Papierkorb-Id'))
    expect(eintrag, pfad).toBeGreaterThan(0)
    expect(weg.kopf('X-Papierkorb-Projekt')).toBe(String(p))
    expect(decodeURIComponent(weg.kopf('X-Papierkorb-Art') ?? '')).toBe(art)
    const zurueck = await anfrage(`/api/projects/${p}/papierkorb/${eintrag}/wiederherstellen`, 'POST')
    expect(zurueck.status, pfad).toBe(200)
    expect(await db.get(`SELECT id FROM ${tabelle} WHERE id = ?`, [id]), pfad).toBeTruthy()
  }

  it('Termin, Beleg, Sperrtag, Moodboard-Karte und Stundenzettel: gelöscht, mit Kennung im Kopf, zurückgeholt', async () => {
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-12-02')", [p])).id
    const ch = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Elke')", [p])).id
    const darsteller = (await db.run('INSERT INTO "cast" (project_id, character_id, actor_name) VALUES (?, ?, ?)', [p, ch, 'Anna Berg'])).id
    const termin = (await db.run("INSERT INTO project_events (project_id, title) VALUES (?, 'Leseprobe')", [p])).id
    const beleg = (await db.run("INSERT INTO expenses (project_id, description, amount_cents) VALUES (?, 'Taxi', 2500)", [p])).id
    const sperrtag = (await db.run("INSERT INTO cast_blackout_dates (project_id, cast_id, start_date, end_date) VALUES (?, ?, '2027-12-05', '2027-12-06')", [p, darsteller])).id
    const karte = (await db.run("INSERT INTO moodboard_items (project_id, title) VALUES (?, 'Licht am Deich')", [p])).id
    const zettel = (await db.run("INSERT INTO timesheets (project_id, shoot_day_id, person_type, person_id) VALUES (?, ?, 'cast', ?)", [p, tag, darsteller])).id
    await rundgang('project_events', termin, `/api/events/${termin}`, 'Termin')
    await rundgang('expenses', beleg, `/api/expenses/${beleg}`, 'Beleg')
    await rundgang('cast_blackout_dates', sperrtag, `/api/blackout-dates/${sperrtag}`, 'Sperrtag')
    await rundgang('moodboard_items', karte, `/api/moodboard/${karte}`, 'Moodboard-Karte')
    await rundgang('timesheets', zettel, `/api/timesheets/${zettel}`, 'Stundenzettel')
  })

  it('unter dem Projekt, mit zweiteiligem Namen und über die Elternzeile: Musik-Cue, Verteiler, Take', async () => {
    const cue = (await db.run("INSERT INTO music_cues (project_id, title) VALUES (?, 'Lied')", [p])).id
    await rundgang('music_cues', cue, `/api/projects/${p}/music-cues/${cue}`, 'Musik-Cue')
    const gruppe = (await db.run("INSERT INTO email_groups (project_id, name) VALUES (?, 'Kamera')", [p])).id
    await rundgang('email_groups', gruppe, `/api/projects/${p}/email/groups/${gruppe}`, 'Verteiler')
    // Ein Take hat kein eigenes Projekt: über Kamerabericht und Drehtag
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 2, '2027-12-03')", [p])).id
    const bericht = (await db.run("INSERT INTO camera_reports (shoot_day_id, camera) VALUES (?, 'A')", [tag])).id
    const take = (await db.run('INSERT INTO camera_takes (camera_report_id, take_number) VALUES (?, 3)', [bericht])).id
    await rundgang('camera_takes', take, `/api/camera-takes/${take}`, 'Take')
  })

  it('eine Datei der Ablage wird nur markiert: weg aus der Liste, zurückgeholt mit Inhalt', async () => {
    const datei = (await db.run(
      "INSERT INTO project_files (project_id, kind, filename, mime, bytes, content) VALUES (?, 'sonstiges', 'plan.txt', 'text/plain', 5, ?)",
      [p, Buffer.from('Hallo')])).id
    const weg = await anfrage(`/api/projects/${p}/dateien/${datei}`, 'DELETE')
    expect(weg.status).toBe(200)
    const eintrag = Number(weg.kopf('X-Papierkorb-Id'))
    expect(eintrag).toBeGreaterThan(0)
    expect((await anfrage(`/api/projects/${p}/dateien`)).daten.dateien.some((d: any) => d.id === datei)).toBe(false)
    expect((await anfrage(`/api/projects/${p}/dateien/${datei}/inhalt`)).status).toBe(404)
    expect((await anfrage(`/api/projects/${p}/papierkorb/${eintrag}/wiederherstellen`, 'POST')).status).toBe(200)
    const inhalt = await fetch(`${wbasis}/api/projects/${p}/dateien/${datei}/inhalt`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })
    expect(await inhalt.text()).toBe('Hallo')
  })

  it('was die Route ablehnt, liegt nicht im Papierkorb (Unit mit Drehtagen ohne Bestätigung)', async () => {
    const unit = (await db.run("INSERT INTO units (project_id, name, is_main) VALUES (?, '2. Unit', false)", [p])).id
    await db.run("INSERT INTO shoot_days (project_id, day_number, date, unit_id) VALUES (?, 3, '2027-12-04', ?)", [p, unit])
    const vorher = Number((await db.get("SELECT COUNT(*) AS c FROM deleted_items WHERE table_name = 'units' AND row_id = ?", [unit])).c)
    expect((await anfrage(`/api/units/${unit}`, 'DELETE')).status).toBe(409)
    // Der Eintrag wird nach der Antwort entfernt
    await new Promise((r) => setTimeout(r, 100))
    expect(Number((await db.get("SELECT COUNT(*) AS c FROM deleted_items WHERE table_name = 'units' AND row_id = ?", [unit])).c)).toBe(vorher)
  })

  it('ein Drehtag mit Dispo fragt vor dem Löschen und nennt die Folgen, ohne Dispo nicht', async () => {
    const leer = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 4, '2027-12-06')", [p])).id
    expect((await hole(`/api/shoot-days/${leer}`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 5, '2027-12-07')", [p])).id
    await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [tag])
    const frage = await hole(`/api/shoot-days/${tag}`, tokenInhaber, { method: 'DELETE' })
    expect(frage.status).toBe(409)
    expect(frage.daten.folgen).toEqual(['dispo'])
    expect(await db.get('SELECT id FROM shoot_days WHERE id = ?', [tag])).toBeTruthy()
    expect((await hole(`/api/shoot-days/${tag}?bestaetigt=1`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    expect(await db.get('SELECT id FROM shoot_days WHERE id = ?', [tag])).toBeUndefined()
  })

  it('ein Projekt löschen geht nur mit seinem Titel', async () => {
    const q = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Salzwind', nutzerId])).id
    expect((await hole(`/api/projects/${q}`, tokenInhaber, { method: 'DELETE' })).status).toBe(400)
    const falsch = await hole(`/api/projects/${q}`, tokenInhaber, { method: 'DELETE', body: JSON.stringify({ titel: 'Salzwasser' }) })
    expect(falsch).toMatchObject({ status: 400, fehler: 'Zum Löschen den Titel des Projekts eintippen' })
    expect(await db.get('SELECT id FROM projects WHERE id = ?', [q])).toBeTruthy()
    expect((await hole(`/api/projects/${q}`, tokenInhaber, { method: 'DELETE', body: JSON.stringify({ titel: '  salzwind ' }) })).status).toBe(200)
    expect(await db.get('SELECT id FROM projects WHERE id = ?', [q])).toBeUndefined()
  })
})

describe('Massenaktionen (AP D3)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  it('zwölf Szenen in einem Aufruf löschen und mit einem Aufruf zurückholen', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Massen D3', nutzerId])).id
    const ids: number[] = []
    for (let i = 1; i <= 12; i++) ids.push((await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, ?, 'Doppelt')", [p, String(i)])).id)
    const weg = await sende(`/api/projects/${p}/scenes/massenaktion`, { ids, aktion: 'loeschen' })
    expect(weg.status).toBe(200)
    expect(weg.daten.geloescht).toBe(12)
    expect(weg.daten.papierkorb).toHaveLength(12)
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM scenes WHERE project_id = ?', [p])).c)).toBe(0)
    const zurueck = await sende(`/api/projects/${p}/papierkorb/wiederherstellen`, { ids: weg.daten.papierkorb })
    expect(zurueck.daten).toMatchObject({ zurueck: 12, nicht: 0 })
    const wieder = (await db.all('SELECT id FROM scenes WHERE project_id = ? ORDER BY id', [p])).map((z: any) => z.id)
    expect(wieder).toEqual(ids)
  })

  it('eine fremde Kennung lässt die ganze Anfrage scheitern und ändert nichts; unbekannte Aktion 400', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Massen D3 b', nutzerId])).id
    const fremd = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Fremd D3', fremdeId])).id
    const eigen = (await db.run("INSERT INTO scenes (project_id, scene_number, int_ext) VALUES (?, '1', 'INT')", [p])).id
    const andere = (await db.run("INSERT INTO scenes (project_id, scene_number, int_ext) VALUES (?, '1', 'INT')", [fremd])).id
    expect((await sende(`/api/projects/${p}/scenes/massenaktion`, { ids: [eigen, andere], aktion: 'int_ext', wert: 'EXT' })).status).toBe(404)
    expect((await db.get('SELECT int_ext FROM scenes WHERE id = ?', [eigen])).int_ext).toBe('INT')
    expect((await sende(`/api/projects/${p}/scenes/massenaktion`, { ids: [eigen, andere], aktion: 'loeschen' })).status).toBe(404)
    expect(await db.get('SELECT id FROM scenes WHERE id = ?', [eigen])).toBeTruthy()
    expect((await sende(`/api/projects/${p}/scenes/massenaktion`, { ids: [eigen], aktion: 'title', wert: 'x' })).status).toBe(400)
    expect((await sende(`/api/projects/${p}/scenes/massenaktion`, { ids: [eigen], aktion: 'int_ext', wert: 'DRAUSSEN' })).status).toBe(400)
    expect((await sende(`/api/projects/${p}/crew/massenaktion`, { ids: [eigen], aktion: 'role', wert: 'x' })).status).toBe(400)
  })

  it('eine Figur in zehn Szenen: steht in allen, eine schon vorher gezählt, auf der Dispo des Tages', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Massen D3 c', nutzerId])).id
    const figur = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Deichgraf')", [p])).id
    const darsteller = (await db.run('INSERT INTO "cast" (project_id, character_id, actor_name) VALUES (?, ?, ?)', [p, figur, 'Ole Peters'])).id
    const tag = (await sende(`/api/projects/${p}/shoot-days`, { date: '2027-12-08' })).daten
    await sende(`/api/shoot-days/${tag.id}/call-sheet`, {})
    const ids: number[] = []
    for (let i = 1; i <= 10; i++) ids.push((await db.run('INSERT INTO scenes (project_id, scene_number) VALUES (?, ?)', [p, String(i)])).id)
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [ids[0], figur])
    // Drei Szenen an den Tag, dann die Figur in alle zehn
    expect((await sende(`/api/projects/${p}/scenes/massenaktion`, { ids: ids.slice(0, 3), aktion: 'drehtag', wert: tag.id })).status).toBe(200)
    const dazu = await sende(`/api/projects/${p}/scenes/massenaktion`, { ids, aktion: 'figur_dazu', wert: figur })
    expect(dazu.daten).toEqual({ dazu: 9, schon: 1 })
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM scene_characters WHERE character_id = ?', [figur])).c)).toBe(10)
    const dispo = (await hole(`/api/shoot-days/${tag.id}/call-sheet`, tokenInhaber)).daten
    expect(dispo.entries.some((e: any) => e.person_type === 'cast' && e.person_id === darsteller)).toBe(true)
    // Stab: Abteilung für zwei, Komparsen an den Tag
    const a = (await db.run("INSERT INTO crew (project_id, name, department) VALUES (?, 'Kai', 'Kamera')", [p])).id
    const b = (await db.run("INSERT INTO crew (project_id, name, department) VALUES (?, 'Lea', 'Kamera')", [p])).id
    expect((await sende(`/api/projects/${p}/crew/massenaktion`, { ids: [a, b], aktion: 'department', wert: 'Licht' })).daten).toEqual({ geaendert: 2 })
    expect((await db.all('SELECT department FROM crew WHERE id = ANY(?::int[])', [[a, b]])).map((z: any) => z.department)).toEqual(['Licht', 'Licht'])
    const k = (await db.run("INSERT INTO extras (project_id, name) VALUES (?, 'Fischer')", [p])).id
    expect((await sende(`/api/projects/${p}/extras/massenaktion`, { ids: [k], aktion: 'drehtag', wert: tag.id })).daten).toEqual({ dazu: 1, schon: 0 })
  })
})

describe('Konfliktradar erweitern (AP D7)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const radar = async (p: number, token = tokenInhaber) => (await hole(`/api/projects/${p}/conflicts`, token)).daten as any[]
  const projekt = async (titel: string) => (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [titel, nutzerId])).id
  const tagAm = async (p: number, nr: number, date: string, status = 'Geplant') =>
    (await db.run('INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, ?, ?, ?)', [p, nr, date, status])).id
  const dispoFuer = async (tag: number, werte: { call?: number; wrap?: number | null } = {}) =>
    (await db.run('INSERT INTO call_sheets (shoot_day_id, general_call, planned_wrap) VALUES (?, ?, ?)', [tag, werte.call ?? 480, werte.wrap ?? null])).id
  const aufDispo = (dispo: number, art: string, person: number, call = 480) =>
    db.run('INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time) VALUES (?, ?, ?, ?)', [dispo, art, person, call])
  const inTagen = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

  it('Kind mit Call 07:15: derselbe Verstoß wie auf der Jugendschutz-Seite, mit Paragraf; fehlende Bewilligung als Warnung', async () => {
    const p = await projekt('Radar Jugend')
    const emma = (await db.run("INSERT INTO cast (project_id, actor_name, birthdate, guardian_name) VALUES (?, 'Emma Voss', '2016-03-01', 'Jo Voss')", [p])).id
    const tag = await tagAm(p, 1, '2027-05-12')
    const dispo = await dispoFuer(tag, { call: 435, wrap: 600 })
    await aufDispo(dispo, 'cast', emma, 435)
    const jugend = async () => (await radar(p)).filter((k) => k.category === 'Jugendschutz')

    const m = await jugend()
    expect(m.map((k) => k.severity).sort()).toEqual(['error', 'warning'])
    const fehler = m.find((k) => k.severity === 'error')
    expect(fehler).toMatchObject({ message: 'Emma Voss (11 Jahre) am 12.05.2027: Jugendschutz verletzt', gruppe: 'nicht_verfuegbar', link: `tagesdispo/${tag}` })
    const seite = (await hole(`/api/projects/${p}/jugendschutz`, tokenInhaber)).daten.personen[0].tage[0].befunde as any[]
    const aufSeite = seite.filter((b) => b.art === 'verstoss' && b.thema !== 'bewilligung').map((b) => b.text)
    expect(aufSeite).toHaveLength(1)
    expect(aufSeite[0]).toMatch(/Beginn um 07:15 liegt vor 8 Uhr.*§ 6/)
    expect(fehler.detail).toBe(`Drehtag 1 - ${aufSeite[0]}`)

    // Bewilligt und Call nach 8: nichts mehr. Der geplante Drehschluss der
    // Dispo gilt, nicht der des Projekts (20:00 wären zwölf Stunden)
    await db.run('UPDATE cast SET permit_granted = true WHERE id = ?', [emma])
    await db.run('UPDATE call_sheet_entries SET call_time = 480 WHERE call_sheet_id = ?', [dispo])
    expect(await jugend()).toEqual([])
    // Ein ausgefallener Tag zählt weder hier noch auf der Seite
    await db.run('UPDATE call_sheet_entries SET call_time = 435 WHERE call_sheet_id = ?', [dispo])
    await db.run("UPDATE shoot_days SET status = 'Ausgefallen' WHERE id = ?", [tag])
    expect(await jugend()).toEqual([])
    expect((await hole(`/api/projects/${p}/jugendschutz`, tokenInhaber)).daten.personen[0].tage).toEqual([])
  })

  it('zwei Dämmerungsszenen mit drei Stunden: ein Hinweis mit den Sonnenzeiten des Motivs; Tag-für-Nacht nicht', async () => {
    const p = await projekt('Radar Dämmerung')
    const hafen = (await db.run("INSERT INTO locations (project_id, name, lat, lng) VALUES (?, 'Hafen', 53.54, 9.98)", [p])).id
    const tag = await tagAm(p, 1, '2027-05-12')
    const szenen: number[] = []
    for (const nr of ['1', '2']) {
      const s = (await db.run("INSERT INTO scenes (project_id, scene_number, title, day_night, estimated_minutes, location_id) VALUES (?, ?, 'Kai', 'DÄMMERUNG', 90, ?)", [p, nr, hafen])).id
      await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tag, s])
      szenen.push(s)
    }
    const licht = async () => (await radar(p)).filter((k) => /Dämmerungsszenen/.test(k.message))
    const m = await licht()
    expect(m).toHaveLength(1)
    expect(m[0].severity).toBe('info')
    expect(m[0].detail).toMatch(/Sonnenaufgang 05:[23]\d, Sonnenuntergang 21:[01]\d \(Hafen\)/)
    const sonne = (await hole(`/api/locations/${hafen}/sun?date=2027-05-12`, tokenInhaber)).daten
    expect(new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(sonne.sunrise))).toBe(/Sonnenaufgang (\d\d:\d\d)/.exec(m[0].detail)![1])
    await db.run('UPDATE scenes SET day_for_night = true WHERE id = ?', [szenen[0]])
    expect(await licht()).toEqual([])
    // Ein Teil der Szene zählt mit seinem Anteil (AP E6)
    await db.run('UPDATE scenes SET day_for_night = false, eighths = 8 WHERE id = ?', [szenen[0]])
    await db.run('UPDATE shoot_day_scenes SET eighths = 2 WHERE scene_id = ?', [szenen[0]])
    expect(await licht()).toEqual([])
  })

  it('eine entfallene Szene im Drehplan ist ein Fehler, an einem ausgefallenen Tag nicht', async () => {
    const p = await projekt('Radar Entfallen')
    const tag = await tagAm(p, 1, '2027-05-12')
    const s = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '4', 'Deich')", [p])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tag, s])
    const entfallen = async () => (await radar(p)).filter((k) => /Entfallene Szene/.test(k.message))
    expect(await entfallen()).toEqual([])
    await db.run('UPDATE scenes SET omitted = true WHERE id = ?', [s])
    expect((await entfallen()).map((k) => k.severity)).toEqual(['error'])
    await db.run("UPDATE shoot_days SET status = 'Ausgefallen' WHERE id = ?", [tag])
    expect(await entfallen()).toEqual([])
  })

  it('Vertrag fehlt: Dispo in den nächsten 14 Tagen ohne bestätigten Vertrag; nur für die Produktion', async () => {
    const p = await projekt('Radar Vertrag')
    const mara = (await db.run("INSERT INTO cast (project_id, actor_name) VALUES (?, 'Mara Lind')", [p])).id
    const gruppe = (await db.run("INSERT INTO extras (project_id, name, is_group, headcount) VALUES (?, 'Statisten', true, 20)", [p])).id
    const bald = await dispoFuer(await tagAm(p, 1, inTagen(5)))
    const spaet = await dispoFuer(await tagAm(p, 2, inTagen(30)))
    await aufDispo(bald, 'cast', mara)
    await aufDispo(bald, 'extra', gruppe)
    const nurSpaet = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Spät', 'Licht')", [p])).id
    await aufDispo(spaet, 'crew', nurSpaet)
    const vertrag = async () => (await radar(p)).filter((k) => k.category === 'Verträge')
    const m = await vertrag()
    expect(m).toHaveLength(1)
    expect(m[0].message).toMatch(/^Mara Lind steht am .* auf der Dispo, ohne bestätigten Vertrag$/)
    // Die Regie sieht weder Verträge noch Kalkulation (lib/gagenschutz.ts setzt ohneGagen)
    await db.run("INSERT INTO budget_versions (project_id, name, status, schema) VALUES (?, 'K1', 'Aktiv', 'ffa')", [p])
    const { optionalAuth } = await import('../middleware/auth')
    const { default: konfliktRouter } = await import('../routes/conflicts')
    const regie = express()
    regie.use('/api', optionalAuth, (req: any, _res: any, next: any) => { req.ohneGagen = true; next() }, konfliktRouter)
    const rserver: http.Server = await new Promise((fertig) => { const x = regie.listen(0, () => fertig(x)) })
    const alsRegie = (await (await fetch(`http://127.0.0.1:${(rserver.address() as any).port}/api/projects/${p}/conflicts`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })).json() as any).data as any[]
    rserver.close()
    expect(alsRegie.length).toBeGreaterThan(0)
    expect(alsRegie.filter((k) => ['Verträge', 'Budget'].includes(k.category))).toEqual([])
    expect((await radar(p)).some((k) => k.category === 'Budget')).toBe(true)

    // Verschickt reicht nicht, bestätigt schon; das unterschriebene Exemplar auch
    const v = (await db.run("INSERT INTO contracts (project_id, person_type, person_id, title, status) VALUES (?, 'cast', ?, 'V', 'versendet')", [p, mara])).id
    expect(await vertrag()).toHaveLength(1)
    await db.run("INSERT INTO project_files (project_id, kind, filename, mime, bytes, content, entity_type, entity_id) VALUES (?, 'vertrag', 'v.pdf', 'application/pdf', 1, ?, 'contract', ?)", [p, Buffer.from('x'), v])
    expect(await vertrag()).toEqual([])
    await db.run('UPDATE project_files SET deleted_at = NOW() WHERE entity_id = ?', [v])
    expect(await vertrag()).toHaveLength(1)
    await db.run("UPDATE contracts SET status = 'bestaetigt' WHERE id = ?", [v])
    expect(await vertrag()).toEqual([])
  })

  it('unvollständige Kalkulation im FFA-Schema: ein Hinweis, bis der Satz steht; das freie Schema hat ihn nicht', async () => {
    const p = await projekt('Radar Kalkulation')
    const k = (await db.run("INSERT INTO budget_versions (project_id, name, status, schema) VALUES (?, 'K1', 'Aktiv', 'ffa')", [p])).id
    const unvoll = async () => (await radar(p)).filter((x) => /unvollständig/.test(x.message))
    expect((await unvoll()).map((x) => [x.severity, x.detail])).toEqual([['info', 'Zusatzkosten Gagen fehlen']])
    await db.run('UPDATE budget_versions SET social_percent_bp = 2000 WHERE id = ?', [k])
    expect(await unvoll()).toEqual([])
    await db.run("UPDATE budget_versions SET social_percent_bp = NULL, schema = 'frei' WHERE id = ?", [k])
    expect(await unvoll()).toEqual([])
  })

  it('zwei Gruppen: Überschneidungen und Nicht verfügbar, alles andere weiter; keine Prüfung fällt aus', async () => {
    const p = await projekt('Radar Gruppen')
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Johanna')", [p])).id
    const mara = (await db.run("INSERT INTO cast (project_id, character_id, actor_name) VALUES (?, ?, 'Mara')", [p, rolle])).id
    const s = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'Deich')", [p])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [s, rolle])
    const t1 = await tagAm(p, 1, '2027-05-12')
    await tagAm(p, 2, '2027-05-12')
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [t1, s])
    await sende(`/api/projects/${p}/cast/${mara}/blackout-dates`, { start_date: '2027-05-12', end_date: '2027-05-12' })
    const alle = await radar(p)
    expect(alle.filter((k) => k.gruppe === 'ueberschneidung').map((k) => k.message)).toEqual(['Mehrere Drehtage am 12.05.2027'])
    expect(alle.filter((k) => k.gruppe === 'nicht_verfuegbar').map((k) => k.message)).toEqual(['Mara ist am 12.05.2027 gesperrt'])
    expect(alle.every((k) => ['ueberschneidung', 'nicht_verfuegbar', 'weitere'].includes(k.gruppe))).toBe(true)
    expect(alle.every((k) => k.link)).toBe(true)
    expect(alle.some((k) => k.category === 'Prüfung')).toBe(false)
  })

  it('Ruhezeit und Arbeitszeit nennen ihre Fundstelle und springen in die Dispo des Tages', async () => {
    const p = await projekt('Radar Fundstelle')
    const ida = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Ida', 'Kamera')", [p])).id
    const t1 = await tagAm(p, 1, '2027-05-12')
    const t2 = await tagAm(p, 2, '2027-05-13')
    const d1 = await dispoFuer(t1, { call: 480, wrap: 1320 })
    const d2 = await dispoFuer(t2, { call: 360, wrap: 720 })
    await aufDispo(d1, 'crew', ida, 480)
    await aufDispo(d2, 'crew', ida, 360)
    const alle = await radar(p)
    const ruhe = alle.find((k) => k.category === 'Ruhezeit')
    expect(`${ruhe.message} ${ruhe.detail}`).toMatch(/§ 5 ArbZG/)
    expect(ruhe.link).toBe(`tagesdispo/${t2}`)
    const az = alle.find((k) => k.category === 'Arbeitszeit' && /§ 3 ArbZG/.test(k.message))
    expect(az.link).toBe(`tagesdispo/${t1}`)
  })
})

describe('Datenschutz-Auskunft lesbar (AP D8)', () => {
  let p = 0, mara = 0, lars = 0
  beforeAll(async () => {
    p = (await db.run("INSERT INTO projects (title, owner_id, production_company) VALUES ('Auskunft D8', ?, 'Nordlicht Film')", [nutzerId])).id
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Johanna')", [p])).id
    mara = (await db.run(
      `INSERT INTO cast (project_id, character_id, actor_name, email, phone, agency, fee_per_day, hold_fee_per_day, birthdate, notes)
       VALUES (?, ?, 'Mara Lind', 'mara@d8.test', '0170 77', 'Agentur Nord', 123400, 45600, '1990-05-02', 'Vegetarierin')`, [p, rolle])).id
    lars = (await db.run("INSERT INTO crew (project_id, name, role, department, email, fee_per_day) VALUES (?, 'Lars Weber', 'Fahrer', 'Produktion', 'lars@d8.test', 98700)", [p])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '4', 'Deich')", [p])).id
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-05-12')", [p])).id
    const dispo = (await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [tag])).id
    const eintrag = (await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time, makeup_time, public_token) VALUES (?, 'cast', ?, 435, 400, 'geheim-d8')", [dispo, mara])).id
    await db.run("INSERT INTO timesheets (project_id, shoot_day_id, person_type, person_id, call_time, wrap_time, break_minutes, status) VALUES (?, ?, 'cast', ?, 435, 1080, 45, 'geprueft')", [p, tag, mara])
    await db.run("INSERT INTO cast_blackout_dates (project_id, cast_id, start_date, end_date, reason) VALUES (?, ?, '2027-06-01', '2027-06-03', 'Theater')", [p, mara])
    const termin = (await db.run("INSERT INTO project_events (project_id, title, start_date, type) VALUES (?, 'Leseprobe', '2027-04-30', 'Probe')", [p])).id
    await db.run("INSERT INTO event_people (project_id, event_id, person_type, person_id) VALUES (?, ?, 'cast', ?)", [p, termin, mara])
    await db.run("INSERT INTO contracts (project_id, person_type, person_id, kind, title, body, status, fee_cents, token) VALUES (?, 'cast', ?, 'darsteller', 'Vertrag Mara', 'Gage 1.234,00 EUR', 'bestaetigt', 123400, 'geheim-v8')", [p, mara])
    await db.run("INSERT INTO trips (project_id, person_type, person_id, person_name, purpose, from_date, to_date, kilometers) VALUES (?, 'cast', ?, 'Mara Lind', 'Dreh Husum', '2027-05-11', '2027-05-13', 320)", [p, mara])
    await db.run("INSERT INTO catering_preferences (project_id, person_type, person_id, dietary, allergies) VALUES (?, 'cast', ?, 'vegetarisch', 'Nüsse')", [p, mara])
    await db.run("INSERT INTO email_outbox (project_id, subject, html, recipient_email, status) VALUES (?, 'Dispo Tag 1', '<p>x</p>', 'MARA@d8.test', 'ohne_versand')", [p])
    await db.run("INSERT INTO continuity_notes (project_id, scene_id, cast_id, category, description, shoot_day_id) VALUES (?, ?, ?, 'kostüm', 'Roter Schal', ?)", [p, szene, mara, tag])
    const bus = (await db.run("INSERT INTO vehicles (project_id, name, driver_crew_id) VALUES (?, 'Bus', ?)", [p, lars])).id
    const fahrt = (await db.run("INSERT INTO call_sheet_rides (call_sheet_id, vehicle_id, driver_crew_id, depart_time, from_place, to_place) VALUES (?, ?, ?, 380, 'Hotel', 'Deich')", [dispo, bus, lars])).id
    await db.run('INSERT INTO call_sheet_ride_people (ride_id, entry_id) VALUES (?, ?)', [fahrt, eintrag])
  })
  const bereich = (a: any, name: string) => a.posten.find((x: any) => x.bereich === name)

  it('je Bereich eine Tabelle mit deutschen Feldnamen und lesbaren Werten', async () => {
    const a = (await hole(`/api/projects/${p}/datenschutz/auskunft?art=cast&person=${mara}`, tokenInhaber)).daten
    expect(a).toMatchObject({ projekt: 'Auskunft D8', erstellt_von: 'Inhaberin', verantwortlich: 'Nordlicht Film', name: 'Mara Lind' })
    expect(a.posten.map((x: any) => x.bereich)).toEqual([
      'Stammdaten', 'Kontakt', 'Einsätze', 'Arbeitszeiten', 'Tagesberichte', 'Sperrtage', 'Termine', 'Verträge', 'Reisen', 'Unterkunft',
      'Fahrten', 'Verpflegung', 'Anschlussnotizen', 'Verteiler', 'Casting', 'E-Mails',
    ])
    const paare = Object.fromEntries(bereich(a, 'Stammdaten').zeilen)
    expect(paare).toMatchObject({ Name: 'Mara Lind', Figur: 'Johanna', Geburtsdatum: '02.05.1990', 'Gage je Tag': '1.234,00\u00a0€', Notizen: 'Vegetarierin' })
    expect(Object.fromEntries(bereich(a, 'Kontakt').zeilen)).toMatchObject({ 'E-Mail': 'mara@d8.test', Telefon: '0170 77', Agentur: 'Agentur Nord' })
    expect(bereich(a, 'Einsätze')).toMatchObject({ spalten: ['Drehtag', 'Datum', 'Call', 'Maske', 'Eingecheckt'], zeilen: [['Drehtag 1', '12.05.2027', '07:15', '06:40', 'Nein']] })
    expect(bereich(a, 'Arbeitszeiten').zeilen).toEqual([['Drehtag 1', '12.05.2027', '07:15', '18:00', '45 Min.', expect.any(String), 'geprüft']])
    expect(bereich(a, 'Sperrtage').zeilen).toEqual([['01.06.2027', '03.06.2027', 'Theater']])
    expect(bereich(a, 'Termine').zeilen).toEqual([['Leseprobe', 'Probe', '30.04.2027']])
    expect(bereich(a, 'Verträge').zeilen[0]).toEqual(expect.arrayContaining(['Vertrag Mara', 'Darstellervertrag', 'bestätigt', '1.234,00\u00a0€']))
    expect(bereich(a, 'Reisen').zeilen[0]).toEqual(expect.arrayContaining(['Dreh Husum', '11.05.2027', '13.05.2027', '320 km']))
    expect(bereich(a, 'Fahrten').zeilen).toEqual([['Drehtag 1', '12.05.2027', 'Mitfahrt', '06:20', 'Hotel', 'Deich', 'Bus']])
    expect(bereich(a, 'Verpflegung').zeilen).toEqual([['vegetarisch', 'Nüsse']])
    expect(bereich(a, 'Anschlussnotizen').zeilen).toEqual([['12.05.2027', '4', 'kostüm', 'Roter Schal']])
    expect(bereich(a, 'E-Mails').zeilen[0]).toEqual(expect.arrayContaining(['Dispo Tag 1', 'nicht verschickt (kein Mailserver)']))
    // Leere Bereiche stehen da und sagen es
    expect(bereich(a, 'Casting')).toMatchObject({ zeilen: [], eintraege: [] })

    // Stab: eigene Felder, Fahrzeug als Fahrer
    const s = (await hole(`/api/projects/${p}/datenschutz/auskunft?art=crew&person=${lars}`, tokenInhaber)).daten
    expect(Object.fromEntries(bereich(s, 'Stammdaten').zeilen)).toMatchObject({ Funktion: 'Fahrer', Abteilung: 'Produktion', 'Gage je Tag': '987,00\u00a0€', 'Fahrer von': 'Bus' })
    expect(bereich(s, 'Fahrten').zeilen).toEqual([['Drehtag 1', '12.05.2027', 'Fahrer', '06:20', 'Hotel', 'Deich', 'Bus']])
    expect(s.posten.some((x: any) => x.bereich === 'Sperrtage')).toBe(false)
  })

  it('eine Person ohne Mailadresse: Auskunft ohne fremde Mails und Verteiler', async () => {
    // Anonymisierte Mails tragen keine Adresse - sie gehören niemandem ohne Mail
    await db.run("INSERT INTO email_outbox (project_id, subject, html, recipient_email, status) VALUES (?, 'Anonym', '', '', 'gesendet')", [p])
    for (const [art, id] of [
      ['cast', (await db.run("INSERT INTO cast (project_id, actor_name) VALUES (?, 'Ohne Mail')", [p])).id],
      ['crew', (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Ohne Mail', 'Ton')", [p])).id],
      ['extra', (await db.run("INSERT INTO extras (project_id, name) VALUES (?, 'Ohne Mail')", [p])).id],
    ] as const) {
      const r = await hole(`/api/projects/${p}/datenschutz/auskunft?art=${art}&person=${id}`, tokenInhaber)
      expect(r.status, art).toBe(200)
      expect(bereich(r.daten, 'E-Mails').eintraege, art).toEqual([])
      expect(bereich(r.daten, 'Verteiler').eintraege, art).toEqual([])
    }
  })

  it('keine Kennung, kein englischer Feldname, kein Zugangsschlüssel im Dokument', async () => {
    const { auskunft, auskunftHtml } = await import('../lib/auskunft')
    const a = (await auskunft(p, 'cast', mara))!
    const html = auskunftHtml({ ...a, projekt: 'Auskunft D8', erstellt_am: '2026-11-29', erstellt_von: 'Inhaberin', verantwortlich: 'Nordlicht Film' })
    const text = html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n')
    expect(text).toContain('Auskunft nach Artikel 15 DSGVO')
    expect(text).toContain('Mara Lind')
    expect(text).toContain('29.11.2026')
    expect(text).toContain('Erstellt von')
    expect(text).not.toMatch(/geheim-d8|geheim-v8/)
    expect(text).not.toMatch(/\b(person_id|project_id|call_time|fee|status|birthdate|notes|created_at|undefined|null|NaN|true|false)\b/)
    for (const x of a.posten) {
      expect(x.spalten.every((t: string) => /^[A-ZÄÖÜ]/.test(t) && !/_/.test(t)), x.bereich).toBe(true)
      expect(x.spalten.some((t: string) => /\bID\b|Kennung/i.test(t)), x.bereich).toBe(false)
    }
    // Die maschinenlesbare Fassung trägt ebenfalls keinen Zugangsschlüssel
    expect(JSON.stringify(a)).not.toMatch(/geheim-d8|geheim-v8/)
  })

  it('ohne Recht auf Gagen: keine Gage und kein Vertrag, weder im Dokument noch in der Datei', async () => {
    const { auskunft, auskunftHtml } = await import('../lib/auskunft')
    const a = (await auskunft(p, 'cast', mara, { mitGagen: false }))!
    const alles = JSON.stringify(a) + auskunftHtml({ ...a, projekt: 'x', erstellt_am: '2026-11-29', erstellt_von: 'Regie', verantwortlich: '' })
    expect(alles).not.toMatch(/123400|1\.234,00|45600|456,00|Vertrag Mara/)
    expect(a.posten.some((x) => x.bereich === 'Verträge')).toBe(false)
    expect(Object.fromEntries(a.posten.find((x) => x.bereich === 'Stammdaten')!.zeilen)).toMatchObject({ Name: 'Mara Lind' })
  })

  it('Regie und fremde Konten bekommen weder Auskunft noch PDF; unbekannte Person 404', async () => {
    const regie = (await db.run("INSERT INTO users (email, password_hash, name, role) VALUES ('regie-d8@example.com', 'x', 'Regie', 'user')")).id
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'director')", [p, regie])
    const { signToken } = await import('../middleware/auth')
    const tokenRegie = signToken({ id: regie, email: 'regie-d8@example.com', name: 'Regie', role: 'user' } as any)
    for (const t of [tokenRegie, tokenFremd]) {
      expect((await hole(`/api/projects/${p}/datenschutz/auskunft?art=cast&person=${mara}`, t)).status).toBe(403)
      expect((await hole(`/api/projects/${p}/datenschutz/auskunft.pdf?art=cast&person=${mara}`, t)).status).toBe(403)
    }
    expect((await hole(`/api/projects/${p}/datenschutz/auskunft.pdf?art=cast&person=999999`, tokenInhaber)).status).toBe(404)
    expect((await hole(`/api/projects/${p}/datenschutz/auskunft.pdf?art=hund&person=${mara}`, tokenInhaber)).status).toBe(400)
  })

  it('jede Spalte der drei Personentabellen steht in der Auskunft oder hat einen Grund, es nicht zu tun', async () => {
    const { STAMMFELDER, OHNE_AUSKUNFT } = await import('../lib/auskunft')
    for (const [art, tabelle] of [['cast', 'cast'], ['crew', 'crew'], ['extra', 'extras']] as const) {
      const spalten = (await db.all("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ?", [tabelle])).map((z: any) => z.column_name)
      const bekannt = new Set<string>([...STAMMFELDER[art].map((f: any) => f.spalte), ...Object.keys(OHNE_AUSKUNFT)])
      expect(spalten.filter((s: string) => !bekannt.has(s)), tabelle).toEqual([])
    }
  })
})

describe('Ökologische Standards: Daten und Nachweise (AP E9)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  let p = 0, t1 = 0, t2 = 0
  const reisen: Record<string, any> = {}
  beforeAll(async () => {
    p = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Umwelt E9', ?)", [nutzerId])).id
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Johanna')", [p])).id
    const mara = (await db.run("INSERT INTO cast (project_id, character_id, actor_name) VALUES (?, ?, 'Mara')", [p, rolle])).id
    const lars = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Lars', 'Licht')", [p])).id
    const ida = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Ida', 'Ton')", [p])).id
    const statisten = (await db.run("INSERT INTO extras (project_id, name, is_group, headcount) VALUES (?, 'Statisten', true, 20)", [p])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'Deich')", [p])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, rolle])
    t1 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date, catering_count) VALUES (?, 1, '2027-05-12', 30)", [p])).id
    t2 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 2, '2027-05-13')", [p])).id
    await db.run("INSERT INTO shoot_days (project_id, day_number, date, status, catering_count) VALUES (?, 3, '2027-05-14', 'Ausgefallen', 99)", [p])
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [t1, szene])
    await db.run("INSERT INTO catering_preferences (project_id, person_type, person_id, dietary) VALUES (?, 'cast', ?, 'vegan'), (?, 'crew', ?, 'vegetarisch')", [p, mara, p, ida])
    // Tag 1 mit Dispo: Mara, Lars, Ida und 12 von 20 Statisten; Tag 2 ohne Dispo: der Stab
    const dispo = (await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [t1])).id
    for (const [art, id, n] of [['cast', mara, 1], ['crew', lars, 1], ['crew', ida, 1], ['extra', statisten, 12]] as const) {
      await db.run('INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time, headcount) VALUES (?, ?, ?, 480, ?)', [dispo, art, id, n])
    }
    const bus = (await db.run("INSERT INTO vehicles (project_id, name, type) VALUES (?, 'Bus', 'Kleinbus'), (?, 'Golf', 'PKW'), (?, 'Passat', 'PKW')", [p, p, p])).id
    await db.run("INSERT INTO call_sheet_rides (call_sheet_id, vehicle_id, depart_time) VALUES (?, ?, 380)", [dispo, bus])
    const hotel = (await db.run("INSERT INTO accommodations (project_id, name) VALUES (?, 'Hotel Deich')", [p])).id
    const pension = (await db.run("INSERT INTO accommodations (project_id, name) VALUES (?, 'Pension Priel')", [p])).id
    await db.run("INSERT INTO accommodation_rooms (accommodation_id, person_type, person_id, nights) VALUES (?, 'cast', ?, 3), (?, 'crew', ?, 2)", [hotel, mara, hotel, lars])
    const anlegen = async (kind: string, person: [string, number, string], km: number, von: string, bis: string, haus?: number) =>
      (await sende(`/api/projects/${p}/reisen`, { person_type: person[0], person_id: person[1], person_name: person[2], purpose: kind, from_date: von, to_date: bis, kilometers: km, vehicle_kind: kind, ...(haus ? { accommodation_id: haus } : {}) })).daten
    reisen.bahn = await anlegen('bahn', ['cast', mara, 'Mara'], 600, '2027-05-11', '2027-05-14')
    reisen.pkw = await anlegen('pkw', ['crew', lars, 'Lars'], 320, '2027-05-11', '2027-05-13', hotel)
    reisen.flug = await anlegen('flug', ['crew', ida, 'Ida'], 1200, '2027-05-12', '2027-05-14', pension)
    reisen.fremd = await anlegen('pkw', ['crew', 0, 'Gast'], 0, '2027-05-12', '2027-05-13')
  })
  const daten = async () => (await hole(`/api/projects/${p}/umweltdaten`, tokenInhaber)).daten
  const werte = (d: any, bereich: string) => d.abschnitte.find((a: any) => a.bereich === bereich).zeilen.map((z: any) => [z.schluessel, z.zusatz, z.wert, z.einheit])

  it('Verkehrsmittel an der Reise: Kilometerpauschale nur für Auto und anderes Motorfahrzeug', async () => {
    expect(reisen.bahn).toMatchObject({ vehicle_kind: 'bahn' })
    expect(reisen.bahn.abrechnung.fahrtCents).toBe(0)
    expect(reisen.flug.abrechnung.fahrtCents).toBe(0)
    expect(reisen.pkw.abrechnung.fahrtCents).toBe(9600)
    const liste = (await hole(`/api/projects/${p}/reisen`, tokenInhaber)).daten.reisen
    expect(liste.map((r: any) => [r.vehicle_kind, r.fahrt_cents]).sort()).toEqual([['bahn', 0], ['flug', 0], ['pkw', 0], ['pkw', 9600]])
    const csv = await (await fetch(`${basis}/api/projects/${p}/reisen/export.csv`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })).text()
    expect(csv.split('\r\n')[0]).toContain('Verkehrsmittel')
    expect(csv.split('\r\n').find((z) => z.startsWith('Mara'))).toMatch(/;600;0,00;.*;Bahn$/)
    // Die Kalkulation übernimmt dieselben Beträge
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K' })).daten
    await sende(`/api/budget-versions/${k.id}/kosten-uebernehmen`, {})
    const zeilen = (await hole(`/api/budget-versions/${k.id}/lines`, tokenInhaber)).daten as any[]
    expect(zeilen.filter((z) => JSON.stringify(z).includes('Mara') && z.total_cents === reisen.bahn.abrechnung.gesamtCents)).toHaveLength(1)
    // Unbekanntes sagt, warum; die alte Seite ohne Verkehrsmittel ändert nichts daran
    expect((await sende(`/api/projects/${p}/reisen/${reisen.bahn.id}`, { vehicle_kind: 'rakete' }, 'PUT')).status).toBe(400)
    expect((await sende(`/api/projects/${p}/reisen`, { person_name: 'x', from_date: '2027-05-12', vehicle_kind: 'rakete' })).status).toBe(400)
    expect((await sende(`/api/projects/${p}/reisen/${reisen.bahn.id}`, { purpose: 'Anreise' }, 'PUT')).daten.vehicle_kind).toBe('bahn')
  })

  it('Strom je Drehtag an der Dispo: gespeichert, beim Speichern ohne die Felder bleibt er, Unsinn 400', async () => {
    const eins = (await sende(`/api/shoot-days/${t1}/call-sheet`, { power_source: 'oekostrom', power_amount: 120.5, power_unit: 'kWh' })).daten
    expect(eins).toMatchObject({ power_source: 'oekostrom', power_amount: 120.5, power_unit: 'kWh' })
    expect((await sende(`/api/shoot-days/${t1}/call-sheet`, { notes: 'Anderes Feld' })).daten).toMatchObject({ power_source: 'oekostrom', power_amount: 120.5 })
    for (const falsch of [{ power_source: 'sonne' }, { power_amount: -1 }, { power_amount: 'viel' }, { power_unit: 'Fass' }]) {
      expect((await sende(`/api/shoot-days/${t1}/call-sheet`, falsch)).status, JSON.stringify(falsch)).toBe(400)
    }
    expect((await hole(`/api/shoot-days/${t1}/call-sheet`, tokenInhaber)).daten).toMatchObject({ power_source: 'oekostrom', power_amount: 120.5, power_unit: 'kWh' })
  })

  it('die Tabelle nennt Personenkilometer, Nächte, Essen und Strom; die Summen stimmen mit Reise, Unterkunft und Verpflegung', async () => {
    const d = await daten()
    expect(werte(d, 'produktion')).toEqual([['drehtage', null, 2, 'Tage'], ['stab', null, 2, 'Personen'], ['besetzung', null, 1, 'Personen'], ['komparserie', null, 20, 'Personen']])
    expect(werte(d, 'reisen')).toEqual([['pkm', 'bahn', 600, 'km'], ['pkm', 'flug', 1200, 'km'], ['pkm', 'pkw', 320, 'km'], ['ohne_km', null, 1, 'Reisen']])
    const liste = (await hole(`/api/projects/${p}/reisen`, tokenInhaber)).daten.reisen as any[]
    expect(werte(d, 'reisen').filter((z: any) => z[0] === 'pkm').reduce((n: number, z: any) => n + z[2], 0)).toBe(liste.reduce((n, r) => n + r.kilometers, 0))

    // Hotel: Belegung 3 + 2. Pension ohne Zimmer: zwei Nächte aus der Reise.
    // Mara ist im Hotel belegt, ihre Reise ohne Haus zählt nicht noch einmal;
    // die Reise des Gasts ist eine Nacht ohne Unterkunft.
    expect(werte(d, 'naechte')).toEqual([['haus', 'Hotel Deich', 5, 'Nächte'], ['haus_reise', 'Pension Priel', 2, 'Nächte'], ['ohne_haus', null, 1, 'Nächte'], ['summe', null, 8, 'Nächte']])
    const haeuser = (await hole(`/api/projects/${p}/unterkuenfte`, tokenInhaber)).daten as any[]
    expect(haeuser.find((h) => h.name === 'Hotel Deich').naechte_gesamt).toBe(5)

    expect(werte(d, 'fahrzeuge')).toEqual([['art', 'Kleinbus', 1, 'Fahrzeuge'], ['art', 'PKW', 2, 'Fahrzeuge'], ['fahrten', null, 1, 'Fahrten']])

    // Tag 1: 3 Personen und 12 Statisten; Tag 2 ohne Dispo: 2 vom Stab
    expect(werte(d, 'verpflegung')).toEqual([['essen', null, 17, 'Essen'], ['vegetarisch', null, 2, 'Essen'], ['vegan', null, 1, 'Essen'], ['essen_dispo', null, 30, 'Essen']])
    let essen = 0
    for (const t of [t1, t2]) essen += Object.values((await hole(`/api/shoot-days/${t}/catering-list`, tokenInhaber)).daten.summary as Record<string, number>).reduce((a, b) => a + b, 0)
    expect(essen).toBe(17)

    await sende(`/api/shoot-days/${t2}/call-sheet`, { power_source: 'aggregat', power_amount: 45, power_unit: 'Liter' })
    expect(werte(await daten(), 'strom')).toEqual([['menge', 'oekostrom', 120.5, 'kWh'], ['menge', 'aggregat', 45, 'Liter'], ['ohne_angabe', null, 0, 'Tage']])
    // Jede Zahl mit ihrer Quelle und der Seite dazu
    for (const a of d.abschnitte) for (const z of a.zeilen) {
      expect(z.quelle.length, `${a.bereich} ${z.schluessel}`).toBeGreaterThan(8)
      expect(['reise', 'fahrzeuge', 'catering', 'tagesdispo', 'drehplan', 'stabliste', 'besetzung', 'komparsen']).toContain(z.seite)
    }
  })

  it('CSV und Dokument tragen dieselben Zeilen mit Quelle; fremde Konten 403', async () => {
    const csv = await (await fetch(`${basis}/api/projects/${p}/umweltdaten?format=csv`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })).text()
    const zeilen = csv.replace(/^\uFEFF/, '').trim().split('\r\n')
    expect(zeilen[0]).toBe('Bereich;Angabe;Wert;Einheit;Quelle')
    expect(zeilen).toContainEqual(expect.stringMatching(/^Reisen;Bahn;600;km;Reise/))
    expect(zeilen).toContainEqual(expect.stringMatching(/^Strom;Ökostrom;120,5;kWh;/))
    const { umweltdaten, umweltHtml } = await import('../lib/umweltdaten')
    const html = umweltHtml({ ...(await umweltdaten(db, p)), projekt: 'Umwelt E9' }).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')
    expect(html).toContain('Personenkilometer')
    expect(html).toMatch(/Hotel Deich\s+5\s+Nächte/)
    expect(html).toContain('kein CO2-Rechner')
    for (const pfad of ['umweltdaten', 'umweltdaten?format=csv', 'umweltdaten.pdf']) {
      expect((await hole(`/api/projects/${p}/${pfad}`, tokenFremd)).status, pfad).toBe(403)
    }
  })

  it('ein leeres Projekt behauptet nichts: keine erfundenen Nullen bei Strom und Reisen', async () => {
    const leer = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Umwelt leer', ?)", [nutzerId])).id
    const d = (await hole(`/api/projects/${leer}/umweltdaten`, tokenInhaber)).daten
    expect(d.abschnitte.map((a: any) => [a.bereich, a.zeilen.length])).toEqual([['produktion', 4], ['reisen', 0], ['naechte', 0], ['fahrzeuge', 0], ['verpflegung', 0], ['strom', 0]])
  })
})

describe('Abschluss (AP D9)', () => {
  it('die Großproduktion zeigt die neuen Flächen: Units, Gruppen, Genehmigungen, zweite Fassung, FFA-Kalkulation', async () => {
    const { seedGrossproduktion } = await import('../db/grossproduktion')
    const { projectId: p } = await seedGrossproduktion(nutzerId, { ohneTeam: true })
    const d = async (pfad: string) => (await hole(`/api/projects/${p}/${pfad}`, tokenInhaber)).daten as any
    expect((await d('units')).map((u: any) => u.name)).toEqual(['Hauptteam', '2nd Unit'])
    const gruppen = (await d('extras')).filter((e: any) => e.is_group)
    expect(gruppen.length).toBeGreaterThanOrEqual(3)
    expect(gruppen.some((g: any) => g.minors_included)).toBe(true)
    expect(gruppen.every((g: any) => g.fee_per_day > 0)).toBe(true)
    // Abgerufen mit Anzahl, kleiner als die Gruppe
    const abrufe = await db.all("SELECT e.headcount, x.headcount AS koepfe FROM call_sheet_entries e JOIN extras x ON x.id = e.person_id WHERE e.person_type = 'extra' AND x.project_id = ? AND x.is_group", [p])
    expect(abrufe.length).toBeGreaterThan(0)
    expect(abrufe.every((a: any) => a.headcount >= 1 && a.headcount <= a.koepfe)).toBe(true)

    const motive = await db.all('SELECT id FROM locations WHERE project_id = ? AND permit_required', [p])
    expect(motive.length).toBeGreaterThanOrEqual(3)
    expect(new Set((await db.all('SELECT status FROM permits WHERE project_id = ?', [p])).map((x: any) => x.status))).toEqual(new Set(['liegt vor', 'beantragt', 'offen']))

    const fassungen = await db.all('SELECT number, color FROM script_revisions WHERE project_id = ? ORDER BY number', [p])
    expect(fassungen).toEqual([{ number: 0, color: 'weiss' }, { number: 1, color: 'blau' }])
    const geaendert = await db.all("SELECT s.scene_number FROM script_revision_scenes s JOIN script_revisions r ON r.id = s.revision_id WHERE r.project_id = ? AND r.number = 1 AND s.change = 'geaendert'", [p])
    expect(geaendert).toHaveLength(3)
    expect((await db.get('SELECT COUNT(*) AS n FROM screenplay_blocks WHERE project_id = ? AND revision_id IS NOT NULL', [p])).n).toBe(3)

    const aktiv = (await d('budget-versions')).find((v: any) => v.status === 'Aktiv')
    expect(aktiv.schema).toBe('ffa')
    const zeilen = (await hole(`/api/budget-versions/${aktiv.id}/lines`, tokenInhaber)).daten as any[]
    expect(zeilen.every((z) => z.cost_group >= 1 && z.cost_group <= 11)).toBe(true)
    const { auswertung } = await import('../lib/ffaSchema')
    const version = await db.get('SELECT * FROM budget_versions WHERE id = ?', [aktiv.id])
    expect(auswertung(zeilen, version).rechenwerk.herstellungskosten).toBe(Number(version.total_cents))
    // Was das Rechenwerk rechnet, steht nicht noch einmal als Zeile da
    expect(zeilen.some((z) => /Handlungskosten|Überschreitungsreserve|Sozialabgaben/.test(z.description))).toBe(false)

    // Kein Ausfall im Konfliktradar, auch nicht bei dieser Größe
    const radar = await d('conflicts')
    expect(radar.filter((k: any) => k.category === 'Prüfung')).toEqual([])
    expect(radar.some((k: any) => /Genehmigung/.test(k.message))).toBe(true)
  }, 120_000)

  it('KI verfügbar: sagt ja oder nein und verrät den Schlüssel nicht; nur Mitgliedern', async () => {
    const vorher = process.env.ANTHROPIC_API_KEY
    try {
      delete process.env.ANTHROPIC_API_KEY
      const pfad = `/api/projects/${projektId}/ki`
      expect((await hole(pfad, tokenInhaber)).daten).toEqual({ verfuegbar: false })
      process.env.ANTHROPIC_API_KEY = 'nur-fuer-den-test'
      expect((await hole(pfad, tokenInhaber)).daten).toEqual({ verfuegbar: true })
      expect((await fetch(`${basis}${pfad}`)).status).toBe(401)
      expect((await hole(pfad, tokenFremd)).status).toBe(403)
    } finally {
      if (vorher === undefined) delete process.env.ANTHROPIC_API_KEY
      else process.env.ANTHROPIC_API_KEY = vorher
    }
  })
})

describe('Verknüpfungen statt Freitext (AP D6)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  it('Ein Projekt entsteht in der gewählten Firma, nicht in einer fremden', async () => {
    const firma = (await sende('/api/companies', { name: 'D6 Anlegen' })).daten
    const p = (await sende('/api/projects', { title: 'Mit Firma', company_id: firma.id })).daten
    expect(p.company_id).toBe(firma.id)
    expect((await sende('/api/projects', { title: 'Ohne Firma' })).daten.company_id).toBeNull()
    expect((await hole('/api/projects', tokenFremd, { method: 'POST', body: JSON.stringify({ title: 'Fremd', company_id: firma.id }) })).status).toBe(403)
  })

  it('Fahrer aus dem Stab: Name und Telefon folgen der Person, Fremdfahrer bleiben Text', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Fahrer D6', nutzerId])).id
    const anderes = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Fahrer D6 b', nutzerId])).id
    const lars = (await db.run("INSERT INTO crew (project_id, name, role, phone) VALUES (?, 'Lars Weber', 'Fahrer', '0178 1')", [p])).id
    const fremd = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Fremd', 'Fahrer')", [anderes])).id
    const bus = (await sende(`/api/projects/${p}/vehicles`, { name: 'Bus', driver_crew_id: lars })).daten
    expect(bus).toMatchObject({ driver_crew_id: lars, driver_name: 'Lars Weber', driver_phone: '0178 1' })
    expect((await sende(`/api/projects/${p}/vehicles`, { name: 'Bus', driver_crew_id: fremd })).status).toBe(404)
    await db.run("UPDATE crew SET phone = '0178 2' WHERE id = ?", [lars])
    expect((await hole(`/api/projects/${p}/vehicles`, tokenInhaber)).daten[0].driver_phone).toBe('0178 2')
    // Alte Seite schickt die Zeile ohne driver_crew_id zurück: bleibt verknüpft
    expect((await sende(`/api/projects/${p}/vehicles/${bus.id}`, { name: 'Bus 2', driver_name: 'Lars Weber', driver_phone: '0178 2' }, 'PUT')).daten).toMatchObject({ name: 'Bus 2', driver_crew_id: lars })
    expect((await sende(`/api/projects/${p}/vehicles/${bus.id}`, { driver_crew_id: null, driver_name: 'Taxi Krause', driver_phone: '030 1' }, 'PUT')).daten).toMatchObject({ driver_crew_id: null, driver_name: 'Taxi Krause', driver_phone: '030 1' })
    await sende(`/api/projects/${p}/vehicles/${bus.id}`, { driver_crew_id: lars }, 'PUT')
    // Ohne die Person auch kein Fahrer
    await db.run('DELETE FROM crew WHERE id = ?', [lars])
    expect((await hole(`/api/projects/${p}/vehicles`, tokenInhaber)).daten[0]).toMatchObject({ driver_crew_id: null, driver_name: '', driver_phone: '' })
  })

  it('Mittag gestellt aus der Dispo: gekürzt in Reise, CSV und Kalkulation, von Hand geändert bleibt', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Mittag D6', nutzerId])).id
    const person = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Mia', 'Ton')", [p])).id
    const andere = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Olaf', 'Licht')", [p])).id
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-03-02')", [p])).id
    const dispo = (await db.run('INSERT INTO call_sheets (shoot_day_id, lunch_call) VALUES (?, 0)', [tag])).id
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time) VALUES (?, 'crew', ?, 480)", [dispo, person])
    const anlegen = async (id: number, name: string) => (await sende(`/api/projects/${p}/reisen`, { person_type: 'crew', person_id: id, person_name: name, from_date: '2027-03-01', to_date: '2027-03-03' })).daten
    const reise = await anlegen(person, 'Mia')
    const ohne = await anlegen(andere, 'Olaf')
    const mittag = (r: any) => r.tage.map((t: any) => [t.lunch, t.lunch_from_dispo])
    expect(mittag(reise)).toEqual([[false, false], [false, false], [false, false]])
    const voll = reise.abrechnung.verpflegungCents

    // Die Dispo bekommt ein Mittagessen: gilt ohne weiteres Zutun, nur für ihre Leute
    await db.run('UPDATE call_sheets SET lunch_call = 780 WHERE id = ?', [dispo])
    const jetzt = (await hole(`/api/projects/${p}/reisen/${reise.id}`, tokenInhaber)).daten
    expect(mittag(jetzt)).toEqual([[false, false], [true, true], [false, false]])
    expect(voll - jetzt.abrechnung.verpflegungCents).toBe(1120)
    expect(mittag((await hole(`/api/projects/${p}/reisen/${ohne.id}`, tokenInhaber)).daten)[1]).toEqual([false, false])
    const liste = (await hole(`/api/projects/${p}/reisen`, tokenInhaber)).daten.reisen
    expect(liste.find((r: any) => r.id === reise.id).verpflegung_cents).toBe(jetzt.abrechnung.verpflegungCents)

    const csv = await (await fetch(`${basis}/api/projects/${p}/reisen/export.csv`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })).text()
    expect(csv.split('\r\n').find(z => z.startsWith('Mia'))).toContain(`;${(jetzt.abrechnung.verpflegungCents / 100).toFixed(2).replace('.', ',')};`)
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K' })).daten
    await sende(`/api/budget-versions/${k.id}/kosten-uebernehmen`, {})
    const zeilen = (await hole(`/api/budget-versions/${k.id}/lines`, tokenInhaber)).daten as any[]
    expect(zeilen.filter((z) => JSON.stringify(z).includes('Mia') && z.total_cents === jetzt.abrechnung.gesamtCents)).toHaveLength(1)

    // Ausgefallener Tag: kein Essen
    await db.run("UPDATE shoot_days SET status = 'Ausgefallen' WHERE id = ?", [tag])
    expect(mittag((await hole(`/api/projects/${p}/reisen/${reise.id}`, tokenInhaber)).daten)[1]).toEqual([false, false])
    await db.run("UPDATE shoot_days SET status = 'Geplant' WHERE id = ?", [tag])

    // Von Hand geändert bleibt geändert
    const geaendert = (await sende(`/api/projects/${p}/reisen/${reise.id}/tage/${jetzt.tage[1].id}`, { lunch: false }, 'PUT')).daten
    expect(mittag(geaendert)[1]).toEqual([false, false])
    expect(geaendert.abrechnung.verpflegungCents).toBe(voll)
    // Ein anderes Feld rührt das Mittagessen nicht an
    await sende(`/api/projects/${p}/reisen/${ohne.id}/tage/${(await hole(`/api/projects/${p}/reisen/${ohne.id}`, tokenInhaber)).daten.tage[0].id}`, { dinner: true }, 'PUT')
    expect((await db.get('SELECT COUNT(*) AS n FROM trip_days d JOIN trips t ON t.id = d.trip_id WHERE t.id = ? AND d.lunch_manual', [ohne.id])).n).toBe(0)
  })

  /** Projekt mit zwei Darstellerinnen; Mara dreht am 12.05.2027. */
  const sperrtagProjekt = async (titel: string) => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [titel, nutzerId])).id
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Johanna')", [p])).id
    const mara = (await db.run("INSERT INTO cast (project_id, character_id, actor_name) VALUES (?, ?, 'Mara Lind')", [p, rolle])).id
    const ida = (await db.run("INSERT INTO cast (project_id, actor_name) VALUES (?, 'Ida Korn')", [p])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'Deich')", [p])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, rolle])
    const tag = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-05-12')", [p])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tag, szene])
    return { p, mara, ida, tag }
  }
  const sperren = async (p: number) => ((await hole(`/api/projects/${p}/blackout-dates`, tokenInhaber)).daten as any[])
    .map((b) => [b.cast_id, b.start_date, b.end_date, b.reason])
  const radar = async (p: number) => ((await hole(`/api/projects/${p}/conflicts`, tokenInhaber)).daten as any[])
    .filter((k) => k.link === 'sperrtage').map((k) => `${k.message} | ${k.detail}`)

  it('Termin "Sperrtag" mit Personen sperrt sie, geändert zieht der Sperrtag mit, von Hand Angelegtes bleibt', async () => {
    const { p, mara, ida } = await sperrtagProjekt('Sperrtag D6')
    await sende(`/api/projects/${p}/cast/${ida}/blackout-dates`, { start_date: '2027-05-20', end_date: '2027-05-21', reason: 'Theater' })
    const vonHand = [ida, '2027-05-20', '2027-05-21', 'Theater']

    const t = (await sende(`/api/projects/${p}/events`, { title: 'Premiere Köln', start_date: '2027-05-12', type: 'Sperrtag', cast_ids: [mara] })).daten
    expect(t.cast_ids).toEqual([mara])
    expect(await sperren(p)).toEqual([[mara, '2027-05-12', '2027-05-12', 'Premiere Köln'], vonHand])
    expect(await radar(p)).toEqual(['Mara Lind ist am 12.05.2027 gesperrt | Drehtag 1 - Premiere Köln'])

    // Datum, Titel und Personen geändert
    await sende(`/api/events/${t.id}`, { ...t, title: 'Premiere Wien', start_date: '2027-05-14', end_date: '2027-05-15', cast_ids: [mara, ida] }, 'PUT')
    expect((await sperren(p)).sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(b[1]))).toEqual([
      [mara, '2027-05-14', '2027-05-15', 'Premiere Wien'], [ida, '2027-05-14', '2027-05-15', 'Premiere Wien'], vonHand,
    ])
    expect(await radar(p)).toEqual([])
    // Ohne cast_ids bleiben die Personen, das Ende vor dem Beginn heißt: ein Tag
    await sende(`/api/events/${t.id}`, { title: 'Premiere', start_date: '2027-05-12', end_date: '2027-05-01', type: 'Sperrtag', color: '', notes: '', all_day: true }, 'PUT')
    expect((await sperren(p)).filter((s) => s[0] === mara)).toEqual([[mara, '2027-05-12', '2027-05-12', 'Premiere']])
    // Eine Person weniger
    await sende(`/api/events/${t.id}`, { ...t, title: 'Premiere', cast_ids: [mara] }, 'PUT')
    expect(await sperren(p)).toEqual([[mara, '2027-05-12', '2027-05-12', 'Premiere'], vonHand])
    // Anderer Typ: kein Sperrtag mehr; zurück: wieder da
    await sende(`/api/events/${t.id}`, { ...t, type: 'Meeting', cast_ids: undefined }, 'PUT')
    expect(await sperren(p)).toEqual([vonHand])
    await sende(`/api/events/${t.id}`, { ...t, cast_ids: undefined }, 'PUT')
    expect(await sperren(p)).toEqual([[mara, '2027-05-12', '2027-05-12', 'Premiere Köln'], vonHand])

    // Ohne Personen ein reiner Kalendereintrag, andere Typen sperren niemanden
    await sende(`/api/projects/${p}/events`, { title: 'Betriebsruhe', start_date: '2027-05-12', type: 'Sperrtag' })
    await sende(`/api/projects/${p}/events`, { title: 'Leseprobe', start_date: '2027-05-12', type: 'Probe', cast_ids: [ida] })
    expect(await sperren(p)).toHaveLength(2)
  })

  it('Sperrtag aus einem Termin: gelöscht wird er im Kalender; Papierkorb bringt ihn mit zurück', async () => {
    const { inDenPapierkorb, ausDemPapierkorb } = await import('../lib/papierkorb')
    const { p, mara, ida } = await sperrtagProjekt('Sperrtag D6 b')
    const hand = (await sende(`/api/projects/${p}/cast/${mara}/blackout-dates`, { start_date: '2027-05-13', end_date: '2027-05-13' })).daten
    const t = (await sende(`/api/projects/${p}/events`, { title: 'Premiere', start_date: '2027-05-12', type: 'Sperrtag', cast_ids: [mara, ida] })).daten
    const verknuepft = ((await hole(`/api/projects/${p}/blackout-dates`, tokenInhaber)).daten as any[]).filter((b) => b.event_id === t.id)
    expect(verknuepft.map((b) => b.cast_id).sort()).toEqual([mara, ida].sort())
    expect(((await hole(`/api/projects/${p}/cast/${mara}/blackout-dates`, tokenInhaber)).daten as any[]).map((b) => b.reason)).toEqual(['Premiere', ''])

    // Auf der Sperrtage-Seite nicht löschbar, mit Grund
    const abgelehnt = await hole(`/api/blackout-dates/${verknuepft[0].id}`, tokenInhaber, { method: 'DELETE' })
    expect(abgelehnt.status).toBe(409)
    expect(abgelehnt.fehler).toContain('Premiere')
    expect((await hole(`/api/blackout-dates/${hand.id}`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    await sende(`/api/projects/${p}/cast/${mara}/blackout-dates`, { start_date: '2027-05-13', end_date: '2027-05-13' })
    const vorher = await sperren(p)
    expect(vorher).toHaveLength(3)

    // Termin löschen nimmt seine Sperrtage mit, Rückgängig bringt sie wieder
    const korb = (await inDenPapierkorb('project_events', t.id, { projectId: p }))!
    await hole(`/api/events/${t.id}`, tokenInhaber, { method: 'DELETE' })
    expect(await sperren(p)).toEqual([[mara, '2027-05-13', '2027-05-13', '']])
    expect((await ausDemPapierkorb(korb.id, p)).wiederhergestellt).toBe(true)
    expect(await sperren(p)).toEqual(vorher)
    expect(await radar(p)).toEqual(['Mara Lind ist am 12.05.2027 gesperrt | Drehtag 1 - Premiere'])

    // Darstellerin gelöscht: raus aus Termin und Sperrtagen. Zurückgeholt ist
    // sie wieder dabei, mit dem inzwischen geänderten Datum.
    const person = (await inDenPapierkorb('cast', mara, { projectId: p }))!
    expect((await hole(`/api/cast/${mara}`, tokenInhaber, { method: 'DELETE' })).status).toBeLessThan(300)
    const ohne = ((await hole(`/api/projects/${p}/events`, tokenInhaber)).daten as any[]).find((e) => e.id === t.id)
    expect(ohne.cast_ids).toEqual([ida])
    await sende(`/api/events/${t.id}`, { ...ohne, start_date: '2027-05-11' }, 'PUT')
    expect((await ausDemPapierkorb(person.id, p)).wiederhergestellt).toBe(true)
    const wieder = ((await hole(`/api/projects/${p}/events`, tokenInhaber)).daten as any[]).find((e) => e.id === t.id)
    expect([...wieder.cast_ids].sort()).toEqual([mara, ida].sort())
    expect((await sperren(p)).filter((s) => s[3] === 'Premiere').map((s) => s[1])).toEqual(['2027-05-11', '2027-05-11'])
  })

  it('Sperrtag-Termin: fremde Darsteller 404 ohne Spur, eine Sicherung zeigt auf die Kopie', async () => {
    const { importiereInhalt } = await import('../lib/wiederherstellung')
    const { p, mara } = await sperrtagProjekt('Sperrtag D6 c')
    const fremd = await sperrtagProjekt('Sperrtag D6 d')
    expect((await sende(`/api/projects/${p}/events`, { title: 'Fremd', start_date: '2027-05-12', type: 'Sperrtag', cast_ids: [mara, fremd.mara] })).status).toBe(404)
    expect((await hole(`/api/projects/${p}/events`, tokenInhaber)).daten).toEqual([])
    expect(await sperren(p)).toEqual([])
    expect((await hole(`/api/projects/${p}/events`, tokenFremd, { method: 'POST', body: JSON.stringify({ title: 'x', start_date: '2027-05-12', type: 'Sperrtag', cast_ids: [mara] }) })).status).toBe(403)

    const t = (await sende(`/api/projects/${p}/events`, { title: 'Premiere', start_date: '2027-05-12', type: 'Sperrtag', cast_ids: [mara] })).daten
    const tabellen: Record<string, any[]> = {}
    for (const name of ['characters', 'cast', 'project_events', 'event_people', 'cast_blackout_dates']) {
      tabellen[name] = await db.all(`SELECT * FROM ${name} WHERE project_id = ?`, [p])
    }
    const ziel = (await db.run("INSERT INTO projects (title, owner_id) VALUES ('Kopie D6', ?)", [nutzerId])).id
    await importiereInhalt(JSON.parse(JSON.stringify(tabellen)), ziel, nutzerId)
    const kopie = (await hole(`/api/projects/${ziel}/events`, tokenInhaber)).daten as any[]
    const maraKopie = (await db.get("SELECT id FROM cast WHERE project_id = ? AND actor_name = 'Mara Lind'", [ziel])).id
    expect(kopie.map((e) => [e.title, e.cast_ids])).toEqual([['Premiere', [maraKopie]]])
    expect(kopie[0].id).not.toBe(t.id)
    expect((await db.all('SELECT event_id, cast_id FROM cast_blackout_dates WHERE project_id = ?', [ziel]))).toEqual([{ event_id: kopie[0].id, cast_id: maraKopie }])
  })

  it('Verpflegungsliste ohne Dispo: Besetzung der Szenen und Stab, vorläufig; mit Dispo wie bisher', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Catering D6', nutzerId])).id
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Johanna')", [p])).id
    await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Unbeteiligt')", [p])
    const darstellerin = (await db.run("INSERT INTO cast (project_id, character_id, actor_name) VALUES (?, ?, 'Mara Lind')", [p, rolle])).id
    const licht = (await db.run("INSERT INTO crew (project_id, name, role) VALUES (?, 'Olaf', 'Licht')", [p])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'Deich')", [p])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, rolle])
    const t1 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-03-02')", [p])).id
    await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [t1, szene])
    await db.run("INSERT INTO catering_preferences (project_id, person_type, person_id, dietary) VALUES (?, 'cast', ?, 'vegan')", [p, darstellerin])

    const ohne = (await hole(`/api/shoot-days/${t1}/catering-list`, tokenInhaber)).daten
    expect(ohne.vorlaeufig).toBe(true)
    expect(ohne.entries.map((e: any) => [e.person_type, e.person_id]).sort()).toEqual([['cast', darstellerin], ['crew', licht]].sort())
    expect(ohne.summary).toEqual({ vegan: 1, keine: 1 })

    const dispo = (await db.run('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [t1])).id
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time) VALUES (?, 'crew', ?, 480)", [dispo, licht])
    const mit = (await hole(`/api/shoot-days/${t1}/catering-list`, tokenInhaber)).daten
    expect(mit.vorlaeufig).toBe(false)
    expect(mit.entries.map((e: any) => e.person_id)).toEqual([licht])

    // Ein ausgefallener Tag ohne Dispo hat niemanden
    const t2 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 2, '2027-03-03', 'Ausgefallen')", [p])).id
    expect((await hole(`/api/shoot-days/${t2}/catering-list`, tokenInhaber)).daten.entries).toEqual([])
  })

  it('Zeitraum einer Reise: erster und letzter Arbeitstag der Person, ohne Arbeitstag nichts', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Zeitraum D6', nutzerId])).id
    const rolle = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Johanna')", [p])).id
    const mara = (await db.run("INSERT INTO cast (project_id, character_id, actor_name) VALUES (?, ?, 'Mara')", [p, rolle])).id
    const ohne = (await db.run("INSERT INTO cast (project_id, actor_name) VALUES (?, 'Ohne Rolle')", [p])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'Deich')", [p])).id
    await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [szene, rolle])
    for (const [nr, datum, mitSzene] of [[1, '2027-04-01', false], [2, '2027-04-03', true], [3, '2027-04-07', true], [4, '2027-04-09', false]] as const) {
      const t = (await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, ?, ?)', [p, nr, datum])).id
      if (mitSzene) await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [t, szene])
    }
    expect((await hole(`/api/projects/${p}/reisen/zeitraum?person_type=cast&person_id=${mara}`, tokenInhaber)).daten).toEqual({ von: '2027-04-03', bis: '2027-04-07' })
    expect((await hole(`/api/projects/${p}/reisen/zeitraum?person_type=cast&person_id=${ohne}`, tokenInhaber)).daten).toBeNull()
    expect((await hole(`/api/projects/${p}/reisen/zeitraum?person_type=cast&person_id=${mara}`, tokenFremd)).status).toBe(403)
  })

  it('Agentur aus dem Adressbuch: umbenannt zieht sie in Besetzung, Komparserie, Kontaktliste und Vertrag mit', async () => {
    const firma = (await sende('/api/companies', { name: 'D6 Film' })).daten
    const andere = (await sende('/api/companies', { name: 'D6 Andere' })).daten
    const p = (await db.run('INSERT INTO projects (title, owner_id, company_id) VALUES (?, ?, ?)', ['Agentur D6', nutzerId, firma.id])).id
    const agentur = (await sende(`/api/companies/${firma.id}/agenturen`, { name: 'Agentur Nord', contact_name: 'Ina Berg', email: 'post@nord.test', phone: '040 1' })).daten
    const fremd = (await sende(`/api/companies/${andere.id}/agenturen`, { name: 'Agentur Fremd', email: 'geheim@fremd.test' })).daten

    const d = (await sende(`/api/projects/${p}/cast`, { actor_name: 'Johanna', agency_id: agentur.id })).daten
    expect(d).toMatchObject({ agency: 'Agentur Nord', agency_id: agentur.id, agency_email: 'post@nord.test', agency_phone: '040 1', agency_contact: 'Ina Berg' })
    // Eine Agentur einer anderen Firma gibt es hier nicht
    expect((await sende(`/api/cast/${d.id}`, { ...d, agency_id: fremd.id }, 'PUT')).status).toBe(404)
    expect((await sende(`/api/projects/${p}/extras`, { name: 'Kim', agency_id: fremd.id })).status).toBe(404)
    // Nur Text, gleich geschrieben: verknüpft. Sonst Text.
    const k = (await sende(`/api/projects/${p}/extras`, { name: 'Kim', agency: ' agentur nord ' })).daten
    expect(k).toMatchObject({ agency: 'Agentur Nord', agency_id: agentur.id })
    const t = (await sende(`/api/projects/${p}/extras`, { name: 'Tom', agency: 'Komparsen Süd' })).daten
    expect(t).toMatchObject({ agency: 'Komparsen Süd', agency_id: null, agency_email: null })
    const mehrere = (await sende(`/api/projects/${p}/extras/mehrere`, { namen: ['A', 'B'], agency_id: agentur.id })).daten
    expect(mehrere.map((e: any) => e.agency_id)).toEqual([agentur.id, agentur.id])

    // Umbenennen im Adressbuch
    await sende(`/api/companies/${firma.id}/agenturen/${agentur.id}`, { name: 'Agentur Küste', phone: '040 2' }, 'PUT')
    expect((await hole(`/api/projects/${p}/cast`, tokenInhaber)).daten[0]).toMatchObject({ agency: 'Agentur Küste', agency_phone: '040 2' })
    expect((await db.get('SELECT agency FROM extras WHERE id = ?', [k.id])).agency).toBe('Agentur Küste')
    const csv = await (await fetch(`${basis}/api/projects/${p}/kontakte/export.csv`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })).text()
    expect(csv).toContain('Johanna;Cast;Besetzung;;;Agentur Küste;post@nord.test;')
    const vertrag = (await sende(`/api/projects/${p}/vertraege`, { person_type: 'cast', person_id: d.id, body: 'Agentur: {{agentur}} ({{agentur_kontakt}})', title: 'V' })).daten
    expect(JSON.stringify(vertrag)).toContain('Agentur: Agentur Küste (Ina Berg, post@nord.test, 040 2)')

    // Alte Seite schickt die ganze Zeile ohne agency_id: gleicher Text behält, neuer Text löst die Verknüpfung
    const { agency_id: _weg, ...ohneId } = (await hole(`/api/projects/${p}/cast`, tokenInhaber)).daten[0]
    expect((await sende(`/api/cast/${d.id}`, ohneId, 'PUT')).daten.agency_id).toBe(agentur.id)
    expect((await sende(`/api/cast/${d.id}`, { ...ohneId, agency: 'Frei notiert' }, 'PUT')).daten).toMatchObject({ agency: 'Frei notiert', agency_id: null, agency_email: null })
    // Massenaktion mit dem Namen aus dem Adressbuch verknüpft wieder
    await sende(`/api/projects/${p}/cast/massenaktion`, { ids: [d.id], aktion: 'agency', wert: 'Agentur Küste' })
    expect((await db.get('SELECT agency_id FROM "cast" WHERE id = ?', [d.id])).agency_id).toBe(agentur.id)

    // Wechselt das Projekt die Firma, bleibt der Name, die Kontaktdaten nicht
    await db.run('UPDATE projects SET company_id = ? WHERE id = ?', [andere.id, p])
    expect((await hole(`/api/projects/${p}/cast`, tokenInhaber)).daten[0]).toMatchObject({ agency: 'Agentur Küste', agency_email: null })
  })
})

describe('Szenenkopf und Kurzbeschreibung (AP D4)', () => {
  it('Kurzbeschreibung bis 120 Zeichen, steht in der Dispo und im Drehplan', async () => {
    const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
      hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Kopf D4', nutzerId])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title, int_ext, day_night) VALUES (?, '13A', 'Deich', 'EXT', 'TAG')", [p])).id
    expect((await sende(`/api/scenes/${szene}`, { summary: 'x'.repeat(121) }, 'PUT')).status).toBe(400)
    const ok = await sende(`/api/scenes/${szene}`, { scene_number: '13A', title: 'Deich', int_ext: 'EXT', day_night: 'TAG', eighths: 8, estimated_minutes: 60, description: '', notes: '', summary: ' Johanna entdeckt die Sickerstelle ' }, 'PUT')
    expect(ok.fehler ?? ok.status).toBe(200)
    expect(ok.daten.summary).toBe('Johanna entdeckt die Sickerstelle')
    // Ohne summary im Körper bleibt sie
    await sende(`/api/scenes/${szene}`, { scene_number: '13A', title: 'Deich', int_ext: 'EXT', day_night: 'TAG', eighths: 8, estimated_minutes: 60, description: '', notes: '' }, 'PUT')
    expect((await db.get('SELECT summary FROM scenes WHERE id = ?', [szene])).summary).toBe('Johanna entdeckt die Sickerstelle')
    const tag = (await sende(`/api/projects/${p}/shoot-days`, { date: '2027-12-09' })).daten
    await sende(`/api/shoot-days/${tag.id}/scenes`, { scene_id: szene })
    const { buildTagesdispoHtml } = await import('../routes/pdf')
    expect((await buildTagesdispoHtml(tag.id))!.html).toContain('Johanna entdeckt die Sickerstelle')
    const plan = (await hole(`/api/projects/${p}/shoot-days`, tokenInhaber)).daten
    expect(plan[0].scenes[0].summary).toBe('Johanna entdeckt die Sickerstelle')
  })
})

describe('Szene teilen, Tage tauschen, Tagesarten (AP E6)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const radar = async (p: number) => (await hole(`/api/projects/${p}/conflicts`, tokenInhaber)).daten as any[]

  it('eine Szene mit 2 Seiten in 1 1/8 und 7/8: beide Tagessummen stimmen, kein Konflikt; 1 und 7/8: Hinweis; abgedreht erst mit beiden Teilen', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Teilen E6', nutzerId])).id
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title, eighths, estimated_minutes) VALUES (?, '12', 'Deich', 16, 120)", [p])).id
    const t1 = (await sende(`/api/projects/${p}/shoot-days`, { date: '2027-08-02' })).daten
    const t2 = (await sende(`/api/projects/${p}/shoot-days`, { date: '2027-08-03' })).daten
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [szene], zielTag: t1.id })
    expect((await sende(`/api/projects/${p}/drehplan/teilen`, { szene, vonTag: t1.id, zielTag: t2.id, achtel: 16 })).status).toBe(400)
    expect((await sende(`/api/projects/${p}/drehplan/teilen`, { szene, vonTag: t1.id, zielTag: t2.id, achtel: 7 })).status).toBe(201)

    const tage = async () => (await hole(`/api/projects/${p}/shoot-days`, tokenInhaber)).daten as any[]
    let [a, b] = await tage()
    expect([a.total_eighths, b.total_eighths]).toEqual([9, 7])
    // Drehzeit im Verhältnis der Seiten: 120 Minuten auf 9/16 und 7/16
    expect([a.scenes[0].estimated_minutes, b.scenes[0].estimated_minutes]).toEqual([68, 53])
    expect((await radar(p)).some((k) => k.message.startsWith('Teile von Szene 12'))).toBe(false)

    // Den zweiten Teil auf 1 Seite: zusammen 2 1/8 statt 2
    await sende(`/api/projects/${p}/drehplan/teil`, { szene, tag: t2.id, achtel: 8 }, 'PUT')
    const hinweis = (await radar(p)).find((k) => k.message === 'Teile von Szene 12 „Deich" ergeben nicht die ganze Szene')
    expect(hinweis).toMatchObject({ severity: 'warning', detail: '2 Teile mit zusammen 2 1/8 von 2 Seiten.' })
    await sende(`/api/projects/${p}/drehplan/teil`, { szene, tag: t2.id, achtel: 7 }, 'PUT')

    // Abgedreht erst, wenn beide Tage sie abgedreht führen
    await sende(`/api/shoot-days/${t1.id}/daily-report`, { scenes_completed: [szene] })
    expect((await db.get('SELECT shot_status FROM scenes WHERE id = ?', [szene])).shot_status).toBe('offen')
    await sende(`/api/shoot-days/${t2.id}/daily-report`, { scenes_completed: [szene] })
    expect((await db.get('SELECT shot_status FROM scenes WHERE id = ?', [szene])).shot_status).toBe('abgedreht')

    // Einen Teil zum anderen legen: wieder eine ganze Szene an einem Tag
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [szene], zielTag: t1.id, vonTag: t2.id })
    ;[a, b] = await tage()
    expect([a.scenes.length, a.total_eighths, b.scenes.length]).toEqual([1, 16, 0])
  })

  it('Tage tauschen: Szenen, Dispo und Bericht bleiben am Tag und wandern mit dem Datum; abgedreht 400, verschickte Dispo erst nach Rückfrage', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Tauschen E6', nutzerId])).id
    const neu = async (date: string) => (await sende(`/api/projects/${p}/shoot-days`, { date })).daten
    const t3 = await neu('2027-09-01'), t5 = await neu('2027-09-03')
    const szene = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '3', 'Hof')", [p])).id
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [szene], zielTag: t3.id })
    const dispo = (await sende(`/api/shoot-days/${t3.id}/call-sheet`, {})).daten
    await sende(`/api/shoot-days/${t3.id}/daily-report`, { notes: 'Wind' })

    expect((await sende(`/api/projects/${p}/drehplan/tauschen`, { a: t3.id, b: t5.id })).status).toBe(200)
    const nach = await db.get('SELECT date, day_number FROM shoot_days WHERE id = ?', [t3.id])
    expect(nach).toEqual({ date: '2027-09-03', day_number: 2 })
    expect((await db.get('SELECT shoot_day_id FROM call_sheets WHERE id = ?', [dispo.id])).shoot_day_id).toBe(t3.id)
    expect((await db.get('SELECT notes FROM daily_reports WHERE shoot_day_id = ?', [t3.id])).notes).toBe('Wind')
    expect((await db.get('SELECT shoot_day_id FROM shoot_day_scenes WHERE scene_id = ?', [szene])).shoot_day_id).toBe(t3.id)

    // Verschickte Dispo: Rückfrage
    await db.run('UPDATE call_sheet_entries SET sent_at = NOW() WHERE call_sheet_id = ?', [dispo.id])
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, sent_at) VALUES (?, 'crew', 0, NOW())", [dispo.id])
    const frage = await sende(`/api/projects/${p}/drehplan/tauschen`, { a: t3.id, b: t5.id })
    expect(frage.status).toBe(409)
    expect((await sende(`/api/projects/${p}/drehplan/tauschen?bestaetigt=1`, { a: t3.id, b: t5.id })).status).toBe(200)
    // Abgedreht tauscht nicht
    await db.run("UPDATE shoot_days SET status = 'Abgedreht' WHERE id = ?", [t5.id])
    expect((await sende(`/api/projects/${p}/drehplan/tauschen`, { a: t3.id, b: t5.id })).status).toBe(400)
  })

  it('Tagesarten und Summen: Samstag ist Wochenenddreh, Drehfrei und Reisetag sind kein Drehtag', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Tagesarten E6', nutzerId])).id
    const neu = async (date: string, status?: string) => {
      const t = (await sende(`/api/projects/${p}/shoot-days`, { date })).daten
      if (status) await sende(`/api/shoot-days/${t.id}`, { status }, 'PUT')
      return t
    }
    const sa = await neu('2027-10-02')
    await neu('2027-10-04')
    await neu('2027-10-05', 'Drehfrei')
    await neu('2027-10-06', 'Reisetag')
    await neu('2027-10-07', 'Reserve')
    const arten = (await hole(`/api/projects/${p}/drehplan/tagesarten`, tokenInhaber)).daten
    expect(arten.summe).toEqual({ drehtage: 2, wochenende: 1, feiertag: 0, nacht: 0, drehfrei: 1, reisetag: 1, reserve: 1 })
    expect(arten.tage[sa.id]).toEqual({ wochenende: true, feiertag: false, nacht: false })
    // Ein Reisetag braucht den Stab nicht
    const { KEIN_DREHTAG } = await import('../lib/drehtage')
    expect(KEIN_DREHTAG).toEqual(expect.arrayContaining(['Drehfrei', 'Reisetag']))
  })
})

describe('Erzähltag und Vorstopp (AP E5)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  it('drei Szenen mit Erzähltag 1, 1 und 2: Summe je Tag mit geschätztem Anteil, Dispo T1/N1/T2, Tagesbericht gegen den Vorstopp', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Vorstopp E5', nutzerId])).id
    const szene = async (nr: string, day_night: string) =>
      (await db.run('INSERT INTO scenes (project_id, scene_number, title, day_night, eighths) VALUES (?, ?, ?, ?, 8)', [p, nr, `Szene ${nr}`, day_night])).id
    const [a, b, c] = [await szene('1', 'TAG'), await szene('2', 'NACHT'), await szene('3', 'TAG')]
    const aendern = async (id: number, mehr: any) => {
      const vorher = (await hole(`/api/projects/${p}/scenes`, tokenInhaber)).daten.find((x: any) => x.id === id)
      return sende(`/api/scenes/${id}`, { ...vorher, ...mehr }, 'PUT')
    }
    expect((await aendern(a, { story_day: '1', pretimed_seconds: 100 })).daten).toMatchObject({ story_day: '1', pretimed_seconds: 100 })
    await aendern(b, { story_day: '1', pretimed_seconds: 70 })
    await aendern(c, { story_day: ' 2 ' })
    expect((await aendern(c, { pretimed_seconds: -5 })).status).toBe(400)
    expect((await aendern(c, { story_day: 'Dreizehnter Tag' })).status).toBe(400)

    const tag = (await sende(`/api/projects/${p}/shoot-days`, { date: '2027-07-01' })).daten
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [a, b, c], zielTag: tag.id })
    const tage = (await hole(`/api/projects/${p}/shoot-days`, tokenInhaber)).daten as any[]
    // 100 + 70 gestoppt, eine Seite geschätzt (60 s)
    expect(tage[0].vorstopp).toEqual({ sekunden: 230, geschaetzt_sekunden: 60 })
    expect(tage[0].scenes.map((x: any) => x.story_day)).toEqual(['1', '1', '2'])

    const { buildTagesdispoHtml } = await import('../routes/pdf')
    const html = (await buildTagesdispoHtml(tag.id))!.html
    for (const k of ['T1', 'N1', 'T2']) expect(html).toContain(`<td class="c">${k}</td>`)
    expect(html).toContain('Vorstopp 3:50 (davon geschätzt 1:00)')

    // Tagesbericht: 4:10 gedreht gegen 3:50 Vorstopp der abgedrehten Szenen
    expect((await sende(`/api/shoot-days/${tag.id}/daily-report`, { screen_seconds_shot: 'viel' })).status).toBe(400)
    const bericht = (await sende(`/api/shoot-days/${tag.id}/daily-report`, { scenes_completed: [a, b, c], screen_seconds_shot: 250 })).daten
    expect(bericht.screen_seconds_shot).toBe(250)
    expect(bericht.vorstopp).toMatchObject({
      tag: { sekunden: 230, geschaetzt_sekunden: 60 },
      gesamt: { sekunden: 230 },
      abgedreht: { sekunden: 230 },
      rest_sekunden: 0,
      gedreht_gesamt_sekunden: 250,
    })
    // Eine vierte Szene, noch nicht gedreht: der Rest des Films
    await szene('4', 'TAG')
    const neu = (await hole(`/api/shoot-days/${tag.id}/daily-report`, tokenInhaber)).daten
    expect(neu.vorstopp).toMatchObject({ gesamt: { sekunden: 290 }, rest_sekunden: 60 })
  })
})

describe('Cover-Sets und Tag-für-Nacht (AP C5)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  it('Dispo nennt die Ausweichszene, ohne Markierung meldet der Radar den Tag, Tag-für-Nacht trägt T/N', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Cover C5', nutzerId])).id
    const deich = (await db.run("INSERT INTO locations (project_id, name) VALUES (?, 'Deich')", [p])).id
    const szene = async (nr: string, int_ext: string, day_night = 'TAG') =>
      (await db.run('INSERT INTO scenes (project_id, scene_number, title, int_ext, day_night, location_id) VALUES (?, ?, ?, ?, ?, ?)',
        [p, nr, `Szene ${nr}`, int_ext, day_night, deich])).id
    const [aussen, innen, nacht] = [await szene('20', 'EXT'), await szene('21', 'INT'), await szene('22', 'EXT', 'NACHT')]
    const tag = (await sende(`/api/projects/${p}/shoot-days`, { date: '2027-06-01' })).daten
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [aussen, nacht], zielTag: tag.id })
    const szeneAendern = async (id: number, mehr: any) => {
      const vorher = (await hole(`/api/projects/${p}/scenes`, tokenInhaber)).daten.find((x: any) => x.id === id)
      return sende(`/api/scenes/${id}`, { ...vorher, ...mehr, updated_at: undefined }, 'PUT')
    }

    // Innenszene als Cover-Set: Der Tag mit Außenszenen nennt sie
    expect((await szeneAendern(innen, { cover_set: true })).daten).toMatchObject({ cover_set: true, day_for_night: false })
    const tage = (await hole(`/api/projects/${p}/shoot-days`, tokenInhaber)).daten as any[]
    expect(tage[0].cover_sets.map((k: any) => k.scene_number)).toEqual(['21'])
    const { buildTagesdispoHtml } = await import('../routes/pdf')
    let html = (await buildTagesdispoHtml(tag.id))!.html
    expect(html).toContain('Bei Schlechtwetter')
    expect(html).toContain('INT. SZENE 21')
    const radar = async () => (await hole(`/api/projects/${p}/conflicts`, tokenInhaber)).daten as any[]
    expect((await radar()).some((k) => k.message.includes('kein Cover-Set'))).toBe(false)

    // Markierung weg: Hinweis im Konfliktradar
    await szeneAendern(innen, { cover_set: false })
    expect((await radar()).find((k) => k.message === 'Drehtag 1 (01.06.2027) hat nur Außenszenen und kein Cover-Set')).toMatchObject({ severity: 'info' })

    // Tag-für-Nacht: die Nachtszene trägt im PDF T/N
    // Der Spaltenkopf heißt auch T/N - gezählt wird die Zelle der Szene
    expect((await buildTagesdispoHtml(tag.id))!.html.includes('<td class="c">T/N</td>')).toBe(false)
    expect((await szeneAendern(nacht, { day_for_night: true })).daten).toMatchObject({ day_for_night: true, day_night: 'NACHT' })
    html = (await buildTagesdispoHtml(tag.id))!.html
    expect(html).toContain('<td class="c">T/N</td>')
    expect(html).not.toContain('Bei Schlechtwetter')
  })

  it('das Drehbuch schickt die ganze Szene mit omitted: false - kein Konflikt, der keiner ist', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Konflikt C5', nutzerId])).id
    const id = (await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'Stube')", [p])).id
    const geladen = (await hole(`/api/projects/${p}/scenes`, tokenInhaber)).daten.find((x: any) => x.id === id)
    expect(geladen.omitted).toBe(false)
    // Mehr als eine Sekunde nach dem Laden: Vorher setzte omitted: false den
    // Zeitstempel neu, und die Prüfung meldete 409
    await new Promise((r) => setTimeout(r, 1200))
    const antwort = await sende(`/api/scenes/${id}`, { ...geladen, cover_set: true }, 'PUT')
    expect(antwort.status).toBe(200)
    expect(antwort.daten.cover_set).toBe(true)
  })
})

describe('Units und parallele Drehtage (AP C2)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const neuesProjekt = async (titel: string) => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [titel, nutzerId])).id
    const units = (await hole(`/api/projects/${p}/units`, tokenInhaber)).daten
    const zweite = (await sende(`/api/projects/${p}/units`, { name: '2. Unit', short: '2U', color: '#0ea5e9' })).daten
    const tag = async (date: string, unit_id?: number) => (await sende(`/api/projects/${p}/shoot-days`, { date, ...(unit_id ? { unit_id } : {}) })).daten
    return { p, haupt: units[0], zweite, tag }
  }
  const radar = async (p: number) => (await hole(`/api/projects/${p}/conflicts`, tokenInhaber)).daten as any[]

  it('zwei Units am selben Datum: keine Warnung, dieselbe Figur ist ein Fehler, Nummern je Unit, DOOD ein Arbeitstag', async () => {
    const { p, haupt, zweite, tag } = await neuesProjekt('Units C2')
    expect(haupt).toMatchObject({ name: 'Haupteinheit', is_main: true })
    expect(zweite).toMatchObject({ name: '2. Unit', short: '2U', is_main: false })
    expect((await sende(`/api/projects/${p}/units`, { name: '2. unit' })).status).toBe(400)
    expect((await sende(`/api/projects/${p}/units`, { name: 'Dritte', color: 'blau' })).status).toBe(400)

    // Vier Tage der Haupteinheit, ein Tag der 2. Unit am Datum von Tag 4
    const h = [await tag('2027-03-01'), await tag('2027-03-02'), await tag('2027-03-03'), await tag('2027-03-04')]
    const z = await tag('2027-03-04', zweite.id)
    expect(z).toMatchObject({ day_number: 1, unit: '2. Unit', unit_name: '2. Unit', unit_short: '2U', unit_is_main: false })
    const liste = (await hole(`/api/projects/${p}/shoot-days`, tokenInhaber)).daten as any[]
    expect(liste.map((d) => [d.day_number, d.unit_is_main])).toEqual([[1, true], [2, true], [3, true], [4, true], [1, false]])
    expect((await sende(`/api/projects/${p}/shoot-days`, { date: '2027-03-05', unit_id: 999_999 })).status).toBe(400)

    // Eine Szene mit der Hauptfigur in Tag 4, eine in den Tag der 2. Unit
    const figur = (await db.run("INSERT INTO characters (project_id, name) VALUES (?, 'Hauke')", [p])).id
    await db.run('INSERT INTO "cast" (project_id, character_id, actor_name) VALUES (?, ?, ?)', [p, figur, 'Jan Brandt'])
    const motiv = (await db.run("INSERT INTO locations (project_id, name) VALUES (?, 'Deich')", [p])).id
    const szene = async (nr: string, mitFigur: boolean) => {
      const id = (await db.run('INSERT INTO scenes (project_id, scene_number, location_id) VALUES (?, ?, ?)', [p, nr, motiv])).id
      if (mitFigur) await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [id, figur])
      return id
    }
    const [s1, s2, s3] = [await szene('1', true), await szene('2', true), await szene('3', false)]
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [s1], zielTag: h[3].id })
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [s2], zielTag: z.id })

    let k = await radar(p)
    expect(k.filter((x) => x.message.startsWith('Mehrere Drehtage'))).toEqual([])
    const figurDoppelt = k.find((x) => x.message === 'Hauke dreht am 04.03.2027 in zwei Units')
    expect(figurDoppelt).toMatchObject({ severity: 'error' })
    expect(figurDoppelt.detail).toContain('Drehtag 4')
    expect(figurDoppelt.detail).toContain('2U Tag 1')
    expect(k.find((x) => x.message === 'Motiv „Deich" am 04.03.2027 in zwei Units')).toMatchObject({ severity: 'info' })

    // DOOD: Am 04.03. arbeitet Hauke in beiden Units - ein Arbeitstag
    const dood = (await hole(`/api/projects/${p}/dood-report`, tokenInhaber)).daten
    const spalte = dood.spalten.findIndex((x: any) => x.datum === '2027-03-04')
    expect(dood.spalten[spalte].bezeichnung).toBe('4 · 2U 1')
    expect(dood.cast[0]).toMatchObject({ total_work_days: 1 })
    expect(dood.cast[0].days[spalte].code).toBe('SWF')

    // Die Szene der 2. Unit durch eine ohne Hauke ersetzen: Meldung weg
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [s3], zielTag: z.id })
    await sende(`/api/projects/${p}/drehplan/verschieben`, { szenen: [s2], zielTag: null })
    k = await radar(p)
    expect(k.some((x) => x.message.startsWith('Hauke dreht'))).toBe(false)

    // Zwei Tage derselben Unit am selben Datum bleiben eine Warnung
    const z2 = await tag('2027-03-04', zweite.id)
    expect(z2.day_number).toBe(2)
    k = await radar(p)
    expect(k.find((x) => x.message === 'Mehrere Drehtage am 04.03.2027 (2. Unit)')).toMatchObject({ severity: 'warning' })

    // Einen Tag in die andere Unit legen: Nummern zählen neu
    await sende(`/api/shoot-days/${z2.id}`, { unit_id: haupt.id }, 'PUT')
    const neu = (await hole(`/api/projects/${p}/shoot-days`, tokenInhaber)).daten as any[]
    expect(neu.filter((d) => d.unit_is_main).map((d) => d.day_number)).toEqual([1, 2, 3, 4, 5])
  })

  it('Stab je Unit: die Dispo der 2. Unit ruft ihren Stab, die Kalkulation zählt einen Tag, zwei Dispos am selben Datum sind ein Fehler', async () => {
    const { p, zweite, tag } = await neuesProjekt('Stab C2')
    const h = [await tag('2027-04-01'), await tag('2027-04-02'), await tag('2027-04-03')]
    const z = await tag('2027-04-01', zweite.id)
    const stab = async (name: string, mehr: any = {}) => (await sende(`/api/projects/${p}/crew`, { name, role: name, fee_per_day: 30_000, ...mehr })).daten
    const kameraHaupt = await stab('Kamera A')
    const kamera2 = await stab('Kamera B', { unit_id: zweite.id })
    const produktion = await stab('Produktion', { all_units: true })
    expect(kamera2).toMatchObject({ unit_id: zweite.id, all_units: false })
    expect(produktion).toMatchObject({ unit_id: null, all_units: true })
    expect((await sende(`/api/projects/${p}/crew`, { name: 'Fremd', unit_id: 999_999 })).status).toBe(400)

    const { drehtageStab } = await import('../lib/drehtage')
    const tage = await drehtageStab(db, p)
    expect([...tage.get(kameraHaupt.id)!].sort()).toEqual(h.map((t) => t.id).sort())
    expect([...tage.get(kamera2.id)!]).toEqual([z.id])
    expect(tage.get(produktion.id)!.size).toBe(4)

    // Die Dispo der 2. Unit ruft nur ihren Stab und wer zu allen gehört
    const dispo = (await sende(`/api/shoot-days/${z.id}/call-sheet`, {})).daten
    expect(dispo.entries.filter((e: any) => e.person_type === 'crew').map((e: any) => e.person_name).sort()).toEqual(['Kamera B', 'Produktion'])

    // Kalkulation: Kamera B mit einem Tag
    const v = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K' })).daten
    await sende(`/api/budget-versions/${v.id}/kosten-uebernehmen`, {})
    const zeilen = (await hole(`/api/budget-versions/${v.id}/lines`, tokenInhaber)).daten as any[]
    expect(zeilen.find((x) => x.source_key === `crew:${kamera2.id}`)).toMatchObject({ quantity: 1, total_cents: 30_000 })
    expect(zeilen.find((x) => x.source_key === `crew:${kameraHaupt.id}`)).toMatchObject({ quantity: 3 })

    // Produktion steht auf der Dispo von Drehtag 1 und der von 2U Tag 1 - am selben Datum
    await sende(`/api/shoot-days/${h[0].id}/call-sheet`, {})
    const k = await radar(p)
    const doppelt = k.find((x) => x.message === 'Produktion steht am 01.04.2027 auf zwei Dispos')
    expect(doppelt).toMatchObject({ severity: 'error' })
    expect(k.some((x) => x.message.startsWith('Kamera'))).toBe(false)

    // Kopf der Dispo nennt die Unit
    const { buildTagesdispoHtml } = await import('../routes/pdf')
    const html = (await buildTagesdispoHtml(z.id))!.html
    expect(html).toContain('2. Unit')
    expect(html).toContain('2U Tag 1 von 1')
    // Die Crew auf dem Blatt ist die der Unit, nicht die der Haupteinheit
    expect(html).toContain('Kamera B')
    expect(html).not.toContain('Kamera A')
  })

  it('Unit löschen: die Haupteinheit nie, mit Tagen erst nach Rückfrage - die Tage wandern zur Haupteinheit', async () => {
    const { p, haupt, zweite, tag } = await neuesProjekt('Löschen C2')
    await tag('2027-05-01')
    await tag('2027-05-01', zweite.id)
    expect((await hole(`/api/units/${haupt.id}`, tokenInhaber, { method: 'DELETE' })).status).toBe(400)
    const rueckfrage = await hole(`/api/units/${zweite.id}`, tokenInhaber, { method: 'DELETE' })
    expect(rueckfrage.status).toBe(409)
    expect(rueckfrage.daten).toEqual({ tage: 1 })
    // Umbenennen zieht den Text der Tage mit
    expect((await sende(`/api/units/${zweite.id}`, { name: 'Second Unit' }, 'PUT')).daten).toMatchObject({ name: 'Second Unit', tage_anzahl: 1 })
    expect((await db.get('SELECT unit FROM shoot_days WHERE unit_id = ?', [zweite.id])).unit).toBe('Second Unit')
    expect((await hole(`/api/units/${zweite.id}?bestaetigt=1`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    const tage = (await hole(`/api/projects/${p}/shoot-days`, tokenInhaber)).daten as any[]
    expect(tage.map((d) => [d.day_number, d.unit_id, d.unit])).toEqual([[1, haupt.id, 'Haupteinheit'], [2, haupt.id, 'Haupteinheit']])
  })
})

describe('Komparserie als Gruppen mit Anzahl, Satz und Abruf (AP C1)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const heute = () => new Date().toISOString().slice(0, 10)

  it('Gruppe mit 40 Köpfen an zwei Tagen (40 und 12), 100 €: Kalkulation 5.200 €, Catering 12, Abruf 50 abgelehnt, Check-in 38 von 40', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Komparserie C1', nutzerId])).id
    const t1 = (await db.run('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, ?)', [p, heute()])).id
    const t2 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 2, '2027-05-02')", [p])).id
    const gruppe = (await sende(`/api/projects/${p}/extras`, { name: 'Deicharbeiter', is_group: true, headcount: 40, fee_per_day: 10_000, agency: 'Komparsen Nord', tariff_group: 'Komparse' })).daten
    expect(gruppe).toMatchObject({ is_group: true, headcount: 40, fee_per_day: 10_000, agency: 'Komparsen Nord' })
    expect((await sende(`/api/projects/${p}/extras/${gruppe.id}/drehtage`, { drehtage: [{ tag: t1, anzahl: 50 }] }, 'PUT')).status).toBe(400)
    const abgerufen = (await sende(`/api/projects/${p}/extras/${gruppe.id}/drehtage`, { drehtage: [{ tag: t1, anzahl: 40 }, { tag: t2, anzahl: 12 }] }, 'PUT')).daten
    expect(abgerufen.abrufe.map((x: any) => [x.tag, x.anzahl])).toEqual([[t1, 40], [t2, 12]])
    // Weniger Köpfe als abgerufen: abgelehnt
    expect((await sende(`/api/projects/${p}/extras/${gruppe.id}`, { headcount: 30 }, 'PUT')).status).toBe(400)

    // Kalkulation: (40 + 12) Kopftage mal 100 €
    const k = (await sende(`/api/projects/${p}/budget-versions`, { name: 'K' })).daten
    await sende(`/api/budget-versions/${k.id}/kosten-uebernehmen`, {})
    const zeile = ((await hole(`/api/budget-versions/${k.id}/lines`, tokenInhaber)).daten as any[]).find((z) => z.source_key === `extra:${gruppe.id}`)
    expect(zeile).toMatchObject({ total_cents: 520_000, quantity: 52, unit: 'Kopftag', cost_group: 3 })

    // Verpflegung: Tag 2 zählt 12
    const catering = (await hole(`/api/shoot-days/${t2}/catering-list`, tokenInhaber)).daten
    expect(catering.entries.find((e: any) => e.person_type === 'extra')).toMatchObject({ anzahl: 12, gruppe: true })
    expect(Object.values(catering.summary).reduce((a: number, b: any) => a + Number(b), 0)).toBe(12)

    // Dispo von Tag 1: ein Eintrag mit 40 Köpfen; Check-in am Drehtag mit Zahl
    const dispo = (await hole(`/api/shoot-days/${t1}/call-sheet`, tokenInhaber)).daten
    const eintrag = dispo.entries.find((e: any) => e.person_type === 'extra')
    expect(eintrag).toMatchObject({ headcount: 40, gruppe: true, person_name: 'Deicharbeiter' })
    expect((await sende(`/api/call-sheet-entries/${eintrag.id}/checkin`, { checked_in: true, anzahl: 41 })).status).toBe(400)
    expect((await sende(`/api/call-sheet-entries/${eintrag.id}/checkin`, { checked_in: true, anzahl: 38 })).daten).toMatchObject({ checked_in: true, checked_in_count: 38 })
    const stand = (await hole(`/api/call-sheets/${dispo.id}/checkin-status`, tokenInhaber)).daten
    expect(stand.summary).toMatchObject({ total: 40, checked_in: 38 })

    // Für eine Gruppe gibt es keinen Vertrag
    expect((await sende(`/api/projects/${p}/vertraege`, { person_type: 'extra', person_id: gruppe.id, body: 'Vertrag' })).status).toBe(400)
  })

  it('zehn Namen auf einmal: zehn Personen; eine Gruppe mit Minderjährigen meldet sich im Jugendschutz', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Namen C1', nutzerId])).id
    const namen = ['Anna', 'Ben', ' ', 'Cem', 'Dana', 'Emil', 'Fiona', 'Gero', 'Hanna', 'Ilse', 'Jonas']
    const neu = await sende(`/api/projects/${p}/extras/mehrere`, { namen, agency: 'Komparsen Nord' })
    expect(neu.status).toBe(201)
    expect(neu.daten).toHaveLength(10)
    expect(neu.daten.every((e: any) => e.is_group === false && e.headcount === 1 && e.agency === 'Komparsen Nord')).toBe(true)
    // Eine Person zählt immer 1, auch wenn mehr geschickt wird
    const person = neu.daten[0]
    expect((await sende(`/api/projects/${p}/extras/${person.id}`, { headcount: 5 }, 'PUT')).daten.headcount).toBe(1)
    await sende(`/api/projects/${p}/extras`, { name: 'Schulklasse', is_group: true, headcount: 25, minors_included: true })
    const js = (await hole(`/api/projects/${p}/jugendschutz`, tokenInhaber)).daten
    expect(js.gruppen_mit_minderjaehrigen).toEqual([expect.objectContaining({ name: 'Schulklasse', headcount: 25 })])
    expect(js.ohne_geburtsdatum_liste.some((x: any) => x.name === 'Schulklasse')).toBe(false)
  })
})

describe('Stundenzettel: Freigabe in Stufen (AP E8)', () => {
  /** Konto mit Rolle im Projekt; mit Abteilung steht es mit seiner E-Mail im Stab. */
  async function konto(p: number, rolle: string, abteilung = '') {
    const mail = `e8-${rolle}-${abteilung || 'ohne'}-${p}@example.com`
    const id = (await db.run("INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, 'user')", [mail, `${rolle} ${abteilung}`])).id
    await db.run('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)', [p, id, rolle])
    if (abteilung) await db.run("INSERT INTO crew (project_id, name, department, email) VALUES (?, ?, ?, ?)", [p, `Leitung ${abteilung}`, abteilung, mail.toUpperCase()])
    const { signToken } = await import('../middleware/auth')
    return signToken({ id, email: mail, name: `${rolle} ${abteilung}`, role: 'user' })
  }

  /** Projekt mit Ida (Kamera), Tom (Licht) und Anna (Besetzung), je ein Zettel an Tag 1. */
  async function aufbau() {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Freigabe E8', nutzerId])).id
    await db.run("INSERT INTO project_settings (project_id, default_call_time, default_wrap_time, state) VALUES (?, 420, 1140, 'NW')", [p])
    const ida = (await db.run("INSERT INTO crew (project_id, name, department, fee_per_day) VALUES (?, 'Ida', 'Kamera', 40000)", [p])).id
    const tom = (await db.run("INSERT INTO crew (project_id, name, department, fee_per_day) VALUES (?, 'Tom', 'Licht', 30000)", [p])).id
    const anna = (await db.run("INSERT INTO \"cast\" (project_id, actor_name, fee_per_day) VALUES (?, 'Anna', 80000)", [p])).id
    const tag1 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2026-11-16')", [p])).id
    const tag2 = (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 2, '2026-11-17')", [p])).id
    const zettel = async (art: string, person: number, tag = tag1) =>
      (await db.run("INSERT INTO timesheets (project_id, shoot_day_id, person_type, person_id, call_time, wrap_time, break_minutes, overtime_hours) VALUES (?, ?, ?, ?, 420, 1170, 45, 1.75)", [p, tag, art, person])).id
    return { p, ida, tom, anna, tag1, tag2, zIda: await zettel('crew', ida), zTom: await zettel('crew', tom), zAnna: await zettel('cast', anna), zettel }
  }
  const stand = (id: number, status: string, token: string) =>
    hole(`/api/timesheets/${id}/stand`, token, { method: 'POST', body: JSON.stringify({ status }) })
  const sammel = (p: number, koerper: any, token: string) =>
    hole(`/api/projects/${p}/timesheets/stand`, token, { method: 'POST', body: JSON.stringify(koerper) })

  it('die Abteilungsleitung prüft die eigene Abteilung, keine fremde, und gibt nicht frei', async () => {
    const a = await aufbau()
    const kamera = await konto(a.p, 'dept_head', 'Kamera')
    expect((await stand(a.zIda, 'geprueft', kamera)).status).toBe(200)
    expect((await stand(a.zTom, 'geprueft', kamera)).status).toBe(403)
    expect((await stand(a.zAnna, 'geprueft', kamera)).status).toBe(403)
    const frei = await stand(a.zIda, 'freigegeben', kamera)
    expect(frei.status).toBe(403)
    // Was die Seite anbietet, sagt der Server je Zeile
    const liste = (await hole(`/api/shoot-days/${a.tag1}/timesheets`, kamera)).daten as any[]
    const zeileIda = liste.find((z) => z.id === a.zIda)
    expect(zeileIda.status).toBe('geprueft')
    expect(zeileIda.staende).toEqual(['erfasst', 'geprueft'])
    expect(liste.find((z) => z.id === a.zTom).staende).toEqual(['erfasst'])
    // Regie prüft alle, gibt aber auch nicht frei
    const regie = await konto(a.p, 'director')
    expect((await stand(a.zTom, 'geprueft', regie)).status).toBe(200)
    expect((await stand(a.zTom, 'freigegeben', regie)).status).toBe(403)
  })

  it('nach der Freigabe ändert nur die Produktion, mit altem und neuem Wert im Protokoll', async () => {
    const a = await aufbau()
    const kamera = await konto(a.p, 'dept_head', 'Kamera')
    const frei = await stand(a.zIda, 'freigegeben', tokenInhaber)
    expect(frei.status).toBe(200)
    expect(frei.daten.status).toBe('freigegeben')
    expect(frei.daten.approved_by).toBe(nutzerId)
    expect(frei.daten.approved_at).toBeTruthy()
    // Die Abteilungsleitung ändert und löscht nicht mehr, und setzt nicht zurück
    expect((await hole(`/api/timesheets/${a.zIda}`, kamera, { method: 'PUT', body: JSON.stringify({ call_time: 450 }) })).status).toBe(403)
    expect((await hole(`/api/timesheets/${a.zIda}`, kamera, { method: 'DELETE' })).status).toBe(403)
    expect((await stand(a.zIda, 'erfasst', kamera)).status).toBe(403)
    // Die Produktion korrigiert: 200 und eine Zeile mit alt und neu
    const korrektur = await hole(`/api/timesheets/${a.zIda}`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ call_time: 450 }) })
    expect(korrektur.status).toBe(200)
    expect(korrektur.daten.status).toBe('freigegeben')
    let zeile: any
    for (let i = 0; i < 20 && !zeile; i++) {
      zeile = await db.get("SELECT * FROM audit_log WHERE project_id = ? AND entity_id = ? AND action = 'nach Freigabe geändert'", [a.p, a.zIda])
      if (!zeile) await new Promise((r) => setTimeout(r, 50))
    }
    expect(zeile).toBeTruthy()
    expect(zeile.user_id).toBe(nutzerId)
    expect(JSON.parse(zeile.old_value)).toEqual({ Call: '07:00' })
    expect(JSON.parse(zeile.new_value)).toEqual({ Call: '07:30' })
    const { kurzfassung } = await import('../routes/audit')
    expect(kurzfassung(zeile)).toBe('Call: 07:00 → 07:30')
  })

  it('Sammelfreigabe eines Drehtags nennt die Zahl, die Abteilungsleitung trifft nur die eigene Abteilung', async () => {
    const a = await aufbau()
    const kamera = await konto(a.p, 'dept_head', 'Kamera')
    const pruefen = await sammel(a.p, { status: 'geprueft', shoot_day_id: a.tag1 }, kamera)
    expect(pruefen.status).toBe(200)
    expect(pruefen.daten).toMatchObject({ geaendert: 1, schon: 0, ohne_recht: 2 })
    expect((await sammel(a.p, { status: 'freigegeben', shoot_day_id: a.tag1 }, kamera)).status).toBe(403)
    const frei = await sammel(a.p, { status: 'freigegeben', shoot_day_id: a.tag1 }, tokenInhaber)
    expect(frei.daten).toMatchObject({ geaendert: 3, schon: 0, ohne_recht: 0 })
    expect((await sammel(a.p, { status: 'freigegeben', shoot_day_id: a.tag1 }, tokenInhaber)).daten).toMatchObject({ geaendert: 0, schon: 3 })
    // Eine Abteilung über alle Tage
    await a.zettel('crew', a.tom, a.tag2)
    const licht = await sammel(a.p, { status: 'abgerechnet', department: 'licht' }, tokenInhaber)
    expect(licht.daten).toMatchObject({ geaendert: 2 })
    expect((await sammel(a.p, { status: 'freigegeben' }, tokenInhaber)).status).toBe(400)
  })

  it('der Lohnexport nimmt nur freigegebene Zettel, die Zahl der offenen steht daneben', async () => {
    const a = await aufbau()
    const offen = await a.zettel('crew', a.ida, a.tag2)
    await stand(a.zIda, 'freigegeben', tokenInhaber)
    const staende = (await hole(`/api/projects/${a.p}/timesheets/staende`, tokenInhaber)).daten
    expect(staende).toMatchObject({ erfasst: 3, freigegeben: 1, nicht_freigegeben: 3 })
    const export_ = async () => {
      const text = await (await fetch(`${basis}/api/projects/${a.p}/payroll/export.csv`, { headers: { Authorization: `Bearer ${tokenInhaber}` } })).text()
      const [kopf, ...zeilen] = text.replace(/^\ufeff/, '').split(/\r?\n/)
      const spalten = kopf.split(';')
      return (name: string, spalte: string) => zeilen.find((z) => z.split(';')[1] === name)!.split(';')[spalten.indexOf(spalte)]
    }
    let wert = await export_()
    // Zwei Zettel von Ida mit je 1,75 Überstunden, nur der freigegebene zählt
    expect(wert('Ida', 'Überstunden')).toBe('1,75')
    // Anna hat keine Szene und keine Dispo: Ihr Drehtag kommt allein vom Zettel
    // und zählt erst nach der Freigabe (der Stab zählt ohne Dispo jeden Drehtag)
    expect(wert('Anna', 'Drehtage')).toBe('0')
    await stand(a.zAnna, 'freigegeben', tokenInhaber)
    wert = await export_()
    expect(wert('Anna', 'Drehtage')).toBe('1')
    expect(offen).toBeGreaterThan(0)
  })

  it('je Person: alle Tage einer Person mit Datum', async () => {
    const a = await aufbau()
    await a.zettel('crew', a.ida, a.tag2)
    const r = await hole(`/api/projects/${a.p}/timesheets?person_type=crew&person_id=${a.ida}`, tokenInhaber)
    expect(r.status).toBe(200)
    expect((r.daten as any[]).map((z) => String(z.date).slice(0, 10))).toEqual(['2026-11-16', '2026-11-17'])
    expect((r.daten as any[]).every((z) => z.person_name === 'Ida')).toBe(true)
    expect((await hole(`/api/projects/${a.p}/timesheets?person_type=x&person_id=1`, tokenInhaber)).status).toBe(400)
  })

  it('Fahrzeit zählt nur, wenn die Regel des Projekts es sagt', async () => {
    const a = await aufbau()
    const z = await hole(`/api/shoot-days/${a.tag2}/timesheets`, tokenInhaber, { method: 'POST',
      body: JSON.stringify({ person_type: 'crew', person_id: a.ida, call_time: 420, wrap_time: 1065, break_minutes: 45, travel_minutes: 60 }) })
    expect(z.status).toBe(201)
    // 07:00 bis 17:45 mit 45 Minuten Pause: 10 Stunden, die Fahrt zählt nicht
    expect(Number(z.daten.overtime_hours)).toBe(0)
    expect(z.daten.arbeitszeit_minuten).toBe(600)
    await db.run('UPDATE project_settings SET travel_counts = true WHERE project_id = ?', [a.p])
    const mit = await hole(`/api/timesheets/${z.daten.id}`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ notes: 'mit Fahrt' }) })
    expect(Number(mit.daten.overtime_hours)).toBe(1)
    expect(mit.daten.arbeitszeit_minuten).toBe(660)
    expect((await hole(`/api/timesheets/${z.daten.id}`, tokenInhaber, { method: 'PUT', body: JSON.stringify({ travel_minutes: 2000 }) })).status).toBe(400)
    // Umschalten der Regel rechnet die gespeicherten Überstunden aller Zettel neu
    const { ueberstundenNeuRechnen } = await import('../lib/arbeitszeitProjekt')
    expect(await ueberstundenNeuRechnen(db, a.p, false)).toBe(1)
    expect(Number((await db.get('SELECT overtime_hours FROM timesheets WHERE id = ?', [z.daten.id])).overtime_hours)).toBe(0)
    expect(await ueberstundenNeuRechnen(db, a.p, false)).toBe(0)
  })
})

describe('Dashboard: Die Zahlen stimmen (Seitenaufbau Dashboard, AP DA1)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  // Gemessen am 30.11.2026: SALZWIND zeigte 22 Drehtage statt 20 und 1 der
  // 2. Unit, die Messkopie 767 154 eingeplante Szenen statt 150
  it('stats: Reserve und Ausgefallen zählen nicht, 2. Unit getrennt, Szene am ausgefallenen Tag nicht eingeplant', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['Zahlen DA1', nutzerId])).id
    await hole(`/api/projects/${p}/units`, tokenInhaber)
    const zweite = (await sende(`/api/projects/${p}/units`, { name: '2. Unit', short: '2U' })).daten
    const tag = async (date: string, status: string, unit_id?: number) => {
      const t = (await sende(`/api/projects/${p}/shoot-days`, { date, ...(unit_id ? { unit_id } : {}) })).daten
      await db.run('UPDATE shoot_days SET status = ? WHERE id = ?', [status, t.id])
      return t
    }
    const vergangen = await tag('2020-01-06', 'Abgedreht')
    const erster = await tag('2099-03-01', 'Geplant')
    await tag('2099-03-02', 'Reserve')
    const ausgefallen = await tag('2099-03-03', 'Ausgefallen')
    const letzter = await tag('2099-03-04', 'Geplant')
    const zweiteTag = await tag('2099-03-01', 'Geplant', zweite.id)
    const szene = async (nr: string, art: { omitted?: boolean; abgedreht?: boolean } = {}) =>
      (await db.run('INSERT INTO scenes (project_id, scene_number, omitted, shot_status) VALUES (?, ?, ?, ?)',
        [p, nr, !!art.omitted, art.abgedreht ? 'abgedreht' : 'offen'])).id
    const plane = (tagId: number, szeneId: number) => db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [tagId, szeneId])
    const [gedreht, normal, nurAusgefallen, entfallen, geteilt] =
      [await szene('1', { abgedreht: true }), await szene('2'), await szene('3'), await szene('4', { omitted: true }), await szene('5')]
    await plane(vergangen.id, gedreht)
    await plane(erster.id, normal)
    await plane(ausgefallen.id, nurAusgefallen)
    await plane(letzter.id, entfallen)
    await plane(erster.id, geteilt)
    await plane(zweiteTag.id, geteilt)

    const stats = (await hole(`/api/projects/${p}/stats`, tokenInhaber)).daten
    expect(stats).toMatchObject({
      total_shoot_days: 3,
      weitere_drehtage: [{ unit_id: zweite.id, unit: '2U', anzahl: 1 }],
      completed_shoot_days: 1,
      total_scenes: 4,
      scheduled_scenes: 3,
      unscheduled_scenes: 1,
      shot_scenes: 1,
    })
    // Zwei Units am selben Datum: die Haupteinheit zuerst, mit ihrer Unit
    expect(stats.next_shoot_day).toMatchObject({ id: erster.id, day_number: erster.day_number, unit_is_main: true })

    // Ist der Tag der Haupteinheit Reserve, kommt der Tag der 2. Unit, mit Kürzel
    await db.run("UPDATE shoot_days SET status = 'Reserve' WHERE id = ?", [erster.id])
    const danach = (await hole(`/api/projects/${p}/stats`, tokenInhaber)).daten
    expect(danach.next_shoot_day).toMatchObject({ id: zweiteTag.id, day_number: 1, unit_is_main: false, unit_short: '2U', unit_name: '2. Unit' })
    expect(danach.total_shoot_days).toBe(2)
    // Szene 2 steht jetzt an keinem aktiven Tag mehr
    expect(danach.scheduled_scenes).toBe(2)
  })
})

// Der Drehplan wandert mit: Wer abends eine liegen gebliebene Szene auf
// morgen zieht, ändert den Plan von heute. "Gestern geplant gegen gedreht"
// braucht den Plan, wie er stand (Entscheidung E5)
describe('Dashboard: Plan eines Tages festhalten (Seitenaufbau Dashboard, AP DA2)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  /** Ein Projekt mit Tagen relativ zu heute, wie der Server rechnet. */
  async function aufbau(titel: string) {
    const { heuteISO } = await import('../lib/datum')
    const { plusTage } = await import('../lib/board')
    const heute = heuteISO()
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [titel, nutzerId])).id
    const tag = async (date: string, status = 'Geplant') => {
      const t = (await sende(`/api/projects/${p}/shoot-days`, { date })).daten
      await db.run('UPDATE shoot_days SET status = ? WHERE id = ?', [status, t.id])
      return Number(t.id)
    }
    const szene = async (nummer: string, eighths: number) =>
      Number((await db.run('INSERT INTO scenes (project_id, scene_number, title, eighths) VALUES (?, ?, ?, ?)', [p, nummer, `SZENE ${nummer}`, eighths])).id)
    const plane = async (tagId: number, szenen: number[]) => {
      for (const [i, s] of szenen.entries()) await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, ?)', [tagId, s, i])
    }
    const festgehalten = async (tagId: number) => {
      const z = (await db.get('SELECT eighths, scene_ids FROM shoot_day_plan WHERE shoot_day_id = ?', [tagId])) as any
      return z ? { eighths: z.eighths, szenen: JSON.parse(z.scene_ids) } : undefined
    }
    // So liest der Tagesbericht "Geplant": aus der Liste der Tage
    const planAmTag = async (tagId: number) =>
      ((await hole(`/api/projects/${p}/shoot-days`, tokenInhaber)).daten as any[]).find((d) => d.id === tagId).plan_eighths
    return { p, heute, gestern: plusTage(heute, -1), morgen: plusTage(heute, 1), tag, szene, plane, festgehalten, planAmTag }
  }

  it('Szene am Abend weggezogen, dann Bericht angelegt: der Plan bleibt der von vorher; ein zweites Wegziehen ändert nichts', async () => {
    const a = await aufbau('Plan DA2 Abend')
    const heute = await a.tag(a.heute)
    const morgen = await a.tag(a.morgen)
    const s1 = await a.szene('1', 8), s2 = await a.szene('2', 11), s3 = await a.szene('3', 5)
    await a.plane(heute, [s1, s2])
    await a.plane(morgen, [s3])

    expect((await sende('/api/shoot-days/move-scene', { sceneId: s2, fromDayId: heute, toDayId: morgen })).status).toBe(200)
    expect(await a.festgehalten(heute)).toEqual({ eighths: 19, szenen: [s1, s2] })
    // Der künftige Tag hält nichts fest, auch wenn sich sein Plan ändert
    expect(await a.festgehalten(morgen)).toBeUndefined()

    await sende('/api/shoot-days/move-scene', { sceneId: s1, fromDayId: heute, toDayId: morgen })
    expect(await a.festgehalten(heute)).toEqual({ eighths: 19, szenen: [s1, s2] })

    expect((await sende(`/api/shoot-days/${heute}/daily-report`, { pages_shot: 8 })).status).toBe(200)
    expect(await a.festgehalten(heute)).toEqual({ eighths: 19, szenen: [s1, s2] })
    // Der Tagesbericht zeigt den festgehaltenen Plan, nicht die 0 von jetzt
    expect(await a.planAmTag(heute)).toBe(19)
    expect(await a.planAmTag(morgen)).toBeNull()
  })

  it('der erste Tagesbericht hält den Plan fest; ein künftiger Tag und ein Reservetag nie', async () => {
    const a = await aufbau('Plan DA2 Bericht')
    const gestern = await a.tag(a.gestern)
    const reserve = await a.tag(a.gestern, 'Reserve')
    const morgen = await a.tag(a.morgen)
    const s1 = await a.szene('1', 12), s2 = await a.szene('2', 4), s3 = await a.szene('3', 6), s4 = await a.szene('4', 3)
    await a.plane(gestern, [s1, s2])
    await a.plane(reserve, [s3])
    await a.plane(morgen, [s4])

    // Ohne Bericht und ohne Änderung gibt es nichts festzuhalten
    expect(await a.festgehalten(gestern)).toBeUndefined()
    await sende(`/api/shoot-days/${gestern}/daily-report`, { pages_shot: 12 })
    expect(await a.festgehalten(gestern)).toEqual({ eighths: 16, szenen: [s1, s2] })
    await sende(`/api/shoot-days/${gestern}/scenes/${s2}`, {}, 'DELETE')
    expect(await a.festgehalten(gestern)).toEqual({ eighths: 16, szenen: [s1, s2] })

    await sende(`/api/shoot-days/${reserve}/scenes/${s3}`, {}, 'DELETE')
    await sende(`/api/shoot-days/${morgen}/scenes/${s4}`, {}, 'DELETE')
    await sende(`/api/shoot-days/${reserve}/daily-report`, { pages_shot: 0 })
    await sende(`/api/shoot-days/${morgen}/daily-report`, { pages_shot: 0 })
    expect(await a.festgehalten(reserve)).toBeUndefined()
    expect(await a.festgehalten(morgen)).toBeUndefined()
  })

  it('jede Route, die eine Szene von einem Tag nimmt oder teilt, hält vorher fest', async () => {
    type Aktion = (a: Awaited<ReturnType<typeof aufbau>>, tag: number, morgen: number, szene: number) => Promise<{ status: number }>
    const faelle: [string, Aktion][] = [
      ['verschieben', (a, _t, m, s) => sende(`/api/projects/${a.p}/drehplan/verschieben`, { szenen: [s], zielTag: m })],
      ['Teil verschieben', (a, t, m, s) => sende(`/api/projects/${a.p}/drehplan/verschieben`, { szenen: [s], zielTag: m, vonTag: t })],
      ['teilen', (a, t, m, s) => sende(`/api/projects/${a.p}/drehplan/teilen`, { szene: s, vonTag: t, zielTag: m, achtel: 3 })],
      ['Teil ändern', (a, t, _m, s) => sende(`/api/projects/${a.p}/drehplan/teil`, { szene: s, tag: t, achtel: 4 }, 'PUT')],
      ['Tagesgrenze', (a, _t, _m, s) => sende(`/api/projects/${a.p}/drehplan/tagesgrenze`, { nachSzene: s, folgetageVerschieben: true })],
      ['tauschen', (a, t, m) => sende(`/api/projects/${a.p}/drehplan/tauschen`, { a: t, b: m })],
      ['Massenaktion Drehtag', (a, _t, m, s) => sende(`/api/projects/${a.p}/scenes/massenaktion`, { ids: [s], aktion: 'drehtag', wert: m })],
      ['Version zurückspielen', async (a) => {
        const v = (await sende(`/api/projects/${a.p}/drehplan/snapshot`, { name: 'Vorher' })).daten
        return sende(`/api/projects/${a.p}/drehplan/restore/${v.id}`)
      }],
      ['entfällt im gesperrten Drehbuch', async (a, _t, _m, s) => {
        await db.run(`INSERT INTO project_settings (project_id, script_locked_at) VALUES (?, NOW())
          ON CONFLICT (project_id) DO UPDATE SET script_locked_at = NOW()`, [a.p])
        return hole(`/api/scenes/${s}`, tokenInhaber, { method: 'DELETE' })
      }],
    ]
    for (const [name, aktion] of faelle) {
      const a = await aufbau(`Plan DA2 ${name}`)
      const t = await a.tag(a.gestern)
      const m = await a.tag(a.morgen)
      const s1 = await a.szene('1', 8), s2 = await a.szene('2', 5)
      await a.plane(t, [s1, s2])
      const antwort = await aktion(a, t, m, s1)
      expect(antwort.status, name).toBeLessThan(300)
      expect(await a.festgehalten(t), name).toEqual({ eighths: 13, szenen: [s1, s2] })
    }
  })

  it('Tag löschen: kein Fehler, die Zeile geht mit', async () => {
    const a = await aufbau('Plan DA2 löschen')
    const gestern = await a.tag(a.gestern)
    await a.plane(gestern, [await a.szene('1', 8)])
    await sende(`/api/shoot-days/${gestern}/daily-report`, { pages_shot: 8 })
    expect(await a.festgehalten(gestern)).toBeTruthy()
    expect((await hole(`/api/shoot-days/${gestern}?bestaetigt=1`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    expect(await a.festgehalten(gestern)).toBeUndefined()
  })

  it('Sicherung und Wiederherstellung nehmen den Plan mit, auf die neuen Tage und Szenen', async () => {
    const a = await aufbau('Plan DA2 Sicherung')
    const gestern = await a.tag(a.gestern)
    const s1 = await a.szene('1', 8), s2 = await a.szene('2', 5)
    await a.plane(gestern, [s1, s2])
    await sende(`/api/shoot-days/${gestern}/daily-report`, { pages_shot: 8 })

    const sicherung = (await hole(`/api/projects/${a.p}/backup`, tokenInhaber)).daten
    expect(sicherung.data.shoot_day_plan).toHaveLength(1)
    const zurueck = await sende('/api/projects/import', { data: sicherung })
    expect(zurueck.status).toBe(201)
    expect(zurueck.daten.bericht.ausgelassen.filter((x: any) => x.tabelle === 'shoot_day_plan')).toEqual([])

    const k = zurueck.daten.projectId
    const kopie = (await db.get(
      'SELECT p.eighths, p.scene_ids, d.project_id FROM shoot_day_plan p JOIN shoot_days d ON d.id = p.shoot_day_id WHERE p.project_id = ?', [k])) as any
    const neueSzenen = ((await db.all('SELECT id FROM scenes WHERE project_id = ? ORDER BY scene_number', [k])) as any[]).map((r) => Number(r.id))
    expect({ ...kopie, scene_ids: JSON.parse(kopie.scene_ids) }).toEqual({ eighths: 13, scene_ids: neueSzenen, project_id: k })
  })
})

describe('Stammdaten: Drehzeitraum aus dem Drehplan (Seitenaufbau Stammdaten, AP ST1)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  // Gemessen am 05.12.2026: Die Stammdaten von SALZWIND zeigten "26 Drehtage"
  // (Kalendertage der Spalten); der Drehplan hat 20 Tage der Haupteinheit bis
  // zum 30.03.2027 und 1 der 2. Unit
  it('GET /:id liefert drehzeitraum und fertigstellung, die Projektliste denselben Zeitraum', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id, shoot_start, shoot_end) VALUES (?, ?, ?, ?)',
      ['Zeitraum ST1', nutzerId, '2099-03-01', '2099-03-26'])).id

    // Ohne Drehtage gelten die Spalten, als geplant mit Kalendertagen
    let projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect(projekt.drehzeitraum).toEqual({ quelle: 'geplant', haupt: null, weitere: [], geplant: { von: '2099-03-01', bis: '2099-03-26', kalendertage: 26 } })
    expect(projekt.fertigstellung).toBeNull()

    await hole(`/api/projects/${p}/units`, tokenInhaber)
    const zweite = (await sende(`/api/projects/${p}/units`, { name: '2. Unit', short: '2U' })).daten
    const tag = async (date: string, status: string, unit_id?: number) => {
      const t = (await sende(`/api/projects/${p}/shoot-days`, { date, ...(unit_id ? { unit_id } : {}) })).daten
      await db.run('UPDATE shoot_days SET status = ? WHERE id = ?', [status, t.id])
    }
    await tag('2099-03-01', 'Geplant')
    await tag('2099-03-30', 'Geplant')
    await tag('2099-03-31', 'Reserve')
    await tag('2099-03-04', 'Geplant', zweite.id)
    await tag('2099-03-09', 'Reserve', zweite.id)
    // Ein Tag ohne Unit gehört zur Haupteinheit (lib/units.ts)
    await db.run("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 99, '2099-03-15', 'Geplant')", [p])
    await db.run("INSERT INTO post_phases (project_id, phase, end_date) VALUES (?, 'Rohschnitt', '2099-05-01'), (?, 'Mischung', '2099-06-12'), (?, 'Ablieferung', '')", [p, p, p])

    projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect(projekt.drehzeitraum).toEqual({
      quelle: 'drehplan',
      haupt: { von: '2099-03-01', bis: '2099-03-30', tage: 3 },
      weitere: [{ unit_id: zweite.id, name: '2. Unit', kurz: '2U', von: '2099-03-04', bis: '2099-03-04', tage: 1 }],
      geplant: null,
    })
    expect(projekt.fertigstellung).toBe('2099-06-12')
    // Die Spalten bleiben gespeichert, nichts wird umgeschrieben
    expect([projekt.shoot_start, projekt.shoot_end]).toEqual(['2099-03-01', '2099-03-26'])

    const liste = (await hole('/api/projects', tokenInhaber)).daten
    expect(liste.find((x: any) => x.id === p).drehzeitraum).toEqual(projekt.drehzeitraum)
  })

  // AP ST8: Status mit Phase wie im Dashboard (lib/phase.ts, R-5). Gemessen
  // am 05.12.2026 standen 173 von 179 Filmprojekten auf "Vorproduktion" (S8)
  it('GET /:id liefert die Phase aus den Drehtagen und den Hinweis status_veraltet', async () => {
    const p = (await db.run("INSERT INTO projects (title, owner_id, status) VALUES (?, ?, 'Vorproduktion')", ['Phase ST8', nutzerId])).id
    expect((await hole(`/api/projects/${p}`, tokenInhaber)).daten.phase).toEqual({ phase: 'vorbereitung', hinweis: null })

    // Ein vergangener Drehtag, ein Reservetag danach zählt nicht (R-1)
    await db.run("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 1, '2020-01-10', 'Geplant'), (?, 2, '2020-01-20', 'Reserve')", [p, p])
    expect((await hole(`/api/projects/${p}`, tokenInhaber)).daten.phase).toEqual({
      phase: 'post', hinweis: { code: 'status_veraltet', letzter_drehtag: '2020-01-10', status: 'Vorproduktion' },
    })

    await db.run("UPDATE projects SET status = 'Postproduktion' WHERE id = ?", [p])
    expect((await hole(`/api/projects/${p}`, tokenInhaber)).daten.phase).toEqual({ phase: 'post', hinweis: null })
  })
})

describe('Stammdaten: Köpfe aus dem Stab (Seitenaufbau Stammdaten, AP ST3)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  // Gemessen am 05.12.2026: Der Fountain-Export von SALZWIND nannte die Regie
  // als Autorin; Regie, Produktion und Kamera standen als Freitext neben dem Stab
  it('GET /:id und die Liste liefern koepfe, der Fountain-Export nennt das Drehbuch', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id, director, producer) VALUES (?, ?, ?, ?)',
      ['Köpfe ST3', nutzerId, 'Nele Brandt', 'Produktion Alt'])).id
    const fountain = async () => (await fetch(`${basis}/api/projects/${p}/screenplay/export.fountain`,
      { headers: { Authorization: `Bearer ${tokenInhaber}` } })).text()

    let projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect(projekt.koepfe.regie).toEqual({ personen: [], rueckfall: 'Nele Brandt' })
    expect(projekt.koepfe.drehbuch).toEqual({ personen: [], rueckfall: null })
    expect(await fountain()).not.toContain('Author:')

    // "In den Stab übernehmen": Eintrag über die Stab-Route, dann die Spalte leeren
    const regie = (await sende(`/api/projects/${p}/crew`, { name: 'Nele Brandt', role: 'Regie', department: 'Regie' })).daten
    expect((await sende(`/api/projects/${p}`, { director: '' }, 'PUT')).status).toBe(200)
    const buch = (await sende(`/api/projects/${p}/crew`, { name: 'Jo Autorin', role: 'Drehbuch', department: 'Regie' })).daten

    projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect(projekt.director).toBe('')
    expect(projekt.koepfe.regie).toEqual({ personen: [{ crew_id: regie.id, name: 'Nele Brandt' }], rueckfall: null })
    expect(projekt.koepfe.drehbuch).toEqual({ personen: [{ crew_id: buch.id, name: 'Jo Autorin' }], rueckfall: null })
    expect(projekt.koepfe.produktion).toEqual({ personen: [], rueckfall: 'Produktion Alt' })
    expect(await fountain()).toContain('Author: Jo Autorin')

    const liste = (await hole('/api/projects', tokenInhaber)).daten
    expect(liste.find((x: any) => x.id === p).koepfe).toEqual(projekt.koepfe)
  })
})

describe('Stammdaten: Das Werk (Seitenaufbau Stammdaten, AP ST4)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  // Gemessen am 05.12.2026: "Kinofilm" 10, "4K" 3, "YouTube" 1 Projekte mit
  // einem Format außerhalb der Liste; das Auswahlfeld blieb bei ihnen leer
  it('bringt Formate außerhalb der Liste auf die Liste, ein zweiter Lauf ändert nichts', async () => {
    const { formateBereinigen } = await import('../db')
    const neu = async (format: string, shooting_format = '') => (await db.run(
      'INSERT INTO projects (title, owner_id, format, shooting_format) VALUES (?, ?, ?, ?)',
      [`Format ${format}`, nutzerId, format, shooting_format])).id
    const kino = await neu('Kinofilm')
    const vierK = await neu('4K')
    const vierKMit = await neu('4K', '35 mm')
    const youtube = await neu('YouTube')

    expect(await formateBereinigen()).toBeGreaterThanOrEqual(5)
    expect(await formateBereinigen()).toBe(0)
    const zeile = (id: number) => db.get('SELECT format, shooting_format, project_kind FROM projects WHERE id = ?', [id])
    expect(await zeile(kino)).toEqual({ format: 'Spielfilm', shooting_format: '', project_kind: 'film' })
    expect(await zeile(vierK)).toEqual({ format: '', shooting_format: '4K', project_kind: 'film' })
    expect(await zeile(vierKMit)).toEqual({ format: '', shooting_format: '35 mm', project_kind: 'film' })
    expect(await zeile(youtube)).toEqual({ format: 'YouTube-Video', shooting_format: '', project_kind: 'creator' })
  })

  it('GET /:id liefert FFG-Einordnung und Vorstopp, PUT speichert Sprachen, Aufnahme- und Bildformat', async () => {
    const p = (await db.run("INSERT INTO projects (title, owner_id, format, length_minutes) VALUES (?, ?, 'Spielfilm', 118)",
      ['Werk ST4', nutzerId])).id
    await db.run('INSERT INTO project_settings (project_id) VALUES (?)', [p])

    let projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect(projekt.ffg_einordnung).toBe('lang')
    expect(projekt.vorstopp).toBeNull()

    // 24 Achtel sind 3 Minuten; eine entfallene Szene zählt nicht
    await db.run('INSERT INTO scenes (project_id, scene_number, eighths) VALUES (?, ?, 8), (?, ?, 16)', [p, '1', p, '2'])
    await db.run('INSERT INTO scenes (project_id, scene_number, eighths, omitted) VALUES (?, ?, 80, true)', [p, '3'])
    projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect(projekt.vorstopp).toEqual({ minuten: 3, geschaetzt: true })
    await db.run("UPDATE scenes SET pretimed_seconds = 120 WHERE project_id = ? AND scene_number = '1'", [p])
    projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect(projekt.vorstopp).toEqual({ minuten: 4, geschaetzt: false })

    const werk = { languages: 'Deutsch, Polnisch', shooting_format: '35 mm', aspect_ratio: '1.43:1, geschützt 1.90:1 und 2.39:1' }
    expect((await sende(`/api/projects/${p}`, werk, 'PUT')).status).toBe(200)
    projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect({ languages: projekt.languages, shooting_format: projekt.shooting_format, aspect_ratio: projekt.aspect_ratio }).toEqual(werk)
    const zuLang = await sende(`/api/projects/${p}`, { languages: 'x'.repeat(201) }, 'PUT')
    expect([zuLang.status, zuLang.fehler]).toEqual([400, 'Die Sprachen haben höchstens 200 Zeichen'])

    // Herkunft nicht Deutschland: keine Einordnung
    await db.run("UPDATE project_settings SET country = 'Österreich' WHERE project_id = ?", [p])
    expect((await hole(`/api/projects/${p}`, tokenInhaber)).daten.ffg_einordnung).toBeNull()
  })

  it('ein Kamerabericht ohne Format übernimmt das Aufnahmeformat, sonst 4K RAW', async () => {
    const tagIn = async (shooting_format: string) => {
      const p = (await db.run('INSERT INTO projects (title, owner_id, shooting_format) VALUES (?, ?, ?)', ['Kamera ST4', nutzerId, shooting_format])).id
      return (await db.run("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2099-03-01')", [p])).id
    }
    const film = await tagIn('35 mm')
    expect((await sende(`/api/shoot-days/${film}/camera-reports`, { camera: 'A' })).daten.format).toBe('35 mm')
    expect((await sende(`/api/shoot-days/${film}/camera-reports`, { camera: 'B', format: 'S16' })).daten.format).toBe('S16')
    const ohne = await tagIn('')
    expect((await sende(`/api/shoot-days/${ohne}/camera-reports`, { camera: 'A' })).daten.format).toBe('4K RAW')
  })
})

describe('Stammdaten: Produktionsfirma (Seitenaufbau Stammdaten, AP ST5)', () => {
  const firmaSetzen = (p: number, company_id: number | null) =>
    hole(`/api/projects/${p}/company`, tokenInhaber, { method: 'PATCH', body: JSON.stringify({ company_id }) })

  // Gemessen am 05.12.2026: SALZWIND war mit "Nordlicht Film" verknüpft, die
  // Stammdaten zeigten nur das leere Freitextfeld "Produktionsfirma"
  it('GET /:id liefert die verknüpfte Firma mit Firmierung und Sitz, ohne Verknüpfung null', async () => {
    const p = (await db.run('INSERT INTO projects (title, owner_id, production_company) VALUES (?, ?, ?)',
      ['Firma ST5', nutzerId, 'Freitext GmbH'])).id
    let projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect([projekt.firma, projekt.production_company]).toEqual([null, 'Freitext GmbH'])

    const firma = (await db.run(
      "INSERT INTO companies (name, legal_name, address, zip, city, owner_id) VALUES ('Nordlicht Film', 'Nordlicht Filmproduktion GmbH', 'Hafenstraße 1', '20457', 'Hamburg', ?)",
      [nutzerId])).id
    expect((await firmaSetzen(p, firma)).status).toBe(200)
    projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect(projekt.firma).toEqual({ id: firma, name: 'Nordlicht Film', firmierung: 'Nordlicht Filmproduktion GmbH', ort: 'Hamburg' })

    // Eine Firma, zu der das Konto nicht gehört, lässt sich nicht verknüpfen
    const fremd = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Fremd GmbH', ?)", [fremdeId])).id
    const abgelehnt = await firmaSetzen(p, fremd)
    expect([abgelehnt.status, abgelehnt.fehler]).toEqual([403, 'Du gehörst nicht zu dieser Firma'])
    expect((await hole(`/api/projects/${p}`, tokenInhaber)).daten.firma.id).toBe(firma)

    // Gelöst: wieder null, der Freitext ist unverändert
    expect((await firmaSetzen(p, null)).status).toBe(200)
    projekt = (await hole(`/api/projects/${p}`, tokenInhaber)).daten
    expect([projekt.firma, projekt.production_company]).toEqual([null, 'Freitext GmbH'])
  })
})

describe('Stammdaten: Auftraggeber bei Werbung (Seitenaufbau Stammdaten, AP ST6)', () => {
  const firmaSetzen = (p: number, company_id: number | null) =>
    hole(`/api/projects/${p}/company`, tokenInhaber, { method: 'PATCH', body: JSON.stringify({ company_id }) })
  const setzen = (p: number, client_id: number | null) =>
    hole(`/api/projects/${p}/client`, tokenInhaber, { method: 'PATCH', body: JSON.stringify({ client_id }) })
  const auftraggeber = async (p: number) => (await hole(`/api/projects/${p}`, tokenInhaber)).daten.auftraggeber
  const FREMD = 'Der Auftraggeber gehört nicht zur Firma des Projekts'

  it('speichert nur einen Kunden der verknüpften Firma; mit der Firma geht er', async () => {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Werbefirma ST6', ?)", [nutzerId])).id
    const andere = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Andere ST6', ?)", [nutzerId])).id
    const kunde = (await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Stadtwerke')", [firma])).id
    const fremd = (await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Fremdkunde')", [andere])).id
    const p = (await db.run("INSERT INTO projects (title, owner_id, format) VALUES ('Spot ST6', ?, 'Werbefilm')", [nutzerId])).id

    // Ohne Firma gibt es keine Kunden
    const ohneFirma = await setzen(p, kunde)
    expect([ohneFirma.status, ohneFirma.fehler]).toEqual([400, FREMD])
    expect(await auftraggeber(p)).toBeNull()

    expect((await firmaSetzen(p, firma)).status).toBe(200)
    expect((await setzen(p, kunde)).status).toBe(200)
    expect(await auftraggeber(p)).toEqual({ id: kunde, name: 'Stadtwerke' })

    // Ein Kunde einer fremden Firma: 400, der bisherige bleibt
    const abgelehnt = await setzen(p, fremd)
    expect([abgelehnt.status, abgelehnt.fehler]).toEqual([400, FREMD])
    expect((await auftraggeber(p)).id).toBe(kunde)

    // Dieselbe Firma noch einmal gewählt: bleibt; eine andere Firma: geht
    expect((await firmaSetzen(p, firma)).status).toBe(200)
    expect((await auftraggeber(p)).id).toBe(kunde)
    expect((await firmaSetzen(p, andere)).status).toBe(200)
    expect(await auftraggeber(p)).toBeNull()

    // Gelöst, auch ohne Firma
    expect((await setzen(p, fremd)).status).toBe(200)
    expect((await firmaSetzen(p, null)).status).toBe(200)
    expect(await auftraggeber(p)).toBeNull()
    expect((await setzen(p, null)).status).toBe(200)
  })

  it('wird leer, wenn der Kunde gelöscht wird; archiviert bleibt er stehen', async () => {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Imagefirma ST6', ?)", [nutzerId])).id
    const kunde = (await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Messe')", [firma])).id
    const p = (await db.run("INSERT INTO projects (title, owner_id, format, company_id, client_id) VALUES ('Image ST6', ?, 'Imagefilm', ?, ?)",
      [nutzerId, firma, kunde])).id

    expect((await hole(`/api/companies/${firma}/clients/${kunde}`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    expect(await auftraggeber(p)).toEqual({ id: kunde, name: 'Messe' })

    await db.run('DELETE FROM company_clients WHERE id = ?', [kunde])
    expect(((await db.get('SELECT client_id FROM projects WHERE id = ?', [p])) as any).client_id).toBeNull()
    expect(await auftraggeber(p)).toBeNull()
  })
})

describe('Stammdaten: Sicherung zurückspielen (Seitenaufbau Stammdaten, AP ST9)', () => {
  const zurueckspielen = async (p: number) => {
    const sicherung = (await hole(`/api/projects/${p}/backup`, tokenInhaber)).daten
    const antwort = await hole('/api/projects/import', tokenInhaber, { method: 'POST', body: JSON.stringify({ data: sicherung }) })
    expect(antwort.status).toBe(201)
    const zeile = await db.get(
      'SELECT project_kind, company_id, client_id, languages, shooting_format, aspect_ratio FROM projects WHERE id = ?',
      [antwort.daten.projectId])
    return { zeile, ausgelassen: antwort.daten.bericht.ausgelassen.filter((x: any) => x.tabelle === 'projects') }
  }
  const projekt = async (titel: string, format: string, kind: string, firma: number | null, kunde: number | null) => {
    const p = (await db.run(
      `INSERT INTO projects (title, owner_id, format, project_kind, company_id, client_id, languages, shooting_format, aspect_ratio)
       VALUES (?, ?, ?, ?, ?, ?, 'Deutsch, Polnisch', '35 mm', '1.43:1, geschützt 2.39:1')`,
      [titel, nutzerId, format, kind, firma, kunde])).id
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'admin')", [p, nutzerId])
    return p
  }

  it('bringt Projektart, Firma, Auftraggeber, Sprachen, Aufnahme- und Bildformat zurück', async () => {
    const firma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Firma ST9', ?)", [nutzerId])).id
    const kunde = (await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Kunde ST9')", [firma])).id
    const { zeile, ausgelassen } = await zurueckspielen(await projekt('Spot ST9', 'Werbefilm', 'film', firma, kunde))
    expect(zeile).toEqual({
      project_kind: 'film', company_id: firma, client_id: kunde,
      languages: 'Deutsch, Polnisch', shooting_format: '35 mm', aspect_ratio: '1.43:1, geschützt 2.39:1',
    })
    expect(ausgelassen).toEqual([])

    // Creator bleibt Creator, auch ohne Firma
    const creator = await zurueckspielen(await projekt('Kanal ST9', 'YouTube-Video', 'creator', null, null))
    expect([creator.zeile.project_kind, creator.zeile.company_id, creator.zeile.client_id]).toEqual(['creator', null, null])
  })

  it('übernimmt eine fremde Firma nicht und sagt es im Bericht', async () => {
    const fremdeFirma = (await db.run("INSERT INTO companies (name, owner_id) VALUES ('Fremdfirma ST9', ?)", [fremdeId])).id
    const kunde = (await db.run("INSERT INTO company_clients (company_id, name) VALUES (?, 'Fremdkunde ST9')", [fremdeFirma])).id
    const { zeile, ausgelassen } = await zurueckspielen(await projekt('Fremd ST9', 'Imagefilm', 'film', fremdeFirma, kunde))
    expect([zeile.company_id, zeile.client_id, zeile.languages]).toEqual([null, null, 'Deutsch, Polnisch'])
    expect(ausgelassen).toEqual([
      { tabelle: 'projects', grund: 'company_id gehört zu einer fremden Firma', anzahl: 1 },
      { tabelle: 'projects', grund: 'client_id nicht auflösbar', anzahl: 1 },
    ])
  })
})

describe('Zuständige aus dem Stab (Aufgaben-Plan AU1)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST', token = tokenInhaber) =>
    hole(pfad, token, { method: methode, body: JSON.stringify(koerper) })
  const neu = async (sql: string, werte: any[]) => (await db.run(sql, werte)).id as number
  const aufgabe = (p: number, titel: string, wer: string, abteilung = '') =>
    neu('INSERT INTO project_tasks (project_id, title, assignee, department) VALUES (?, ?, ?, ?)', [p, titel, wer, abteilung])

  it('verknüpft beim Start nur eindeutige Namen aus dem eigenen Projekt', async () => {
    const { zustaendigeVerknuepfen } = await import('../lib/zustaendige')
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU1 Verknüpfen', nutzerId])
    const anderes = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU1 Anderes', nutzerId])
    const lena = await neu("INSERT INTO crew (project_id, name, department) VALUES (?, 'Lena Brandt', 'Kamera')", [p])
    await neu("INSERT INTO crew (project_id, name) VALUES (?, 'Kai Stahl')", [p])
    await neu("INSERT INTO crew (project_id, name) VALUES (?, 'Kai Stahl')", [p])
    await neu("INSERT INTO crew (project_id, name) VALUES (?, 'Amara Hoffmann')", [anderes])
    const eindeutig = await aufgabe(p, 'Filterset bestätigen', 'Lena Brandt')
    const doppelt = await aufgabe(p, 'Stuntprobe', 'Kai Stahl')
    const fremd = await aufgabe(p, 'Polizeibegleitung', 'Amara Hoffmann')
    const leer = await aufgabe(p, 'Ohne Person', '', 'Produktion')

    expect(await zustaendigeVerknuepfen(db, p)).toBe(1)
    const person = async (id: number) => (await db.get('SELECT assignee_crew_id FROM project_tasks WHERE id = ?', [id])).assignee_crew_id
    expect([await person(eindeutig), await person(doppelt), await person(fremd), await person(leer)]).toEqual([lena, null, null, null])
    // Ein zweiter Lauf ändert nichts mehr
    expect(await zustaendigeVerknuepfen(db, p)).toBe(0)
  })

  it('GET liefert Zuständig aus dem Stab und "eigene" über die E-Mail; gelöschte Person lässt den Namen stehen', async () => {
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU1 Lesen', nutzerId])
    const lena = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Lena Brandt', 'Kamera', 'INHABERIN@example.com')", [p])
    const kai = await neu("INSERT INTO crew (project_id, name, department) VALUES (?, 'Kai Stahl', 'Licht')", [p])
    await aufgabe(p, 'Meine', 'Lena Brandt', 'Produktion')
    await aufgabe(p, 'Fremde', 'Kai Stahl', 'Kamera')
    await aufgabe(p, 'Nur Kamera', '', 'Kamera')
    await aufgabe(p, 'Nur Ton', '', 'Ton')
    const { zustaendigeVerknuepfen } = await import('../lib/zustaendige')
    await zustaendigeVerknuepfen(db, p)

    const liste = async () => Object.fromEntries(((await hole(`/api/projects/${p}/tasks`, tokenInhaber)).daten as any[]).map((t) => [t.title, t]))
    const a = await liste()
    expect(a.Meine.zustaendig).toEqual({ crew_id: lena, user_id: null, name: 'Lena Brandt', abteilung: 'Kamera', verknuepft: true })
    expect(a.Fremde.zustaendig).toMatchObject({ crew_id: kai, name: 'Kai Stahl', abteilung: 'Licht', verknuepft: true })
    expect(a['Nur Kamera'].zustaendig).toEqual({ crew_id: null, user_id: null, name: '', abteilung: 'Kamera', verknuepft: false })
    // Z3: eigene Person; ohne Person die eigene Abteilung (Kamera über die E-Mail im Stab)
    expect(Object.fromEntries(Object.entries(a).map(([k, t]: any) => [k, t.eigene]))).toEqual({ Meine: true, Fremde: false, 'Nur Kamera': true, 'Nur Ton': false })
    // Ein Name, im Stab geändert, gilt auch an der Aufgabe
    await db.run("UPDATE crew SET name = 'Kai Stahl-Berg' WHERE id = ?", [kai])
    expect((await liste()).Fremde.zustaendig.name).toBe('Kai Stahl-Berg')
    // Die Datenschutz-Auskunft der Person nennt ihre Aufgaben
    const auskunft = (await hole(`/api/projects/${p}/datenschutz/auskunft?art=crew&person=${kai}`, tokenInhaber)).daten
    expect(auskunft.posten.find((x: any) => x.bereich === 'Aufgaben')).toMatchObject({ spalten: ['Aufgabe', 'Abteilung', 'Stand'], zeilen: [['Fremde', 'Kamera', 'offen']] })
    // Gelöscht: die Verknüpfung fällt, der Name bleibt
    await db.run('DELETE FROM crew WHERE id = ?', [lena])
    expect((await liste()).Meine.zustaendig).toEqual({ crew_id: null, user_id: null, name: 'Lena Brandt', abteilung: 'Produktion', verknuepft: false })
  })

  it('POST und PUT prüfen Person und Konto, verknüpfen den Namen und tragen die Abteilung der Person ein', async () => {
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU1 Schreiben', nutzerId])
    const anderes = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU1 Fremdes Projekt', nutzerId])
    const lena = await neu("INSERT INTO crew (project_id, name, department) VALUES (?, 'Lena Brandt', 'Kamera')", [p])
    const fremdePerson = await neu("INSERT INTO crew (project_id, name) VALUES (?, 'Amara Hoffmann')", [anderes])
    const mitglied = await neu("INSERT INTO users (email, password_hash, name, role) VALUES ('au1-mitglied@example.com', 'x', 'Jo Mitglied', 'user')", [])
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'dept_head')", [p, mitglied])

    // Der Name aus der Schnelleingabe wird verknüpft, die Abteilung kommt von der Person
    const perName = await sende(`/api/projects/${p}/tasks`, { title: 'Filterset', assignee: 'Lena Brandt' })
    expect(perName.status).toBe(201)
    expect(perName.daten).toMatchObject({ assignee_crew_id: lena, department: 'Kamera', zustaendig: { crew_id: lena, verknuepft: true } })
    // Ein unbekannter Name bleibt Text
    expect((await sende(`/api/projects/${p}/tasks`, { title: 'Extern', assignee: 'Niemand Bekannt' })).daten.zustaendig)
      .toEqual({ crew_id: null, user_id: null, name: 'Niemand Bekannt', abteilung: '', verknuepft: false })
    // Person aus fremdem Projekt, Konto ohne Mitgliedschaft, beides zugleich: 400
    const fremd = await sende(`/api/projects/${p}/tasks`, { title: 'x', assignee_crew_id: fremdePerson })
    expect([fremd.status, fremd.fehler]).toEqual([400, 'Die Person gehört nicht zum Stab dieses Projekts'])
    const keinMitglied = await sende(`/api/projects/${p}/tasks`, { title: 'x', assignee_user_id: fremdeId })
    expect([keinMitglied.status, keinMitglied.fehler]).toEqual([400, 'Das Konto ist kein Mitglied dieses Projekts'])
    expect((await sende(`/api/projects/${p}/tasks`, { title: 'x', assignee_crew_id: lena, assignee_user_id: mitglied })).status).toBe(400)
    expect((await db.get("SELECT COUNT(*)::int AS n FROM project_tasks WHERE project_id = ? AND title = 'x'", [p])).n).toBe(0)

    // Ein Mitglied ohne Stabeintrag; der Name wird mitgeschrieben
    const perKonto = await sende(`/api/projects/${p}/tasks`, { title: 'Konto', assignee_user_id: mitglied, department: 'Produktion' })
    expect(perKonto.daten).toMatchObject({ assignee: 'Jo Mitglied', department: 'Produktion', zustaendig: { user_id: mitglied, name: 'Jo Mitglied', verknuepft: true } })

    // PUT: nur der Status lässt die Person stehen; eine fremde Person wird abgewiesen
    const id = perName.daten.id
    expect((await sende(`/api/tasks/${id}`, { status: 'in_arbeit' }, 'PUT')).daten).toMatchObject({ status: 'in_arbeit', assignee_crew_id: lena })
    expect((await sende(`/api/tasks/${id}`, { assignee_crew_id: fremdePerson }, 'PUT')).status).toBe(400)
    expect((await db.get('SELECT assignee_crew_id FROM project_tasks WHERE id = ?', [id])).assignee_crew_id).toBe(lena)
    // Wechsel aufs Konto, dann nur noch die Abteilung
    expect((await sende(`/api/tasks/${id}`, { assignee_user_id: mitglied }, 'PUT')).daten)
      .toMatchObject({ assignee_crew_id: null, assignee_user_id: mitglied, assignee: 'Jo Mitglied', department: 'Kamera' })
    expect((await sende(`/api/tasks/${id}`, { assignee_crew_id: null, assignee_user_id: null }, 'PUT')).daten.zustaendig)
      .toEqual({ crew_id: null, user_id: null, name: '', abteilung: 'Kamera', verknuepft: false })
  })

  it('auswahl: Stab mit Abteilung und Konto, Mitglieder ohne Stabeintrag, Abteilungen sortiert', async () => {
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU1 Auswahl', nutzerId])
    const mitglied = await neu("INSERT INTO users (email, password_hash, name, role) VALUES ('au1-auswahl@example.com', 'x', 'Ute Auswahl', 'user')", [])
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'read_only')", [p, mitglied])
    const zoe = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Zoë Ufer', 'Ton', 'au1-auswahl@example.com')", [p])
    const ali = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Ali Öztürk', 'Ausstattung', 'fremde@example.com')", [p])
    const ben = await neu("INSERT INTO crew (project_id, name, department) VALUES (?, 'Ben Arndt', 'Ton')", [p])

    const a = (await hole(`/api/projects/${p}/tasks/auswahl`, tokenInhaber)).daten
    // Die Fremde hat ein Konto, ist aber kein Mitglied: kein hat_konto
    expect(a.personen).toEqual([
      { crew_id: ali, name: 'Ali Öztürk', abteilung: 'Ausstattung', hat_konto: false },
      { crew_id: ben, name: 'Ben Arndt', abteilung: 'Ton', hat_konto: false },
      { crew_id: zoe, name: 'Zoë Ufer', abteilung: 'Ton', hat_konto: true },
    ])
    // Die Inhaberin steht nicht im Stab, Ute schon (über die E-Mail)
    expect(a.mitglieder).toEqual([{ user_id: nutzerId, name: 'Inhaberin' }])
    expect(a.abteilungen).toEqual(['Ausstattung', 'Ton'])
    expect((await hole(`/api/projects/${p}/tasks/auswahl`, tokenFremd)).status).toBe(403)

    // Die eigene Person (AU5): ohne Stabeintrag keine, mit derselben E-Mail die erste
    expect(a.ich).toEqual({ crew_id: null })
    const { email } = await db.get('SELECT email FROM users WHERE id = ?', [nutzerId]) as any
    const ich = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Inhaberin', 'Produktion', ?)", [p, String(email).toUpperCase()])
    await db.run("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Inhaberin 2', 'Regie', ?)", [p, email])
    expect((await hole(`/api/projects/${p}/tasks/auswahl`, tokenInhaber)).daten.ich).toEqual({ crew_id: ich })
  })

  it('Sicherung und Import schreiben die Person auf die Kopie um und leeren fremde Konten', async () => {
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU1 Sicherung', nutzerId])
    const lena = await neu("INSERT INTO crew (project_id, name, department) VALUES (?, 'Lena Brandt', 'Kamera')", [p])
    const mitglied = await neu("INSERT INTO users (email, password_hash, name, role) VALUES ('au1-sicherung@example.com', 'x', 'Jo Sicherung', 'user')", [])
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'producer')", [p, mitglied])
    await sende(`/api/projects/${p}/tasks`, { title: 'Person', assignee_crew_id: lena })
    await sende(`/api/projects/${p}/tasks`, { title: 'Mitglied', assignee_user_id: mitglied })
    await sende(`/api/projects/${p}/tasks`, { title: 'Ich', assignee_user_id: nutzerId })
    // Eine Sicherung von vor AU1 kennt nur den Namen
    const sicherung = (await hole(`/api/projects/${p}/backup`, tokenInhaber)).daten
    const alt = structuredClone(sicherung)
    for (const t of alt.data.project_tasks) { delete t.assignee_crew_id; delete t.assignee_user_id }

    for (const datei of [sicherung, alt]) {
      const zurueck = await sende('/api/projects/import', { data: datei })
      expect(zurueck.status).toBe(201)
      const k = zurueck.daten.projectId
      const zeilen = Object.fromEntries(((await hole(`/api/projects/${k}/tasks`, tokenInhaber)).daten as any[]).map((t) => [t.title, t.zustaendig]))
      const kopie = (await db.get("SELECT id FROM crew WHERE project_id = ? AND name = 'Lena Brandt'", [k])).id
      expect(kopie).not.toBe(lena)
      expect(zeilen.Person).toEqual({ crew_id: kopie, user_id: null, name: 'Lena Brandt', abteilung: 'Kamera', verknuepft: true })
      // Jo ist in der Kopie kein Mitglied: der Name bleibt als Text
      expect(zeilen.Mitglied).toEqual({ crew_id: null, user_id: null, name: 'Jo Sicherung', abteilung: '', verknuepft: false })
      expect(zeilen.Ich.user_id).toBe(datei === sicherung ? nutzerId : null)
    }
  })
})

describe('Rechte nach Rolle (Aufgaben-Plan AU2)', () => {
  it('Abteilungsleitung ändert nur Eigenes, Nur-lesen sieht nur die eigene Person, Regie und globaler Admin alles', async () => {
    const { signToken } = await import('../middleware/auth')
    const neu = async (sql: string, werte: any[]) => (await db.run(sql, werte)).id as number
    const konto = async (rolle: string, mail: string) => {
      const id = await neu("INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, 'user')", [mail, mail])
      await db.run('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)', [p, id, rolle])
      return signToken({ id, email: mail, name: mail, role: 'user' })
    }
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU2 Rechte', nutzerId])
    const kamera = await konto('dept_head', `au2-kamera-${p}@example.com`)
    const leser = await konto('read_only', `au2-leser-${p}@example.com`)
    const regie = await konto('director', `au2-regie-${p}@example.com`)
    const kim = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Kim Kamera', 'Kamera', ?)", [p, `AU2-KAMERA-${p}@example.com`])
    const lea = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Lea Leser', 'Ton', ?)", [p, `au2-leser-${p}@example.com`])
    const amara = await neu("INSERT INTO crew (project_id, name, department) VALUES (?, 'Amara Hoffmann', 'Produktion')", [p])
    const aufgabe = (titel: string, crew: number | null, abteilung: string) =>
      neu('INSERT INTO project_tasks (project_id, title, assignee_crew_id, department, created_by) VALUES (?, ?, ?, ?, ?)', [p, titel, crew, abteilung, nutzerId])
    const fremd = await aufgabe('Waffenschein-Kopie an Versicherung', amara, 'Produktion')
    const kims = await aufgabe('Kamerawagen-Test buchen', kim, 'Produktion')
    const abteilung = await aufgabe('Filterset bestätigen', amara, 'Kamera')
    const leas = await aufgabe('Tonangel prüfen', lea, 'Ton')
    const tonOhnePerson = await aufgabe('Funkstrecken laden', null, 'Ton')

    const sende = (pfad: string, token: string, methode: string, koerper: any = {}) =>
      hole(pfad, token, { method: methode, body: JSON.stringify(koerper) })
    const darf = async (token: string) => Object.fromEntries(((await hole(`/api/projects/${p}/tasks`, token)).daten as any[]).map((t) => [t.id, t.darf_aendern]))

    // Abteilungsleitung: sieht alle fünf, ändert die zugewiesene und die ihrer Abteilung
    expect(await darf(kamera)).toEqual({ [fremd]: false, [kims]: true, [abteilung]: true, [leas]: false, [tonOhnePerson]: false })
    const abgewiesen = await sende(`/api/tasks/${fremd}`, kamera, 'PUT', { title: 'Geändert', status: 'erledigt' })
    expect([abgewiesen.status, abgewiesen.fehler]).toEqual([403, 'Diese Aufgabe ändert, wer sie angelegt hat, wer zuständig ist, die Abteilung und die Produktion.'])
    expect(await db.get('SELECT title, status FROM project_tasks WHERE id = ?', [fremd])).toEqual({ title: 'Waffenschein-Kopie an Versicherung', status: 'offen' })
    expect((await sende(`/api/tasks/${fremd}`, kamera, 'DELETE')).status).toBe(403)
    expect(await db.get('SELECT id FROM project_tasks WHERE id = ?', [fremd])).toBeTruthy()
    expect((await sende(`/api/tasks/${kims}`, kamera, 'PUT', { status: 'in_arbeit' })).daten).toMatchObject({ status: 'in_arbeit', darf_aendern: true })
    expect((await sende(`/api/tasks/${abteilung}`, kamera, 'PUT', { status: 'in_arbeit' })).status).toBe(200)
    // Selbst angelegt: auch wenn sie einer fremden Person gehört
    const eigene = await sende(`/api/projects/${p}/tasks`, kamera, 'POST', { title: 'Polizeibegleitung anfragen', assignee_crew_id: amara })
    expect(eigene.daten).toMatchObject({ department: 'Produktion', darf_aendern: true })
    expect((await sende(`/api/tasks/${eigene.daten.id}`, kamera, 'DELETE')).status).toBe(200)

    // Nur lesen: nur die Aufgabe der eigenen Person, nicht die der eigenen Abteilung, und keine änderbar
    expect(await darf(leser)).toEqual({ [leas]: false })

    // Regie und Inhaberin: alles; ein globaler Admin ohne Mitgliedschaft auch
    expect(Object.values(await darf(regie)).every(Boolean)).toBe(true)
    expect((await sende(`/api/tasks/${fremd}`, regie, 'PUT', { status: 'in_arbeit' })).status).toBe(200)
    expect(Object.values(await darf(tokenInhaber)).every(Boolean)).toBe(true)
    const admin = await neu("INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', 'Chef', 'admin')", [`au2-admin-${p}@example.com`])
    const adminToken = signToken({ id: admin, email: `au2-admin-${p}@example.com`, name: 'Chef', role: 'admin' })
    expect(Object.keys(await darf(adminToken))).toHaveLength(5)
    expect((await sende(`/api/tasks/${fremd}`, adminToken, 'PUT', { status: 'offen' })).status).toBe(200)
  })
})

describe('Bezug und Frist am Drehtag (Aufgaben-Plan AU3)', () => {
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })
  const neu = async (sql: string, werte: any[]) => (await db.run(sql, werte)).id as number
  const aufbau = async (titel: string) => {
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [titel, nutzerId])
    const anderes = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [`${titel} fremd`, nutzerId])
    return {
      p,
      tag: await neu("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 14, '2027-03-10')", [p]),
      ohneDatum: await neu("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 15, '')", [p]),
      szene: await neu("INSERT INTO scenes (project_id, scene_number) VALUES (?, '12A')", [p]),
      motiv: await neu("INSERT INTO locations (project_id, name) VALUES (?, 'Containerterminal')", [p]),
      rolle: await neu("INSERT INTO characters (project_id, name) VALUES (?, 'Elke')", [p]),
      person: await neu("INSERT INTO crew (project_id, name, department) VALUES (?, 'Amara Hoffmann', 'Produktion')", [p]),
      fremd: {
        tag: await neu("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-03-01')", [anderes]),
        szene: await neu("INSERT INTO scenes (project_id, scene_number) VALUES (?, '1')", [anderes]),
        motiv: await neu("INSERT INTO locations (project_id, name) VALUES (?, 'Hafen')", [anderes]),
        rolle: await neu("INSERT INTO characters (project_id, name) VALUES (?, 'Jan')", [anderes]),
      },
    }
  }
  const liste = async (p: number) => ((await hole(`/api/projects/${p}/tasks`, tokenInhaber)).daten as any[])
  const lies = async (p: number, titel: string) => (await liste(p)).find((t) => t.title === titel)

  it('Frist n Tage vor dem Drehtag wandert mit, ohne Datum keine, gelöscht bleibt sie als Datum (Z2, Z6); Bezüge mit Seite', async () => {
    const a = await aufbau('AU3 Frist')
    const angelegt = await sende(`/api/projects/${a.p}/tasks`, {
      title: 'Polizeibegleitung Nachtdreh anfragen', assignee_crew_id: a.person,
      shoot_day_id: a.tag, due_offset_days: 3, scene_id: a.szene, location_id: a.motiv, character_id: a.rolle,
    })
    expect(angelegt.status).toBe(201)
    expect(angelegt.daten).toMatchObject({ due_date: null, due_offset_days: 3, frist: '2027-03-07', drehtag_ausgefallen: false })
    expect(angelegt.daten.bezug).toEqual([
      { art: 'szene', id: a.szene, text: '12A', pfad: 'drehbuch' },
      { art: 'drehtag', id: a.tag, text: '14', pfad: 'drehplan', nr: 14, unit: null, datum: '2027-03-10' },
      { art: 'motiv', id: a.motiv, text: 'Containerterminal', pfad: 'motive' },
      { art: 'rolle', id: a.rolle, text: 'Elke', pfad: 'besetzung' },
    ])
    // Sortiert nach der Frist, nicht nach due_date (das ist hier leer)
    await sende(`/api/projects/${a.p}/tasks`, { title: 'Ohne Frist' })
    await sende(`/api/projects/${a.p}/tasks`, { title: 'Später', due_date: '2027-03-09' })
    await sende(`/api/projects/${a.p}/tasks`, { title: 'Früher', due_date: '2027-03-01' })
    expect((await liste(a.p)).map((t) => t.title)).toEqual(['Früher', 'Polizeibegleitung Nachtdreh anfragen', 'Später', 'Ohne Frist'])

    // Der Drehplan verschiebt den Tag um einen Tag: die Frist wandert mit
    expect((await sende(`/api/shoot-days/${a.tag}`, { date: '2027-03-11' }, 'PUT')).status).toBe(200)
    expect((await lies(a.p, 'Polizeibegleitung Nachtdreh anfragen')).frist).toBe('2027-03-08')
    // Dashboard und Datenschutz-Auskunft rechnen dieselbe Frist
    const { offenePunkte } = await import('../lib/offenePunkte')
    const punkte = await offenePunkte(db, { projektIds: [a.p], heute: '2027-03-05', ohneGagen: false, rolle: 'producer', nur: ['aufgabe'] })
    expect(punkte.map((x: any) => [x.werte.titel, x.datum])).toEqual([
      ['Früher', '2027-03-01'], ['Polizeibegleitung Nachtdreh anfragen', '2027-03-08'], ['Später', '2027-03-09']])
    const auskunft = (await hole(`/api/projects/${a.p}/datenschutz/auskunft?art=crew&person=${a.person}`, tokenInhaber)).daten
    expect(auskunft.posten.find((x: any) => x.bereich === 'Aufgaben').zeilen[0]).toContain('08.03.2027')

    // Ausgefallen (Z6): Frist bleibt, Hinweis an der Zeile
    await db.run("UPDATE shoot_days SET status = 'Ausgefallen' WHERE id = ?", [a.tag])
    expect(await lies(a.p, 'Polizeibegleitung Nachtdreh anfragen')).toMatchObject({ frist: '2027-03-08', drehtag_ausgefallen: true })
    await db.run("UPDATE shoot_days SET status = 'Geplant' WHERE id = ?", [a.tag])

    // Ein Drehtag ohne Datum ergibt keine Frist; 0 Tage heißt am Drehtag.
    // (Das Verschieben hat den Plan neu durchgezählt, die Nummer ist nicht mehr 15.)
    const id = angelegt.daten.id
    expect((await sende(`/api/tasks/${id}`, { shoot_day_id: a.ohneDatum }, 'PUT')).daten)
      .toMatchObject({ frist: null, due_offset_days: 3, bezug: expect.arrayContaining([expect.objectContaining({ art: 'drehtag', id: a.ohneDatum, datum: null })]) })
    expect((await sende(`/api/tasks/${id}`, { shoot_day_id: a.tag, due_offset_days: 0 }, 'PUT')).daten.frist).toBe('2027-03-11')
    await sende(`/api/tasks/${id}`, { due_offset_days: 3 }, 'PUT')

    // Der Drehtag wird gelöscht: die zuletzt errechnete Frist bleibt als Datum
    expect((await hole(`/api/shoot-days/${a.tag}`, tokenInhaber, { method: 'DELETE' })).status).toBe(200)
    expect(await db.get('SELECT shoot_day_id, due_date, due_offset_days FROM project_tasks WHERE id = ?', [id]))
      .toEqual({ shoot_day_id: null, due_date: '2027-03-08', due_offset_days: 3 })
    const danach = await lies(a.p, 'Polizeibegleitung Nachtdreh anfragen')
    expect(danach).toMatchObject({ frist: '2027-03-08', due_offset_days: null, drehtag_ausgefallen: false })
    expect(danach.bezug.map((b: any) => b.art)).toEqual(['szene', 'motiv', 'rolle'])
  })

  it('400 für Kennungen aus fremdem Projekt und unklare Fristen; Drehtag lösen lässt die Frist als Datum', async () => {
    const a = await aufbau('AU3 Prüfen')
    const abgewiesen = async (koerper: any) => {
      const r = await sende(`/api/projects/${a.p}/tasks`, { title: 'x', ...koerper })
      return [r.status, r.fehler]
    }
    expect(await abgewiesen({ scene_id: a.fremd.szene })).toEqual([400, 'Die Szene gehört nicht zu diesem Projekt'])
    expect(await abgewiesen({ shoot_day_id: a.fremd.tag })).toEqual([400, 'Der Drehtag gehört nicht zu diesem Projekt'])
    expect(await abgewiesen({ location_id: a.fremd.motiv })).toEqual([400, 'Das Motiv gehört nicht zu diesem Projekt'])
    expect(await abgewiesen({ character_id: a.fremd.rolle })).toEqual([400, 'Die Rolle gehört nicht zu diesem Projekt'])
    expect(await abgewiesen({ location_id: 'abc' })).toEqual([400, 'Das Motiv gehört nicht zu diesem Projekt'])
    expect(await abgewiesen({ due_offset_days: 3 })).toEqual([400, 'Tage vor dem Drehtag gehen nur mit einem Drehtag'])
    expect(await abgewiesen({ shoot_day_id: a.tag, due_offset_days: 3, due_date: '2027-01-01' }))
      .toEqual([400, 'Eine Frist ist ein Datum oder Tage vor dem Drehtag, nicht beides'])
    for (const falsch of [366, -1, 2.5, 'drei']) {
      expect(await abgewiesen({ shoot_day_id: a.tag, due_offset_days: falsch })).toEqual([400, 'Tage vor dem Drehtag: eine ganze Zahl von 0 bis 365'])
    }
    expect((await db.get("SELECT COUNT(*)::int AS n FROM project_tasks WHERE project_id = ? AND title = 'x'", [a.p])).n).toBe(0)

    const id = (await sende(`/api/projects/${a.p}/tasks`, { title: 'Tidekalender übernehmen', shoot_day_id: a.tag, due_offset_days: 2 })).daten.id
    const put = async (koerper: any) => (await sende(`/api/tasks/${id}`, koerper, 'PUT')).daten
    // Ein Datum ersetzt die Frist am Drehtag, der Bezug bleibt
    expect(await put({ due_date: '2027-02-01' })).toMatchObject({ due_date: '2027-02-01', due_offset_days: null, frist: '2027-02-01', shoot_day_id: a.tag })
    expect(await put({ due_offset_days: 5 })).toMatchObject({ due_date: null, due_offset_days: 5, frist: '2027-03-05' })
    // Nur der Status lässt Bezug und Frist stehen
    expect(await put({ status: 'in_arbeit' })).toMatchObject({ shoot_day_id: a.tag, due_offset_days: 5, frist: '2027-03-05' })
    expect((await sende(`/api/tasks/${id}`, { shoot_day_id: a.fremd.tag }, 'PUT')).status).toBe(400)
    // Den Drehtag lösen: die Frist steht danach als Datum da, statt zu verschwinden
    expect(await put({ shoot_day_id: null })).toMatchObject({ shoot_day_id: null, due_date: '2027-03-05', due_offset_days: null, frist: '2027-03-05', bezug: [] })
  })

  it('Sicherung und Import schreiben die Bezüge auf die Kopie um', async () => {
    const a = await aufbau('AU3 Sicherung')
    await sende(`/api/projects/${a.p}/tasks`, {
      title: 'Drehgenehmigung Köhlbrandbrücke nachreichen', shoot_day_id: a.tag, due_offset_days: 10,
      scene_id: a.szene, location_id: a.motiv, character_id: a.rolle,
    })
    const sicherung = (await hole(`/api/projects/${a.p}/backup`, tokenInhaber)).daten
    const zurueck = await sende('/api/projects/import', { data: sicherung })
    expect(zurueck.status).toBe(201)
    const k = zurueck.daten.projectId
    const kopie = async (tabelle: string, bedingung: string) => (await db.get(`SELECT id FROM ${tabelle} WHERE project_id = ? AND ${bedingung}`, [k])).id
    const neueIds = {
      szene: await kopie('scenes', "scene_number = '12A'"), tag: await kopie('shoot_days', 'day_number = 14'),
      motiv: await kopie('locations', "name = 'Containerterminal'"), rolle: await kopie('characters', "name = 'Elke'"),
    }
    expect([neueIds.szene, neueIds.tag, neueIds.motiv, neueIds.rolle]).not.toEqual([a.szene, a.tag, a.motiv, a.rolle])
    expect(neueIds.tag).not.toBe(a.tag)
    const t = await lies(k, 'Drehgenehmigung Köhlbrandbrücke nachreichen')
    expect(t).toMatchObject({ frist: '2027-02-28', due_offset_days: 10 })
    expect(t.bezug.map((b: any) => [b.art, b.id, b.text])).toEqual([
      ['szene', neueIds.szene, '12A'], ['drehtag', neueIds.tag, '14'], ['motiv', neueIds.motiv, 'Containerterminal'], ['rolle', neueIds.rolle, 'Elke']])
  })

  it('Papierkorb: eine Aufgabe, deren Bezug inzwischen gelöscht ist, kommt ohne ihn zurück, die Frist bleibt', async () => {
    const { inDenPapierkorb, ausDemPapierkorb } = await import('../lib/papierkorb')
    const a = await aufbau('AU3 Papierkorb')
    const id = (await sende(`/api/projects/${a.p}/tasks`, {
      title: 'Stuntprobe Containerterminal', assignee_crew_id: a.person, shoot_day_id: a.tag, due_offset_days: 3, location_id: a.motiv, scene_id: a.szene,
    })).daten.id
    const eintrag = await inDenPapierkorb('project_tasks', id, { userId: nutzerId })
    await db.run('DELETE FROM project_tasks WHERE id = ?', [id])
    // Während die Aufgabe im Papierkorb liegt, gehen Drehtag (über den Papierkorb), Motiv und Person
    await inDenPapierkorb('shoot_days', a.tag, { userId: nutzerId })
    await db.run('DELETE FROM shoot_days WHERE id = ?', [a.tag])
    await db.run('DELETE FROM locations WHERE id = ?', [a.motiv])
    await db.run('DELETE FROM crew WHERE id = ?', [a.person])

    expect(await ausDemPapierkorb(eintrag!.id, a.p)).toMatchObject({ wiederhergestellt: true })
    expect(await db.get('SELECT scene_id, shoot_day_id, location_id, assignee_crew_id, assignee, due_date FROM project_tasks WHERE id = ?', [id]))
      .toEqual({ scene_id: a.szene, shoot_day_id: null, location_id: null, assignee_crew_id: null, assignee: 'Amara Hoffmann', due_date: '2027-03-07' })
    expect(await lies(a.p, 'Stuntprobe Containerterminal')).toMatchObject({ frist: '2027-03-07', bezug: [{ art: 'szene', id: a.szene }] })
  })
})

describe('Fristen im Kalender-Abo (Aufgaben-Plan AU4)', () => {
  it('enthält die eigenen offenen Aufgaben am Fristtag mit fester UID, keine fremden, keine erledigten', async () => {
    const { signToken } = await import('../middleware/auth')
    const neu = async (sql: string, werte: any[]) => (await db.run(sql, werte)).id as number
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU4 Abo', nutzerId])
    const konto = async (rolle: string, mail: string) => {
      const id = await neu("INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, 'user')", [mail, mail])
      await db.run('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)', [p, id, rolle])
      return signToken({ id, email: mail, name: mail, role: 'user' })
    }
    const kamera = await konto('dept_head', `au4-kamera-${p}@example.com`)
    const leser = await konto('read_only', `au4-leser-${p}@example.com`)
    const nele = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Nele Krüger', 'Kamera', ?)", [p, `au4-kamera-${p}@example.com`])
    const ida = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Ida Möller', 'Kostüm', ?)", [p, `au4-leser-${p}@example.com`])
    const amara = await neu("INSERT INTO crew (project_id, name, department) VALUES (?, 'Amara Hoffmann', 'Produktion')", [p])
    const tag = await neu("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 2, '2027-03-10')", [p])
    const aufgabe = (titel: string, crew: number | null, abteilung: string, datum: string | null, status = 'offen') =>
      neu('INSERT INTO project_tasks (project_id, title, assignee_crew_id, department, due_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [p, titel, crew, abteilung, datum, status, nutzerId])
    const filterset = await aufgabe('Filterset bestätigen', nele, 'Produktion', '2027-03-05')
    await aufgabe('Kamerawagen buchen', nele, 'Kamera', '2027-03-04', 'erledigt')
    await aufgabe('Waffenschein an Versicherung', amara, 'Produktion', '2027-03-06')
    const akkus = await aufgabe('Akkus laden', null, 'Kamera', '2027-03-07')
    await aufgabe('Ohne Frist', nele, 'Kamera', null)
    const polizei = await neu('INSERT INTO project_tasks (project_id, title, assignee_crew_id, shoot_day_id, due_offset_days) VALUES (?, ?, ?, ?, 3)',
      [p, 'Polizeibegleitung anfragen', nele, tag])
    const kostuem = await aufgabe('Kostümprobe ansetzen', ida, 'Kostüm', '2027-03-08')
    await aufgabe('Nähmaschine leihen', null, 'Kostüm', '2027-03-09')

    // Termine der Aufgaben im Abo: UID auf "Tag Titel"; Drehtage und Termine ohne feste UID bleiben außen vor
    const abo = async (token: string, abfrage = '') => {
      const antwort = await fetch(`${basis}/api/projects/${p}/calendar/export.ics${abfrage}`, { headers: { Authorization: `Bearer ${token}` } })
      expect(antwort.status).toBe(200)
      const text = (await antwort.text()).replace(/\r\n[ \t]/g, '')
      return Object.fromEntries(text.split('BEGIN:VEVENT').slice(1)
        .map((e) => [String(/^UID:(.*)$/m.exec(e)?.[1]).trim(), `${/^DTSTART;VALUE=DATE:(\d{8})/m.exec(e)?.[1]} ${String(/^SUMMARY:(.*)$/m.exec(e)?.[1]).trim()}`])
        .filter(([uid]) => uid.startsWith('aufgabe-')))
    }
    const uid = (id: number) => `aufgabe-${id}@cutsheet`

    // Abteilungsleitung (Nele): ihre Person und Kamera ohne Person (Z3), "3 Tage vor Drehtag 2" am 07.03.
    expect(await abo(kamera)).toEqual({
      [uid(filterset)]: '20270305 Frist: Filterset bestätigen',
      [uid(akkus)]: '20270307 Frist: Akkus laden',
      [uid(polizei)]: '20270307 Frist: Polizeibegleitung anfragen',
    })
    expect(Object.keys(await abo(kamera, '?from=2027-03-06')).sort()).toEqual([uid(akkus), uid(polizei)].sort())
    // Nur lesen (Ida): nur ihre Person, nicht die Kostüm-Aufgabe ohne Person - die sieht sie auch auf der Seite nicht (AU2)
    expect(await abo(leser)).toEqual({ [uid(kostuem)]: '20270308 Frist: Kostümprobe ansetzen' })
    // Die Inhaberin sieht alle Aufgaben, aber keine ist ihre
    expect(await abo(tokenInhaber)).toEqual({})

    // Neue Frist, verschobener Drehtag: dieselbe UID, neuer Tag
    const aendern = (id: number, koerper: any) => hole(`/api/tasks/${id}`, tokenInhaber, { method: 'PUT', body: JSON.stringify(koerper) })
    expect((await aendern(filterset, { due_date: '2027-03-09' })).status).toBe(200)
    await db.run("UPDATE shoot_days SET date = '2027-03-11' WHERE id = ?", [tag])
    expect(await abo(kamera)).toMatchObject({
      [uid(filterset)]: '20270309 Frist: Filterset bestätigen',
      [uid(polizei)]: '20270308 Frist: Polizeibegleitung anfragen',
    })
    // Erledigt: weg
    expect((await aendern(filterset, { status: 'erledigt' })).status).toBe(200)
    expect(Object.keys(await abo(kamera)).sort()).toEqual([uid(akkus), uid(polizei)].sort())
  })
})

describe('Kalender-Abo mit eigener Adresse (Aufgaben-Plan AU4b)', () => {
  it('liefert ohne Anmeldung dieselbe Datei wie der Knopf, nur der Hash steht in der Tabelle, Rechte gelten beim Abruf', async () => {
    const { signToken } = await import('../middleware/auth')
    const crypto = await import('crypto')
    const neu = async (sql: string, werte: any[]) => (await db.run(sql, werte)).id as number
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['AU4b Abo', nutzerId])
    const mail = `au4b-kamera-${p}@example.com`
    const konto = await neu("INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, 'user')", [mail, mail])
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'dept_head')", [p, konto])
    const token = signToken({ id: konto, email: mail, name: mail, role: 'user' })
    const nele = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Nele Krüger', 'Kamera', ?)", [p, mail])
    await neu("INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 1, '2027-04-10')", [p])
    const aufgabe = (titel: string, crew: number | null, abteilung: string, datum: string) =>
      neu("INSERT INTO project_tasks (project_id, title, assignee_crew_id, department, due_date, status) VALUES (?, ?, ?, ?, ?, 'offen')",
        [p, titel, crew, abteilung, datum])
    const filterset = await aufgabe('Filterset bestätigen', nele, 'Produktion', '2027-04-05')
    const akkus = await aufgabe('Akkus laden', null, 'Kamera', '2027-04-07')

    /** Ohne Zeitstempel und ohne die zufälligen UIDs der Termine ohne feste UID. */
    const vergleichbar = (text: string) => text.replace(/\r\n[ \t]/g, '').split('\r\n')
      .filter((z) => !z.startsWith('DTSTAMP:') && !(z.startsWith('UID:') && !z.startsWith('UID:aufgabe-'))).join('\n')
    const fristen = (text: string) => [...text.matchAll(/^UID:(aufgabe-\d+)@cutsheet/gm)].map((m) => m[1]).sort()
    const abrufen = async (pfad: string) => {
      const antwort = await fetch(`${basis}${pfad}`)
      return { status: antwort.status, text: await antwort.text(), typ: antwort.headers.get('content-type') }
    }
    const aboAnlegen = async () => {
      const r = await hole(`/api/projects/${p}/kalender-abo`, token, { method: 'POST' })
      expect(r.status).toBe(200)
      return r.daten.pfad as string
    }

    expect((await hole(`/api/projects/${p}/kalender-abo`, token)).daten).toEqual({ aktiv: false, angelegt_am: null })
    const pfad = await aboAnlegen()
    expect(pfad).toMatch(/^\/api\/kalender-abo\/[A-Za-z0-9_-]{43}\.ics$/)
    const schluessel = pfad.slice('/api/kalender-abo/'.length, -'.ics'.length)
    // In der Tabelle nur der Hash, nie der Schlüssel; der Status nennt die Adresse nicht
    const zeile = await db.get('SELECT schluessel_hash FROM kalender_abos WHERE user_id = ? AND project_id = ?', [konto, p])
    expect(zeile.schluessel_hash).toBe(crypto.createHash('sha256').update(schluessel).digest('hex'))
    expect(zeile.schluessel_hash).not.toContain(schluessel)
    const status = (await hole(`/api/projects/${p}/kalender-abo`, token)).daten
    expect(status.aktiv).toBe(true)
    expect(status.pfad).toBeUndefined()

    // Ohne Anmeldung dieselbe Datei wie hinter dem Knopf
    const knopf = await fetch(`${basis}/api/projects/${p}/calendar/export.ics`, { headers: { Authorization: `Bearer ${token}` } })
    const ueberKnopf = await knopf.text()
    const ueberAbo = await abrufen(pfad)
    expect(ueberAbo.status).toBe(200)
    expect(ueberAbo.typ).toContain('text/calendar')
    expect(vergleichbar(ueberAbo.text)).toBe(vergleichbar(ueberKnopf))
    expect(fristen(ueberAbo.text)).toEqual([`aufgabe-${akkus}`, `aufgabe-${filterset}`].sort())

    // Link erneuern: die alte Adresse ist sofort weg, die neue liefert die Fristen
    const neuerPfad = await aboAnlegen()
    expect(neuerPfad).not.toBe(pfad)
    expect((await abrufen(pfad)).status).toBe(404)
    expect(fristen((await abrufen(neuerPfad)).text)).toEqual([`aufgabe-${akkus}`, `aufgabe-${filterset}`].sort())
    expect((await db.get('SELECT COUNT(*)::int AS n FROM kalender_abos WHERE user_id = ?', [konto])).n).toBe(1)

    // Rolle sinkt auf Nur lesen: nur noch die eigene Person, nicht die Abteilung ohne Person (AU2)
    await db.run("UPDATE project_members SET role = 'read_only' WHERE project_id = ? AND user_id = ?", [p, konto])
    expect(fristen((await abrufen(neuerPfad)).text)).toEqual([`aufgabe-${filterset}`])
    // Aus dem Projekt entfernt: nichts mehr
    await db.run('DELETE FROM project_members WHERE project_id = ? AND user_id = ?', [p, konto])
    expect((await abrufen(neuerPfad)).status).toBe(404)
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'dept_head')", [p, konto])
    expect((await abrufen(neuerPfad)).status).toBe(200)

    // Abo beenden: die Adresse gilt nicht mehr
    expect((await hole(`/api/projects/${p}/kalender-abo`, token, { method: 'DELETE' })).status).toBe(200)
    expect((await abrufen(neuerPfad)).status).toBe(404)
    expect((await hole(`/api/projects/${p}/kalender-abo`, token)).daten).toEqual({ aktiv: false, angelegt_am: null })
    // Kein Schlüssel, falsches Format, fremdes Projekt
    expect((await abrufen(`/api/kalender-abo/${'A'.repeat(43)}.ics`)).status).toBe(404)
    expect((await abrufen('/api/kalender-abo/kurz.ics')).status).toBe(404)
    const fremdMail = `au4b-fremd-${p}@example.com`
    const fremdId = await neu("INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, 'user')", [fremdMail, fremdMail])
    const fremd = signToken({ id: fremdId, email: fremdMail, name: fremdMail, role: 'user' })
    expect((await hole(`/api/projects/${p}/kalender-abo`, fremd, { method: 'POST' })).status).toBe(403)
  })
})

describe('Meldung an Zuständige (Aufgaben-Plan AU7)', () => {
  const neu = async (sql: string, werte: any[]) => (await db.run(sql, werte)).id as number
  const aufbauen = async (titel: string) => {
    const { signToken } = await import('../middleware/auth')
    const p = await neu('INSERT INTO projects (title, owner_id) VALUES (?, ?)', [titel, nutzerId])
    const konto = async (mail: string, rolle: string | null) => {
      const id = await neu("INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, 'user')", [mail, mail])
      if (rolle) await db.run('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)', [p, id, rolle])
      return { id, token: signToken({ id, email: mail, name: mail, role: 'user' }) }
    }
    const kamera = await konto(`au7-kamera-${p}@example.com`, 'dept_head')
    // E-Mail im Stab in anderer Schreibweise als im Konto
    const nele = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Nele Krüger', 'Kamera', ?)", [p, `AU7-Kamera-${p}@example.com`])
    const amara = await neu("INSERT INTO crew (project_id, name, department) VALUES (?, 'Amara Hoffmann', 'Produktion')", [p])
    const meldungen = async (art?: string) => await db.all(
      `SELECT user_id, kind, title, body, path FROM notifications WHERE project_id = ? ${art ? 'AND kind = ?' : ''} ORDER BY id`,
      art ? [p, art] : [p]) as any[]
    return { p, konto, kamera, nele, amara, meldungen }
  }

  it('meldet eine Zuweisung einmal an das Konto der Person, nie an sich selbst, nie an Personen ohne Konto', async () => {
    const { p, konto, kamera, nele, amara, meldungen } = await aufbauen('AU7 Zuweisung')
    const mitglied = await konto(`au7-mitglied-${p}@example.com`, 'producer')
    await konto(`au7-draussen-${p}@example.com`, null)
    const kai = await neu("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Kai Stahl', 'Licht', ?)", [p, `au7-draussen-${p}@example.com`])
    const sende = (pfad: string, koerper: any, methode = 'POST', token = tokenInhaber) =>
      hole(pfad, token, { method: methode, body: JSON.stringify(koerper) })

    // Zuweisung an Nele: ihr Konto bekommt eine Meldung mit Sprung ins Detail
    const a = (await sende(`/api/projects/${p}/tasks`, { title: 'Filterset bestätigen', assignee_crew_id: nele, due_date: '2031-05-20' })).daten
    expect(await meldungen()).toEqual([expect.objectContaining({
      user_id: kamera.id, kind: 'aufgabe_zugewiesen', title: 'Aufgabe zugewiesen: Filterset bestätigen', path: `/projects/${p}/aufgaben?aufgabe=${a.id}`,
    })])
    expect((await meldungen())[0].body).toMatch(/ hat dir „Filterset bestätigen“ in AU7 Zuweisung zugewiesen\. Frist: 20\.05\.2031\.$/)
    // Mehrfaches Speichern im Detail, auch mit derselben Person: keine zweite
    await sende(`/api/tasks/${a.id}`, { assignee_crew_id: nele, department: 'Kamera' }, 'PUT')
    await sende(`/api/tasks/${a.id}`, { status: 'in_arbeit' }, 'PUT')
    await sende(`/api/tasks/${a.id}`, { description: 'Mit Polfilter' }, 'PUT')
    expect(await meldungen()).toHaveLength(1)
    // Ohne Konto, Konto ohne Mitgliedschaft, nur Abteilung, nur ein Name: nichts
    for (const koerper of [{ assignee_crew_id: amara }, { assignee_crew_id: kai }, { department: 'Kamera' }, { assignee: 'Niemand Bekannt' }]) {
      expect((await sende(`/api/projects/${p}/tasks`, { title: 'Ohne Meldung', ...koerper })).status).toBe(201)
    }
    expect(await meldungen()).toHaveLength(1)
    // An sich selbst: Nele legt für sich an
    expect((await sende(`/api/projects/${p}/tasks`, { title: 'Selbst', assignee_crew_id: nele }, 'POST', kamera.token)).status).toBe(201)
    expect(await meldungen()).toHaveLength(1)
    // Umgehängt an ein Mitglied ohne Stabeintrag: das bekommt eine, Nele keine weitere
    await sende(`/api/tasks/${a.id}`, { assignee_user_id: mitglied.id }, 'PUT')
    expect((await meldungen()).map((m) => [m.user_id, m.kind])).toEqual([[kamera.id, 'aufgabe_zugewiesen'], [mitglied.id, 'aufgabe_zugewiesen']])
    // Abgeschaltet: nichts
    await db.all("INSERT INTO notification_settings (user_id, kind, in_app) VALUES (?, 'aufgabe_zugewiesen', false)", [kamera.id])
    await sende(`/api/tasks/${a.id}`, { assignee_crew_id: nele }, 'PUT')
    expect(await meldungen()).toHaveLength(2)
    // Die Kontoauskunft nennt die Meldung
    const auskunft = await (await fetch(`${basis}/api/auth/me/export`, { headers: { Authorization: `Bearer ${kamera.token}` } })).json() as any
    expect(auskunft.notifications).toEqual([expect.objectContaining({ kind: 'aufgabe_zugewiesen', project_id: p, path: `/projects/${p}/aufgaben?aufgabe=${a.id}` })])
  })

  it('erinnert am Tag vor der Frist einmal, auch bei Frist am Drehtag, nicht an Erledigtes', async () => {
    const { erinnereAnFristen, tagDanach } = await import('../lib/aufgabenMeldung')
    const { heuteISO } = await import('../lib/datum')
    const { p, kamera, nele, amara, meldungen } = await aufbauen('AU7 Erinnerung')
    const morgen = tagDanach(heuteISO())
    const uebermorgen = tagDanach(morgen)
    const tag = await neu('INSERT INTO shoot_days (project_id, day_number, date) VALUES (?, 4, ?)', [p, tagDanach(tagDanach(uebermorgen))])
    const aufgabe = (titel: string, crew: number, datum: string | null, status = 'offen', drehtag: number | null = null, abstand: number | null = null) =>
      neu(`INSERT INTO project_tasks (project_id, title, assignee_crew_id, due_date, status, shoot_day_id, due_offset_days)
           VALUES (?, ?, ?, ?, ?, ?, ?)`, [p, titel, crew, datum, status, drehtag, abstand])
    const faellig = await aufgabe('Drehgenehmigung nachreichen', nele, morgen)
    const amDrehtag = await aufgabe('Polizeibegleitung anfragen', nele, null, 'in_arbeit', tag, 3)
    await aufgabe('Schon erledigt', nele, morgen, 'erledigt')
    await aufgabe('Erst übermorgen', nele, uebermorgen)
    await aufgabe('Ohne Konto', amara, morgen)

    await erinnereAnFristen()
    const erste = await meldungen('aufgabe_frist')
    expect(erste.map((m) => [m.user_id, m.path]).sort()).toEqual([
      [kamera.id, `/projects/${p}/aufgaben?aufgabe=${faellig}`],
      [kamera.id, `/projects/${p}/aufgaben?aufgabe=${amDrehtag}`],
    ].sort())
    expect(erste.find((m) => m.path.endsWith(`=${faellig}`))).toMatchObject({
      title: 'Frist morgen: Drehgenehmigung nachreichen',
      body: `„Drehgenehmigung nachreichen“ in AU7 Erinnerung ist morgen fällig (${morgen.slice(8, 10)}.${morgen.slice(5, 7)}.${morgen.slice(0, 4)}).`,
    })
    // Ein zweiter Lauf am selben Tag (Neustart des Servers): keine zweite
    await erinnereAnFristen()
    expect(await meldungen('aufgabe_frist')).toHaveLength(2)
  })
})

describe('Radarmeldungen mit Code, Datum und Sprache (Dashboard-Plan, AP DA3)', () => {
  it('jede Meldung trägt Code, Werte und Datum; der Tag einer 2. Unit kommt als Kürzel; vergangen an der Tagesgrenze', async () => {
    const { ladeKonflikte } = await import('../lib/konflikteProjekt')
    const { KONFLIKT_CODES } = await import('../lib/konflikte')
    const p = (await db.run('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['DA3 Radar', nutzerId])).id
    await db.run("INSERT INTO units (project_id, name, is_main) VALUES (?, 'Haupteinheit', true)", [p])
    const zweite = (await db.run("INSERT INTO units (project_id, name, short, is_main) VALUES (?, '2nd Unit', '2U', false)", [p])).id
    // Zwei leere Tage (einer der 2. Unit), einer ohne Datum, eine Szene ohne Tag, ein Motiv ohne Adresse
    const leer = (await db.run("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 1, '2027-03-10', 'Geplant')", [p])).id
    const zweiU = (await db.run("INSERT INTO shoot_days (project_id, day_number, date, status, unit_id) VALUES (?, 1, '2027-03-12', 'Geplant', ?)", [p, zweite])).id
    const ohne = (await db.run("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 2, '', 'Geplant')", [p])).id
    await db.run("INSERT INTO scenes (project_id, scene_number, title) VALUES (?, '1', 'Hafen')", [p])
    await db.run("INSERT INTO locations (project_id, name) VALUES (?, 'Deich')", [p])

    const radar = (await hole(`/api/projects/${p}/conflicts`, tokenInhaber)).daten as any[]
    expect(radar.map((m) => m.code).sort()).toEqual(['drehtag_leer', 'drehtag_leer', 'drehtag_leer', 'keine_kalkulation', 'motiv_ohne_adresse', 'szenen_nicht_eingeplant', 'szenen_ohne_figuren', 'szenen_ohne_motiv'])
    for (const m of radar) {
      expect(KONFLIKT_CODES).toContain(m.code)
      expect(typeof m.werte).toBe('object')
      expect(m.datum === null || /^\d{4}-\d{2}-\d{2}$/.test(m.datum)).toBe(true)
      expect(typeof m.vergangen).toBe('boolean')
    }
    const tag = (id: number) => radar.find((m) => m.drehtag_id === id)
    // Der deutsche Satz bleibt für Protokoll und ältere Clients
    expect(tag(leer)).toMatchObject({ datum: '2027-03-10', werte: { tag: { nr: 1, unit: null }, datum: '2027-03-10' }, message: 'Drehtag 1 (10.03.2027) enthält keine Szenen' })
    expect(tag(zweiU)).toMatchObject({ datum: '2027-03-12', werte: { tag: { nr: 1, unit: '2U' } }, message: '2U Tag 1 (12.03.2027) enthält keine Szenen' })
    expect(tag(ohne)).toMatchObject({ datum: null, vergangen: false, message: 'Drehtag 2 (ohne Datum) enthält keine Szenen' })
    expect(radar.find((m) => m.code === 'szenen_nicht_eingeplant')).toMatchObject({ datum: null, drehtag_id: null, werte: { n: 1, szenen: [{ nummer: '1', titel: 'Hafen' }] } })

    // Am Drehtag zählt die Meldung noch, am Tag danach ist sie vergangen; ohne Datum nie
    const am = async (heute: string) => ladeKonflikte(db, p, { ohneGagen: false, heute })
    expect((await am('2027-03-10')).find((m) => m.drehtag_id === leer)!.vergangen).toBe(false)
    expect((await am('2027-03-11')).find((m) => m.drehtag_id === leer)!.vergangen).toBe(true)
    expect((await am('2027-03-11')).find((m) => m.drehtag_id === zweiU)!.vergangen).toBe(false)
    expect((await am('2030-01-01')).filter((m) => m.datum === null).every((m) => m.vergangen === false)).toBe(true)
    // Ohne Gagen keine Kalkulation (lib/gagenschutz.ts), wie über die Route
    expect((await ladeKonflikte(db, p, { ohneGagen: true, heute: '2027-03-01' })).some((m) => m.code === 'keine_kalkulation')).toBe(false)
  })
})

describe('Offene Punkte aus einer Quelle (Dashboard-Plan, AP DA4)', () => {
  /**
   * Ein Projekt mit je einem Fall, der einen Code auslöst, und einem, der ihn
   * knapp nicht auslöst. Feste Daten um H; die Grenzen prüft ein anderes
   * "heute", nicht eine zweite Datenlage.
   */
  const H = '2027-05-10'
  async function aufbau() {
    const ein = async (sql: string, werte: any[]) => Number((await db.run(sql, werte)).id)
    const p = await ein('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['DA4 Offene Punkte', nutzerId])
    const tag = (nr: number, date: string, status = 'Geplant') =>
      ein('INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, ?, ?, ?)', [p, nr, date, status])
    const vorbei = await tag(1, '2027-05-07')              // ohne Bericht
    const ungeklaert = await tag(2, '2027-05-08')          // Bericht, Status Geplant
    const abgedreht = await tag(3, '2027-05-08', 'Abgedreht')
    await tag(4, '2027-05-09', 'Reserve')                  // zählt nie
    const naechster = await tag(5, '2027-05-12')           // ohne Dispo
    for (const t of [ungeklaert, abgedreht]) await db.run('INSERT INTO daily_reports (shoot_day_id, date) VALUES (?, ?)', [t, '2027-05-08'])

    const motiv = await ein('INSERT INTO locations (project_id, name, permit_required) VALUES (?, ?, true)', [p, 'Hafen'])
    const motivMitGenehmigung = await ein('INSERT INTO locations (project_id, name) VALUES (?, ?)', [p, 'Deich'])
    const szene = (nr: string, shot = 'offen', omitted = false, location: number | null = null) =>
      ein('INSERT INTO scenes (project_id, scene_number, title, eighths, shot_status, omitted, location_id) VALUES (?, ?, ?, 8, ?, ?, ?)', [p, nr, `SZENE ${nr}`, shot, omitted, location])
    const plane = (t: number, s: number) => db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [t, s])
    await plane(vorbei, await szene('1', 'abgedreht'))
    await plane(vorbei, await szene('2'))                  // liegen geblieben
    await szene('3')                                       // nicht eingeplant
    await szene('4', 'offen', true)                        // entfallen: nirgends
    const kuenftig = await szene('5', 'offen', false, motiv)
    await plane(naechster, kuenftig)
    const kapitaenin = await ein('INSERT INTO characters (project_id, name) VALUES (?, ?)', [p, 'KAPITÄNIN'])
    const lotse = await ein('INSERT INTO characters (project_id, name) VALUES (?, ?)', [p, 'LOTSE'])
    for (const c of [kapitaenin, lotse]) await db.run('INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?)', [kuenftig, c])
    await db.run('INSERT INTO "cast" (project_id, character_id, actor_name) VALUES (?, ?, ?)', [p, lotse, 'Ben Lotse'])

    const kamera = await ein("INSERT INTO crew (project_id, name, department) VALUES (?, 'Kim Kamera', 'Kamera')", [p])
    const ton = await ein("INSERT INTO crew (project_id, name, department) VALUES (?, 'Tom Ton', 'Ton')", [p])
    const zettel = (t: number, crew: number, status: string) =>
      db.run("INSERT INTO timesheets (project_id, shoot_day_id, person_type, person_id, status) VALUES (?, ?, 'crew', ?, ?)", [p, t, crew, status])
    await zettel(vorbei, kamera, 'erfasst')
    await zettel(vorbei, ton, 'erfasst')
    await zettel(naechster, kamera, 'erfasst')             // Tag noch nicht vorbei
    await zettel(ungeklaert, kamera, 'geprueft')
    await zettel(abgedreht, ton, 'freigegeben')

    const aufgabe = (titel: string, frist: string, felder: Record<string, unknown> = {}) =>
      ein(`INSERT INTO project_tasks (project_id, title, due_date, status, department, assignee_crew_id, assignee_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [p, titel, frist, felder.status ?? 'offen', felder.department ?? '', felder.crew ?? null, felder.konto ?? null])
    await aufgabe('Objektive prüfen', '2027-05-17', { crew: kamera })   // H + 7
    await aufgabe('Später', '2027-05-18', { crew: kamera })             // H + 8
    await aufgabe('Angeln besorgen', '2027-05-09', { crew: ton })       // überfällig
    await aufgabe('Erledigt', '2027-05-09', { status: 'erledigt' })
    await aufgabe('Funkstrecken', '2027-05-10', { department: 'Ton' })  // ohne Person: Abteilung

    const vertrag = (titel: string, verschickt: string) =>
      db.run("INSERT INTO contracts (project_id, person_type, person_id, kind, title, body, status, token, sent_at) VALUES (?, 'crew', 0, 'crew', ?, '', 'versendet', ?, ?)",
        [p, titel, `da4-${p}-${titel}`, `${verschickt}T10:00:00+02:00`])
    await vertrag('Fünf Tage', '2027-05-05')
    await vertrag('Vier Tage', '2027-05-06')
    await vertrag('Vierzehn Tage', '2027-04-26')

    await db.run("INSERT INTO \"cast\" (project_id, actor_name, birthdate, permit_granted) VALUES (?, 'Mia', '2012-05-11', false)", [p])  // 14
    await db.run("INSERT INTO extras (project_id, name, birthdate, permit_granted) VALUES (?, 'Ole', '2012-05-10', false)", [p])          // 15

    const anfrage = (verschickt: string, frist: string | null) =>
      db.run("INSERT INTO casting_requests (project_id, status, sent_at, deadline) VALUES (?, 'versendet', ?, ?)", [p, `${verschickt}T10:00:00+02:00`, frist])
    await anfrage('2027-05-03', null)          // sieben Tage
    await anfrage('2027-05-04', null)          // sechs
    await anfrage('2027-05-09', '2027-05-09')  // Frist vorbei

    const nachweis = (titel: string, bis: string) =>
      db.run("INSERT INTO project_files (project_id, kind, filename, content, title, valid_until) VALUES (?, 'genehmigung', 'n.pdf', decode('00', 'hex'), ?, ?)", [p, titel, bis])
    await nachweis('Abgelaufen', '2027-05-09')
    await nachweis('Dreißig Tage', '2027-06-09')
    await nachweis('Einunddreißig', '2027-06-10')
    await db.run("INSERT INTO permits (project_id, location_id, title, status, valid_until) VALUES (?, ?, 'Deichgenehmigung', 'liegt vor', '2027-06-09')", [p, motivMitGenehmigung])

    const plan = await ein('INSERT INTO financing_plan_versions (project_id) VALUES (?)', [p])
    const geldgeber = await ein("INSERT INTO financing_entries (financing_version_id, source) VALUES (?, 'FFA')", [plan])
    await db.run("INSERT INTO financing_installments (entry_id, label, due_on, amount_cents) VALUES (?, 'Drehbeginn', '2027-05-09', 400000)", [geldgeber])
    await db.run("INSERT INTO financing_installments (entry_id, label, due_on, amount_cents) VALUES (?, 'Heute', '2027-05-10', 100000)", [geldgeber])

    await db.run("INSERT INTO email_outbox (project_id, subject, recipient_email, purpose, status) VALUES (?, 'Dispo', 'a@demo.test', 'dispo', 'fehlgeschlagen')", [p])
    await db.run("INSERT INTO email_outbox (project_id, subject, recipient_email, purpose, status) VALUES (?, 'Dispo', 'b@demo.test', 'dispo', 'versendet')", [p])
    await db.run("INSERT INTO insurances (project_id, ins_type, end_date) VALUES (?, 'Filmversicherung', '2027-05-11')", [p])
    await db.run("INSERT INTO insurances (project_id, ins_type, end_date) VALUES (?, 'Haftpflicht', '2027-05-12')", [p])
    for (const [status, frist] of [['versendet', '2027-05-09'], ['versendet', '2027-05-10'], ['abgenommen', '2027-05-01']]) {
      await db.run('INSERT INTO reviews (project_id, recipient_name, status, deadline) VALUES (?, ?, ?, ?)', [p, 'Sender', status, frist])
    }
    for (const [status, frist] of [['In Arbeit', '2027-05-09'], ['Finalisiert', '2027-05-01'], ['Offen', '2027-05-10']]) {
      await db.run('INSERT INTO vfx_shots (project_id, shot_number, status, deadline) VALUES (?, ?, ?, ?)', [p, `V${frist}`, status, frist])
    }
    for (const [status, ende] of [['In Arbeit', '2027-05-09'], ['Abgeschlossen', '2027-05-01'], ['Ausstehend', '2027-05-10']]) {
      await db.run('INSERT INTO post_phases (project_id, phase, status, end_date) VALUES (?, ?, ?, ?)', [p, `Phase ${status}`, status, ende])
    }

    // Ein zweites Projekt: Dispo morgen, einer von zwei hat bestätigt
    const p2 = await ein('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['DA4 Dispo', nutzerId])
    const morgen = await ein("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 1, '2027-05-11', 'Geplant')", [p2])
    const dispo = await ein('INSERT INTO call_sheets (shoot_day_id) VALUES (?)', [morgen])
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, confirmed_at) VALUES (?, 'crew', 1, NOW()), (?, 'crew', 2, NULL)", [dispo, dispo])
    return { p, p2, vorbei, ungeklaert, naechster, morgen, kamera, ton }
  }

  it('je Code ein Fall, der ihn auslöst, und einer, der ihn knapp nicht auslöst', async () => {
    const { offenePunkte, PUNKT_CODES } = await import('../lib/offenePunkte')
    const a = await aufbau()
    const am = (heute: string, mehr: Record<string, unknown> = {}) =>
      offenePunkte(db, { projektIds: [a.p, a.p2], heute, ohneGagen: false, rolle: 'producer', ...mehr })
    // Regen am nächsten Drehtag (AP DA10): Außenszene, Motiv mit Postleitzahl
    // (25881), Vorhersage im Zwischenspeicher; die Punkte fragen nie nach außen
    await db.run("UPDATE scenes SET int_ext = 'EXT' WHERE project_id = ? AND scene_number = '5'", [a.p])
    await db.run("UPDATE locations SET zip = '25881' WHERE project_id = ? AND name = 'Hafen'", [a.p])
    const regen = (prozent: number) => JSON.stringify([{ timestamp: '2027-05-12T12:00:00+02:00', temperature: 14, precipitation: 1,
      precipitation_probability: prozent, wind_gust_speed: 30, condition: 'rain', icon: 'rain' }])
    await db.all("INSERT INTO wetter_vorhersagen (lat_r, lng_r, datum, daten) VALUES (54.36, 8.70, '2027-05-12', ?::jsonb) RETURNING datum", [regen(80)])
    const punkte = await am(H)
    const von = (code: string) => punkte.filter((x) => x.code === code)

    // Jeder Code kommt vor
    expect([...new Set(punkte.map((x) => x.code))].sort()).toEqual([...PUNKT_CODES].sort())

    expect(von('wetter_aussen')).toMatchObject([{ stufe: 'sofort', datum: '2027-05-12', werte: { tag: { nr: 5, unit: null }, drehtag_id: a.naechster, regen: 80, n: 1, c: 0 }, pfad: `/projects/${a.p}/tagesdispo/${a.naechster}` }])
    expect((await am('2027-05-09')).find((x) => x.code === 'wetter_aussen')?.stufe).toBe('sofort')
    expect((await am('2027-05-08')).some((x) => x.code === 'wetter_aussen')).toBe(false)   // vier Tage vorher
    await db.all("UPDATE wetter_vorhersagen SET daten = ?::jsonb WHERE datum = '2027-05-12' AND lat_r = 54.36 AND lng_r = 8.70", [regen(59)])
    expect((await am(H)).some((x) => x.code === 'wetter_aussen')).toBe(false)
    await db.all("DELETE FROM wetter_vorhersagen WHERE datum = '2027-05-12' AND lat_r = 54.36 AND lng_r = 8.70")

    expect(von('bericht_fehlt')).toMatchObject([{ stufe: 'bald', datum: '2027-05-07', werte: { tag: { nr: 1, unit: null }, drehtag_id: a.vorbei, tage: 3 }, pfad: `/projects/${a.p}/tagesbericht?tag=${a.vorbei}` }])
    expect((await am('2027-05-09')).find((x) => x.code === 'bericht_fehlt')?.stufe).toBe('sofort')
    expect((await am('2027-05-07')).some((x) => x.code === 'bericht_fehlt')).toBe(false)
    expect(von('tag_ungeklaert')).toMatchObject([{ stufe: 'bald', werte: { drehtag_id: a.ungeklaert } }])

    expect(von('dispo_fehlt')).toMatchObject([{ stufe: 'sofort', datum: '2027-05-12', werte: { drehtag_id: a.naechster, tage: 2, angelegt: false }, pfad: `/projects/${a.p}/tagesdispo/${a.naechster}` }])
    expect((await am('2027-05-09')).some((x) => x.code === 'dispo_fehlt')).toBe(false)
    expect(von('dispo_unbestaetigt')).toMatchObject([{ projekt_id: a.p2, werte: { drehtag_id: a.morgen, a: 1, b: 2, tage: 1 } }])
    expect((await am('2027-05-09')).some((x) => x.code === 'dispo_unbestaetigt' || (x.code === 'dispo_fehlt' && x.projekt_id === a.p2))).toBe(false)

    expect(von('rolle_unbesetzt')).toMatchObject([{ stufe: 'sofort', werte: { rolle: 'KAPITÄNIN', tage: 2, drehtag_id: a.naechster } }])
    expect((await am('2027-04-21')).find((x) => x.code === 'rolle_unbesetzt')).toMatchObject({ stufe: 'bald', werte: { tage: 21 } })
    expect((await am('2027-04-20')).some((x) => x.code === 'rolle_unbesetzt')).toBe(false)

    expect(von('liegen_geblieben')).toMatchObject([{ stufe: 'bald', werte: { n: 1, szenen: ['2'] } }])
    expect(von('nicht_eingeplant')).toMatchObject([{ stufe: 'bald', werte: { n: 1, szenen: ['3'] }, pfad: `/projects/${a.p}/staebchenplan` }])

    expect(von('zettel_pruefen')).toMatchObject([{ werte: { drehtag_id: a.vorbei, n: 2 }, pfad: `/projects/${a.p}/timesheets?tag=${a.vorbei}` }])
    expect(von('zettel_freigeben')).toMatchObject([{ werte: { drehtag_id: a.ungeklaert, n: 1 } }])

    expect(von('aufgabe').map((x) => [x.werte.titel, x.stufe])).toEqual([
      ['Angeln besorgen', 'sofort'], ['Funkstrecken', 'bald'], ['Objektive prüfen', 'bald'],
    ])
    expect(von('aufgabe').find((x) => x.werte.titel === 'Objektive prüfen')?.werte).toMatchObject({ zustaendig: 'Kim Kamera', tage: 7 })

    expect(von('vertrag_offen').map((x) => [x.werte.titel, x.stufe, x.werte.tage])).toEqual([['Vierzehn Tage', 'sofort', 14], ['Fünf Tage', 'bald', 5]])
    expect(von('bewilligung')).toMatchObject([{ stufe: 'sofort', werte: { name: 'Mia', komparserie: false, alter: 14, tage: null }, datum: null }])
    expect(von('casting').map((x) => [x.stufe, x.werte.tage])).toEqual([['sofort', 1], ['bald', 7]])
    expect(von('nachweis').map((x) => [x.werte.titel, x.stufe])).toEqual([['Abgelaufen', 'sofort'], ['Dreißig Tage', 'bald']])
    expect(von('genehmigung').map((x) => [x.werte.art, x.werte.motiv, x.stufe])).toEqual([['fehlt', 'Hafen', 'bald'], ['laeuft_ab', 'Deich', 'bald']])
    expect((await am('2027-05-12')).find((x) => x.code === 'genehmigung' && x.werte.art === 'fehlt')?.stufe).toBe('sofort')
    expect((await am('2027-04-27')).some((x) => x.code === 'genehmigung' && x.werte.art === 'fehlt')).toBe(false)
    expect((await am('2027-04-28')).some((x) => x.code === 'genehmigung' && x.werte.art === 'fehlt')).toBe(true)
    expect(von('rate')).toMatchObject([{ stufe: 'sofort', datum: '2027-05-09', werte: { geldgeber: 'FFA', label: 'Drehbeginn', tage: 1, betrag_cents: 400000 } }])
    expect(von('mail')).toMatchObject([{ werte: { n: 1 }, pfad: `/projects/${a.p}/email` }])
    expect(von('versicherung')).toMatchObject([{ stufe: 'bald', werte: { art: 'Filmversicherung', bis: '2027-05-11', letzter_drehtag: '2027-05-12' } }])
    expect(von('abnahme')).toMatchObject([{ stufe: 'sofort', datum: '2027-05-09', werte: { tage: 1 } }])
    expect(von('vfx')).toMatchObject([{ stufe: 'sofort', werte: { n: 1 }, datum: '2027-05-09' }])
    expect(von('postphase')).toMatchObject([{ stufe: 'sofort', werte: { phase: 'Phase In Arbeit', tage: 1 } }])

    // Sofort vor bald, darin nach Datum
    const stufen = punkte.map((x) => x.stufe)
    expect(stufen.indexOf('bald')).toBeGreaterThan(stufen.lastIndexOf('sofort'))

    // Die Sätze des Clients finden ihre Werte: jeder Platzhalter ist ein Wert des Punkts oder sein Datum
    const { offenePunkteT } = await import('../../../client/src/lib/texte/OffenePunkte')
    const fehlend: string[] = []
    for (const x of punkte) {
      const eintrag = (offenePunkteT as any)[x.code]
      const text = x.code === 'genehmigung' && x.werte.art === 'laeuft_ab' ? eintrag.laeuftAb : eintrag.text
      for (const name of [...String(text.de).matchAll(/\{(\w+)\}/g)].map((m) => m[1])) {
        if (name !== 'datum' && !(name in x.werte)) fehlend.push(`${x.code}: ${name}`)
      }
    }
    expect(fehlend).toEqual([])
  })

  it('Rollen: Regie ohne Geld und Verträge, Abteilung nur Eigenes, Nur-lesen nichts; ohne Gagen kein Betrag', async () => {
    const { offenePunkte } = await import('../lib/offenePunkte')
    const a = await aufbau()
    const als = (rolle: string, mehr: Record<string, unknown> = {}) =>
      offenePunkte(db, { projektIds: [a.p], heute: H, ohneGagen: rolle !== 'producer', rolle, ...mehr })
    const codes = (liste: any[]) => [...new Set(liste.map((x) => x.code))].sort()

    const regie = await als('director', { konto: { userId: nutzerId, crew: [a.kamera] } })
    for (const geld of ['rate', 'vertrag_offen', 'versicherung', 'zettel_freigeben', 'zettel_pruefen']) expect(codes(regie)).not.toContain(geld)
    expect(codes(regie)).toContain('dispo_fehlt')
    expect(regie.filter((x) => x.code === 'aufgabe').map((x) => x.werte.titel)).toEqual(['Objektive prüfen'])

    const abteilung = await als('dept_head', { abteilungen: ['Ton'], konto: { userId: nutzerId, crew: [a.ton] } })
    expect(codes(abteilung)).toEqual(['aufgabe', 'zettel_pruefen'])
    expect(abteilung.filter((x) => x.code === 'aufgabe').map((x) => x.werte.titel)).toEqual(['Angeln besorgen', 'Funkstrecken'])
    expect(abteilung.find((x) => x.code === 'zettel_pruefen')?.werte.n).toBe(1)
    // Ohne Stabeintrag keine Abteilung: nichts Eigenes
    expect(await als('dept_head', { abteilungen: [], konto: { userId: nutzerId, crew: [] } })).toEqual([])

    expect(await als('read_only')).toEqual([])
    expect(await als('admin').then(codes)).toContain('rate')

    // Ohne Gagen bleibt die Rate (für Rollen ohne Filter, wie den Abschluss), aber ohne Betrag
    const ohne = await offenePunkte(db, { projektIds: [a.p], heute: H, ohneGagen: true, rolle: null, nur: ['rate'] })
    expect(ohne.map((x) => x.code)).toEqual(['rate'])
    expect(ohne[0].werte).not.toHaveProperty('betrag_cents')
  })

  it('eine Abfrage je Quelle, nicht je Projekt', async () => {
    const { offenePunkte } = await import('../lib/offenePunkte')
    const eins = await aufbau()
    const zwei = await aufbau()
    const zaehle = async (projektIds: number[]) => {
      let n = 0
      const zaehlend = { all: (sql: string, werte?: any[]) => { n++; return db.all(sql, werte) } }
      await offenePunkte(zaehlend, { projektIds, heute: H, ohneGagen: false, rolle: null })
      return n
    }
    expect(await zaehle([eins.p, eins.p2, zwei.p, zwei.p2])).toBe(await zaehle([eins.p]))
  })

  it('Abschluss zählt Kinder und Raten aus derselben Quelle; "Was anliegt" lässt Abgeschlossenes weg', async () => {
    const firma = Number((await db.run("INSERT INTO companies (name, owner_id) VALUES ('DA4 GmbH', ?)", [nutzerId])).id)
    const laufend = Number((await db.run('INSERT INTO projects (title, owner_id, company_id) VALUES (?, ?, ?)', ['DA4 Laufend', nutzerId, firma])).id)
    const fertig = Number((await db.run('INSERT INTO projects (title, owner_id, company_id, archived) VALUES (?, ?, ?, 1)', ['DA4 Fertig', nutzerId, firma])).id)
    for (const p of [laufend, fertig]) {
      await db.run("INSERT INTO extras (project_id, name, birthdate, permit_granted) VALUES (?, 'Kind', CURRENT_DATE - INTERVAL '9 years', false)", [p])
      const plan = Number((await db.run('INSERT INTO financing_plan_versions (project_id) VALUES (?)', [p])).id)
      const eintrag = Number((await db.run("INSERT INTO financing_entries (financing_version_id, source) VALUES (?, 'Land')", [plan])).id)
      await db.run("INSERT INTO financing_installments (entry_id, label, due_on, amount_cents) VALUES (?, 'Rate', CURRENT_DATE - 3, 250000)", [eintrag])
    }
    const abschluss = (await hole(`/api/projects/${fertig}/abschluss`, tokenInhaber)).daten
    const zeile = (s: string) => abschluss.punkte.find((x: any) => x.schluessel === s)
    expect(zeile('bewilligungen')).toMatchObject({ anzahl: 1, blockiert: true })
    expect(zeile('raten')).toMatchObject({ anzahl: 1, blockiert: true })
    expect(zeile('raten').text).toMatch(/^2\.500,00\s€ fällig und noch nicht eingegangen\./)
    const zu = await hole(`/api/projects/${fertig}/abschluss`, tokenInhaber, { method: 'POST', body: JSON.stringify({}) })
    expect(zu.status).toBe(400)

    const anliegen = (await hole(`/api/companies/${firma}/anliegen`, tokenInhaber)).daten.punkte as any[]
    // Kinder aus beiden Projekten, wie vorher; Raten nur aus dem laufenden
    expect(anliegen.filter((x) => x.art === 'bewilligung')).toHaveLength(2)
    const raten = anliegen.filter((x) => x.art === 'rate')
    expect(raten).toHaveLength(1)
    expect(raten[0].text).toMatch(/^2\.500,00\s€ \(Rate\), seit 3 Tagen fällig\. DA4 Laufend\.$/)
  })
})

describe('Route des Dashboards (Dashboard-Plan, AP DA5)', () => {
  const ein = async (sql: string, werte: any[]) => Number((await db.run(sql, werte)).id)
  let plus: (n: number) => string
  beforeAll(async () => {
    const { heuteISO } = await import('../lib/datum')
    const { plusTage } = await import('../lib/board')
    plus = (n: number) => plusTage(heuteISO(), n)
  })

  async function konto(name: string, email: string) {
    const { signToken } = await import('../middleware/auth')
    const id = await ein("INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, 'user')", [email, name])
    return { id, token: signToken({ id, email, name, role: 'user' }) }
  }

  /**
   * Ein Projekt im Dreh: ein gedrehter Tag vor drei Tagen, morgen ein Tag der
   * Haupteinheit und einer der 2. Unit, danach `weitere` Tage. Jeder Tag mit
   * Szene, Dispo und einem Eintrag - damit die Zahl der Abfragen an der Zahl
   * der Tage hängen müsste, wenn sie es täte.
   */
  async function projektImDreh(weitere = 3) {
    const p = await ein("INSERT INTO projects (title, owner_id, length_minutes) VALUES (?, ?, 100)", [`DA5 ${weitere}`, nutzerId])
    await db.run("INSERT INTO units (project_id, name, is_main, sort_order) VALUES (?, 'Haupteinheit', true, 0)", [p])
    const zweite = await ein("INSERT INTO units (project_id, name, short, is_main, sort_order) VALUES (?, '2. Unit', '2U', false, 1)", [p])
    // Westerhever: Koordinaten aus dem Plan (öffentlich), das andere Motiv ohne
    const mitPunkt = await ein("INSERT INTO locations (project_id, name, lat, lng) VALUES (?, 'Leuchtturm', 54.3727, 8.6402)", [p])
    const ohnePunkt = await ein("INSERT INTO locations (project_id, name) VALUES (?, 'Hafen')", [p])
    const fremd = await ein("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Tom Ton', 'Ton', 'tom@example.com')", [p])
    const tagMit = async (nr: number, datum: string, status: string, unit: number | null, motiv: number) => {
      const t = await ein('INSERT INTO shoot_days (project_id, day_number, date, status, unit_id) VALUES (?, ?, ?, ?, ?)', [p, nr, datum, status, unit])
      const s = await ein("INSERT INTO scenes (project_id, scene_number, title, int_ext, eighths, location_id) VALUES (?, ?, 'SZENE', 'EXT', 8, ?)", [p, `${nr}${unit ? 'U' : ''}`, motiv])
      await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [t, s])
      return t
    }
    const gedreht = await tagMit(1, plus(-3), 'Abgedreht', null, mitPunkt)
    await db.run('INSERT INTO daily_reports (shoot_day_id, date, pages_shot) VALUES (?, ?, 8)', [gedreht, plus(-3)])
    const morgen = await tagMit(2, plus(1), 'Geplant', null, mitPunkt)
    const morgen2U = await tagMit(1, plus(1), 'Geplant', zweite, ohnePunkt)
    const dispo = await ein('INSERT INTO call_sheets (shoot_day_id, general_call, location_id) VALUES (?, 420, ?)', [morgen, mitPunkt])
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time) VALUES (?, 'crew', ?, 450)", [dispo, fremd])
    for (let i = 0; i < weitere; i++) {
      const t = await tagMit(3 + i, plus(2 + i), 'Geplant', null, ohnePunkt)
      const d = await ein('INSERT INTO call_sheets (shoot_day_id, general_call) VALUES (?, 400)', [t])
      await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time) VALUES (?, 'crew', ?, 400)", [d, fremd])
    }
    return { p, morgen, morgen2U, dispo, mitPunkt }
  }

  it('jede Rolle bekommt die Blöcke ihrer Kacheln, Geld nur die Produktion, fremdes Konto nichts', async () => {
    const { p } = await projektImDreh()
    const rollen: Record<string, { id: number; token: string }> = {}
    for (const r of ['producer', 'director', 'dept_head', 'read_only']) {
      rollen[r] = await konto(`DA5 ${r}`, `da5-${r}-${p}@example.com`)
      await db.run('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)', [p, rollen[r].id, r])
    }
    const bloecke = ['tag', 'vorschau', 'drehstand', 'zutun', 'vorbereitung', 'post', 'termine', 'abteilung', 'neues']
    for (const [r, { token }] of Object.entries(rollen)) {
      const a = await hole(`/api/projects/${p}/dashboard`, token)
      expect(a.status, r).toBe(200)
      expect(a.daten.phase, r).toBe('dreh')
      expect(a.daten.rolle, r).toBe(r)
      // Im Dreh gibt es alle Blöcke; "Deine Abteilung" nicht für Nur-lesen
      const da = bloecke.filter((b) => a.daten[b] !== null)
      expect(da, r).toEqual(r === 'read_only' ? bloecke.filter((b) => b !== 'abteilung') : bloecke)
      for (const b of da) expect(a.daten[b]?.fehler, `${r} ${b}`).toBeUndefined()
      // Unterhalb der Produktion kein Feld mit einem Betrag
      if (r !== 'producer') expect(JSON.stringify(a.daten), r).not.toMatch(/cents/)
      const geld = await hole(`/api/projects/${p}/dashboard/geld`, token)
      expect(geld.status, r).toBe(r === 'producer' ? 200 : 403)
    }
    expect((await hole(`/api/projects/${p}/dashboard/geld`, tokenInhaber)).status).toBe(200)
    expect((await hole(`/api/projects/${p}/dashboard`, tokenFremd)).status).toBe(403)
    expect((await hole(`/api/projects/${p}/dashboard/geld`, tokenFremd)).status).toBe(403)
  })

  it('zwei Units am selben Tag, eigene Zeiten nur für das eigene Konto, Sonne nur mit Koordinaten', async () => {
    const { p, morgen, morgen2U, dispo } = await projektImDreh()
    const kamera = await konto('Kim Kamera', `kim-${p}@example.com`)
    const leser = await konto('Lea Leser', `lea-${p}@example.com`)
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'dept_head')", [p, kamera.id])
    await db.run("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'read_only')", [p, leser.id])
    const kim = await ein("INSERT INTO crew (project_id, name, department, email) VALUES (?, 'Kim Kamera', 'Kamera', ?)", [p, `KIM-${p}@example.com`])
    await db.run("INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time, pickup_time) VALUES (?, 'crew', ?, 420, 375)", [dispo, kim])

    const alsKamera = (await hole(`/api/projects/${p}/dashboard`, kamera.token)).daten
    expect(alsKamera.ich).toMatchObject({ crew: [kim], abteilungen: ['Kamera'], namen: ['Kim Kamera'] })
    const tag = alsKamera.tag
    expect(tag.datum).toBe(plus(1))
    // Beide Units am selben Datum, die Haupteinheit zuerst, jede mit ihrer Unit
    expect(tag.tage.map((t: any) => [t.id, t.unit.haupt, t.unit.kuerzel])).toEqual([[morgen, true, null], [morgen2U, false, '2U']])
    expect(tag.tage[0].meine).toEqual([{ art: 'crew', call: 420, abholung: 375, maske: null, kostuem: null, am_set: null, schluss: null, bestaetigt: false }])
    expect(tag.tage[1].meine).toEqual([])
    // Motiv mit Koordinaten: Sonne aus dem Motiv; ohne: keine (nicht München)
    expect(tag.tage[0].sonne).toMatchObject({ quelle: 'motiv' })
    expect(tag.tage[0].sonne.auf).toMatch(/^\d{2}:\d{2}$/)
    expect(tag.tage[1].sonne).toBeNull()
    expect(tag.tage[1].dispo).toBeNull()
    // Die Abteilung liest ihre Zeilen der Dispo
    expect(alsKamera.abteilung.zuordnung.Kamera).toEqual(['KAMERA'])

    // Ein Konto ohne Eintrag im Stab bekommt keine fremden Zeiten
    const alsLeser = (await hole(`/api/projects/${p}/dashboard`, leser.token)).daten
    expect(alsLeser.ich).toEqual({ crew: [], cast: [], abteilungen: [], namen: [] })
    expect(alsLeser.tag.tage.flatMap((t: any) => t.meine)).toEqual([])
    // Die Namen der eigenen Personen kommen auch aus der Besetzung
    const lea = await ein('INSERT INTO "cast" (project_id, actor_name, email) VALUES (?, ?, ?)', [p, 'Lea Leser', `lea-${p}@example.com`])
    expect((await hole(`/api/projects/${p}/dashboard`, leser.token)).daten.ich).toEqual({ crew: [], cast: [lea], abteilungen: [], namen: ['Lea Leser'] })
  })

  it('im Abschluss: kein Tag, Postproduktion mit den blockierenden Punkten des Abschlusses', async () => {
    const { p } = await projektImDreh()
    await db.run("UPDATE projects SET status = 'Abgeschlossen' WHERE id = ?", [p])
    await db.run("INSERT INTO reviews (project_id, recipient_name, status) VALUES (?, 'Sender', 'versendet')", [p])
    const a = (await hole(`/api/projects/${p}/dashboard`, tokenInhaber)).daten
    expect(a.phase).toBe('abschluss')
    expect([a.tag, a.vorschau, a.vorbereitung, a.termine, a.abteilung, a.neues]).toEqual([null, null, null, null, null, null])
    // Nur Schlüssel, Anzahl und Pfad - keine deutschen Sätze aus dem Server
    expect(a.post.abschluss).toContainEqual({ schluessel: expect.any(String), anzahl: 1, pfad: `/projects/${p}/abnahme` })
    for (const x of a.post.abschluss) expect(Object.keys(x).sort()).toEqual(['anzahl', 'pfad', 'schluessel'])
  })

  it('gleich viele Abfragen bei 5 und bei 45 Drehtagen', async () => {
    const modul = await import('../db')
    const zaehle = async (pfad: string) => {
      const echtesAll = modul.db.all.bind(modul.db)
      const echtesGet = modul.db.get.bind(modul.db)
      let abfragen = 0
      ;(modul.db as any).all = (...args: any[]) => { abfragen++; return (echtesAll as any)(...args) }
      ;(modul.db as any).get = (...args: any[]) => { abfragen++; return (echtesGet as any)(...args) }
      try { expect((await hole(pfad, tokenInhaber)).status).toBe(200) } finally {
        ;(modul.db as any).all = echtesAll
        ;(modul.db as any).get = echtesGet
      }
      return abfragen
    }
    const klein = await projektImDreh(2)
    const gross = await projektImDreh(42)
    expect((await db.get('SELECT COUNT(*)::int AS n FROM shoot_days WHERE project_id = ?', [gross.p])).n).toBe(45)
    // Der erste Aufruf füllt einen Zwischenspeicher (gemessen: 126, danach 125
    // für 5 und für 45 Tage) - erst danach zählen
    await zaehle(`/api/projects/${klein.p}/dashboard`)
    await zaehle(`/api/projects/${klein.p}/dashboard/geld`)
    const bei5 = await zaehle(`/api/projects/${klein.p}/dashboard`)
    // Der Zähler sieht die Abfragen der Route (sonst prüfte der Vergleich nichts)
    expect(bei5).toBeGreaterThan(20)
    expect(await zaehle(`/api/projects/${gross.p}/dashboard`)).toBe(bei5)
    expect(await zaehle(`/api/projects/${gross.p}/dashboard/geld`)).toBe(await zaehle(`/api/projects/${klein.p}/dashboard/geld`))
  })
})

describe('Sprünge an die richtige Stelle (Dashboard-Plan, AP DA9)', () => {
  const ein = async (sql: string, werte: any[]) => Number((await db.run(sql, werte)).id)
  const sende = (pfad: string, koerper: any = {}, methode = 'POST') =>
    hole(pfad, tokenInhaber, { method: methode, body: JSON.stringify(koerper) })

  it('Muster-Link nur mit http oder https, leer löscht ihn, ohne das Feld bleibt er', async () => {
    const p = await ein("INSERT INTO projects (title, owner_id) VALUES ('DA9 Muster', ?)", [nutzerId])
    const t = await ein("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 1, '2027-03-01', 'Geplant')", [p])
    const url = `/api/shoot-days/${t}/daily-report`
    for (const falsch of ['javascript:alert(1)', 'ftp://muster.example/1', 'vimeo.com/123', 'https://a b']) {
      const r = await sende(url, { dailies_url: falsch })
      expect(r.status, falsch).toBe(400)
      expect(r.fehler, falsch).toBe('Der Muster-Link braucht http:// oder https://')
    }
    // Die abgelehnten Versuche haben keinen Bericht angelegt
    expect((await hole(url, tokenInhaber)).daten).toBeNull()
    expect((await sende(url, { dailies_url: ' https://vimeo.com/123 ' })).daten.dailies_url).toBe('https://vimeo.com/123')
    expect((await sende(url, { notes: 'Wind' })).daten.dailies_url).toBe('https://vimeo.com/123')
    const bericht = (await hole(url, tokenInhaber)).daten
    expect((await sende(`/api/daily-reports/${bericht.id}`, { ...bericht, dailies_url: 'data:text/html,x' }, 'PUT')).status).toBe(400)
    expect((await sende(`/api/daily-reports/${bericht.id}`, { ...bericht, dailies_url: 'http://muster.example/tag1' }, 'PUT')).daten.dailies_url).toBe('http://muster.example/tag1')
    expect((await sende(url, { dailies_url: '' })).daten.dailies_url).toBeNull()
  })

  it('das Dashboard nennt den jüngsten Muster-Link eines Tages bis heute, nie einen ungültigen', async () => {
    const { heuteISO } = await import('../lib/datum')
    const { plusTage } = await import('../lib/board')
    const plus = (n: number) => plusTage(heuteISO(), n)
    const p = await ein("INSERT INTO projects (title, owner_id) VALUES ('DA9 Dashboard', ?)", [nutzerId])
    const tag = (nr: number, n: number) => ein("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, ?, ?, 'Geplant')", [p, nr, plus(n)])
    const bericht = (t: number, n: number, link: string) =>
      db.run('INSERT INTO daily_reports (shoot_day_id, date, dailies_url) VALUES (?, ?, ?)', [t, plus(n), link])
    const t1 = await tag(1, -3)
    const t2 = await tag(2, -1)
    const t3 = await tag(3, 1)
    await bericht(t1, -3, 'https://muster.example/1')
    // Eine eingespielte Sicherung könnte so etwas bringen; die Route prüft nochmals
    await bericht(t2, -1, 'javascript:alert(1)')
    await bericht(t3, 1, 'https://muster.example/3')
    const a = await hole(`/api/projects/${p}/dashboard`, tokenInhaber)
    expect(a.status).toBe(200)
    expect(a.daten.tag.muster).toMatchObject({ url: 'https://muster.example/1', tag: { id: t1, nr: 1, datum: plus(-3) } })

    await db.run('UPDATE daily_reports SET dailies_url = ? WHERE shoot_day_id = ?', ['https://muster.example/2', t2])
    expect((await hole(`/api/projects/${p}/dashboard`, tokenInhaber)).daten.tag.muster.tag.id).toBe(t2)
  })
})

describe('Wettervorhersage (AP DA10)', () => {
  /** Ein Tag mit Motiv in einem eigenen Projekt der Inhaberin; Datum relativ zu heute */
  async function tagMit(abstand: number, motiv: Record<string, unknown> | null) {
    const { heuteISO } = await import('../lib/datum')
    const { plusTage } = await import('../lib/board')
    const ein = async (sql: string, werte: any[]) => Number((await db.run(sql, werte)).id)
    const p = await ein('INSERT INTO projects (title, owner_id) VALUES (?, ?)', ['DA10 Wetter', nutzerId])
    const datum = plusTage(heuteISO(), abstand)
    const t = await ein("INSERT INTO shoot_days (project_id, day_number, date, status) VALUES (?, 1, ?, 'Geplant')", [p, datum])
    if (motiv) {
      const m = await ein('INSERT INTO locations (project_id, name, city, zip, country, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [p, 'Leuchtturmwärterhaus', motiv.city ?? '', motiv.zip ?? '', motiv.country ?? 'Deutschland', motiv.lat ?? null, motiv.lng ?? null])
      const s = await ein("INSERT INTO scenes (project_id, scene_number, title, int_ext, location_id) VALUES (?, '1', 'DEICH', 'EXT', ?)", [p, m])
      await db.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id) VALUES (?, ?)', [t, s])
    }
    return { p, t, datum, heute: heuteISO() }
  }
  /** 24 Stunden wie von Bright Sky; ohne Einstellungen dreht das Projekt von 08:00 bis 20:00 */
  const stunden = (datum: string, regen: number) => Array.from({ length: 24 }, (_, i) => ({
    timestamp: `${datum}T${String(i).padStart(2, '0')}:00:00+01:00`,
    temperature: 4 + i / 4, precipitation: 0, precipitation_probability: regen, wind_gust_speed: 25, condition: 'dry', icon: 'cloudy',
  }))

  it('der Zwischenspeicher fragt erst nach drei Stunden wieder, ein Ausfall liefert den alten Stand mit seiner Zeit', async () => {
    const { wetterDerTage } = await import('../services/wetter')
    const { t, datum, heute } = await tagMit(2, { lat: 47.1111, lng: 8.1111 })
    const adressen: string[] = []
    let regen = 30
    const abruf = (async (url: string) => {
      adressen.push(String(url))
      return new Response(JSON.stringify({ weather: stunden(datum, regen), sources: [] }), { status: 200 })
    }) as unknown as typeof fetch
    const ausfall = (async () => { throw new Error('abgeklemmt') }) as unknown as typeof fetch

    const erst = (await wetterDerTage(db, [t], heute, { abruf })).get(t)!
    expect(erst).toMatchObject({ grund: null, ort: 'Leuchtturmwärterhaus', punkt: { lat: 47.11, lng: 8.11, quelle: 'motiv' }, werte: { regen: 30, min: 6, max: 9 } })
    // Nur zwei gerundete Zahlen und ein Datum, kein Name, kein Projekt
    expect(adressen).toEqual([`https://api.brightsky.dev/weather?lat=47.11&lon=8.11&date=${datum}&tz=Europe%2FBerlin`])

    regen = 90
    expect((await wetterDerTage(db, [t], heute, { abruf })).get(t)!.werte!.regen).toBe(30)
    expect(adressen).toHaveLength(1)

    await db.all("UPDATE wetter_vorhersagen SET abgerufen = NOW() - INTERVAL '4 hours' WHERE lat_r = 47.11 AND lng_r = 8.11")
    expect((await wetterDerTage(db, [t], heute, { abruf })).get(t)!.werte!.regen).toBe(90)
    expect(adressen).toHaveLength(2)

    const alt = (await db.all("UPDATE wetter_vorhersagen SET abgerufen = NOW() - INTERVAL '5 hours' WHERE lat_r = 47.11 AND lng_r = 8.11 RETURNING abgerufen"))[0].abgerufen
    const weg = (await wetterDerTage(db, [t], heute, { abruf: ausfall })).get(t)!
    expect(weg).toMatchObject({ grund: 'nicht_erreichbar', werte: { regen: 90 } })
    expect(weg.stand).toBe(new Date(alt).toISOString())
    // Nur aus dem Speicher: nie nach außen
    expect((await wetterDerTage(db, [t], heute, { abruf: ausfall, nurSpeicher: true })).get(t)!.grund).toBeNull()
    await db.all('DELETE FROM wetter_vorhersagen WHERE lat_r = 47.11 AND lng_r = 8.11')
  })

  it('ohne Ort, zu weit weg und vergangen fragen nicht nach außen und nennen den Grund', async () => {
    const { wetterDerTage } = await import('../services/wetter')
    const nie = (async () => { throw new Error('darf nicht gefragt werden') }) as unknown as typeof fetch
    const ohne = await tagMit(1, { city: 'Nirgendwo' })
    expect((await wetterDerTage(db, [ohne.t], ohne.heute, { abruf: nie })).get(ohne.t)!.grund).toBe('kein_ort')
    const weit = await tagMit(10, { zip: '25881', city: 'Westerhever' })
    expect((await wetterDerTage(db, [weit.t], weit.heute, { abruf: nie })).get(weit.t)).toMatchObject({ grund: 'zu_weit_weg', ort: 'Westerhever', punkt: { quelle: 'plz' } })
    const vorbei = await tagMit(-1, { zip: '25881' })
    expect((await wetterDerTage(db, [vorbei.t], vorbei.heute, { abruf: nie })).get(vorbei.t)!.grund).toBe('vergangen')
  })

  it('die Route: Mitglieder bekommen den Stand aus dem Speicher, Fremde 403', async () => {
    const { t, datum } = await tagMit(1, { zip: '25881', city: 'Westerhever' })
    // Frisch im Speicher: Die Route fragt nicht nach außen (kein Test geht ins Netz)
    await db.all("INSERT INTO wetter_vorhersagen (lat_r, lng_r, datum, daten) VALUES (54.36, 8.70, ?, ?::jsonb) RETURNING datum",
      [datum, JSON.stringify(stunden(datum, 70))])
    const antwort = await hole(`/api/shoot-days/${t}/wetter`, tokenInhaber)
    expect(antwort.status).toBe(200)
    expect(antwort.daten).toMatchObject({ drehtag_id: t, datum, ort: 'Westerhever', punkt: { lat: 54.36, lng: 8.7, quelle: 'plz' }, grund: null, werte: { regen: 70 } })
    expect(typeof antwort.daten.stand).toBe('string')
    expect((await hole(`/api/shoot-days/${t}/wetter`, tokenFremd)).status).toBe(403)
    await db.all('DELETE FROM wetter_vorhersagen WHERE lat_r = 54.36 AND lng_r = 8.70 AND datum = ?', [datum])
  })
})
