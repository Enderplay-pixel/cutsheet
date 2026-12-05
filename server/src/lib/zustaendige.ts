/**
 * Zuständige einer Aufgabe aus dem Stab (Aufgaben-Plan AU1, 05.12.2026).
 *
 * Bis dahin war die Zuständige Freitext. Gemessen am 05.12.2026: in 420 von
 * 420 lokalen Aufgaben genau der Name einer Person im Stab desselben
 * Projekts. Verknüpft wird nur, wo der Name im Projekt eindeutig ist - zwei
 * Personen gleichen Namens bleiben Text, statt die falsche zu treffen.
 */

type Lesen = { all: (sql: string, werte?: any[]) => Promise<any[]> }
type Schreiben = { run: (sql: string, werte?: any[]) => Promise<{ changes: number }> }

/**
 * Aufgaben ohne verknüpfte Person mit der Person im Stab verknüpfen, die im
 * selben Projekt genau so heißt. Läuft bei jedem Start (db/index.ts) und
 * nach dem Anlegen von Testdaten; ohne Projekt für alle.
 */
export async function zustaendigeVerknuepfen(z: Schreiben, projektId?: number): Promise<number> {
  const r = await z.run(
    `UPDATE project_tasks t SET assignee_crew_id = c.id
       FROM crew c
      WHERE t.assignee_crew_id IS NULL AND t.assignee_user_id IS NULL AND BTRIM(t.assignee) <> ''
        AND c.project_id = t.project_id AND BTRIM(c.name) = BTRIM(t.assignee)
        AND (SELECT COUNT(*) FROM crew d WHERE d.project_id = t.project_id AND BTRIM(d.name) = BTRIM(t.assignee)) = 1
        ${projektId ? 'AND t.project_id = ?' : ''}`,
    projektId ? [projektId] : [])
  return r.changes
}

/** Die Person im Stab, die im Projekt genau so heißt - nur wenn es genau eine ist. */
export async function personMitNamen(z: Lesen, projektId: number, name: string): Promise<{ id: number; name: string; department: string } | null> {
  if (!name.trim()) return null
  const treffer = await z.all('SELECT id, name, department FROM crew WHERE project_id = ? AND BTRIM(name) = BTRIM(?) LIMIT 2', [projektId, name])
  return treffer.length === 1 ? { id: Number(treffer[0].id), name: String(treffer[0].name), department: String(treffer[0].department ?? '') } : null
}
