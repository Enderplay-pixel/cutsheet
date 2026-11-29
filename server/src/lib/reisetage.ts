/**
 * Reisetage mit "Mittag gestellt" aus der Dispo (Plan Kino-Ausbau, AP D6).
 *
 * Steht die Person an dem Tag auf einer Dispo mit Mittagszeit, ist das
 * Mittagessen gestellt, und die Verpflegungspauschale sinkt. Gerechnet wird
 * beim Lesen, nicht gespeichert: Eine Dispo, die erst nach der Reise
 * entsteht, zählt damit auch. Von Hand geändert (`lunch_manual`) gilt die
 * Hand - in beide Richtungen.
 *
 * Eine Stelle für Reiseseite, CSV und die Übernahme in die Kalkulation.
 */
import { KEIN_DREHTAG_SQL } from './drehtage'

type Lesen = { all: (sql: string, werte?: any[]) => Promise<any[]> }

const AUS_DISPO = `EXISTS (
  SELECT 1 FROM call_sheet_entries cse
    JOIN call_sheets cs ON cs.id = cse.call_sheet_id
    JOIN shoot_days sd ON sd.id = cs.shoot_day_id
   WHERE sd.project_id = t.project_id AND LEFT(sd.date, 10) = to_char(d.day_date, 'YYYY-MM-DD')
     AND sd.status NOT IN ${KEIN_DREHTAG_SQL} AND cs.lunch_call > 0
     AND cse.person_type = t.person_type AND cse.person_id = t.person_id)`

/** Alle Reisetage eines Projekts, oder nur die einer Reise - nach Datum. */
export async function reisetage(z: Lesen, projectId: number | string, reiseId?: number): Promise<any[]> {
  return z.all(
    `SELECT d.*,
            CASE WHEN d.lunch_manual THEN d.lunch ELSE ${AUS_DISPO} END AS lunch,
            (NOT d.lunch_manual AND ${AUS_DISPO}) AS lunch_from_dispo
       FROM trip_days d JOIN trips t ON t.id = d.trip_id
      WHERE t.project_id = ?${reiseId === undefined ? '' : ' AND t.id = ?'}
      ORDER BY d.day_date ASC, d.id ASC`,
    reiseId === undefined ? [projectId] : [projectId, reiseId]
  )
}
