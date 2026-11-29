/**
 * Agentur einer Person aus dem Adressbuch der Firma (Plan Kino-Ausbau, AP D6).
 *
 * Besetzung und Komparserie tragen `agency_id` und daneben den Namen als Text
 * (`agency`). Der Text bleibt für Projekte ohne Firma und für Agenturen, die
 * nicht im Adressbuch stehen; bei einer Verknüpfung ist er eine Abschrift des
 * Namens und zieht mit, wenn die Agentur umbenannt wird (`agenturUmbenannt`).
 * Ansprechpartner, Mail und Telefon kommen immer aus der Agentur.
 */
import { db } from '../db'

type Zugriff = Pick<typeof db, 'get' | 'run'>

/**
 * Spalten und Verbund für eine Abfrage über "cast" oder extras (Alias `p`).
 * Nur solange das Projekt zur Firma der Agentur gehört: Wechselt es die
 * Firma, bleibt der Text, aber keine fremden Kontaktdaten.
 */
export const agenturSpalten = (p: string) =>
  `COALESCE(ag.name, ${p}.agency) AS agency, ag.contact_name AS agency_contact, ag.email AS agency_email, ag.phone AS agency_phone`
export const agenturVerbund = (p: string) =>
  `LEFT JOIN projects agp ON agp.id = ${p}.project_id
   LEFT JOIN agencies ag ON ag.id = ${p}.agency_id AND ag.company_id = agp.company_id`

export type Agenturwahl = { agency: string; agency_id: number | null }

/**
 * Was eine Eingabe über die Agentur sagt.
 *
 * - `agency_id` gewählt: muss eine Agentur der Firma dieses Projekts sein.
 * - `agency_id` leer: keine Verknüpfung, der Text gilt.
 * - Nur Text: bleibt er gleich, bleibt die Verknüpfung; ein neuer Text wird
 *   verknüpft, wenn eine Agentur der Firma genau so heißt, sonst bleibt er Text.
 * - Nichts geschickt: bleibt, wie es ist.
 *
 * `null` heißt: diese Agentur gibt es in der Firma nicht.
 */
export async function agenturAusEingabe(
  projektId: number | string,
  eingabe: { agency?: unknown; agency_id?: unknown },
  vorher: { agency?: string | null; agency_id?: number | null } | null = null,
  zugriff: Zugriff = db,
): Promise<Agenturwahl | null> {
  const bisher: Agenturwahl = { agency: String(vorher?.agency ?? ''), agency_id: vorher?.agency_id ?? null }
  const text = eingabe.agency === undefined ? undefined : String(eingabe.agency ?? '').trim()

  if (eingabe.agency_id !== undefined && eingabe.agency_id !== null && eingabe.agency_id !== '') {
    const id = Number(eingabe.agency_id)
    const agentur = Number.isInteger(id)
      ? ((await zugriff.get(
          'SELECT a.id, a.name FROM agencies a JOIN projects p ON p.company_id = a.company_id WHERE a.id = ? AND p.id = ?',
          [id, projektId]
        )) as any)
      : null
    if (agentur) return { agency: agentur.name, agency_id: agentur.id }
    // Beim Speichern der ganzen Zeile kommt eine alte Verknüpfung mit, deren
    // Firma nicht mehr zum Projekt gehört: Dann gilt der Text.
    return id === bisher.agency_id ? { agency: text ?? bisher.agency, agency_id: null } : null
  }
  if (eingabe.agency_id !== undefined) return { agency: text ?? bisher.agency, agency_id: null }
  if (text === undefined || text === bisher.agency) return bisher
  if (!text) return { agency: '', agency_id: null }
  const gleichnamig = (await zugriff.get(
    `SELECT a.id, a.name FROM agencies a JOIN projects p ON p.company_id = a.company_id
      WHERE p.id = ? AND a.archived = false AND LOWER(TRIM(a.name)) = LOWER(?) ORDER BY a.id LIMIT 1`,
    [projektId, text]
  )) as any
  return gleichnamig ? { agency: gleichnamig.name, agency_id: gleichnamig.id } : { agency: text, agency_id: null }
}

/** Eine Agentur heißt jetzt anders: Besetzung und Komparserie ihrer Firma ziehen mit. */
export async function agenturUmbenannt(firmaId: number, agenturId: number, name: string) {
  for (const tabelle of ['"cast"', 'extras']) {
    await db.run(
      `UPDATE ${tabelle} SET agency = ? WHERE agency_id = ? AND project_id IN (SELECT id FROM projects WHERE company_id = ?)`,
      [name, agenturId, firmaId]
    )
  }
}
