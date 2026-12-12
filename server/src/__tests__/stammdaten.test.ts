import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import express from 'express'
import http from 'http'
import fs from 'fs'
import path from 'path'

/** Projekt 1 gehört Konto 1; die Rollen der übrigen Konten wie in 767. */
const MITGLIEDER: Record<number, string> = { 4: 'producer', 5: 'director', 6: 'dept_head', 8: 'read_only' }

vi.mock('../db', () => ({
  pool: { query: vi.fn(async () => ({ rows: [] })) },
  toPg: (sql: string) => sql,
  db: {
    get: vi.fn(async (sql: string, werte?: unknown[]) => {
      if (sql.includes('project_members')) {
        const rolle = MITGLIEDER[Number((werte ?? [])[1])]
        return rolle ? { role: rolle } : null
      }
      if (sql.includes('SELECT owner_id FROM projects')) return { owner_id: 1 }
      if (sql.includes('FROM projects WHERE id')) {
        return { id: 1, owner_id: 1, title: 'SALZWIND', synopsis: 'Alt', length_minutes: 118, status: 'Vorproduktion', format: 'Spielfilm', shoot_start: null, company_id: 7 }
      }
      // Kunde 11 gehört zur Firma 7 des Projekts, jeder andere nicht (AP ST6)
      if (sql.includes('FROM company_clients WHERE id = ? AND company_id = ?')) {
        return (werte ?? [])[0] === 11 && (werte ?? [])[1] === 7 ? { id: 11 } : undefined
      }
      return undefined
    }),
    all: vi.fn(async () => []),
    run: vi.fn(async () => ({})),
  },
}))

// requireAuth will ein signiertes Token. Hier zählt nur, wer angemeldet ist.
vi.mock('../middleware/auth', async (original) => {
  const echt = await original() as any
  return {
    ...echt,
    requireAuth: (req: any, res: any, next: any) =>
      req.user ? next() : res.status(401).json({ data: null, error: 'Nicht authentifiziert' }),
  }
})

/**
 * Stammdaten nur plausibel speichern. Testbericht SALZWIND (09.11.2026):
 * Laufzeit -5, Drehschluss vor Drehbeginn und das Jahr 42027 wurden
 * ohne Warnung gespeichert.
 */
describe('Stammdaten prüfen', () => {
  it('weist eine negative oder absurde Laufzeit ab', async () => {
    const { stammdatenFehler } = await import('../routes/projects')
    expect(stammdatenFehler(-5, null, null)).toContain('Laufzeit')
    expect(stammdatenFehler(20000, null, null)).toContain('Laufzeit')
    expect(stammdatenFehler('abc', null, null)).toContain('Laufzeit')
    expect(stammdatenFehler(118, null, null)).toBeNull()
    expect(stammdatenFehler(null, null, null)).toBeNull()
  })

  it('weist ein unmögliches Jahr und ein falsches Datum ab', async () => {
    const { stammdatenFehler } = await import('../routes/projects')
    expect(stammdatenFehler(null, '42027-03-01', null)).toContain('Drehbeginn')
    expect(stammdatenFehler(null, '2027-02-30', null)).toContain('Drehbeginn')
    expect(stammdatenFehler(null, null, '1850-01-01')).toContain('Drehschluss')
  })

  it('weist einen Drehschluss vor dem Drehbeginn ab', async () => {
    const { stammdatenFehler } = await import('../routes/projects')
    expect(stammdatenFehler(null, '2027-03-26', '2027-03-01')).toBe('Der Drehschluss liegt vor dem Drehbeginn')
    expect(stammdatenFehler(null, '2027-03-01', '2027-03-26')).toBeNull()
    expect(stammdatenFehler(null, '2027-03-01', '2027-03-01')).toBeNull()
  })

  // Sprachen, Aufnahme- und Bildformat je höchstens 200 Zeichen (AP ST4)
  it('weist zu lange Sprachen, Aufnahme- und Bildformate ab', async () => {
    const { werkFehler } = await import('../routes/projects')
    const lang = 'x'.repeat(201)
    expect(werkFehler({ languages: lang })).toBe('Die Sprachen haben höchstens 200 Zeichen')
    expect(werkFehler({ shooting_format: lang })).toBe('Das Aufnahmeformat hat höchstens 200 Zeichen')
    expect(werkFehler({ aspect_ratio: lang })).toBe('Das Bildformat hat höchstens 200 Zeichen')
    expect(werkFehler({ languages: 'x'.repeat(200), aspect_ratio: '1.43:1, geschützt 1.90:1 und 2.39:1', shooting_format: null })).toBeNull()
  })
})

/**
 * Rechte nach Rolle (Plan Seitenaufbau Stammdaten, E3, AP ST2). Gemessen am
 * 05.12.2026 auf 767: Regie und Abteilungsleitung änderten Titel und Status,
 * die Produktion durfte die Einstellungen nicht ändern, und die Meldung an
 * Regie und Abteilungsleitung nannte die falsche Stufe.
 */
describe('Rechte der Stammdaten je Rolle', () => {
  const KONTEN: Record<string, { id: number; email: string; role: string }> = {
    admin: { id: 1, email: 'admin@test.local', role: 'user' },
    producer: { id: 4, email: 'produktion@test.local', role: 'user' },
    director: { id: 5, email: 'regie@test.local', role: 'user' },
    dept_head: { id: 6, email: 'abteilung@test.local', role: 'user' },
    read_only: { id: 8, email: 'leser@test.local', role: 'user' },
  }
  let angemeldet = KONTEN.admin
  let server: http.Server
  let basis = ''

  beforeAll(async () => {
    const projekte = (await import('../routes/projects')).default
    const { projectWriteGuard } = await import('../middleware/projectAuth')
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => { (req as any).user = angemeldet; next() })
    app.use('/api', projectWriteGuard)
    app.use('/api/projects', projekte)
    await new Promise<void>((fertig) => {
      server = app.listen(0, () => {
        basis = `http://127.0.0.1:${(server.address() as any).port}`
        fertig()
      })
    })
  })
  afterAll(() => { server?.close() })

  async function ruf(rolle: string, methode: string, pfad: string, rumpf?: object) {
    angemeldet = KONTEN[rolle]
    const r = await fetch(basis + pfad, {
      method: methode,
      headers: { 'Content-Type': 'application/json' },
      body: rumpf ? JSON.stringify(rumpf) : undefined,
    })
    const j = await r.json() as any
    return `${r.status}${j.error ? ' ' + j.error : ''}`
  }

  const LESEN = '403 Du hast nur Lesezugriff auf dieses Projekt.'
  const PRODUKTION = '403 Nur die Produktion kann das ändern.'
  const REGIE = '403 Nur Regie und Produktion können das ändern.'

  // Spalten: admin, producer, director, dept_head, read_only
  const MATRIX: Array<[string, string, string, object, string[]]> = [
    ['Titel', 'PUT', '/api/projects/1', { title: 'Neu' }, ['200', '200', PRODUKTION, PRODUKTION, LESEN]],
    ['Sprachen', 'PUT', '/api/projects/1', { languages: 'Deutsch, Polnisch' }, ['200', '200', PRODUKTION, PRODUKTION, LESEN]],
    ['Kurzinhalt', 'PUT', '/api/projects/1', { synopsis: 'Neu' }, ['200', '200', '200', REGIE, LESEN]],
    ['Bildformat', 'PUT', '/api/projects/1', { aspect_ratio: '2.39:1' }, ['200', '200', '200', '200', LESEN]],
    ['Einstellungen', 'PUT', '/api/projects/1/settings', { currency: 'USD' }, ['200', '200', PRODUKTION, PRODUKTION, PRODUKTION]],
    // Produktionsfirma weiter nur Besitz, Admin und Produktion (AP ST5)
    ['Firma', 'PATCH', '/api/projects/1/company', { company_id: null }, ['200', '200', PRODUKTION, PRODUKTION, LESEN]],
    // Auftraggeber wie die Firma (AP ST6)
    ['Auftraggeber', 'PATCH', '/api/projects/1/client', { client_id: 11 }, ['200', '200', PRODUKTION, PRODUKTION, LESEN]],
  ]

  for (const [was, methode, pfad, rumpf, erwartet] of MATRIX) {
    it(`${was}: Codes und Meldungen je Rolle`, async () => {
      const ist: string[] = []
      for (const rolle of Object.keys(KONTEN)) ist.push(await ruf(rolle, methode, pfad, rumpf))
      expect(ist).toEqual(erwartet)
    })
  }

  it('lässt die Regie den Kurzinhalt speichern, auch wenn der unveränderte Titel mitkommt', async () => {
    expect(await ruf('director', 'PUT', '/api/projects/1', { title: 'SALZWIND', length_minutes: '118', shoot_start: '', synopsis: 'Neu' })).toBe('200')
    expect(await ruf('director', 'PUT', '/api/projects/1', { title: 'SALZWIND', status: 'Produktion', synopsis: 'Neu' })).toBe(PRODUKTION)
  })

  it('speichert Sprachen, Aufnahme- und Bildformat; zu lang 400', async () => {
    const { db } = await import('../db')
    const werk = { languages: 'Deutsch, Polnisch', shooting_format: '35 mm', aspect_ratio: '1.43:1, geschützt 1.90:1 und 2.39:1' }
    expect(await ruf('producer', 'PUT', '/api/projects/1', werk)).toBe('200')
    const update = vi.mocked(db.run).mock.calls.filter(([sql]) => String(sql).includes('UPDATE projects SET')).at(-1)!
    expect(update[0]).toContain('languages=?, shooting_format=?, aspect_ratio=?')
    expect(update[1]).toEqual(expect.arrayContaining(Object.values(werk)))
    expect(await ruf('producer', 'PUT', '/api/projects/1', { aspect_ratio: 'x'.repeat(201) })).toBe('400 Das Bildformat hat höchstens 200 Zeichen')
  })

  // Ein Kunde einer fremden Firma stünde mit Anschrift auf der Rechnung zum Projekt (AP ST6)
  it('nimmt als Auftraggeber nur einen Kunden der Firma des Projekts', async () => {
    const { db } = await import('../db')
    const FREMD = '400 Der Auftraggeber gehört nicht zur Firma des Projekts'
    expect(await ruf('producer', 'PATCH', '/api/projects/1/client', { client_id: 11 })).toBe('200')
    const update = vi.mocked(db.run).mock.calls.filter(([sql]) => String(sql).includes('SET client_id = ?')).at(-1)!
    expect(update[1]).toEqual([11, 1])
    expect(await ruf('producer', 'PATCH', '/api/projects/1/client', { client_id: 12 })).toBe(FREMD)
    expect(await ruf('producer', 'PATCH', '/api/projects/1/client', { client_id: 'x' })).toBe(FREMD)
    expect(await ruf('producer', 'PATCH', '/api/projects/1/client', { client_id: null })).toBe('200')
  })

  it('nennt bei mehreren gesperrten Feldern die Stufe, die alle erlaubt', async () => {
    expect(await ruf('dept_head', 'PUT', '/api/projects/1', { synopsis: 'Neu', title: 'Neu' })).toBe(PRODUKTION)
  })

  // Geld und Absicherung nur ab Produktion (AP ST7, E7); lib/gagenschutz.ts
  // sperrt den Pfad zusätzlich (gagenschutz.test.ts)
  it('zeigt Geld und Absicherung nur ab Produktion', async () => {
    const GELD = '403 Gagen, Kalkulation und Verträge sieht nur die Produktion.'
    const ist: string[] = []
    for (const rolle of Object.keys(KONTEN)) ist.push(await ruf(rolle, 'GET', '/api/projects/1/absicherung'))
    expect(ist).toEqual(['200', '200', GELD, GELD, GELD])
    // Ohne Mitgliedschaft: kein Zugriff, nicht "nur die Produktion"
    KONTEN.fremd = { id: 9, email: 'fremd@test.local', role: 'user' }
    try {
      expect(await ruf('fremd', 'GET', '/api/projects/1/absicherung')).toBe('403 Kein Zugriff auf dieses Projekt')
    } finally { delete KONTEN.fremd }
  })

  it('schickt ohne Kalkulation, Finanzierung und Versicherung keine Nullen', async () => {
    angemeldet = KONTEN.producer
    const j = await (await fetch(basis + '/api/projects/1/absicherung')).json() as any
    expect(j.data).toEqual({
      herstellungskosten: null, finanzierung: null, foerderer: [], kennzeichen_fehlen: 0, versicherungen: [], versicherungshinweis: null,
    })
  })

  it('schickt in GET /:id die schreibbaren Felder der Rolle', async () => {
    const felder: Record<string, string[]> = {}
    for (const rolle of Object.keys(KONTEN)) {
      angemeldet = KONTEN[rolle]
      const j = await (await fetch(basis + '/api/projects/1')).json() as any
      felder[rolle] = j.data.schreibbare_felder
    }
    expect(felder.admin).toContain('title')
    expect(felder.admin).toContain('settings')
    expect(felder.producer).toEqual(felder.admin)
    expect(felder.director).toEqual(['synopsis', 'shooting_format', 'aspect_ratio'])
    expect(felder.dept_head).toEqual(['shooting_format', 'aspect_ratio'])
    expect(felder.read_only).toEqual([])
  })

  it('Meldungen des Servers lauten wie die Texte der Seite', async () => {
    const { MELDUNGEN } = await import('../lib/meldungenText')
    const quelle = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'client', 'src', 'lib', 'texte', 'Stammdaten.ts'), 'utf8')
    const text = (schluessel: string) => {
      const zeile = quelle.split('\n').find((z) => z.trim().startsWith(`${schluessel}:`)) ?? ''
      const wert = (sprache: string) => zeile.match(new RegExp(`${sprache}: (['"])(.*?)\\1`))?.[2]
      return { de: wert('de'), en: wert('en'), fr: wert('fr') }
    }
    for (const [schluessel, stufe] of [['nurProduktion', 'Nur die Produktion kann das ändern.'], ['nurRegie', 'Nur Regie und Produktion können das ändern.'], ['nurLesen', 'Du hast nur Lesezugriff auf dieses Projekt.']]) {
      const t = text(schluessel)
      expect(t.de).toBe(stufe)
      expect({ en: t.en, fr: t.fr }).toEqual(MELDUNGEN[stufe])
    }
  })
})
