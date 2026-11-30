/**
 * Zahlen stehen so da, wie man sie hier schreibt (Abnahme, Teil 4).
 *
 * Anlass: Abnahme am 29.11.2026. Anteile der Finanzierung "4.3%", Stunden
 * "12.0h", im Jugendschutz "12.8 Stunden" neben "12,8 Stunden"; im Kostenstand
 * trug die Kostenart 11 nur in der Kalkulation ein Minus, im Endstand nicht;
 * über 40 Komparsen der Dispo stand "1 Person".
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const client = (name: string) => fs.readFileSync(path.join(__dirname, '../../../client/src', name), 'utf-8')

describe('Dezimalkomma', () => {
  it('Anteile der Finanzierung', () => {
    const t = client('pages/Budget.tsx')
    expect(t).not.toMatch(/toFixed\(1\)/)
    expect(t.match(/zahlText\(/g)!.length).toBeGreaterThanOrEqual(3)
  })

  it('Stunden in den Stundenzetteln und im Jugendschutz', () => {
    expect(client('pages/Timesheets.tsx')).toMatch(/function totalMinutesToH[\s\S]{0,90}zahlText\(mins \/ 60, 1\)/)
    expect(client('pages/Vertraege.tsx')).toMatch(/zahlText\(t\.dauerMinuten \/ 60, 1\)/)
  })
})

describe('Kostenart 11 im Kostenstand', () => {
  it('trägt das Minus in Kalkulation, Ist, noch zu erwarten und Endstand', () => {
    const t = client('pages/Kostenstand.tsx')
    expect(t.match(/betragDerArt\(r/g)).toHaveLength(4)
  })
})

describe('Komparserie in der Dispo', () => {
  it('zählt Köpfe, nicht Zeilen', () => {
    expect(client('pages/Tagesdispo.tsx')).toMatch(/const koepfe = entries\.reduce\(/)
    expect(client('pages/Tagesdispo.tsx')).toMatch(/\{koepfe\} \{tt\(koepfe === 1 \? uiT\.person : uiT\.persons\)\}/)
  })
})
