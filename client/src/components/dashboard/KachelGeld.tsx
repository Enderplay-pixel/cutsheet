/**
 * Kachel 8 "Geld" (Plan "CutSheet Seitenaufbau - Dashboard"): Wo enden wir,
 * und was hat gestern gekostet? Nur für die Produktion: eigene Route
 * `dashboard/geld` (403 für alle anderen), die Seite fragt sie nur mit
 * Gagenrecht an. Prozente rechnet der Server abgerundet, 100 nur ohne Lücke.
 *
 * Eigene Abfrage `['dashboard', pid, 'geld']`: Sie hängt unter demselben
 * Schlüssel wie die Seite und wird mit ihr nach jedem Schreiben verworfen.
 */
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { formatCurrency, kalenderwoche } from '@/lib/utils'
import { useT } from '@/lib/useT'
import { useProjectStore } from '@/store/useProjectStore'
import type { Lang } from '@/lib/i18n'
import { tagName } from '@/lib/texte/Konflikte'
import type { Phase } from '@/lib/dashboardSicht'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { KOSTENART_TEXT, kalkT } from '@/lib/texte/Kalkulation'
import { Kachel, KachelLaedt, Zeilen, datumText, type Zeile } from './Kachel'

type Geld = {
  kalkulation: boolean
  endstand_cents: number
  abweichung_cents: number
  ueberschreitungen: { gruppe: string; name: string; abweichung_cents: number }[]
  reserve_cents: number | null
  ist_prozent: number | null
  dreh_prozent: number | null
  finanzierung: {
    zugesagt_cents: number; herstellungskosten_cents: number; luecke_cents: number
    ueberfaellig: { id: number; amount_cents: number; due_on: string }[]
    naechste_rate: { amount_cents: number; due_on: string } | null
  }
  unterdeckung_ab: string | null
  gestern: null | {
    tag: { id: number; nr: number; datum: string; unit: string | null }
    ueberstunden: number; zuschlaege_cents: number; aufgelaufen_cents: number
  }
}

export function KachelGeld({ pid, phase }: { pid: number; phase: Phase }) {
  const tt = useT()
  const lang = useProjectStore(s => s.language) as Lang
  const abfrage = useQuery({
    queryKey: ['dashboard', pid, 'geld'],
    queryFn: () => api.dashboardGeld(pid) as Promise<Geld>,
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  })
  const g = abfrage.data

  if (abfrage.isError) {
    return <Kachel id="geld" titel={tt(dashboardT.geld)} fehler onNochmal={() => { void abfrage.refetch() }} />
  }
  if (!g) return <KachelLaedt zeilen={5} />
  if (!g.kalkulation) {
    return (
      <Kachel id="geld" titel={tt(dashboardT.geld)}>
        <p className="mt-3 text-[14px] text-muted-foreground">{tt(dashboardT.keineKalkulation)}</p>
        <Button variant="outline" size="sm" className="mt-3 h-11 sm:h-8" asChild>
          <Link to={`/projects/${pid}/budget`}>{tt(dashboardT.kalkulationAnlegen)}</Link>
        </Button>
      </Kachel>
    )
  }

  // Abweichung mit Wort und Vorzeichen; positiv heißt über der Kalkulation
  const abweichung = (c: number) =>
    c > 0 ? fuellen(tt(dashboardT.ueberKalkulation), { n: `+${formatCurrency(c)}` })
      : c < 0 ? fuellen(tt(dashboardT.unterKalkulation), { n: `-${formatCurrency(-c)}` })
        : formatCurrency(0)
  const f = g.finanzierung
  // FFA-Kostenarten kommen vom Server deutsch ("5 Ausstattung und Technik"),
  // übersetzt wie im Kostenstand; eigene Kategorien bleiben, wie sie heißen
  const kostenart = (u: Geld['ueberschreitungen'][number]) =>
    u.gruppe === 'ohne' ? tt(kalkT.ohneKostenart)
      : KOSTENART_TEXT[Number(u.gruppe)] && u.name.startsWith(`${u.gruppe} `) ? `${u.gruppe} ${tt(KOSTENART_TEXT[Number(u.gruppe)])}`
        : u.name
  const zeilen: Zeile[] = [
    { key: 'endstand', zu: 'kostenstand', text: tt(dashboardT.endstand), wert: formatCurrency(g.endstand_cents) },
    { key: 'abweichung', zu: 'kostenstand', text: tt(dashboardT.abweichung), wert: abweichung(g.abweichung_cents) },
    ...g.ueberschreitungen.map(u => ({
      key: `ueber-${u.gruppe}`, zu: 'kostenstand',
      text: fuellen(tt(dashboardT.ueberschritten), { name: kostenart(u), n: formatCurrency(u.abweichung_cents) }),
    })),
  ]
  // Nur im FFA-Schema gibt es eine Überschreitungsreserve
  if (g.reserve_cents !== null) {
    zeilen.push({ key: 'reserve', zu: 'kostenstand', text: fuellen(tt(dashboardT.reserve), { reserve: formatCurrency(g.reserve_cents), abweichung: abweichung(g.abweichung_cents) }) })
  }
  if (g.ist_prozent !== null && g.dreh_prozent !== null) {
    zeilen.push({ key: 'istDreh', zu: 'kostenstand', text: fuellen(tt(dashboardT.istDreh), { a: g.ist_prozent, b: g.dreh_prozent }) })
  }
  if (f.herstellungskosten_cents > 0) {
    zeilen.push({
      key: 'finanzierung', zu: 'budget',
      text: [fuellen(tt(dashboardT.zugesagt), { n: formatCurrency(f.zugesagt_cents) }), f.luecke_cents > 0 ? fuellen(tt(dashboardT.luecke), { n: formatCurrency(f.luecke_cents) }) : null]
        .filter(Boolean).join(' · '),
    })
  }
  if (f.ueberfaellig.length > 0 || f.naechste_rate) {
    const n = f.ueberfaellig.length
    zeilen.push({
      key: 'raten', zu: 'budget',
      text: [
        n > 0 ? (n === 1 ? tt(dashboardT.ratenUeberfaelligEins) : fuellen(tt(dashboardT.ratenUeberfaellig), { n })) : null,
        f.naechste_rate ? fuellen(tt(dashboardT.rate), { betrag: formatCurrency(f.naechste_rate.amount_cents), datum: datumText(f.naechste_rate.due_on) }) : null,
      ].filter(Boolean).join(' · '),
    })
  }
  if (g.unterdeckung_ab) {
    zeilen.push({ key: 'unterdeckung', zu: 'cashflow', text: fuellen(tt(dashboardT.unterdeckung), { kw: kalenderwoche(g.unterdeckung_ab) }) })
  }
  // Der letzte gedrehte Tag mit Stundenzetteln; Zuschläge nach der Regel der
  // Stammdaten. "Gestern" nur im Dreh: In der Post läge der Tag Wochen zurück
  // (768 am 06.12.2026: Drehtag 20 vom 21.10.), aufgelaufen gilt weiter.
  if (g.gestern) {
    const h = g.gestern
    const tag = tagName({ nr: h.tag.nr, unit: h.tag.unit }, lang)
    const bisher = <>{fuellen(tt(dashboardT.zuschlaegeBisher), { betrag: formatCurrency(h.aufgelaufen_cents) })} · {tt(dashboardT.nachRegel)}</>
    zeilen.push({
      // Mit dem Tag: die Stundenzettel öffnen genau ihn (AP DA9)
      key: 'gestern', zu: `timesheets?tag=${h.tag.id}`,
      text: phase === 'dreh' ? (
        <>
          {fuellen(tt(h.ueberstunden === 1 ? dashboardT.gesternKostenEins : dashboardT.gesternKosten), { tag, n: h.ueberstunden, betrag: formatCurrency(h.zuschlaege_cents) })}
          <span className="block text-[12px] text-muted-foreground">{bisher}</span>
        </>
      ) : bisher,
    })
  }

  return (
    <Kachel id="geld" titel={tt(dashboardT.geld)}>
      {/* Am Telefon Endstand, Abweichung, Lücke und gestern (Plan, Kachel 8 "Mobil") */}
      <Zeilen zeilen={zeilen} pid={pid} telefon={['endstand', 'abweichung', ...(f.luecke_cents > 0 ? ['finanzierung'] : []), 'gestern']} />
    </Kachel>
  )
}
