/**
 * Phase eines Projekts (Plan "CutSheet Seitenaufbau - Dashboard", AP DA1,
 * Entscheidung E4): Die Phase ergibt sich aus den Drehtagen; der Status aus
 * den Stammdaten gewinnt nur bei Postproduktion, Abgeschlossen, Archiviert.
 *
 * Anlass, gemessen am 30.11.2026: Lokal standen 173 von 178 Projekten auf
 * "Vorproduktion", auch solche mit laufendem Dreh.
 */
import { describe, it, expect } from 'vitest'
import { phase } from '../lib/phase'
import type { DrehTag } from '../lib/drehstand'

let id = 1
const tag = (date: string, status = 'Geplant', zweiteUnit = false): DrehTag => ({
  id: id++, date, status, unit_id: zweiteUnit ? 2 : null, unit_is_main: !zweiteUnit, unit_short: zweiteUnit ? '2U' : null, unit_name: zweiteUnit ? '2. Unit' : null,
})
const projekt = (status = 'Vorproduktion', archived: boolean | number = false) => ({ status, archived })

// Drehzeitraum 01.03. bis 05.03.2027; die Reserve am 08.03. verlängert ihn nicht
const tage = [tag('2027-03-01'), tag('2027-03-03'), tag('2027-03-05'), tag('2027-03-08', 'Reserve'), tag('2027-02-20', 'Ausgefallen')]

describe('phase: Regel 1, Abschluss', () => {
  it('Status Abgeschlossen gewinnt, auch mitten im Dreh', () => {
    expect(phase(projekt('Abgeschlossen'), tage, '2027-03-03')).toEqual({ phase: 'abschluss', hinweis: null })
  })
  it('Status Archiviert', () => {
    expect(phase(projekt('Archiviert'), tage, '2027-03-03').phase).toBe('abschluss')
  })
  it('archiviert gesetzt (Spalte archived, 1 oder true)', () => {
    expect(phase(projekt('Produktion', 1), tage, '2027-03-03').phase).toBe('abschluss')
    expect(phase(projekt('Produktion', true), [], '2027-03-03').phase).toBe('abschluss')
  })
})

describe('phase: Regel 2, Status Postproduktion', () => {
  it('gewinnt auch vor dem ersten Drehtag, ohne Hinweis', () => {
    expect(phase(projekt('Postproduktion'), tage, '2027-01-01')).toEqual({ phase: 'post', hinweis: null })
  })
})

describe('phase: Regel 3, keine aktiven Tage', () => {
  it('ohne Drehtage: Vorbereitung', () => {
    expect(phase(projekt(), [], '2027-03-03')).toEqual({ phase: 'vorbereitung', hinweis: null })
  })
  it('nur Reserve, Ausgefallen und Tage ohne Datum: Vorbereitung', () => {
    expect(phase(projekt(), [tag('2026-01-01', 'Reserve'), tag('2026-01-02', 'Ausgefallen'), tag('')], '2027-03-03').phase).toBe('vorbereitung')
  })
})

describe('phase: Regel 4, Lage von heute zu den aktiven Tagen', () => {
  const faelle: [string, string, string][] = [
    ['am Tag vor dem ersten Drehtag', '2027-02-28', 'vorbereitung'],
    ['am ersten Drehtag', '2027-03-01', 'dreh'],
    ['an einem drehfreien Tag dazwischen', '2027-03-02', 'dreh'],
    ['am letzten Drehtag', '2027-03-05', 'dreh'],
    ['am Tag danach', '2027-03-06', 'post'],
  ]
  for (const [name, heute, erwartet] of faelle) {
    it(`${name}: ${erwartet}`, () => expect(phase(projekt(), tage, heute).phase).toBe(erwartet))
  }

  it('ein Tag ohne Datum zählt nicht als erster oder letzter Tag', () => {
    expect(phase(projekt(), [tag(''), tag('2027-03-01')], '2027-02-28').phase).toBe('vorbereitung')
  })

  it('der letzte Tag der 2. Unit verlängert den Dreh', () => {
    expect(phase(projekt(), [...tage, tag('2027-03-09', 'Geplant', true)], '2027-03-07').phase).toBe('dreh')
  })
})

describe('phase: Hinweis status_veraltet', () => {
  it('Post aus den Drehtagen, Status passt nicht: Hinweis mit letztem Drehtag und Status', () => {
    expect(phase(projekt('Produktion'), tage, '2027-03-20')).toEqual({
      phase: 'post', hinweis: { code: 'status_veraltet', letzter_drehtag: '2027-03-05', status: 'Produktion' },
    })
  })
  it('kein Hinweis in Vorbereitung und Dreh', () => {
    expect(phase(projekt('Vorproduktion'), tage, '2027-03-03').hinweis).toBeNull()
    expect(phase(projekt('Vorproduktion'), tage, '2027-01-03').hinweis).toBeNull()
  })
})
