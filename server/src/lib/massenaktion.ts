/**
 * Massenaktionen in Listen (Plan Kino-Ausbau, AP D3): Szenen, Stab,
 * Komparserie, Besetzung. Je Liste eine Route mit `{ ids, aktion, wert }`;
 * die Aktionen sind eine feste Liste je Route, freie Feldnamen gibt es nicht.
 */
import { db } from '../db'

/** Höchstens so viele Zeilen auf einmal - ein Drehbuch hat selten mehr. */
export const HOECHSTENS = 1000

/**
 * Prüft die Kennungen: eine Liste ganzer Zahlen, alle aus dem eigenen
 * Projekt. `'falsch'` heißt 400, `null` heißt 404 für die ganze Anfrage -
 * eine fremde Kennung ändert nichts, auch nicht an den eigenen.
 */
export async function eigeneKennungen(tabelle: 'scenes' | 'crew' | 'extras' | 'cast', projectId: number, roh: unknown): Promise<number[] | null | 'falsch'> {
  if (!Array.isArray(roh) || roh.length === 0 || roh.length > HOECHSTENS) return 'falsch'
  const ids = [...new Set(roh.map(Number))]
  if (!ids.every((id) => Number.isInteger(id) && id > 0)) return 'falsch'
  const name = tabelle === 'cast' ? '"cast"' : tabelle
  const treffer = (await db.all(`SELECT id FROM ${name} WHERE project_id = ? AND id = ANY(?::int[])`, [projectId, ids])) as any[]
  return treffer.length === ids.length ? ids : null
}
