import { describe, it, expect } from 'vitest'
import {
  jugendschutzMeldungen, daemmerungsMeldungen, entfalleneMeldungen, vertragMeldungen, kalkulationsMeldungen,
  DAEMMERUNG_FENSTER_MINUTEN,
} from '../lib/konflikte'
import { sonnenzeiten } from '../lib/sonne'

/**
 * Die Prüfungen des Konfliktradars aus AP D7 als reine Rechnungen: ohne
 * Befund keine Meldung, mit Befund genau eine.
 */

const kind = (befunde: any[], mehr: any = {}) => ({
  person_type: 'cast', person_id: 7, name: 'Emma Voss',
  tage: [{ shoot_day_id: 3, datum: '2027-05-12', tag: 'Drehtag 4', status: 'Geplant', alter: 11, befunde, ...mehr }],
})
const verstoss = (text: string, thema?: string) => ({ art: 'verstoss', text, ...(thema ? { thema } : {}) })

describe('Jugendschutz im Konfliktradar', () => {
  it('ohne Befund und mit bloßen Hinweisen keine Meldung', () => {
    expect(jugendschutzMeldungen([kind([])])).toEqual([])
    expect(jugendschutzMeldungen([kind([{ art: 'hinweis', text: 'Schulstatus nicht eingetragen.' }])])).toEqual([])
  })

  it('ein Verstoß ist ein Fehler je Person und Tag, mit dem Text der Jugendschutz-Seite und Sprung in die Dispo', () => {
    const m = jugendschutzMeldungen([kind([verstoss('Beginn um 07:15 liegt vor 8 Uhr. (§ 6 Abs. 1 Nr. 2 JArbSchG)'), verstoss('5 Stunden geplant')])])
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({
      severity: 'error', category: 'Jugendschutz', gruppe: 'nicht_verfuegbar', link: 'tagesdispo/3',
      message: 'Emma Voss (11 Jahre) am 12.05.2027: Jugendschutz verletzt',
      detail: 'Drehtag 4 - Beginn um 07:15 liegt vor 8 Uhr. (§ 6 Abs. 1 Nr. 2 JArbSchG) 5 Stunden geplant',
    })
  })

  it('eine fehlende Bewilligung ist eine Warnung, einmal je Person, mit ihren Drehtagen', () => {
    const p = kind([verstoss('Die Bewilligung der Aufsichtsbehörde fehlt. (§ 6 Abs. 4 JArbSchG)', 'bewilligung')])
    p.tage.push({ ...p.tage[0], shoot_day_id: 4, datum: '2027-05-13' })
    const m = jugendschutzMeldungen([p])
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ severity: 'warning', link: 'vertraege?reiter=jugendschutz', message: 'Bewilligung für Emma Voss fehlt' })
    expect(m[0].detail).toBe('Die Bewilligung der Aufsichtsbehörde fehlt. (§ 6 Abs. 4 JArbSchG) Drehtage: 12.05.2027, 13.05.2027')
  })

  it('an einem abgedrehten Tag ist nichts mehr zu ändern', () => {
    expect(jugendschutzMeldungen([kind([verstoss('Beginn um 07:15')], { status: 'Abgedreht' })])).toEqual([])
  })
})

describe('Dämmerung', () => {
  const sonne = { aufgang: '05:34', untergang: '21:07', ort: 'Hafen' }
  const tag = (szenen: any[], mehr: any = {}) => ({ name: 'Drehtag 2', datum: '2027-05-12', sonne, szenen, ...mehr })
  const szene = (nummer: string, day_night: string, minuten: number, day_for_night = false) => ({ nummer, day_night, minuten, day_for_night })

  it('zwei Dämmerungsszenen mit drei Stunden: genau ein Hinweis mit den Sonnenzeiten', () => {
    const m = daemmerungsMeldungen([tag([szene('3', 'DÄMMERUNG', 90), szene('7', 'MORGEN', 90), szene('8', 'TAG', 300)])])
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ severity: 'info', category: 'Drehplan', link: 'drehplan' })
    expect(m[0].message).toBe('Drehtag 2 (12.05.2027): 3 Std. Drehzeit in Dämmerungsszenen, das Lichtfenster hat 2 Std.')
    expect(m[0].detail).toContain('Sz. 3, 7')
    expect(m[0].detail).toContain('Sonnenaufgang 05:34, Sonnenuntergang 21:07 (Hafen)')
  })

  it('passt es ins Fenster, meldet sie nichts; Tag-für-Nacht und Tagszenen zählen nicht', () => {
    expect(daemmerungsMeldungen([tag([szene('3', 'DÄMMERUNG', 2 * DAEMMERUNG_FENSTER_MINUTEN)])])).toEqual([])
    expect(daemmerungsMeldungen([tag([szene('3', 'DÄMMERUNG', 90), szene('4', 'DÄMMERUNG', 90, true), szene('5', 'NACHT', 600)])])).toEqual([])
    expect(daemmerungsMeldungen([tag([])])).toEqual([])
  })

  it('ohne Koordinaten sagt sie, wofür gerechnet ist', () => {
    const m = daemmerungsMeldungen([tag([szene('3', 'DÄMMERUNG', 150)], { sonne: { ...sonne, ort: null } })])
    expect(m[0].detail).toContain('(für München, am Motiv fehlen Koordinaten)')
    expect(m[0].message).toContain('2 Std. 30 Min.')
  })

  it('die Sonnenzeiten stehen in deutscher Zeit, ohne Koordinaten für München', () => {
    const hafen = sonnenzeiten('2027-05-12', 53.54, 9.98)
    expect(hafen.koordinaten).toBe('motiv')
    expect(hafen.aufgang).toMatch(/^05:[23]\d$/)
    expect(hafen.untergang).toMatch(/^21:[01]\d$/)
    expect(sonnenzeiten('2027-05-12', null, 0).koordinaten).toBe('standard')
  })
})

describe('Entfallene Szene, Vertrag, Kalkulation', () => {
  it('eine entfallene Szene im Drehplan ist ein Fehler', () => {
    expect(entfalleneMeldungen([])).toEqual([])
    const m = entfalleneMeldungen([{ scene_number: '13A', title: 'LKW', tag: 'Drehtag 5', date: '2027-05-14' }])
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ severity: 'error', category: 'Drehplan', link: 'drehplan', message: 'Entfallene Szene 13A „LKW" ist eingeplant' })
    expect(m[0].detail).toContain('Drehtag 5 (14.05.2027)')
  })

  it('wer ohne bestätigten Vertrag auf einer Dispo steht: eine Warnung mit den Namen', () => {
    expect(vertragMeldungen([])).toEqual([])
    const eine = vertragMeldungen([{ name: 'Mara Lind', datum: '2026-12-05' }])
    expect(eine).toHaveLength(1)
    expect(eine[0]).toMatchObject({ severity: 'warning', category: 'Verträge', link: 'vertraege', message: 'Mara Lind steht am 05.12.2026 auf der Dispo, ohne bestätigten Vertrag' })
    const viele = vertragMeldungen(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name, i) => ({ name, datum: `2026-12-0${i + 1}` })))
    expect(viele).toHaveLength(1)
    expect(viele[0].message).toBe('7 Personen stehen in den nächsten 14 Tagen auf einer Dispo, ohne bestätigten Vertrag')
    expect(viele[0].detail).toBe('A (01.12.2026), B (02.12.2026), C (03.12.2026), D (04.12.2026), E (05.12.2026) und 2 weitere')
  })

  it('eine Kalkulation ohne Zusatzkosten Gagen ist ein Hinweis', () => {
    expect(kalkulationsMeldungen(null)).toEqual([])
    expect(kalkulationsMeldungen({ name: 'K1', hinweise: [] })).toEqual([])
    const m = kalkulationsMeldungen({ name: 'K1', hinweise: ['Zusatzkosten Gagen fehlen', '2 Zeilen ohne Kostenart'] })
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ severity: 'info', category: 'Budget', link: 'budget', message: 'Kalkulation „K1" ist unvollständig', detail: 'Zusatzkosten Gagen fehlen, 2 Zeilen ohne Kostenart' })
  })
})
