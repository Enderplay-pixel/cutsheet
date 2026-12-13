/**
 * Reine Rechnungen der Aufgabenseite (Aufgaben-Plan, ab AU3). Ohne React,
 * damit der Servertest sie prüfen kann (`aufgaben.test.ts`).
 *
 * AU5: Ansichten, Ordnen, Filter, Gruppen nach Frist (Z4), Zählerzeile (Z5),
 * Adresse und Vorbelegung der Schnelleingabe. Gemessen am 05.12.2026 (Befund
 * A7): 70 Aufgaben in einer Liste von 5194 px, ohne Suche, Filter, Gruppen
 * oder "Meine"; die 17 überfälligen standen zwischen 53 anderen.
 */

/** Eine Aufgabe, wie `GET .../tasks` sie liefert - nur, was hier gerechnet wird. */
export type AufgabeZeile = {
  id: number
  title: string
  status: string
  frist: string | null
  created_by?: number | null
  completed_at?: string | null
  due_offset_days?: number | null
  department?: string | null
  eigene?: boolean
  zustaendig?: { crew_id: number | null; user_id: number | null; name: string | null; abteilung: string | null }
  bezug?: Array<{ art: string; id: number; text: string; nr?: number; unit?: string | null; datum?: string | null }>
}

export const ANSICHTEN = ['meine', 'vonmir', 'alle', 'erledigt'] as const
export const ORDNUNGEN = ['frist', 'abteilung', 'person', 'bezug'] as const
/** Was ein Klick auf eine Zahl der Zählerzeile zeigt */
export const NUR = ['ueberfaellig', 'heute', 'sieben', 'pruefung'] as const
export const FRIST_GRUPPEN = ['ueberfaellig', 'heute', 'sieben', 'spaeter', 'ohne'] as const

export type Ansicht = typeof ANSICHTEN[number]
export type Ordnung = typeof ORDNUNGEN[number]
export type Nur = typeof NUR[number]
export type FristGruppe = typeof FRIST_GRUPPEN[number]

export type Zustand = {
  ansicht: Ansicht
  ordnen: Ordnung
  abteilung: string
  /** `c{crew_id}`, `k{user_id}` oder `n:{name}` (Name als bloßer Text) */
  person: string
  /** `{art}:{id}`, z. B. `motiv:12` */
  bezug: string
  suche: string
  nur: Nur | ''
}

const ohneFilter = { abteilung: '', person: '', bezug: '', suche: '', nur: '' } as const

/** Datum plus n Kalendertage, ohne Zeitzone (UTC rechnet nicht mit Sommerzeit). */
export function plusTage(iso: string, n: number): string {
  const [j, m, t] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(j, m - 1, t + n)).toISOString().slice(0, 10)
}

export function tageZwischen(von: string, bis: string): number {
  const ms = (iso: string) => { const [j, m, t] = iso.slice(0, 10).split('-').map(Number); return Date.UTC(j, m - 1, t) }
  return Math.round((ms(bis) - ms(von)) / 86_400_000)
}

/**
 * Z1 und Z4: Überfällig (vor heute, nicht erledigt), Heute, Nächste 7 Tage
 * (morgen bis heute plus 7, dasselbe Fenster wie DA4 `aufgabe`), Später, Ohne
 * Frist. Eine erledigte Aufgabe ist nie überfällig.
 */
export function fristGruppe(t: Pick<AufgabeZeile, 'frist' | 'status'>, heute: string): FristGruppe {
  if (!t.frist) return 'ohne'
  const f = t.frist.slice(0, 10)
  if (f < heute) return t.status === 'erledigt' ? 'spaeter' : 'ueberfaellig'
  if (f === heute) return 'heute'
  return f <= plusTage(heute, 7) ? 'sieben' : 'spaeter'
}

/** Die Abteilung, die die Zeile zeigt: die der Person, sonst die der Aufgabe (AU1). */
export function abteilungVon(t: AufgabeZeile): string {
  return String(t.zustaendig?.abteilung || t.department || '').trim()
}

/** Schlüssel der zuständigen Person, auch für einen Namen als bloßen Text. */
export function personVon(t: AufgabeZeile): string {
  const z = t.zustaendig
  if (z?.crew_id != null) return `c${z.crew_id}`
  if (z?.user_id != null) return `k${z.user_id}`
  const name = String(z?.name ?? '').trim()
  return name ? `n:${name}` : ''
}

/** Reihenfolge der Bezüge beim Ordnen: der Drehtag zuerst, er bestimmt die Zeit. */
const BEZUG_RANG = ['drehtag', 'motiv', 'szene', 'rolle']

export function ersterBezug(t: AufgabeZeile) {
  return [...(t.bezug ?? [])].sort((a, b) => BEZUG_RANG.indexOf(a.art) - BEZUG_RANG.indexOf(b.art))[0] ?? null
}

/** Ansicht und Ordnung, die eine Rolle beim ersten Öffnen sieht ("Ziel je Phase und Rolle"). */
export function standardAnsicht(rolle: string): Ansicht {
  return ['admin', 'producer', 'director'].includes(rolle) ? 'alle' : 'meine'
}

/**
 * Zustand aus der Adresse (`?ansicht=alle&ordnen=abteilung&abteilung=Kamera&bezug=motiv:12`),
 * sonst aus dem, was der Browser sich gemerkt hat, sonst die Vorgabe der
 * Rolle. Unbekannte Werte fallen auf die Vorgabe zurück. Nur lesen hat nur
 * "Meine" (Tabelle "Bereiche").
 */
export function adresseLesen(
  suche: URLSearchParams,
  vorgabe: { ansicht: Ansicht; ordnen: Ordnung },
  nurMeine = false,
): Zustand {
  const aus = <T extends string>(wert: string | null, erlaubt: readonly T[], sonst: T): T =>
    erlaubt.includes(wert as T) ? (wert as T) : sonst
  const nur = suche.get('nur')
  return {
    ansicht: nurMeine ? 'meine' : aus(suche.get('ansicht'), ANSICHTEN, vorgabe.ansicht),
    ordnen: aus(suche.get('ordnen'), ORDNUNGEN, vorgabe.ordnen),
    abteilung: suche.get('abteilung') ?? '',
    person: suche.get('person') ?? '',
    bezug: /^(szene|drehtag|motiv|rolle):\d+$/.test(suche.get('bezug') ?? '') ? String(suche.get('bezug')) : '',
    // Die Suche steht nicht in der Adresse: Tippen schriebe sonst je Taste die Adresse um
    suche: '',
    nur: NUR.includes(nur as Nur) ? (nur as Nur) : '',
  }
}

/** Der Zustand in die Adresse; andere Parameter (`aufgabe`) bleiben stehen. */
export function adresseSchreiben(z: Zustand, vorher: URLSearchParams = new URLSearchParams()): URLSearchParams {
  const neu = new URLSearchParams(vorher)
  neu.set('ansicht', z.ansicht)
  neu.set('ordnen', z.ordnen)
  for (const k of ['abteilung', 'person', 'bezug', 'nur'] as const) {
    const wert = z[k].trim()
    if (wert) neu.set(k, wert); else neu.delete(k)
  }
  return neu
}

/** Nur die Ansicht, ohne Filter: das, worauf sich die Zählerzeile bezieht (Z5). */
export function nurAnsicht(z: Zustand): Zustand {
  return { ...z, ...ohneFilter }
}

export function filterGesetzt(z: Zustand): boolean {
  return !!(z.abteilung || z.person || z.bezug || z.suche.trim() || z.nur)
}

/**
 * Was die Liste zeigt. "Meine", "Von mir" und "Alle" zeigen Offenes,
 * "Erledigt" das Erledigte. "Meine" ist `eigene` vom Server (Z3), "Von mir"
 * das, was das Konto angelegt hat.
 */
export function filtern<T extends AufgabeZeile>(aufgaben: T[], z: Zustand, kontoId: number | null | undefined, heute: string): T[] {
  const suche = z.suche.trim().toLocaleLowerCase()
  return aufgaben.filter((t) => {
    if (z.ansicht === 'erledigt') { if (t.status !== 'erledigt') return false }
    else {
      if (t.status === 'erledigt') return false
      if (z.ansicht === 'meine' && !t.eigene) return false
      if (z.ansicht === 'vonmir' && (kontoId == null || Number(t.created_by) !== Number(kontoId))) return false
    }
    if (z.abteilung && abteilungVon(t) !== z.abteilung) return false
    if (z.person && personVon(t) !== z.person) return false
    if (z.bezug && !(t.bezug ?? []).some((b) => `${b.art}:${b.id}` === z.bezug)) return false
    if (suche && !String(t.title ?? '').toLocaleLowerCase().includes(suche)) return false
    if (z.nur === 'pruefung') return istZurPruefungBei(t, kontoId)
    if (z.nur && fristGruppe(t, heute) !== z.nur) return false
    return true
  })
}

/** Zur Prüfung beim Konto: Stufe `abnahme`, und das Konto hat sie angelegt (E5). */
export function istZurPruefungBei(t: AufgabeZeile, kontoId: number | null | undefined): boolean {
  return t.status === 'abnahme' && kontoId != null && Number(t.created_by) === Number(kontoId)
}

/** Z5: die Zahlen der Zählerzeile für die Aufgaben der gewählten Ansicht. */
export function zaehlen(aufgaben: AufgabeZeile[], kontoId: number | null | undefined, heute: string) {
  const offen = aufgaben.filter((t) => t.status !== 'erledigt')
  const in_ = (g: FristGruppe) => offen.filter((t) => fristGruppe(t, heute) === g).length
  return {
    ueberfaellig: in_('ueberfaellig'),
    heute: in_('heute'),
    sieben: in_('sieben'),
    pruefung: offen.filter((t) => istZurPruefungBei(t, kontoId)).length,
    bis: plusTage(heute, 7),
  }
}

export type Gruppe<T> = { schluessel: string; aufgaben: T[] }

const vergleich = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true, sensitivity: 'base' })
/** In der Gruppe nach Frist (ohne Frist hinten), dann nach Titel (Z4). */
const nachFrist = (a: AufgabeZeile, b: AufgabeZeile) =>
  (a.frist ?? '9999') === (b.frist ?? '9999') ? vergleich(a.title, b.title) : (a.frist ?? '9999') < (b.frist ?? '9999') ? -1 : 1

/**
 * Gruppen nach der gewählten Ordnung. Nach Frist die fünf Gruppen aus Z4;
 * in "Erledigt" ist das keine Frage der Frist, dort steht das zuletzt
 * Erledigte oben, in einer Gruppe. Nach Abteilung, Person und Bezug
 * alphabetisch, "ohne" zuletzt (Schlüssel ''). Nach Bezug steht eine Aufgabe
 * nur einmal da: beim Drehtag, sonst Motiv, Szene, Rolle.
 */
export function gruppieren<T extends AufgabeZeile>(aufgaben: T[], ordnen: Ordnung, heute: string, ansicht: Ansicht): Gruppe<T>[] {
  if (ordnen === 'frist') {
    if (ansicht === 'erledigt') {
      const sortiert = [...aufgaben].sort((a, b) => String(b.completed_at ?? '').localeCompare(String(a.completed_at ?? '')) || vergleich(a.title, b.title))
      return sortiert.length ? [{ schluessel: 'erledigt', aufgaben: sortiert }] : []
    }
    return FRIST_GRUPPEN
      .map((g) => ({ schluessel: g as string, aufgaben: aufgaben.filter((t) => fristGruppe(t, heute) === g).sort(nachFrist) }))
      .filter((g) => g.aufgaben.length > 0)
  }
  const schluessel = (t: T): string => {
    if (ordnen === 'abteilung') return abteilungVon(t)
    if (ordnen === 'person') return personVon(t)
    const b = ersterBezug(t)
    return b ? `${b.art}:${b.id}` : ''
  }
  const karte = new Map<string, T[]>()
  for (const t of aufgaben) {
    const k = schluessel(t)
    karte.set(k, [...(karte.get(k) ?? []), t])
  }
  const anzeige = (k: string, t: T): string => {
    if (ordnen === 'person') return String(t.zustaendig?.name ?? '')
    if (ordnen === 'bezug') {
      const b = ersterBezug(t)
      return b ? `${BEZUG_RANG.indexOf(b.art)} ${b.art === 'drehtag' ? String(b.nr ?? b.text).padStart(6, '0') : b.text}` : ''
    }
    return k
  }
  return [...karte.entries()]
    .sort(([a, ta], [b, tb]) => (a === '' ? 1 : b === '' ? -1 : vergleich(anzeige(a, ta[0]), anzeige(b, tb[0]))))
    .map(([k, liste]) => ({ schluessel: k, aufgaben: liste.sort(nachFrist) }))
}

export const BEZUG_ARTEN = ['szene', 'drehtag', 'motiv', 'rolle'] as const
export type BezugArt = typeof BEZUG_ARTEN[number]
/** Spalte der Aufgabe je Art des Bezugs (AU3) */
export const BEZUG_SPALTE: Record<BezugArt, string> = {
  szene: 'scene_id', drehtag: 'shoot_day_id', motiv: 'location_id', rolle: 'character_id',
}

/**
 * AU6: Sprung von einer Aufgabe auf das Objekt selbst. Die Seite des Objekts
 * (`pfad` aus AU3) liest `?{art}={id}`, klappt es auf und holt es ins Bild
 * (`lib/sprungZiel.ts`). Vorher führte der Verweis nur auf die Seite.
 */
export function objektAdresse(pid: number, b: { art: string; id: number; pfad: string }): string {
  return `/projects/${pid}/${b.pfad}?${b.art}=${b.id}`
}

/**
 * AU6: "Alle" am Objekt zeigt auf der Aufgabenseite genau die Aufgaben dieses
 * Bezugs. Mit `ansicht=alle`, weil der Block alle offenen zeigt, die das
 * Konto sieht; eine Abteilungsleitung öffnet sonst in "Meine" (AU5) und sähe
 * weniger als die Zahl am Objekt.
 */
export function bezugAdresse(pid: number, art: BezugArt, id: number): string {
  return `/projects/${pid}/aufgaben?ansicht=alle&bezug=${art}:${id}`
}

/** AU6: was "+ Aufgabe" am Objekt vorbelegt - nur den Bezug. */
export function bezugVorbelegung(art: BezugArt, id: number): Record<string, unknown> {
  return { [BEZUG_SPALTE[art]]: id }
}

/** AU6: die offenen Aufgaben mit diesem Bezug, nach Frist (ohne Frist hinten), dann Titel. */
export function amObjekt<T extends AufgabeZeile>(aufgaben: T[], art: BezugArt, id: number): T[] {
  return aufgaben
    .filter((t) => t.status !== 'erledigt' && (t.bezug ?? []).some((b) => b.art === art && Number(b.id) === Number(id)))
    .sort(nachFrist)
}

/**
 * Was die Schnelleingabe und "Neu" vorbelegen ("Aufbau der Seite", Punkt 3):
 * in "Meine" ist man selbst zuständig (die eigene Person im Stab, sonst das
 * Konto), mit Filter Abteilung diese Abteilung, mit Filter Person diese
 * Person, mit Filter Bezug dieser Bezug. Ein Name als bloßer Text wird nicht
 * vorbelegt, er gehört keiner Person.
 */
export function vorbelegung(z: Zustand, ich: { crew_id: number | null; user_id: number | null }): Record<string, unknown> {
  const daten: Record<string, unknown> = {}
  if (z.ansicht === 'meine') {
    if (ich.crew_id != null) daten.assignee_crew_id = ich.crew_id
    else if (ich.user_id != null) daten.assignee_user_id = ich.user_id
  }
  const person = /^([ck])(\d+)$/.exec(z.person)
  if (person) {
    delete daten.assignee_crew_id; delete daten.assignee_user_id
    daten[person[1] === 'c' ? 'assignee_crew_id' : 'assignee_user_id'] = Number(person[2])
  }
  if (z.abteilung) daten.department = z.abteilung
  const bezug = /^(szene|drehtag|motiv|rolle):(\d+)$/.exec(z.bezug)
  if (bezug) Object.assign(daten, bezugVorbelegung(bezug[1] as BezugArt, Number(bezug[2])))
  return daten
}

/**
 * Datum einer Frist nach Z7: mit Wochentag, mit Jahr nur, wenn es nicht das
 * laufende ist ("Mo., 30.11.", "Fr., 08.01.2027"). Vorher stand "20/11" ohne
 * Jahr da - im Dezember war eine Frist im Januar nicht vom vergangenen Januar
 * zu unterscheiden (Befund A9).
 */
export function fristDatum(iso: string, heute: string, gebietsschema: string): string {
  const [j, m, t] = iso.slice(0, 10).split('-').map(Number)
  const mitJahr = String(j) !== heute.slice(0, 4)
  return new Date(j, m - 1, t).toLocaleDateString(gebietsschema, {
    weekday: 'short', day: '2-digit', month: '2-digit', ...(mitJahr ? { year: 'numeric' } : {}),
  })
}

/** Die Sätze, die `fristText` braucht, in der Sprache der Seite. */
export type FristSaetze = {
  /** "{n} Tage vor Drehtag {nr}" */ vor: string
  /** "1 Tag vor Drehtag {nr}" */ tagVor: string
  /** "am Drehtag {nr}" */ am: string
  /** "Drehtag {nr}, noch ohne Datum" */ ohneDatum: string
  /** "{n} Tage drüber" */ tageDrueber: string
  /** "1 Tag drüber" */ tagDrueber: string
}

/** "Drehtag 3 (2U)": Nummer und, bei einer anderen Unit, ihr Kürzel. */
export function drehtagNr(b: { nr?: number; text: string; unit?: string | null }): string {
  const nr = String(b.nr ?? b.text)
  return b.unit ? `${nr} (${b.unit})` : nr
}

/**
 * Die Frist als Text (Z2, Z7): "3 Tage vor Drehtag 2 · Mi., 04.11. · 9 Tage
 * drüber", "Drehtag 2, noch ohne Datum" oder null ohne Frist.
 */
export function fristText(t: AufgabeZeile, heute: string, gebietsschema: string, s: FristSaetze): { text: string; ueberfaellig: boolean } | null {
  const drehtag = (t.bezug ?? []).find((b) => b.art === 'drehtag')
  const amDrehtag = !!drehtag && t.due_offset_days != null
  const nr = drehtag ? drehtagNr(drehtag) : ''
  if (!t.frist) {
    return amDrehtag && !drehtag?.datum ? { text: s.ohneDatum.replace('{nr}', nr), ueberfaellig: false } : null
  }
  const teile: string[] = []
  if (amDrehtag) {
    const n = Number(t.due_offset_days)
    teile.push((n === 0 ? s.am : n === 1 ? s.tagVor : s.vor.replace('{n}', String(n))).replace('{nr}', nr))
  }
  teile.push(fristDatum(t.frist, heute, gebietsschema))
  const ueberfaellig = fristGruppe(t, heute) === 'ueberfaellig'
  if (ueberfaellig) {
    const n = tageZwischen(t.frist, heute)
    teile.push(n === 1 ? s.tagDrueber : s.tageDrueber.replace('{n}', String(n)))
  }
  return { text: teile.join(' · '), ueberfaellig }
}
