/**
 * Stand des Drehs (Plan "CutSheet Seitenaufbau - Dashboard", AP DA1,
 * Rechenregeln Z1 bis Z8 und Z11; AP DA2 Z9 und Z10).
 *
 * Anlass, gemessen am 30.11.2026: Das Dashboard zählte Reserve- und
 * ausgefallene Tage und beide Units als Drehtage (SALZWIND 22 statt 20 und 1
 * der 2. Unit) und Szenen auf ausgefallenen Tagen als eingeplant (Messkopie
 * 767: 154 statt 150).
 */
import { describe, it, expect } from 'vitest'
import { drehstand, istAktiv, type DrehTag, type DrehSzene, type Zuordnung, type DrehBericht, type TagesPlan } from '../lib/drehstand'

const HEUTE = '2027-03-10'

let naechsteId = 1
const tag = (date: string, status = 'Geplant', unit?: { short?: string; name?: string; id?: number }): DrehTag => ({
  id: naechsteId++,
  date,
  status,
  unit_id: unit?.id ?? null,
  unit_is_main: unit ? false : true,
  unit_short: unit?.short ?? null,
  unit_name: unit?.name ?? null,
})
const szene = (id: number, eighths: number, art: { omitted?: boolean; abgedreht?: boolean } = {}): DrehSzene => ({
  id, scene_number: String(id), eighths, omitted: !!art.omitted, shot_status: art.abgedreht ? 'abgedreht' : 'offen',
})
const auf = (t: DrehTag, ...szenen: number[]): Zuordnung[] => szenen.map((s) => ({ shoot_day_id: t.id, scene_id: s }))
const bericht = (t: DrehTag, pages_shot: number, total_setups = 0): DrehBericht => ({ shoot_day_id: t.id, pages_shot, total_setups })

const ZWEITE = { id: 2, short: '2U', name: '2. Unit' }
const ohneKuerzel = { id: 3, short: '', name: 'Flugeinheit' }

describe('istAktiv: Status und Datum', () => {
  const faelle: [string, DrehTag, boolean][] = [
    ['geplanter Tag', tag('2027-03-01'), true],
    ['abgedrehter Tag', tag('2027-03-01', 'Abgedreht'), true],
    ['Reservetag', tag('2027-03-01', 'Reserve'), false],
    ['ausgefallener Tag', tag('2027-03-01', 'Ausgefallen'), false],
    ['Sperrtag', tag('2027-03-01', 'Sperrtag'), false],
    ['Drehfrei', tag('2027-03-01', 'Drehfrei'), false],
    ['Reisetag', tag('2027-03-01', 'Reisetag'), false],
    ['ohne Datum', tag(''), false],
  ]
  for (const [name, t, erwartet] of faelle) it(`${name}: ${erwartet ? 'aktiv' : 'nicht aktiv'}`, () => expect(istAktiv(t)).toBe(erwartet))
})

describe('Z1 Drehtage', () => {
  it('Reserve, Ausgefallen, Sperrtag und Tage ohne Datum zählen nicht', () => {
    const tage = [tag('2027-03-01'), tag('2027-03-02', 'Reserve'), tag('2027-03-03', 'Ausgefallen'), tag('2027-03-04', 'Sperrtag'), tag(''), tag('2027-03-05')]
    expect(drehstand({ tage, szenen: [], zuordnungen: [], berichte: [], heute: HEUTE }).drehtage).toEqual({ haupt: 2, weitere: [] })
  })

  it('zwei Units getrennt, mit Kürzel, sonst Name; ein Reservetag der 2. Unit zählt auch dort nicht', () => {
    const tage = [
      tag('2027-03-01'), tag('2027-03-02'), tag('2027-03-01', 'Geplant', ZWEITE), tag('2027-03-02', 'Reserve', ZWEITE),
      tag('2027-03-03', 'Geplant', ZWEITE), tag('2027-03-04', 'Geplant', ohneKuerzel),
    ]
    expect(drehstand({ tage, szenen: [], zuordnungen: [], berichte: [], heute: HEUTE }).drehtage).toEqual({
      haupt: 2,
      weitere: [{ unit_id: 2, unit: '2U', anzahl: 2 }, { unit_id: 3, unit: 'Flugeinheit', anzahl: 1 }],
    })
  })
})

describe('Z2 gedrehter Tag', () => {
  it('Abgedreht zählt; vergangen mit Bericht zählt; vergangen ohne beides ist ungeklärt; künftig mit Bericht nicht', () => {
    const abgedreht = tag('2027-03-01', 'Abgedreht')
    const mitBericht = tag('2027-03-02')
    const ungeklaert = tag('2027-03-03')
    const heute = tag(HEUTE)
    const zweiteGedreht = tag('2027-03-02', 'Abgedreht', ZWEITE)
    const ausgefallen = tag('2027-03-04', 'Ausgefallen')
    const tage = [abgedreht, mitBericht, ungeklaert, heute, zweiteGedreht, ausgefallen]
    const stand = drehstand({ tage, szenen: [], zuordnungen: [], berichte: [bericht(mitBericht, 8), bericht(heute, 8), bericht(ausgefallen, 8)], heute: HEUTE })
    expect(stand.gedrehteTage).toEqual({ haupt: 2, alle: 3 })
    expect(stand.ungeklaert).toEqual([ungeklaert.id])
  })
})

describe('Z3 Seiten und Z7 nicht eingeplant', () => {
  it('Szene nur auf ausgefallenem Tag ist nicht eingeplant', () => {
    const aktiv = tag('2027-03-11')
    const aus = tag('2027-03-12', 'Ausgefallen')
    const stand = drehstand({
      tage: [aktiv, aus], szenen: [szene(1, 8), szene(2, 8)], zuordnungen: [...auf(aktiv, 1), ...auf(aus, 2)], berichte: [], heute: HEUTE,
    })
    expect(stand.eingeplant).toBe(1)
    expect(stand.nichtEingeplant).toEqual([2])
  })

  it('entfallene Szene zählt nirgends: nicht in Seiten, nicht eingeplant, nicht nicht eingeplant', () => {
    const t = tag('2027-03-11')
    const stand = drehstand({
      tage: [t], szenen: [szene(1, 8), szene(2, 16, { omitted: true }), szene(3, 4, { omitted: true })],
      zuordnungen: auf(t, 1, 2), berichte: [], heute: HEUTE,
    })
    expect(stand.seiten).toEqual({ gesamt: 8, gedreht: 0, rest: 8 })
    expect(stand.eingeplant).toBe(1)
    expect(stand.nichtEingeplant).toEqual([])
  })

  it('geteilte Szene an zwei Tagen zählt einmal', () => {
    const a = tag('2027-03-11')
    const b = tag('2027-03-12')
    const stand = drehstand({ tage: [a, b], szenen: [szene(1, 12)], zuordnungen: [...auf(a, 1), ...auf(b, 1)], berichte: [], heute: HEUTE })
    expect(stand.eingeplant).toBe(1)
    expect(stand.seiten.gesamt).toBe(12)
  })

  it('gedreht heißt abgedreht; eine abgedrehte Szene ist nie "nicht eingeplant"', () => {
    const stand = drehstand({
      tage: [], szenen: [szene(1, 8, { abgedreht: true }), szene(2, 6), szene(3, 3, { abgedreht: true, omitted: true })],
      zuordnungen: [], berichte: [], heute: HEUTE,
    })
    expect(stand.seiten).toEqual({ gesamt: 14, gedreht: 8, rest: 6 })
    expect(stand.gedrehteSzenen).toBe(1)
    expect(stand.nichtEingeplant).toEqual([2])
  })
})

describe('Z8 liegen geblieben', () => {
  it('nur an vergangenen Tagen und nicht abgedreht; ein Tag ab heute rettet die Szene', () => {
    const gestern = tag('2027-03-09')
    const heute = tag(HEUTE)
    const aus = tag('2027-03-12', 'Ausgefallen')
    const stand = drehstand({
      tage: [gestern, heute, aus],
      szenen: [szene(1, 8), szene(2, 8), szene(3, 8, { abgedreht: true }), szene(4, 8)],
      zuordnungen: [...auf(gestern, 1, 2, 3, 4), ...auf(heute, 2), ...auf(aus, 4)],
      berichte: [], heute: HEUTE,
    })
    expect(stand.liegenGeblieben).toEqual([1, 4])
  })
})

describe('Z4 Tempo, Z5 nötig je Tag, Z6 reichen die Tage', () => {
  // Vier gedrehte Tage, 44 Achtel je Tag wie die Messkopie 767
  const gedreht = [tag('2027-03-01', 'Abgedreht'), tag('2027-03-02', 'Abgedreht'), tag('2027-03-03', 'Abgedreht'), tag('2027-03-04', 'Abgedreht')]
  const berichte = gedreht.map((t) => bericht(t, 44, 18))

  it('Rest gegen Tempo: es fehlt ein Tag', () => {
    const offen = [tag(HEUTE), tag('2027-03-11')]
    const stand = drehstand({ tage: [...gedreht, ...offen], szenen: [szene(1, 176, { abgedreht: true }), szene(2, 89)], zuordnungen: [], berichte, heute: HEUTE })
    expect(stand.tempo).toEqual({ jeTag: 44, berichte: 4 })
    expect(stand.noetig).toEqual({ rest: 89, tage: 2, jeTag: 44.5 })
    expect(stand.reichen).toEqual({ noetig: 3, da: 2, differenz: -1 })
  })

  it('Luft, wenn das Tempo reicht', () => {
    const offen = [tag(HEUTE), tag('2027-03-11'), tag('2027-03-12'), tag('2027-03-13', 'Reserve')]
    const stand = drehstand({ tage: [...gedreht, ...offen], szenen: [szene(1, 44)], zuordnungen: [], berichte, heute: HEUTE })
    expect(stand.reichen).toEqual({ noetig: 1, da: 3, differenz: 2 })
  })

  it('unter drei Berichten kein Z6', () => {
    const offen = [tag(HEUTE)]
    const stand = drehstand({ tage: [...gedreht, ...offen], szenen: [szene(1, 44)], zuordnungen: [], berichte: berichte.slice(0, 2), heute: HEUTE })
    expect(stand.tempo).toEqual({ jeTag: 44, berichte: 2 })
    expect(stand.reichen).toBeNull()
  })

  it('ohne Bericht kein Tempo; Berichte an ausgefallenen Tagen zählen nicht', () => {
    const aus = tag('2027-03-05', 'Ausgefallen')
    const stand = drehstand({ tage: [aus, tag(HEUTE)], szenen: [szene(1, 8)], zuordnungen: [], berichte: [bericht(aus, 30)], heute: HEUTE })
    expect(stand.tempo).toEqual({ jeTag: null, berichte: 0 })
    expect(stand.reichen).toBeNull()
  })

  it('kein Drehtag mehr: nötig ohne Wert, der Rest bleibt', () => {
    const stand = drehstand({ tage: gedreht, szenen: [szene(1, 20)], zuordnungen: [], berichte, heute: HEUTE })
    expect(stand.noetig).toEqual({ rest: 20, tage: 0, jeTag: null })
  })

  it('Tempo null bei drei Berichten: keine Aussage, ob die Tage reichen', () => {
    const offen = [tag(HEUTE)]
    const stand = drehstand({ tage: [...gedreht, ...offen], szenen: [szene(1, 8)], zuordnungen: [], berichte: gedreht.map((t) => bericht(t, 0)), heute: HEUTE })
    expect(stand.tempo).toEqual({ jeTag: 0, berichte: 4 })
    expect(stand.reichen).toBeNull()
  })
})

describe('Z11 Setups', () => {
  it('Schnitt über Berichte mit Setups, gestern ist der letzte gedrehte Tag', () => {
    const a = tag('2027-03-01', 'Abgedreht')
    const b = tag('2027-03-02', 'Abgedreht')
    const c = tag('2027-03-03')
    const d = tag('2027-03-04', 'Ausgefallen')
    const stand = drehstand({
      tage: [a, b, c, d], szenen: [], zuordnungen: [],
      berichte: [bericht(a, 8, 20), bericht(b, 8, 0), bericht(c, 8, 16), bericht(d, 8, 99)], heute: HEUTE,
    })
    expect(stand.setups).toEqual({ schnitt: 18, berichte: 2, gestern: 16 })
  })

  it('ohne Bericht: kein Schnitt, kein gestern', () => {
    expect(drehstand({ tage: [tag(HEUTE)], szenen: [], zuordnungen: [], berichte: [], heute: HEUTE }).setups).toEqual({ schnitt: null, berichte: 0, gestern: null })
  })
})

// AP DA2: Z9 vergleicht mit dem festgehaltenen Plan (shoot_day_plan), nicht
// mit dem Drehplan, der mitwandert
describe('Z9 Plan gegen Ist', () => {
  const plan = (t: DrehTag, eighths: number): TagesPlan => ({ shoot_day_id: t.id, eighths })

  it('gestern ist der letzte gedrehte Tag; aufgelaufen über alle Tage mit Bericht und Plan', () => {
    const a = tag('2027-03-01', 'Abgedreht')
    const b = tag('2027-03-02')
    const ohnePlan = tag('2027-02-26', 'Abgedreht')
    const ausgefallen = tag('2027-03-03', 'Ausgefallen')
    const stand = drehstand({
      tage: [a, b, ohnePlan, ausgefallen], szenen: [], zuordnungen: [],
      berichte: [bericht(a, 32), bericht(b, 26), bericht(ohnePlan, 40), bericht(ausgefallen, 8)],
      plaene: [plan(a, 40), plan(b, 37), plan(ausgefallen, 20)], heute: HEUTE,
    })
    expect(stand.planGegenIst).toEqual({
      gestern: { shoot_day_id: b.id, geplant: 37, gedreht: 26, differenz: -11 },
      aufgelaufen: { differenz: -19, tage: 2 },
    })
  })

  it('der letzte gedrehte Tag ohne festgehaltenen Plan: kein gestern, aufgelaufen bleibt', () => {
    const a = tag('2027-03-01', 'Abgedreht')
    const b = tag('2027-03-02', 'Abgedreht')
    const stand = drehstand({
      tage: [a, b], szenen: [], zuordnungen: [], berichte: [bericht(a, 44), bericht(b, 30)], plaene: [plan(a, 40)], heute: HEUTE,
    })
    expect(stand.planGegenIst).toEqual({ gestern: null, aufgelaufen: { differenz: 4, tage: 1 } })
  })

  it('ohne festgehaltenen Plan nichts', () => {
    const a = tag('2027-03-01', 'Abgedreht')
    const stand = drehstand({ tage: [a], szenen: [], zuordnungen: [], berichte: [bericht(a, 44)], heute: HEUTE })
    expect(stand.planGegenIst).toEqual({ gestern: null, aufgelaufen: { differenz: 0, tage: 0 } })
  })
})

describe('Z10 Filmlänge', () => {
  const mitVorstopp = (id: number, eighths: number, sekunden: number | null, art: { omitted?: boolean } = {}): DrehSzene =>
    ({ ...szene(id, eighths, art), pretimed_seconds: sekunden })
  const mitFilmzeit = (t: DrehTag, sekunden: number | null, abgedreht: number[]): DrehBericht =>
    ({ ...bericht(t, 8), screen_seconds_shot: sekunden, scenes_completed: JSON.stringify(abgedreht.map(String)) })

  it('ein Tag mit Filmzeit, einer ohne: gedreht plus Vorstopp aller Szenen, die dort nicht abgedreht stehen', () => {
    const a = tag('2027-03-01', 'Abgedreht')
    const b = tag('2027-03-02', 'Abgedreht')
    const szenen = [mitVorstopp(1, 8, 70), mitVorstopp(2, 8, null), mitVorstopp(3, 16, 100), mitVorstopp(4, 8, 50, { omitted: true })]
    const stand = drehstand({
      tage: [a, b], szenen, zuordnungen: [], berichte: [mitFilmzeit(a, 80, [1]), mitFilmzeit(b, null, [2])], zielMinuten: 90, heute: HEUTE,
    })
    // 80 gedreht (statt 70 Vorstopp), Szene 2 geschätzt 8 × 7,5, Szene 3 100; die entfallene zählt nicht
    expect(stand.filmlaenge).toEqual({ sekunden: 240, geschaetzt: false, ziel: 5400, mitFilmzeit: 1, tage: 2 })
  })

  it('ohne Filmzeit und ohne Vorstopp: Schätzung aus den Seiten, gekennzeichnet; ohne Ziel kein Ziel', () => {
    const a = tag('2027-03-01', 'Abgedreht')
    const stand = drehstand({
      tage: [a], szenen: [mitVorstopp(1, 8, null), mitVorstopp(2, 16, null)], zuordnungen: [], berichte: [bericht(a, 8)], zielMinuten: 0, heute: HEUTE,
    })
    expect(stand.filmlaenge).toEqual({ sekunden: 180, geschaetzt: true, ziel: null, mitFilmzeit: 0, tage: 1 })
  })

  it('ohne Filmzeit, ein Vorstopp eingetragen: nicht mehr geschätzt', () => {
    const stand = drehstand({
      tage: [], szenen: [mitVorstopp(1, 8, 45), mitVorstopp(2, 16, null)], zuordnungen: [], berichte: [], zielMinuten: 100, heute: HEUTE,
    })
    expect(stand.filmlaenge).toEqual({ sekunden: 165, geschaetzt: false, ziel: 6000, mitFilmzeit: 0, tage: 0 })
  })
})
