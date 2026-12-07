/**
 * Kachel 7 "Deine Abteilung" (Plan "CutSheet Seitenaufbau - Dashboard"): Was
 * braucht meine Abteilung für den Tag und den nächsten?
 *
 * Die Abteilungen kommen aus dem Stab (über die E-Mail des Kontos, Route
 * `ich.abteilungen`). Ohne Treffer wählt man sie selbst, gespeichert unter
 * `seite:dashboard:abteilung`, Vorgabe "Alle". Welche Zeilen der Dispo eine
 * Abteilung angehen, sagt der Server (`zuordnung`, neben BREAKDOWN_ABTEILUNG).
 * Die Zeilen selbst stehen so da wie auf der Dispo: Was die Dispo von Hand
 * nennt, gewinnt gegen den Vorschlag aus dem Breakdown.
 */
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useT } from '@/lib/useT'
import { useProjectStore } from '@/store/useProjectStore'
import { useEinstellung } from '@/lib/einstellungen'
import type { Lang } from '@/lib/i18n'
import { tagName } from '@/lib/texte/Konflikte'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { Kachel, gescheitert, kurzDatum, uhrzeit } from './Kachel'

type AbteilungTag = {
  id: number; nr: number; datum: string
  unit: { kuerzel: string | null; name: string | null; farbe: string | null; haupt: boolean }
  dispo_id: number | null
  zeilen: Record<string, string>
  einstellungen: { fertig: number; gesamt: number } | null
  leute: { id: number; name: string; abteilung: string; call: unknown }[]
}
type Abteilung = {
  eigene: string[]
  abteilungen: string[]
  zuordnung: Record<string, string[]>
  tage: AbteilungTag[]
  zettel: Record<string, number>
}
export type AbteilungDaten = Abteilung | { fehler: true }

/** Leer heißt "Alle" (Vorgabe des Plans) */
const ALLE = ''
/** Höchstens sieben Einträge, dann "Alle n anzeigen" */
const SICHTBAR = 7
/** Namen in der Zeile "Call", dann "+n" */
const LEUTE = 6

export function KachelAbteilung({ abteilung, pid, fehler, onNochmal }: {
  abteilung: AbteilungDaten
  pid: number
  fehler: boolean
  onNochmal: () => void
}) {
  const tt = useT()
  const lang = useProjectStore(s => s.language) as Lang
  const wahl = useEinstellung<string>('seite:dashboard:abteilung')
  const [alleZeigen, setAlleZeigen] = useState(false)
  const kaputt = fehler || gescheitert(abteilung)
  if (kaputt) return <Kachel id="abteilung" titel={tt(dashboardT.abteilung)} fehler onNochmal={onNochmal} />

  const a = abteilung as Abteilung
  const eigene = a.eigene ?? []
  // Eine gespeicherte Wahl, die es im Stab nicht mehr gibt, gilt als "Alle"
  const gewaehlt = eigene.length === 0 && wahl.wert && a.abteilungen.includes(wahl.wert) ? wahl.wert : ALLE
  const welche = eigene.length > 0 ? eigene : gewaehlt ? [gewaehlt] : []
  const alle = welche.length === 0
  const schluessel = alle ? null : [...new Set(welche.flatMap(x => a.zuordnung[x] ?? [x.toLocaleUpperCase('de-DE')]))]
  const zettel = Object.entries(a.zettel ?? {}).filter(([x]) => alle || welche.includes(x)).reduce((n, [, z]) => n + z, 0)
  const kamera = alle || welche.some(x => (a.zuordnung[x] ?? []).includes('KAMERA'))

  // Je Tag die Einträge: Zeilen der Dispo, Einstellungen (Kamera), Leute mit
  // Call. Zusammen höchstens sieben, dann "Alle n anzeigen" (Plan, "Die
  // Kacheln") - mit "Alle" wären es sonst alle Abteilungen zweier Tage
  // (gemessen am 07.12.2026, 767 am Telefon: 2533 Pixel hoch).
  const tage = a.tage.map(t => {
    const dispo = `/projects/${pid}/tagesdispo/${t.id}`
    const zeilen = Object.entries(t.zeilen ?? {}).filter(([k, v]) => v && (schluessel === null || schluessel.includes(k)))
    const leute = t.leute.filter(p => alle || welche.includes(p.abteilung))
    const eintraege: { key: string; inhalt: ReactNode }[] = zeilen.length > 0
      ? zeilen.map(([k, v]) => ({
        key: `${t.id}-${k}`,
        inhalt: (
          <Link to={dispo} className="block hover:bg-foreground/[0.025] rounded-md -mx-1.5 px-1.5 py-0.5 min-h-11 sm:min-h-0">
            <span className="line-clamp-3"><span className="text-[12px] font-semibold text-muted-foreground mr-1.5">{k}</span>{v}</span>
          </Link>
        ),
      }))
      : [{
        key: `${t.id}-leer`,
        inhalt: (
          <p className="text-muted-foreground">
            {alle ? tt(dashboardT.abteilungLeerAlle) : fuellen(tt(dashboardT.abteilungLeer), { abteilung: welche.join(', ') })}
          </p>
        ),
      }]
    if (kamera && t.einstellungen && t.einstellungen.gesamt > 0) {
      eintraege.push({
        key: `${t.id}-einstellungen`,
        inhalt: (
          <Link to={`/projects/${pid}/shotlist?tag=${t.id}`} className="block hover:underline underline-offset-2 min-h-11 sm:min-h-0">
            {fuellen(tt(dashboardT.einstellungen), { a: t.einstellungen.fertig, b: t.einstellungen.gesamt })}
          </Link>
        ),
      })
    }
    if (leute.length > 0) {
      const mehr = leute.length - LEUTE
      eintraege.push({
        key: `${t.id}-leute`,
        inhalt: (
          <p className="text-[13px] text-muted-foreground">
            {tt(dashboardT.call)}: {leute.slice(0, LEUTE).map(p => [p.name, uhrzeit(p.call)].filter(Boolean).join(' ')).join(', ')}{mehr > 0 ? ` +${mehr}` : ''}
          </p>
        ),
      })
    }
    return { t, eintraege }
  })
  const alleEintraege = tage.flatMap(x => x.eintraege)
  const anzahl = alleEintraege.length
  const gezeigt = new Set((alleZeigen ? alleEintraege : alleEintraege.slice(0, SICHTBAR)).map(x => x.key))

  const auswahl = eigene.length === 0 && a.abteilungen.length > 0 && (
    <select
      aria-label={tt(dashboardT.abteilungWaehlen)}
      title={tt(dashboardT.abteilungWaehlen)}
      value={gewaehlt}
      onChange={e => { void wahl.setzen(e.target.value) }}
      className="h-11 sm:h-8 max-w-[11rem] rounded-md border border-border/70 bg-background px-2 text-[13px]"
    >
      <option value={ALLE}>{tt(dashboardT.abteilungAlle)}</option>
      {a.abteilungen.map(x => <option key={x} value={x}>{x}</option>)}
    </select>
  )

  return (
    <Kachel
      id="abteilung"
      titel={<>{tt(dashboardT.abteilung)}{eigene.length > 0 && <span className="text-muted-foreground font-normal"> · {eigene.join(', ')}</span>}</>}
      rechts={auswahl || undefined}
    >
      {a.tage.length === 0 ? (
        <p className="mt-3 text-[14px] text-muted-foreground">{tt(dashboardT.keinDrehtag)}</p>
      ) : (
        <div className="mt-2 divide-y divide-border/60">
          {tage.map(({ t, eintraege }) => {
            const sichtbar = eintraege.filter(x => gezeigt.has(x.key))
            if (!sichtbar.length) return null
            return (
              <div key={t.id} className="py-2.5 first:pt-1 space-y-1.5 text-[14px] leading-snug">
                <Link to={`/projects/${pid}/tagesdispo/${t.id}`} className="flex items-baseline gap-1.5 font-semibold hover:underline underline-offset-2 max-sm:min-h-11 max-sm:items-center">
                  {!t.unit.haupt && t.unit.farbe && <span className="w-2 h-2 rounded-full shrink-0 self-center" style={{ background: t.unit.farbe }} aria-hidden />}
                  <span>{kurzDatum(t.datum)}</span>
                  <span aria-hidden>·</span>
                  <span>{tagName({ nr: t.nr, unit: t.unit.haupt ? null : (t.unit.kuerzel ?? t.unit.name) }, lang)}</span>
                </Link>
                {sichtbar.map(x => <div key={x.key}>{x.inhalt}</div>)}
              </div>
            )
          })}
        </div>
      )}
      {!alleZeigen && anzahl > gezeigt.size && (
        <button
          type="button"
          className="mt-2 text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground min-h-11 sm:min-h-0"
          onClick={() => setAlleZeigen(true)}
        >
          {fuellen(tt(dashboardT.alleAnzeigen), { n: anzahl })}
        </button>
      )}
      {zettel > 0 && (
        <Link to={`/projects/${pid}/timesheets`} className="mt-2 block text-[14px] hover:underline underline-offset-2 min-h-11 sm:min-h-0">
          {zettel === 1 ? tt(dashboardT.zettelOffenEins) : fuellen(tt(dashboardT.zettelOffen), { n: zettel })}
        </Link>
      )}
    </Kachel>
  )
}
