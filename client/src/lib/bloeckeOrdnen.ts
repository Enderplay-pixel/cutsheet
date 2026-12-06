/**
 * Reine Rechnungen hinter components/arbeitsplatz/SeitenBloecke.tsx:
 * Reihenfolge, Sicht und Verschieben innerhalb einer Spalte. Ohne React, damit
 * der Servertest sie prüfen kann (wie lib/auswahl.ts).
 */

/** Was SeitenBloecke von einem Block für Reihenfolge und Sicht braucht. */
export type BlockSicht = {
  id: string
  spalte?: string
  /** Standard: sichtbar. `false` heißt "einblendbar", nicht "gibt es nicht". */
  sichtbar?: boolean
  ausblendbar?: boolean
}

export type Sicht = Record<string, boolean>

/** Gespeicherte Reihenfolge auf die Abschnitte der Seite bringen; unbekannte fallen weg, neue kommen ans Ende. */
export function ordnen(ids: string[], gespeichert: unknown): string[] {
  const roh = Array.isArray(gespeichert) ? gespeichert.filter((x): x is string => typeof x === 'string') : []
  const bekannt = roh.filter((id, i) => ids.includes(id) && roh.indexOf(id) === i)
  return [...bekannt, ...ids.filter(id => !bekannt.includes(id))]
}

/** Nur Wahrheitswerte zählen; alles andere aus der Einstellung fällt weg. */
export function sichtLesen(gespeichert: unknown): Sicht {
  if (!gespeichert || typeof gespeichert !== 'object' || Array.isArray(gespeichert)) return {}
  return Object.fromEntries(Object.entries(gespeichert).filter(([, w]) => typeof w === 'boolean')) as Sicht
}

/** Ist der Block zu sehen? Die Wahl des Kontos gilt nur, wo man ausblenden darf. */
export function istSichtbar(block: BlockSicht, sicht: Sicht): boolean {
  const standard = block.sichtbar ?? true
  return block.ausblendbar ? (sicht[block.id] ?? standard) : standard
}

/**
 * Sicht nach einem Schalter. Gespeichert wird nur die Abweichung vom
 * Standard; Einträge anderer Blöcke bleiben stehen, auch solche, die es in
 * dieser Phase nicht gibt - sonst käme eine ausgeblendete Kachel nach einem
 * Phasenwechsel zurück.
 */
export function sichtSetzen(sicht: Sicht, block: BlockSicht, an: boolean): Sicht {
  const neu = { ...sicht }
  if (an === (block.sichtbar ?? true)) delete neu[block.id]
  else neu[block.id] = an
  return neu
}

/** Weicht die Sicht eines der Blöcke vom Standard ab? */
export function sichtAbweichend(bloecke: BlockSicht[], sicht: Sicht): boolean {
  return bloecke.some(b => istSichtbar(b, sicht) !== (b.sichtbar ?? true))
}

/**
 * Einen Block innerhalb seiner Spalte verschieben. Die anderen Spalten
 * behalten ihre Plätze in der gespeicherten Liste: Steht jede Spalte wieder in
 * ihrer Standardfolge, ist auch die ganze Liste wieder der Standard.
 */
export function inSpalteVerschieben(reihenfolge: string[], spalte: string[], von: number, nach: number): string[] {
  const neu = [...spalte]
  const [block] = neu.splice(von, 1)
  neu.splice(nach, 0, block)
  let i = 0
  return reihenfolge.map(id => (spalte.includes(id) ? neu[i++] : id))
}
