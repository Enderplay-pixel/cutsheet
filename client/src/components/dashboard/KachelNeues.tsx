/**
 * Kachel 10 "Neues" (Plan "CutSheet Seitenaufbau - Dashboard"): Was in den
 * letzten sieben Tagen Wichtiges dazugekommen ist, ohne eigene Handlungen, wo
 * die Tabelle die Person kennt. Der Server liefert höchstens sechs Zeilen als
 * Art und Werte (nicht aus dem Protokoll: Dessen Einträge sind Rohwerte); den
 * Satz baut diese Kachel in drei Sprachen. Ohne Zeilen gibt es die Kachel
 * nicht (FilmDashboard).
 */
import type { ReactNode } from 'react'
import { useT, aktuellesGebietsschema } from '@/lib/useT'
import { FARBE } from '@/lib/texte/Fassungen'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { Kachel, Zeilen, gescheitert, type Zeile } from './Kachel'

type NeuZeile = { art: string; pfad: string; zeit: string; werte: Record<string, any> }
export type NeuesDaten = NeuZeile[] | { fehler: true }

/** Am Telefon vier Zeilen, dann "Alle n anzeigen" (Plan, Kachel 10 "Mobil") */
const TELEFON = 4

export function KachelNeues({ neues, pid, fehler, onNochmal }: {
  neues: NeuesDaten
  pid: number
  fehler: boolean
  onNochmal: () => void
}) {
  const tt = useT()
  const kaputt = fehler || gescheitert(neues)
  if (kaputt) return <Kachel id="neues" titel={tt(dashboardT.neues)} fehler onNochmal={onNochmal} />

  const text = (z: NeuZeile): ReactNode => {
    const w = z.werte ?? {}
    switch (z.art) {
      case 'fassung': {
        const farbe = FARBE[w.farbe] ? tt(FARBE[w.farbe].name) : String(w.farbe ?? '')
        return Number(w.szenen) === 1 ? fuellen(tt(dashboardT.neueFassungEins), { farbe }) : fuellen(tt(dashboardT.neueFassung), { farbe, n: Number(w.szenen) || 0 })
      }
      case 'plan': return fuellen(tt(dashboardT.planGesichert), { name: w.name ?? '' })
      case 'agentur': return fuellen(tt(dashboardT.agenturAntwort), { name: w.name ?? '' })
      case 'abnahme': {
        // Die Route nennt den Text des Kunden, wenn er einen schrieb, sonst den Stand
        const stand = w.stand === 'abgenommen' ? tt(dashboardT.abnahmeAbgenommen)
          : w.stand === 'nachbesserung' ? tt(dashboardT.abnahmeNachbesserung) : String(w.stand ?? '')
        return <span className="block truncate">{fuellen(tt(dashboardT.abnahmeEntschieden), { fassung: w.fassung ?? '', stand })}</span>
      }
      case 'vertrag': return fuellen(tt(w.stand === 'abgelehnt' ? dashboardT.vertragAbgelehnt : dashboardT.vertragBestaetigt), { name: w.name ?? '' })
      case 'kommentare': return Number(w.n) === 1 ? fuellen(tt(dashboardT.kommentareEins), { nr: w.nr ?? '' }) : fuellen(tt(dashboardT.kommentare), { n: Number(w.n) || 0, nr: w.nr ?? '' })
      case 'schnitt': return fuellen(tt(dashboardT.neuerSchnitt), { name: w.name || (w.version ? `v${w.version}` : '') })
      default: return null
    }
  }
  const datum = (zeit: string) => new Date(zeit).toLocaleDateString(aktuellesGebietsschema(), { weekday: 'short', day: '2-digit', month: '2-digit' })

  const zeilen: Zeile[] = (neues as NeuZeile[])
    .map((z, i) => ({ key: `${z.art}-${i}`, zu: z.pfad, text: text(z), wert: datum(z.zeit) }))
    .filter(z => z.text !== null)

  return (
    <Kachel id="neues" titel={tt(dashboardT.neues)}>
      <Zeilen zeilen={zeilen} pid={pid} telefon={zeilen.slice(0, TELEFON).map(z => z.key)} />
    </Kachel>
  )
}
