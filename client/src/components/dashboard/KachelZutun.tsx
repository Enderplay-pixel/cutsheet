/**
 * Kachel 2 "Zu tun" (Plan "CutSheet Seitenaufbau - Dashboard"): offene
 * Punkte und Radarmeldungen ohne Vergangenes, zusammengeführt in
 * lib/zutun.ts. Im Kopf die Zahl der Zeilen "sofort" und "bald", nie die
 * Gesamtzahl; was danach kommt, steht als eine Zeile mit Sprung in den Radar.
 * "Nichts offen" nur, wenn beide Quellen geantwortet haben (Q5).
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useT, aktuellesGebietsschema } from '@/lib/useT'
import { useProjectStore } from '@/store/useProjectStore'
import type { Lang } from '@/lib/i18n'
import { bereichFuer } from '@/lib/bereiche'
import { konfliktText } from '@/lib/texte/Konflikte'
import { punktText } from '@/lib/texte/OffenePunkte'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { zutunZeilen, FERN_NACH_TAGEN, type Meldung, type Punkt, type Zeile } from '@/lib/zutun'
import type { Gruppe } from '@/lib/dashboardSicht'
import { Kachel, Zeichen, gescheitert, useTelefon } from './Kachel'

export type ZutunDaten = { punkte: Punkt[]; radar: Meldung[] } | { fehler: true }

const SICHTBAR = 7

const tagMonat = (iso: string) => {
  const [j, m, t] = iso.slice(0, 10).split('-').map(Number)
  return new Date(j, m - 1, t).toLocaleDateString(aktuellesGebietsschema(), { day: '2-digit', month: '2-digit' })
}

function zeilenText(z: Zeile, lang: Lang): string {
  switch (z.art) {
    case 'punkt': return punktText(z.punkt, lang)
    case 'radar': return konfliktText(z.meldung, lang).titel
    case 'tag': {
      const t = z.code === 'ruhezeit'
        ? (z.n === 1 ? dashboardT.ruhezeitTagEins : dashboardT.ruhezeitTag)
        : (z.n === 1 ? dashboardT.arbeitszeitTagEins : dashboardT.arbeitszeitTag)
      return fuellen(t[lang], { tag: z.datum ? tagMonat(z.datum) : '', n: z.n })
    }
    case 'sammel': {
      const bereich = z.quelle === 'punkt'
        ? bereichFuer('film', z.pfad.split(/[/?]/)[0])?.text[lang] ?? z.code
        : konfliktText(z.erste as Meldung, lang).kategorie
      return fuellen(dashboardT.sammel[lang], { bereich, n: z.n })
    }
  }
}

export function KachelZutun({ zutun, heute, gruppe, eigeneNamen, stand, pid, fehler, onNochmal }: {
  zutun: ZutunDaten
  heute: string
  gruppe: Gruppe
  eigeneNamen?: string[]
  stand: string | null
  pid: number
  fehler: boolean
  onNochmal: () => void
}) {
  const tt = useT()
  const lang = useProjectStore(s => s.language) as Lang
  const [alle, setAlle] = useState(false)
  // Am Telefon fünf Zeilen, dann "Alle n anzeigen" (Plan, Kachel 2 "Mobil")
  const sichtbar = useTelefon() ? 5 : SICHTBAR
  const kaputt = fehler || gescheitert(zutun)
  const zu = (pfad: string) => `/projects/${pid}/${pfad}`

  if (kaputt) return <Kachel id="zutun" titel={tt(dashboardT.zutun)} fehler onNochmal={onNochmal} />

  const { punkte, radar } = zutun as Exclude<ZutunDaten, { fehler: true }>
  const { zeilen, fern } = zutunZeilen({ punkte, radar, heute, gruppe, eigeneNamen })
  const gezeigt = alle ? zeilen : zeilen.slice(0, sichtbar)
  const grenze = (() => {
    const [j, m, t] = heute.split('-').map(Number)
    return new Date(Date.UTC(j, m - 1, t + FERN_NACH_TAGEN)).toISOString().slice(0, 10)
  })()
  const zeit = stand ? new Date(stand).toLocaleTimeString(aktuellesGebietsschema(), { hour: '2-digit', minute: '2-digit' }) : ''

  return (
    <Kachel
      id="zutun"
      titel={tt(dashboardT.zutun)}
      rechts={zeilen.length > 0 ? <span className="text-[15px] font-semibold tabular-nums">{zeilen.length}</span> : undefined}
    >
      {zeilen.length === 0 && fern === 0 ? (
        <p className="mt-3 text-[14px] text-muted-foreground">{fuellen(tt(dashboardT.nichtsOffen), { zeit })}</p>
      ) : (
        <div className="mt-2">
          {(['sofort', 'bald'] as const).map(stufe => {
            const liste = gezeigt.filter(z => z.stufe === stufe)
            if (!liste.length) return null
            return (
              <div key={stufe} className="mt-2">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-muted-foreground">
                  <Zeichen stufe={stufe} />
                  <span className="-mt-px">{stufe === 'sofort' ? tt(dashboardT.gruppeSofort) : fuellen(tt(dashboardT.gruppeBald), { datum: tagMonat(grenze) })}</span>
                </div>
                <ul className="mt-1">
                  {liste.map((z, i) => (
                    <li key={i}>
                      <Link
                        to={zu(z.pfad)}
                        className="flex items-start gap-2.5 py-1.5 sm:py-1 min-h-11 sm:min-h-0 text-[14px] leading-snug hover:bg-foreground/[0.025] rounded-md -mx-1.5 px-1.5"
                      >
                        <Zeichen stufe={z.stufe} />
                        <span className="flex-1 min-w-0">{zeilenText(z, lang)}</span>
                        {z.datum && <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">{tagMonat(z.datum)}</span>}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
          {!alle && zeilen.length > sichtbar && (
            <button
              type="button"
              className="mt-2 text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground min-h-11 sm:min-h-0"
              onClick={() => setAlle(true)}
            >
              {fuellen(tt(dashboardT.alleAnzeigen), { n: zeilen.length })}
            </button>
          )}
          {fern > 0 && (
            <Link
              to={zu('konfliktradar')}
              className="mt-2 flex items-start gap-2.5 py-1 min-h-11 sm:min-h-0 text-[13px] text-muted-foreground hover:text-foreground"
            >
              <Zeichen stufe="fern" />
              <span>{fern === 1 ? tt(dashboardT.weitereEins) : fuellen(tt(dashboardT.weitere), { n: fern })}</span>
            </Link>
          )}
        </div>
      )}
    </Kachel>
  )
}
