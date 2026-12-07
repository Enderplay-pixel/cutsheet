/**
 * Das Wetter der Drehzeit (Dashboard-Plan, AP DA10), mit gespeicherten
 * Antworten im Aufbau von Bright Sky; kein Test geht ins Netz. Der
 * Zwischenspeicher steht in datenbank.test.ts.
 */
import { describe, it, expect } from 'vitest'
import { drehzeit, tageswetter, LAGE_DE, type Stunde } from '../lib/wetter'
import { anfrageAdresse } from '../services/wetter'
import { wetterLageT } from '../../../client/src/lib/texte/Dashboard'

/** Eine Stunde wie Bright Sky sie mit tz=Europe/Berlin liefert */
const h = (tagUhr: string, w: Partial<Stunde> = {}): Stunde => ({
  timestamp: `${tagUhr}:00+01:00`, temperature: 5, precipitation: 0, precipitation_probability: 5,
  wind_gust_speed: 20, condition: 'dry', icon: 'cloudy', ...w,
})
const tag = (datum: string, je: (stunde: number) => Partial<Stunde> = () => ({})) =>
  Array.from({ length: 24 }, (_, i) => h(`${datum}T${String(i).padStart(2, '0')}:00`, je(i)))

describe('Wetter der Drehzeit', () => {
  it('trocken: Lage, Tiefst- und Höchstwert, Regen, Böe', () => {
    const stunden = tag('2026-12-08', (i) => ({ temperature: i, icon: i < 15 ? 'cloudy' : 'partly-cloudy-day', wind_gust_speed: i === 15 ? 52.4 : 20 }))
    const { von, bis } = drehzeit('2026-12-08', 8 * 60, 18 * 60)
    // Stunden mit Zeitstempel 09:00 bis 18:00 (Regen und Böe gelten für die Stunde davor);
    // sechs bedeckt, vier wolkig: die häufigere Lage gilt
    expect(tageswetter(stunden, von, bis)).toEqual({ lage: 'bedeckt', min: 9, max: 18, regen: 5, regen_mm: 0, boee: 52, stunden: 10 })
  })

  it('Regen nur nachts außerhalb der Drehzeit zählt nicht', () => {
    const stunden = tag('2026-12-08', (i) => (i < 5 ? { condition: 'rain', icon: 'rain', precipitation: 2, precipitation_probability: 90 } : {}))
    const { von, bis } = drehzeit('2026-12-08', 7 * 60 + 30, 19 * 60 + 30)
    const w = tageswetter(stunden, von, bis)!
    expect(w.lage).toBe('bedeckt')
    expect(w.regen).toBe(5)
    expect(w.regen_mm).toBe(0)
  })

  it('die häufigste Lage gilt; eine Stunde Regen steht nur in Wahrscheinlichkeit und Menge', () => {
    // Gemessen am 07.12.2026: eine Stunde mit 0,1 mm am Ende machte den Tag sonst zu "Regen"
    const stunden = tag('2026-12-08', (i) => (i === 10 ? { condition: 'rain', precipitation_probability: 80, precipitation: 1.25 } : {}))
    const w = tageswetter(stunden, '2026-12-08T08:00', '2026-12-08T18:00')!
    expect(w.lage).toBe('bedeckt')
    expect(w.regen).toBe(80)
    expect(w.regen_mm).toBe(1.3)
  })

  it('bei Gleichstand gewinnt die schwerere Lage', () => {
    // 09:00 bis 18:00: fünf Stunden Schnee, fünf bedeckt
    const stunden = tag('2026-12-08', (i) => (i >= 14 ? { condition: 'snow', icon: 'snow' } : {}))
    expect(tageswetter(stunden, '2026-12-08T08:00', '2026-12-08T18:00')!.lage).toBe('schnee')
  })

  it('Drehschluss nach Mitternacht nimmt die Stunden des Folgetags', () => {
    expect(drehzeit('2026-12-08', 18 * 60, 2 * 60)).toEqual({ von: '2026-12-08T18:00', bis: '2026-12-09T02:00' })
    expect(drehzeit('2026-12-08', 18 * 60, 26 * 60)).toEqual({ von: '2026-12-08T18:00', bis: '2026-12-09T02:00' })
    const stunden = [...tag('2026-12-08'), ...tag('2026-12-09', (i) => (i === 1 ? { precipitation_probability: 70, temperature: -3 } : {}))]
    const w = tageswetter(stunden, '2026-12-08T18:00', '2026-12-09T02:00')!
    expect(w.regen).toBe(70)
    expect(w.min).toBe(-3)
  })

  it('leere Stunden und Stunden außerhalb ergeben keinen Wert', () => {
    expect(tageswetter([], '2026-12-08T08:00', '2026-12-08T18:00')).toBeNull()
    expect(tageswetter(tag('2026-12-07'), '2026-12-08T08:00', '2026-12-08T18:00')).toBeNull()
  })

  it('Unbekanntes zeigt nur Temperatur und Regen', () => {
    const stunden = tag('2026-12-08', () => ({ condition: null, icon: 'meteor', precipitation_probability: null, precipitation: null }))
    const w = tageswetter(stunden, '2026-12-08T08:00', '2026-12-08T18:00')!
    expect(w.lage).toBeNull()
    expect(w.min).toBe(5)
    expect(w.regen).toBeNull()
  })

  it('die Anfrage enthält nur zwei auf zwei Stellen gerundete Zahlen und ein Datum', () => {
    const url = new URL(anfrageAdresse(54.371234, 8.656789, '2026-12-08'))
    expect(url.origin + url.pathname).toBe('https://api.brightsky.dev/weather')
    expect(Object.fromEntries(url.searchParams)).toEqual({ lat: '54.37', lon: '8.66', date: '2026-12-08', tz: 'Europe/Berlin' })
  })

  it('jede Lage hat ihr deutsches Wort fürs Tagesblatt und ihren Text in drei Sprachen', () => {
    expect(Object.keys(wetterLageT).sort()).toEqual(Object.keys(LAGE_DE).sort())
    for (const t of Object.values(wetterLageT)) for (const l of ['de', 'en', 'fr'] as const) expect(t[l].trim()).not.toBe('')
  })
})
