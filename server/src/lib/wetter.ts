/**
 * Das Wetter eines Drehtags aus den Stunden der Vorhersage, rein
 * (Plan "CutSheet Seitenaufbau - Dashboard", AP DA10).
 *
 * Die Stunden liefert Bright Sky (services/wetter.ts) mit Zeitstempeln in
 * deutscher Zeit. Laut Doku des Dienstes (openapi.json, gelesen am
 * 07.12.2026) gelten Niederschlag, Regenwahrscheinlichkeit und Böe für die
 * Stunde **vor** dem Zeitstempel, die Temperatur für den Zeitpunkt selbst.
 * `condition` kennt dry, fog, rain, sleet, snow, hail, thunderstorm; `icon`
 * kennt clear-day, clear-night, partly-cloudy-day, partly-cloudy-night,
 * cloudy, fog, wind, rain, sleet, snow, hail, thunderstorm. Beide sind dort
 * als "best effort" beschrieben und können fehlen.
 *
 * Gezählt wird nur die Drehzeit, von Call bis Drehschluss: Regen um drei Uhr
 * nachts stört keinen Tagdreh.
 */

export type Stunde = {
  timestamp: string
  temperature?: number | null
  precipitation?: number | null
  precipitation_probability?: number | null
  wind_gust_speed?: number | null
  condition?: string | null
  icon?: string | null
}

/** Die Lage des Tages; den Satz dazu baut, wer sie zeigt */
export type Lage = 'gewitter' | 'hagel' | 'schnee' | 'schneeregen' | 'regen' | 'nebel' | 'wind' | 'bedeckt' | 'wolkig' | 'klar'

export type Tageswetter = {
  /** null, wenn der Dienst keine bekannte Lage nennt: dann nur Temperatur und Regen */
  lage: Lage | null
  min: number | null
  max: number | null
  /** höchste Regenwahrscheinlichkeit einer Stunde, Prozent */
  regen: number | null
  /** Niederschlag in der Drehzeit, Millimeter */
  regen_mm: number | null
  /** stärkste Böe, km/h */
  boee: number | null
  /** Zahl der Stunden, aus denen gerechnet wurde */
  stunden: number
}

/**
 * Die Lage einer Stunde: Niederschlag aus `condition`, sonst die Bewölkung aus
 * `icon`. Die Lage des Tages ist die häufigste der Drehzeit, bei Gleichstand
 * die schwerere (Reihenfolge von REIHE). Nicht "die schwerste Stunde gewinnt":
 * Gemessen am 07.12.2026 (Hamburg, 22587) machte eine Stunde mit 0,1 mm am
 * Ende eines trüben Tages sonst den ganzen Tag zu "Regen". Regen in der
 * Minderheit steht in Wahrscheinlichkeit und Menge daneben.
 */
const NIEDERSCHLAG: Record<string, Lage> = {
  thunderstorm: 'gewitter', hail: 'hagel', snow: 'schnee', sleet: 'schneeregen', rain: 'regen',
}
const BEWOELKUNG: Record<string, Lage> = {
  fog: 'nebel', wind: 'wind', cloudy: 'bedeckt',
  'partly-cloudy-day': 'wolkig', 'partly-cloudy-night': 'wolkig', 'clear-day': 'klar', 'clear-night': 'klar',
}
const REIHE: Lage[] = ['gewitter', 'hagel', 'schnee', 'schneeregen', 'regen', 'nebel', 'wind', 'bedeckt', 'wolkig', 'klar']
const lageDer = (s: Stunde): Lage | undefined =>
  NIEDERSCHLAG[String(s.condition ?? '')] ?? BEWOELKUNG[String(s.icon ?? '')] ?? (s.condition === 'fog' ? 'nebel' : undefined)

/** Deutsche Wörter für Dokumente (Tagesblatt); die Oberfläche übersetzt im Client */
export const LAGE_DE: Record<Lage, string> = {
  gewitter: 'Gewitter', hagel: 'Hagel', schnee: 'Schnee', schneeregen: 'Schneeregen', regen: 'Regen',
  nebel: 'Nebel', wind: 'Windig', bedeckt: 'Bedeckt', wolkig: 'Wolkig', klar: 'Klar',
}

const zahl = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** "JJJJ-MM-TTTHH:MM" als Minuten seit 1970, nur zum Vergleichen (alles in deutscher Zeit) */
const minuten = (lokal: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(lokal)
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000 : NaN
}
const lokal = (min: number) => new Date(min * 60000).toISOString().slice(0, 16)

/**
 * Die Drehzeit eines Tages als Ortszeit "JJJJ-MM-TTTHH:MM". Call und Schluss
 * in Minuten nach Mitternacht wie in der Dispo; ein Schluss vor dem Call oder
 * über 24 Uhr liegt am Folgetag.
 */
export function drehzeit(datum: string, call: number, schluss: number): { von: string; bis: string } {
  const null0 = minuten(`${datum}T00:00`)
  const von = null0 + call
  let bis = null0 + schluss
  if (bis <= von) bis += 24 * 60
  return { von: lokal(von), bis: lokal(bis) }
}

/**
 * Das Wetter zwischen `von` und `bis` (Ortszeit "JJJJ-MM-TTTHH:MM"). Eine
 * Stunde zählt, wenn sie die Drehzeit berührt: Zeitstempel nach `von` und
 * weniger als eine Stunde nach `bis`. Ohne eine solche Stunde: null.
 */
export function tageswetter(stunden: Stunde[], von: string, bis: string): Tageswetter | null {
  const a = minuten(von)
  const b = minuten(bis)
  const drin = stunden.filter((s) => {
    const t = minuten(String(s.timestamp ?? ''))
    return t > a && t < b + 60
  })
  if (!drin.length) return null

  const werte = (f: (s: Stunde) => unknown) => drin.map((s) => zahl(f(s))).filter((x): x is number => x !== null)
  const temp = werte((s) => s.temperature)
  const prozent = werte((s) => s.precipitation_probability)
  const mm = werte((s) => s.precipitation)
  const boeen = werte((s) => s.wind_gust_speed)

  const zaehler = new Map<Lage, number>()
  for (const s of drin) {
    const l = lageDer(s)
    if (l) zaehler.set(l, (zaehler.get(l) ?? 0) + 1)
  }
  let lage: Lage | null = null
  let beste = 0
  for (const l of REIHE) if ((zaehler.get(l) ?? 0) > beste) { beste = zaehler.get(l)!; lage = l }

  return {
    lage,
    min: temp.length ? Math.round(Math.min(...temp)) : null,
    max: temp.length ? Math.round(Math.max(...temp)) : null,
    regen: prozent.length ? Math.max(...prozent) : null,
    regen_mm: mm.length ? Math.round(mm.reduce((x, y) => x + y, 0) * 10) / 10 : null,
    boee: boeen.length ? Math.round(Math.max(...boeen)) : null,
    stunden: drin.length,
  }
}
