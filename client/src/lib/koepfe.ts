/**
 * Die Köpfe eines Projekts, wie der Server sie rechnet (`server/src/lib/koepfe.ts`,
 * Plan "CutSheet Seitenaufbau - Stammdaten", AP ST3). Gerechnet wird hier
 * nichts: Die Seite zeigt, was `GET /projects/:id` und die Projektliste
 * unter `koepfe` liefern.
 */

export type Gruppe = 'regie' | 'drehbuch' | 'produktion' | 'bildgestaltung'
export const GRUPPEN: Gruppe[] = ['regie', 'drehbuch', 'produktion', 'bildgestaltung']

export type Kopf = { crew_id: number; name: string }
/** Personen aus dem Stab; `rueckfall` ist die alte Spalte, nur wenn die Gruppe leer ist (R-9). */
export type KopfGruppe = { personen: Kopf[]; rueckfall: string | null }
export type Koepfe = Record<Gruppe, KopfGruppe>

/** Die Namen einer Gruppe als eine Zeile: Personen aus dem Stab, sonst der Rückfall, sonst leer. */
export function kopfText(g: KopfGruppe | undefined): string {
  if (!g) return ''
  return g.personen.length ? g.personen.map((p) => p.name).join(', ') : (g.rueckfall ?? '')
}
