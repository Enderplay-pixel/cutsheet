/**
 * Kachel 5 "Die nächsten Tage" (Plan "CutSheet Seitenaufbau - Dashboard"):
 * die drei nächsten aktiven Tage nach dem Tag der Kachel 1, alle Units. Eine
 * Zeile je Tag: Datum, Drehtag, Umfang, Motive, INT/EXT und Nacht, Stand der
 * Dispo, Meldungen des Radars. Nie "verschickt": Das behauptet mehr, als ohne
 * Mailserver geschieht.
 */
import { Link } from 'react-router-dom'
import { eighthsToString } from '@/lib/utils'
import { useT } from '@/lib/useT'
import { useProjectStore } from '@/store/useProjectStore'
import type { Lang } from '@/lib/i18n'
import { tagName } from '@/lib/texte/Konflikte'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { Kachel, gescheitert, kurzDatum } from './Kachel'

type VorschauTag = {
  id: number; nr: number; datum: string
  unit: { kuerzel: string | null; name: string | null; farbe: string | null; haupt: boolean }
  szenen: number; achtel: number; motive: string[]; innen: number; aussen: number; nacht: boolean
  dispo: { id: number; personen: number; bestaetigt: number } | null
  radar: { error: number; warning: number; info: number }
}
export type VorschauDaten = VorschauTag[] | { fehler: true }

export function KachelVorschau({ vorschau, pid, fehler, onNochmal }: {
  vorschau: VorschauDaten
  pid: number
  fehler: boolean
  onNochmal: () => void
}) {
  const tt = useT()
  const lang = useProjectStore(s => s.language) as Lang
  const kaputt = fehler || gescheitert(vorschau)
  const tage = kaputt ? [] : (vorschau as VorschauTag[])
  const anzahl = (n: number, mehr: Record<Lang, string>, eins: Record<Lang, string>) => (n === 1 ? tt(eins) : fuellen(tt(mehr), { n }))

  return (
    <Kachel id="vorschau" titel={tt(dashboardT.vorschau)} fehler={kaputt} onNochmal={onNochmal}>
      {tage.length === 0 ? (
        <p className="mt-3 text-[14px] text-muted-foreground">{tt(dashboardT.keinWeiterer)}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border/60">
          {tage.map(t => {
            const art = [t.innen > 0 && t.aussen > 0 ? 'INT/EXT' : t.aussen > 0 ? 'EXT' : t.innen > 0 ? 'INT' : '', t.nacht ? tt(dashboardT.nacht) : '']
              .filter(Boolean).join(' ')
            const dispo = !t.dispo ? tt(dashboardT.dispoKeine)
              : t.dispo.personen > 0 ? fuellen(tt(dashboardT.dispoBestaetigt), { a: t.dispo.bestaetigt, b: t.dispo.personen })
                : tt(dashboardT.dispoAngelegt)
            return (
              <li key={t.id}>
                <Link to={`/projects/${pid}/tagesdispo/${t.id}`} className="block py-2.5 text-[14px] leading-snug hover:bg-foreground/[0.025] rounded-md -mx-1.5 px-1.5">
                  <span className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-semibold">{kurzDatum(t.datum)}</span>
                    <span aria-hidden>·</span>
                    <span>{tagName({ nr: t.nr, unit: t.unit.haupt ? null : (t.unit.kuerzel ?? t.unit.name) }, lang)}</span>
                    <span aria-hidden>·</span>
                    <span>{anzahl(t.szenen, dashboardT.szenen, dashboardT.szenenEins)}, {eighthsToString(t.achtel)}</span>
                  </span>
                  <span className="flex flex-wrap items-baseline gap-x-1.5 text-muted-foreground text-[13px]">
                    {[
                      t.motive.length > 0 ? <span key="m">{t.motive.join(', ')}</span> : null,
                      art ? <span key="a">{art}</span> : null,
                      <span key="d">{dispo}</span>,
                      t.radar.error > 0 ? <span key="f" className="text-danger">{anzahl(t.radar.error, dashboardT.fehlerN, dashboardT.fehlerEins)}</span> : null,
                      t.radar.warning > 0 ? <span key="w" className="text-warning">{anzahl(t.radar.warning, dashboardT.warnungenN, dashboardT.warnungenEins)}</span> : null,
                    ].filter(Boolean).flatMap((teil, i) => (i === 0 ? [teil] : [<span key={`t${i}`} aria-hidden>·</span>, teil]))}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Kachel>
  )
}
