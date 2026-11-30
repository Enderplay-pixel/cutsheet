/**
 * Die deutsche Oberfläche ist deutsch (Abnahme, Teil 4 "Sprache").
 *
 * Der Suchlauf der Abnahme als Test: kein Gedankenstrich, echte Umlaute, keine
 * englischen Reste. Am 29.11.2026 standen dort noch Timesheets, Wrap,
 * Mahlzeit-Penalty, Turnaround, First Shot, Circle Takes, Script Sides,
 * Meeting und "Sperrtage Cast". Fachwörter des Sets (Call, Take, Crew,
 * Continuity, Day out of Days) bleiben.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const CLIENT = path.join(__dirname, '../../../client/src')
const dateien = (ordner: string): string[] => fs.readdirSync(ordner, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? dateien(path.join(ordner, e.name)) : /\.ts$/.test(e.name) ? [path.join(ordner, e.name)] : []))
const texte = [...dateien(path.join(CLIENT, 'lib/texte')), path.join(CLIENT, 'lib/i18n.ts'), path.join(__dirname, '../lib/meldungenText.ts')]

/** Alle deutschen Texte: [Datei, Text] */
const deutsch = texte.flatMap((f) => [...fs.readFileSync(f, 'utf-8').matchAll(/de:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`([^`]*)`)/g)]
  .map((m) => [path.basename(f), m[1] ?? m[2] ?? m[3] ?? ''] as const))

const funde = (muster: RegExp) => deutsch.filter(([, t]) => muster.test(t.replace(/\{[^}]*\}/g, ''))).map(([f, t]) => `${f}: ${t.slice(0, 80)}`)

describe('Sprach-Suchlauf', () => {
  it('liest alle Texte', () => {
    expect(deutsch.length).toBeGreaterThan(2500)
  })

  it('kein Gedankenstrich', () => {
    expect(funde(/[–—]/)).toEqual([])
  })

  it('echte Umlaute', () => {
    expect(funde(/\b(fuer|ueber\w*|koenn\w*|moeglich\w*|muess\w*|wuerd\w*|zurueck\w*|loesch\w*|aender\w*|hinzufueg\w*|gueltig\w*|naechst\w*|spaet\w*|schliess\w*|groess\w*|fuenf|laeuft|uebernehm\w*|pruef\w*|bestaetig\w*|waehl\w*|oeffn\w*|hoechst\w*|verfueg\w*)\b/i)).toEqual([])
  })

  it('keine englischen Reste', () => {
    expect(funde(/\b(Timesheets?|Wrap|Penalt\w+|Turnaround\w*|First Shot|Circle\w*|Script Sides|Meeting|Sperrtage Cast|Login\w*|Download)\b/)).toEqual([])
  })

  it('auch nicht auf der Seite der Stundenzettel, die ihre Texte selbst trägt', () => {
    const t = fs.readFileSync(path.join(CLIENT, 'pages/Timesheets.tsx'), 'utf-8')
    expect(t).not.toMatch(/Wrap \$\{|>Wrap|>Timesheets?<|Penalt(y|ies)<|Timesheets? (hinzu|für)|Turnaround-/)
    expect(t).not.toMatch(/(aria-label|placeholder|title)=(\{`|")[^"`]*(Timesheet|Wrap|Penalt)/)
  })
})
