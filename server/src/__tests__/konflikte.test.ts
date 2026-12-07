import { describe, it, expect } from 'vitest'
import {
  jugendschutzMeldungen as jugendschutzAm, daemmerungsMeldungen, entfalleneMeldungen, vertragMeldungen, kalkulationsMeldungen,
  ruhezeitMeldung, naechstesDatum, mitVergangen, tagDatum,
  DAEMMERUNG_FENSTER_MINUTEN, KONFLIKT_CODES, type Meldung,
} from '../lib/konflikte'
import { sonnenzeiten } from '../lib/sonne'

/**
 * Die Prüfungen des Konfliktradars aus AP D7 als reine Rechnungen: ohne
 * Befund keine Meldung, mit Befund genau eine. Seit AP DA3 trägt jede
 * Meldung Code, Werte, Datum und Drehtag.
 */

const HEUTE = '2027-05-01'
const jugendschutzMeldungen = (personen: any[]) => jugendschutzAm(personen, HEUTE)

/** Jede Meldung trägt einen bekannten Code, Werte und ein ISO-Datum oder null */
function mitKennung(m: Meldung[]) {
  for (const k of m) {
    expect(KONFLIKT_CODES).toContain(k.code)
    expect(typeof k.werte).toBe('object')
    expect(k.datum === null || /^\d{4}-\d{2}-\d{2}$/.test(k.datum)).toBe(true)
    expect(k.drehtag_id === null || Number.isInteger(k.drehtag_id)).toBe(true)
  }
  return m
}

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
    expect(mitKennung(m)[0]).toMatchObject({ code: 'jugendschutz', datum: '2027-05-12', drehtag_id: 3 })
  })

  it('eine fehlende Bewilligung ist eine Warnung, einmal je Person, mit ihren Drehtagen', () => {
    const p = kind([verstoss('Die Bewilligung der Aufsichtsbehörde fehlt. (§ 6 Abs. 4 JArbSchG)', 'bewilligung')])
    p.tage.push({ ...p.tage[0], shoot_day_id: 4, datum: '2027-05-13' })
    const m = jugendschutzMeldungen([p])
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ severity: 'warning', link: 'vertraege?reiter=jugendschutz', message: 'Bewilligung für Emma Voss fehlt' })
    expect(m[0].detail).toBe('Die Bewilligung der Aufsichtsbehörde fehlt. (§ 6 Abs. 4 JArbSchG) Drehtage: 12.05.2027, 13.05.2027')
    // Sie zählt am nächsten der Tage, einer Meldung je Person
    expect(mitKennung(m)[0]).toMatchObject({ code: 'bewilligung_fehlt', datum: '2027-05-12', drehtag_id: 3 })
    expect(jugendschutzAm([p], '2027-05-13')[0]).toMatchObject({ datum: '2027-05-13', drehtag_id: 4 })
    expect(jugendschutzAm([p], '2027-05-20')[0]).toMatchObject({ datum: '2027-05-13', drehtag_id: 4 })
  })

  it('an einem abgedrehten Tag ist nichts mehr zu ändern', () => {
    expect(jugendschutzMeldungen([kind([verstoss('Beginn um 07:15')], { status: 'Abgedreht' })])).toEqual([])
  })
})

describe('Dämmerung', () => {
  const sonne = { aufgang: '05:34', untergang: '21:07', ort: 'Hafen' }
  const tag = (szenen: any[], mehr: any = {}) => ({ id: 9, name: 'Drehtag 2', tag: { nr: 2, unit: null }, datum: '2027-05-12', sonne, szenen, ...mehr })
  const szene = (nummer: string, day_night: string, minuten: number, day_for_night = false) => ({ nummer, day_night, minuten, day_for_night })

  it('zwei Dämmerungsszenen mit drei Stunden: genau ein Hinweis mit den Sonnenzeiten', () => {
    const m = daemmerungsMeldungen([tag([szene('3', 'DÄMMERUNG', 90), szene('7', 'MORGEN', 90), szene('8', 'TAG', 300)])])
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ severity: 'info', category: 'Drehplan', link: 'drehplan' })
    expect(m[0].message).toBe('Drehtag 2 (12.05.2027): 3 Std. Drehzeit in Dämmerungsszenen, das Lichtfenster hat 2 Std.')
    expect(m[0].detail).toContain('Sz. 3, 7')
    expect(m[0].detail).toContain('Sonnenaufgang 05:34, Sonnenuntergang 21:07 (Hafen)')
    expect(mitKennung(m)[0]).toMatchObject({ code: 'daemmerung', datum: '2027-05-12', drehtag_id: 9, werte: { minuten: 180, fenster: 120, nummern: ['3', '7'] } })
  })

  it('passt es ins Fenster, meldet sie nichts; Tag-für-Nacht und Tagszenen zählen nicht', () => {
    expect(daemmerungsMeldungen([tag([szene('3', 'DÄMMERUNG', 2 * DAEMMERUNG_FENSTER_MINUTEN)])])).toEqual([])
    expect(daemmerungsMeldungen([tag([szene('3', 'DÄMMERUNG', 90), szene('4', 'DÄMMERUNG', 90, true), szene('5', 'NACHT', 600)])])).toEqual([])
    expect(daemmerungsMeldungen([tag([])])).toEqual([])
  })

  it('ohne Koordinaten sagt sie, wofür gerechnet ist', () => {
    const m = daemmerungsMeldungen([tag([szene('3', 'DÄMMERUNG', 150)], { sonne: { ...sonne, ort: null } })])
    expect(m[0].detail).toContain('(für München, am Motiv fehlen Koordinaten und Postleitzahl)')
    expect(m[0].message).toContain('2 Std. 30 Min.')
  })

  it('die Sonnenzeiten stehen in deutscher Zeit, ohne Koordinaten und Postleitzahl für München', () => {
    const hafen = sonnenzeiten('2027-05-12', { lat: 53.54, lng: 9.98 })
    expect(hafen.koordinaten).toBe('motiv')
    expect(hafen.aufgang).toMatch(/^05:[23]\d$/)
    expect(hafen.untergang).toMatch(/^21:[01]\d$/)
    expect(sonnenzeiten('2027-05-12', { lat: null, lng: 0 }).koordinaten).toBe('standard')
  })

  it('ohne Koordinaten rechnet die Sonne mit der Postleitzahl, nicht mit München (AP DA10)', () => {
    // 25881 Westerhever an der Nordsee: die Sonne geht rund eine halbe Stunde
    // später unter als in München
    const nordsee = sonnenzeiten('2027-05-12', { zip: '25881', country: 'Deutschland' })
    const muenchen = sonnenzeiten('2027-05-12', {})
    expect(nordsee.koordinaten).toBe('plz')
    expect(muenchen.koordinaten).toBe('standard')
    expect(nordsee.untergang).not.toBe(muenchen.untergang)
    // Koordinaten gewinnen vor der Postleitzahl
    expect(sonnenzeiten('2027-05-12', { lat: 53.54, lng: 9.98, zip: '25881', country: 'Deutschland' }).koordinaten).toBe('motiv')
  })
})

describe('Entfallene Szene, Vertrag, Kalkulation', () => {
  it('eine entfallene Szene im Drehplan ist ein Fehler', () => {
    expect(entfalleneMeldungen([])).toEqual([])
    const m = entfalleneMeldungen([{ scene_number: '13A', title: 'LKW', tag: 'Drehtag 5', date: '2027-05-14', tag_id: 21, tag_nr: 5, tag_unit: null }])
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ severity: 'error', category: 'Drehplan', link: 'drehplan', message: 'Entfallene Szene 13A „LKW" ist eingeplant' })
    expect(m[0].detail).toContain('Drehtag 5 (14.05.2027)')
    expect(mitKennung(m)[0]).toMatchObject({ code: 'entfallene_szene', datum: '2027-05-14', drehtag_id: 21, werte: { tag: { nr: 5, unit: null } } })
  })

  it('wer ohne bestätigten Vertrag auf einer Dispo steht: eine Warnung mit den Namen', () => {
    expect(vertragMeldungen([])).toEqual([])
    const eine = vertragMeldungen([{ name: 'Mara Lind', datum: '2026-12-05' }])
    expect(eine).toHaveLength(1)
    expect(eine[0]).toMatchObject({ severity: 'warning', category: 'Verträge', link: 'vertraege', message: 'Mara Lind steht am 05.12.2026 auf der Dispo, ohne bestätigten Vertrag' })
    expect(mitKennung(eine)[0]).toMatchObject({ code: 'vertrag_fehlt', datum: '2026-12-05', werte: { n: 1, name: 'Mara Lind' } })
    const viele = vertragMeldungen(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name, i) => ({ name, datum: `2026-12-0${i + 1}` })))
    expect(viele).toHaveLength(1)
    expect(viele[0].message).toBe('7 Personen stehen in den nächsten 14 Tagen auf einer Dispo, ohne bestätigten Vertrag')
    expect(viele[0].detail).toBe('A (01.12.2026), B (02.12.2026), C (03.12.2026), D (04.12.2026), E (05.12.2026) und 2 weitere')
    expect(mitKennung(viele)[0]).toMatchObject({ code: 'vertrag_fehlt', datum: '2026-12-01', werte: { n: 7, weitere: 2 } })
  })

  it('eine Kalkulation ohne Zusatzkosten Gagen ist ein Hinweis', () => {
    expect(kalkulationsMeldungen(null)).toEqual([])
    expect(kalkulationsMeldungen({ name: 'K1', hinweise: [] })).toEqual([])
    const m = kalkulationsMeldungen({ name: 'K1', hinweise: ['Zusatzkosten Gagen fehlen', '2 Zeilen ohne Kostenart'] })
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ severity: 'info', category: 'Budget', link: 'budget', message: 'Kalkulation „K1" ist unvollständig', detail: 'Zusatzkosten Gagen fehlen, 2 Zeilen ohne Kostenart' })
    expect(mitKennung(m)[0]).toMatchObject({ code: 'kalkulation_unvollstaendig', datum: null, drehtag_id: null })
  })
})

describe('Datum und Vergangen (Dashboard-Plan, AP DA3)', () => {
  it('eine Meldung über mehrere Tage zählt am nächsten Tag ab heute; liegen alle davor, am letzten', () => {
    expect(naechstesDatum(['2027-05-10', '2027-04-20', '2027-05-03'], HEUTE)).toBe('2027-05-03')
    expect(naechstesDatum(['2027-04-01', '2027-04-20'], HEUTE)).toBe('2027-04-20')
    expect(naechstesDatum(['2027-05-01'], HEUTE)).toBe('2027-05-01')
    // Ein Tag ohne Datum ist nicht vorbei: ohne kommenden Tag kein Datum
    expect(naechstesDatum(['2027-04-01', ''], HEUTE)).toBeNull()
    expect(naechstesDatum(['', '2027-05-03'], HEUTE)).toBe('2027-05-03')
    expect(naechstesDatum([], HEUTE)).toBeNull()
    // DATE-Spalten kommen auch als Zeitstempel (Falle 7)
    expect(tagDatum('2027-05-03T00:00:00.000Z')).toBe('2027-05-03')
    expect(tagDatum('')).toBeNull()
  })

  it('vergangen an der Tagesgrenze: gestern ja, heute nein, ohne Datum nie', () => {
    const m = (datum: string | null) => ({ severity: 'warning', category: 'Drehplan', message: '', link: '', code: 'drehtag_leer', werte: {}, datum, drehtag_id: null }) as Meldung
    const [gestern, heute, ohne] = mitVergangen([m('2027-04-30'), m('2027-05-01'), m(null)], HEUTE)
    expect(gestern.vergangen).toBe(true)
    expect(heute.vergangen).toBe(false)
    expect(ohne.vergangen).toBe(false)
    expect(mitVergangen([m('2027-05-01')], '2027-05-02')[0].vergangen).toBe(true)
  })

  it('Ruhezeit nimmt das Datum des zweiten Tages; der Satz bleibt, wie er war', () => {
    const v = (von: string, bis: string, tag: number, stunden = 9.5) => ({ von, bis, stunden, tag, quelle: '§ 5 ArbZG' })
    const eine = mitKennung([ruhezeitMeldung('Kai', [v('2027-05-02', '2027-05-03', 12)], 660, HEUTE)])[0]
    expect(eine).toMatchObject({ code: 'ruhezeit', datum: '2027-05-03', drehtag_id: 12, message: 'Ruhezeit unterschritten: Kai', link: 'tagesdispo/12' })
    expect(eine.detail).toBe('02.05.2027 → 03.05.2027: 9.5h. Kürzeste Ruhezeit 9.5h (Minimum: 11h, § 5 ArbZG)')

    const drei = [v('2027-04-20', '2027-04-21', 10, 8), v('2027-05-02', '2027-05-03', 12), v('2027-05-05', '2027-05-06', 14)]
    const m = ruhezeitMeldung('Kai', drei, 660, HEUTE)
    expect(m).toMatchObject({ datum: '2027-05-03', drehtag_id: 12, message: 'Ruhezeit unterschritten: Kai (3×)', link: 'tagesdispo/10', werte: { n: 3, kuerzeste: 8, minimum: 11 } })
    expect(ruhezeitMeldung('Kai', drei, 660, '2027-05-04').datum).toBe('2027-05-06')
    // Alle vorbei: am letzten zweiten Tag, und damit vergangen
    const vorbei = mitVergangen([ruhezeitMeldung('Kai', drei, 660, '2027-05-10')], '2027-05-10')[0]
    expect(vorbei).toMatchObject({ datum: '2027-05-06', drehtag_id: 14, vergangen: true })
  })
})