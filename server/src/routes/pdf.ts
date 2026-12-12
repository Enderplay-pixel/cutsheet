import { dateiname } from '../lib/dateiname'
import { fassungsName } from '../lib/fassungen'
import { fahrtenDerDispo, mitfahrendeNamen } from './fahrdispo'
import { TEIL_SPALTEN } from '../lib/board'
import { coverSetsFuer, offeneCoverSets } from '../lib/coverSets'
import { effektiveUnit, stabDerUnit } from '../lib/units'
import { Router, Request, Response } from 'express'
import { resolveAccent } from '../lib/pdfFonts'
import { db } from '../db'
import { drehortDesTages } from '../lib/dispo'
import { ueberlastMarkieren } from '../lib/ueberlast'
import { requireMember, getUserProjectRole } from '../middleware/projectAuth'
import { renderCallSheetHtml } from '../lib/callSheetLayout'
import { renderShotlistHtml, groupShots, type GroupMode } from '../lib/shotlist'
import {
  renderDocument, table, stats, section, definitions, badge, paragraph, hint,
  fmtMoney, fmtTime, fmtDuration, fmtDate, fmtDateLong, fmtEighths,
  FOOT_LEFT, FOOT_RIGHT, type Column,
} from '../lib/documentLayout'
import {
  layoutScreenplay,
  renderScreenplayHtml,
  buildTitlePage,
  buildTextPage,
  PAPER,
  type PaperName,
  type SceneInput,
} from '../lib/screenplayFormat'
import { dauer, nettoDrehzeit } from '../lib/drehzeit'
import { mitUeberschrift } from '../lib/szenenUeberschrift'
import { dateiIdAus } from '../lib/dateien'
import { kalkulationsAufbau } from '../lib/kalkulationsAufbau'
import { fassungenVergleichen, VERGLEICH_ART } from '../lib/kalkulation'
import { istRaster, type Raster } from '../lib/cashflow'
import { ladeCashflow } from '../lib/cashflowProjekt'
import { koepfeLaden, kopfNamen } from '../lib/koepfe'

const router = Router()

const fsMod = require('fs')
const pathMod = require('path')

const fileExists = (p: string) => { try { return fsMod.existsSync(p) } catch { return false } }

/**
 * Sucht ein von puppeteer heruntergeladenes Chrome in einem Cache-Verzeichnis.
 * Aufbau: <cache>/chrome/<plattform-version>/chrome-<plattform>/chrome[.exe]
 * Die Version steht im Ordnernamen, deshalb wird gescannt statt geraten.
 */
export function findInPuppeteerCache(cacheDir: string): string | undefined {
  const root = pathMod.join(cacheDir, 'chrome')
  if (!fileExists(root)) return undefined

  let builds: string[]
  try { builds = fsMod.readdirSync(root).sort().reverse() } catch { return undefined }

  const binaries = ['chrome', 'chrome.exe', 'chrome-headless-shell', 'chrome-headless-shell.exe']
  for (const build of builds) {
    const buildDir = pathMod.join(root, build)
    let inner: string[]
    try { inner = fsMod.readdirSync(buildDir) } catch { continue }
    for (const dir of inner) {
      for (const bin of binaries) {
        const candidate = pathMod.join(buildDir, dir, bin)
        if (fileExists(candidate)) return candidate
      }
    }
  }
  return undefined
}

/**
 * Findet ein startbares Chromium. Bewusst mehrstufig, damit der PDF-Export in
 * jeder Umgebung läuft: lokal (Chrome/Edge/Chromium installiert), auf Render und
 * Railway (von puppeteer geladenes Chrome im Projekt-Cache) und in Nix-Images
 * (Chromium auf dem PATH).
 */
/** Wo zuletzt gesucht wurde - geht in die Fehlermeldung, damit sie diagnostizierbar ist. */
let lastProbedPaths: string[] = []

function resolveChromium(): string | undefined {
  lastProbedPaths = []

  // 1. Explizit gesetzter Pfad hat immer Vorrang
  if (process.env.PUPPETEER_EXECUTABLE_PATH && fileExists(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    console.log('[PDF] Chromium via PUPPETEER_EXECUTABLE_PATH:', process.env.PUPPETEER_EXECUTABLE_PATH)
    return process.env.PUPPETEER_EXECUTABLE_PATH
  }

  // 2. Von puppeteer heruntergeladenes Chrome. Reihenfolge: konfigurierter
  //    Cache, Projekt-Cache (.puppeteerrc.cjs), HOME-Cache.
  const cacheDirs = [
    process.env.PUPPETEER_CACHE_DIR,
    pathMod.resolve(__dirname, '../../../.cache/puppeteer'),  // Repo-Wurzel aus dist/routes
    pathMod.resolve(process.cwd(), '.cache/puppeteer'),
    process.env.HOME ? pathMod.join(process.env.HOME, '.cache/puppeteer') : undefined,
  ].filter(Boolean) as string[]

  for (const dir of cacheDirs) {
    lastProbedPaths.push(`${dir}${fileExists(dir) ? '' : ' (existiert nicht)'}`)
    const found = findInPuppeteerCache(dir)
    if (found) { console.log('[PDF] Chromium im Cache gefunden:', found); return found }
  }

  // 3. Systeminstallation auf dem PATH (Nix, Debian-Images)
  try {
    const { execSync } = require('child_process')
    const found = execSync(
      'which chromium 2>/dev/null || which chromium-browser 2>/dev/null || which google-chrome-stable 2>/dev/null || which google-chrome 2>/dev/null',
      { encoding: 'utf8', timeout: 3000 }
    ).trim().split('\n')[0]
    if (found) { console.log('[PDF] Chromium via which:', found); return found }
  } catch { /* keine Shell verfügbar */ }

  // 4. Bekannte feste Pfade, inklusive Windows für die lokale Entwicklung
  const candidates = [
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/root/.nix-profile/bin/chromium',
    '/nix/var/nix/profiles/default/bin/chromium',
    '/run/current-system/sw/bin/chromium',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ]
  const found = candidates.find(fileExists)
  // Kein Fund ist kein Fehler: puppeteer löst dann seinen eigenen Pfad auf
  console.log('[PDF] Chromium statische Suche:', found ?? 'nichts gefunden, puppeteer entscheidet')
  return found
}

export interface PdfOptions {
  watermark?: string
  /** Papierformat; Standard A4. */
  format?: 'A4' | 'Letter'
  /** Seitenränder. Achtung: übersteuert @page-margin aus dem CSS. */
  margin?: { top: string; bottom: string; left: string; right: string }
  /** Querformat - für breite Layouts wie den Set-Plan. */
  landscape?: boolean
  /**
   * CutSheet-Fußzeile mit Seitenzahl. Standard true. Das Drehbuch schaltet sie
   * ab, weil es seine Seitenzahlen normgerecht selbst oben rechts setzt.
   */
  footer?: boolean
}

// ─── Gemeinsamer Browser ──────────────────────────────────────────────────────
// Frueher startete jeder Export ein eigenes Chromium (gut 1 s und 150-250 MB).
// Zehn gleichzeitige Exporte am Drehtag-Morgen haetten eine kleine Instanz
// aus dem Speicher geworfen. Jetzt teilen sich alle Exporte einen Browser,
// hoechstens PDF_MAX_PARALLEL Seiten rendern gleichzeitig, der Rest wartet.
// Nach einer Minute ohne Export wird der Browser geschlossen und gibt den
// Speicher wieder frei.
const PDF_MAX_PARALLEL = Math.max(1, Number(process.env.PDF_MAX_PARALLEL) || 2)
const PDF_WARTESCHLANGE_MAX = 40
const PDF_LEERLAUF_MS = 60_000

let browserVersprechen: Promise<any> | null = null
let leerlaufTimer: NodeJS.Timeout | null = null
let aktiv = 0
const wartend: Array<() => void> = []

async function platzHolen() {
  if (aktiv < PDF_MAX_PARALLEL) { aktiv++; return }
  if (wartend.length >= PDF_WARTESCHLANGE_MAX) {
    ueberlastMarkieren()
    throw new Error('Zu viele PDF-Exporte gleichzeitig. Bitte gleich noch einmal versuchen.')
  }
  // Der Platz wird beim Freigeben direkt weitergereicht; aktiv bleibt gleich.
  await new Promise<void>(r => wartend.push(r))
}

function platzFreigeben() {
  const naechster = wartend.shift()
  if (naechster) return naechster()
  aktiv--
  if (aktiv === 0) {
    if (leerlaufTimer) clearTimeout(leerlaufTimer)
    leerlaufTimer = setTimeout(() => { void pdfBrowserSchliessen() }, PDF_LEERLAUF_MS)
    leerlaufTimer.unref()
  }
}

function browserHolen(): Promise<any> {
  if (leerlaufTimer) { clearTimeout(leerlaufTimer); leerlaufTimer = null }
  if (browserVersprechen) return browserVersprechen
  const puppeteer = require('puppeteer')
  const executablePath = resolveChromium()
  console.log('[PDF] Starte Browser, executablePath:', executablePath ?? '(bundled)')
  const launchOptions: any = {
    headless: true,
    args: [
      // ACHTUNG: Kein --single-process und kein --no-zygote. Beide lassen den
      // Renderer bei Page.printToPDF abstürzen ("Target closed") - der Grund,
      // weshalb sämtliche PDF-Exporte fehlgeschlagen sind.
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-software-rasterizer',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-default-apps',
      '--no-first-run',
    ],
  }
  if (executablePath) launchOptions.executablePath = executablePath
  const v: Promise<any> = puppeteer.launch(launchOptions).then((browser: any) => {
    // Absturz oder Schliessen: beim naechsten Export neu starten
    browser.on('disconnected', () => { if (browserVersprechen === v) browserVersprechen = null })
    return browser
  }).catch((launchErr: any) => {
    if (browserVersprechen === v) browserVersprechen = null
    console.error('[PDF] puppeteer.launch failed:', launchErr.message)
    console.error('[PDF] durchsuchte Cache-Verzeichnisse:', lastProbedPaths)
    // Die durchsuchten Pfade mitgeben: ohne sie ist im Betrieb nicht zu
    // erkennen, ob der Browser fehlt oder nur woanders liegt.
    const probed = lastProbedPaths.length ? ` Durchsucht: ${lastProbedPaths.join(', ')}.` : ''
    throw new Error(
      `Chromium konnte nicht gestartet werden: ${launchErr.message}${probed}` +
      ' Abhilfe: "npm install" erneut ausfuehren (installiert Chromium ins Projekt) oder PUPPETEER_EXECUTABLE_PATH setzen.'
    )
  })
  browserVersprechen = v
  return v
}

/** Fuer geordnetes Herunterfahren und nach Leerlauf. */
/**
 * Fährt Chromium im Hintergrund hoch, damit der erste Export nicht darauf
 * wartet.
 *
 * Gemessen: erstes PDF nach dem Start 37,7 Sekunden, jedes weitere rund 4.
 * Der Unterschied ist allein der Start des Browsers.
 *
 * Fehler werden geschluckt: Lässt sich Chromium nicht starten, soll der
 * Server trotzdem laufen - der erste Export versucht es dann erneut und
 * meldet den Fehler dort, wo jemand ihn sieht.
 */
export function pdfBrowserVorwaermen(): void {
  browserHolen()
    .then(() => {
      console.log('[PDF] Browser vorgewaermt')
      // Der Leerlauf-Zaehler laeuft erst mit dem ersten Export. Ohne diesen
      // Anstoss bliebe der vorgewaermte Browser fuer immer offen.
      if (!leerlaufTimer) {
        leerlaufTimer = setTimeout(() => { void pdfBrowserSchliessen() }, PDF_LEERLAUF_MS)
        leerlaufTimer.unref()
      }
    })
    .catch((fehler: any) => {
      console.warn('[PDF] Vorwaermen fehlgeschlagen, der erste Export versucht es erneut:',
        fehler?.message || fehler)
    })
}

/**
 * Was der PDF-Teil gerade tut - fuer die Bereitschaftsanzeige.
 *
 * `warm` heisst: Chromium laeuft und der naechste Export dauert Sekunden
 * statt einer halben Minute. Nach einer Minute Leerlauf faellt das wieder auf
 * `false`, das ist Absicht und kein Fehler.
 */
export function pdfBrowserZustand(): { warm: boolean; aktiv: number; wartend: number } {
  return { warm: browserVersprechen !== null, aktiv, wartend: wartend.length }
}

export async function pdfBrowserSchliessen() {
  const v = browserVersprechen
  browserVersprechen = null
  if (!v) return
  try { await (await v).close() } catch { /* schon weg */ }
}

// Generic PDF generator using puppeteer (lazily loaded)
export async function generatePdf(html: string, opts?: PdfOptions): Promise<Buffer> {
  await platzHolen()
  let page: any
  try {
    const browser = await browserHolen()
    page = await browser.newPage()
    // Optionales Wasserzeichen: position:fixed wiederholt sich beim Druck auf jeder Seite
    let content = html
    if (opts?.watermark) {
      const wm = String(opts.watermark).slice(0, 60)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      content = html.replace('<body>', `<body>
        <div style="position:fixed;top:42%;left:4%;width:92%;text-align:center;transform:rotate(-28deg);
          font-size:56px;font-weight:700;color:rgba(29,29,31,0.06);z-index:9999;pointer-events:none;
          font-family:'Geist',-apple-system,'Helvetica Neue',Arial,sans-serif;letter-spacing:-1px;">${wm}</div>`)
    }
    await page.setContent(content, { waitUntil: 'domcontentloaded', timeout: 30000 })
    // Eingebettete Schriften sind data:-URLs und laden asynchron. Ohne dieses
    // Warten druckt Chromium, bevor sie bereitstehen - der Text fehlt im PDF.
    await page.evaluate('document.fonts.ready')
    // Dokumente aus renderDocument bringen ihre Fußzeile als Meta-Angabe mit
    const docFoot = readDocFoot(html)
    const withFooter = opts?.footer !== false || docFoot !== null
    const footStyle = `width:100%;font-size:7.5px;color:#86868b;font-family:-apple-system,'Helvetica Neue',Arial,sans-serif;`
    const pdf = await page.pdf({
      format: opts?.format ?? 'A4',
      landscape: opts?.landscape ?? false,
      printBackground: true,
      displayHeaderFooter: withFooter,
      ...(withFooter ? {
        headerTemplate: '<span></span>',
        footerTemplate: docFoot
          ? `<div style="${footStyle}display:flex;justify-content:space-between;padding:0 12mm;">
              <span>${docFoot.left}</span>
              <span>${docFoot.right} &nbsp;·&nbsp; Seite <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
          : `<div style="${footStyle}text-align:center;">
        Erstellt mit CutSheet &middot; cutsheet.app &nbsp;&nbsp;|&nbsp;&nbsp; Seite <span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
      } : {}),
      margin: opts?.margin ?? { top: '15mm', bottom: '18mm', left: '15mm', right: '15mm' },
    })
    return pdf
  } finally {
    if (page) await page.close().catch(() => {})
    platzFreigeben()
  }
}

/**
 * Fußzeilentexte aus den Meta-Angaben von renderDocument.
 * Die Werte sind dort bereits HTML-maskiert und dürfen so ins Template.
 */
function readDocFoot(html: string): { left: string; right: string } | null {
  const pick = (name: string) => new RegExp(`<meta name="${name}" content="([^"]*)">`).exec(html)?.[1]
  const left = pick(FOOT_LEFT)
  const right = pick(FOOT_RIGHT)
  return left === undefined && right === undefined ? null : { left: left ?? '', right: right ?? '' }
}

// Helper: fetch project settings (accent color + currency)
async function getProjectSettings(projectId: number | string): Promise<{ accentColor: string; currency: string }> {
  const settings = await db.get('SELECT header_color, currency FROM project_settings WHERE project_id = ?', [projectId]) as any
  return {
    accentColor: resolveAccent(settings?.header_color),
    currency: settings?.currency || 'EUR',
  }
}

/**
 * Dateiname fuer den Download.
 *
 * Anfuehrungszeichen im Projekttitel wuerden sonst den Content-Disposition-Header
 * zerlegen, Umlaute je nach Browser als Kauderwelsch ankommen.
 */
const slug = (value: string) => dateiname(value)

/**
 * PDF ausliefern - oder den Fehler als JSON melden, damit der Client ihn zeigen kann.
 *
 * Die generische Puppeteer-Fusszeile bleibt aus: renderDocument setzt eine eigene,
 * die zusaetzlich Projekt und Dokumentart nennt. Beide zusammen lagen im selben
 * Band uebereinander. Die Raender entsprechen der @page-Regel der Dokumenthuelle -
 * ein an page.pdf() uebergebener Rand uebersteuert das CSS.
 */
async function sendPdf(res: Response, html: string, filename: string, opts?: PdfOptions) {
  try {
    const pdf = await generatePdf(html, {
      footer: false,
      margin: { top: '14mm', bottom: '16mm', left: '12mm', right: '12mm' },
      ...opts,
    })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(pdf)
  } catch (e: any) {
    res.status(500).json({ data: null, error: `PDF-Fehler: ${e.message}` })
  }
}

/** INT/EXT als Marke - auf einen Blick unterscheidbar. */
function ieBadge(value: string): string {
  return badge(String(value || '-'), String(value).toUpperCase() === 'INT' ? 'warn' : 'info')
}

// All /projects/:projectId/* PDF routes require membership
router.use('/projects/:projectId', requireMember)

// GET /api/projects/:projectId/pdf/drehplan
router.get('/projects/:projectId/pdf/drehplan', async (req: Request, res: Response) => {
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const { accentColor } = await getProjectSettings(req.params.projectId)
  const days = await db.all('SELECT * FROM shoot_days WHERE project_id = ? ORDER BY day_number ASC', [req.params.projectId]) as any[]

  let totalScenes = 0
  let totalEighths = 0
  let totalMinutes = 0
  const dayParts: string[] = []

  for (const day of days) {
    const scenes = await db.all(`
      SELECT sds.*, s.scene_number, s.title, s.summary, s.int_ext, s.day_night, ${TEIL_SPALTEN}, l.name as location_name
      FROM shoot_day_scenes sds
      JOIN scenes s ON sds.scene_id = s.id
      LEFT JOIN locations l ON s.location_id = l.id
      WHERE sds.shoot_day_id = ?
      ORDER BY sds.sort_order ASC
    `, [day.id]) as any[]

    const dayEighths = scenes.reduce((sum: number, sc: any) => sum + (Number(sc.eighths) || 0), 0)
    const dayMinutes = scenes.reduce((sum: number, sc: any) => sum + (Number(sc.estimated_minutes) || 0), 0)
    totalScenes += scenes.length
    totalEighths += dayEighths
    totalMinutes += dayMinutes

    dayParts.push(section(
      `Drehtag ${day.day_number} - ${fmtDateLong(day.date)}`,
      (day.notes ? definitions([{ label: 'Notiz', value: day.notes, wide: true }]) : '') +
      table({
        columns: [
          { header: '#', value: (_r: any, i: number) => i + 1, width: '4%', muted: true },
          { header: 'Szene', value: (r: any) => r.scene_number, width: '9%' },
          // Schauplatz, darunter die Kurzbeschreibung (AP D4)
          { header: 'Inhalt', value: (r: any) => `${esc(r.title || '')}${r.summary ? `<br><span style="color:#666">${esc(r.summary)}</span>` : ''}`, html: true },
          { header: 'Motiv', value: (r: any) => r.location_name, width: '20%' },
          { header: 'I/E', value: (r: any) => ieBadge(r.int_ext), html: true, align: 'center', width: '7%' },
          { header: 'T/N', value: (r: any) => r.day_night, align: 'center', width: '7%' },
          { header: 'Seiten', value: (r: any) => fmtEighths(r.eighths), align: 'right', width: '8%' },
          { header: 'Zeit', value: (r: any) => fmtDuration(r.estimated_minutes), align: 'right', width: '9%' },
        ],
        rows: scenes,
        empty: 'Für diesen Tag ist noch nichts disponiert.',
      }),
      `${scenes.length} Szenen · ${fmtEighths(dayEighths)} Seiten · ${fmtDuration(dayMinutes)}`
    ))
  }

  // Was noch auf keinem Drehtag steht - beim Disponieren die eigentliche Frage
  const unscheduled = await db.all(`
    SELECT s.*, l.name as location_name
    FROM scenes s
    LEFT JOIN locations l ON s.location_id = l.id
    WHERE s.project_id = ? AND NOT s.omitted
      AND NOT EXISTS (SELECT 1 FROM shoot_day_scenes sds WHERE sds.scene_id = s.id)
    ORDER BY s.sort_order ASC
  `, [req.params.projectId]) as any[]

  const openEighths = unscheduled.reduce((sum: number, sc: any) => sum + (Number(sc.eighths) || 0), 0)

  // Regie und Produktion aus dem Stab (AP ST3)
  const koepfe = kopfNamen(await koepfeLaden(db, req.params.projectId))
  const html = renderDocument({
    kind: 'Drehplan',
    title: project.title,
    project: project.title,
    accent: accentColor,
    subtitle: days.length > 0
      ? `${days.length} Drehtage · ${fmtDate(days[0].date)} bis ${fmtDate(days[days.length - 1].date)}`
      : 'Noch keine Drehtage angelegt',
    meta: [
      { label: 'Regie', value: koepfe.regie },
      { label: 'Produktion', value: koepfe.produktion },
      { label: 'Stand', value: fmtDate(new Date().toISOString()) },
    ],
    body:
      stats([
        { label: 'Drehtage', value: days.length },
        { label: 'Szenen', value: totalScenes, hint: unscheduled.length > 0 ? `${unscheduled.length} noch offen` : 'vollständig disponiert' },
        { label: 'Seiten', value: fmtEighths(totalEighths) },
        { label: 'Geplante Drehzeit', value: fmtDuration(totalMinutes) },
      ]) +
      (dayParts.join('') || section('Drehtage', table({
        columns: [{ header: 'Drehtag', value: () => '' }], rows: [],
        empty: 'Noch keine Drehtage angelegt.',
      }))) +
      (unscheduled.length > 0 ? section(
        'Noch nicht disponiert',
        table({
          columns: [
            { header: 'Szene', value: (r: any) => r.scene_number, width: '10%' },
            { header: 'Inhalt', value: (r: any) => r.title },
            { header: 'Motiv', value: (r: any) => r.location_name, width: '22%' },
            { header: 'I/E', value: (r: any) => ieBadge(r.int_ext), html: true, align: 'center', width: '8%' },
            { header: 'T/N', value: (r: any) => r.day_night, align: 'center', width: '8%' },
            { header: 'Seiten', value: (r: any) => fmtEighths(r.eighths), align: 'right', width: '9%' },
          ],
          rows: unscheduled,
        }),
        `${unscheduled.length} Szenen · ${fmtEighths(openEighths)} Seiten`
      ) : ''),
  })

  await sendPdf(res, html, `drehplan-${slug(project.title)}.pdf`,
    { watermark: req.query.watermark ? String(req.query.watermark) : undefined })
})

// Tagesdispo-HTML - geteilt zwischen PDF-Download-Route und Dispo-Versand
export async function buildTagesdispoHtml(dayId: number | string): Promise<{ html: string; day: any; sheet: any } | null> {
  // Mit der Unit des Tages (AP C2): Name, Kürzel und ob es die Haupteinheit ist
  const day = await db.get(
    `SELECT sd.*, p.title as project_title, p.id as project_id, ${effektiveUnit('sd')} AS eff_unit,
            u.name AS unit_name, u.short AS unit_short, COALESCE(u.is_main, true) AS unit_is_main,
            (SELECT COUNT(*)::int FROM units u2 WHERE u2.project_id = sd.project_id) AS units_anzahl
       FROM shoot_days sd JOIN projects p ON sd.project_id = p.id
       LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
      WHERE sd.id = ?`,
    [dayId]
  ) as any
  if (!day) return null

  const project = await db.get('SELECT * FROM projects WHERE id = ?', [day.project_id]) as any
  const sheet = await db.get(
    `SELECT cs.*, l.name as location_name, l.address as location_address, l.zip as location_zip, l.city as location_city
       FROM call_sheets cs LEFT JOIN locations l ON cs.location_id = l.id WHERE cs.shoot_day_id = ?`,
    [dayId]
  ) as any
  // Ohne gewähltes Motiv steht das der ersten Szene als Drehort da (lib/dispo.ts)
  if (sheet && !sheet.location_id) {
    const ort = await drehortDesTages(dayId, null)
    if (ort) Object.assign(sheet, { location_name: ort.name, location_address: ort.address, location_zip: ort.zip, location_city: ort.city })
  }

  const entries = sheet
    ? await db.all('SELECT * FROM call_sheet_entries WHERE call_sheet_id = ? ORDER BY sort_order ASC', [sheet.id]) as any[]
    : []

  // Rollennummern gelten für das ganze Projekt, in der Reihenfolge der
  // Rollenliste - dieselbe Person trägt an jedem Drehtag dieselbe Nummer, und
  // die Spalte "Cast" der Szenen nennt genau diese Nummern. Vorher zählte jede
  // Dispo neu ab 1, und die Spalte "Cast" blieb leer (gemessen am 26.10.2026).
  const rollen = await db.all(
    'SELECT id FROM characters WHERE project_id = ? ORDER BY sort_order ASC, id ASC', [day.project_id]
  ) as any[]
  const rollenNr = new Map<number, number>(rollen.map((r, i) => [Number(r.id), i + 1]))

  // Cast und Crew getrennt aufbereiten - auf dem Blatt stehen sie in
  // unterschiedlichen Tabellen mit unterschiedlichen Spalten
  const cast: any[] = []
  const crewCalls = new Map<number, number>()
  const komparsen: any[] = []

  for (const e of entries) {
    if (e.person_type === 'cast') {
      const p = await db.get(
        'SELECT ca.actor_name as name, ca.character_id, ch.name as role FROM cast ca LEFT JOIN characters ch ON ca.character_id = ch.id WHERE ca.id = ?',
        [e.person_id]
      ) as any
      cast.push({ ...e, cast_no: rollenNr.get(Number(p?.character_id)) ?? '', name: p?.name || '', role: p?.role || '' })
    } else if (e.person_type === 'crew') {
      crewCalls.set(e.person_id, e.call_time)
    } else if (e.person_type === 'extra') {
      komparsen.push(e)
    }
  }
  // Nach Rollennummer, wie auf jeder Dispo - ohne Rolle ans Ende
  cast.sort((a, b) => (Number(a.cast_no) || Infinity) - (Number(b.cast_no) || Infinity))

  // Ganze Crew zeigen, nicht nur die disponierte: Auf dem Blatt steht die
  // Abteilung vollstaendig, Call-Zeiten nur wo disponiert. Seit AP C2 die
  // Crew der Unit des Tages (und wer zu allen gehoert) - die Dispo der 2. Unit
  // druckte vorher auch den Stab der Haupteinheit. Wer auf der Dispo steht,
  // steht immer da.
  const crewRows = await db.all(
    `SELECT c.id, c.name, c.role, c.department, c.phone FROM crew c JOIN shoot_days sd ON sd.id = ?
      WHERE c.project_id = ? AND (${stabDerUnit('c', 'sd')} OR c.id = ANY(?::int[]))
      ORDER BY c.sort_order ASC, c.id ASC`,
    [dayId, day.project_id, [...crewCalls.keys()].map(Number)]
  ) as any[]
  const crew = crewRows.map(c => ({ ...c, call_time: crewCalls.get(c.id) ?? null }))

  // Komparserie: die für diesen Drehtag disponierten, mit ihrer Call-Zeit.
  // Vorher standen auf jeder Dispo die ersten 30 Komparsen des Projekts ohne
  // Call-Zeit - eine Zuordnung zum Drehtag gab es nicht.
  const komparsenNamen = komparsen.length
    ? await db.all('SELECT id, name, tariff_group, is_group FROM extras WHERE id = ANY(?::int[])', [komparsen.map(k => Number(k.person_id))]) as any[]
    : []
  // Eine Gruppe steht mit ihrer Kopfzahl des Tages (AP C1)
  const background = komparsen.map(k => {
    const p = komparsenNamen.find(n => Number(n.id) === Number(k.person_id))
    return { name: p?.name || '', role: p?.tariff_group || '', call_time: k.call_time, qty: p?.is_group ? Number(k.headcount) || 1 : 1 }
  })

  const loadScenes = async (id: number | string) => {
    const zeilen = await db.all(`
      SELECT sds.*, s.scene_number, s.title, s.description, s.summary, s.int_ext, s.day_night, s.day_for_night,
             s.story_day, ${TEIL_SPALTEN}, s.location_id, s.notes, l.name as location_name, l.address as location_address, l.zip as location_zip,
             l.city as location_city
      FROM shoot_day_scenes sds
      JOIN scenes s ON sds.scene_id = s.id
      LEFT JOIN locations l ON s.location_id = l.id
      WHERE sds.shoot_day_id = ?
      ORDER BY sds.sort_order
    `, [id]) as any[]
    // Die Rollen der Szene als Nummern, wie sie in der Cast-Tabelle stehen
    const ids = zeilen.map(z => Number(z.scene_id))
    const zuordnung = ids.length
      ? await db.all('SELECT scene_id, character_id FROM scene_characters WHERE scene_id = ANY(?)', [ids]) as any[]
      : []
    return zeilen.map(z => ({
      ...z,
      cast_ids: zuordnung
        .filter(a => Number(a.scene_id) === Number(z.scene_id))
        .map(a => rollenNr.get(Number(a.character_id)))
        .filter((n): n is number => n !== undefined)
        .sort((a, b) => a - b)
        .join(', '),
    }))
  }

  const scenes = await loadScenes(dayId)

  // Vorschau auf die naechsten beiden Drehtage - steht im Standard unten auf
  // Seite 1, damit die Crew weiss, was auf sie zukommt
  // Nur dieselbe Unit (AP C4): Bei zwei Units stand vorher der nächste Tag
  // der anderen Unit als Vorschau da
  // Seit AP C2 über die Unit-Tabelle statt über den Text
  const nextDays = await db.all(
    `SELECT d.*, ? AS unit_name, ? AS unit_short, ?::boolean AS unit_is_main FROM shoot_days d
      WHERE d.project_id = ? AND d.day_number > ? AND ${effektiveUnit('d')} IS NOT DISTINCT FROM ?
      ORDER BY d.day_number ASC LIMIT 2`,
    [day.unit_name, day.unit_short, day.unit_is_main, day.project_id, day.day_number, day.eff_unit]
  ) as any[]
  const advance = await Promise.all(nextDays.map(async d => ({ day: d, scenes: await loadScenes(d.id) })))

  // "Tag 3 von 5" zählt die Tage der eigenen Unit
  const totalRow = await db.get(
    `SELECT COUNT(*) as c FROM shoot_days d WHERE d.project_id = ? AND ${effektiveUnit('d')} IS NOT DISTINCT FROM ?`,
    [day.project_id, day.eff_unit]
  ) as { c: number }

  // Pflichtangaben einer Dispo, soweit sie in CutSheet stehen: Anschrift und
  // Kontakt der Produktionsfirma, der Produktionsvertreter am Set, der
  // geplante Drehschluss.
  const firma = project?.company_id
    ? await db.get('SELECT name, address, zip, city, phone, email FROM companies WHERE id = ?', [project.company_id]) as any
    : null
  const einstellungen = await db.get('SELECT default_wrap_time FROM project_settings WHERE project_id = ?', [day.project_id]) as any
  const aufnahmeleitung = crewRows.find(c => /set.?aufnahmeleit/i.test(String(c.role || '')))
    ?? crewRows.find(c => /aufnahmeleit/i.test(String(c.role || '')))

  const html = renderCallSheetHtml({
    project,
    // Regie und Produktion im Kopf aus dem Stab (AP ST3)
    koepfe: kopfNamen(await koepfeLaden(db, day.project_id)),
    day,
    sheet,
    firma,
    drehschluss: einstellungen?.default_wrap_time ?? null,
    aufnahmeleitung: aufnahmeleitung ? { name: aufnahmeleitung.name, rolle: aufnahmeleitung.role, telefon: aufnahmeleitung.phone } : null,
    scenes,
    cast,
    background,
    crew,
    advance,
    totalDays: Number(totalRow?.c) || 1,
    // Ausweichszenen bei Schlechtwetter (AP C5)
    schlechtwetter: coverSetsFuer(scenes, await offeneCoverSets(db, day.project_id)),
    // Fahrdispo (AP E7)
    fahrten: sheet ? await Promise.all((await fahrtenDerDispo(db, Number(sheet.id))).map(async (f) => ({
      depart_time: f.depart_time, from_place: f.from_place, to_place: f.to_place,
      fahrzeug: [f.vehicle_name, f.license_plate].filter(Boolean).join(' · '), fahrer: f.driver,
      mitfahrende: await mitfahrendeNamen(f.entry_ids),
    }))) : [],
    // Die Unit steht im Kopf, sobald das Projekt mehr als eine hat
    unit: Number(day.units_anzahl) > 1 ? day.unit_name : null,
    accent: (await getProjectSettings(day.project_id)).accentColor,
  })

  return { html, day, sheet }
}

// GET /api/shoot-days/:dayId/pdf/tagesdispo
router.get('/shoot-days/:dayId/pdf/tagesdispo', async (req: Request, res: Response) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ data: null, error: 'Nicht authentifiziert' })
  if (user.role !== 'admin') {
    const dayCheck = await db.get('SELECT project_id FROM shoot_days WHERE id = ?', [req.params.dayId]) as any
    if (dayCheck && await getUserProjectRole(user.id, dayCheck.project_id) === null)
      return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
  }
  const built = await buildTagesdispoHtml(req.params.dayId)
  if (!built) return res.status(404).json({ data: null, error: 'Drehtag nicht gefunden' })
  const { html, day } = built

  try {
    // Enge Raender und keine CutSheet-Fusszeile: Das Call Sheet bringt seine
    // eigene Geometrie mit und endet unten mit den Unterschriften.
    const pdf = await generatePdf(html, {
      watermark: req.query.watermark ? String(req.query.watermark) : undefined,
      margin: { top: '8mm', bottom: '8mm', left: '8mm', right: '8mm' },
      footer: false,
    })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="tagesdispo-tag${day.day_number}.pdf"`)
    res.send(pdf)
  } catch (e: any) {
    res.status(500).json({ data: null, error: `PDF-Fehler: ${e.message}` })
  }
})

// GET /api/projects/:projectId/pdf/stabliste
router.get('/projects/:projectId/pdf/stabliste', async (req, res) => {
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const { accentColor } = await getProjectSettings(req.params.projectId)
  const crew = await db.all('SELECT * FROM crew WHERE project_id = ? ORDER BY department ASC, sort_order ASC', [req.params.projectId]) as any[]

  const byDept: Record<string, any[]> = {}
  for (const c of crew) {
    const dept = c.department || 'Ohne Abteilung'
    if (!byDept[dept]) byDept[dept] = []
    byDept[dept].push(c)
  }

  const columns: Column<any>[] = [
    { header: 'Name', value: (r: any) => r.name, width: '26%' },
    { header: 'Funktion', value: (r: any) => r.role, width: '26%' },
    { header: 'Telefon', value: (r: any) => r.phone, width: '20%' },
    { header: 'E-Mail', value: (r: any) => r.email },
  ]

  const body = Object.entries(byDept).map(([dept, members]) =>
    section(dept, table({ columns, rows: members }), `${members.length} Personen`)
  ).join('')

  const koepfe = kopfNamen(await koepfeLaden(db, req.params.projectId))
  const html = renderDocument({
    kind: 'Stabliste',
    title: project.title,
    project: project.title,
    accent: accentColor,
    subtitle: `${crew.length} Personen in ${Object.keys(byDept).length} Abteilungen`,
    meta: [
      { label: 'Regie', value: koepfe.regie },
      { label: 'Produktion', value: koepfe.produktion },
      { label: 'Stand', value: fmtDate(new Date().toISOString()) },
    ],
    footnote: 'Kontaktdaten - vertraulich, nur für den internen Gebrauch',
    body: body || section('Stab', table({ columns, rows: [], empty: 'Noch keine Crew erfasst.' })),
  })

  await sendPdf(res, html, `stabliste-${slug(project.title)}.pdf`)
})

// GET /api/projects/:projectId/pdf/besetzungsliste
router.get('/projects/:projectId/pdf/besetzungsliste', async (req, res) => {
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const { accentColor } = await getProjectSettings(req.params.projectId)
  const cast = await db.all(
    'SELECT ca.*, ch.name as character_name FROM cast ca LEFT JOIN characters ch ON ca.character_id = ch.id WHERE ca.project_id = ? ORDER BY ch.sort_order ASC',
    [req.params.projectId]
  ) as any[]

  const koepfe = kopfNamen(await koepfeLaden(db, req.params.projectId))
  const html = renderDocument({
    kind: 'Besetzungsliste',
    title: project.title,
    project: project.title,
    accent: accentColor,
    subtitle: `${cast.length} Rollen besetzt`,
    meta: [
      { label: 'Regie', value: koepfe.regie },
      { label: 'Stand', value: fmtDate(new Date().toISOString()) },
    ],
    footnote: 'Kontaktdaten - vertraulich, nur für den internen Gebrauch',
    body: table({
      columns: [
        { header: 'Rolle', value: (r: any) => r.character_name, width: '20%' },
        { header: 'Darsteller*in', value: (r: any) => r.actor_name, width: '22%' },
        { header: 'Telefon', value: (r: any) => r.phone, width: '17%' },
        { header: 'E-Mail', value: (r: any) => r.email },
        { header: 'Agentur', value: (r: any) => r.agency || r.agent, width: '18%' },
      ],
      rows: cast,
      empty: 'Noch keine Rollen besetzt.',
    }),
  })

  await sendPdf(res, html, `besetzungsliste-${slug(project.title)}.pdf`)
})

// GET /api/projects/:projectId/pdf/motivliste
router.get('/projects/:projectId/pdf/motivliste', async (req, res) => {
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const { accentColor, currency } = await getProjectSettings(req.params.projectId)
  const locs = await db.all('SELECT * FROM locations WHERE project_id = ? ORDER BY name ASC', [req.params.projectId]) as any[]

  const totalFee = locs.reduce((sum: number, l: any) => sum + (Number(l.rental_fee) || 0), 0)

  /** Adresse zusammensetzen - fehlende Teile weglassen statt "null, null" zu drucken. */
  const address = (l: any) => [l.address, [l.zip, l.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')

  const html = renderDocument({
    kind: 'Motivliste',
    title: project.title,
    project: project.title,
    accent: accentColor,
    subtitle: `${locs.length} Motive`,
    meta: [{ label: 'Stand', value: fmtDate(new Date().toISOString()) }],
    body:
      stats([
        { label: 'Motive', value: locs.length },
        { label: 'Mit Stromanschluss', value: locs.filter((l: any) => l.power_available).length },
        { label: 'Mieten gesamt', value: fmtMoney(totalFee, currency) },
      ]) +
      table({
        columns: [
          { header: 'Motiv', value: (r: any) => r.name, width: '20%' },
          { header: 'Adresse', value: (r: any) => address(r), width: '26%' },
          { header: 'Kontakt', value: (r: any) => r.contact_name, width: '16%' },
          { header: 'Telefon', value: (r: any) => r.contact_phone, width: '15%' },
          { header: 'Strom', value: (r: any) => (r.power_available ? 'Ja' : 'Nein'), align: 'center', width: '8%' },
          { header: 'Tagesmiete', value: (r: any) => fmtMoney(r.rental_fee, currency), align: 'right', width: '15%' },
        ],
        rows: locs,
        empty: 'Noch keine Motive erfasst.',
        footer: totalFee > 0 ? [{ label: 'Mieten gesamt', value: fmtMoney(totalFee, currency) }] : undefined,
      }),
  })

  await sendPdf(res, html, `motivliste-${slug(project.title)}.pdf`)
})

// GET /api/projects/:projectId/pdf/breakdown/:liste
// Requisiten-, Kostüm- und Maskenliste aus dem Breakdown der Szenen, nach
// Erzähltag gruppiert (Plan Kino-Ausbau, AP E5): Kostüm, Maske und
// Continuity arbeiten nach Erzähltagen.
const BREAKDOWN_LISTEN: Record<string, { kategorie: string; titel: string }> = {
  requisite: { kategorie: 'Requisite', titel: 'Requisitenliste' },
  kostuem: { kategorie: 'Kostüm', titel: 'Kostümliste' },
  maske: { kategorie: 'Maske', titel: 'Maskenliste' },
}
router.get('/projects/:projectId/pdf/breakdown/:liste', async (req, res) => {
  const liste = BREAKDOWN_LISTEN[req.params.liste]
  if (!liste) return res.status(404).json({ data: null, error: 'Liste nicht gefunden' })
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })
  const { accentColor } = await getProjectSettings(req.params.projectId)
  const zeilen = await db.all(
    `SELECT si.item, si.quantity, si.notes, s.scene_number, s.title, s.summary, s.int_ext, s.day_night, s.story_day
       FROM scene_inventory si JOIN scenes s ON s.id = si.scene_id
      WHERE s.project_id = ? AND NOT s.omitted AND si.category = ?
      ORDER BY s.sort_order ASC, s.scene_number ASC, si.id ASC`,
    [req.params.projectId, liste.kategorie]) as any[]
  // Gruppen nach Erzähltag, natürlich sortiert ("2" vor "10"); ohne Erzähltag ans Ende
  const gruppen = new Map<string, any[]>()
  for (const z of zeilen) {
    const tag = String(z.story_day ?? '').trim()
    if (!gruppen.has(tag)) gruppen.set(tag, [])
    gruppen.get(tag)!.push(z)
  }
  const reihe = [...gruppen.keys()].sort((a, b) => (a === '') !== (b === '') ? (a === '' ? 1 : -1) : a.localeCompare(b, 'de', { numeric: true }))
  const spalten = [
    { header: 'Szene', value: (r: any) => r.scene_number, width: '10%' },
    // Neben dem Schauplatz die Kurzbeschreibung (AP D4)
    { header: 'Schauplatz', value: (r: any) => `${String(r.int_ext || '').toUpperCase()}. ${r.title || ''}${r.summary ? ` · ${r.summary}` : ''}`, width: '34%' },
    { header: liste.kategorie, value: (r: any) => r.item, width: '30%' },
    { header: 'Menge', value: (r: any) => r.quantity, align: 'center' as const, width: '8%' },
    { header: 'Notizen', value: (r: any) => r.notes, width: '18%' },
  ]
  const html = renderDocument({
    kind: liste.titel,
    title: project.title,
    project: project.title,
    accent: accentColor,
    subtitle: `${zeilen.length} Einträge nach Erzähltag`,
    meta: [{ label: 'Stand', value: fmtDate(new Date().toISOString()) }],
    body: zeilen.length === 0
      ? paragraph(`Noch keine Einträge der Kategorie ${liste.kategorie} im Breakdown der Szenen.`)
      : reihe.map((tag) => section(tag ? `Erzähltag ${tag}` : 'Ohne Erzähltag', table({ columns: spalten, rows: gruppen.get(tag)! }))).join(''),
  })
  await sendPdf(res, html, `${req.params.liste}-${slug(project.title)}.pdf`)
})

// GET /api/projects/:projectId/pdf/kalkulation/:versionId
router.get('/projects/:projectId/pdf/kalkulation/:versionId', async (req, res) => {
  // Nur eine Fassung des Projekts im Pfad (gemessen am 25.10.2026: vorher
  // jede Fassung, auch aus anderen Projekten)
  const [project, version] = await Promise.all([
    db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]),
    db.get('SELECT * FROM budget_versions WHERE id = ? AND project_id = ?', [req.params.versionId, req.params.projectId]),
  ]) as any[]
  if (!version) return res.status(404).json({ data: null, error: 'Kalkulation nicht gefunden' })

  const { accentColor, currency } = await getProjectSettings(req.params.projectId)
  const lines = await db.all(
    'SELECT * FROM budget_lines WHERE budget_version_id = ? ORDER BY sort_order ASC, account_code ASC',
    [req.params.versionId]
  ) as any[]

  // Derselbe Aufbau wie Bildschirm und CSV (lib/kalkulationsAufbau.ts, AP B1):
  // im FFA-Schema die elf Kostenarten und darunter das Rechenwerk
  const aufbau = kalkulationsAufbau(version, lines)
  const ffa = aufbau.schema === 'ffa'
  const catTotals = aufbau.bloecke.map((b) => ({ cat: b.titel, items: b.zeilen, total: b.summe_cent, mindernd: b.mindernd }))
  const grandTotal = aufbau.gesamt_cent
  const share = (cents: number) => (grandTotal > 0 ? `${Math.round((cents / grandTotal) * 100)} %` : '-')

  // Übersicht zuerst: die Frage "wo steckt das Geld?" ohne Blättern beantworten
  const overview = section(ffa ? 'Übersicht nach Kostenarten (FFA)' : 'Übersicht', table({
    columns: [
      { header: ffa ? 'Kostenart' : 'Kategorie', value: (r: any) => r.cat },
      { header: 'Positionen', value: (r: any) => r.items.length, align: 'right', width: '14%' },
      { header: 'Anteil', value: (r: any) => share(r.total), align: 'right', width: '12%' },
      { header: 'Summe', value: (r: any) => (r.mindernd && r.total ? '- ' : '') + fmtMoney(r.total, currency), align: 'right', width: '20%' },
    ],
    rows: catTotals,
    empty: 'Noch keine Positionen erfasst.',
    footer: [{ label: ffa ? 'Fertigungskosten' : 'Gesamtbudget', value: fmtMoney(ffa ? aufbau.rechenwerk[0].betrag_cent : grandTotal, currency) }],
  }))

  // Das Rechenwerk mit seinen Sätzen und Hinweisen (über dem Höchstsatz, gedeckelt)
  const rechenwerkHtml = ffa ? section('Rechenwerk', table({
    columns: [
      // Feste Breite: Sonst brach "Überschreitungsreserve" mitten im Wort (Abnahme 29.11.2026)
      { header: 'Zeile', value: (r: any) => r.bezeichnung, width: '27%' },
      { header: 'Satz', value: (r: any) => r.satz },
      { header: 'Hinweis', value: (r: any) => r.hinweis, width: '20%' },
      { header: 'Betrag', value: (r: any) => fmtMoney(r.betrag_cent, currency), align: 'right', width: '18%' },
    ],
    rows: aufbau.rechenwerk.slice(0, -1),
    footer: [{ label: 'Herstellungskosten', value: fmtMoney(aufbau.gesamt_cent, currency) }],
  }), aufbau.hinweise.join(' · ')) : ''

  const detail = catTotals.filter((c) => c.items.length > 0).map(({ cat, items, total }) => section(cat, table({
    columns: [
      { header: 'Konto', value: (r: any) => r.konto, width: '10%' },
      { header: 'Bezeichnung', value: (r: any) => r.bezeichnung },
      { header: 'Einheit', value: (r: any) => r.einheit, width: '11%' },
      { header: 'Menge', value: (r: any) => r.menge, align: 'right', width: '9%' },
      { header: 'Einzelpreis', value: (r: any) => fmtMoney(r.einzelpreis_cent, currency), align: 'right', width: '15%' },
      { header: 'Gesamt', value: (r: any) => fmtMoney(r.gesamt_cent, currency), align: 'right', width: '15%' },
    ],
    rows: items,
    footer: [{ label: `Summe ${cat}`, value: fmtMoney(total, currency) }],
  }), `${share(total)} des Budgets`)).join('')

  const html = renderDocument({
    kind: 'Kalkulation',
    title: project?.title || 'Kalkulation',
    project: project?.title,
    accent: accentColor,
    subtitle: version.name,
    meta: [
      { label: 'Fassung', value: version.name },
      { label: 'Schema', value: ffa ? 'FFA' : 'frei' },
      { label: 'Stand', value: fmtDate(new Date().toISOString()) },
    ],
    body:
      stats([
        { label: ffa ? 'Herstellungskosten' : 'Gesamtbudget', value: fmtMoney(grandTotal, currency) },
        { label: ffa ? 'Kostenarten' : 'Kategorien', value: catTotals.filter((c) => c.items.length > 0).length },
        { label: 'Positionen', value: lines.length },
      ]) + overview + rechenwerkHtml + detail,
  })

  await sendPdf(res, html, `kalkulation-${slug(version.name)}.pdf`)
})

// GET /api/projects/:projectId/pdf/kalkulation-vergleich?a=…&b=… - zwei Fassungen nebeneinander (AP E1)
router.get('/projects/:projectId/pdf/kalkulation-vergleich', async (req, res) => {
  const v = await fassungenVergleichen(Number(req.params.projectId), req.query.a, req.query.b)
  if (!v) return res.status(404).json({ data: null, error: 'Kalkulation nicht gefunden' })
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  const { accentColor, currency } = await getProjectSettings(req.params.projectId)
  const betrag = (c: number | null) => (c === null ? '-' : fmtMoney(c, currency))
  const uebersicht = section('Übersicht', table({
    columns: [
      { header: 'Kostenart', value: (r: any) => r.name },
      { header: v.a.name, value: (r: any) => fmtMoney(r.a_cents, currency), align: 'right', width: '18%' },
      { header: v.b.name, value: (r: any) => fmtMoney(r.b_cents, currency), align: 'right', width: '18%' },
      { header: 'Differenz', value: (r: any) => fmtMoney(r.diff_cents, currency), align: 'right', width: '18%' },
    ],
    rows: v.gruppen,
    footer: [{ label: `Gesamt: ${fmtMoney(v.summe.a_cents, currency)} gegen ${fmtMoney(v.summe.b_cents, currency)}`, value: fmtMoney(v.summe.diff_cents, currency) }],
  }), `${v.unterschiede} ${v.unterschiede === 1 ? 'Zeile unterscheidet sich' : 'Zeilen unterscheiden sich'}`)
  const detail = v.gruppen.map((g) => section(g.name, table({
    columns: [
      { header: 'Zeile', value: (r: any) => r.description },
      { header: v.a.name, value: (r: any) => betrag(r.a_cents), align: 'right', width: '16%' },
      { header: v.b.name, value: (r: any) => betrag(r.b_cents), align: 'right', width: '16%' },
      { header: 'Differenz', value: (r: any) => fmtMoney(r.diff_cents, currency), align: 'right', width: '16%' },
      { header: '', value: (r: any) => VERGLEICH_ART[r.art as 'beide'], width: '11%' },
    ],
    rows: g.zeilen,
    footer: [{ label: `Summe ${g.name}`, value: fmtMoney(g.diff_cents, currency) }],
  }))).join('')
  const html = renderDocument({
    kind: 'Kalkulationsvergleich',
    title: project?.title || 'Kalkulation',
    project: project?.title,
    accent: accentColor,
    subtitle: `${v.a.name} gegen ${v.b.name}`,
    meta: [
      { label: 'A', value: v.a.name },
      { label: 'B', value: v.b.name },
      { label: 'Stand', value: fmtDate(new Date().toISOString()) },
    ],
    body: stats([
      { label: v.a.name, value: fmtMoney(v.summe.a_cents, currency) },
      { label: v.b.name, value: fmtMoney(v.summe.b_cents, currency) },
      { label: 'Differenz', value: fmtMoney(v.summe.diff_cents, currency) },
    ]) + uebersicht + detail,
  })
  await sendPdf(res, html, `vergleich-${slug(v.a.name)}-${slug(v.b.name)}.pdf`)
})

// GET /api/projects/:projectId/pdf/cashflow?raster=woche|monat - der Cashflowplan (AP E2)
router.get('/projects/:projectId/pdf/cashflow', async (req, res) => {
  const raster: Raster = istRaster(req.query.raster) ? req.query.raster : 'woche'
  const cf = await ladeCashflow(Number(req.params.projectId), raster)
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  const { accentColor, currency } = await getProjectSettings(req.params.projectId)
  const geld = (c: number) => fmtMoney(c, currency)
  const zeitraum = (r: any) => (raster === 'woche' ? `${fmtDate(r.von)} bis ${fmtDate(r.bis)}` : r.schluessel.split('-').reverse().join('.'))
  const tabelle = section(raster === 'woche' ? 'Je Woche' : 'Je Monat', table({
    columns: [
      // Gemessen am 16.11.2026: Ohne feste Breiten brach "Rohschnittabnahme" mitten im Wort
      { header: raster === 'woche' ? 'Woche' : 'Monat', value: (r: any) => zeitraum(r), width: '15%' },
      { header: 'Ereignisse', value: (r: any) => r.ereignisse.map((x: any) => x.titel).join(', ') },
      { header: 'Einnahmen', value: (r: any) => geld(r.einnahmen_cents), align: 'right', width: '11%' },
      { header: 'Ausgaben Plan', value: (r: any) => geld(r.ausgaben_plan_cents), align: 'right', width: '11%' },
      { header: 'Ausgaben Belege', value: (r: any) => geld(r.ausgaben_ist_cents), align: 'right', width: '11%' },
      { header: 'Saldo', value: (r: any) => geld(r.saldo_cents), align: 'right', width: '11%' },
      { header: 'Aufgelaufen', value: (r: any) => geld(r.saldo_aufgelaufen_cents) + (r.unterdeckung ? ' Unterdeckung' : ''), align: 'right', width: '15%' },
    ],
    rows: cf.perioden,
    footer: [{ label: `Summe: Einnahmen ${geld(cf.summen.einnahmen_cents)}, Ausgaben laut Plan ${geld(cf.summen.ausgaben_plan_cents)}`, value: geld(cf.summen.saldo_cents) }],
  }), cf.erste_unterdeckung ? 'Mit Unterdeckung' : undefined)
  const nt = cf.nicht_terminiert
  const offen = [
    ...nt.einnahmen.map((x) => ({ art: 'Einnahme', ...x })),
    ...nt.ausgaben.map((x) => ({ art: 'Ausgabe laut Plan', ...x })),
    ...nt.belege.map((x) => ({ art: 'Beleg ohne Datum', ...x })),
  ]
  const ohne = offen.length ? section('Nicht terminiert', table({
    columns: [
      { header: 'Art', value: (r: any) => r.art, width: '22%' },
      { header: 'Posten', value: (r: any) => r.bezeichnung },
      { header: 'Betrag', value: (r: any) => geld(r.cents), align: 'right', width: '18%' },
    ],
    rows: offen,
  })) : ''
  const html = renderDocument({
    kind: 'Cashflowplan',
    title: project?.title || 'Cashflow',
    project: project?.title,
    accent: accentColor,
    subtitle: cf.kalkulation ? `Gegen ${cf.kalkulation.name}` : 'Ohne Kalkulation',
    meta: [
      { label: 'Raster', value: raster === 'woche' ? 'Woche' : 'Monat' },
      ...(cf.drehzeit ? [{ label: 'Drehzeit', value: `${fmtDate(cf.drehzeit.von)} bis ${fmtDate(cf.drehzeit.bis)}` }] : []),
      { label: 'Stand', value: fmtDate(new Date().toISOString()) },
    ],
    body: stats([
      { label: 'Einnahmen', value: geld(cf.summen.einnahmen_cents) },
      { label: 'Ausgaben laut Plan', value: geld(cf.summen.ausgaben_plan_cents) },
      { label: 'Ausgaben laut Belegen', value: geld(cf.summen.ausgaben_ist_cents) },
      { label: 'Nicht terminiert', value: geld(nt.ausgaben_cents) },
    ]) + tabelle + ohne,
  })
  await sendPdf(res, html, `cashflow-${raster}.pdf`)
})

// GET /api/shoot-days/:dayId/pdf/tagesbericht
router.get('/shoot-days/:dayId/pdf/tagesbericht', async (req: Request, res: Response) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ data: null, error: 'Nicht authentifiziert' })

  const day = await db.get('SELECT sd.*, p.title as project_title, p.id as project_id FROM shoot_days sd JOIN projects p ON sd.project_id = p.id WHERE sd.id = ?', [req.params.dayId]) as any
  if (!day) return res.status(404).json({ data: null, error: 'Drehtag nicht gefunden' })

  if (user.role !== 'admin' && await getUserProjectRole(user.id, day.project_id) === null)
    return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })

  const [{ accentColor }, report, scenes] = await Promise.all([
    getProjectSettings(day.project_id),
    db.get('SELECT * FROM daily_reports WHERE shoot_day_id = ?', [req.params.dayId]),
    db.all(`SELECT sds.*, s.scene_number, s.title, ${TEIL_SPALTEN}, l.name as location_name FROM shoot_day_scenes sds JOIN scenes s ON sds.scene_id = s.id LEFT JOIN locations l ON s.location_id = l.id WHERE sds.shoot_day_id = ? ORDER BY sds.sort_order`, [req.params.dayId]),
  ]) as any[]

  // dauer() trägt den Tageswechsel: ein Nachtdreh mit Wrap um 02:00 steht als
  // 120 in der Datenbank und ergab vorher eine negative Drehzeit.
  const gross = dauer(report?.call_time, report?.wrap) ?? 0
  const lunch = dauer(report?.lunch_in, report?.lunch_out) ?? 0
  const netto = nettoDrehzeit(report?.call_time, report?.wrap, report?.lunch_in, report?.lunch_out) ?? 0

  const plannedEighths = scenes.reduce((sum: number, sc: any) => sum + (Number(sc.eighths) || 0), 0)

  const html = renderDocument({
    kind: 'Tagesbericht',
    title: `Drehtag ${day.day_number}`,
    project: day.project_title,
    accent: accentColor,
    subtitle: fmtDateLong(day.date),
    meta: [
      { label: 'Projekt', value: day.project_title },
      { label: 'Regie', value: kopfNamen(await koepfeLaden(db, day.project_id)).regie },
      { label: 'Stand', value: fmtDate(new Date().toISOString()) },
    ],
    body:
      stats([
        { label: 'Drehzeit brutto', value: fmtDuration(gross) },
        { label: 'Netto ohne Pause', value: fmtDuration(netto), hint: lunch > 0 ? `${fmtDuration(lunch)} Pause` : 'keine Pause erfasst' },
        { label: 'Gedrehte Seiten', value: fmtEighths(report?.pages_shot) , hint: `${fmtEighths(plannedEighths)} geplant` },
        { label: 'Setups', value: report?.total_setups ?? '-' },
      ]) +
      section('Zeiten', definitions([
        { label: 'Crew Call', value: fmtTime(report?.call_time) },
        { label: 'First Shot', value: fmtTime(report?.first_shot) },
        { label: 'Mittagspause', value: lunch > 0 ? `${fmtTime(report.lunch_in)} - ${fmtTime(report.lunch_out)}` : null },
        { label: 'Drehschluss', value: fmtTime(report?.wrap) },
      ]) || hint('Für diesen Tag sind noch keine Zeiten erfasst.')) +
      section('Material', definitions([
        { label: 'Kamerarollen', value: report?.camera_rolls },
        { label: 'Tonrollen', value: report?.sound_rolls },
      ]) || hint('Kein Material erfasst.')) +
      section('Szenen des Tages', table({
        columns: [
          { header: 'Szene', value: (r: any) => r.scene_number, width: '12%' },
          { header: 'Inhalt', value: (r: any) => r.title },
          { header: 'Motiv', value: (r: any) => r.location_name, width: '25%' },
          { header: 'Seiten', value: (r: any) => fmtEighths(r.eighths), align: 'right', width: '12%' },
        ],
        rows: scenes,
        empty: 'Keine Szenen disponiert.',
      }), `${scenes.length} Szenen · ${fmtEighths(plannedEighths)} Seiten geplant`) +
      (paragraph(report?.production_notes) ? section('Drehbericht', paragraph(report.production_notes)) : '') +
      (paragraph(report?.notes) ? section('Interne Notizen', paragraph(report.notes, true)) : ''),
  })

  await sendPdf(res, html, `tagesbericht-tag${day.day_number}-${slug(day.project_title)}.pdf`)
})

// GET /api/projects/:projectId/pdf/shotlist?nach=szene|drehtag
router.get('/projects/:projectId/pdf/shotlist', async (req, res) => {
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const mode: GroupMode = String(req.query.nach || '') === 'drehtag' ? 'drehtag' : 'szene'

  const [{ accentColor }, scenes, days, shots] = await Promise.all([
    getProjectSettings(req.params.projectId),
    db.all(`
      SELECT s.*, l.name as location_name
      FROM scenes s
      LEFT JOIN locations l ON s.location_id = l.id
      WHERE s.project_id = ?
      ORDER BY s.sort_order ASC
    `, [req.params.projectId]),
    db.all('SELECT id, day_number, date FROM shoot_days WHERE project_id = ? ORDER BY day_number ASC', [req.params.projectId]),
    // Drehtag aus dem Drehplan der Szene ableiten (frueheste Zuordnung);
    // shots.shoot_day_id bleibt im Normalfall leer, sonst landete in der
    // Ansicht "nach Drehtagen" alles unter "ohne Drehtag".
    db.all(`
      SELECT sh.*, COALESCE(sh.shoot_day_id, (
        SELECT sds.shoot_day_id FROM shoot_day_scenes sds JOIN shoot_days d ON d.id = sds.shoot_day_id
        WHERE sds.scene_id = sh.scene_id ORDER BY d.day_number ASC LIMIT 1
      )) AS shoot_day_id
      FROM shots sh WHERE sh.project_id = ? ORDER BY sh.sort_order ASC, sh.id ASC
    `, [req.params.projectId]),
  ]) as any[]

  // Storyboards als Daten-URI einbetten: Der Druck laeuft in einem eigenen
  // Browser ohne Sitzung, ein Link auf die geschützte Ausliefer-Route bliebe
  // leer. Fehlt eine Datei, bleibt das Feld leer statt das PDF scheitern zu
  // lassen.
  const storyboardDir = pathMod.join(__dirname, '../../uploads/storyboard')
  for (const shot of shots as any[]) {
    if (!shot.storyboard_url) continue
    try {
      // Seit lib/dateien.ts liegen Storyboards in der Datenbank. Gemessen am
      // 25.10.2026: Vorher wurde nur auf der Platte gesucht, ein neu
      // hochgeladenes Storyboard fehlte in jeder Shotlist.
      const dateiId = dateiIdAus(String(shot.storyboard_url))
      if (dateiId) {
        const datei = await db.get(
          'SELECT mime, content FROM project_files WHERE id = ? AND project_id = ? AND deleted_at IS NULL', [dateiId, req.params.projectId]
        ) as any
        if (datei?.content) {
          // Der Typ kommt vom hochladenden Browser und steht gleich in einem Attribut
          const mime = /^image\/[a-z0-9.+-]+$/i.test(String(datei.mime)) ? datei.mime : 'image/png'
          shot.storyboard = `data:${mime};base64,${Buffer.from(datei.content).toString('base64')}`
        }
        continue
      }
      // Altbestand von vor der Umstellung, sofern der Container ihn überlebt hat
      const file = pathMod.join(storyboardDir, pathMod.basename(String(shot.storyboard_url)))
      if (fileExists(file)) {
        const ext = pathMod.extname(file).toLowerCase().replace('.', '') || 'png'
        shot.storyboard = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${fsMod.readFileSync(file).toString('base64')}`
      }
    } catch (err: any) {
      console.warn('[shotlist] Storyboard nicht lesbar:', err?.message)
    }
  }

  const koepfe = kopfNamen(await koepfeLaden(db, req.params.projectId))
  const html = renderShotlistHtml({
    projectTitle: project.title,
    director: koepfe.regie,
    dop: koepfe.bildgestaltung,
    aufnahmeformat: project.shooting_format,
    bildformat: project.aspect_ratio,
    accent: accentColor,
    mode,
    groups: groupShots(shots, scenes, days, mode),
    allShots: shots,
    scenes,
    days,
  })

  await sendPdf(res, html, `shotlist-${mode}-${slug(project.title)}.pdf`)
})

// GET /api/projects/:projectId/pdf/equipment
router.get('/projects/:projectId/pdf/equipment', async (req, res) => {
  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const [{ accentColor, currency }, lists] = await Promise.all([
    getProjectSettings(req.params.projectId),
    db.all('SELECT * FROM equipment_lists WHERE project_id = ? ORDER BY department ASC, created_at ASC', [req.params.projectId]),
  ]) as any[]

  const columns: Column<any>[] = [
    { header: 'Artikel', value: (r: any) => r.item },
    { header: 'Menge', value: (r: any) => r.quantity, align: 'right', width: '8%' },
    { header: 'Verleiher', value: (r: any) => r.supplier, width: '18%' },
    // Verleih je Tag, Woche oder pauschal (AP B1)
    { header: 'Preis', value: (r: any) => `${fmtMoney(r.rental_per_day_cents, currency)}${r.rate_unit === 'woche' ? ' je Woche' : r.rate_unit === 'pauschal' ? ' pauschal' : ' je Tag'}`, align: 'right', width: '18%' },
    { header: 'Anzahl', value: (r: any) => (r.rate_unit === 'pauschal' ? '-' : `${r.total_days} ${r.rate_unit === 'woche' ? 'Wo.' : 'Tg.'}`), align: 'right', width: '9%' },
    { header: 'Gesamt', value: (r: any) => fmtMoney(r.total_cents, currency), align: 'right', width: '14%' },
    { header: 'Da', value: (r: any) => (r.checked ? '✓' : ''), align: 'center', width: '5%' },
  ]

  let projectTotal = 0
  let itemCount = 0
  let openCount = 0
  const parts: string[] = []

  for (const list of lists) {
    const items = await db.all('SELECT * FROM equipment_items WHERE equipment_list_id = ? ORDER BY sort_order ASC', [list.id]) as any[]
    const listTotal = items.reduce((sum: number, i: any) => sum + (Number(i.total_cents) || 0), 0)
    projectTotal += listTotal
    itemCount += items.length
    openCount += items.filter((i: any) => !i.checked).length

    parts.push(section(
      list.name,
      (list.notes ? definitions([{ label: 'Notiz', value: list.notes, wide: true }]) : '') +
      table({ columns, rows: items, footer: [{ label: `Summe ${list.name}`, value: fmtMoney(listTotal, currency) }] }),
      [list.department, `${items.length} Positionen`, fmtMoney(listTotal, currency)].filter(Boolean).join(' · ')
    ))
  }

  const html = renderDocument({
    kind: 'Equipmentliste',
    title: project.title,
    project: project.title,
    accent: accentColor,
    subtitle: `${lists.length} Listen · ${itemCount} Positionen`,
    meta: [{ label: 'Stand', value: fmtDate(new Date().toISOString()) }],
    body:
      stats([
        { label: 'Positionen', value: itemCount, hint: openCount > 0 ? `${openCount} noch offen` : 'alles abgehakt' },
        { label: 'Listen', value: lists.length },
        { label: 'Kosten gesamt', value: fmtMoney(projectTotal, currency) },
      ]) +
      (parts.join('') || section('Equipment', table({ columns, rows: [], empty: 'Noch keine Equipmentlisten vorhanden.' }))),
  })

  await sendPdf(res, html, `equipment-${slug(project.title)}.pdf`)
})

// ─── Screenplay PDF helpers ───────────────────────────────────────────────────

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// GET /api/projects/:projectId/pdf/screenplay?notes=0|1&paper=a4|letter
//
// Drehbuchsatz nach Industriestandard. Die Paginierung macht screenplayFormat,
// damit Zeilenraster, (MORE)/(CONT'D) und Seitenzahlen exakt sitzen; hier wird
// nur noch gelesen, gruppiert und ausgeliefert.
router.get('/projects/:projectId/pdf/screenplay', async (req, res) => {
  const includeAnnotations = req.query.notes === '1'
  const paper: PaperName = String(req.query.paper || '').toLowerCase() === 'letter' ? 'letter' : 'a4'

  const project = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.projectId]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  // Szenen separat laden: Szenen ohne Blöcke fielen bei einem JOIN über die
  // Blöcke komplett aus dem PDF. Ihre Überschrift wird unten synthetisiert.
  const scenes = await db.all(`
    SELECT id, scene_number, title, int_ext, day_night, omitted
    FROM scenes
    WHERE project_id = ?
    ORDER BY sort_order ASC, scene_number ASC
  `, [req.params.projectId]) as any[]

  // Die aktuelle Fassung (AP A3): Ihre Blöcke tragen das Sternchen, ihr Name
  // und Datum stehen in der Kopfzeile. Die Erstfassung (0) markiert nichts.
  const fassung = await db.get(
    'SELECT id, number, color, created_at FROM script_revisions WHERE project_id = ? ORDER BY number DESC LIMIT 1',
    [req.params.projectId]) as any
  const aktuelle = fassung && Number(fassung.number) > 0 ? Number(fassung.id) : null
  const kopfzeile = aktuelle
    ? `${fassungsName(fassung.color)} - ${new Date(fassung.created_at).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' })}`
    : undefined

  const blocks = await db.all(`
    SELECT sb.scene_id, sb.block_type, sb.content, sb.annotation_color, sb.sort_order, sb.revision_id
    FROM screenplay_blocks sb
    JOIN scenes s ON sb.scene_id = s.id
    WHERE sb.project_id = ?
    ORDER BY s.sort_order ASC, s.scene_number ASC, sb.sort_order ASC
  `, [req.params.projectId]) as any[]

  const bySceneId = new Map<number, any[]>()
  for (const b of blocks) {
    const list = bySceneId.get(b.scene_id)
    if (list) list.push(b)
    else bySceneId.set(b.scene_id, [b])
  }

  // Die Überschrift wird ergänzt, sobald sie fehlt - nicht erst, wenn die
  // Szene ganz leer ist. Gemessen am 24.10.2026: Jede neu angelegte Szene
  // bekam einen leeren Aktionsblock und galt damit als "hat Blöcke", worauf
  // sie ohne INT/EXT, ohne Titel und ohne Tageszeit im PDF stand.
  const sceneInputs: SceneInput[] = scenes.map(scene => ({
    scene_number: scene.scene_number,
    // Eine entfallene Szene steht nur noch mit Nummer und "ENTFÄLLT" da
    blocks: scene.omitted
      ? [{ block_type: 'scene_heading', content: 'ENTFÄLLT', scene_number: scene.scene_number }]
      : (mitUeberschrift(scene, bySceneId.get(scene.id) ?? []) as any[]).map((b) => ({
          ...b,
          geaendert: aktuelle !== null && Number(b.revision_id) === aktuelle,
        })) as SceneInput['blocks'],
  }))

  const scriptPages = layoutScreenplay(sceneInputs, { includeAnnotations })

  // Autor ist das Drehbuch aus dem Stab, ohne Drehbuch keiner (AP ST3).
  // Vorher stand hier die Regie als Autorin.
  const koepfe = kopfNamen(await koepfeLaden(db, req.params.projectId))
  const front: typeof scriptPages = [
    buildTitlePage({
      title: project.title || 'Drehbuch',
      author: koepfe.drehbuch || undefined,
      producer: koepfe.produktion || undefined,
      dateLine: `Stand: ${new Date().toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: 'long', year: 'numeric' })}`,
      draftNote: includeAnnotations ? 'Fassung mit Notizen' : undefined,
    }),
  ]
  const synopsisPage = buildTextPage('Synopsis', project.synopsis)
  if (synopsisPage) front.push(synopsisPage)

  const html = renderScreenplayHtml([...front, ...scriptPages], {
    paper,
    docTitle: `${project.title || 'Drehbuch'} - Drehbuch`,
    header: kopfzeile,
  })

  try {
    const pdf = await generatePdf(html, {
      format: PAPER[paper].cssFormat as 'A4' | 'Letter',
      // Die Geometrie steckt in den Seitenkästen - Chromium darf nichts addieren
      margin: { top: '0', bottom: '0', left: '0', right: '0' },
      footer: false,
    })
    const suffix = includeAnnotations ? '-mit-notizen' : ''
    const slug = dateiname(project.title, 'drehbuch')
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="drehbuch-${slug}${suffix}.pdf"`)
    res.send(pdf)
  } catch (e: any) {
    res.status(500).json({ data: null, error: `PDF-Fehler: ${e.message}` })
  }
})

export default router
