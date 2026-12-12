/**
 * Die Köpfe eines Projekts: Regie, Drehbuch, Produktion und Bildgestaltung
 * aus dem Stab (Plan "CutSheet Seitenaufbau - Stammdaten", E1, AP ST3,
 * Rechenregeln R-8 und R-9). Eine Rechnung für Stammdaten, Projektliste,
 * Dispo, PDFs, Fountain-Export, Morning Brief, Einladung und Förderantrag.
 *
 * Anlass, gemessen am 05.12.2026: Regie, Produktion und Kamera standen als
 * Freitext neben dem Stab, ohne Verbindung; 3 von 120 Projekten hatten die
 * Regie nur in den Stammdaten. Der Fountain-Export von SALZWIND nannte als
 * Autor die Regie, weil es keinen Platz für das Drehbuch gab.
 *
 * Die Spalten `director`, `producer` und `dop` bleiben gespeichert. Sie gelten
 * nur, solange die Gruppe im Stab leer ist (R-9). Das Drehbuch hat keine
 * Spalte und keinen Rückfall: ohne Drehbuch im Stab kein Autor.
 */

export type Gruppe = 'regie' | 'drehbuch' | 'produktion' | 'bildgestaltung'
export const GRUPPEN: Gruppe[] = ['regie', 'drehbuch', 'produktion', 'bildgestaltung']

/** Rollen je Gruppe, klein geschrieben. Nicht dazu: "Regie 2. Unit", "Art Director", Assistenzen (R-8). */
export const ROLLEN: Record<Gruppe, string[]> = {
  regie: ['regie', 'regisseur', 'regisseurin', 'director'],
  drehbuch: ['drehbuch', 'drehbuchautor', 'drehbuchautorin', 'autor', 'autorin', 'screenwriter', 'writer'],
  produktion: ['produzent', 'produzentin', 'producer'],
  bildgestaltung: ['bildgestaltung', 'director of photography', 'dop', 'kamera', 'kameramann', 'kamerafrau', 'cinematographer'],
}

/** Die alte Spalte je Gruppe; das Drehbuch hat keine (R-9). */
const SPALTE: Record<Gruppe, 'director' | 'producer' | 'dop' | null> = {
  regie: 'director', drehbuch: null, produktion: 'producer', bildgestaltung: 'dop',
}

export type Kopf = { crew_id: number; name: string }
/** Die Personen einer Gruppe aus dem Stab; `rueckfall` ist die alte Spalte, nur wenn die Gruppe leer ist. */
export type KopfGruppe = { personen: Kopf[]; rueckfall: string | null }
export type Koepfe = Record<Gruppe, KopfGruppe>

/** Ein Stab-Eintrag, wie ihn `koepfeFuerProjekte` lädt. */
export type StabZeile = {
  id: number | string
  name?: string | null
  role?: string | null
  unit_id?: number | string | null
  all_units?: boolean | null
  /** Ist die Unit des Eintrags die Haupteinheit? Nur gelesen, wenn `unit_id` gesetzt ist */
  unit_is_main?: boolean | null
  sort_order?: number | string | null
}

type Spalten = { director?: unknown; producer?: unknown; dop?: unknown }

/** Die Gruppe einer Rolle oder null: genau diese Rolle, Groß- und Kleinschreibung egal. */
export function gruppeDerRolle(rolle: unknown): Gruppe | null {
  const r = String(rolle ?? '').trim().toLowerCase()
  return GRUPPEN.find((g) => ROLLEN[g].includes(r)) ?? null
}

/**
 * Zählt der Eintrag für die Köpfe? Nicht, wenn er nur an einer Unit hängt,
 * die nicht die Haupteinheit ist (R-8). Leer heißt beim Stab Haupteinheit
 * (`lib/units.ts`).
 */
function zaehlt(z: StabZeile): boolean {
  if (z.all_units || z.unit_id === null || z.unit_id === undefined) return true
  return z.unit_is_main === true
}

/** R-8 und R-9, rein: der Stab eines Projekts und seine drei alten Spalten. */
export function koepfe(stab: StabZeile[], spalten: Spalten): Koepfe {
  const sortiert = [...stab].sort((a, b) =>
    (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || Number(a.id) - Number(b.id))
  const ergebnis = {} as Koepfe
  for (const g of GRUPPEN) {
    const personen = sortiert
      .filter((z) => zaehlt(z) && gruppeDerRolle(z.role) === g && String(z.name ?? '').trim() !== '')
      .map((z) => ({ crew_id: Number(z.id), name: String(z.name).trim() }))
    const spalte = SPALTE[g]
    const alt = spalte ? String(spalten[spalte] ?? '').trim() : ''
    ergebnis[g] = { personen, rueckfall: !personen.length && alt ? alt : null }
  }
  return ergebnis
}

/** Die Namen einer Gruppe als eine Zeile: die Personen aus dem Stab, sonst der Rückfall, sonst leer. */
export function kopfText(g: KopfGruppe | undefined): string {
  if (!g) return ''
  return g.personen.length ? g.personen.map((p) => p.name).join(', ') : (g.rueckfall ?? '')
}

/** Alle vier Gruppen als Zeilen, für PDFs, Dispo und Exporte. */
export function kopfNamen(k: Koepfe): Record<Gruppe, string> {
  return {
    regie: kopfText(k.regie),
    drehbuch: kopfText(k.drehbuch),
    produktion: kopfText(k.produktion),
    bildgestaltung: kopfText(k.bildgestaltung),
  }
}

type Lesen = { all: (sql: string, werte?: any[]) => Promise<any[]> }

/** Die Köpfe mehrerer Projekte mit zwei Abfragen (Projektliste). */
export async function koepfeFuerProjekte(z: Lesen, projectIds: (number | string)[]): Promise<Map<number, Koepfe>> {
  const ids = projectIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
  if (!ids.length) return new Map()
  const [spalten, stab] = await Promise.all([
    z.all('SELECT id, director, producer, dop FROM projects WHERE id = ANY(?::int[])', [ids]),
    z.all(
      `SELECT c.id, c.project_id, c.name, c.role, c.unit_id, c.all_units, c.sort_order, u.is_main AS unit_is_main
         FROM crew c LEFT JOIN units u ON u.id = c.unit_id
        WHERE c.project_id = ANY(?::int[])`, [ids]),
  ])
  const jeProjekt = new Map<number, StabZeile[]>()
  for (const zeile of stab) {
    const pid = Number(zeile.project_id)
    jeProjekt.set(pid, [...(jeProjekt.get(pid) ?? []), zeile])
  }
  return new Map(spalten.map((p: any) => [Number(p.id), koepfe(jeProjekt.get(Number(p.id)) ?? [], p)]))
}

/** Die Köpfe eines Projekts; ein Projekt, das es nicht gibt, hat leere Gruppen. */
export async function koepfeLaden(z: Lesen, projectId: number | string): Promise<Koepfe> {
  return (await koepfeFuerProjekte(z, [projectId])).get(Number(projectId)) ?? koepfe([], {})
}
