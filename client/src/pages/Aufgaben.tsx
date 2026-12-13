/**
 * Die Aufgabenseite (Aufgaben-Plan AU5). Gemessen am 05.12.2026 (Befunde A7,
 * A8): 70 Aufgaben untereinander, 5194 px hoch, ohne Suche, Filter, Gruppen
 * oder "Meine"; der Kopf zählte offen und erledigt, nicht die 17
 * überfälligen. Auf dem Telefon begann die erste Aufgabe bei 355 px, die
 * Knöpfe waren 36 px groß, Titel abgeschnitten, und Löschen stand ohne
 * Rückfrage neben jeder Zeile.
 *
 * Jetzt: Zählerzeile (Z5), Ansichten Meine, Von mir, Alle, Erledigt, Ordnen
 * und Filter in der Adresse, Gruppen nach Frist (Z4), Schnelleingabe mit
 * Vorbelegung, Detail mit allen Feldern (`components/AufgabeDetail.tsx`),
 * Löschen nur dort, mit Rückfrage.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckSquare, Plus, Search, SlidersHorizontal, X, ChevronRight } from 'lucide-react'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { cn, heuteISO } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { useSchreibrecht } from '@/lib/useSchreibrecht'
import { isCreatorProject } from '@/lib/projectKind'
import { feiern } from '@/lib/belohnung'
import { useT, useGebietsschema } from '@/lib/useT'
import { uiT } from '@/lib/i18n'
import { aufgabenT as at } from '@/lib/texte/Aufgaben'
import {
  ANSICHTEN, ORDNUNGEN, adresseLesen, adresseSchreiben, filtern, filterGesetzt, gruppieren, nurAnsicht,
  zaehlen, vorbelegung, standardAnsicht, fristText, fristDatum, abteilungVon, personVon, ersterBezug, drehtagNr,
  objektAdresse, type Ansicht, type Ordnung, type Zustand, type Nur, type AufgabeZeile,
} from '@/lib/aufgaben'
import {
  AufgabeDetail, STATUS_META, BEZUG_ART, nextStatus, useFristSaetze, VOLLBILD_TELEFON,
} from '@/components/AufgabeDetail'

const ANSICHT_TEXT = { meine: at.ansichtMeine, vonmir: at.ansichtVonMir, alle: at.ansichtAlle, erledigt: at.ansichtErledigt }
const ORDNEN_TEXT = { frist: at.ordnenFrist, abteilung: at.ordnenAbteilung, person: at.ordnenPerson, bezug: at.ordnenBezug }
const GRUPPE_TEXT = {
  ueberfaellig: at.gruppeUeberfaellig, heute: at.gruppeHeute, sieben: at.gruppeSieben, spaeter: at.gruppeSpaeter,
  ohne: at.gruppeOhne, erledigt: at.statusErledigt,
} as const
const NUR_TEXT = { ueberfaellig: at.gruppeUeberfaellig, heute: at.gruppeHeute, sieben: at.gruppeSieben, pruefung: at.statusAbnahme }

/**
 * Ansicht und Ordnung merkt sich der Browser je Projekt (kein Servereintrag),
 * und je Konto: an einem geteilten Rechner am Set erbte sonst die
 * Abteilungsleitung die Ansicht "Alle" der Produktion (beim Bau am 13.12.2026
 * bemerkt, als die Messung das Konto wechselte)
 */
const MERKEN = (pid: number, kontoId: number | null) => `cutsheet-aufgaben-${kontoId ?? 0}-${pid}`

/** Unter 640 px (Tailwind `sm`): Telefon - Filter im Dialog, keine Schnelleingabe */
const SCHMAL = '(max-width: 639px)'
function useSchmal(): boolean {
  return useSyncExternalStore(
    (melden) => { const m = window.matchMedia(SCHMAL); m.addEventListener('change', melden); return () => m.removeEventListener('change', melden) },
    () => window.matchMedia(SCHMAL).matches,
  )
}

const SELECT = 'w-full rounded-lg border border-input bg-background px-3 text-sm min-h-11 sm:min-h-8'

export function Component() {
  const { darfSchreiben, rolle } = useSchreibrecht()
  const { projectId } = useParams()
  const pid = Number(projectId)
  const [params, setParams] = useSearchParams()
  const { user } = useAuth()
  const kontoId = user?.id ?? null
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const tt = useT()
  const gs = useGebietsschema()
  const heute = heuteISO()
  const schmal = useSchmal()
  const nurLesen = rolle === 'read_only'

  const { data: projekt } = useQuery({ queryKey: ['project', pid], queryFn: () => api.projects.get(pid), enabled: !!pid })
  const creator = isCreatorProject(projekt)
  const { data: tasks = [], isLoading } = useQuery({ queryKey: ['tasks', pid], queryFn: () => api.tasks.list(pid) })
  const { data: auswahl } = useQuery({ queryKey: ['tasks-auswahl', pid], queryFn: () => api.tasks.auswahl(pid) })
  // E9: die abgeleiteten offenen Punkte stehen im Dashboard (DA4); hier nur
  // ihre Zahl, aus derselben Abfrage wie das Dashboard
  const { data: dashboard } = useQuery({
    queryKey: ['dashboard', pid], queryFn: () => api.dashboard(pid), enabled: !!projekt && !creator, staleTime: 60_000,
  })

  const gemerkt = useMemo(() => {
    try { return JSON.parse(localStorage.getItem(MERKEN(pid, kontoId)) ?? 'null') } catch { return null }
  }, [pid, kontoId])
  const vorgabe = {
    ansicht: (ANSICHTEN as readonly string[]).includes(gemerkt?.ansicht) ? gemerkt.ansicht as Ansicht : standardAnsicht(rolle),
    ordnen: (ORDNUNGEN as readonly string[]).includes(gemerkt?.ordnen) ? gemerkt.ordnen as Ordnung : 'frist' as Ordnung,
  }
  const [suche, setSuche] = useState('')
  const z: Zustand = { ...adresseLesen(params, vorgabe, nurLesen), suche }
  const setze = (neu: Partial<Zustand>) => {
    const ganz = { ...z, ...neu }
    if (neu.suche !== undefined) setSuche(neu.suche)
    setParams(adresseSchreiben(ganz, params), { replace: true })
    if (neu.ansicht || neu.ordnen) {
      try { localStorage.setItem(MERKEN(pid, kontoId), JSON.stringify({ ansicht: ganz.ansicht, ordnen: ganz.ordnen })) } catch { /* privat */ }
    }
  }
  const zuruecksetzen = () => setze({ abteilung: '', person: '', bezug: '', suche: '', nur: '' })

  // ?aufgabe={id} öffnet das Detail (Kalender AU4, Sprünge). Gibt es sie
  // nicht (mehr) oder sieht das Konto sie nicht, sagt die Seite es einmal
  const detailId = Number(params.get('aufgabe')) || null
  const geprueft = useRef<number | null>(null)
  const [neuOffen, setNeuOffen] = useState(false)
  const oeffnen = (id: number) => { const p = new URLSearchParams(params); p.set('aufgabe', String(id)); setParams(p, { replace: true }) }
  const schliessen = () => { setNeuOffen(false); const p = new URLSearchParams(params); p.delete('aufgabe'); setParams(p, { replace: true }) }
  useEffect(() => {
    if (isLoading || detailId == null || geprueft.current === detailId) return
    geprueft.current = detailId
    if (!tasks.some((t: any) => Number(t.id) === detailId)) {
      toast({ title: tt(at.nichtGefunden) })
      const p = new URLSearchParams(params); p.delete('aufgabe'); setParams(p, { replace: true })
    }
  }, [isLoading, detailId, tasks]) // eslint-disable-line react-hooks/exhaustive-deps

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['tasks', pid] })
  const ich = { crew_id: auswahl?.ich?.crew_id ?? null, user_id: kontoId }
  const vorbelegt = vorbelegung(z, ich)

  const [neuTitel, setNeuTitel] = useState('')
  const createMutation = useMutation({
    mutationFn: () => api.tasks.create(pid, { ...vorbelegt, title: neuTitel.trim() }),
    onSuccess: () => { setNeuTitel(''); void invalidate() },
    onError: (e: any) => toast({ variant: 'destructive', title: tt(uiT.error), description: e.message }),
  })
  // Eine Absage des Servers sagt, warum (AU2: fremde Aufgabe), statt still nichts zu tun
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: any }) => api.tasks.update(id, data),
    onSuccess: invalidate,
    onError: (e: any) => toast({ variant: 'destructive', title: tt(uiT.error), description: e.message }),
  })

  const [filterOffen, setFilterOffen] = useState(false)

  if (isLoading || !projekt) {
    return (
      <div className="page-container space-y-3">
        {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-14 rounded-xl" />)}
      </div>
    )
  }

  const liste = tasks as AufgabeZeile[]
  const ansichtListe = filtern(liste, nurAnsicht(z), kontoId, heute)
  const sichtbar = filtern(liste, z, kontoId, heute)
  const gruppen = gruppieren(sichtbar, z.ordnen, heute, z.ansicht)
  const zahl = zaehlen(ansichtListe, kontoId, heute)
  const weitere = (Array.isArray(dashboard?.zutun?.punkte) ? dashboard.zutun.punkte : [])
    .filter((p: any) => p.code !== 'aufgabe').length
  const ohnePerson = z.ansicht === 'meine' && !!auswahl && ich.crew_id == null
  const chips = filterChips(z, liste, tt, setze)

  const filterFelder = (
    <FilterFelder z={z} liste={ansichtListe} setze={setze} mitOrdnen={schmal} />
  )

  return (
    <div className="page-container animate-fade-up">
      {/* Kopf: Titel, Zählerzeile, rechts "Neue Aufgabe" */}
      <div className="flex items-start gap-3 mb-3 sm:mb-4" data-einfuehrung="titel">
        <div className="hidden sm:flex w-9 h-9 mt-1.5 rounded-xl bg-primary/10 items-center justify-center shrink-0">
          <CheckSquare className="w-[17px] h-[17px] text-primary" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-[26px] leading-[44px] sm:leading-tight sm:text-[34px]">{tt(at.titel)}</h1>
          <Zaehlerzeile zahl={zahl} heute={heute} klickbar={!schmal}
            setzeNur={(nur) => { setSuche(''); setze({ abteilung: '', person: '', bezug: '', suche: '', nur, ...(nur !== 'pruefung' ? { ordnen: 'frist' as Ordnung } : {}) }) }} />
        </div>
        {schmal && (
          <Button variant="outline" size="icon" className="relative h-11 w-11 shrink-0" aria-label={tt(at.filter)} onClick={() => setFilterOffen(true)}>
            <SlidersHorizontal className="w-4 h-4" />
            {chips.length > 0 && <span className="absolute -top-1 -right-1 min-w-4 h-4 rounded-full bg-primary text-primary-foreground text-[10px] leading-4 px-1">{chips.length}</span>}
          </Button>
        )}
        {darfSchreiben && (
          <Button onClick={() => setNeuOffen(true)} className="shrink-0 min-h-11 sm:min-h-9">
            <Plus className="w-4 h-4 mr-1" />
            <span className="sm:hidden">{tt(at.neuKurz)}</span>
            <span className="hidden sm:inline">{tt(at.neueAufgabe)}</span>
          </Button>
        )}
      </div>

      {/* Ansichtsleiste */}
      <div className="flex flex-wrap items-center gap-2 mb-3" data-einfuehrung="ansichten">
        <div role="group" aria-label={tt(at.titel)}
          className={cn('rounded-xl border border-border/60 p-0.5 gap-0.5', nurLesen ? 'inline-flex' : 'grid grid-cols-4 w-full sm:inline-flex sm:w-auto')}>
          {(nurLesen ? (['meine'] as Ansicht[]) : [...ANSICHTEN]).map((a) => (
            <button
              key={a} type="button" aria-pressed={z.ansicht === a}
              onClick={() => setze({ ansicht: a, nur: z.nur === 'pruefung' && a === 'erledigt' ? '' : z.nur })}
              className={cn('rounded-lg px-3 text-[13px] min-h-11 sm:min-h-8 whitespace-nowrap',
                z.ansicht === a ? 'bg-primary/10 text-foreground font-medium' : 'text-muted-foreground hover:text-foreground')}
            >
              {tt(ANSICHT_TEXT[a])}
            </button>
          ))}
        </div>
        {!schmal && (
          <>
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
              {tt(at.ordnenNach)}
              <select value={z.ordnen} onChange={(e) => setze({ ordnen: e.target.value as Ordnung })} className={cn(SELECT, 'w-auto text-foreground')}>
                {ORDNUNGEN.filter((o) => !(creator && o === 'bezug')).map((o) => <option key={o} value={o}>{tt(ORDNEN_TEXT[o])}</option>)}
              </select>
            </label>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-8">
                  <SlidersHorizontal className="w-3.5 h-3.5 mr-1.5" />{tt(at.filter)}
                  {chips.length > 0 && <span className="ml-1 tabular-nums">({chips.length})</span>}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 space-y-3">{filterFelder}</PopoverContent>
            </Popover>
            <div className="relative sm:ml-auto">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder={tt(at.suchen)} aria-label={tt(at.suchen)} className="h-8 w-56 pl-8" />
            </div>
          </>
        )}
      </div>

      {/* Gesetzte Filter als Chips mit "x" (L27) */}
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {chips.map((c) => (
            <button key={c.schluessel} type="button" onClick={c.weg} aria-label={`${c.text} ✕`}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 text-foreground px-3 text-[12px] !min-h-11 sm:!min-h-7">
              {c.text}<X className="w-3 h-3" />
            </button>
          ))}
        </div>
      )}

      {/* Schnelleingabe: nur der Titel, Enter legt an, vorbelegt aus der Ansicht. Auf dem Telefon "Neu" */}
      {darfSchreiben && !schmal && z.ansicht !== 'erledigt' && (
        <form onSubmit={(e) => { e.preventDefault(); if (neuTitel.trim() && !createMutation.isPending) createMutation.mutate() }} className="mb-5" data-einfuehrung="neu">
          <Input value={neuTitel} onChange={(e) => setNeuTitel(e.target.value)} placeholder={tt(at.neuPlatzhalter)} aria-label={tt(at.neueAufgabe)} />
        </form>
      )}

      {ohnePerson && (
        <div className="mb-4 rounded-xl border border-border/60 bg-card px-4 py-3 text-[13px] text-muted-foreground">
          {tt(at.kontoOhnePerson)}
          {(rolle === 'admin' || rolle === 'producer') && (
            <> <Link to={`/projects/${pid}/stabliste`} className="inline-flex items-center min-h-11 sm:min-h-0 underline underline-offset-2 hover:text-foreground">{tt(at.stabOeffnen)}</Link></>
          )}
        </div>
      )}

      {tasks.length === 0 ? (
        <Leer text={tt(at.leerProjekt)} />
      ) : sichtbar.length === 0 ? (
        filterGesetzt(z) ? (
          <Leer text={tt(at.leerFilter)} knopf={{ text: tt(at.filterZuruecksetzen), los: zuruecksetzen }} />
        ) : z.ansicht === 'meine' ? (
          <Leer text={tt(at.leerMeine)} knopf={nurLesen ? undefined : { text: tt(at.alleAufgaben), los: () => setze({ ansicht: 'alle' }) }} />
        ) : z.ansicht === 'erledigt' ? (
          <Leer text={tt(at.leerErledigt)} />
        ) : (
          <Leer text={tt(at.nichtsFaellig)} />
        )
      ) : (
        <div className="space-y-5" data-einfuehrung="liste">
          {gruppen.map((g, gi) => (
            <section key={g.schluessel || 'ohne'} aria-label={gruppenTitel(z.ordnen, g.schluessel, g.aufgaben[0], tt)}>
              <h2 className="section-label mb-1.5">
                {gruppenTitel(z.ordnen, g.schluessel, g.aufgaben[0], tt)} <span className="tabular-nums">{g.aufgaben.length}</span>
              </h2>
              <div className="space-y-1.5">
                {g.aufgaben.map((t: any, i) => (
                  <Zeile
                    key={t.id} t={t} heute={heute} gs={gs} pid={pid} schmal={schmal} erste={gi === 0 && i === 0}
                    darf={darfSchreiben && t.darf_aendern !== false}
                    oeffnen={() => oeffnen(Number(t.id))}
                    weiterschalten={() => updateMutation.mutate({ id: Number(t.id), data: { status: nextStatus(t.status) } })}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* E9: eine Zeile zu den abgeleiteten offenen Punkten des Dashboards (DA4) */}
      {weitere > 0 && (
        <Link to={`/projects/${pid}`} className="mt-6 inline-flex items-center gap-1 min-h-11 text-[13px] text-muted-foreground hover:text-foreground">
          {weitere === 1 ? tt(at.weiterePunkt) : tt(at.weitereOffene).replace('{n}', String(weitere))}
          <span className="text-foreground">· {tt(at.zumDashboard)}</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      )}

      {/* Telefon: Ordnen, Filter und Suche in einem Dialog ("Bereiche", Ansichtsleiste mobil) */}
      <Dialog open={schmal && filterOffen} onOpenChange={setFilterOffen}>
        <DialogContent className={cn('gap-4', VOLLBILD_TELEFON)}>
          <DialogTitle>{tt(at.filter)}</DialogTitle>
          <DialogDescription className="sr-only">{tt(at.ordnenNach)}</DialogDescription>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder={tt(at.suchen)} aria-label={tt(at.suchen)} className="min-h-11 pl-9" />
          </div>
          {filterFelder}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" className="min-h-11" onClick={zuruecksetzen} disabled={!filterGesetzt(z)}>{tt(at.filterZuruecksetzen)}</Button>
            <Button className="min-h-11" onClick={() => setFilterOffen(false)}>{tt(uiT.close)}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AufgabeDetail
        projektId={pid}
        aufgabeId={neuOffen ? null : detailId}
        offen={neuOffen || detailId != null}
        vorbelegung={vorbelegt}
        schliessen={schliessen}
        angelegt={(id) => { geprueft.current = id; setNeuOffen(false); oeffnen(id) }}
      />
    </div>
  )
}

/** Z5: überfällig, heute, bis heute plus 7, zur Prüfung bei dir; eine 0 entfällt. */
function Zaehlerzeile({ zahl, heute, klickbar, setzeNur }: {
  zahl: ReturnType<typeof zaehlen>
  heute: string
  /** Auf dem Telefon Text statt Knöpfen: kleiner als 44 px wären sie keine Tippfläche (L26), die Gruppen stehen ohnehin darunter */
  klickbar: boolean
  setzeNur: (nur: Nur) => void
}) {
  const tt = useT()
  const gs = useGebietsschema()
  const teile: Array<{ nur: Nur; text: string; warn?: boolean }> = []
  if (zahl.ueberfaellig) teile.push({ nur: 'ueberfaellig', text: tt(at.zaehlerUeberfaellig).replace('{n}', String(zahl.ueberfaellig)), warn: true })
  if (zahl.heute) teile.push({ nur: 'heute', text: tt(at.zaehlerHeute).replace('{n}', String(zahl.heute)) })
  if (zahl.sieben) teile.push({ nur: 'sieben', text: tt(at.zaehlerBis).replace('{n}', String(zahl.sieben)).replace('{datum}', fristDatum(zahl.bis, heute, gs)) })
  if (zahl.pruefung) teile.push({ nur: 'pruefung', text: tt(at.zaehlerPruefung).replace('{n}', String(zahl.pruefung)) })
  if (!teile.length) return <p className="text-[12px] text-muted-foreground">{tt(at.nichtsFaellig)}</p>
  return (
    <p className="text-[12px] text-muted-foreground flex flex-wrap gap-x-1.5 gap-y-0.5">
      {teile.map((t, i) => (
        <span key={t.nur} className="inline-flex items-center gap-1.5">
          {i > 0 && <span aria-hidden>·</span>}
          {klickbar ? (
            <button type="button" onClick={() => setzeNur(t.nur)}
              className={cn('tabular-nums underline-offset-2 hover:underline', t.warn && 'text-danger font-semibold')}>{t.text}</button>
          ) : (
            <span className={cn('tabular-nums', t.warn && 'text-danger font-semibold')}>{t.text}</span>
          )}
        </span>
      ))}
    </p>
  )
}

function gruppenTitel(ordnen: Ordnung, schluessel: string, erste: any, tt: ReturnType<typeof useT>): string {
  if (ordnen === 'frist') return tt(GRUPPE_TEXT[schluessel as keyof typeof GRUPPE_TEXT] ?? at.gruppeOhne)
  if (!schluessel) return tt(ordnen === 'abteilung' ? at.ohneAbteilung : ordnen === 'person' ? at.ohnePerson : at.ohneBezug)
  if (ordnen === 'abteilung') return schluessel
  if (ordnen === 'person') return String(erste?.zustaendig?.name ?? '')
  const b = ersterBezug(erste)
  return b ? `${tt(BEZUG_ART[b.art])} ${b.art === 'drehtag' ? drehtagNr(b) : b.text}` : ''
}

/** Werte der Filter: nur, was in der Ansicht vorkommt - ein Filter ohne Treffer zeigt sich so gar nicht erst (L27) */
function filterWerte(liste: AufgabeZeile[], tt: ReturnType<typeof useT>) {
  const abteilungen = new Set<string>()
  const personen = new Map<string, string>()
  const bezuege = new Map<string, string>()
  for (const t of liste) {
    const a = abteilungVon(t); if (a) abteilungen.add(a)
    const p = personVon(t); if (p) personen.set(p, String(t.zustaendig?.name ?? ''))
    for (const b of t.bezug ?? []) bezuege.set(`${b.art}:${b.id}`, `${tt(BEZUG_ART[b.art])} ${b.art === 'drehtag' ? drehtagNr(b) : b.text}`)
  }
  const nach = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
  return {
    abteilungen: [...abteilungen].sort(nach),
    personen: [...personen.entries()].sort((a, b) => nach(a[1], b[1])),
    bezuege: [...bezuege.entries()].sort((a, b) => nach(a[1], b[1])),
  }
}

function filterChips(z: Zustand, liste: AufgabeZeile[], tt: ReturnType<typeof useT>, setze: (n: Partial<Zustand>) => void) {
  const w = filterWerte(liste, tt)
  const chips: Array<{ schluessel: string; text: string; weg: () => void }> = []
  if (z.nur) chips.push({ schluessel: 'nur', text: tt(NUR_TEXT[z.nur]), weg: () => setze({ nur: '' }) })
  if (z.abteilung) chips.push({ schluessel: 'abteilung', text: `${tt(at.ordnenAbteilung)}: ${z.abteilung}`, weg: () => setze({ abteilung: '' }) })
  if (z.person) {
    const name = w.personen.find(([k]) => k === z.person)?.[1] ?? z.person.replace(/^n:/, '')
    chips.push({ schluessel: 'person', text: `${tt(at.ordnenPerson)}: ${name}`, weg: () => setze({ person: '' }) })
  }
  if (z.bezug) {
    const text = w.bezuege.find(([k]) => k === z.bezug)?.[1] ?? z.bezug
    chips.push({ schluessel: 'bezug', text, weg: () => setze({ bezug: '' }) })
  }
  if (z.suche.trim()) chips.push({ schluessel: 'suche', text: `${tt(at.suchen)}: ${z.suche.trim()}`, weg: () => setze({ suche: '' }) })
  return chips
}

function FilterFelder({ z, liste, setze, mitOrdnen }: {
  z: Zustand
  liste: AufgabeZeile[]
  setze: (n: Partial<Zustand>) => void
  mitOrdnen: boolean
}) {
  const tt = useT()
  const w = filterWerte(liste, tt)
  // Ein gesetzter Wert, der in der Ansicht nicht vorkommt, bleibt wählbar
  const mit = (werte: Array<[string, string]>, wert: string, text: string) =>
    wert && !werte.some(([k]) => k === wert) ? [[wert, text] as [string, string], ...werte] : werte
  const feld = (label: string, wert: string, werte: Array<[string, string]>, setzen: (v: string) => void) => (
    <label className="block space-y-1 text-[12px] font-medium text-muted-foreground">
      {label}
      <select value={wert} onChange={(e) => setzen(e.target.value)} className={cn(SELECT, 'text-foreground font-normal')}>
        <option value="">{tt(at.alleWerte)}</option>
        {werte.map(([k, text]) => <option key={k} value={k}>{text}</option>)}
      </select>
    </label>
  )
  return (
    <>
      {mitOrdnen && feld(tt(at.ordnenNach), z.ordnen, ORDNUNGEN.map((o) => [o, tt(ORDNEN_TEXT[o])] as [string, string]), (v) => setze({ ordnen: (v || 'frist') as Ordnung }))}
      {feld(tt(at.ordnenAbteilung), z.abteilung, mit(w.abteilungen.map((a) => [a, a]), z.abteilung, z.abteilung), (v) => setze({ abteilung: v }))}
      {feld(tt(at.ordnenPerson), z.person, mit(w.personen, z.person, z.person.replace(/^n:/, '')), (v) => setze({ person: v }))}
      {w.bezuege.length > 0 || z.bezug ? feld(tt(at.ordnenBezug), z.bezug, mit(w.bezuege, z.bezug, z.bezug), (v) => setze({ bezug: v })) : null}
    </>
  )
}

function Leer({ text, knopf }: { text: string; knopf?: { text: string; los: () => void } }) {
  return (
    <div className="text-center py-14 text-muted-foreground">
      <CheckSquare className="w-10 h-10 mx-auto mb-3 opacity-20" />
      <p className="text-sm max-w-md mx-auto">{text}</p>
      {knopf && <Button variant="outline" className="mt-4 min-h-11 sm:min-h-9" onClick={knopf.los}>{knopf.text}</Button>}
    </div>
  )
}

/**
 * Eine Zeile: Statuszeichen (schaltet weiter, 44 px auf dem Telefon), Titel
 * bis zwei Zeilen, Frist mit Wochentag (Z7), Zuständig "Person · Abteilung",
 * Bezüge als Verweis, bei "Zur Prüfung" der Prüfer. Der Titel ist ein Knopf,
 * dessen Fläche die ganze Zeile deckt; Statuszeichen und Verweise liegen
 * darüber. Kein `transform` beim Drücken (Falle 2).
 */
function Zeile({ t, heute, gs, pid, schmal, erste, darf, oeffnen, weiterschalten }: {
  t: any
  heute: string
  gs: string
  pid: number
  schmal: boolean
  erste: boolean
  darf: boolean
  oeffnen: () => void
  weiterschalten: () => void
}) {
  const tt = useT()
  const saetze = useFristSaetze()
  const meta = STATUS_META[t.status] ?? STATUS_META.offen
  const Icon = meta.icon
  const frist = fristText(t, heute, gs, saetze)
  const zustaendig = [t.zustaendig?.name, t.zustaendig?.abteilung].filter(Boolean).join(' · ')
  return (
    <div
      data-zeile
      className={cn(
        'relative flex items-start gap-1 sm:gap-2 pl-0.5 pr-3 py-1 rounded-xl border border-border/60 bg-card',
        'transition-[border-color,background-color] duration-150 hover:border-border',
        t.status === 'erledigt' && 'opacity-70',
      )}
    >
      <button
        type="button" disabled={!darf} data-einfuehrung={erste ? 'status' : undefined}
        onClick={(e) => { if (nextStatus(t.status) === 'erledigt') feiern(e.currentTarget); weiterschalten() }}
        title={tt(at.statusTitel).replace('{status}', tt(meta.label))}
        aria-label={tt(at.statusTitel).replace('{status}', tt(meta.label))}
        className={cn('relative z-10 shrink-0 flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg hover:bg-foreground/5 disabled:cursor-default disabled:hover:bg-transparent', meta.cls)}
      >
        <Icon className="w-[18px] h-[18px]" />
      </button>
      <div className="min-w-0 flex-1 py-1.5 sm:py-1">
        <div className="flex flex-col sm:flex-row sm:items-start sm:gap-3">
          <button
            type="button" onClick={oeffnen}
            className={cn(
              'min-w-0 flex-1 text-left text-sm font-medium line-clamp-2 break-words',
              'before:absolute before:inset-0 before:rounded-xl focus-visible:outline-none focus-visible:before:ring-2 focus-visible:before:ring-ring',
              t.status === 'erledigt' && 'line-through text-muted-foreground',
            )}
          >
            {t.title}
          </button>
          {frist && (
            <span data-einfuehrung={erste ? 'frist' : undefined}
              className={cn('shrink-0 text-[12px] tabular-nums text-muted-foreground', frist.ueberfaellig && 'text-danger font-semibold')}>
              {frist.text}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 text-[11px] text-muted-foreground">
          {zustaendig && <span>{zustaendig}</span>}
          {/* Bezüge springen auf das Objekt selbst (AU6); auf dem Telefon nur Text, die Zeile öffnet das Detail */}
          {(t.bezug ?? []).map((b: any) => {
            const text = `${tt(BEZUG_ART[b.art])} ${b.art === 'drehtag' ? drehtagNr(b) : b.text}`
            return schmal
              ? <span key={b.art}>{text}</span>
              : <Link key={b.art} to={objektAdresse(pid, b)} className="relative z-10 underline underline-offset-2 hover:text-foreground">{text}</Link>
          })}
          {t.status === 'abnahme' && t.created_by_name && <span className="text-warning">{tt(at.prueft).replace('{name}', t.created_by_name)}</span>}
          {t.drehtag_ausgefallen && <span className="text-warning">{tt(at.drehtagAusgefallen)}</span>}
        </div>
      </div>
    </div>
  )
}
