/**
 * Drehzeitraum und Fertigstellung (Plan "CutSheet Seitenaufbau - Stammdaten",
 * AP ST1, Rechenregeln R-1 bis R-4).
 *
 * Anlass, gemessen am 05.12.2026: Die Stammdaten zeigten bei SALZWIND "26
 * Drehtage" (Kalendertage der Spalten) statt 20 der Haupteinheit und 1 der
 * 2. Unit, und der Drehschluss der Spalten lag vier Tage vor dem letzten
 * aktiven Tag.
 */
import { describe, it, expect } from 'vitest'
import { drehzeitraum, fertigstellung, kalendertage, type ZeitraumTag, type Drehzeitraum } from '../lib/drehzeitraum'

let naechsteId = 1
const ZWEITE = { id: 2, short: '2U', name: '2. Unit', sort: 1 }
const FLUG = { id: 3, short: '', name: 'Flugeinheit', sort: 2 }
const tag = (date: string, status = 'Geplant', unit?: { id: number; short: string; name: string; sort: number }): ZeitraumTag => ({
  id: naechsteId++,
  date,
  status,
  unit_id: unit?.id ?? null,
  unit_is_main: unit ? false : true,
  unit_short: unit?.short ?? null,
  unit_name: unit?.name ?? null,
  unit_sort: unit?.sort ?? 0,
})

const faelle: [string, Parameters<typeof drehzeitraum>[0], Drehzeitraum][] = [
  ['Reserve, Ausgefallen und Sperrtag zählen nicht',
    { tage: [tag('2027-03-01'), tag('2027-02-27', 'Reserve'), tag('2027-03-05', 'Ausgefallen'), tag('2027-03-09', 'Sperrtag'), tag('2027-03-03')] },
    { quelle: 'drehplan', haupt: { von: '2027-03-01', bis: '2027-03-03', tage: 2 }, weitere: [], geplant: null }],
  ['ein Tag ohne Datum zählt nicht',
    { tage: [tag('2027-03-01'), tag(''), tag('2027-03-02')] },
    { quelle: 'drehplan', haupt: { von: '2027-03-01', bis: '2027-03-02', tage: 2 }, weitere: [], geplant: null }],
  ['zwei Units getrennt, die 2. Unit ohne ihren Reservetag (SALZWIND)',
    { tage: [tag('2027-03-30'), tag('2027-03-01'), tag('2027-03-04', 'Geplant', ZWEITE), tag('2027-03-09', 'Reserve', ZWEITE)], shoot_start: '2027-03-01', shoot_end: '2027-03-26' },
    { quelle: 'drehplan', haupt: { von: '2027-03-01', bis: '2027-03-30', tage: 2 },
      weitere: [{ unit_id: 2, name: '2. Unit', kurz: '2U', von: '2027-03-04', bis: '2027-03-04', tage: 1 }], geplant: null }],
  ['weitere Units nach ihrer Reihenfolge, ohne Name das Kürzel',
    { tage: [tag('2027-03-02', 'Geplant', FLUG), tag('2027-03-03', 'Geplant', { ...ZWEITE, name: '' }), tag('2027-03-01')] },
    { quelle: 'drehplan', haupt: { von: '2027-03-01', bis: '2027-03-01', tage: 1 },
      weitere: [
        { unit_id: 2, name: '2U', kurz: '2U', von: '2027-03-03', bis: '2027-03-03', tage: 1 },
        { unit_id: 3, name: 'Flugeinheit', kurz: '', von: '2027-03-02', bis: '2027-03-02', tage: 1 },
      ], geplant: null }],
  ['nur Tage einer Nebeneinheit: keine Haupteinheit, die Spalten gelten nicht',
    { tage: [tag('2027-03-04', 'Geplant', ZWEITE), tag('2027-03-02', 'Reserve')], shoot_start: '2027-01-01', shoot_end: '2027-01-31' },
    { quelle: 'drehplan', haupt: null,
      weitere: [{ unit_id: 2, name: '2. Unit', kurz: '2U', von: '2027-03-04', bis: '2027-03-04', tage: 1 }], geplant: null }],
  ['keine aktiven Tage, beide Spalten: geplant mit Kalendertagen',
    { tage: [tag('2027-03-02', 'Reserve'), tag('')], shoot_start: '2027-03-01', shoot_end: '2027-03-26' },
    { quelle: 'geplant', haupt: null, weitere: [], geplant: { von: '2027-03-01', bis: '2027-03-26', kalendertage: 26 } }],
  ['keine Tage, nur Drehbeginn: geplant ohne Kalendertage',
    { tage: [], shoot_start: '2027-03-01', shoot_end: null },
    { quelle: 'geplant', haupt: null, weitere: [], geplant: { von: '2027-03-01', bis: null, kalendertage: null } }],
  ['keine Tage, Spalten als Zeitstempel: auf das Datum gekürzt',
    { tage: [], shoot_start: '2027-03-01T00:00:00.000Z', shoot_end: '2027-03-01 00:00:00' },
    { quelle: 'geplant', haupt: null, weitere: [], geplant: { von: '2027-03-01', bis: '2027-03-01', kalendertage: 1 } }],
  ['keine Tage, keine Spalten: leer',
    { tage: [], shoot_start: '', shoot_end: null },
    { quelle: 'leer', haupt: null, weitere: [], geplant: null }],
]

describe('Drehzeitraum (R-1 bis R-3)', () => {
  for (const [name, eingabe, erwartet] of faelle) it(name, () => expect(drehzeitraum(eingabe)).toEqual(erwartet))
})

describe('Kalendertage', () => {
  const kalender: [string, string, number | null][] = [
    ['2027-03-01', '2027-03-26', 26],
    ['2027-03-01', '2027-03-01', 1],
    // Über die Umstellung auf Sommerzeit (28.03.2027): ganze Tage, keine 23 Stunden
    ['2027-03-27', '2027-03-29', 3],
    ['2027-03-26', '2027-03-01', null],
    ['kein Datum', '2027-03-01', null],
  ]
  for (const [von, bis, erwartet] of kalender) it(`${von} bis ${bis}: ${erwartet}`, () => expect(kalendertage(von, bis)).toBe(erwartet))
})

describe('Fertigstellung (R-4)', () => {
  const phasen: [string, { end_date?: unknown }[], string | null][] = [
    ['spätestes Ende mehrerer Phasen, nicht die letzte in der Liste', [{ end_date: '2027-03-23' }, { end_date: '2027-04-02' }, { end_date: '2027-03-01' }], '2027-04-02'],
    ['Phasen ohne Datum zählen nicht', [{ end_date: '' }, { end_date: null }, { end_date: '2027-02-09' }, {}], '2027-02-09'],
    ['nur Phasen ohne Datum: keine Angabe', [{ end_date: '' }, { end_date: null }], null],
    ['kein Postplan: keine Angabe', [], null],
  ]
  for (const [name, eingabe, erwartet] of phasen) it(name, () => expect(fertigstellung(eingabe)).toBe(erwartet))
})
