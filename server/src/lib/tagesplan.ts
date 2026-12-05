/**
 * Der Plan eines Drehtags, wie er stand, bevor er wanderte (Plan "CutSheet
 * Seitenaufbau - Dashboard", Entscheidung E5, AP DA2).
 *
 * Der Drehplan wandert mit: Wer abends eine liegen gebliebene Szene auf
 * morgen zieht, ändert den Plan von heute. "Gestern geplant gegen gedreht"
 * (Z9 in lib/drehstand.ts) wäre so immer null. Deshalb wird der Plan eines
 * Tages einmal festgehalten und nie überschrieben:
 *
 * 1. beim ersten Anlegen eines Tagesberichts;
 * 2. bevor eine Szene einen aktiven Tag mit Datum bis heute verlässt oder
 *    geteilt wird.
 *
 * Immer in der Transaktion der Änderung, vor dem Schreiben. Kein Trigger:
 * Beim Zurückspielen einer Sicherung und beim Löschen eines Tages träfe er
 * zur falschen Zeit.
 */
import { KEIN_DREHTAG } from './drehtage'

type Schreiben = { run: (sql: string, werte?: any[]) => Promise<unknown> }

/** Szenen eines Tages ohne entfallene, wie Z3 sie zählt; ein Teil mit seinen Achteln. */
const SZENEN_DES_TAGS = `FROM shoot_day_scenes sds JOIN scenes s ON s.id = sds.scene_id WHERE sds.shoot_day_id = d.id AND NOT s.omitted`

/**
 * Hält den Plan der genannten Tage fest, soweit sie aktiv sind (Status, an
 * dem gedreht wird, und ein Datum) und ihr Datum nicht nach `heute` liegt.
 * Ein schon festgehaltener Plan bleibt.
 */
export async function planFesthalten(z: Schreiben, tagIds: number[], heute: string): Promise<void> {
  const ids = [...new Set(tagIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))]
  if (ids.length === 0) return
  await z.run(
    `INSERT INTO shoot_day_plan (shoot_day_id, project_id, eighths, scene_ids)
     SELECT d.id, d.project_id,
            COALESCE((SELECT SUM(COALESCE(sds.eighths, s.eighths)) ${SZENEN_DES_TAGS}), 0),
            COALESCE((SELECT json_agg(sds.scene_id ORDER BY sds.sort_order, sds.id)::text ${SZENEN_DES_TAGS}), '[]')
       FROM shoot_days d
      WHERE d.id = ANY(?::int[]) AND d.date <> '' AND LEFT(d.date, 10) <= ? AND d.status <> ALL(?::text[])
     ON CONFLICT (shoot_day_id) DO NOTHING`,
    [ids, heute.slice(0, 10), [...KEIN_DREHTAG]],
  )
}
