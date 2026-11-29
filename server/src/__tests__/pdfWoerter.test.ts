/**
 * PDFs brechen Wörter nicht mitten im Wort (Abnahme, Teil 4 Professionalität).
 *
 * Anlass: Abnahme am 29.11.2026. Im Dispo-PDF stand über der Besetzung
 * "STATU" / "S" und "KOSTÜ" / "M", in der Auskunft "Darstellervertra" / "g".
 * `overflow-wrap: anywhere` macht jede Spalte beliebig schmal; es ist für
 * Zeichenketten ohne Leerzeichen da (Import, 200 Zeichen), nicht für Wörter.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { auskunftHtml } from '../lib/auskunft'

const auskunftMit = (spalten: string[], zeilen: string[][]) => auskunftHtml({
  name: 'Gesine Paul', funktion: 'Ärztin', projekt: 'SALZWIND', erstellt_am: '2026-11-29', erstellt_von: 'X', verantwortlich: 'Nordlicht',
  posten: [{ bereich: 'Verträge', erklaerung: 'x', eintraege: [], spalten, zeilen }],
} as any)

describe('Auskunft als PDF', () => {
  it('eine Tabelle mit wenigen Spalten behält ihre Wörter ganz', () => {
    const html = auskunftMit(['Vertrag', 'Stand'], [['Darstellervertrag', 'bestätigt']])
    expect(html).toMatch(/<div class="ganz">[\s\S]*Darstellervertrag/)
    expect(html).toMatch(/\.ganz th, \.ganz td \{[^}]*word-break: normal/)
  })

  it('viele Spalten und lange Zeichenketten bleiben auf der Seite', () => {
    const viele = Array.from({ length: 12 }, (_, i) => `Spalte ${i}`)
    expect(auskunftMit(viele, [viele])).not.toMatch(/<div class="ganz">/)
    // Eine Adresse ohne Leerzeichen bekommt Stellen, an denen sie umbrechen darf
    const lang = 'x'.repeat(80)
    expect(auskunftMit(['Vertrag', 'Stand'], [[lang, 'y']])).toContain(`${'x'.repeat(25)}​x`)
  })
})

describe('Auskunft sagt nicht "Verschickt" ohne Versand', () => {
  it('am Vertrag steht, wann der Link freigegeben wurde', () => {
    const quelle = fs.readFileSync(path.join(__dirname, '../lib/auskunft.ts'), 'utf-8')
    const vertraege = quelle.slice(quelle.indexOf("['Vertrag', (z) => text(z.title)]"), quelle.indexOf("['Grund der Ablehnung'"))
    expect(vertraege).toContain("['Freigegeben', (z) => zeitpunkt(z.sent_at)]")
    expect(vertraege).not.toContain('Verschickt')
  })
})

describe('Dispo als PDF', () => {
  it('Spaltenköpfe brechen nicht im Wort', () => {
    const quelle = fs.readFileSync(path.join(__dirname, '../lib/callSheetLayout.ts'), 'utf-8')
    expect(quelle).toMatch(/\n\s*th \{ overflow-wrap: normal; word-break: normal; \}/)
  })
})
