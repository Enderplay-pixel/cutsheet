/**
 * Der Punkt eines Motivs (Plan "CutSheet Seitenaufbau - Dashboard", AP DA10).
 *
 * Eine Quelle für Sonne, Dämmerungsprüfung und Wetter: Koordinaten am Motiv
 * gewinnen, sonst der Mittelpunkt seiner Postleitzahl. Vorher rechnete die
 * Sonne ohne Koordinaten für München, und das Wetter der Dispo suchte den
 * Namen des Motivs bei einem fremden Dienst ("Hafen" ergab Hafen im Kanton
 * Aargau, gemessen am 30.11.2026). Die Postleitzahl steht in 534 von 719
 * Motiven, Koordinaten in 42 (lokal, 30.11.2026).
 *
 * Die Tabelle `data/plz.json` erzeugt `scripts/plz-tabelle.cjs` aus den
 * Dateien von GeoNames (CC BY 4.0).
 */
import plz from '../data/plz.json'

/** 0 gilt als leer, wie vorher in lib/sonne.ts (dort jetzt wieder ausgeführt). */
export const hatKoordinaten = (lat: unknown, lng: unknown): boolean =>
  lat !== null && lat !== undefined && Number(lat) !== 0 && lng !== null && lng !== undefined && Number(lng) !== 0

export type Punkt = { lat: number; lng: number; quelle: 'motiv' | 'plz' }
export type MotivOrt = { lat?: unknown; lng?: unknown; zip?: unknown; country?: unknown }

/**
 * Das Feld Land ist freier Text mit der Vorgabe "Deutschland". Erkannt
 * werden die drei Länder, für die es die Tabelle gibt, als Name oder Kürzel.
 */
const LAND: Record<string, 'DE' | 'AT' | 'CH'> = {
  deutschland: 'DE', de: 'DE', d: 'DE', germany: 'DE',
  'österreich': 'AT', at: 'AT', a: 'AT', austria: 'AT',
  schweiz: 'CH', ch: 'CH', switzerland: 'CH', suisse: 'CH',
}

let karte: Map<string, [number, number]> | null = null
/** Erst beim ersten Aufruf: rund 16.700 Einträge. */
function tabelle() {
  if (!karte) {
    karte = new Map()
    for (const land of ['DE', 'AT', 'CH'] as const) {
      for (const [code, lat, lng] of (plz as any)[land] as [string, number, number][]) karte.set(`${land}:${code}`, [lat, lng])
    }
  }
  return karte
}

/** "D-01067", " 01067 " und "01067" sind dieselbe Postleitzahl; die führende Null bleibt. */
export function plzPunkt(zip: unknown, country: unknown): { lat: number; lng: number } | null {
  const land = LAND[String(country ?? '').trim().toLowerCase()]
  if (!land) return null
  const code = String(zip ?? '').replace(/\s+/g, '').replace(/^(D|A|CH)-/i, '')
  if (!/^\d{4,5}$/.test(code)) return null
  const p = tabelle().get(`${land}:${code}`)
  return p ? { lat: p[0], lng: p[1] } : null
}

/** Koordinaten des Motivs, sonst der Mittelpunkt der Postleitzahl, sonst null. */
export function punktDesMotivs(motiv: MotivOrt | null | undefined): Punkt | null {
  if (!motiv) return null
  if (hatKoordinaten(motiv.lat, motiv.lng)) return { lat: Number(motiv.lat), lng: Number(motiv.lng), quelle: 'motiv' }
  const p = plzPunkt(motiv.zip, motiv.country)
  return p ? { ...p, quelle: 'plz' } : null
}
