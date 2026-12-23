import 'express-async-errors'
import { assertSecrets } from './config/secrets'
import express from 'express'
import cors from 'cors'
import compression from 'compression'
import path from 'path'
import fs from 'fs'
import { initDatabase, pool } from './db'
import { starteVersandSchleife } from './lib/mailversand'
import { raeumeMailanhaengeAuf } from './lib/mailaufbewahrung'
import { raeumeVerwaisteProjekteAuf } from './lib/kontoloeschung'
import einstellungenRouter from './routes/einstellungen'
import { raeumeAuf as raeumePapierkorbAuf } from './lib/papierkorb'
import { erinnereAnFristen } from './lib/aufgabenMeldung'
import { ueberlastKontext } from './lib/ueberlast'
import { passwortPoolBeenden } from './lib/passwort'
import { pdfBrowserSchliessen, pdfBrowserVorwaermen, pdfBrowserZustand } from './routes/pdf'
import { optionalAuth } from './middleware/auth'
import { projectWriteGuard, requireMember } from './middleware/projectAuth'
import { gagenschutz } from './lib/gagenschutz'
import { papierkorbWaechter } from './middleware/papierkorbWaechter'
import { pruefeIdParameter, pruefePfadform, saeubereKoerper, uebersetzeDatenbankfehler } from './middleware/eingabe'
import { meldungenUebersetzen } from './middleware/sprache'
import { schutzkoepfe, anmeldeBremse, apiGrenze, registrierGrenze, teuerGrenze } from './middleware/haertung'

// Route imports
import projectsRouter from './routes/projects'
import scenesRouter from './routes/scenes'
import charactersRouter from './routes/characters'
import crewRouter from './routes/crew'
import locationsRouter from './routes/locations'
import permitsRouter from './routes/permits'
import drehplanRouter from './routes/drehplan'
import unitsRouter from './routes/units'
import fahrdispoRouter from './routes/fahrdispo'
import callsheetsRouter from './routes/callsheets'
import dailyreportsRouter from './routes/dailyreports'
import shotsRouter from './routes/shots'
import budgetRouter from './routes/budget'
import equipmentRouter from './routes/equipment'
import searchRouter from './routes/search'
import conflictsRouter from './routes/conflicts'
import dashboardRouter from './routes/dashboard'
import calendarRouter from './routes/calendar'
import pdfRouter from './routes/pdf'
import authRouter from './routes/auth'
import auditRouter, { aenderungenProtokollieren } from './routes/audit'
import stickyNotesRouter from './routes/stickyNotes'
import vehiclesRouter from './routes/vehicles'
import extrasRouter from './routes/extras'
import cameraPresetsRouter from './routes/cameraPresets'
import backupRouter from './routes/backup'
import guestTokensRouter from './routes/guestTokens'
import invitesRouter from './routes/invites'
import screenplayRouter from './routes/screenplay'
import adminRouter from './routes/admin'
import vfxRouter from './routes/vfx'
import postplanRouter from './routes/postplan'
import musicCuesRouter from './routes/musicCues'
import insurancesRouter from './routes/insurances'
import activityFeedRouter from './routes/activityFeed'
import sceneCommentsRouter from './routes/sceneComments'
import equipmentCalendarRouter from './routes/equipmentCalendar'
import moodboardRouter from './routes/moodboard'
import blackoutDatesRouter from './routes/blackoutDates'
import scriptSidesRouter from './routes/scriptSides'
import aiBreakdownRouter from './routes/aiBreakdown'
import optimizationSuggestionsRouter from './routes/optimizationSuggestions'
import checkinRouter from './routes/checkin'
import timesheetsRouter from './routes/timesheets'
import cateringRouter from './routes/catering'
import continuityRouter from './routes/continuity'
import doodRouter from './routes/dood'
import sunRouter from './routes/sun'
import wetterRouter from './routes/wetter'
import emailRoutesRouter from './routes/emailRoutes'
import companiesRouter from './routes/companies'
import invoicesRouter from './routes/invoices'
import mahnwesenRouter from './routes/mahnwesen'
import buchhaltungRouter from './routes/buchhaltung'
import angeboteRouter from './routes/angebote'
import vertraegeRouter from './routes/vertraege'
import auswertungenRouter from './routes/auswertungen'
import agenturenRouter from './routes/agenturen'
import anliegenRouter from './routes/anliegen'
import reiseRouter from './routes/reise'
import dateienRouter from './routes/dateien'
import abnahmeRouter from './routes/abnahme'
import abschlussRouter from './routes/abschluss'
import datenschutzRouter from './routes/datenschutz'
import umweltRouter from './routes/umweltdaten'
import papierkorbRouter from './routes/papierkorb'
import tabellenRouter from './routes/tabellen'
import pushRouter from './routes/push'
import confirmationRouter from './routes/confirmation'
import icalRouter from './routes/ical'
import cameraReportsRouter from './routes/cameraReports'
import payrollRouter from './routes/payroll'
import locationReleaseRouter from './routes/locationRelease'
import aiSchedulingRouter from './routes/aiScheduling'
import foerderantragRouter from './routes/foerderantrag'
import morningBriefRouter from './routes/morningBrief'
import feedbackRouter from './routes/feedback'
import tasksRouter from './routes/tasks'
import creatorRouter from './routes/creator'
import youtubeRouter from './routes/youtube'
import floorplansRouter from './routes/floorplans'
import expensesRouter from './routes/expenses'
import contactsExportRouter from './routes/contactsExport'

const app = express()
const PORT = Number(process.env.PORT) || 3001
const isProd = process.env.NODE_ENV === 'production'

// Set to true once initDatabase() succeeds - guards all API routes
let dbReady = false

// In dev allow Vite dev server; in prod same-origin (no CORS needed)
if (!isProd) {
  app.use(cors({ origin: ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175'], credentials: true }))
}
// Schutzköpfe vor allem anderen, damit sie auch auf Fehler- und
// Dateiantworten liegen.
app.use(schutzkoepfe(isProd))

// Hinter dem Proxy von Railway/Render: sonst sieht der Server für jeden
// Nutzer dieselbe Proxy-Adresse, und die Anmeldebremse träfe alle
// gemeinsam. Anzahl der vertrauten Proxy-Stufen per TRUST_PROXY.
if (isProd) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1)

// gzip für JSON und HTML. Eine Shotlist der Großproduktion schrumpft von
// 258 KB auf rund 25 KB - am Set über Mobilfunk der Unterschied zwischen
// sofort und zäh. PDFs und Bilder sind schon komprimiert und bleiben außen vor.
app.use(compression({ threshold: 1024 }))

app.use(express.json({ limit: '50mb' }))
app.use(express.urlencoded({ extended: true, limit: '50mb' }))

// Nullbytes raus, Zahlen ausserhalb der Spaltenreichweite abweisen -
// bevor irgendetwas davon die Datenbank erreicht.
app.use(saeubereKoerper)

// Scheitert eine Abfrage am vollen Verbindungspool, wird aus dem 500 der
// Route ein 503 mit Retry-After (siehe lib/ueberlast.ts).
app.use('/api', ueberlastKontext)

// Apply optional auth globally so req.user is populated when token is present
app.use(optionalAuth)

// Fehlermeldungen in der Sprache der Oberfläche (Kopf X-Sprache)
app.use('/api', meldungenUebersetzen)

// Mengenbremsen (nach optionalAuth, damit nach Konto gezählt wird)
app.use('/api', apiGrenze)
app.post('/api/auth/register', registrierGrenze)
app.post(['/api/scenes/:sceneId/ai-breakdown', '/api/projects/:pid/drehplan/ai-optimize',
  '/api/projects/:pid/email/send', '/api/projects/:pid/email/test'], teuerGrenze)

// Muss vor jedem Wächter stehen, der den Pfad liest (siehe pruefePfadform)
app.use('/api', pruefePfadform)

// Project-level role enforcement (runs after optionalAuth so req.user is set)
app.use('/api', projectWriteGuard)
// Jede erfolgreiche Änderung im Projekt landet im Audit-Log
app.use('/api', aenderungenProtokollieren)

// Leseschutz für alles unter /api/projects/:projectId/
//
// Warum das hier steht und nicht in den einzelnen Routern: projectWriteGuard
// lässt GET bewusst durch. Geschützt waren Leserouten bisher nur dadurch,
// dass rund zwanzig ANDERE Router ein router.use('/projects/:projectId',
// requireMember) tragen und früher eingebunden werden - Express führt deren
// Middleware über den Pfad-Präfix mit aus. Payroll, DOOD, Continuity und
// Förderantrag haben selbst keine Prüfung und hingen allein daran.
//
// Das hat gehalten, war aber nicht beabsichtigt: eine geänderte
// Einbindungsreihenfolge oder eine entfernte Zeile in einem fremden Router
// hätte Gagen öffentlich gemacht. Hier steht die Regel jetzt ausdrücklich.
//
// Routen über eine Kind-Id (/shoot-days/7/...) deckt dieser Präfix NICHT ab.
// Die brauchen weiterhin requireMemberVia an der Route selbst.
// Erst prüfen, ob die Kennung überhaupt eine sein kann. Sonst landet
// "abc" als NaN in der Abfrage und Postgres antwortet statt uns.
app.use('/api/projects/:projectId', pruefeIdParameter)
app.use('/api/projects/:projectId', requireMember)

// Gagen und Kalkulation nur für die Produktion (lib/gagenschutz.ts). Nach den
// Rechteprüfungen, damit die Rolle schon aufgelöst ist.
app.use('/api', gagenschutz)

// Vor dem Löschen sichern. Steht nach den Rechteprüfungen - wer nicht
// löschen darf, legt auch nichts in den Papierkorb.
app.use('/api', papierkorbWaechter)

// Serve uploads
//
// Nur noch für Altbestand: Neue Dateien liegen in der Datenbank
// (`project_files`), weil das Dateisystem beim Hoster flüchtig ist - siehe
// lib/dateien.ts.
const uploadsDir = path.join(__dirname, '../uploads')
app.use('/uploads', express.static(uploadsDir))
// Ein fehlendes Bild soll als fehlendes Bild erkennbar sein. Ohne diese Zeile
// fällt die Anfrage auf die SPA durch und liefert HTML mit Status 200 - im
// Browser steht dann ein kaputtes Bild ohne jeden Hinweis.
app.use('/uploads', (req, res) => {
  res.status(404).json({
    data: null,
    error: 'Diese Datei gibt es nicht mehr. Dateien aus der Zeit vor der '
      + 'Umstellung auf die Datenbankablage haben einen Deploy nicht überlebt.',
  })
})

// In production: serve the built Vite frontend
if (isProd) {
  const distPath = path.join(__dirname, '../../client/dist')
  if (fs.existsSync(distPath)) {
    // Hashed assets: long-term cache (1 year)
    app.use('/assets', express.static(path.join(distPath, 'assets'), {
      maxAge: '1y',
      immutable: true,
    }))
    // index.html: never cache (ensures fresh chunk references after deploy)
    // Nicht für /api: sonst prüft jede API-Anfrage erst per Dateisystem,
    // ob es eine gleichnamige Datei gibt (im Profil unter Last sichtbar).
    const statisch = express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
        }
      }
    })
    app.use((req, res, next) => (req.path.startsWith('/api/') ? next() : statisch(req, res, next)))
  }
}

// Digital Asset Links für die Android-App im Play Store (Trusted Web
// Activity). Google prüft darüber, dass App und Domain zusammengehören -
// ohne die Datei zeigt die App eine Browser-Adressleiste. Werte per
// Umgebung, siehe docs/playstore.md.
app.get('/.well-known/assetlinks.json', (_req, res) => {
  const paket = process.env.TWA_PACKAGE_NAME?.trim()
  const fingerabdruecke = (process.env.TWA_SHA256_FINGERPRINTS ?? '').split(',').map(f => f.trim()).filter(Boolean)
  if (!paket || fingerabdruecke.length === 0) return res.json([])
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: paket, sha256_cert_fingerprints: fingerabdruecke },
  }])
})

// Public health check - always responds, used by Railway
// testversion: Kennzeichnung für die Testphase vor dem Launch (CUTSHEET_TESTVERSION=1)
const testversion = /^(1|true|ja)$/i.test(process.env.CUTSHEET_TESTVERSION ?? '')
app.get('/api/health', (_req, res) => res.json({ ok: true, db: dbReady, testversion }))

/**
 * Bereitschaft - im Gegensatz zu /api/health eine ehrliche Antwort.
 *
 * `/api/health` muss während des Hochfahrens 200 liefern, sonst bricht der
 * Hoster den Start ab. Genau deshalb taugt es nicht zur Überwachung: Es
 * meldete auch dann Erfolg, wenn die Datenbank weg war. `/api/ready` prüft
 * die Verbindung wirklich und antwortet mit 503, wenn etwas fehlt.
 */
app.get('/api/ready', async (_req, res) => {
  const beginn = Date.now()
  let datenbank = false
  let fehler = ''
  try {
    const { pool } = await import('./db')
    await pool.query('SELECT 1')
    datenbank = true
  } catch (e: any) {
    fehler = String(e?.message || e).slice(0, 200)
  }
  const bereit = dbReady && datenbank
  return res.status(bereit ? 200 : 503).json({
    data: {
      bereit,
      datenbank,
      start_abgeschlossen: dbReady,
      antwortzeit_ms: Date.now() - beginn,
      mailserver: !!process.env.SMTP_HOST,
      // Chromium wird beim Start vorgewärmt. Steht hier `warm: false`, wartet
      // der nächste Export auf den Browserstart - rund 30 Sekunden.
      pdf: pdfBrowserZustand(),
      testversion,
    },
    error: bereit ? null : (fehler || 'Die Anwendung ist noch nicht bereit'),
  })
})

// Block all other API routes until DB is initialized
app.use('/api', (req, res, next) => {
  if (dbReady) return next()
  res.status(503).json({ data: null, error: 'Server startet noch - bitte kurz warten und erneut versuchen.' })
})

// Mount routes
app.use('/api/projects', projectsRouter)
app.use('/api', scenesRouter)
app.use('/api', einstellungenRouter)
app.use('/api', charactersRouter)
app.use('/api', crewRouter)
app.use('/api', locationsRouter)
// Drehgenehmigungen am Motiv (AP C3)
app.use('/api', permitsRouter)
app.use('/api', drehplanRouter)
// Units und parallele Drehtage (AP C2)
app.use('/api', unitsRouter)
// Fahrdispo, Zeiten verschieben, Übersicht der Dispos (AP E7)
app.use('/api', fahrdispoRouter)
app.use('/api', callsheetsRouter)
app.use('/api', dailyreportsRouter)
app.use('/api', shotsRouter)
app.use('/api', budgetRouter)
app.use('/api', equipmentRouter)
app.use('/api', searchRouter)
app.use('/api', conflictsRouter)
// Dashboard: eine Antwort für alle Kacheln, Geld getrennt (Dashboard-Plan, AP DA5)
app.use('/api', dashboardRouter)
app.use('/api', calendarRouter)
app.use('/api', pdfRouter)
// Fünf Fehlversuche je Adresse und E-Mail, dann fünfzehn Minuten Pause.
// Vorher waren zehn falsche Passwörter in vier Sekunden möglich.
app.use('/api/auth', anmeldeBremse)
app.use('/api/auth', authRouter)
app.use('/api', auditRouter)
app.use('/api', stickyNotesRouter)
app.use('/api', vehiclesRouter)
app.use('/api', extrasRouter)
app.use('/api', cameraPresetsRouter)
app.use('/api', backupRouter)
app.use('/api', guestTokensRouter)
app.use('/api', invitesRouter)
app.use('/api', screenplayRouter)
app.use('/api/admin', adminRouter)
app.use('/api', vfxRouter)
app.use('/api', postplanRouter)
app.use('/api', musicCuesRouter)
app.use('/api', insurancesRouter)
app.use('/api', activityFeedRouter)
app.use('/api', sceneCommentsRouter)
app.use('/api', equipmentCalendarRouter)
app.use('/api', moodboardRouter)
app.use('/api', blackoutDatesRouter)
app.use('/api', scriptSidesRouter)
app.use('/api', aiBreakdownRouter)
app.use('/api', optimizationSuggestionsRouter)
app.use('/api', checkinRouter)
app.use('/api', timesheetsRouter)
app.use('/api', cateringRouter)
app.use('/api', continuityRouter)
app.use('/api', doodRouter)
app.use('/api', sunRouter)
app.use('/api', wetterRouter)
app.use('/api', emailRoutesRouter)
app.use('/api', companiesRouter)
app.use('/api', invoicesRouter)
app.use('/api', mahnwesenRouter)
app.use('/api', buchhaltungRouter)
app.use('/api', angeboteRouter)
app.use('/api', vertraegeRouter)
app.use('/api', auswertungenRouter)
app.use('/api', agenturenRouter)
app.use('/api', anliegenRouter)
app.use('/api', reiseRouter)
app.use('/api', dateienRouter)
app.use('/api', abnahmeRouter)
app.use('/api', abschlussRouter)
app.use('/api', datenschutzRouter)
app.use('/api', umweltRouter)
app.use('/api', papierkorbRouter)
app.use('/api', tabellenRouter)
app.use('/api', pushRouter)
app.use('/api', confirmationRouter)
app.use('/api', icalRouter)
app.use('/api', cameraReportsRouter)
app.use('/api', payrollRouter)
app.use('/api', locationReleaseRouter)
app.use('/api', aiSchedulingRouter)
app.use('/api', foerderantragRouter)
app.use('/api', morningBriefRouter)
app.use('/api', feedbackRouter)
app.use('/api', tasksRouter)
app.use('/api', creatorRouter)
app.use('/api', youtubeRouter)
app.use('/api', floorplansRouter)
app.use('/api', expensesRouter)
app.use('/api', contactsExportRouter)

// Unbekannter API-Pfad: 404 als JSON. Muss VOR dem SPA-Rückfall stehen,
// sonst beantwortet der jeden Tippfehler mit einer HTML-Seite und HTTP 200.
app.use('/api', (req, res) => {
  res.status(404).json({ data: null, error: `Unbekannter Endpunkt: ${req.method} /api${req.path}` })
})

// In production: serve index.html for all non-API routes (SPA fallback)
if (isProd) {
  const distPath = path.join(__dirname, '../../client/dist')
  app.get('*', (req, res) => {
    const indexPath = path.join(distPath, 'index.html')
    if (fs.existsSync(indexPath)) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
      res.sendFile(indexPath)
    } else {
      res.status(404).send('Frontend build not found. Run `npm run build` first.')
    }
  })
}

// Letzte Instanz. Uebersetzt bekannte Datenbankfehler in klare Sätze und
// hält die Postgres-Rohmeldung (Spaltentypen, Kodierungen) im Log statt in
// der Antwort.
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.status && err.status < 500) {
    return res.status(err.status).json({ data: null, error: err.message || 'Fehler' })
  }
  return uebersetzeDatenbankfehler(err, req, res, next)
})

// Initialize DB and start server
async function main() {
  // Geheimnisse prüfen, bevor irgendetwas Tokens ausstellt
  assertSecrets()

  // Start HTTP server FIRST so /api/health responds immediately.
  // Railway marks the deploy as healthy before DB is ready - this prevents
  // the health-check timeout when PG is still booting alongside the app.
  const server = await new Promise<import('http').Server>((resolve) => {
    const s = app.listen(PORT, () => {
      console.log(`[Server] CutSheet läuft auf http://localhost:${PORT}`)
      resolve(s)
    })
  })
  httpServer = server
  // Keep-Alive länger als der Proxy davor (meist 60 s), sonst schließt
  // Node Verbindungen, die der Proxy noch für offen hält - sporadische 502.
  server.keepAliveTimeout = 65_000
  server.headersTimeout = 66_000

  if (!process.env.DATABASE_URL) {
    console.warn('[DB] WARNUNG: DATABASE_URL nicht gesetzt - bitte PostgreSQL-Addon in Railway hinzufügen')
  }

  // Retry DB init - Railway may start app before PG plugin is ready
  const MAX_RETRIES = 10
  const RETRY_DELAY_MS = 3000
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      await initDatabase()
      dbReady = true
      console.log('[DB] Datenbankverbindung hergestellt')
      // Der Postausgang läuft erst, wenn die Datenbank steht - vorher gibt es
      // nichts abzuarbeiten, und jeder Versuch wäre nur ein Fehler im Log.
      starteVersandSchleife()
      // Beim Start und danach täglich: Vorher nur beim Start - ein Server, der
      // wochenlang ohne Deploy lief, hielt Anhänge und Papierkorb über ihre
      // Frist hinaus.
      const aufraeumen = () => {
        raeumeMailanhaengeAuf().catch(fehler =>
          console.warn('[Mail] Anhänge konnten nicht aufgeräumt werden:', fehler?.message || fehler))
        raeumePapierkorbAuf().catch(fehler =>
          console.warn('[Papierkorb] konnte nicht aufgeräumt werden:', fehler?.message || fehler))
        raeumeVerwaisteProjekteAuf().catch(fehler =>
          console.warn('[Konten] Projekte gelöschter Konten konnten nicht aufgeräumt werden:', fehler?.message || fehler))
      }
      aufraeumen()
      setInterval(aufraeumen, 24 * 60 * 60 * 1000).unref()
      // Erinnerung am Tag vor der Frist einer Aufgabe (Aufgaben-Plan AU7):
      // im selben Takt; doppelt erinnert wird nicht (lib/aufgabenMeldung.ts).
      const erinnern = () => {
        erinnereAnFristen()
          .then(n => { if (n > 0) console.log(`[Aufgaben] ${n} Erinnerung(en) an Fristen`) })
          .catch(fehler => console.warn('[Aufgaben] Erinnerungen an Fristen nicht verschickt:', fehler?.message || fehler))
      }
      erinnern()
      setInterval(erinnern, 24 * 60 * 60 * 1000).unref()
      // Chromium im Hintergrund hochfahren: Das erste PDF nach einem Neustart
      // brauchte sonst 37 Sekunden statt vier.
      pdfBrowserVorwaermen()
      return
    } catch (err: any) {
      if (attempt === MAX_RETRIES) {
        console.error(`[FATAL] Datenbankverbindung nach ${MAX_RETRIES} Versuchen fehlgeschlagen:`, err.message)
        server.close()
        process.exit(1)
      }
      console.warn(`[DB] Verbindungsversuch ${attempt}/${MAX_RETRIES} fehlgeschlagen - nächster in ${RETRY_DELAY_MS / 1000}s`)
      await new Promise(r => setTimeout(r, RETRY_DELAY_MS))
    }
  }
}

// Geordnet herunterfahren: bei einem Deploy schickt die Plattform SIGTERM.
// Laufende Anfragen dürfen fertig werden, neue nimmt der Server nicht mehr
// an; danach Datenbank, Passwort-Worker und PDF-Browser schließen. Nach
// zehn Sekunden ist trotzdem Schluss.
let httpServer: import('http').Server | null = null
let faehrtHerunter = false
async function herunterfahren(signal: string) {
  if (faehrtHerunter) return
  faehrtHerunter = true
  console.log(`[Server] ${signal} empfangen - fahre herunter`)
  setTimeout(() => process.exit(0), 10_000).unref()
  await new Promise<void>(r => (httpServer ? httpServer.close(() => r()) : r()))
  await Promise.allSettled([pool.end(), passwortPoolBeenden(), pdfBrowserSchliessen()])
  process.exit(0)
}
process.on('SIGTERM', () => { void herunterfahren('SIGTERM') })
process.on('SIGINT',  () => { void herunterfahren('SIGINT') })

// Ein vergessener Promise-Fehler soll protokolliert werden, nicht den ganzen
// Server für alle Nutzer beenden.
process.on('unhandledRejection', (grund: any) => {
  console.error('[Unbehandelt] Promise abgelehnt:', grund?.message ?? grund)
})

main()

