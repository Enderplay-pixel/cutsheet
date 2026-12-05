/**
 * Drehzeitraum, wie ihn der Server rechnet (`server/src/lib/drehzeitraum.ts`,
 * Plan "CutSheet Seitenaufbau - Stammdaten", AP ST1). Hier wird nichts neu
 * gezählt, nur ausgewählt, was eine Seite zeigt.
 */
export type Zeitraum = { von: string; bis: string; tage: number }
export type UnitZeitraum = Zeitraum & { unit_id: number | null; name: string; kurz: string }
export type Drehzeitraum = {
  quelle: 'drehplan' | 'geplant' | 'leer'
  haupt: Zeitraum | null
  weitere: UnitZeitraum[]
  geplant: { von: string | null; bis: string | null; kalendertage: number | null } | null
}

/**
 * Von und bis zum Anzeigen und Vergleichen: die Haupteinheit zuerst, dann die
 * anderen Units; ohne Drehplan der geplante Zeitraum, wenn er einen Beginn hat.
 */
export function spannen(dz?: Drehzeitraum | null): { von: string; bis: string }[] {
  if (!dz) return []
  if (dz.quelle === 'drehplan') return [dz.haupt, ...dz.weitere].filter((s): s is Zeitraum => !!s)
  if (dz.geplant?.von) return [{ von: dz.geplant.von, bis: dz.geplant.bis ?? dz.geplant.von }]
  return []
}
