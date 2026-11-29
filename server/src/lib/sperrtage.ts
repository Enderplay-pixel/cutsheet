/**
 * Drehtage, an denen jemand aus der Besetzung gesperrt ist - eine Prüfung für
 * die Sperrtage-Seite und den Konfliktradar.
 *
 * Bis 03.11.2026 sah das nur die Sperrtage-Seite. Der Konfliktradar, und mit
 * ihm die Zahl in der Seitenleiste und auf der Hauptseite, prüfte Sperrtage
 * gar nicht, obwohl docs/SEITEN.md es versprach. Und die Seite zählte nur
 * Tage mit einer Szene der Rolle: Wer von Hand auf der Dispo stand, fiel
 * durch. Jetzt gilt die gemeinsame Zählung aus lib/drehtage.ts.
 */
import { drehtageBesetzung, KEIN_DREHTAG_SQL } from './drehtage'
import { istIsoDatum } from './datum'

type Lesen = { all: (sql: string, werte?: any[]) => Promise<any[]> }
type Schreiben = Lesen & {
  get: (sql: string, werte?: any[]) => Promise<any>
  run: (sql: string, werte?: any[]) => Promise<{ id: number; changes: number }>
}

/**
 * Sperrtage mit Namen und Grund. Bei einem Sperrtag aus dem Kalender ist der
 * Titel des Termins der Grund - so steht er nach dem Umbenennen überall neu.
 */
export const SPERRTAGE_SQL = `
  SELECT cbd.id, cbd.project_id, cbd.cast_id, cbd.start_date, cbd.end_date, cbd.created_at, cbd.event_id,
         COALESCE(e.title, cbd.reason) AS reason, c.actor_name AS cast_name
    FROM cast_blackout_dates cbd
    LEFT JOIN "cast" c ON cbd.cast_id = c.id
    LEFT JOIN project_events e ON e.id = cbd.event_id`

/**
 * Ein Termin der Art "Sperrtag" mit Personen sperrt genau diese Personen
 * (AP D6). Nach jeder Änderung am Termin aufgerufen: Datum, Personen und Typ
 * ziehen mit, von Hand angelegte Sperrtage (ohne event_id) bleiben. Ohne
 * Ende oder mit einem Ende vor dem Beginn gilt er einen Tag, wie im Kalender.
 */
export async function terminSperrtageAbgleichen(z: Schreiben, eventId: number) {
  const t = await z.get('SELECT id, project_id, type, start_date, end_date FROM project_events WHERE id = ?', [eventId])
  if (!t || t.type !== 'Sperrtag') {
    await z.run('DELETE FROM cast_blackout_dates WHERE event_id = ?', [eventId])
    return
  }
  const bis = t.end_date && t.end_date >= t.start_date ? t.end_date : t.start_date
  await z.run(
    `DELETE FROM cast_blackout_dates WHERE event_id = ?
        AND cast_id NOT IN (SELECT person_id FROM event_people WHERE event_id = ? AND person_type = 'cast')`, [eventId, eventId])
  await z.run('UPDATE cast_blackout_dates SET start_date = ?, end_date = ? WHERE event_id = ?', [t.start_date, bis, eventId])
  await z.run(
    `INSERT INTO cast_blackout_dates (project_id, cast_id, start_date, end_date, event_id)
     SELECT c.project_id, c.id, ?::text, ?::text, ep.event_id
       FROM event_people ep JOIN "cast" c ON c.id = ep.person_id AND c.project_id = ep.project_id
      WHERE ep.event_id = ? AND ep.person_type = 'cast'
     ON CONFLICT (event_id, cast_id) WHERE event_id IS NOT NULL DO NOTHING`, [t.start_date, bis, eventId])
}

/**
 * Eine zurückgeholte Person bringt ihre Sperrtage mit (Fremdschlüssel), aber
 * nicht ihren Platz im Termin (lib/person.ts) - hier kommt er dazu, mit dem
 * Datum, das der Termin inzwischen hat.
 */
export async function terminSperrtageNachRueckkehr(z: Schreiben, castId: number) {
  const eigene = await z.all('SELECT event_id, project_id FROM cast_blackout_dates WHERE cast_id = ? AND event_id IS NOT NULL', [castId])
  for (const e of eigene) {
    await z.run("INSERT INTO event_people (project_id, event_id, person_type, person_id) VALUES (?, ?, 'cast', ?) ON CONFLICT DO NOTHING", [e.project_id, e.event_id, castId])
    await terminSperrtageAbgleichen(z, Number(e.event_id))
  }
}

export type SperrtagKonflikt = { shoot_day: any; cast_name: string; blackout: any }

export async function sperrtagKonflikte(z: Lesen, projectId: number): Promise<SperrtagKonflikt[]> {
  const [tage, sperren, tageJePerson] = await Promise.all([
    // Sperr-, Ausfall- und Reservetage brauchen niemanden (eine Liste, AP C2)
    z.all(
      `SELECT * FROM shoot_days
        WHERE project_id = ? AND date IS NOT NULL AND date <> ''
          AND status NOT IN ${KEIN_DREHTAG_SQL}
        ORDER BY date ASC`,
      [projectId]
    ),
    z.all(`${SPERRTAGE_SQL} WHERE cbd.project_id = ?`, [projectId]),
    drehtageBesetzung(z, projectId),
  ])

  const konflikte: SperrtagKonflikt[] = []
  for (const tag of tage) {
    const datum = String(tag.date)
    if (!istIsoDatum(datum)) continue
    for (const sperre of sperren) {
      if (!tageJePerson.get(Number(sperre.cast_id))?.has(Number(tag.id))) continue
      // ISO-Daten vergleichen sich als Text richtig, ohne Zeitzone. Ohne Ende
      // gilt der Sperrtag nur am ersten Tag.
      const ende = sperre.end_date || sperre.start_date
      if (datum >= sperre.start_date && datum <= ende) {
        konflikte.push({ shoot_day: tag, cast_name: sperre.cast_name || 'Unbekannt', blackout: sperre })
      }
    }
  }
  return konflikte
}
