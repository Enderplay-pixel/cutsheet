/**
 * Wettervorhersage für Drehtage, vom Server aus (Plan "CutSheet Seitenaufbau
 * - Dashboard", AP DA10).
 *
 * Vorher fragte die Dispo aus dem Browser Open-Meteo nach dem **Namen** des
 * Motivs und trug den ersten Treffer ein, ohne ihn zu nennen ("Hafen" ergab
 * Hafen im Kanton Aargau, M11). Die kostenlose Schnittstelle dort deckt nur
 * nicht kommerzielle Nutzung (W1). Jetzt fragt der Server Bright Sky, die
 * offene Schnittstelle zu den Daten des Deutschen Wetterdienstes (W2, frei
 * für alle Zwecke, Daten CC BY 4.0 mit Quellenvermerk).
 *
 * Gesendet werden nur die Koordinaten auf zwei Stellen gerundet (rund ein
 * Kilometer) und ein Datum - kein Name, keine Adresse, kein Projekt. Der
 * Punkt kommt aus lib/ortPunkt.ts (Koordinaten, sonst Postleitzahl).
 *
 * Zwischenspeicher `wetter_vorhersagen` je gerundetem Punkt und Datum: neu
 * geholt erst ab drei Stunden Alter und nur für heute bis heute plus neun
 * Tage (weiter reicht die Vorhersage nicht, gemessen am 30.11.2026: der
 * zwölfte Tag gab 404). Fällt der Dienst aus, gilt der alte Stand mit seiner
 * Zeit. Ohne `project_id`, also nicht in der Sicherung: es ist nur ein
 * Zwischenspeicher. Einträge älter als 30 Tage fallen beim Schreiben weg.
 */
import { plusTage } from '../lib/board'
import { punktDesMotivs, type Punkt } from '../lib/ortPunkt'
import { drehzeit, tageswetter, type Stunde, type Tageswetter } from '../lib/wetter'

/** Lesen und Schreiben laufen beide über `all` (INSERT mit RETURNING): So passt auch der Lesezugriff der offenen Punkte */
type Z = { all: (sql: string, werte?: any[]) => Promise<any[]> }

export const DIENST = 'https://api.brightsky.dev/weather'
export const ZEITGRENZE_MS = 5000
export const REICHWEITE_TAGE = 9
/** Vorgaben der Spalten in project_settings, falls ein Projekt keine Zeile hat */
const CALL_VORGABE = 480
const SCHLUSS_VORGABE = 1200

export type Grund = 'kein_ort' | 'zu_weit_weg' | 'vergangen' | 'nicht_erreichbar' | 'keine_werte'

export type TagWetter = {
  drehtag_id: number
  datum: string
  werte: Tageswetter | null
  /** Zeitpunkt des Abrufs der verwendeten Vorhersage (ISO), sonst null */
  stand: string | null
  /** Ort, wie ihn die Anzeige nennt: Stadt des Motivs, sonst sein Name */
  ort: string | null
  /** Der gesendete Punkt, gerundet, mit Herkunft */
  punkt: Punkt | null
  grund: Grund | null
}

export type Optionen = {
  /** Nie nach außen fragen, nur lesen, was schon da ist (offene Punkte) */
  nurSpeicher?: boolean
  /** Für Tests; sonst das fetch von Node */
  abruf?: typeof fetch
}

const runde = (x: number) => Math.round(x * 100) / 100
const tag = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 10)

/** Die ganze Anfrage: zwei gerundete Zahlen, ein Datum, die Zeitzone der Antwort. */
export function anfrageAdresse(lat: number, lng: number, datum: string): string {
  return `${DIENST}?lat=${runde(lat).toFixed(2)}&lon=${runde(lng).toFixed(2)}&date=${datum}&tz=Europe%2FBerlin`
}

/** Nur die Felder, die lib/wetter.ts braucht: Der Speicher bleibt klein. */
const FELDER = ['timestamp', 'temperature', 'precipitation', 'precipitation_probability', 'wind_gust_speed', 'condition', 'icon'] as const
const schmal = (s: any): Stunde => Object.fromEntries(FELDER.map((f) => [f, s?.[f] ?? null])) as Stunde

/**
 * Die Stunden eines Tages an einem Punkt (00:00 bis 00:00 des Folgetags).
 * `ausfall`: Der Dienst sollte gefragt werden und antwortete nicht.
 */
async function stundenAm(z: Z, lat: number, lng: number, datum: string, heute: string, o: Optionen)
  : Promise<{ stunden: Stunde[] | null; abgerufen: string | null; ausfall: boolean }> {
  const [alt] = await z.all(
    `SELECT daten, abgerufen, abgerufen > NOW() - INTERVAL '3 hours' AS frisch
       FROM wetter_vorhersagen WHERE lat_r = ? AND lng_r = ? AND datum = ?`, [runde(lat), runde(lng), datum])
  const vorher = { stunden: alt ? (alt.daten as Stunde[]) : null, abgerufen: alt ? new Date(alt.abgerufen).toISOString() : null }
  const imFenster = datum >= heute && datum <= plusTage(heute, REICHWEITE_TAGE)
  if ((alt && alt.frisch) || o.nurSpeicher || !imFenster) return { ...vorher, ausfall: false }

  try {
    const antwort = await (o.abruf ?? fetch)(anfrageAdresse(lat, lng, datum), { signal: AbortSignal.timeout(ZEITGRENZE_MS) })
    // 404: keine Station mit Werten für Ort und Zeit - eine Antwort, kein Ausfall
    if (!antwort.ok && antwort.status !== 404) throw new Error(`Bright Sky ${antwort.status}`)
    const stunden: Stunde[] = antwort.ok ? (((await antwort.json()) as { weather?: unknown[] })?.weather ?? []).map(schmal) : []
    const [neu] = await z.all(
      `INSERT INTO wetter_vorhersagen (lat_r, lng_r, datum, daten, abgerufen) VALUES (?, ?, ?, ?::jsonb, NOW())
       ON CONFLICT (lat_r, lng_r, datum) DO UPDATE SET daten = EXCLUDED.daten, abgerufen = EXCLUDED.abgerufen
       RETURNING abgerufen`, [runde(lat), runde(lng), datum, JSON.stringify(stunden)])
    await z.all("DELETE FROM wetter_vorhersagen WHERE abgerufen < NOW() - INTERVAL '30 days'")
    return { stunden, abgerufen: new Date(neu.abgerufen).toISOString(), ausfall: false }
  } catch (e) {
    console.error('[wetter] Bright Sky nicht erreichbar:', (e as Error)?.message ?? e)
    return { ...vorher, ausfall: true }
  }
}

/**
 * Das Wetter der Drehzeit je Drehtag. Eine Abfrage je Quelle, egal wie viele
 * Tage; nach außen höchstens eine Anfrage je gerundetem Punkt und Datum.
 */
export async function wetterDerTage(z: Z, tagIds: number[], heute: string, o: Optionen = {}): Promise<Map<number, TagWetter>> {
  const ids = [...new Set(tagIds.map(Number))].filter((n) => Number.isInteger(n) && n > 0)
  const ergebnis = new Map<number, TagWetter>()
  if (!ids.length) return ergebnis

  const [tage, motive] = await Promise.all([
    z.all(
      `SELECT d.id, d.date, cs.general_call, cs.planned_wrap, cs.location_id AS dispo_motiv,
              ps.default_call_time, ps.default_wrap_time
         FROM shoot_days d
         LEFT JOIN call_sheets cs ON cs.shoot_day_id = d.id
         LEFT JOIN project_settings ps ON ps.project_id = d.project_id
        WHERE d.id = ANY(?::int[])`, [ids]),
    // Motive der Dispo zuerst, dann die der Szenen in der Reihenfolge des Drehplans
    z.all(
      `SELECT x.tag_id, l.name, l.city, l.zip, l.country, l.lat, l.lng
         FROM (SELECT cs.shoot_day_id AS tag_id, cs.location_id, -1 AS folge, 0 AS nr
                 FROM call_sheets cs WHERE cs.shoot_day_id = ANY(?::int[]) AND cs.location_id IS NOT NULL
               UNION ALL
               SELECT sds.shoot_day_id, s.location_id, sds.sort_order, sds.id
                 FROM shoot_day_scenes sds JOIN scenes s ON s.id = sds.scene_id AND NOT s.omitted
                WHERE sds.shoot_day_id = ANY(?::int[]) AND s.location_id IS NOT NULL) x
         JOIN locations l ON l.id = x.location_id
        ORDER BY x.tag_id, x.folge, x.nr`, [ids, ids]),
  ])

  const bis = plusTage(heute, REICHWEITE_TAGE)
  const abrufe = new Map<string, ReturnType<typeof stundenAm>>()
  const holen = (p: Punkt, datum: string) => {
    const schluessel = `${runde(p.lat)}:${runde(p.lng)}:${datum}`
    if (!abrufe.has(schluessel)) abrufe.set(schluessel, stundenAm(z, p.lat, p.lng, datum, heute, o))
    return abrufe.get(schluessel)!
  }

  await Promise.all(tage.map(async (t) => {
    const id = Number(t.id)
    const datum = tag(t.date)
    const leer: TagWetter = { drehtag_id: id, datum, werte: null, stand: null, ort: null, punkt: null, grund: null }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || datum < heute) return ergebnis.set(id, { ...leer, grund: 'vergangen' })

    const motiv = motive.filter((m) => Number(m.tag_id) === id).find((m) => punktDesMotivs(m))
    const p = motiv ? punktDesMotivs(motiv)! : null
    if (!motiv || !p) return ergebnis.set(id, { ...leer, grund: 'kein_ort' })
    const ort = String(motiv.city ?? '').trim() || String(motiv.name ?? '').trim() || null
    const punkt: Punkt = { lat: runde(p.lat), lng: runde(p.lng), quelle: p.quelle }
    if (datum > bis) return ergebnis.set(id, { ...leer, ort, punkt, grund: 'zu_weit_weg' })

    const zeit = drehzeit(datum,
      Number(t.general_call ?? t.default_call_time ?? CALL_VORGABE),
      Number(t.planned_wrap ?? t.default_wrap_time ?? SCHLUSS_VORGABE))
    // Drehschluss nach Mitternacht: die Stunden des Folgetags dazu
    const daten = [datum, ...(zeit.bis.slice(0, 10) > datum ? [zeit.bis.slice(0, 10)] : [])]
    const teile = await Promise.all(daten.map((d) => holen(p, d)))
    const stunden = teile.flatMap((x) => x.stunden ?? [])
    const da = teile.filter((x) => x.stunden !== null)
    const stand = da.map((x) => x.abgerufen!).sort()[0] ?? null
    const werte = da.length ? tageswetter(stunden, zeit.von, zeit.bis) : null
    const grund: Grund | null = teile.some((x) => x.ausfall) ? 'nicht_erreichbar'
      : da.length && !werte ? 'keine_werte'
        : null
    ergebnis.set(id, { drehtag_id: id, datum, werte, stand: werte ? stand : null, ort, punkt, grund })
  }))
  return ergebnis
}
