/**
 * Dashboard der Filmprojekte (Plan "CutSheet Seitenaufbau - Dashboard", AP
 * DA7): ein flacher Kopf, darunter Kacheln, die vier Fragen beantworten -
 * Was ist heute? Was ist zu tun? Wo stehen wir? Was kommt danach?
 *
 * Eine Abfrage `['dashboard', pid]` für alle Kacheln (server/src/routes/
 * dashboard.ts). Sie gilt sofort als veraltet, frischt alle 60 Sekunden und
 * beim Zurückkehren auf und wird nach jedem gelungenen Schreiben verworfen
 * (main.tsx) - so gilt jede Eingabe sofort auch hier.
 *
 * Welche Kacheln es gibt und welche im Standard stehen, folgt aus Phase und
 * Rolle (lib/dashboardSicht.ts); ordnen und ein- und ausblenden über
 * SeitenBloecke. Eine Kachel, deren Block `null` ist, gibt es nicht.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Move } from 'lucide-react'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { ArbeitsplatzEditor, ArbeitsplatzRaster } from '@/components/arbeitsplatz/Arbeitsplatz'
import { SeitenBloecke, type SeitenBlock } from '@/components/arbeitsplatz/SeitenBloecke'
import { useArbeitsplatz } from '@/lib/einstellungen'
import { istStandard, standardAnordnung, sichtbareKategorien } from '@/lib/bereiche'
import { siehtGagen } from '@/lib/useSchreibrecht'
import { arbeitsplatzT, bloeckeT } from '@/lib/texte/Arbeitsplatz'
import { dashboardT } from '@/lib/texte/Dashboard'
import { KACHELN, gruppeDer, reihenfolge, standardSicht, type KachelId } from '@/lib/dashboardSicht'
import { useT } from '@/lib/useT'
import { navT } from '@/lib/i18n'
import { Kopf } from './Kopf'
import { Kachel, KachelLaedt } from './Kachel'
import { KachelTag } from './KachelTag'
import { KachelZutun } from './KachelZutun'
import { KachelVorschau } from './KachelVorschau'
import { KachelDrehstand } from './KachelDrehstand'
import { KachelVorbereitung } from './KachelVorbereitung'
import { KachelPost } from './KachelPost'
import { KachelGeld } from './KachelGeld'

/** Titel je Kachel für die Leisten beim Anordnen */
const TITEL: Partial<Record<KachelId, Record<'de' | 'en' | 'fr', string>>> = {
  tag: dashboardT.tag,
  zutun: dashboardT.zutun,
  drehstand: dashboardT.drehstand,
  vorbereitung: dashboardT.vorbereitung,
  vorschau: dashboardT.vorschau,
  post: dashboardT.post,
  geld: dashboardT.geld,
  arbeitsplatz: bloeckeT.arbeitsplatz,
}

export function FilmDashboard({ projekt }: { projekt: any }) {
  const tt = useT()
  const pid = Number(projekt.id)
  const rolleProjekt: string = projekt.my_role ?? ''
  const darfSchreiben = rolleProjekt !== 'read_only'

  const abfrage = useQuery({
    queryKey: ['dashboard', pid],
    queryFn: () => api.dashboard(pid),
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  })
  const d: any = abfrage.data
  // Auch mit alten Daten: scheitert die letzte Abfrage, sagen es die Kacheln
  // (Abnahme 15: nichts behauptet "Nichts offen", wenn der Server weg ist)
  const fehler = abfrage.isError
  const nochmal = () => { void abfrage.refetch() }

  // Der Arbeitsplatz des Kontos. Hat es noch keinen, bietet die Seite einmal
  // die Einrichtung an (Florian, 03.11.2026). Der Zustand bleibt, bis "Fertig"
  // gedrückt ist - das erste Ablegen speichert schon.
  const art = 'film'
  const platz = useArbeitsplatz(art)
  const [einrichtung, setEinrichtung] = useState(false)
  const [anordnen, setAnordnen] = useState(false)
  useEffect(() => {
    if (platz.neu) setEinrichtung(true)
  }, [platz.neu])

  if (!d) {
    return (
      <div className="px-5 py-6 sm:px-8 sm:py-9 max-w-[1360px] mx-auto" aria-label="Dashboard">
        <h1 className="font-display text-[28px] leading-tight truncate">{projekt.title}</h1>
        {fehler ? (
          <Kachel id="dashboard" titel={tt(navT.dashboard)} fehler onNochmal={nochmal} className="mt-6" />
        ) : (
          <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(340px,1fr)]">
            <KachelLaedt zeilen={8} />
            <KachelLaedt zeilen={6} />
          </div>
        )}
      </div>
    )
  }

  const rolle: string = d.rolle ?? rolleProjekt
  const gruppe = gruppeDer(rolle)
  const sicht = standardSicht(d.phase, rolle)
  const radar = Array.isArray(d.zutun?.radar) ? d.zutun.radar : []
  const radarZahl = radar.filter((k: any) => k.severity === 'error' || k.severity === 'warning').length

  const inhalt: Partial<Record<KachelId, ReactNode>> = {
    tag: d.tag && (
      <KachelTag tag={d.tag} heute={d.heute} phase={d.phase} drehtage={d.projekt.drehtage} pid={pid}
        darfSchreiben={darfSchreiben} fehler={fehler} onNochmal={nochmal} />
    ),
    zutun: d.zutun && (
      <KachelZutun zutun={d.zutun} heute={d.heute} gruppe={gruppe} eigeneNamen={d.ich?.namen ?? []} stand={d.stand} pid={pid}
        fehler={fehler} onNochmal={nochmal} />
    ),
    drehstand: d.drehstand && (
      <KachelDrehstand drehstand={d.drehstand} phase={d.phase} pid={pid} darfSchreiben={darfSchreiben} fehler={fehler} onNochmal={nochmal} />
    ),
    vorbereitung: d.vorbereitung && <KachelVorbereitung vorbereitung={d.vorbereitung} pid={pid} fehler={fehler} onNochmal={nochmal} />,
    vorschau: d.vorschau && <KachelVorschau vorschau={d.vorschau} pid={pid} fehler={fehler} onNochmal={nochmal} />,
    post: d.post && <KachelPost post={d.post} heute={d.heute} pid={pid} darfSchreiben={darfSchreiben} fehler={fehler} onNochmal={nochmal} />,
    // Geld hat eine eigene Route, nur für die Produktion (Kachel 8)
    geld: siehtGagen(rolle) && <KachelGeld pid={pid} phase={d.phase} />,
    arbeitsplatz: !einrichtung && platz.bereit && (
      <section aria-labelledby="arbeitsplatz-titel">
        {/* Kopf als Ziel der Einführung - die ganze Fläche ist höher als der Bildschirm */}
        <div data-einfuehrung="arbeitsplatz" className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 mb-4">
          <div className="min-w-0">
            <h2 id="arbeitsplatz-titel" className="text-[19px] font-semibold tracking-[-0.02em]">{tt(arbeitsplatzT.titel)}</h2>
            <p className="text-[13px] text-muted-foreground mt-1">
              {tt(anordnen ? arbeitsplatzT.einrichtungText : arbeitsplatzT.untertitel)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {anordnen && !istStandard(art, platz.anordnung) && (
              <Button variant="ghost" size="sm" onClick={() => platz.setzen(standardAnordnung(art))}>
                {tt(arbeitsplatzT.standard)}
              </Button>
            )}
            <Button variant={anordnen ? 'default' : 'outline'} size="sm" aria-pressed={anordnen} onClick={() => setAnordnen(a => !a)}>
              {anordnen ? <Check className="w-3.5 h-3.5" /> : <Move className="w-3.5 h-3.5" />}
              {tt(anordnen ? arbeitsplatzT.fertig : arbeitsplatzT.anordnen)}
            </Button>
          </div>
        </div>
        {anordnen ? (
          <ArbeitsplatzEditor art={art} anordnung={platz.anordnung} onChange={platz.setzen} />
        ) : (
          <ArbeitsplatzRaster
            kategorien={sichtbareKategorien(platz.kategorien, siehtGagen(rolle))}
            projektId={String(pid)}
            badges={{ konfliktradar: radarZahl || undefined }}
          />
        )}
      </section>
    ),
  }

  // Nur Kacheln, die es in Phase und Rolle gibt, die schon gebaut sind und
  // deren Block die Route geliefert hat (Geld kommt aus der eigenen Route)
  const bloecke: SeitenBlock[] = reihenfolge(d.phase)
    .filter(id => id in sicht && TITEL[id] && (id === 'arbeitsplatz' || (id === 'geld' ? siehtGagen(rolle) : d[id] != null)))
    .map(id => ({
      id,
      titel: TITEL[id]!,
      inhalt: inhalt[id],
      spalte: KACHELN[id].spalte,
      sichtbar: sicht[id],
      ausblendbar: KACHELN[id].ausblendbar,
    }))

  return (
    <div className="px-5 py-6 sm:px-8 sm:py-9 max-w-[1360px] mx-auto" aria-label="Dashboard">
      <Kopf projekt={d.projekt} phase={d.phase} stand={d.stand} hinweis={d.hinweis} darfSchreiben={darfSchreiben} />

      {/* Einrichtung des Arbeitsplatzes beim ersten Besuch */}
      {einrichtung && (
        <section
          aria-labelledby="einrichtung-titel"
          // Solange eingerichtet wird, wartet die Einführung der Seite
          data-einfuehrung-sperre
          className="mt-8 rounded-3xl border border-primary/25 bg-primary/[0.035] p-5 sm:p-7 animate-fade-up"
        >
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
            <div className="max-w-[64ch]">
              <span className="eyebrow">{tt(arbeitsplatzT.einrichtung)}</span>
              <h2 id="einrichtung-titel" className="font-display text-[28px] sm:text-[34px] mt-2">{tt(arbeitsplatzT.einrichtungTitel)}</h2>
              <p className="text-[15px] text-foreground/85 mt-2.5 leading-relaxed">{tt(arbeitsplatzT.einrichtungText)}</p>
              <p className="text-[13px] text-muted-foreground mt-1.5 leading-relaxed">{tt(arbeitsplatzT.einrichtungWirkung)}</p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              {!istStandard(art, platz.anordnung) && (
                <Button variant="ghost" onClick={() => platz.setzen(standardAnordnung(art))}>{tt(arbeitsplatzT.standard)}</Button>
              )}
              <Button onClick={() => { platz.setzen(platz.anordnung); setEinrichtung(false) }}>
                <Check className="w-3.5 h-3.5" />
                {tt(istStandard(art, platz.anordnung) ? arbeitsplatzT.standardBehalten : arbeitsplatzT.fertig)}
              </Button>
            </div>
          </div>
          <ArbeitsplatzEditor art={art} anordnung={platz.anordnung} onChange={platz.setzen} className="mt-6" />
        </section>
      )}

      <SeitenBloecke seite="dashboard" className="mt-6" bloecke={bloecke} />
    </div>
  )
}
