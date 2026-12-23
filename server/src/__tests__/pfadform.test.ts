/**
 * Nur eine Schreibweise je Adresse (Fund 411).
 *
 * `pruefePfadform` steht vor allen Wächtern und weist ab, was Express zwar
 * einer Route zuordnet, die Wächter aber anders lesen. Hier: dass keine echte
 * Adresse darunter fällt. Ob die Wächter halten, prüft schreibschutz.test.ts.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { istPfadform } from '../middleware/eingabe'

const SRC = path.join(__dirname, '..')

/** Alle Pfade, die ein Router anmeldet - aus dem Quelltext, damit keine Datei fehlt. */
function routenpfade(): Array<{ datei: string; pfad: string }> {
  return fs.readdirSync(path.join(SRC, 'routes')).filter((d) => d.endsWith('.ts')).flatMap((datei) => {
    const text = fs.readFileSync(path.join(SRC, 'routes', datei), 'utf8')
    return [...text.matchAll(/router\.(?:get|post|put|patch|delete)\(\s*(\[[^\]]*\]|'[^']+')/g)]
      .flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)])
      .map((m) => ({ datei, pfad: m[1] }))
  })
}

/** Unter welchem Pfad index.ts den Router einbindet. */
function praefix(datei: string): string {
  const index = fs.readFileSync(path.join(SRC, 'index.ts'), 'utf8')
  const name = index.match(new RegExp(`import (\\w+)(?:, \\{[^}]*\\})? from './routes/${datei.replace('.ts', '')}'`))?.[1]
  const wo = name && index.match(new RegExp(`app\\.use\\('/api([^']*)', ${name}\\)`))?.[1]
  return wo || ''
}

/** Parameter, die keine Zahl tragen: was dort wirklich steht. */
const FREI: Record<string, string> = {
  token: 'Ab%20C9-_x', schluessel: 'aB3_-x', sid: '5f3a9c1e-0b7d-4a1c-9e2f-1234567890ab',
  art: 'crew', liste: 'kostuem',
}

describe('Schreibweise der Adressen', () => {
  const alle = routenpfade()

  it('findet die Routen', () => {
    expect(alle.length).toBeGreaterThan(400)
  })

  it('lässt jede Route durch, mit echten Kennungen und Schlüsseln', () => {
    const abgewiesen = alle
      .map(({ datei, pfad }) => praefix(datei) + pfad.replace(/:([A-Za-z]+)/g, (_t, name) => FREI[name] ?? '42'))
      .filter((pfad) => !istPfadform(pfad))
    expect(abgewiesen).toEqual([])
  })

  it.each([
    '/cast/5', '/projects/7/', '/projects/import', '/projects/7/audit/export.csv', '/import/crew/vorlage.csv',
    '/kalender-abo/aB3_-x.ics', '/invites/ABC', '/', '/projects',
  ])('gilt: %s', (pfad) => expect(istPfadform(pfad)).toBe(true))

  it.each([
    '/Cast/5', '/cast/%35', '/cast/%205', '/cast/+5', '/cast/-5', '/cast/0x5', '/cast/5.0', '/cast/50e-1', '/cast/5abc',
    '/Projects/7/budget-versions', '/projects/7/Budget-versions', '/projects/%37/budget-versions',
    '/auth/2FA', '/auth/2fa5', '/abnahme/abc/Entscheiden', '/Abnahme/abc', '/cast/%zz', '/projects/7/invites/A',
  ])('gilt nicht: %s', (pfad) => expect(istPfadform(pfad)).toBe(false))

  it('steht vor allen Wächtern', () => {
    const index = fs.readFileSync(path.join(SRC, 'index.ts'), 'utf8')
    const stelle = index.indexOf("app.use('/api', pruefePfadform)")
    expect(stelle).toBeGreaterThan(0)
    for (const waechter of ['projectWriteGuard', 'aenderungenProtokollieren', 'gagenschutz', 'papierkorbWaechter']) {
      expect(index.indexOf(`app.use('/api', ${waechter})`), waechter).toBeGreaterThan(stelle)
    }
  })
})
