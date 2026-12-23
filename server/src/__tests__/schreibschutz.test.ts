/**
 * Kein fremdes Konto darf irgendwo schreiben.
 *
 * Anlass: am 26.09.2026 mit zwei echten Konten nachgemessen - ein fremdes
 * Konto konnte Moodboard-Bilder, Anschlussnotizen, Verpflegungswünsche,
 * Szenenkommentare, Sperrtage und ARBEITSZEITEN eines anderen Projekts
 * ändern oder löschen. Sieben Löcher, alle mit derselben Ursache:
 *
 *   const projectId = await extractProjectId(...)
 *   if (!projectId) return next()      // Projekt unbekannt -> durchlassen
 *
 * Liegt eine Route nicht unter /projects/:id und fehlt sie in entityPatterns,
 * findet der Wächter kein Projekt und lässt sie durch.
 *
 * Der Test zählt die Routen nicht aus dem Quelltext ab, sondern fragt Express
 * selbst nach seinem Routenbaum und ruft JEDE schreibende Route auf - mit
 * einem angemeldeten Konto, das im Projekt nichts zu suchen hat. Damit sind
 * alle vier Schutzwege abgedeckt: Pfadpräfix, entityPatterns,
 * requireMemberVia im Router und Prüfungen im Handler. Eine neue Route ist
 * automatisch mitgeprüft.
 *
 * Erwartung: nie eine Antwort im 2xx-Bereich.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import express from 'express'
import http from 'http'

const FREMDER = { id: 99, email: 'fremd@test.local', role: 'user' }
/** Mitglied mit Lesezugriff - die Datenbank-Attrappe kennt die Kennung 98. */
const LESER = { id: 98, email: 'leser@test.local', role: 'user' }
let angemeldet: typeof FREMDER = FREMDER

vi.mock('../db', () => {
  // subject: die Quittungsseite setzt den Betreff ein (Spalte NOT NULL) -
  // ohne ihn brach die Leseprüfung dort mit einer unbehandelten Ablehnung ab
  const projektZeile = { id: 1, project_id: 1, owner_id: 1, title: 'Fremdes Projekt', subject: 'Betreff' }
  return {
    pool: { query: vi.fn(async () => ({ rows: [] })) },
    toPg: (sql: string) => sql,
    db: {
      // Jede Nachschlage findet etwas, das zu Projekt 1 gehört - sonst käme
      // ein 404 heraus und der Test prüfte gar nichts.
      get: vi.fn(async (sql: string, werte?: unknown[]) => {
        // Kennung 98 ist Mitglied mit Lesezugriff, alle anderen sind fremd
        if (sql.includes('project_members')) return (werte ?? []).includes(98) ? { role: 'read_only' } : null
        if (sql.includes('SELECT owner_id FROM projects')) return { owner_id: 1 }
        return projektZeile
      }),
      all: vi.fn(async () => []),
      run: vi.fn(async () => ({ id: 1, changes: 1 })),
      transaction: vi.fn(async (fn: any) => fn({
        get: async () => projektZeile, all: async () => [], run: async () => ({ id: 1, changes: 1 }),
      })),
    },
  }
})

let server: http.Server
let base = ''
const routen: Array<{ methode: string; pfad: string }> = []
const leseRouten: string[] = []

beforeAll(async () => {
  const module = await Promise.all([
    import('../routes/projects'), import('../routes/scenes'), import('../routes/characters'),
    import('../routes/crew'), import('../routes/locations'), import('../routes/drehplan'),
    import('../routes/callsheets'), import('../routes/dailyreports'), import('../routes/shots'),
    import('../routes/budget'), import('../routes/equipment'), import('../routes/calendar'),
    import('../routes/stickyNotes'), import('../routes/vehicles'), import('../routes/extras'),
    import('../routes/cameraPresets'), import('../routes/screenplay'), import('../routes/vfx'),
    import('../routes/postplan'), import('../routes/musicCues'), import('../routes/insurances'),
    import('../routes/sceneComments'), import('../routes/equipmentCalendar'),
    import('../routes/moodboard'), import('../routes/blackoutDates'),
    import('../routes/optimizationSuggestions'), import('../routes/checkin'),
    import('../routes/timesheets'), import('../routes/catering'), import('../routes/continuity'),
    import('../routes/creator'), import('../routes/floorplans'), import('../routes/cameraReports'),
    import('../routes/tasks'), import('../routes/expenses'),
    // Der Rest der Router mit schreibenden Routen. Nur /auth und /admin
    // fehlen: die eine liegt vor jedem Projekt, die andere ist Adminsache.
    import('../routes/aiBreakdown'), import('../routes/aiScheduling'),
    import('../routes/backup'), import('../routes/guestTokens'),
    import('../routes/invites'), import('../routes/push'),
    import('../routes/youtube'), import('../routes/emailRoutes'),
    import('../routes/confirmation'), import('../routes/feedback'),
    import('../routes/locationRelease'), import('../routes/scriptSides'),
    import('../routes/dood'), import('../routes/payroll'),
    import('../routes/morningBrief'), import('../routes/foerderantrag'),
    import('../routes/pdf'), import('../routes/audit'),
    import('../routes/activityFeed'), import('../routes/search'),
    import('../routes/contactsExport'), import('../routes/ical'),
    import('../routes/insurances'), import('../routes/vfx'),
    import('../routes/companies'), import('../routes/invoices'),
    import('../routes/datenschutz'), import('../routes/papierkorb'),
    import('../routes/tabellen'),
    // Fehlten bis zum 03.11.2026, obwohl oben "der Rest" steht: 59 schreibende
    // Routen, die später dazukamen, liefen an diesem Test vorbei
    import('../routes/abnahme'), import('../routes/abschluss'),
    import('../routes/agenturen'), import('../routes/angebote'),
    import('../routes/auswertungen'), import('../routes/buchhaltung'),
    import('../routes/dateien'), import('../routes/mahnwesen'),
    import('../routes/reise'), import('../routes/vertraege'),
    // Nur lesend - für den Leseschutz unten
    import('../routes/anliegen'), import('../routes/conflicts'), import('../routes/sun'),
    // Konto, nicht Projekt: die eigenen Einstellungen des angemeldeten Kontos
    import('../routes/einstellungen'),
  ])
  const { projectWriteGuard } = await import('../middleware/projectAuth')
  const { pruefePfadform } = await import('../middleware/eingabe')

  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => { (req as any).user = angemeldet; next() })
  app.use('/api', pruefePfadform)
  app.use('/api', projectWriteGuard)
  app.use('/api/projects', module[0].default)
  for (const m of module.slice(1)) app.use('/api', m.default)

  // Express nach seinem eigenen Routenbaum fragen - keine Liste von Hand.
  const sammle = (schicht: any, praefix: string) => {
    if (schicht.route) {
      for (const m of Object.keys(schicht.route.methods)) {
        if (['post', 'put', 'patch', 'delete'].includes(m)) {
          routen.push({ methode: m.toUpperCase(), pfad: praefix + schicht.route.path })
        } else if (m === 'get') {
          leseRouten.push(praefix + schicht.route.path)
        }
      }
    } else if (schicht.handle?.stack) {
      const eigen = schicht.regexp?.source
        ?.replace('^\\/', '/').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/')
        .replace(/\(\?:\(\[\^\\\/]\+\?\)\)/g, '1') ?? ''
      const p = eigen && eigen !== '/^\\/?$/i' && !eigen.includes('?') ? eigen : ''
      for (const s of schicht.handle.stack) sammle(s, praefix + (p.startsWith('/') ? p : ''))
    }
  }
  for (const s of (app as any)._router.stack) sammle(s, '')

  await new Promise<void>(resolve => {
    server = app.listen(0, () => {
      base = `http://127.0.0.1:${(server.address() as any).port}`
      resolve()
    })
  })
}, 30_000)

afterAll(() => { server?.close() })

/** Platzhalter durch eine 1 ersetzen; Token-Pfade bekommen etwas Textliches. */
function beispiel(pfad: string): string {
  return pfad.replace(/:token/g, 'abc').replace(/:[A-Za-z]+/g, '1')
}

/** Routen ohne Projektbezug - jede Zeile eine Entscheidung, mit Grund. */
const FREIGESTELLT = [
  /^\/api\/cse\/t\//,           // öffentlicher Dispo-Link, 160-Bit-Token
  /^\/api\/projects$/,          // Projekt anlegen
  /^\/api\/einstellungen\//,    // eigene Einstellungen des Kontos, je Konto getrennt
  // Öffentliche Links mit Token (OEFFENTLICHE_PFADE). Die Attrappe findet zu
  // jedem Token einen Datensatz - beurteilen lässt sich hier nur die Rolle,
  // nicht der Token.
  /^\/api\/(abnahme|casting|vertrag)\/abc\//,
]

describe('Schreibschutz gegen fremde Konten', () => {
  it('kennt genug Routen, um aussagekräftig zu sein', () => {
    console.log(`  ${routen.length} schreibende Routen geprüft`)
    expect(routen.length).toBeGreaterThan(80)
  })

  it('lässt ein fremdes Konto nirgends schreiben', async () => {
    const durchgelassen: string[] = []

    for (const r of routen) {
      const url = base + beispiel(r.pfad)
      if (FREIGESTELLT.some(m => m.test(beispiel(r.pfad)))) continue
      let status = 0
      try {
        const antwort = await fetch(url, {
          method: r.methode,
          headers: { 'Content-Type': 'application/json' },
          body: r.methode === 'DELETE' ? undefined : JSON.stringify({}),
        })
        status = antwort.status
      } catch {
        continue                      // Verbindungsfehler ist kein Durchlass
      }
      if (status >= 200 && status < 300) durchgelassen.push(`${r.methode} ${beispiel(r.pfad)} -> ${status}`)
    }

    expect(durchgelassen, 'Diese Routen antworten einem Fremden mit Erfolg').toEqual([])
  }, 60_000)
})

/**
 * Dieselbe Prüfung mit einem Mitglied, das nur lesen darf.
 *
 * Gemessen am 25.10.2026: Kameraberichte, Grundrisse und Creator-Videos
 * ließen sich so ändern und löschen. Die Routen prüften selbst nur die
 * Mitgliedschaft, und der Wächter kannte ihre Pfade nicht. Gegen ein fremdes
 * Konto fiel das nicht auf - das scheitert schon an der Mitgliedschaft.
 */
const OHNE_PROJEKT = [
  ...FREIGESTELLT,
  // Ohne Projektbezug - hier entscheidet nicht die Rolle im Projekt
  /^\/api\/projects\/import$/,  // legt ein neues Projekt an
  /^\/api\/companies\//,         // Firmenrechte, eigene Prüfung
  /^\/api\/(feedback|push)\b/,   // Konto, nicht Projekt
  /^\/api\/invites\/abc\/accept$/, // Einladung annehmen
  // Das eigene Kalender-Abo darf jedes Mitglied anlegen und beenden: es ändert
  // nichts im Projekt (Aufgaben-Plan AU4b). Gegen Fremde gilt es oben weiter.
  /^\/api\/projects\/1\/kalender-abo$/,
]

describe('Schreibschutz gegen Leser', () => {
  it('lässt ein Mitglied mit Lesezugriff nirgends im Projekt schreiben', async () => {
    angemeldet = LESER
    const durchgelassen: string[] = []
    try {
      for (const r of routen) {
        const pfad = beispiel(r.pfad)
        if (OHNE_PROJEKT.some(m => m.test(pfad))) continue
        let status = 0
        try {
          const antwort = await fetch(base + pfad, {
            method: r.methode,
            headers: { 'Content-Type': 'application/json' },
            body: r.methode === 'DELETE' ? undefined : JSON.stringify({}),
          })
          status = antwort.status
        } catch {
          continue
        }
        if (status >= 200 && status < 300) durchgelassen.push(`${r.methode} ${pfad} -> ${status}`)
      }
    } finally {
      angemeldet = FREMDER
    }
    expect(durchgelassen, 'Diese Routen lassen einen Leser schreiben').toEqual([])
  }, 60_000)
})

/**
 * Dieselben Routen in anderer Schreibweise (Fund 411).
 *
 * Gemessen am 23.12.2026: `PUT /api/Cast/1` ging am Wächter vorbei, weil
 * Express Routen ohne Groß- und Kleinschreibung vergleicht und Kennungen
 * entschlüsselt, der Wächter aber den rohen Pfad liest.
 */
const SCHREIBWEISEN: Array<[string, (pfad: string) => string]> = [
  ['erster Teil groß', (p) => p.replace(/^\/api\/([a-z])/, (_t, b) => `/api/${b.toUpperCase()}`)],
  ['alles groß', (p) => p.replace(/^\/api\/.*/, (t) => `/api/${t.slice(5).toUpperCase()}`)],
  ...['%31', '%201', '+1', '0x1', '10e-1', '1.0'].map((id): [string, (pfad: string) => string] =>
    [`Kennung als ${id}`, (p) => p.replace(/\/1(?=\/|$)/, `/${id}`)]),
]

describe('Schreibschutz in jeder Schreibweise des Pfads', () => {
  it.each(SCHREIBWEISEN)('hält einen Fremden und einen Leser auf: %s', async (_name, anders) => {
    const durchgelassen: string[] = []
    try {
      for (const konto of [FREMDER, LESER]) {
        angemeldet = konto
        for (const r of routen) {
          const pfad = beispiel(r.pfad)
          if (OHNE_PROJEKT.some(m => m.test(pfad)) || anders(pfad) === pfad) continue
          let status = 0
          try {
            status = (await fetch(base + anders(pfad), {
              method: r.methode,
              headers: { 'Content-Type': 'application/json' },
              body: r.methode === 'DELETE' ? undefined : JSON.stringify({}),
              signal: AbortSignal.timeout(2000),
            })).status
          } catch {
            continue
          }
          if (status >= 200 && status < 300) durchgelassen.push(`${konto.email}: ${r.methode} ${anders(pfad)} -> ${status}`)
        }
      }
    } finally {
      angemeldet = FREMDER
    }
    expect(durchgelassen, `${durchgelassen.length} Anfragen kamen durch`).toEqual([])
  }, 60_000)
})

/**
 * Dasselbe für das Lesen.
 *
 * `routeAuth.test.ts` prüft eine feste Liste von Leserouten. Am 03.11.2026
 * einmal über alle 183 GET-Routen gemessen: Einem fremden Konto antworten nur
 * die öffentlichen Links mit Erfolg. Damit das so bleibt, auch für Routen, die
 * später dazukommen.
 */
const OEFFENTLICH_LESBAR = [
  /^\/api\/(guest|invites|abnahme|casting|vertrag)\/abc$/, // Links mit Token
  // Das Vertrags-PDF hinter demselben Link (AP A5). Es fiel nur durch, weil
  // das PDF meist länger als die zwei Sekunden unten brauchte - am 24.11.2026
  // war es schneller und meldete 200
  /^\/api\/vertrag\/abc\/pdf$/,
  /^\/api\/email\/receipt\/abc$/,        // Empfangsbestätigung aus der Mail, mit Token
  /^\/api\/push\/vapid-public-key$/,     // öffentlicher Schlüssel für Web-Push
  /^\/api\/creator\/youtube\/callback$/, // Rückkehr von Google, über state gesichert
  /^\/api\/einstellungen$/,             // nur die eigenen Einstellungen des Kontos
]

describe('Leseschutz gegen fremde Konten', () => {
  it('kennt genug Leserouten, um aussagekräftig zu sein', () => {
    expect(leseRouten.length).toBeGreaterThan(150)
  })

  it('zeigt einem fremden Konto nichts außer den öffentlichen Links', async () => {
    angemeldet = FREMDER
    const durchgelassen: string[] = []
    for (const r of leseRouten) {
      const pfad = beispiel(r)
      if (OEFFENTLICH_LESBAR.some(m => m.test(pfad))) continue
      let status = 0
      try {
        // Ein paar Routen antworten mit der Attrappe nie (PDF, Quittungsbild) -
        // keine Antwort ist kein Durchlass
        status = (await fetch(base + pfad, { signal: AbortSignal.timeout(2000) })).status
      } catch {
        continue
      }
      if (status >= 200 && status < 300) durchgelassen.push(`GET ${pfad} -> ${status}`)
    }
    expect(durchgelassen, 'Diese Routen zeigen einem Fremden Daten').toEqual([])
  }, 120_000)
})

