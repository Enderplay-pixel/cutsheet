/**
 * Prüfungen des Konfliktradars als reine Rechnungen (Plan Kino-Ausbau, AP
 * D7). Die Abfragen dazu stehen in lib/konflikteProjekt.ts.
 *
 * Der Radar trennt zwei Dinge, die verschieden behoben werden (Referenz R3):
 * Überschneidungen - dasselbe an zwei Stellen, einer von beiden muss weichen -
 * und Nicht verfügbar - jemand oder etwas darf oder kann an dem Tag nicht.
 * Alles andere steht unter "weitere".
 *
 * Seit AP DA3 (Dashboard-Plan) trägt jede Meldung neben dem deutschen Satz
 * einen Code, ihre Werte, ein Datum und den Drehtag. Der Client baut daraus
 * Titel und Detail in seiner Sprache (client/src/lib/texte/Konflikte.ts);
 * `message` und `detail` bleiben für Protokoll und ältere Clients. Am
 * 30.11.2026 gemessen: Mit englischer Oberfläche war jede Meldung deutsch,
 * und nach dem Dreh zählte die Seitenleiste 137 Meldungen zu Tagen, an denen
 * nichts mehr zu ändern war.
 */
import { istIsoDatum } from './datum'

export type Gruppe = 'ueberschneidung' | 'nicht_verfuegbar' | 'weitere'

/** Ein Code je Prüfung; die Texte dazu stehen im Client je Code in drei Sprachen. */
export const KONFLIKT_CODES = [
  'teile_unvollstaendig', 'szenen_nicht_eingeplant', 'drehtag_leer', 'besetzung_ohne_rolle', 'szenen_ohne_motiv',
  'motiv_ohne_adresse', 'finanzierungsluecke', 'keine_kalkulation', 'szenen_ohne_figuren', 'arbeitszeit',
  'bundesland_fehlt', 'ruhezeit', 'mehrere_tage', 'figur_zwei_units', 'motiv_zwei_units', 'stab_zwei_dispos',
  'nur_aussen_ohne_cover', 'fahrzeug_doppelt', 'zu_wenig_plaetze', 'gesperrt', 'genehmigung_fehlt', 'jugendschutz',
  'bewilligung_fehlt', 'daemmerung', 'entfallene_szene', 'vertrag_fehlt', 'kalkulation_unvollstaendig',
  'pruefung_ausgefallen',
] as const
export type KonfliktCode = typeof KONFLIKT_CODES[number]

/** Ein Drehtag als Wert: Nummer und Kürzel der Unit, null für die Haupteinheit. */
export type TagWert = { nr: number; unit: string | null }
export const tagWert = (nr: unknown, unit: unknown): TagWert => ({ nr: Number(nr), unit: unit ? String(unit) : null })

export type Meldung = {
  severity: 'error' | 'warning' | 'info'
  category: string
  message: string
  detail?: string
  /** Seite, auf der man es behebt - unterhalb von /projects/:id/ */
  link: string
  gruppe?: Gruppe
  code: KonfliktCode
  /** Was der Client in den Satz seiner Sprache setzt: Namen, Zahlen, ISO-Daten, Beträge in Cent */
  werte: Record<string, unknown>
  /** Der Tag, an dem die Meldung zählt (ISO), null ohne Tag */
  datum: string | null
  /** Der Drehtag dieses Datums, wenn es genau einer ist */
  drehtag_id: number | null
  /** `datum` liegt vor heute - zählt in Seitenleiste und Dashboard nicht mit (Entscheidung E6) */
  vergangen?: boolean
}

/** Ein Drehtagsdatum für den Satz: "04.11.2026" oder "ohne Datum". */
export function datumText(datum: unknown): string {
  const d = String(datum ?? '')
  return istIsoDatum(d) ? d.split('-').reverse().join('.') : 'ohne Datum'
}

/** Das ISO-Datum eines Werts aus der Datenbank, null ohne Datum (Falle 7: auf zehn Zeichen kürzen). */
export function tagDatum(wert: unknown): string | null {
  const d = String(wert ?? '').slice(0, 10)
  return istIsoDatum(d) ? d : null
}

/**
 * Das Datum einer Meldung über mehrere Tage: der nächste Tag ab heute; liegen
 * alle davor, der letzte. Ein Tag ohne Datum ist noch nicht vorbei - steht
 * keiner ab heute, aber einer ohne Datum, hat die Meldung kein Datum.
 */
export function naechstesDatum(daten: unknown[], heute: string): string | null {
  const iso = daten.map(tagDatum)
  const kommend = iso.filter((d): d is string => d !== null && d >= heute).sort()
  if (kommend.length > 0) return kommend[0]
  if (iso.some((d) => d === null)) return null
  return iso.filter((d): d is string => d !== null).sort().pop() ?? null
}

/** Vergangen ist, was vor heute liegt; heute selbst zählt noch. */
export function mitVergangen<T extends Meldung>(meldungen: T[], heute: string): T[] {
  for (const m of meldungen) m.vergangen = m.datum !== null && m.datum < heute
  return meldungen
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
 * einmal je Person als Warnung. Bloße Hinweise bleiben auf der Seite. Die
 * Sätze mit Paragraf bleiben deutsch, auch in `werte`.
 */
export function jugendschutzMeldungen(personen: JugendPerson[], heute: string): Meldung[] {
  const meldungen: Meldung[] = []
  for (const p of personen) {
    const offen = p.tage.filter((t) => t.status !== 'Abgedreht')
    for (const t of offen) {
      const verstoesse = t.befunde.filter((b) => b.art === 'verstoss' && b.thema !== 'bewilligung')
      if (verstoesse.length === 0) continue
      const befunde = verstoesse.map((b) => b.text).join(' ')
      meldungen.push({
        severity: 'error', category: 'Jugendschutz', gruppe: 'nicht_verfuegbar', code: 'jugendschutz',
        message: `${p.name} (${t.alter} Jahre) am ${datumText(t.datum)}: Jugendschutz verletzt`,
        detail: `${t.tag} - ${befunde}`,
        link: `tagesdispo/${t.shoot_day_id}`,
        werte: { name: p.name, alter: t.alter, datum: tagDatum(t.datum), tag: t.tag, befunde },
        datum: tagDatum(t.datum), drehtag_id: t.shoot_day_id,
      })
    }
    const ohne = offen.filter((t) => t.befunde.some((b) => b.thema === 'bewilligung'))
    if (ohne.length === 0) continue
    const text = ohne[0].befunde.find((b) => b.thema === 'bewilligung')!.text
    const datum = naechstesDatum(ohne.map((t) => t.datum), heute)
    const amTag = ohne.filter((t) => tagDatum(t.datum) === datum)
    meldungen.push({
      severity: 'warning', category: 'Jugendschutz', gruppe: 'nicht_verfuegbar', code: 'bewilligung_fehlt',
      message: `Bewilligung für ${p.name} fehlt`,
      detail: `${text} Drehtage: ${undWeitere(ohne.map((t) => datumText(t.datum)))}`,
      link: 'vertraege?reiter=jugendschutz',
      werte: { name: p.name, text, daten: ohne.slice(0, 5).map((t) => tagDatum(t.datum)), weitere: Math.max(0, ohne.length - 5) },
      datum, drehtag_id: amTag.length === 1 ? amTag[0].shoot_day_id : null,
    })
  }
  return meldungen
}

// ─── Ruhezeit ────────────────────────────────────────────────────────────────

export type RuhezeitVerletzung = { von: string; bis: string; stunden: number; tag: number; quelle: string }

/**
 * Eine Meldung je Person, nicht je Nacht: 45 Drehtage × 100 Leute hätten
 * sonst tausende Einzelwarnungen erzeugt. Eine Verletzung zählt am zweiten
 * Tag - an dem die Person zu früh wieder da sein soll (AP DA3).
 */
export function ruhezeitMeldung(name: string, verletzungen: RuhezeitVerletzung[], minimumMinuten: number, heute: string): Meldung {
  const kuerzeste = verletzungen.reduce((a, v) => (v.stunden < a.stunden ? v : a))
  const liste = verletzungen.slice(0, 3).map((v) => `${datumText(v.von)} → ${datumText(v.bis)}: ${v.stunden}h`).join('; ')
  const datum = naechstesDatum(verletzungen.map((v) => v.bis), heute)
  const amTag = verletzungen.filter((v) => tagDatum(v.bis) === datum)
  return {
    severity: 'warning', category: 'Ruhezeit', code: 'ruhezeit',
    message: verletzungen.length === 1
      ? `Ruhezeit unterschritten: ${name}`
      : `Ruhezeit unterschritten: ${name} (${verletzungen.length}×)`,
    detail: `${liste}${verletzungen.length > 3 ? ` und ${verletzungen.length - 3} weitere` : ''}. Kürzeste Ruhezeit ${kuerzeste.stunden}h (Minimum: ${minimumMinuten / 60}h, ${kuerzeste.quelle})`,
    link: `tagesdispo/${kuerzeste.tag}`,
    werte: {
      name, n: verletzungen.length,
      liste: verletzungen.slice(0, 3).map((v) => ({ von: tagDatum(v.von), bis: tagDatum(v.bis), stunden: v.stunden })),
      weitere: Math.max(0, verletzungen.length - 3),
      kuerzeste: kuerzeste.stunden, minimum: minimumMinuten / 60, quelle: kuerzeste.quelle,
    },
    datum, drehtag_id: amTag.length === 1 ? amTag[0].tag : null,
  }
}

// ─── Dämmerung ───────────────────────────────────────────────────────────────

/**
 * Wie lange das Licht der Dämmerung je Sonnenauf- und -untergang trägt.
 * Vorgabe des Plans, keine Messung: Je nach Jahreszeit, Wetter und Motiv ist
 * es kürzer oder länger.
 */
export const DAEMMERUNG_FENSTER_MINUTEN = 60

export type DaemmerungsTag = {
  id: number
  name: string
  tag: TagWert
  datum: string
  /** `ort` null: Das Motiv hat weder Koordinaten noch Postleitzahl, gerechnet ist für München */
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
    const ort = t.sonne.ort ? `(${t.sonne.ort})` : '(für München, am Motiv fehlen Koordinaten und Postleitzahl)'
    meldungen.push({
      severity: 'info', category: 'Drehplan', code: 'daemmerung',
      message: `${t.name} (${datumText(t.datum)}): ${dauerText(minuten)} Drehzeit in Dämmerungsszenen, das Lichtfenster hat ${dauerText(fenster)}`,
      detail: `Sz. ${daemmerung.map((s) => s.nummer).join(', ')} - Sonnenaufgang ${t.sonne.aufgang ?? '-'}, Sonnenuntergang ${t.sonne.untergang ?? '-'} ${ort}, gerechnet je ${DAEMMERUNG_FENSTER_MINUTEN} Minuten. Szenen auf zwei Tage legen oder als Tag-für-Nacht markieren.`,
      link: 'drehplan',
      werte: {
        tag: t.tag, datum: tagDatum(t.datum), minuten, fenster, nummern: daemmerung.map((s) => s.nummer),
        aufgang: t.sonne.aufgang, untergang: t.sonne.untergang, ort: t.sonne.ort, je: DAEMMERUNG_FENSTER_MINUTEN,
      },
      datum: tagDatum(t.datum), drehtag_id: t.id,
    })
  }
  return meldungen
}

// ─── Entfallene Szene, Vertrag, Kalkulation ──────────────────────────────────

/** Entfallene Szenen (AP A3), die noch an einem Drehtag stehen - etwa aus einer alten Version des Drehplans. */
export function entfalleneMeldungen(zeilen: Array<{ scene_number: string; title: string; tag: string; date: string; tag_id: number; tag_nr: number; tag_unit: string | null }>): Meldung[] {
  return zeilen.map((z) => ({
    severity: 'error' as const, category: 'Drehplan', code: 'entfallene_szene' as const,
    message: `Entfallene Szene ${z.scene_number} „${z.title}" ist eingeplant`,
    detail: `${z.tag} (${datumText(z.date)}) - aus dem Drehtag nehmen oder die Szene zurückholen.`,
    link: 'drehplan',
    werte: { nummer: z.scene_number, titel: z.title, tag: tagWert(z.tag_nr, z.tag_unit), datum: tagDatum(z.date) },
    datum: tagDatum(z.date), drehtag_id: Number(z.tag_id),
  }))
}

/**
 * Personen, die in den nächsten 14 Tagen auf einer Dispo stehen und keinen
 * bestätigten Vertrag haben. Eine Meldung für alle, nicht eine je Person: Zu
 * Beginn der Vorbereitung fehlen schnell hundert. Ihr Datum ist der früheste
 * dieser Tage.
 */
export const VERTRAG_TAGE = 14
export function vertragMeldungen(ohne: Array<{ name: string; datum: string }>): Meldung[] {
  if (ohne.length === 0) return []
  const datum = ohne.map((p) => tagDatum(p.datum)).filter((d): d is string => d !== null).sort()[0] ?? null
  return [{
    severity: 'warning', category: 'Verträge', code: 'vertrag_fehlt',
    message: ohne.length === 1
      ? `${ohne[0].name} steht am ${datumText(ohne[0].datum)} auf der Dispo, ohne bestätigten Vertrag`
      : `${ohne.length} Personen stehen in den nächsten ${VERTRAG_TAGE} Tagen auf einer Dispo, ohne bestätigten Vertrag`,
    ...(ohne.length > 1 ? { detail: undWeitere(ohne.map((p) => `${p.name} (${datumText(p.datum)})`)) } : {}),
    link: 'vertraege',
    werte: ohne.length === 1
      ? { n: 1, name: ohne[0].name, datum: tagDatum(ohne[0].datum) }
      : { n: ohne.length, tage: VERTRAG_TAGE, personen: ohne.slice(0, 5).map((p) => ({ name: p.name, datum: tagDatum(p.datum) })), weitere: Math.max(0, ohne.length - 5) },
    datum, drehtag_id: null,
  }]
}

/** Was der maßgeblichen Kalkulation im FFA-Schema fehlt (lib/ffaSchema.ts, AP B1). Die Hinweise des Schemas bleiben deutsch. */
export function kalkulationsMeldungen(k: { name: string; hinweise: string[] } | null): Meldung[] {
  if (!k || k.hinweise.length === 0) return []
  return [{
    severity: 'info', category: 'Budget', code: 'kalkulation_unvollstaendig',
    message: `Kalkulation „${k.name}" ist unvollständig`,
    detail: k.hinweise.join(', '),
    link: 'budget',
    werte: { name: k.name, hinweise: k.hinweise },
    datum: null, drehtag_id: null,
  }]
}
