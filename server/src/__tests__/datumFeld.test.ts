/**
 * Ein getipptes Datum gilt erst, wenn es fertig ist (Fund 346).
 *
 * Anlass: Abnahme am 29.11.2026. Chrome meldet beim Tippen von "2026" vier
 * vollständige Daten: 0002, 0020, 0202 und 2026. Die Genehmigung am Motiv
 * schickte jedes davon; der Server lehnte die ersten drei ab, und die Seite
 * zeigte dreimal "Die Genehmigung endet vor ihrem Beginn" - gespeichert war
 * am Ende trotzdem alles.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fertigesDatum } from '../../../client/src/lib/datumFeld'

describe('getipptes Datum', () => {
  it('nimmt nur Jahre, die schon fertig getippt sind', () => {
    for (const halb of ['', '0002-12-14', '0020-12-14', '0202-12-14', '2026-12', '42026-12-14']) expect(fertigesDatum(halb)).toBe(false)
    for (const ganz of ['2026-12-14', '1999-01-01']) expect(fertigesDatum(ganz)).toBe(true)
  })

  it('die Genehmigung am Motiv speichert ein Datum verzögert und nur fertig', () => {
    const seite = fs.readFileSync(path.join(__dirname, '../../../client/src/pages/Motive.tsx'), 'utf-8')
    const zeile = seite.slice(seite.indexOf('function GenehmigungZeile'), seite.indexOf('function GenehmigungZeile') + 4500)
    expect(zeile).toMatch(/fertigesDatum\(/)
    expect(zeile).toMatch(/useAutosave\(/)
    expect(zeile).not.toMatch(/\\d\{4\}-\\d\{2\}/)
  })
})
