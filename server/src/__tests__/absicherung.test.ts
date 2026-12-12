import { describe, it, expect } from 'vitest'
import { drehspanne, versicherungshinweis, kennzeichenFehlen, istFoerderung } from '../lib/absicherung'
import type { Drehzeitraum } from '../lib/drehzeitraum'

/**
 * Geld und Absicherung auf den Stammdaten (Plan "CutSheet Seitenaufbau -
 * Stammdaten", AP ST7): R-10 Versicherung deckt den Dreh, R-11 Kennzeichen
 * fehlt.
 */

const LEER: Drehzeitraum = { quelle: 'leer', haupt: null, weitere: [], geplant: null }
const GEPLANT: Drehzeitraum = { quelle: 'geplant', haupt: null, weitere: [], geplant: { von: '2027-03-01', bis: '2027-03-26', kalendertage: 26 } }
// Wie SALZWIND: Haupteinheit 01.03. bis 30.03.2027, 2. Unit am 04.03.2027
const SALZWIND: Drehzeitraum = {
  quelle: 'drehplan',
  haupt: { von: '2027-03-01', bis: '2027-03-30', tage: 20 },
  weitere: [{ unit_id: 2, name: '2. Unit', kurz: '2U', von: '2027-03-04', bis: '2027-03-04', tage: 1 }],
  geplant: null,
}
// Nur eine Nebeneinheit dreht, und zwar nach der Haupteinheit
const NUR_NEBEN: Drehzeitraum = {
  quelle: 'drehplan',
  haupt: null,
  weitere: [{ unit_id: 3, name: '2nd Unit', kurz: '2U', von: '2026-12-21', bis: '2026-12-28', tage: 6 }],
  geplant: null,
}

describe('drehspanne', () => {
  it('nimmt den ersten und letzten aktiven Tag über alle Units', () => {
    expect(drehspanne(SALZWIND)).toEqual({ von: '2027-03-01', bis: '2027-03-30' })
    expect(drehspanne({ ...SALZWIND, weitere: [{ ...SALZWIND.weitere[0], von: '2027-04-02', bis: '2027-04-03' }] }))
      .toEqual({ von: '2027-03-01', bis: '2027-04-03' })
    expect(drehspanne(NUR_NEBEN)).toEqual({ von: '2026-12-21', bis: '2026-12-28' })
  })

  it('hat ohne Drehplan keine Spanne, auch nicht aus dem geplanten Zeitraum', () => {
    expect(drehspanne(LEER)).toBeNull()
    expect(drehspanne(GEPLANT)).toBeNull()
  })
})

describe('R-10: Versicherung deckt den Dreh', () => {
  const FAELLE: Array<[string, Drehzeitraum, { end_date?: unknown }[], ReturnType<typeof versicherungshinweis>]> = [
    ['keine Versicherung, Drehtage da', SALZWIND, [], { code: 'keine', datum: '2027-03-01' }],
    ['eine endet vor dem letzten Drehtag', SALZWIND, [{ end_date: '2027-03-29' }], { code: 'endet', datum: '2027-03-30' }],
    ['alle enden vorher', SALZWIND, [{ end_date: '2027-01-31' }, { end_date: '2027-03-29' }], { code: 'endet', datum: '2027-03-30' }],
    ['eine endet am letzten Drehtag', SALZWIND, [{ end_date: '2027-03-30' }], null],
    ['eine deckt, eine nicht', SALZWIND, [{ end_date: '2027-03-29' }, { end_date: '2027-04-30' }], null],
    ['ohne Ende läuft sie weiter', SALZWIND, [{ end_date: null }], null],
    ['Ende als Zeitstempel (DATE-Spalte)', SALZWIND, [{ end_date: '2027-04-30T00:00:00.000Z' }], null],
    ['letzter Tag der Nebeneinheit zählt', { ...SALZWIND, weitere: [{ ...SALZWIND.weitere[0], bis: '2027-04-10' }] }, [{ end_date: '2027-04-01' }], { code: 'endet', datum: '2027-04-10' }],
    ['nur Nebeneinheit, keine Versicherung', NUR_NEBEN, [], { code: 'keine', datum: '2026-12-21' }],
    ['keine Drehtage, keine Versicherung', LEER, [], null],
    ['nur geplanter Zeitraum, keine Versicherung', GEPLANT, [], null],
    ['keine Drehtage, Versicherung abgelaufen', LEER, [{ end_date: '2020-01-01' }], null],
  ]
  for (const [fall, dz, versicherungen, erwartet] of FAELLE) {
    it(fall, () => expect(versicherungshinweis(dz, versicherungen)).toEqual(erwartet))
  }
})

describe('R-11: Kennzeichen fehlt', () => {
  const f = (type: string, status: string, reference: unknown = '') => ({ type, status, reference })

  it('zählt zugesagte und ausgezahlte Förderungen ohne Kennzeichen', () => {
    expect(kennzeichenFehlen([f('Förderung', 'zugesagt'), f('Förderung', 'ausgezahlt')])).toBe(2)
  })

  it('zählt geplante und beantragte nicht', () => {
    expect(kennzeichenFehlen([f('Förderung', 'geplant'), f('Förderung', 'beantragt')])).toBe(0)
  })

  it('zählt eine Förderung mit Kennzeichen nicht, Leerzeichen sind kein Kennzeichen', () => {
    expect(kennzeichenFehlen([f('Förderung', 'zugesagt', 'FFA-2027-0815'), f('Förderung', 'zugesagt', '   '), f('Förderung', 'zugesagt', null)])).toBe(2)
  })

  it('zählt regionale und nationale Förderungen, keine anderen Geldgeber', () => {
    expect(kennzeichenFehlen([
      f('Förderung regional', 'zugesagt'), f('Förderung national', 'ausgezahlt'),
      f('Sender', 'zugesagt'), f('Eigenmittel', 'zugesagt'), f('Vertrieb', 'zugesagt'),
    ])).toBe(2)
    expect(istFoerderung('Förderung regional')).toBe(true)
    expect(istFoerderung('Sonstiges')).toBe(false)
    expect(istFoerderung(null)).toBe(false)
  })

  it('wie SALZWIND: sieben Förderungen ohne Kennzeichen, davon vier zugesagt oder ausgezahlt', () => {
    const salzwind = ['zugesagt', 'ausgezahlt', 'zugesagt', 'geplant', 'zugesagt', 'geplant', 'beantragt'].map((s) => f('Förderung', s))
    expect(kennzeichenFehlen(salzwind)).toBe(4)
  })
})
