/**
 * Sonnenzeiten eines Orts an einem Datum - eine Rechnung für das Motiv
 * (routes/sun.ts) und den Konfliktradar (lib/konflikte.ts, AP D7).
 */
import SunCalc from 'suncalc'

/**
 * Ohne Koordinaten am Motiv wird München eingesetzt. Das ist eine Annahme,
 * keine Messung: zwischen München und Bochum liegen gut vier Längengrade,
 * die Golden Hour verschiebt sich um eine Viertelstunde. Wer die Zeiten
 * zeigt, sagt deshalb dazu, woher die Koordinaten stammen.
 */
export const MUENCHEN = { lat: 48.1351, lng: 11.5820 }

export const hatKoordinaten = (lat: unknown, lng: unknown): boolean =>
  lat !== null && lat !== undefined && Number(lat) !== 0 && lng !== null && lng !== undefined && Number(lng) !== 0

/** Die Zeitpunkte aus SunCalc für den Mittag des Tages, dazu, womit gerechnet wurde. */
export function sonnenstand(datum: string, lat: unknown, lng: unknown) {
  const eigene = hatKoordinaten(lat, lng)
  const ort = eigene ? { lat: Number(lat), lng: Number(lng) } : MUENCHEN
  return {
    zeiten: SunCalc.getTimes(new Date(`${datum}T12:00:00Z`), ort.lat, ort.lng),
    ...ort,
    koordinaten: (eigene ? 'motiv' : 'standard') as 'motiv' | 'standard',
  }
}

const uhr = (d: Date): string | null => isNaN(d?.getTime?.())
  ? null
  : new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(d)

/** Auf- und Untergang als Uhrzeit in deutscher Zeit; null, wo die Sonne nicht auf- oder untergeht. */
export function sonnenzeiten(datum: string, lat: unknown, lng: unknown) {
  const s = sonnenstand(datum, lat, lng)
  return { aufgang: uhr(s.zeiten.sunrise), untergang: uhr(s.zeiten.sunset), koordinaten: s.koordinaten }
}
