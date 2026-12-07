/**
 * Kachel 1 "Der Tag" (Plan "CutSheet Seitenaufbau - Dashboard"): alle
 * aktiven Tage mit dem frühesten Datum ab heute, je Unit ein Abschnitt.
 * Reihenfolge: deine Zeiten, Call mit Klappe und Schluss, Ort mit Karte,
 * Wetter und Sonne, Szenen, Summe, Neu und Letzter Tag, Bestätigt und Da.
 * Keine Gagen; Krankenhaus und Parken zugeklappt.
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { MapPin } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { eighthsToString, cn } from '@/lib/utils'
import { useT } from '@/lib/useT'
import { useProjectStore } from '@/store/useProjectStore'
import { tagName } from '@/lib/texte/Konflikte'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import type { Phase } from '@/lib/dashboardSicht'
import { useVorhersage, vorhersageZeile, standZeile } from '@/lib/wetter'
import { Kachel, gescheitert, kurzDatum, tageBis, uhrzeit, useTelefon } from './Kachel'

type Unit = { id: number | null; kuerzel: string | null; name: string | null; farbe: string | null; haupt: boolean }
type Eigene = { art: string; call: unknown; abholung: unknown; maske: unknown; kostuem: unknown; am_set: unknown; schluss: unknown; bestaetigt: boolean }
type Einheit = {
  id: number; nr: number; datum: string; abgedreht: boolean; unit: Unit
  dispo: null | {
    id: number; call: unknown; klappe: unknown; schluss: unknown
    wetter: { lage: string | null; min: string | null; max: string | null } | null
    krankenhaus: { name: string | null; adresse: string | null } | null
    parken: string | null
    personen: number; bestaetigt: number; darsteller: number; da: number | null
  }
  motiv: { id: number; name: string; adresse: string | null; ort: string | null; plz: string | null } | null
  sonne: { auf: string | null; unter: string | null } | null
  szenen: { id: number; nummer: string; int_ext: string | null; tageszeit: string | null; titel: string | null; achtel: number; stand: string }[]
  achtel: number
  cover_sets: { id: number; nummer: string }[]
  meine: Eigene[]
  radar: { error: number; warning: number; info: number }
}
/** Der jüngste Muster-Link eines Tages bis heute (AP DA9, E7) */
type Muster = { url: string; tag: { id: number; nr: number; datum: string; unit: Unit } }
export type TagDaten = { datum: string | null; tage: Einheit[]; neu: { name: string }[]; letzter: { name: string }[]; muster?: Muster | null } | { fehler: true }
type Drehtage = { haupt: number; weitere: { unit_id: number | null; anzahl: number }[] }

const SZENEN_SICHTBAR = 7
/** Am Telefon drei Szenen, dann "+n" (Plan, Kachel 1 "Mobil") */
const SZENEN_TELEFON = 3

export function KachelTag({ tag, heute, phase, drehtage, pid, darfSchreiben, fehler, onNochmal }: {
  tag: TagDaten
  heute: string
  phase: Phase
  drehtage: Drehtage
  pid: number
  darfSchreiben: boolean
  fehler: boolean
  onNochmal: () => void
}) {
  const tt = useT()
  const lang = useProjectStore(s => s.language)
  const zu = (pfad: string) => `/projects/${pid}/${pfad}`
  const kaputt = fehler || gescheitert(tag)
  const daten = kaputt ? null : (tag as Exclude<TagDaten, { fehler: true }>)

  if (!daten || !daten.datum) {
    return (
      <Kachel id="tag" titel={tt(dashboardT.tag)} fehler={kaputt} onNochmal={onNochmal}>
        <p className="mt-3 text-[15px] text-muted-foreground">{tt(dashboardT.keinDrehtag)}</p>
        {darfSchreiben && (
          <Button variant="outline" className="mt-4 h-11 sm:h-9" asChild>
            <Link to={zu('drehplan')}>{tt(dashboardT.drehplanAnlegen)}</Link>
          </Button>
        )}
      </Kachel>
    )
  }

  const n = tageBis(heute, daten.datum)
  const wann = phase === 'vorbereitung'
    ? (n === 1 ? tt(dashboardT.drehbeginnEins) : fuellen(tt(dashboardT.drehbeginn), { n }))
    : n === 0 ? tt(dashboardT.heute) : n === 1 ? tt(dashboardT.morgen) : fuellen(tt(dashboardT.inTagen), { n })
  const gesamt = (u: Unit) => u.haupt ? drehtage.haupt : drehtage.weitere.find(w => w.unit_id === u.id)?.anzahl ?? 0
  const tagVon = (e: Einheit) => fuellen(tt(dashboardT.tagVon), {
    tag: tagName({ nr: e.nr, unit: e.unit.haupt ? null : (e.unit.kuerzel ?? e.unit.name) }, lang),
    n: gesamt(e.unit),
  })
  const einzig = daten.tage.length === 1 ? daten.tage[0] : null

  return (
    <Kachel
      id="tag"
      titel={<>{wann}{einzig && <span className="text-muted-foreground font-normal"> · {tagVon(einzig)}</span>}</>}
      rechts={<span className="text-[13px] text-muted-foreground shrink-0">{kurzDatum(daten.datum)}</span>}
    >
      <div className="mt-3 space-y-5">
        {daten.tage.map((e, i) => (
          <Abschnitt key={e.id} e={e} titel={einzig ? null : tagVon(e)} heute={heute} pid={pid} darfSchreiben={darfSchreiben}
            muster={i === 0 ? daten.muster ?? null : null} />
        ))}
        {(daten.neu.length > 0 || daten.letzter.length > 0) && (
          <div className="text-[13px] space-y-0.5">
            {daten.neu.length > 0 && <p>{fuellen(tt(dashboardT.neuAmSet), { namen: daten.neu.map(x => x.name).join(', ') })}</p>}
            {daten.letzter.length > 0 && <p>{fuellen(tt(dashboardT.letzterTag), { namen: daten.letzter.map(x => x.name).join(', ') })}</p>}
          </div>
        )}
      </div>
    </Kachel>
  )
}

function Abschnitt({ e, titel, heute, pid, darfSchreiben, muster }: {
  e: Einheit; titel: string | null; heute: string; pid: number; darfSchreiben: boolean; muster: Muster | null
}) {
  const tt = useT()
  const lang = useProjectStore(s => s.language)
  const [alle, setAlle] = useState(false)
  const klein = useTelefon()
  const grenze = klein ? SZENEN_TELEFON : SZENEN_SICHTBAR
  const zu = (pfad: string) => `/projects/${pid}/${pfad}`
  const d = e.dispo
  const istHeute = e.datum === heute
  const zeiten = (paare: [Record<'de' | 'en' | 'fr', string>, unknown][]) =>
    paare.map(([text, wert]) => (uhrzeit(wert) ? `${tt(text)} ${uhrzeit(wert)}` : null)).filter(Boolean).join(' · ')
  const ort = e.motiv ? [e.motiv.adresse, [e.motiv.plz, e.motiv.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ') : ''
  // Was in der Dispo steht, gewinnt; sonst die Vorhersage mit Ort, Stand und
  // Quelle (AP DA10). Ohne Ort und vor dem zehnten Tag: nichts
  const vorhersage = useVorhersage(e.id, !d?.wetter).data
  const wetter = d?.wetter
    ? [d.wetter.lage, d.wetter.min && d.wetter.max ? fuellen(tt(dashboardT.temperatur), { min: d.wetter.min, max: d.wetter.max }) : d.wetter.max || d.wetter.min]
      .filter(Boolean).join(', ')
    : vorhersage?.werte ? vorhersageZeile(vorhersage.werte, tt) : ''
  const sonne = e.sonne?.auf || e.sonne?.unter
    ? fuellen(tt(dashboardT.sonne), { auf: e.sonne?.auf ?? '-', unter: e.sonne?.unter ?? '-' }) : ''
  const szenen = alle ? e.szenen : e.szenen.slice(0, grenze)
  const anzahl = (zahl: number, mehr: Record<'de' | 'en' | 'fr', string>, eins: Record<'de' | 'en' | 'fr', string>) =>
    zahl === 1 ? tt(eins) : fuellen(tt(mehr), { n: zahl })

  return (
    <div className="space-y-2.5">
      {(titel || e.abgedreht) && (
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          {titel && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: e.unit.farbe || 'hsl(var(--muted-foreground))' }} aria-hidden />}
          {titel && <span>{titel}</span>}
          {e.abgedreht && <span className="chip">{tt(dashboardT.abgedreht)}</span>}
        </div>
      )}

      {e.meine.length > 0 && (
        <div className="rounded-xl bg-foreground/[0.035] px-3.5 py-2.5">
          <div className="eyebrow">{tt(dashboardT.deineZeiten)}</div>
          {e.meine.map((m, i) => (
            <p key={i} className="text-[15px] font-medium tabular-nums mt-1">
              {zeiten([[dashboardT.call, m.call], [dashboardT.abholung, m.abholung], [dashboardT.maske, m.maske],
                [dashboardT.kostuem, m.kostuem], [dashboardT.amSet, m.am_set], [dashboardT.schluss, m.schluss]])}
              {!m.bestaetigt && <span className="ml-2 text-[12px] font-normal text-warning">● {tt(dashboardT.nichtBestaetigt)}</span>}
            </p>
          ))}
        </div>
      )}

      {d ? (
        <p className="text-[15px] tabular-nums">
          {zeiten([[dashboardT.call, d.call], [dashboardT.klappe, d.klappe], [dashboardT.schluss, d.schluss]])}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-[14px] text-muted-foreground">{tt(dashboardT.keineDispo)}</p>
          {darfSchreiben && (
            <Button variant="outline" size="sm" className="h-11 sm:h-8" asChild>
              <Link to={zu(`tagesdispo/${e.id}`)}>{tt(dashboardT.dispoAnlegen)}</Link>
            </Button>
          )}
        </div>
      )}

      {e.motiv && (
        <p className="text-[14px] flex flex-wrap items-baseline gap-x-2">
          <Link to={zu('motive')} className="max-sm:min-h-11 max-sm:inline-flex max-sm:items-center font-medium hover:underline underline-offset-2">{e.motiv.name}</Link>
          {ort && <span className="text-muted-foreground">{ort}</span>}
          {ort && (
            <a
              href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(ort)}`}
              target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-1 max-sm:min-h-11 underline underline-offset-2 hover:text-foreground"
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden />{tt(dashboardT.karte)}
            </a>
          )}
        </p>
      )}

      {(wetter || sonne) && (
        <p className="text-[14px] text-muted-foreground">{[wetter, sonne].filter(Boolean).join(' · ')}</p>
      )}
      {!d?.wetter && vorhersage && (vorhersage.werte || vorhersage.grund === 'nicht_erreichbar') && (
        <p data-wetter-stand className="text-[12px] text-muted-foreground -mt-1.5">
          {[vorhersage.werte ? standZeile(vorhersage, tt) : null, vorhersage.grund === 'nicht_erreichbar' ? tt(dashboardT.wetterAusfall) : null]
            .filter(Boolean).join(' · ')}
        </p>
      )}

      {e.szenen.length > 0 && (
        <ul className="divide-y divide-border/60 border-y border-border/60">
          {szenen.map(s => (
            <li key={s.id}>
              <Link to={zu('drehbuch')} className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-baseline max-sm:items-center max-sm:min-h-11 gap-x-3 py-1.5 text-[14px] hover:bg-foreground/[0.025]">
                <span className="font-semibold tabular-nums">{s.nummer}</span>
                <span className="min-w-0 truncate">
                  <span className="text-muted-foreground">{[s.int_ext, s.tageszeit].filter(Boolean).join(' ')}</span>
                  {s.titel && <> {s.titel}</>}
                </span>
                <span className={cn('tabular-nums text-muted-foreground', s.stand === 'abgedreht' && 'text-success')}>
                  {s.stand === 'abgedreht' ? `${tt(dashboardT.abgedreht)} · ` : ''}{eighthsToString(s.achtel)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!alle && e.szenen.length > grenze && (
        <button
          type="button"
          aria-label={fuellen(tt(dashboardT.alleAnzeigen), { n: e.szenen.length })}
          className="text-[13px] underline underline-offset-2 hover:text-foreground text-muted-foreground min-h-11 sm:min-h-0"
          onClick={() => setAlle(true)}
        >
          {klein ? `+${e.szenen.length - grenze}` : fuellen(tt(dashboardT.alleAnzeigen), { n: e.szenen.length })}
        </button>
      )}

      <p className="text-[13px] text-muted-foreground">
        {[
          anzahl(e.szenen.length, dashboardT.szenen, dashboardT.szenenEins),
          e.achtel === 8 ? tt(dashboardT.seitenEins) : fuellen(tt(dashboardT.seiten), { n: eighthsToString(e.achtel) }),
          d ? anzahl(d.darsteller, dashboardT.darsteller, dashboardT.darstellerEins) : null,
          d ? fuellen(tt(dashboardT.bestaetigt), { a: d.bestaetigt, b: d.personen }) : null,
          d && d.da !== null ? fuellen(tt(dashboardT.da), { a: d.da, b: d.personen }) : null,
        ].filter(Boolean).join(' · ')}
      </p>

      {(e.cover_sets.length > 0 || e.radar.error > 0 || e.radar.warning > 0) && (
        <p className="text-[13px] flex flex-wrap gap-x-3">
          {e.cover_sets.length > 0 && (
            <Link to={zu('drehplan')} className="max-sm:min-h-11 max-sm:inline-flex max-sm:items-center hover:underline underline-offset-2">
              {anzahl(e.cover_sets.length, dashboardT.coverSet, dashboardT.coverSetEins)}
            </Link>
          )}
          {e.radar.error > 0 && (
            <Link to={zu('konfliktradar')} className="max-sm:min-h-11 max-sm:inline-flex max-sm:items-center text-danger hover:underline underline-offset-2">
              {anzahl(e.radar.error, dashboardT.fehlerN, dashboardT.fehlerEins)}
            </Link>
          )}
          {e.radar.warning > 0 && (
            <Link to={zu('konfliktradar')} className="max-sm:min-h-11 max-sm:inline-flex max-sm:items-center text-warning hover:underline underline-offset-2">
              {anzahl(e.radar.warning, dashboardT.warnungenN, dashboardT.warnungenEins)}
            </Link>
          )}
        </p>
      )}

      {d && (d.krankenhaus || d.parken) && (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground min-h-11 sm:min-h-0 flex items-center">{tt(dashboardT.mehr)}</summary>
          <div className="mt-1.5 space-y-0.5">
            {d.krankenhaus && <p>{tt(dashboardT.krankenhaus)}: {[d.krankenhaus.name, d.krankenhaus.adresse].filter(Boolean).join(', ')}</p>}
            {d.parken && <p>{tt(dashboardT.parken)}: {d.parken}</p>}
          </div>
        </details>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        {d && (
          <Button className="h-11 sm:h-9" asChild>
            <Link to={zu(`tagesdispo/${e.id}`)}>{tt(dashboardT.dispoOeffnen)}</Link>
          </Button>
        )}
        {istHeute && darfSchreiben && (
          <Button variant="outline" className="h-11 sm:h-9" asChild>
            <Link to={zu(`checkin?tag=${e.id}`)}>{tt(dashboardT.checkin)}</Link>
          </Button>
        )}
        {istHeute && (
          <Button variant="outline" className="h-11 sm:h-9" asChild>
            <Link to={zu(`tagesbericht?tag=${e.id}`)}>{tt(dashboardT.bericht)}</Link>
          </Button>
        )}
        {/* Nur http und https, wie der Server es prüft */}
        {muster && /^https?:\/\/\S+$/i.test(muster.url) && (
          <Button variant="outline" className="h-11 sm:h-9" asChild>
            <a href={muster.url} target="_blank" rel="noopener noreferrer">
              {fuellen(tt(dashboardT.musterVon), { tag: tagName({ nr: muster.tag.nr, unit: muster.tag.unit.haupt ? null : (muster.tag.unit.kuerzel ?? muster.tag.unit.name) }, lang) })}
            </a>
          </Button>
        )}
      </div>
    </div>
  )
}
