/**
 * Das Werk nach FFG § 40 und sein Vorstopp (Plan Seitenaufbau Stammdaten,
 * R-6, R-7, AP ST4).
 *
 * FFG 2025 § 40: Abs. 1 programmfüllend ab 79 Minuten, ein Kinderfilm ab 59;
 * Abs. 3 Kurzfilm höchstens 30 Minuten, Werbe- und Imagefilme sind keine
 * Kurzfilme. Eingeordnet wird nur ein Werk aus Deutschland; Werbefilm,
 * Imagefilm und Creator-Projekte nicht.
 */
import { vorstopp, vorstoppSumme } from './vorstopp'

export type FfgEinordnung = 'kurz' | 'weder' | 'kinder' | 'lang'

const OHNE_EINORDNUNG = ['Werbefilm', 'Imagefilm']

type Werk = { length_minutes?: unknown; format?: unknown; project_kind?: unknown }

/**
 * `land` ist `project_settings.country`; ohne Einstellungen gilt die Vorgabe
 * Deutschland wie auf der Seite. Leere oder 0 Minuten: keine Angabe.
 */
export function ffgEinordnung(werk: Werk, land: unknown): FfgEinordnung | null {
  const herkunft = land === null || land === undefined ? 'Deutschland' : String(land)
  if (herkunft.trim().toLowerCase() !== 'deutschland') return null
  const format = String(werk.format ?? '').trim()
  // Die Projektart folgt beim Speichern und in der Migration dem Format (routes/projects.ts)
  if (werk.project_kind === 'creator' || OHNE_EINORDNUNG.includes(format)) return null
  const minuten = Number(werk.length_minutes)
  if (werk.length_minutes === null || werk.length_minutes === '' || !Number.isFinite(minuten) || minuten <= 0) return null
  if (minuten <= 30) return 'kurz'
  if (minuten >= 79) return 'lang'
  if (minuten >= 59) return 'kinder'
  return 'weder'
}

type Szene = { pretimed_seconds?: number | string | null; eighths?: number | string | null }

/**
 * Länge des Werks aus den Szenen in Minuten. Ist keine Szene gestoppt, ist
 * es eine Schätzung aus den Achteln; keine Szenen: keine Angabe.
 */
export function werkVorstopp(szenen: Szene[]): { minuten: number; geschaetzt: boolean } | null {
  if (szenen.length === 0) return null
  return {
    minuten: Math.round(vorstoppSumme(szenen).sekunden / 60),
    geschaetzt: szenen.every((s) => vorstopp(s).geschaetzt),
  }
}
