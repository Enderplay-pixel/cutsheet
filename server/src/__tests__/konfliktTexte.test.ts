/**
 * Die Sätze der Radarmeldungen im Client (client/src/lib/texte/Konflikte.ts)
 * gegen die Codes des Servers (lib/konflikte.ts), Dashboard-Plan AP DA3:
 * jeder Code hat seinen Satz in drei Sprachen, keiner fehlt, keiner ist
 * übrig, und jede Sprache kennt dieselben Platzhalter. Auf Deutsch ergeben
 * sich die Sätze, die der Server schon immer schickte.
 */
import { describe, it, expect } from 'vitest'
import { konflikteT, kategorienT, konfliktText } from '../../../client/src/lib/texte/Konflikte'
import {
  KONFLIKT_CODES, jugendschutzMeldungen, daemmerungsMeldungen, entfalleneMeldungen, vertragMeldungen,
  kalkulationsMeldungen, ruhezeitMeldung, type Meldung,
} from '../lib/konflikte'

const SPRACHEN = ['de', 'en', 'fr'] as const
const platzhalter = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('Codes und Texte', () => {
  it('jeder Code des Servers hat genau einen Eintrag im Client', () => {
    expect(Object.keys(konflikteT).sort()).toEqual([...KONFLIKT_CODES].sort())
  })

  it('jeder Satz steht in drei Sprachen, mit denselben Platzhaltern', () => {
    const luecken: string[] = []
    for (const [code, eintrag] of Object.entries(konflikteT) as Array<[string, any]>) {
      expect(kategorienT).toHaveProperty(eintrag.kategorie)
      for (const feld of ['titel', 'titelEins', 'detail'] as const) {
        const text = eintrag[feld]
        if (!text) continue
        for (const lang of SPRACHEN) {
          if (!String(text[lang] ?? '').trim()) luecken.push(`${code}.${feld}.${lang} leer`)
          if (platzhalter(text[lang]).join() !== platzhalter(text.de).join()) luecken.push(`${code}.${feld}.${lang} hat andere Platzhalter`)
        }
      }
    }
    for (const [k, t] of Object.entries(kategorienT)) for (const lang of SPRACHEN) if (!(t as any)[lang]) luecken.push(`Kategorie ${k}.${lang} leer`)
    expect(luecken).toEqual([])
  })
})

describe('Sätze aus Code und Werten', () => {
  const HEUTE = '2027-05-01'
  const kind = { name: 'Emma Voss', tage: [
    { shoot_day_id: 3, datum: '2027-05-12', tag: 'Drehtag 4', status: 'Geplant', alter: 11, befunde: [{ art: 'verstoss', text: 'Beginn um 07:15 liegt vor 8 Uhr. (§ 6 Abs. 1 Nr. 2 JArbSchG)' }, { art: 'verstoss', text: 'Die Bewilligung fehlt. (§ 6 Abs. 4 JArbSchG)', thema: 'bewilligung' }] },
  ] }
  const meldungen: Meldung[] = [
    ...jugendschutzMeldungen([kind], HEUTE),
    ...daemmerungsMeldungen([{ id: 9, name: '2U Tag 2', tag: { nr: 2, unit: '2U' }, datum: '2027-05-12', sonne: { aufgang: '05:34', untergang: '21:07', ort: null }, szenen: [{ nummer: '3', day_night: 'DÄMMERUNG', minuten: 150, day_for_night: false }] }]),
    ...entfalleneMeldungen([{ scene_number: '13A', title: 'LKW', tag: 'Drehtag 5', date: '2027-05-14', tag_id: 21, tag_nr: 5, tag_unit: null }]),
    ...vertragMeldungen([{ name: 'Mara Lind', datum: '2027-05-05' }]),
    ...vertragMeldungen(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name, i) => ({ name, datum: `2027-05-0${i + 1}` }))),
    ...kalkulationsMeldungen({ name: 'K1', hinweise: ['Zusatzkosten Gagen fehlen'] }),
    ruhezeitMeldung('Kai', [
      { von: '2027-05-02', bis: '2027-05-03', stunden: 9, tag: 12, quelle: '§ 5 ArbZG' },
      { von: '2027-05-03', bis: '2027-05-04', stunden: 10, tag: 13, quelle: '§ 5 ArbZG' },
    ], 660, HEUTE),
  ]

  it('auf Deutsch dieselben Sätze wie vom Server', () => {
    expect(meldungen.map((m) => m.code)).toEqual(['jugendschutz', 'bewilligung_fehlt', 'daemmerung', 'entfallene_szene', 'vertrag_fehlt', 'vertrag_fehlt', 'kalkulation_unvollstaendig', 'ruhezeit'])
    for (const m of meldungen) {
      expect(konfliktText(m, 'de')).toEqual({ titel: m.message, detail: m.detail ?? null, kategorie: m.category })
    }
  })

  it('auf Englisch ohne deutsche Überschrift; Paragrafen bleiben deutsch', () => {
    const en = meldungen.map((m) => konfliktText(m, 'en'))
    expect(en.map((t) => t.titel)).toEqual([
      'Emma Voss (11 years) on 12/05/2027: child protection rules broken',
      'Permit for Emma Voss missing',
      '2U Day 2 (12/05/2027): 2 h 30 min of shooting in twilight scenes, the light window is 2 h',
      'Omitted scene 13A "LKW" is scheduled',
      'Mara Lind is on the call sheet on 05/05/2027 without a confirmed contract',
      '7 people are on a call sheet in the next 14 days without a confirmed contract',
      'Budget "K1" is incomplete',
      'Rest period too short: Kai (2×)',
    ])
    expect(en.map((t) => t.kategorie)).toEqual(['Child protection', 'Child protection', 'Schedule', 'Schedule', 'Contracts', 'Contracts', 'Budget', 'Rest period'])
    expect(en[0].detail).toBe('Drehtag 4 - Beginn um 07:15 liegt vor 8 Uhr. (§ 6 Abs. 1 Nr. 2 JArbSchG)')
    expect(en[1].detail).toBe('Die Bewilligung fehlt. (§ 6 Abs. 4 JArbSchG) Shoot days: 12/05/2027')
    expect(en[2].detail).toBe('Sc. 3 - sunrise 05:34, sunset 21:07 (for Munich, the location has no coordinates or postcode), counting 60 minutes each. Split the scenes over two days or mark them as day for night.')
    expect(en[5].detail).toBe('A (01/05/2027), B (02/05/2027), C (03/05/2027), D (04/05/2027), E (05/05/2027) and 2 more')
    expect(en[7].detail).toBe('02/05/2027 → 03/05/2027: 9h; 03/05/2027 → 04/05/2027: 10h. Shortest rest 9h (minimum: 11h, § 5 ArbZG)')
  })

  it('Einzahl, Unit, Betrag und Uhrzeit in der Sprache der Oberfläche', () => {
    const m = (code: string, werte: Record<string, unknown>) => ({ code, werte, message: 'x', category: 'x' })
    expect(konfliktText(m('szenen_nicht_eingeplant', { n: 1, szenen: [{ nummer: '7', titel: 'Hafen' }] }), 'de'))
      .toEqual({ titel: '1 Szene noch nicht im Drehplan', detail: 'Sz. 7: Hafen', kategorie: 'Drehplan' })
    expect(konfliktText(m('szenen_nicht_eingeplant', { n: 6, szenen: [] }), 'en').titel).toBe('6 scenes not in the schedule yet')
    expect(konfliktText(m('drehtag_leer', { tag: { nr: 1, unit: '2U' }, datum: '2027-03-04' }), 'de').titel).toBe('2U Tag 1 (04.03.2027) enthält keine Szenen')
    expect(konfliktText(m('drehtag_leer', { tag: { nr: 4, unit: null }, datum: null }), 'fr').titel).toBe('Jour de tournage 4 (sans date) ne contient aucune scène')
    expect(konfliktText(m('finanzierungsluecke', { luecke_cents: 421868, budget_cents: 100000, finanzierung_cents: 0 }), 'en').titel).toBe('Financing gap of €4,218.68')
    expect(konfliktText(m('fahrzeug_doppelt', { tag: { nr: 2, unit: null }, datum: '2027-05-03', abfahrt: 390, fahrt: 'Van · Hotel' }), 'de'))
      .toEqual({ titel: 'Drehtag 2 (03.05.2027): Das Fahrzeug fährt um 06:30 schon eine andere Fahrt', detail: 'Van · Hotel', kategorie: 'Fahrdispo' })
    expect(konfliktText(m('genehmigung_fehlt', { motiv: 'Deich', datum: '2027-05-03', nr: 2, tage_bis: 1 }), 'en').detail)
      .toBe('Shoot day 2 in 1 day - the location needs a permit, none with status "granted" covers the date.')
    expect(konfliktText(m('figur_zwei_units', { figur: 'Jana', datum: '2027-05-03', tage: [{ nr: 4, unit: null }, { nr: 1, unit: '2U' }] }), 'en').detail)
      .toBe('Shoot day 4, 2U Day 1 - the same character cannot act on two sets at once.')
  })

  it('ohne bekannten Code bleibt der deutsche Satz des Servers', () => {
    expect(konfliktText({ message: 'Alt', detail: 'Satz', category: 'Drehplan' }, 'en')).toEqual({ titel: 'Alt', detail: 'Satz', kategorie: 'Drehplan' })
  })
})
