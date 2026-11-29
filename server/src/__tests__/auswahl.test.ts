/**
 * Mehrfachauswahl in Listen (Plan Kino-Ausbau, AP D3).
 *
 * Anlass: Abnahme am 29.11.2026, 20 doppelte Szenen mit Umschalt-Klick: Es
 * waren nur zwei gewählt. Die Seite las "zuletzt gewählt" erst beim Rendern -
 * da stand dort schon die neue Zeile, und der Bereich war eine Zeile lang.
 * Dazu lag die Meldung unten rechts über "Löschen" der Aktionsleiste: Nach
 * "Rückgängig" traf der nächste Klick die Meldung (Fund 356).
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { nachUmschalten } from '../../../client/src/lib/auswahl'

const client = (name: string) => fs.readFileSync(path.join(__dirname, '../../../client/src', name), 'utf-8')
const ids = [11, 12, 13, 14, 15]

describe('umschalten', () => {
  it('ohne Umschalttaste nur die Zeile', () => {
    expect([...nachUmschalten(new Set(), ids, 13, false, null)]).toEqual([13])
    expect([...nachUmschalten(new Set([13]), ids, 13, false, 13)]).toEqual([])
  })

  it('mit Umschalttaste der Bereich seit der letzten Wahl, in beide Richtungen', () => {
    expect([...nachUmschalten(new Set([12]), ids, 15, true, 12)].sort()).toEqual([12, 13, 14, 15])
    expect([...nachUmschalten(new Set([15]), ids, 12, true, 15)].sort()).toEqual([12, 13, 14, 15])
  })

  it('wählt ab, was nicht mehr sichtbar ist', () => {
    expect([...nachUmschalten(new Set([99]), ids, 11, false, 99)]).toEqual([11])
  })

  it('der Haken merkt sich die letzte Wahl, bevor er sie überschreibt', () => {
    const t = client('lib/auswahl.ts')
    expect(t).toMatch(/const zuletzt = letzte\.current\s*\n\s*setRoh\(\(alt\) => nachUmschalten\(alt, ids, id, bereich, zuletzt\)\)/)
  })
})

describe('Aktionsleiste und Meldungen', () => {
  it('die Meldungen stehen über der Leiste, solange sie da ist', () => {
    expect(client('components/Aktionsleiste.tsx')).toMatch(/data-aktionsleiste/)
    expect(client('components/ui/toast.tsx')).toMatch(/data-meldungen/)
    expect(client('index.css')).toMatch(/body:has\(\[data-aktionsleiste\]\) \[data-meldungen\] \{\s*bottom: /)
  })
})
