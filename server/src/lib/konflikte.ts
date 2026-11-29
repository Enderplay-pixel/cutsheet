/**
 * Prüfungen des Konfliktradars als reine Rechnungen (Plan Kino-Ausbau, AP
 * D7). Die Abfragen dazu stehen in routes/conflicts.ts.
 *
 * Der Radar trennt zwei Dinge, die verschieden behoben werden (Referenz R3):
 * Überschneidungen - dasselbe an zwei Stellen, einer von beiden muss weichen -
 * und Nicht verfügbar - jemand oder etwas darf oder kann an dem Tag nicht.
 * Alles andere steht unter "weitere".
 */
import { istIsoDatum } from './datum'

export type Gruppe = 'ueberschneidung' | 'nicht_verfuegbar' | 'weitere'
export type Meldung = {
  severity: 'error' | 'warning' | 'info'
  category: string
  message: string
  detail?: string
  /** Seite, auf der man es behebt - unterhalb von /projects/:id/ */
  link: string
  gruppe?: Gruppe
}

/** Ein Drehtagsdatum für den Satz: "04.11.2026" oder "ohne Datum". */
export function datumText(datum: unknown): string {
  const d = String(datum ?? '')
  return istIsoDatum(d) ? d.split('-').reverse().join('.') : 'ohne Datum'
}

/** "2 Std. 30 Min." aus 150 */
function dauerText(minuten: number): string {
  const std = Math.floor(minuten / 60), min = minuten % 60
  return [std > 0 ? `${std} Std.` : '', min > 0 ? `${min} Min.` : ''].filter(Boolean).join(' ') || '0 Min.'
}

const undWeitere = (teile: string[], hoechstens = 5) =>
  teile.slice(0, hoechstens).join(', ') + (teile.length > hoechstens ? ` und ${teile.length - hoechstens} weitere` : '')

// ─── Jugendschutz ────────────────────────────────────────────────────────────

export type JugendPerson = {
  name: string
  tage: Array<{ shoot_day_id: number; datum: string; tag: string; status: string; alter: number; befunde: Array<{ art: string; text: string; thema?: string }> }>
}

/**
 * Verstöße der Jugendschutz-Seite (lib/jugendschutzProjekt.ts), mit deren
 * Text und Paragraf: je Person und Tag ein Fehler, die fehlende Bewilligung
 * einmal je Person als Warnung. Bloße Hinweise bleiben auf der Seite.
 */
export function jugendschutzMeldungen(personen: JugendPerson[]): Meldung[] {
  const meldungen: Meldung[] = []
  for (const p of personen) {
    const offen = p.tage.filter((t) => t.status !== 'Abgedreht')
    for (const t of offen) {
      const verstoesse = t.befunde.filter((b) => b.art === 'verstoss' && b.thema !== 'bewilligung')
      if (verstoesse.length === 0) continue
      meldungen.push({
        severity: 'error', category: 'Jugendschutz', gruppe: 'nicht_verfuegbar',
        message: `${p.name} (${t.alter} Jahre) am ${datumText(t.datum)}: Jugendschutz verletzt`,
        detail: `${t.tag} - ${verstoesse.map((b) => b.text).join(' ')}`,
        link: `tagesdispo/${t.shoot_day_id}`,
      })
    }
    const ohne = offen.filter((t) => t.befunde.some((b) => b.thema === 'bewilligung'))
    if (ohne.length === 0) continue
    meldungen.push({
      severity: 'warning', category: 'Jugendschutz', gruppe: 'nicht_verfuegbar',
      message: `Bewilligung für ${p.name} fehlt`,
      detail: `${ohne[0].befunde.find((b) => b.thema === 'bewilligung')!.text} Drehtage: ${undWeitere(ohne.map((t) => datumText(t.datum)))}`,
      link: 'vertraege?reiter=jugendschutz',
    })
  }
  return meldungen
}

// ─── Dämmerung ───────────────────────────────────────────────────────────────

/**
 * Wie lange das Licht der Dämmerung je Sonnenauf- und -untergang trägt.
 * Vorgabe des Plans, keine Messung: Je nach Jahreszeit, Wetter und Motiv ist
 * es kürzer oder länger.
 */
export const DAEMMERUNG_FENSTER_MINUTEN = 60

export type DaemmerungsTag = {
  name: string
  datum: string
  /** `ort` null: Das Motiv hat keine Koordinaten, gerechnet ist für München */
  sonne: { aufgang: string | null; untergang: string | null; ort: string | null }
  szenen: Array<{ nummer: string; day_night: string | null; minuten: number; day_for_night: boolean }>
}

/**
 * Mehr Drehzeit in Dämmerungsszenen, als an einem Tag Dämmerungslicht ist
 * (je ein Fenster um Sonnenauf- und -untergang). Tag-für-Nacht (AP C5)
 * braucht das Licht nicht.
 */
export function daemmerungsMeldungen(tage: DaemmerungsTag[]): Meldung[] {
  const meldungen: Meldung[] = []
  const fenster = 2 * DAEMMERUNG_FENSTER_MINUTEN
  for (const t of tage) {
    const daemmerung = t.szenen.filter((s) => !s.day_for_night && /^(DÄMMERUNG|MORGEN)/i.test(String(s.day_night ?? '').trim()))
    const minuten = daemmerung.reduce((n, s) => n + (Number(s.minuten) || 0), 0)
    if (minuten <= fenster) continue
    const ort = t.sonne.ort ? `(${t.sonne.ort})` : '(für München, am Motiv fehlen Koordinaten)'
    meldungen.push({
      severity: 'info', category: 'Drehplan',
      message: `${t.name} (${datumText(t.datum)}): ${dauerText(minuten)} Drehzeit in Dämmerungsszenen, das Lichtfenster hat ${dauerText(fenster)}`,
      detail: `Sz. ${daemmerung.map((s) => s.nummer).join(', ')} - Sonnenaufgang ${t.sonne.aufgang ?? '-'}, Sonnenuntergang ${t.sonne.untergang ?? '-'} ${ort}, gerechnet je ${DAEMMERUNG_FENSTER_MINUTEN} Minuten. Szenen auf zwei Tage legen oder als Tag-für-Nacht markieren.`,
      link: 'drehplan',
    })
  }
  return meldungen
}

// ─── Entfallene Szene, Vertrag, Kalkulation ──────────────────────────────────

/** Entfallene Szenen (AP A3), die noch an einem Drehtag stehen - etwa aus einer alten Version des Drehplans. */
export function entfalleneMeldungen(zeilen: Array<{ scene_number: string; title: string; tag: string; date: string }>): Meldung[] {
  return zeilen.map((z) => ({
    severity: 'error' as const, category: 'Drehplan',
    message: `Entfallene Szene ${z.scene_number} „${z.title}" ist eingeplant`,
    detail: `${z.tag} (${datumText(z.date)}) - aus dem Drehtag nehmen oder die Szene zurückholen.`,
    link: 'drehplan',
  }))
}

/**
 * Personen, die in den nächsten 14 Tagen auf einer Dispo stehen und keinen
 * bestätigten Vertrag haben. Eine Meldung für alle, nicht eine je Person: Zu
 * Beginn der Vorbereitung fehlen schnell hundert.
 */
export const VERTRAG_TAGE = 14
export function vertragMeldungen(ohne: Array<{ name: string; datum: string }>): Meldung[] {
  if (ohne.length === 0) return []
  return [{
    severity: 'warning', category: 'Verträge',
    message: ohne.length === 1
      ? `${ohne[0].name} steht am ${datumText(ohne[0].datum)} auf der Dispo, ohne bestätigten Vertrag`
      : `${ohne.length} Personen stehen in den nächsten ${VERTRAG_TAGE} Tagen auf einer Dispo, ohne bestätigten Vertrag`,
    ...(ohne.length > 1 ? { detail: undWeitere(ohne.map((p) => `${p.name} (${datumText(p.datum)})`)) } : {}),
    link: 'vertraege',
  }]
}

/** Was der maßgeblichen Kalkulation im FFA-Schema fehlt (lib/ffaSchema.ts, AP B1). */
export function kalkulationsMeldungen(k: { name: string; hinweise: string[] } | null): Meldung[] {
  if (!k || k.hinweise.length === 0) return []
  return [{
    severity: 'info', category: 'Budget',
    message: `Kalkulation „${k.name}" ist unvollständig`,
    detail: k.hinweise.join(', '),
    link: 'budget',
  }]
}
