/**
 * Welcher Drehtag ist gemeint (Dashboard-Plan, AP DA9)?
 *
 * `client/src/lib/tagWahl.ts` ist rein und wird hier geprüft wie
 * `auswahl.test.ts` es mit Client-Dateien tut. Gemessen am 30.11.2026 (767):
 * Vom Dashboard in den Tagesbericht stand immer "Tag 1 - 06.11.2026" statt
 * Tag 20 oder 21.
 */
import { describe, it, expect } from 'vitest'
import { tagWahl } from '../../../client/src/lib/tagWahl'

const HEUTE = '2026-11-30'
const tage = [
  { id: 11, date: '2026-11-06' },
  { id: 12, date: '2026-11-27T00:00:00.000Z' },
  { id: 13, date: '2026-11-30' },
  { id: 14, date: '2026-12-01' },
  { id: 15, date: null },
]

describe('tagWahl', () => {
  it('nimmt die Kennung aus der Adresse, wenn es den Tag im Projekt gibt', () => {
    expect(tagWahl(tage, '12', HEUTE)).toBe(12)
    expect(tagWahl(tage, '14', HEUTE)).toBe(14)
    expect(tagWahl(tage, ' 15 ', HEUTE)).toBe(15)
  })

  it('ungültige und fremde Kennungen fallen auf den Standard', () => {
    for (const roh of ['', 'abc', '12abc', '-12', '1.5', '0', '99', '1e1', null]) {
      expect(tagWahl(tage, roh, HEUTE), String(roh)).toBe(13)
    }
  })

  it('Standard ist der letzte Tag bis heute, auch mit Zeitstempel und in beliebiger Reihenfolge', () => {
    expect(tagWahl(tage, null, '2026-11-29')).toBe(12)
    expect(tagWahl([...tage].reverse(), null, '2026-11-29')).toBe(12)
    expect(tagWahl(tage, null, '2027-01-01')).toBe(14)
  })

  it('liegt kein Tag bis heute, ist es der erste; ohne Tage keiner', () => {
    expect(tagWahl(tage, null, '2026-11-01')).toBe(11)
    expect(tagWahl([{ id: 21, date: null }, { id: 22, date: '2027-03-01' }], null, HEUTE)).toBe(21)
    expect(tagWahl([], '12', HEUTE)).toBeNull()
    expect(tagWahl(undefined, null, HEUTE)).toBeNull()
  })

  it('zwei Units am selben Datum: der erste der Liste', () => {
    const zwei = [{ id: 31, date: '2026-11-30' }, { id: 32, date: '2026-11-30' }]
    expect(tagWahl(zwei, null, HEUTE)).toBe(31)
  })
})
