/**
 * Die Kachel "Zu tun" des Dashboards (Plan "CutSheet Seitenaufbau -
 * Dashboard", Kachel 2, AP DA7): client/src/lib/zutun.ts führt offene Punkte
 * und Radarmeldungen zusammen. Geprüft: Zusammenfassen, Reihenfolge, Doppelte,
 * die Grenze zwischen heute und morgen und der Filter der Abteilungsleitung.
 */
import { describe, it, expect } from 'vitest'
import { zutunZeilen, radarStufe, nenntPerson, type Punkt, type Meldung } from '../../../client/src/lib/zutun'

const HEUTE = '2026-12-06'

const punkt = (code: string, stufe: 'sofort' | 'bald', datum: string | null, werte: Record<string, any> = {}, pfad = 'aufgaben'): Punkt =>
  ({ code, stufe, datum, werte, pfad: `/projects/767/${pfad}` })
const meldung = (code: string, datum: string | null, extra: Partial<Meldung> = {}): Meldung =>
  ({ code, severity: 'warning', category: 'X', message: code, link: 'konfliktradar', datum, ...extra })

describe('Zu tun: Zusammenfassen', () => {
  it('Ruhezeit je Tag eine Zeile mit der Zahl der Personen', () => {
    const radar = [
      ...['A', 'B', 'C', 'D', 'E'].map((name) => meldung('ruhezeit', '2026-12-08', { werte: { name }, drehtag_id: 1238 })),
      ...['F', 'G'].map((name) => meldung('ruhezeit', '2026-12-09', { werte: { name } })),
    ]
    const { zeilen } = zutunZeilen({ punkte: [], radar, heute: HEUTE, gruppe: 'produktion' })
    expect(zeilen.map((z) => [z.art, z.datum, (z as any).n, z.pfad])).toEqual([
      ['tag', '2026-12-08', 5, 'tagesdispo/1238'],
      ['tag', '2026-12-09', 2, 'konfliktradar'],
    ])
  })

  it('Arbeitszeit je Tag eine Zeile; die größte Zahl, keine Person doppelt', () => {
    const radar = [
      meldung('arbeitszeit', '2026-12-07', { werte: { n: 3 } }),
      meldung('arbeitszeit', '2026-12-07', { werte: { n: 5 } }),
    ]
    const { zeilen } = zutunZeilen({ punkte: [], radar, heute: HEUTE, gruppe: 'produktion' })
    expect(zeilen).toHaveLength(1)
    expect(zeilen[0]).toMatchObject({ art: 'tag', code: 'arbeitszeit', n: 5 })
  })

  it('ab vier gleichen Codes in einer Stufe eine Zeile mit Anzahl, darunter einzeln', () => {
    const punkte = [
      ...[1, 2, 3, 4].map((i) => punkt('aufgabe', 'sofort', `2026-11-2${i}`, { titel: `A${i}` })),
      ...[1, 2, 3].map((i) => punkt('aufgabe', 'bald', `2026-12-1${i}`, { titel: `B${i}` })),
    ]
    const { zeilen } = zutunZeilen({ punkte, radar: [], heute: HEUTE, gruppe: 'produktion' })
    expect(zeilen).toHaveLength(4)
    expect(zeilen[0]).toMatchObject({ art: 'sammel', code: 'aufgabe', n: 4, stufe: 'sofort', datum: '2026-11-21', pfad: 'aufgaben' })
    expect(zeilen.slice(1).every((z) => z.art === 'punkt' && z.stufe === 'bald')).toBe(true)
  })

  it('verschiedene Ziele derselben Sammelzeile führen auf die Seite des Bereichs', () => {
    const punkte = [1, 2, 3, 4].map((i) => punkt('bericht_fehlt', 'bald', `2026-11-0${i}`, { tag: { nr: i, unit: null } }, `tagesbericht/${i}`))
    const { zeilen } = zutunZeilen({ punkte, radar: [], heute: HEUTE, gruppe: 'produktion' })
    expect(zeilen).toEqual([expect.objectContaining({ art: 'sammel', n: 4, pfad: 'tagesbericht' })])
  })

  it('ein Ziel mit Tag in der Adresse führt gesammelt auf die Seite ohne Tag (AP DA9)', () => {
    const punkte = [1, 2, 3, 4].map((i) => punkt('bericht_fehlt', 'bald', `2026-11-0${i}`, { tag: { nr: i, unit: null } }, `tagesbericht?tag=${i}`))
    const { zeilen } = zutunZeilen({ punkte, radar: [], heute: HEUTE, gruppe: 'produktion' })
    expect(zeilen).toEqual([expect.objectContaining({ art: 'sammel', n: 4, pfad: 'tagesbericht' })])
  })
})

describe('Zu tun: Reihenfolge', () => {
  it('sofort vor bald, darin nach Datum, ohne Datum zuletzt', () => {
    const punkte = [
      punkt('mail', 'sofort', null, { n: 2 }, 'email'),
      punkt('aufgabe', 'bald', '2026-12-10'),
      punkt('aufgabe', 'sofort', '2026-12-01'),
      punkt('dispo_unbestaetigt', 'sofort', '2026-12-07', {}, 'tagesdispo/1'),
    ]
    const radar = [meldung('finanzierungsluecke', null), meldung('drehtag_leer', '2026-12-08')]
    const { zeilen } = zutunZeilen({ punkte, radar, heute: HEUTE, gruppe: 'produktion' })
    expect(zeilen.map((z) => `${z.stufe} ${z.datum}`)).toEqual([
      'sofort 2026-12-01', 'sofort 2026-12-07', 'sofort null',
      'bald 2026-12-08', 'bald 2026-12-10', 'bald null',
    ])
  })
})

describe('Zu tun: Doppelte', () => {
  it('was der Radar meldet, fällt aus den Punkten weg; eine ablaufende Genehmigung bleibt', () => {
    const punkte = [
      punkt('bewilligung', 'sofort', '2026-12-07', { name: 'Kind' }, 'vertraege'),
      punkt('genehmigung', 'bald', '2026-12-09', { art: 'fehlt', motiv: 'Hafen' }, 'motive'),
      punkt('genehmigung', 'bald', '2026-12-10', { art: 'laeuft_ab', motiv: 'Deich' }, 'motive'),
    ]
    const { zeilen } = zutunZeilen({ punkte, radar: [], heute: HEUTE, gruppe: 'produktion' })
    expect(zeilen.map((z) => (z as any).punkt.werte.motiv)).toEqual(['Deich'])
  })

  it('"nicht eingeplant" kommt aus den Punkten (Z7), der Radar zählt anders', () => {
    const radar = [meldung('szenen_nicht_eingeplant', null, { werte: { n: 6 } })]
    const mit = zutunZeilen({ punkte: [punkt('nicht_eingeplant', 'bald', null, { n: 10 }, 'staebchenplan')], radar, heute: HEUTE, gruppe: 'produktion' })
    expect(mit.zeilen.map((z) => z.art)).toEqual(['punkt'])
    const ohne = zutunZeilen({ punkte: [], radar, heute: HEUTE, gruppe: 'regie' })
    expect(ohne.zeilen.map((z) => z.art)).toEqual(['radar'])
  })

  it('Hinweise und Vergangenes kommen nicht vor', () => {
    const radar = [
      meldung('daemmerung', '2026-12-07', { severity: 'info' }),
      meldung('drehtag_leer', '2026-12-01', { vergangen: true }),
    ]
    expect(zutunZeilen({ punkte: [], radar, heute: HEUTE, gruppe: 'produktion' }).zeilen).toEqual([])
  })
})

describe('Zu tun: Grenze zwischen heute und morgen', () => {
  it('heute und früher sofort, ab morgen bald, nach 14 Tagen fern', () => {
    expect(radarStufe('2026-12-05', HEUTE)).toBe('sofort')
    expect(radarStufe('2026-12-06', HEUTE)).toBe('sofort')
    expect(radarStufe('2026-12-07', HEUTE)).toBe('bald')
    expect(radarStufe('2026-12-20', HEUTE)).toBe('bald')
    expect(radarStufe('2026-12-21', HEUTE)).toBe('fern')
    expect(radarStufe(null, HEUTE)).toBe('bald')
    // über den Monatswechsel
    expect(radarStufe('2027-01-03', '2026-12-20')).toBe('bald')
    expect(radarStufe('2027-01-04', '2026-12-20')).toBe('fern')
  })

  it('Fernes steht nicht in der Liste, nur als Zahl', () => {
    const radar = [meldung('drehtag_leer', '2026-12-06'), meldung('drehtag_leer', '2026-12-30'), meldung('gesperrt', '2027-01-10')]
    const { zeilen, fern } = zutunZeilen({ punkte: [], radar, heute: HEUTE, gruppe: 'produktion' })
    expect(zeilen).toHaveLength(1)
    expect(fern).toBe(2)
  })
})

describe('Zu tun: Abteilungsleitung', () => {
  it('nur Meldungen, die eine eigene Person nennen', () => {
    const radar = [
      meldung('ruhezeit', '2026-12-08', { werte: { name: 'Kai Stahl' } }),
      meldung('ruhezeit', '2026-12-08', { werte: { name: 'Jemand' } }),
      meldung('arbeitszeit', '2026-12-09', { werte: { n: 7, namen: ['A', 'Kai Stahl'] } }),
      meldung('vertrag_fehlt', '2026-12-10', { werte: { personen: [{ name: 'Kai Stahl' }] } }),
      meldung('drehtag_leer', '2026-12-08'),
    ]
    const eigene = zutunZeilen({ punkte: [], radar, heute: HEUTE, gruppe: 'abteilung', eigeneNamen: ['Kai Stahl'] })
    expect(eigene.zeilen.map((z) => (z.art === 'tag' ? `${z.code} ${z.n}` : z.art === 'radar' ? z.meldung.code : z.art))).toEqual([
      'ruhezeit 1', 'arbeitszeit 7', 'vertrag_fehlt',
    ])
    expect(zutunZeilen({ punkte: [], radar, heute: HEUTE, gruppe: 'abteilung' }).zeilen).toEqual([])
    expect(zutunZeilen({ punkte: [], radar, heute: HEUTE, gruppe: 'regie' }).zeilen).toHaveLength(4)
  })

  it('nenntPerson liest name, namen und personen', () => {
    expect(nenntPerson(meldung('x', null, { werte: { name: 'A' } }), ['A'])).toBe(true)
    expect(nenntPerson(meldung('x', null, { werte: { namen: ['B', 'A'] } }), ['A'])).toBe(true)
    expect(nenntPerson(meldung('x', null, { werte: { personen: [{ name: 'A' }] } }), ['A'])).toBe(true)
    expect(nenntPerson(meldung('x', null, { werte: { name: 'A' } }), [])).toBe(false)
  })
})
