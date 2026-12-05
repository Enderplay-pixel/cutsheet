/**
 * Phase eines Projekts: Vorbereitung, Dreh, Post, Abschluss (Plan "CutSheet
 * Seitenaufbau - Dashboard", Abschnitt Phase, Entscheidung E4 vom
 * 30.11.2026).
 *
 * Die Phase ergibt sich aus den Drehtagen. Der Status aus den Stammdaten
 * gewinnt nur bei Postproduktion, Abgeschlossen und Archiviert - gemessen am
 * 30.11.2026 standen lokal 173 von 178 Projekten auf "Vorproduktion", auch
 * solche mit laufendem Dreh.
 *
 * Rein, ohne Datenbank. "Aktiv" wie in lib/drehstand.ts.
 */

import { istAktiv, type DrehTag } from './drehstand'

export type Phase = 'vorbereitung' | 'dreh' | 'post' | 'abschluss'

/** Post aus den Drehtagen, der Status sagt etwas anderes: Das Dashboard bietet "Auf Postproduktion setzen". */
export type PhasenHinweis = { code: 'status_veraltet'; letzter_drehtag: string; status: string }

export function phase(
  projekt: { status: string; archived?: boolean | number | null },
  tage: DrehTag[],
  heute: string,
): { phase: Phase; hinweis: PhasenHinweis | null } {
  // 1. Abgeschlossen oder archiviert
  if (projekt.status === 'Abgeschlossen' || projekt.status === 'Archiviert' || Boolean(projekt.archived)) {
    return { phase: 'abschluss', hinweis: null }
  }
  // 2. Postproduktion laut Stammdaten
  if (projekt.status === 'Postproduktion') return { phase: 'post', hinweis: null }

  // 3. Ohne aktive Tage
  const daten = tage.filter(istAktiv).map((t) => String(t.date).slice(0, 10)).sort()
  if (daten.length === 0) return { phase: 'vorbereitung', hinweis: null }

  // 4. Lage von heute zum ersten und letzten aktiven Tag
  const tag = heute.slice(0, 10)
  const erster = daten[0]
  const letzter = daten[daten.length - 1]
  if (tag < erster) return { phase: 'vorbereitung', hinweis: null }
  if (tag <= letzter) return { phase: 'dreh', hinweis: null }
  return { phase: 'post', hinweis: { code: 'status_veraltet', letzter_drehtag: letzter, status: projekt.status } }
}
