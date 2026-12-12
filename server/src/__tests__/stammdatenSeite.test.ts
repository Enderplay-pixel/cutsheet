/**
 * Quelltext-Test der Stammdaten-Seite (Plan "CutSheet Seitenaufbau -
 * Stammdaten", AP ST8): Jeder Text steht in allen drei Sprachen, und jedes
 * Ziel der Einführung hat einen Anker auf der Seite. Seit ST8 heißen die
 * Abschnitte anders (werk, koepfe, zeitplan, regeln); ein vergessener Anker
 * ließe den Schritt still wegfallen.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { stammdatenT } from '../../../client/src/lib/texte/Stammdaten'
import { uebersicht } from '../../../client/src/lib/texte/einfuehrungen/uebersicht'
import { creator } from '../../../client/src/lib/texte/einfuehrungen/creator'

const client = path.join(__dirname, '../../../client/src')
const SPRACHEN = ['de', 'en', 'fr'] as const

/** Anker der Seite: `data-einfuehrung="x"` und `anker="x"` (Abschnitt setzt ihn selbst) */
function ankerDerSeite(): Set<string> {
  const ordner = path.join(client, 'components/stammdaten')
  const dateien = [path.join(client, 'pages/Stammdaten.tsx'), ...fs.readdirSync(ordner).filter(f => f.endsWith('.tsx')).map(f => path.join(ordner, f))]
  const gefunden = new Set<string>()
  for (const datei of dateien) {
    const text = fs.readFileSync(datei, 'utf-8')
    for (const m of text.matchAll(/(?:data-einfuehrung|anker)="([^"]+)"/g)) gefunden.add(m[1])
  }
  return gefunden
}

/** Alle Texte, auch die verschachtelten (Währungen) */
function texte(objekt: Record<string, any>, praefix = ''): [string, Record<string, unknown>][] {
  return Object.entries(objekt).flatMap(([k, v]) =>
    SPRACHEN.every(s => s in v) ? [[praefix + k, v] as [string, Record<string, unknown>]] : texte(v, `${praefix}${k}.`))
}

describe('Stammdaten: Texte', () => {
  const alle = texte(stammdatenT)

  it('jeder Schlüssel in allen drei Sprachen, keiner leer', () => {
    expect(alle.length).toBeGreaterThan(100)
    const fehlen = alle.filter(([, t]) => SPRACHEN.some(s => typeof t[s] !== 'string' || !(t[s] as string).trim())).map(([k]) => k)
    expect(fehlen).toEqual([])
  })

  it('Platzhalter stehen in allen drei Sprachen gleich', () => {
    const platzhalter = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
    const abweichend = alle.filter(([, t]) => new Set(SPRACHEN.map(s => platzhalter(t[s] as string))).size > 1).map(([k]) => k)
    expect(abweichend).toEqual([])
  })

  it('masterT ist umgezogen: lib/i18n.ts hat keinen eigenen Block mehr, niemand liest ihn', () => {
    expect(fs.readFileSync(path.join(client, 'lib/i18n.ts'), 'utf-8')).not.toMatch(/export const masterT\b/)
    const leser = [path.join(client, 'pages/Stammdaten.tsx'), ...fs.readdirSync(path.join(client, 'components/stammdaten')).map(f => path.join(client, 'components/stammdaten', f))]
      .filter(d => fs.readFileSync(d, 'utf-8').includes('masterT'))
    expect(leser).toEqual([])
  })
})

describe('Stammdaten: Einführung', () => {
  const anker = ankerDerSeite()
  // "titel" fällt auf die Überschrift der Seite zurück (lib/einfuehrung.ts)
  const ohneAnker = (schritte: { ziel?: string }[]) => schritte.map(s => s.ziel ?? '').filter(z => z !== 'titel' && !anker.has(z))

  it('jedes Ziel hat einen Anker auf der Seite', () => {
    expect(ohneAnker(uebersicht.stammdaten)).toEqual([])
  })

  it('die Creator-Fassung zeigt auf dieselben Anker', () => {
    expect(ohneAnker(creator['creator:stammdaten'])).toEqual([])
  })

  it('jeder der sieben Abschnitte hat einen Schritt, in der Reihenfolge der Seite', () => {
    expect(uebersicht.stammdaten.map(s => s.ziel)).toEqual(['titel', 'werk', 'koepfe', 'zeitplan', 'technik', 'absicherung', 'regeln', 'team'])
  })
})
