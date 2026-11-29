/**
 * Die Grenze von "Automatisch einteilen" (AP A2).
 *
 * Anlass: Abnahme am 29.11.2026. Der Dialog nahm "1 7/8" nicht an - so schreibt
 * die App Seiten überall - und sperrte bei "1 7/8", "Unsinn", "0" und "-2" nur
 * die Knöpfe, ohne ein Wort.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { grenzeLesen } from '../../../client/src/lib/seiten'

describe('grenzeLesen', () => {
  it('liest Seiten als ganze Zahl, in Achteln und als Dezimalzahl', () => {
    expect(['4', '1 7/8', '7/8', '1,875', '1.5', ' 2 '].map((t) => grenzeLesen(t, 'achtel'))).toEqual([32, 15, 7, 15, 12, 16])
  })
  it('liest Minuten', () => {
    expect(['480', '90,4'].map((t) => grenzeLesen(t, 'minuten'))).toEqual([480, 90])
  })
  it('gibt null, wenn es keine Zahl über 0 ist', () => {
    for (const t of ['', 'Unsinn', '0', '-2', '0/8', '1 7/9', 'NaN', '1,2,3']) expect(grenzeLesen(t, 'achtel'), t).toBeNull()
    for (const t of ['', 'Unsinn', '0', '-30', '1 7/8']) expect(grenzeLesen(t, 'minuten'), t).toBeNull()
  })
  it('der Dialog sagt, warum es nicht weitergeht', () => {
    const seite = fs.readFileSync(path.join(__dirname, '../../../client/src/pages/StaebchenplanNew.tsx'), 'utf-8')
    expect(seite).toMatch(/grenzeLesen\(wert, nach\)/)
    expect(seite).toMatch(/role="alert"[\s\S]{0,200}T\.grenzeUnlesbar/)
  })
})
