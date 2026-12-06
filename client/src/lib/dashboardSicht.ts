/**
 * Welche Kacheln das Dashboard je Phase und Rolle von selbst zeigt, welche
 * man einblenden kann und welche es gar nicht gibt (Plan "CutSheet
 * Seitenaufbau - Dashboard", Tabelle "Kacheln und Standard", AP DA6).
 *
 * Rein, ohne Abhängigkeiten: Der Servertest prüft die Tabelle gegen den Plan
 * und gegen `gibtEs` in server/src/lib/dashboard.ts - die Route rechnet genau
 * die Blöcke, die es hier gibt ("an" oder "wählbar").
 *
 * Gespeichert wird nichts hier. Die Anordnung liegt je Konto unter
 * "seite:dashboard" (Reihenfolge) und "seite:dashboard:sicht" (nur die
 * Abweichungen vom Standard), siehe components/arbeitsplatz/SeitenBloecke.tsx.
 */

export type Phase = 'vorbereitung' | 'dreh' | 'post' | 'abschluss'
export type Spalte = 'breit' | 'schmal' | 'voll'
export type Gruppe = 'produktion' | 'regie' | 'abteilung' | 'nurlesen'

/** "an" = im Standard sichtbar, "waehlbar" = aus, aber einblendbar; fehlt der Eintrag, gibt es die Kachel nicht. */
type Stufe = 'an' | 'waehlbar'

type Kachel = {
  spalte: Spalte
  /** "Alle Bereiche" bleibt immer stehen: Dort liegt die Einrichtung des Arbeitsplatzes. */
  ausblendbar: boolean
  phasen: Partial<Record<Phase, Stufe>>
  rollen: Partial<Record<Gruppe, Stufe>>
}

const ALLE: Record<Gruppe, Stufe> = { produktion: 'an', regie: 'an', abteilung: 'an', nurlesen: 'an' }

/** In der Reihenfolge der Tabelle im Plan. */
export const KACHELN = {
  tag: { spalte: 'breit', ausblendbar: true, phasen: { vorbereitung: 'an', dreh: 'an', post: 'an' }, rollen: ALLE },
  zutun: { spalte: 'schmal', ausblendbar: true, phasen: { vorbereitung: 'an', dreh: 'an', post: 'an', abschluss: 'an' }, rollen: { ...ALLE, nurlesen: 'waehlbar' } },
  drehstand: { spalte: 'breit', ausblendbar: true, phasen: { dreh: 'an', post: 'an', abschluss: 'waehlbar' }, rollen: ALLE },
  vorbereitung: { spalte: 'breit', ausblendbar: true, phasen: { vorbereitung: 'an', dreh: 'waehlbar' }, rollen: ALLE },
  vorschau: { spalte: 'breit', ausblendbar: true, phasen: { vorbereitung: 'an', dreh: 'an' }, rollen: ALLE },
  post: { spalte: 'breit', ausblendbar: true, phasen: { dreh: 'waehlbar', post: 'an', abschluss: 'an' }, rollen: ALLE },
  abteilung: { spalte: 'schmal', ausblendbar: true, phasen: { vorbereitung: 'an', dreh: 'an' }, rollen: { produktion: 'waehlbar', regie: 'waehlbar', abteilung: 'an' } },
  geld: { spalte: 'schmal', ausblendbar: true, phasen: { vorbereitung: 'an', dreh: 'an', post: 'an', abschluss: 'an' }, rollen: { produktion: 'an' } },
  termine: { spalte: 'schmal', ausblendbar: true, phasen: { vorbereitung: 'an', dreh: 'an', post: 'an' }, rollen: ALLE },
  neues: { spalte: 'schmal', ausblendbar: true, phasen: { vorbereitung: 'an', dreh: 'an', post: 'an' }, rollen: ALLE },
  arbeitsplatz: { spalte: 'voll', ausblendbar: false, phasen: { vorbereitung: 'an', dreh: 'an', post: 'an', abschluss: 'an' }, rollen: ALLE },
} satisfies Record<string, Kachel>

export type KachelId = keyof typeof KACHELN

/** Wie server/src/lib/dashboard.ts: admin und producer sind die Produktion. */
export const gruppeDer = (rolle: string): Gruppe =>
  rolle === 'admin' || rolle === 'producer' ? 'produktion'
    : rolle === 'director' ? 'regie'
      : rolle === 'dept_head' ? 'abteilung'
        : 'nurlesen'

/**
 * Die Kacheln, die es für Phase und Rolle gibt: `true` im Standard sichtbar,
 * `false` einblendbar. Was fehlt, gibt es nicht - auch nicht über eine
 * gespeicherte Sicht (die Seite reicht es gar nicht erst als Block weiter).
 */
export function standardSicht(phase: Phase, rolle: string): Partial<Record<KachelId, boolean>> {
  const gruppe = gruppeDer(rolle)
  const sicht: Partial<Record<KachelId, boolean>> = {}
  for (const id of Object.keys(KACHELN) as KachelId[]) {
    const k: Kachel = KACHELN[id]
    const inPhase = k.phasen[phase]
    const fuerRolle = k.rollen[gruppe]
    if (!inPhase || !fuerRolle) continue
    sicht[id] = inPhase === 'an' && fuerRolle === 'an'
  }
  return sicht
}

/**
 * Standardreihenfolge der Kacheln einer Phase: die der Tabelle. In Post und
 * Abschluss steht `post` vor dem Stand des Drehs - dort ist es die Frage des
 * Tages (Abnahme 7 im Plan: "`post` oben").
 */
export function reihenfolge(phase: Phase): KachelId[] {
  const ids = (Object.keys(KACHELN) as KachelId[]).filter(id => (KACHELN[id] as Kachel).phasen[phase])
  if (phase !== 'post' && phase !== 'abschluss') return ids
  const ohnePost = ids.filter(id => id !== 'post')
  const stelle = ohnePost.indexOf('drehstand')
  return stelle < 0 ? ids : [...ohnePost.slice(0, stelle), 'post', ...ohnePost.slice(stelle)]
}
