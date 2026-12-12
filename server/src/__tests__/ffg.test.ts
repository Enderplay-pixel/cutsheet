import { describe, it, expect } from 'vitest'
import { ffgEinordnung, werkVorstopp } from '../lib/ffg'

/**
 * Einordnung nach FFG 2025 § 40 (Plan Seitenaufbau Stammdaten, R-6, AP ST4):
 * Kurzfilm bis 30 Minuten, programmfüllend ab 79, als Kinderfilm ab 59.
 */
describe('FFG-Einordnung', () => {
  const spielfilm = (length_minutes: unknown) => ({ length_minutes, format: 'Spielfilm', project_kind: 'film' })

  it.each([
    [30, 'kurz'],
    [31, 'weder'],
    [58, 'weder'],
    [59, 'kinder'],
    [78, 'kinder'],
    [79, 'lang'],
    [118, 'lang'],
  ])('%s Minuten: %s', (minuten, erwartet) => {
    expect(ffgEinordnung(spielfilm(minuten), 'Deutschland')).toBe(erwartet)
  })

  it('leere Laufzeit: keine Angabe', () => {
    for (const leer of [null, undefined, '', 0]) expect(ffgEinordnung(spielfilm(leer), 'Deutschland')).toBeNull()
  })

  it('Werbefilm, Imagefilm und Creator-Projekte ohne Einordnung', () => {
    expect(ffgEinordnung({ length_minutes: 20, format: 'Werbefilm', project_kind: 'film' }, 'Deutschland')).toBeNull()
    expect(ffgEinordnung({ length_minutes: 20, format: 'Imagefilm', project_kind: 'film' }, 'Deutschland')).toBeNull()
    expect(ffgEinordnung({ length_minutes: 20, format: 'YouTube-Video', project_kind: 'creator' }, 'Deutschland')).toBeNull()
  })

  it('nur bei Herkunftsland Deutschland; ohne Einstellungen gilt die Vorgabe Deutschland', () => {
    expect(ffgEinordnung(spielfilm(118), 'Österreich')).toBeNull()
    expect(ffgEinordnung(spielfilm(118), '')).toBeNull()
    expect(ffgEinordnung(spielfilm(118), ' deutschland ')).toBe('lang')
    expect(ffgEinordnung(spielfilm(118), undefined)).toBe('lang')
  })
})

/** Vorstopp des Werks (R-7): geschätzt, solange keine Szene gestoppt ist */
describe('Vorstopp des Werks', () => {
  it('keine Szenen: keine Angabe', () => {
    expect(werkVorstopp([])).toBeNull()
  })

  it('243 Achtel ohne Stoppzeit: aus dem Drehbuch geschätzt, 30 Minuten', () => {
    // SALZWIND, gemessen am 05.12.2026: 243 Achtel, keine Szene vorgestoppt
    const szenen = [{ eighths: 240, pretimed_seconds: null }, { eighths: 3, pretimed_seconds: '' }]
    expect(werkVorstopp(szenen)).toEqual({ minuten: 30, geschaetzt: true })
  })

  it('eine gestoppte Szene macht den Vorstopp zum gestoppten', () => {
    expect(werkVorstopp([{ eighths: 8, pretimed_seconds: 120 }, { eighths: 16, pretimed_seconds: null }]))
      .toEqual({ minuten: 4, geschaetzt: false })
  })
})
