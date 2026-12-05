/**
 * Wer ein Konto in einem Projekt ist (Aufgaben-Plan AU1, Dashboard-Plan DA5).
 *
 * Konto und Person hängen nur über die E-Mail zusammen: Stab und Besetzung
 * tragen eine Adresse, das Konto auch. So findet schon das Kalender-Abo
 * (routes/ical.ts) die Einsätze eines Kontos. Aufgaben ("eigene"),
 * Stundenzettel (Abteilung) und das Dashboard lesen hier, nicht jedes für
 * sich.
 */

type Lesen = { all: (sql: string, werte?: any[]) => Promise<any[]> }

export type PersonenDesKontos = { crew: number[]; cast: number[] }

/** Die Personen in Stab und Besetzung des Projekts, die die E-Mail des Kontos tragen. */
export async function personenDesKontos(z: Lesen, projektId: number | string, userId: number | undefined | null): Promise<PersonenDesKontos> {
  if (!userId) return { crew: [], cast: [] }
  const zeilen = await z.all(
    `SELECT 'crew' AS art, c.id FROM crew c JOIN users u ON LOWER(u.email) = LOWER(c.email)
      WHERE c.project_id = ? AND u.id = ? AND c.email <> ''
     UNION ALL
     SELECT 'cast' AS art, b.id FROM "cast" b JOIN users u ON LOWER(u.email) = LOWER(b.email)
      WHERE b.project_id = ? AND u.id = ? AND b.email <> ''`,
    [projektId, userId, projektId, userId])
  return {
    crew: zeilen.filter((x) => x.art === 'crew').map((x) => Number(x.id)),
    cast: zeilen.filter((x) => x.art === 'cast').map((x) => Number(x.id)),
  }
}

/**
 * Die Abteilungen des Kontos in diesem Projekt: über die E-Mail im Stab. Ohne
 * Eintrag im Stab keine Abteilung - dann prüft eine Abteilungsleitung nichts.
 */
export async function eigeneAbteilungen(z: Lesen, projektId: number | string, userId: number | undefined | null): Promise<string[]> {
  if (!userId) return []
  const zeilen = await z.all(
    `SELECT DISTINCT c.department FROM crew c JOIN users u ON LOWER(u.email) = LOWER(c.email)
      WHERE c.project_id = ? AND u.id = ? AND c.email <> '' AND c.department <> ''`,
    [projektId, userId])
  return zeilen.map((x) => String(x.department))
}
