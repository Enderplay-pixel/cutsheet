/**
 * Sonnenzeiten eines Orts an einem Datum - eine Rechnung für das Motiv
 * (routes/sun.ts), die Dispo, das Dashboard und den Konfliktradar
 * (lib/konflikte.ts, AP D7).
 */
import SunCalc from 'suncalc'
import { punktDesMotivs, type MotivOrt } from './ortPunkt'

export { hatKoordinaten } from './ortPunkt'

/**
 * Ohne Koordinaten und ohne Postleitzahl am Motiv wird München eingesetzt.
 * Das ist eine Annahme, keine Messung: zwischen München und Bochum liegen gut
 * vier Längengrade, die Golden Hour verschiebt sich um eine Viertelstunde. Wer
 * die Zeiten zeigt, sagt deshalb dazu, woher der Punkt stammt. Seit AP DA10
 * nimmt die Rechnung denselben Punkt wie das Wetter (lib/ortPunkt.ts):
 * Koordinaten, sonst den Mittelpunkt der Postleitzahl.
 */
export const MUENCHEN = { lat: 48.1351, lng: 11.5820 }

/** Die Zeitpunkte aus SunCalc für den Mittag des Tages, dazu, womit gerechnet wurde. */
export function sonnenstand(datum: string, motiv: MotivOrt | null | undefined) {
  const punkt = punktDesMotivs(motiv)
  const ort = punkt ? { lat: punkt.lat, lng: punkt.lng } : MUENCHEN
  return {
    zeiten: SunCalc.getTimes(new Date(`${datum}T12:00:00Z`), ort.lat, ort.lng),
    ...ort,
    koordinaten: (punkt?.quelle ?? 'standard') as 'motiv' | 'plz' | 'standard',
  }
}

const uhr = (d: Date): string | null => isNaN(d?.getTime?.())
  ? null
  : new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(d)

/** Auf- und Untergang als Uhrzeit in deutscher Zeit; null, wo die Sonne nicht auf- oder untergeht. */
export function sonnenzeiten(datum: string, motiv: MotivOrt | null | undefined) {
  const s = sonnenstand(datum, motiv)
  return { aufgang: uhr(s.zeiten.sunrise), untergang: uhr(s.zeiten.sunset), koordinaten: s.koordinaten }
}
