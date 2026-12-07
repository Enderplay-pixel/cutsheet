/**
 * Kachel 3 "Stand des Drehs" (Plan "CutSheet Seitenaufbau - Dashboard"):
 * Schaffen wir den Film in den Tagen, die wir haben? Alle Zahlen kommen aus
 * `server/src/lib/drehstand.ts` (Z1 bis Z11), hier wird nur gezeigt.
 *
 * Ein Balken Seiten, darunter nötig gegen bisher, ob die Tage reichen,
 * gestern gegen den festgehaltenen Plan, Szenen, Drehtage, liegen gebliebene
 * und nicht eingeplante Szenen, Filmlänge und Setups. In Post und Abschluss
 * ohne Tempo: Seiten, Tage, Filmlänge und was nicht abgedreht ist.
 */
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { eighthsToString, zahlText } from '@/lib/utils'
import { zeitText } from '@/lib/vorstopp'
import { useT } from '@/lib/useT'
import type { Lang } from '@/lib/i18n'
import type { Phase } from '@/lib/dashboardSicht'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { Balken, Kachel, Zeilen, gescheitert, type Zeile } from './Kachel'

type Stand = {
  drehtage: { haupt: number }
  gedrehteTage: { haupt: number }
  seiten: { gesamt: number; gedreht: number; rest: number }
  gedrehteSzenen: number
  szenen: number
  tempo: { jeTag: number | null; berichte: number }
  noetig: { rest: number; tage: number; jeTag: number | null }
  reichen: { noetig: number; da: number; differenz: number } | null
  nichtEingeplant: number[]
  liegen_nummern: string[]
  planGegenIst: {
    gestern: { shoot_day_id: number; geplant: number; gedreht: number; differenz: number } | null
    aufgelaufen: { differenz: number; tage: number }
  }
  filmlaenge: { sekunden: number; geschaetzt: boolean; ziel: number | null; mitFilmzeit: number; tage: number }
  setups: { schnitt: number | null; gestern: number | null }
  /** der letzte gedrehte Tag (Z9, Z11) */
  gestern_tag: { id: number } | null
}
export type DrehstandDaten = Stand | { fehler: true }

/** Liegen geblieben: höchstens fünf Nummern, dann "+n" (Plan, Kachel 3) */
const NUMMERN = 5

export function KachelDrehstand({ drehstand, phase, pid, darfSchreiben, fehler, onNochmal }: {
  drehstand: DrehstandDaten
  phase: Phase
  pid: number
  darfSchreiben: boolean
  fehler: boolean
  onNochmal: () => void
}) {
  const tt = useT()
  const kaputt = fehler || gescheitert(drehstand)
  if (kaputt) return <Kachel id="drehstand" titel={tt(dashboardT.drehstand)} fehler onNochmal={onNochmal} />

  const s = drehstand as Stand
  const imDreh = phase === 'dreh'
  const anzahl = (n: number, mehr: Record<Lang, string>, eins: Record<Lang, string>, werte: Record<string, string | number> = {}) =>
    fuellen(tt(n === 1 ? eins : mehr), { n, ...werte })
  // Vorzeichen als Wort: gedreht minus geplant, < 0 heißt hinten (Z9)
  const abweichung = (d: number) =>
    d > 0 ? fuellen(tt(dashboardT.voraus), { n: eighthsToString(d) })
      : d < 0 ? fuellen(tt(dashboardT.hinten), { n: eighthsToString(-d) })
        : tt(dashboardT.imPlan)
  const offen = s.szenen - s.gedrehteSzenen

  const zeilen: Zeile[] = []
  if (imDreh) {
    // Z5: aufgerundet aufs Achtel, damit "nötig" nie zu wenig sagt
    if (s.noetig.jeTag !== null) {
      const noetig = eighthsToString(Math.ceil(s.noetig.jeTag))
      zeilen.push({
        key: 'noetig', zu: 'drehplan',
        text: s.tempo.jeTag !== null
          ? fuellen(tt(dashboardT.noetig), { a: noetig, b: eighthsToString(Math.round(s.tempo.jeTag)) })
          : fuellen(tt(dashboardT.noetigOhne), { a: noetig }),
      })
    } else if (offen > 0) {
      zeilen.push({ key: 'noetig', zu: 'drehplan', text: anzahl(offen, dashboardT.keinTagMehr, dashboardT.keinTagMehrEins) })
    }
    // Z6, erst ab drei Berichten
    if (s.reichen) {
      const d = s.reichen.differenz
      zeilen.push({
        key: 'reichen', zu: 'drehplan',
        text: d === 0 ? tt(dashboardT.reicht)
          : d > 0 ? anzahl(d, dashboardT.luft, dashboardT.luftEins)
            : anzahl(-d, dashboardT.fehlen, dashboardT.fehlenEins),
      })
    }
    // Z9: der letzte gedrehte Tag gegen seinen festgehaltenen Plan
    const g = s.planGegenIst.gestern
    if (g) {
      zeilen.push({
        // Mit dem Tag: der Bericht öffnet genau ihn (AP DA9)
        key: 'gestern', zu: `tagesbericht?tag=${g.shoot_day_id}`,
        text: <>{fuellen(tt(dashboardT.gestern), { a: eighthsToString(g.geplant), b: eighthsToString(g.gedreht) })} · {abweichung(g.differenz)}</>,
      })
    }
    // Aufgelaufen erst ab zwei Tagen, bei einem sagt "Gestern" dasselbe
    const a = s.planGegenIst.aufgelaufen
    if (a.tage > 1) zeilen.push({ key: 'aufgelaufen', zu: 'tagesbericht', text: fuellen(tt(dashboardT.aufgelaufen), { n: abweichung(a.differenz), t: a.tage }) })
    zeilen.push({ key: 'szenen', zu: 'drehbuch', text: fuellen(tt(dashboardT.szenenAbgedreht), { a: s.gedrehteSzenen, b: s.szenen }) })
  }
  zeilen.push({ key: 'tage', zu: 'drehplan', text: fuellen(tt(dashboardT.tageGedreht), { a: s.gedrehteTage.haupt, b: s.drehtage.haupt }) })
  if (imDreh && s.liegen_nummern.length > 0) {
    const mehr = s.liegen_nummern.length - NUMMERN
    zeilen.push({
      key: 'liegen', zu: 'drehplan',
      text: fuellen(tt(dashboardT.liegen), { nummern: s.liegen_nummern.slice(0, NUMMERN).join(', ') + (mehr > 0 ? ` +${mehr}` : '') }),
    })
  }
  if (imDreh && s.nichtEingeplant.length > 0) {
    zeilen.push({ key: 'nichtGeplant', zu: 'staebchenplan', text: anzahl(s.nichtEingeplant.length, dashboardT.nichtGeplant, dashboardT.nichtGeplantEins) })
  }
  // Z10: gedrehte Filmzeit plus Vorstopp des Rests
  const f = s.filmlaenge
  if (f.sekunden > 0) {
    const laenge = f.ziel ? fuellen(tt(dashboardT.filmdauer), { a: zeitText(f.sekunden), b: zeitText(f.ziel) }) : fuellen(tt(dashboardT.filmdauerOhne), { a: zeitText(f.sekunden) })
    const herkunft = f.mitFilmzeit > 0 ? fuellen(tt(dashboardT.ausTagen), { a: f.mitFilmzeit, b: f.tage }) : f.geschaetzt ? tt(dashboardT.geschaetzt) : null
    zeilen.push({ key: 'laenge', zu: 'tagesbericht', text: <>{laenge}{herkunft && <span className="text-muted-foreground"> · {herkunft}</span>}</> })
  }
  // Z11
  if (imDreh && s.setups.schnitt !== null) {
    const schnitt = zahlText(s.setups.schnitt, 1)
    zeilen.push({
      key: 'setups', zu: s.setups.gestern !== null && s.gestern_tag ? `tagesbericht?tag=${s.gestern_tag.id}` : 'tagesbericht',
      text: s.setups.gestern !== null ? fuellen(tt(dashboardT.setups), { a: s.setups.gestern, b: schnitt }) : fuellen(tt(dashboardT.setupsSchnitt), { b: schnitt }),
    })
  }
  if (!imDreh && offen > 0) zeilen.push({ key: 'offen', zu: 'drehbuch', text: anzahl(offen, dashboardT.keinTagMehr, dashboardT.keinTagMehrEins) })

  const seiten = s.seiten
  return (
    <Kachel id="drehstand" titel={tt(dashboardT.drehstand)}>
      {seiten.gesamt > 0 && (
        <Link to={`/projects/${pid}/drehbuch`} className="mt-3 block min-h-11 sm:min-h-0 rounded-md -mx-1.5 px-1.5 py-1 hover:bg-foreground/[0.025]">
          <span className="block text-[14px] tabular-nums">
            {fuellen(tt(dashboardT.seitenVon), { a: eighthsToString(seiten.gedreht), b: eighthsToString(seiten.gesamt) })}
          </span>
          <Balken anteil={seiten.gedreht / seiten.gesamt} className="mt-1.5 h-2" />
        </Link>
      )}
      {/* Am Telefon: Balken und vier Zeilen (Plan, Kachel 3 "Mobil") */}
      <Zeilen zeilen={zeilen} pid={pid} telefon={['noetig', 'reichen', 'gestern', 'nichtGeplant']} />
      {/* Dreh ohne Tagesbericht: kein Tempo, also keine Aussage über die Tage */}
      {imDreh && s.tempo.berichte === 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-[14px] text-muted-foreground">{tt(dashboardT.ersterBericht)}</p>
          {darfSchreiben && (
            <Button variant="outline" size="sm" className="h-11 sm:h-8" asChild>
              <Link to={`/projects/${pid}/tagesbericht`}>{tt(dashboardT.bericht)}</Link>
            </Button>
          )}
        </div>
      )}
    </Kachel>
  )
}
