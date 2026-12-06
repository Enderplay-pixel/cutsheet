/**
 * Welche Blöcke die Route des Dashboards rechnet, und wie sie einzeln
 * scheitern dürfen (Plan "CutSheet Seitenaufbau - Dashboard", AP DA5).
 *
 * Rein, ohne Datenbank. Die Tabelle folgt "Kacheln und Standard" im Plan:
 * Was dort "an" oder "wählbar" ist, wird gerechnet; "-" heißt `null`, und
 * dann fragt die Route nichts dafür ab. Geld steht in einer eigenen Route
 * (nur Produktion), "Alle Bereiche" braucht keine Daten.
 */
import type { Phase } from './phase'

export const BLOECKE = ['tag', 'vorschau', 'drehstand', 'zutun', 'vorbereitung', 'post', 'termine', 'abteilung', 'neues'] as const
export type Block = (typeof BLOECKE)[number]

export type Gruppe = 'produktion' | 'regie' | 'abteilung' | 'nurlesen'

/** Wie lib/offenePunkte.ts: admin und producer sind die Produktion. */
export const gruppeDer = (rolle: string): Gruppe =>
  rolle === 'admin' || rolle === 'producer' ? 'produktion'
    : rolle === 'director' ? 'regie'
      : rolle === 'dept_head' ? 'abteilung'
        : 'nurlesen'

const ALLE: Gruppe[] = ['produktion', 'regie', 'abteilung', 'nurlesen']

/**
 * Je Block die Phasen, in denen es ihn gibt, und die Rollen. `tag` in der
 * Post gibt es nur mit einem künftigen Drehtag - das entscheidet die Route
 * an den Daten, nicht diese Tabelle.
 */
const GIBT_ES: Record<Block, { phasen: Phase[]; rollen: Gruppe[] }> = {
  tag: { phasen: ['vorbereitung', 'dreh', 'post'], rollen: ALLE },
  zutun: { phasen: ['vorbereitung', 'dreh', 'post', 'abschluss'], rollen: ALLE },
  drehstand: { phasen: ['dreh', 'post', 'abschluss'], rollen: ALLE },
  vorbereitung: { phasen: ['vorbereitung', 'dreh'], rollen: ALLE },
  vorschau: { phasen: ['vorbereitung', 'dreh'], rollen: ALLE },
  post: { phasen: ['dreh', 'post', 'abschluss'], rollen: ALLE },
  abteilung: { phasen: ['vorbereitung', 'dreh'], rollen: ['produktion', 'regie', 'abteilung'] },
  termine: { phasen: ['vorbereitung', 'dreh', 'post'], rollen: ALLE },
  neues: { phasen: ['vorbereitung', 'dreh', 'post'], rollen: ALLE },
}

export function gibtEs(block: Block, phase: Phase, rolle: string): boolean {
  const g = GIBT_ES[block]
  return g.phasen.includes(phase) && g.rollen.includes(gruppeDer(rolle))
}

export type Fehlerblock = { fehler: true }

/**
 * Alle Blöcke parallel. Ein Block, der wirft, wird `{ fehler: true }` und
 * steht im Serverlog; die anderen kommen trotzdem (Grundsatz wie die
 * Prüfungen im Konfliktradar). Ein Block ohne Rechnung ist `null`.
 */
export async function bloeckeRechnen<K extends string>(
  rechner: Record<K, (() => Promise<unknown>) | null>,
  log: (text: string, fehler: unknown) => void = (text, fehler) => console.error(text, fehler),
): Promise<Record<K, unknown>> {
  const namen = Object.keys(rechner) as K[]
  const werte = await Promise.all(namen.map(async (name) => {
    const fn = rechner[name]
    if (!fn) return null
    try {
      return await fn()
    } catch (e: any) {
      log(`[Dashboard] Block "${name}" fehlgeschlagen:`, e?.message || e)
      return { fehler: true } as Fehlerblock
    }
  }))
  return Object.fromEntries(namen.map((n, i) => [n, werte[i]])) as Record<K, unknown>
}
