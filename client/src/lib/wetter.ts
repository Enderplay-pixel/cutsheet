/**
 * Wettervorhersage eines Drehtags im Client (Plan "CutSheet Seitenaufbau -
 * Dashboard", AP DA10): Abfrage der Route `GET /shoot-days/:id/wetter` und
 * die Zeile dazu. Die Rechnung steht im Server (services/wetter.ts,
 * lib/wetter.ts); hier wird nur gezeigt.
 *
 * Eine eigene Abfrage je Tag statt eines Felds in `GET /dashboard`: Fällt der
 * Wetterdienst aus, wartet sonst die ganze Seite bis zu fünf Sekunden
 * (Abnahme 16: das Wetter hält die Seite nicht auf).
 */
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { aktuellesGebietsschema } from '@/lib/useT'
import { dashboardT, fuellen, wetterLageT } from '@/lib/texte/Dashboard'

type Text = Record<'de' | 'en' | 'fr', string>

export type Vorhersage = {
  drehtag_id: number
  datum: string
  werte: null | {
    lage: keyof typeof wetterLageT | null
    min: number | null; max: number | null
    regen: number | null; regen_mm: number | null; boee: number | null; stunden: number
  }
  stand: string | null
  ort: string | null
  punkt: { lat: number; lng: number; quelle: 'motiv' | 'plz' } | null
  grund: null | 'kein_ort' | 'zu_weit_weg' | 'vergangen' | 'nicht_erreichbar' | 'keine_werte'
}

/** Nur, wo die Dispo nichts sagt (`aktiv`); der Server hält sie drei Stunden, hier zehn Minuten */
export const vorhersageAbfrage = (tagId: number, aktiv: boolean) => ({
  queryKey: ['wetter', tagId],
  queryFn: (): Promise<Vorhersage> => api.wetter.tag(tagId),
  enabled: aktiv,
  staleTime: 10 * 60_000,
  retry: false,
})

export function useVorhersage(tagId: number, aktiv: boolean) {
  return useQuery(vorhersageAbfrage(tagId, aktiv))
}

/** "Regen, 4 bis 9 °C, Regen 80 %"; was der Dienst nicht nennt, fällt weg */
export function vorhersageZeile(w: NonNullable<Vorhersage['werte']>, tt: (t: Text) => string): string {
  return [
    w.lage && wetterLageT[w.lage] ? tt(wetterLageT[w.lage]) : null,
    w.min !== null && w.max !== null ? fuellen(tt(dashboardT.wetterTemp), { min: w.min, max: w.max }) : null,
    w.regen !== null ? fuellen(tt(dashboardT.wetterRegen), { regen: w.regen }) : null,
  ].filter(Boolean).join(', ')
}

/** "Westerhever, Stand 07.12., 05:31 · Wetter: Deutscher Wetterdienst über Bright Sky · Orte: GeoNames (CC BY 4.0)" */
export function standZeile(v: Vorhersage, tt: (t: Text) => string): string {
  const zeit = v.stand
    ? new Date(v.stand).toLocaleString(aktuellesGebietsschema(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '-'
  return `${fuellen(tt(dashboardT.wetterStand), { ort: v.ort ?? '-', zeit })} · ${tt(dashboardT.wetterQuelle)}`
}

/** Warum es keine Vorhersage gibt, als Satz (Dispo, "Abrufen") */
export function grundText(grund: NonNullable<Vorhersage['grund']>, tt: (t: Text) => string): string {
  return tt({
    kein_ort: dashboardT.wetterKeinOrt, zu_weit_weg: dashboardT.wetterZuWeit, vergangen: dashboardT.wetterVergangen,
    nicht_erreichbar: dashboardT.wetterAusfall, keine_werte: dashboardT.wetterKeineWerte,
  }[grund])
}
