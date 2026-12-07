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
 *
 * "Alle Bereiche" steht zugeklappt ganz unten (Entscheidung E3): Aufgeklappt
 * bleibt es aufgeklappt (Einstellung `seite:dashboard:alle-bereiche`). Die
 * Einrichtung beim ersten Besuch ist dort ein Satz mit "Einrichten" und schiebt
 * nichts mehr nach unten (gemessen am 30.11.2026: Kennzahlen erst bei 2056
 * Pixeln).
 */
import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronRight, Move } from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ArbeitsplatzEditor, ArbeitsplatzRaster } from '@/components/arbeitsplatz/Arbeitsplatz'
import { SeitenBloecke, type SeitenBlock } from '@/components/arbeitsplatz/SeitenBloecke'
import { useArbeitsplatz, useEinstellung } from '@/lib/einstellungen'
import { istStandard, standardAnordnung, sichtbareKategorien } from '@/lib/bereiche'
import { siehtGagen } from '@/lib/useSchreibrecht'
import { arbeitsplatzT } from '@/lib/texte/Arbeitsplatz'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { KACHELN, gruppeDer, reihenfolge, standardSicht, type KachelId } from '@/lib/dashboardSicht'
import { useT } from '@/lib/useT'
import { navT } from '@/lib/i18n'
import { Kopf } from './Kopf'
import { Kachel, KachelLaedt, gescheitert } from './Kachel'
import { KachelTag } from './KachelTag'
import { KachelZutun } from './KachelZutun'
import { KachelVorschau } from './KachelVorschau'
import { KachelDrehstand } from './KachelDrehstand'
import { KachelVorbereitung } from './KachelVorbereitung'
import { KachelPost } from './KachelPost'
import { KachelGeld } from './KachelGeld'
import { KachelAbteilung } from './KachelAbteilung'
import { KachelTermine } from './KachelTermine'
import { KachelNeues } from './KachelNeues'

type Text = Record<'de' | 'en' | 'fr', string>

/** Titel je Kachel für die Leisten beim Anordnen */
const TITEL: Record<KachelId, Text> = {
  tag: dashboardT.tag,
  zutun: dashboardT.zutun,
  drehstand: dashboardT.drehstand,
  vorbereitung: dashboardT.vorbereitung,
  vorschau: dashboardT.vorschau,
  post: dashboardT.post,
  abteilung: dashboardT.abteilung,
  geld: dashboardT.geld,
  termine: dashboardT.termine,
  neues: dashboardT.neues,
  arbeitsplatz: dashboardT.alleBereiche,
}

/** "{n}" in allen drei Sprachen füllen, für Titel mit Zahl */
const mitZahl = (text: Text, n: number): Text =>
  ({ de: fuellen(text.de, { n }), en: fuellen(text.en, { n }), fr: fuellen(text.fr, { n }) })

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

  // Der Arbeitsplatz des Kontos. Hat es noch keinen, bietet die Zeile "Alle
  // Bereiche" die Einrichtung an (Florian, 03.11.2026); "Fertig" speichert die
  // Anordnung, dann ist er eingerichtet.
  const art = 'film'
  const platz = useArbeitsplatz(art)
  const aufgeklappt = useEinstellung<boolean>('seite:dashboard:alle-bereiche')
  const offen = aufgeklappt.wert === true
  const [anordnen, setAnordnen] = useState(false)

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
  const kategorien = sichtbareKategorien(platz.kategorien, siehtGagen(rolle))
  const anzahlBereiche = kategorien.reduce((n, k) => n + k.bereiche.length, 0)
  // Das Tagesblatt druckt den Tag der Kachel "Der Tag", bei zwei Units die Haupteinheit
  const tagesblatt = d.tag && !gescheitert(d.tag) ? d.tag.tage?.[0] ?? null : null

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
    abteilung: d.abteilung && <KachelAbteilung abteilung={d.abteilung} pid={pid} fehler={fehler} onNochmal={nochmal} />,
    termine: d.termine && <KachelTermine termine={d.termine} pid={pid} darfSchreiben={darfSchreiben} fehler={fehler} onNochmal={nochmal} />,
    // Ohne Neues gibt es die Kachel nicht (Plan, Kachel 10 "Leer")
    neues: d.neues && (!Array.isArray(d.neues) || d.neues.length > 0) && <KachelNeues neues={d.neues} pid={pid} fehler={fehler} onNochmal={nochmal} />,
    arbeitsplatz: platz.bereit && (
      <section aria-labelledby="arbeitsplatz-titel">
        {/* Kopf als Ziel der Einführung - aufgeklappt ist die Fläche höher als der Bildschirm */}
        <div data-einfuehrung="arbeitsplatz" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <h2 id="arbeitsplatz-titel" className="text-[17px] font-semibold tracking-[-0.02em]">
            <button
              type="button"
              aria-expanded={offen}
              aria-controls="alle-bereiche"
              onClick={() => { void aufgeklappt.setzen(!offen) }}
              className="inline-flex items-center gap-1.5 min-h-11 sm:min-h-8 rounded-md hover:text-foreground/80"
            >
              <ChevronRight aria-hidden className={cn('w-4 h-4 transition-transform duration-150 motion-reduce:transition-none', offen && 'rotate-90')} />
              {/* In einem span: Ein Knopf mit dem Zeichen als einzigem Element bekäme die
                  36 Pixel aus index.css statt der 44 hier */}
              <span>{fuellen(tt(dashboardT.alleBereiche), { n: anzahlBereiche })}</span>
            </button>
          </h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {/* Die Einrichtung beim ersten Besuch: ein Satz statt einer Fläche (E3) */}
            {platz.neu && !anordnen && (
              <>
                <p className="text-[13px] text-muted-foreground">{tt(dashboardT.einrichtenSatz)}</p>
                <Button variant="outline" size="sm" className="h-11 sm:h-8" onClick={() => { if (!offen) void aufgeklappt.setzen(true); setAnordnen(true) }}>
                  {tt(dashboardT.einrichten)}
                </Button>
              </>
            )}
            {offen && anordnen && !istStandard(art, platz.anordnung) && (
              <Button variant="ghost" size="sm" className="h-11 sm:h-8" onClick={() => platz.setzen(standardAnordnung(art))}>
                {tt(arbeitsplatzT.standard)}
              </Button>
            )}
            {offen && (
              <Button
                variant={anordnen ? 'default' : 'outline'} size="sm" className="h-11 sm:h-8" aria-pressed={anordnen}
                onClick={() => {
                  // "Fertig" beim ersten Mal speichert die Anordnung, auch die unveränderte
                  if (anordnen && platz.neu) platz.setzen(platz.anordnung)
                  setAnordnen(x => !x)
                }}
              >
                {anordnen ? <Check className="w-3.5 h-3.5" /> : <Move className="w-3.5 h-3.5" />}
                {tt(anordnen ? arbeitsplatzT.fertig : arbeitsplatzT.anordnen)}
              </Button>
            )}
          </div>
        </div>
        {offen && (
          <div id="alle-bereiche" className="mt-4">
            {anordnen && <p className="text-[13px] text-muted-foreground mb-3">{tt(arbeitsplatzT.einrichtungText)}</p>}
            {anordnen ? (
              <ArbeitsplatzEditor art={art} anordnung={platz.anordnung} onChange={platz.setzen} />
            ) : (
              <ArbeitsplatzRaster
                kategorien={kategorien}
                projektId={String(pid)}
                badges={{ konfliktradar: radarZahl || undefined }}
              />
            )}
          </div>
        )}
      </section>
    ),
  }

  // Nur Kacheln, die es in Phase und Rolle gibt, die schon gebaut sind und
  // deren Block die Route geliefert hat (Geld kommt aus der eigenen Route)
  const bloecke: SeitenBlock[] = reihenfolge(d.phase)
    .filter(id => id in sicht && inhalt[id] && (id === 'arbeitsplatz' || (id === 'geld' ? siehtGagen(rolle) : d[id] != null)))
    .map(id => ({
      id,
      titel: id === 'arbeitsplatz' ? mitZahl(TITEL[id], anzahlBereiche) : TITEL[id],
      inhalt: inhalt[id],
      spalte: KACHELN[id].spalte,
      sichtbar: sicht[id],
      ausblendbar: KACHELN[id].ausblendbar,
    }))

  return (
    <div className="px-5 py-6 sm:px-8 sm:py-9 max-w-[1360px] mx-auto" aria-label="Dashboard">
      <Kopf
        projekt={d.projekt} phase={d.phase} stand={d.stand} hinweis={d.hinweis} darfSchreiben={darfSchreiben}
        tagesblatt={tagesblatt ? { id: tagesblatt.id, nr: tagesblatt.nr } : null}
      />

      <SeitenBloecke seite="dashboard" className="mt-6" bloecke={bloecke} />
    </div>
  )
}
