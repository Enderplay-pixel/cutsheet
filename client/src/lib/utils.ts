import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { parseISO } from 'date-fns'
import { aktuellesGebietsschema } from './useT'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Datum und Beträge in der gewählten Sprache. Vorher fest Deutsch: Im
// englischen Modus stand auf dem Dashboard "Montag, 26. Oktober 2026".
function datum(date: string | Date, form: Intl.DateTimeFormatOptions): string {
  try {
    const d = typeof date === 'string' ? parseISO(date) : date
    if (Number.isNaN(d.getTime())) return String(date)
    return d.toLocaleDateString(aktuellesGebietsschema(), form)
  } catch {
    return String(date)
  }
}

export function formatDate(date: string | Date): string {
  return datum(date, { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export function formatDateLong(date: string | Date): string {
  return datum(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

export function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`
}

/**
 * Uhrzeit aus Text in Minuten seit Mitternacht, NaN bei Unsinn.
 *
 * Versteht 16:30, 16.30, 1630, 930 und 9. Vorher wurde nur am Doppelpunkt
 * getrennt - gemessen am 31.10.2026: "1630" ergab 1630 Stunden ("1630:00"),
 * "16.30" still 16:18, "25:99" 26:39, "-1" -1:00, und das Zeitfeld übernahm
 * es. Gültig ist 00:00 bis 23:59; über Mitternacht rechnet `dauer`.
 */
export function parseTime(timeStr: string): number {
  const text = timeStr.trim()
  const mitTrenner = /^(\d{1,2})[:.](\d{1,2})$/.exec(text)
  const nurZiffern = /^\d{1,4}$/.exec(text)
  let h: number
  let m: number
  if (mitTrenner) {
    h = Number(mitTrenner[1])
    m = Number(mitTrenner[2])
  } else if (nurZiffern) {
    // Bis zwei Ziffern sind Stunden, drei oder vier enden auf die Minuten
    h = text.length <= 2 ? Number(text) : Number(text.slice(0, -2))
    m = text.length <= 2 ? 0 : Number(text.slice(-2))
  } else {
    return NaN
  }
  return h > 23 || m > 59 ? NaN : h * 60 + m
}

/** Eine Zahl mit fester Zahl an Nachkommastellen in der gewählten Sprache: "4,3". */
export function zahlText(n: number, stellen: number): string {
  return n.toLocaleString(aktuellesGebietsschema(), { minimumFractionDigits: stellen, maximumFractionDigits: stellen })
}

export function formatCurrency(cents: number): string {
  return (cents / 100).toLocaleString(aktuellesGebietsschema(), { style: 'currency', currency: 'EUR' })
}

/** ISO-Kalenderwoche eines Datums "JJJJ-MM-TT" (Cashflow, Dashboard). */
export function kalenderwoche(iso: string): number {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7))
  const jahr = d.getUTCFullYear()
  return 1 + Math.floor((d.getTime() - Date.UTC(jahr, 0, 1)) / (7 * 86_400_000))
}

export function eighthsToString(eighths: number): string {
  const full = Math.floor(eighths / 8)
  const remainder = eighths % 8
  if (remainder === 0) return `${full}`
  if (full === 0) return `${remainder}/8`
  return `${full} ${remainder}/8`
}

/**
 * Streifenfarbe aus INT/EXT und Tageszeit.
 *
 * Vorher kannte die Zuordnung nur INT/EXT × TAG/NACHT, alles andere wurde
 * Außen-Nacht - gemessen am 27.10.2026: INT MORGEN, INT DÄMMERUNG und jede
 * INT/EXT-Szene erschienen so. Jetzt: MORGEN zählt als Tag, DÄMMERUNG als
 * Nacht, INT/EXT als Außen (Wetter und Licht hängen am Außenteil).
 */
export function getStripClass(intExt: string, dayNight: string): string {
  return `strip-${szenenArt(intExt, dayNight)}`
}

export type SzenenArt = 'int-tag' | 'ext-tag' | 'int-nacht' | 'ext-nacht'
export const SZENEN_ARTEN: SzenenArt[] = ['int-tag', 'ext-tag', 'int-nacht', 'ext-nacht']

/**
 * Eine der vier Arten - Grundlage aller Szenenfarben (index.css, `.szene-*`).
 * Bis zum 03.11.2026 färbten Szenenübersicht, Drehplan und Tagesdispo mit
 * drei verschiedenen Schemata: Orange hieß im Drehplan Innen-Tag, in der
 * Dispo Innen-Nacht.
 */
export function szenenArt(intExt: string, dayNight: string): SzenenArt {
  const innen = String(intExt || '').toUpperCase() === 'INT'
  const dn = String(dayNight || '').toUpperCase()
  const nacht = dn === 'NACHT' || dn === 'DÄMMERUNG'
  return `${innen ? 'int' : 'ext'}-${nacht ? 'nacht' : 'tag'}`
}

export function debounce<T extends (...args: any[]) => void>(fn: T, delay: number): T {
  let timer: ReturnType<typeof setTimeout>
  return ((...args: any[]) => {
    clearTimeout(timer)
    timer = setTimeout(() => fn(...args), delay)
  }) as T
}

/**
 * Dauer zwischen zwei Uhrzeiten, die als Minuten seit Mitternacht vorliegen.
 * Liegt `bis` vor `von`, ging es über Mitternacht - dann zählt der nächste
 * Tag mit.
 *
 * Gemessen am 26.09.2026: der Tagesbericht rechnete für einen Nachtdreh von
 * 18:00 bis 02:00 `120 - 1080 = -960` Minuten und zeigte deshalb gar keine
 * Drehdauer an. Nachtdrehs sind im Film keine Ausnahme.
 *
 * Gleiche Uhrzeit heißt null Minuten, nicht 24 Stunden.
 */
export function dauer(von: number | null | undefined, bis: number | null | undefined): number {
  if (von == null || bis == null || !Number.isFinite(von) || !Number.isFinite(bis)) return 0
  const d = bis - von
  return d < 0 ? d + 24 * 60 : d
}

/**
 * Betrag aus einem Eingabefeld in Cent - ganzzahlig, ohne Fließkomma.
 *
 * Versteht "1.234,56", "1234,56", "1234.56", "12.50", "1 234,5", "1,234.56"
 * und ein Minus davor. Stehen Punkt und Komma beide drin, ist das letzte das
 * Dezimalzeichen. Ein einzelner Punkt vor genau drei Ziffern ("1.234") ist
 * ein Tausenderpunkt, sonst ein Dezimalpunkt. Leer ergibt 0, Unlesbares NaN.
 *
 * Vorher hatte jede Seite ihren eigenen Parser, und sie irrten in beide
 * Richtungen (gemessen am 31.10.2026): Kostenstand machte aus "1.234,56"
 * 1,23 €, Agenturen, Angebote, Casting und Reise aus "12.50" 1.250 €.
 */
export function betragInCent(text: string): number {
  let s = String(text ?? '').replace(/[\s €]/g, '')
  if (!s) return 0
  const negativ = s.startsWith('-')
  s = s.replace(/^[-+]/, '')
  const komma = s.lastIndexOf(',')
  const punkt = s.lastIndexOf('.')
  if (komma >= 0 && punkt >= 0) {
    s = komma > punkt ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (komma >= 0) {
    s = s.replace(',', '.')
  } else if (punkt >= 0 && (s.indexOf('.') !== punkt || /^\d{1,3}\.\d{3}$/.test(s))) {
    s = s.replace(/\./g, '')
  }
  if (!/^\d*(\.\d*)?$/.test(s) || !/\d/.test(s)) return NaN
  const [ganz, bruch = ''] = s.split('.')
  const cent = Number(ganz || 0) * 100 + Number((bruch + '00').slice(0, 2)) + (Number(bruch[2] ?? 0) >= 5 ? 1 : 0)
  return negativ ? -cent : cent
}

/**
 * Heutiges Datum als YYYY-MM-DD - aus den LOKALEN Bestandteilen.
 *
 * `new Date().toISOString().slice(0, 10)` liefert das Datum in UTC. In
 * Deutschland ist es zwischen Mitternacht und 02:00 dort noch der Vortag:
 * gemessen am 26.09.2026 markierte die Set-App um 01:30 den falschen Drehtag
 * als "Heute" - und die Kopfzeile daneben zeigte gleichzeitig das richtige.
 * Genau in dieser Stunde steht ein Nachtdreh noch am Set.
 */
export function heuteISO(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const t = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${t}`
}
