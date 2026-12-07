/**
 * Kachel 4 "Vorbereitung" (Plan "CutSheet Seitenaufbau - Dashboard"): Was
 * fehlt bis zum ersten Drehtag? Gezählt aus den Seiten, nicht von Hand
 * abgehakt (server/src/routes/dashboard.ts). Je Zeile ein Balken und "a von
 * b"; fertige Zeilen rutschen nach unten und werden leise. Die drei
 * Geldzeilen schickt der Server nur der Produktion.
 */
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/useT'
import type { Lang } from '@/lib/i18n'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { Kachel, Zeilen, gescheitert, type Zeile } from './Kachel'

type VorbereitungsZeile = { code: string; a: number; b: number; prozent?: number | null; pfad: string }
export type VorbereitungDaten = { zeilen: VorbereitungsZeile[] } | { fehler: true }

const TITEL: Record<string, Record<Lang, string>> = {
  szenen_im_plan: dashboardT.szenenImPlan,
  rollen_besetzt: dashboardT.rollenBesetzt,
  motive_adresse: dashboardT.motiveAdresse,
  genehmigungen: dashboardT.genehmigungen,
  vorstopp: dashboardT.vorstoppZeile,
  dispo_tag1: dashboardT.dispoTag1,
  vertraege: dashboardT.vertraegeZeile,
  versicherung: dashboardT.versicherungZeile,
  finanzierung: dashboardT.finanzierungZeile,
}

export function KachelVorbereitung({ vorbereitung, pid, fehler, onNochmal }: {
  vorbereitung: VorbereitungDaten
  pid: number
  fehler: boolean
  onNochmal: () => void
}) {
  const tt = useT()
  const kaputt = fehler || gescheitert(vorbereitung)
  if (kaputt) return <Kachel id="vorbereitung" titel={tt(dashboardT.vorbereitung)} fehler onNochmal={onNochmal} />

  const roh = (vorbereitung as { zeilen: VorbereitungsZeile[] }).zeilen.filter(z => TITEL[z.code])
  // Ohne Szenen ist alles andere verfrüht: ein Schritt, nicht neun leere Zeilen
  if (!roh.some(z => z.code === 'szenen_im_plan')) {
    return (
      <Kachel id="vorbereitung" titel={tt(dashboardT.vorbereitung)}>
        <p className="mt-3 text-[14px] text-muted-foreground">{tt(dashboardT.beginneDrehbuch)}</p>
        <Button variant="outline" size="sm" className="mt-3 h-11 sm:h-8" asChild>
          <Link to={`/projects/${pid}/drehbuch`}>{tt(dashboardT.drehbuchOeffnen)}</Link>
        </Button>
      </Kachel>
    )
  }

  const fertig = (z: VorbereitungsZeile) => z.a >= z.b
  const zeilen: Zeile[] = [...roh.filter(z => !fertig(z)), ...roh.filter(fertig)].map(z => ({
    key: z.code,
    zu: z.pfad,
    text: tt(TITEL[z.code]),
    // Die Finanzierung in Prozent, abgerundet und nie 100 neben einer Lücke
    // (der Server rechnet das, Mangel M4); Dispo für Tag 1 als ja oder nein
    wert: z.code === 'finanzierung' ? fuellen(tt(dashboardT.prozent), { n: z.prozent ?? 0 })
      : z.code === 'dispo_tag1' ? tt(z.a > 0 ? dashboardT.ja : dashboardT.nein)
        : fuellen(tt(dashboardT.aVonB), { a: z.a, b: z.b }),
    anteil: z.b > 0 ? z.a / z.b : 0,
    leise: fertig(z),
  }))

  return (
    <Kachel id="vorbereitung" titel={tt(dashboardT.vorbereitung)}>
      {/* Am Telefon alle Zeilen (Plan, Kachel 4 "Mobil") */}
      <Zeilen zeilen={zeilen} pid={pid} telefon={zeilen.map(z => z.key)} />
    </Kachel>
  )
}
