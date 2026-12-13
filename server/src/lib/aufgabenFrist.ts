import { istIsoDatum } from './datum'
import { plusTage } from './board'

/**
 * Frist einer Aufgabe (Aufgaben-Plan AU3, Rechenregel Z2, 13.12.2026).
 *
 * Eine Aufgabe hat ein festes Datum (`due_date`) oder hängt an einem Drehtag
 * mit einem Abstand in Kalendertagen (`due_offset_days`, 0 = am Drehtag).
 * Dann ist die Frist das Datum des Drehtags minus den Abstand und wandert mit,
 * wenn der Drehplan den Tag verschiebt. Ein Drehtag ohne Datum ergibt keine
 * Frist. Gemessen am 05.12.2026: kein Bezug, und Fristen, die eigentlich am
 * Drehtag hängen ("Polizeibegleitung Nachtdreh anfragen"), standen als festes
 * Datum, das beim Verschieben niemand nachzog.
 *
 * Eine Rechnung für Seite, Dashboard und Auskunft, damit alle dieselbe Zahl
 * zeigen. Bewusst in TypeScript und nicht als `date::date` in SQL: das Datum
 * eines Drehtags ist Text, und ein einziger ungültiger Wert ließ am 25.10.2026
 * eine ganze Übersicht scheitern (routes/projects.ts).
 */

/** Die Spalten der Aufgabe, aus denen die Frist folgt */
export type FristSpalten = { due_date?: unknown; due_offset_days?: unknown; shoot_day_id?: unknown }

/**
 * SQL: das Datum des Drehtags einer Aufgabe `t` als `frist_drehtag`, für
 * `fristVon`. In die Spaltenliste einer Abfrage, deren Aufgabe `t` heißt.
 */
export const FRIST_DREHTAG_SQL = '(SELECT fd.date FROM shoot_days fd WHERE fd.id = t.shoot_day_id) AS frist_drehtag'

/**
 * Die Frist als 'YYYY-MM-DD' oder null. Der Abstand gilt nur, solange der
 * Drehtag da ist; sonst das feste Datum (siehe `fristFesthalten`).
 */
export function fristVon(t: FristSpalten, drehtagDatum: unknown): string | null {
  if (t.shoot_day_id != null && t.due_offset_days != null) {
    return istIsoDatum(drehtagDatum) ? plusTage(String(drehtagDatum), -Number(t.due_offset_days)) : null
  }
  const datum = String(t.due_date ?? '').slice(0, 10)
  return istIsoDatum(datum) ? datum : null
}

type Zugriff = {
  all: (sql: string, werte?: any[]) => Promise<any[]>
  run: (sql: string, werte?: any[]) => Promise<{ changes: number }>
}

/**
 * Vor dem Löschen von Drehtagen: Aufgaben, deren Frist an ihnen hängt,
 * behalten die zuletzt errechnete Frist als festes Datum. Ohne das hätten sie
 * nach dem Löschen keine Frist mehr - der Fremdschlüssel leert nur den Bezug.
 * Der Abstand bleibt stehen: holt der Papierkorb den Drehtag zurück, hängt
 * die Frist wieder an ihm.
 */
export async function fristFesthalten(z: Zugriff, drehtage: number[]): Promise<number> {
  if (drehtage.length === 0) return 0
  const aufgaben = await z.all(
    `SELECT t.id, t.due_date, t.due_offset_days, t.shoot_day_id, ${FRIST_DREHTAG_SQL}
       FROM project_tasks t
      WHERE t.shoot_day_id = ANY(?::int[]) AND t.due_offset_days IS NOT NULL`,
    [drehtage])
  let n = 0
  for (const a of aufgaben) {
    const frist = fristVon(a, a.frist_drehtag)
    if (!frist) continue
    n += (await z.run('UPDATE project_tasks SET due_date = ? WHERE id = ?', [frist, a.id])).changes
  }
  return n
}
