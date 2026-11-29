import { betragCsv } from './csv'

/**
 * Summen je Person im DOOD (AP A1): welche Spalten die Zusammenfassung und die
 * CSV haben, und was in der CSV darin steht. Eine Stelle für beide - bis zum
 * 29.11.2026 fehlten Beginn und Ende an beiden, obwohl der Server sie rechnete.
 *
 * Ohne `@/`, damit der Server-Test die Datei lesen kann.
 */

export interface DoodSummen {
  /** Erster und letzter Tag mit einem Kürzel, auch Reise, Probe und Anprobe; `null` ohne datierten Tag. */
  start: string | null
  ende: string | null
  total_work_days: number
  total_worked_days: number
  total_hold_days: number
  total_travel_days: number
  total_cost_cents: number | null
}

export type SummenSpalte = 'beginn' | 'ende' | 'arbeitstage' | 'gearbeitet' | 'haltetage' | 'reisetage' | 'kosten'

export function summenSpalten(mitKosten: boolean): SummenSpalte[] {
  return ['beginn', 'ende', 'arbeitstage', 'gearbeitet', 'haltetage', 'reisetage', ...(mitKosten ? ['kosten' as const] : [])]
}

/** "02.03.2027" in der gewählten Sprache; mit Jahr, weil ein Dreh über den Jahreswechsel gehen kann. */
export function tagText(iso: string | null, gebietsschema: string): string {
  if (!iso) return ''
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(gebietsschema, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
}

/** Die Werte einer Zeile der CSV, in der Reihenfolge von `summenSpalten`. */
export function summenWerte(z: DoodSummen, mitKosten: boolean, gebietsschema: string): string[] {
  const wert: Record<SummenSpalte, string> = {
    beginn: tagText(z.start, gebietsschema),
    ende: tagText(z.ende, gebietsschema),
    arbeitstage: String(z.total_work_days),
    gearbeitet: String(z.total_worked_days),
    haltetage: String(z.total_hold_days),
    reisetage: String(z.total_travel_days),
    // Wie alle CSV-Ausfuhren (Fund 180): Zahl mit Komma, ohne Währungszeichen.
    kosten: betragCsv(z.total_cost_cents ?? 0),
  }
  return summenSpalten(mitKosten).map(s => wert[s])
}
