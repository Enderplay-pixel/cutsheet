import { useState } from 'react'
import { komparsenT as KP } from '@/lib/texte/Komparsen'
import { useAutosave, beimVerlassen } from '@/lib/speicherstand'
import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { Download, UtensilsCrossed, Users } from 'lucide-react'
import { useT, useGebietsschema } from '@/lib/useT'
import { tagNummer } from '@/lib/units'
import type { Lang } from '@/lib/i18n'
import { cateringListeT } from '@/lib/texte/CateringListe'
import { parseISO } from 'date-fns'
import { csvHerunterladen } from '@/lib/csv'
import { useSchreibrecht } from '@/lib/useSchreibrecht'

// ─── Types ───────────────────────────────────────────────────────────────────

interface Person {
  id: number
  name: string
  person_type: 'cast' | 'crew' | 'extra'
  /** Eine Gruppe zählt mit ihrer Kopfzahl (AP C1) */
  is_group?: boolean
  headcount?: number
}

interface CateringPref {
  person_id: number
  person_type: 'cast' | 'crew' | 'extra'
  dietary: string
  allergies: string
  notes: string
}

interface ShootDay {
  id: number
  day_number: number
  date: string
}

interface CateringListEntry {
  person_id: number
  name: string
  person_type: 'cast' | 'crew' | 'extra'
  dietary: string
  allergies: string
  notes: string
  /** Köpfe: eine Gruppe isst mit ihrer Kopfzahl des Tages (AP C1) */
  anzahl?: number
  gruppe?: boolean
}

// ─── Constants ───────────────────────────────────────────────────────────────

const DIETARY_OPTIONS = [
  { value: 'keine', label: cateringListeT.keine },
  { value: 'vegetarisch', label: cateringListeT.vegetarisch },
  { value: 'vegan', label: cateringListeT.vegan },
  { value: 'glutenfrei', label: cateringListeT.glutenfrei },
  { value: 'laktosefrei', label: cateringListeT.laktosefrei },
  { value: 'halal', label: cateringListeT.halal },
  { value: 'koscher', label: cateringListeT.koscher },
]

/** Beschriftung der Ernährungsform in der Tagesliste - klein, wie der Wert. */
const DIAET_KLEIN: Record<string, Record<Lang, string>> = {
  vegetarisch: cateringListeT.kVegetarisch,
  vegan: cateringListeT.kVegan,
  glutenfrei: cateringListeT.kGlutenfrei,
  laktosefrei: cateringListeT.kLaktosefrei,
  halal: cateringListeT.kHalal,
  koscher: cateringListeT.kKoscher,
}

const DIETARY_COLORS: Record<string, string> = {
  vegetarisch: 'green',
  vegan:        'cyan',
  glutenfrei:   'amber',
  laktosefrei:  'blue',
  halal:        'purple',
  koscher:      'red',
}

function formatDate(iso: string, gebietsschema: string) {
  if (!iso) return ''
  return parseISO(iso).toLocaleDateString(gebietsschema, { weekday: 'short', day: '2-digit', month: '2-digit' })
}

// ─── Präferenzen row ─────────────────────────────────────────────────────────

function PrefRow({ person, pref, pid, isEven }: { person: Person; pref: CateringPref | undefined; pid: number; isEven: boolean }) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const tt = useT()
  const { darfSchreiben } = useSchreibrecht()
  const von = (feld: Record<Lang, string>) => tt(cateringListeT.feldVon).replace('{feld}', tt(feld)).replace('{name}', person.name)

  const [dietary, setDietary] = useState(pref?.dietary ?? 'keine')
  const [allergies, setAllergies] = useState(pref?.allergies ?? '')
  const [notes, setNotes] = useState(pref?.notes ?? '')

  const token = localStorage.getItem('token')
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  const saveMutation = useMutation({
    mutationFn: async (data: Partial<CateringPref>) => {
      const res = await fetch(`/api/projects/${pid}/catering-preferences`, {
        method: 'POST',
        headers,
        // Beim Schließen des Tabs nachgereicht: muss das Entladen überleben
        keepalive: beimVerlassen(),
        body: JSON.stringify({ person_id: person.id, person_type: person.person_type, ...data }),
      })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['catering-prefs', pid] }),
    onError: () => toast({ variant: 'destructive', title: tt(cateringListeT.fehlerSpeichern) }),
  })

  // Beim Verlassen wird das Offene nachgereicht, Stand in der Kopfleiste (AP D1)
  const debouncedSave = useAutosave((data: Partial<CateringPref>) => saveMutation.mutateAsync(data), 500).spaeter

  const handleDietary = (val: string) => {
    setDietary(val)
    debouncedSave({ dietary: val, allergies, notes })
  }
  const handleAllergies = (val: string) => {
    setAllergies(val)
    debouncedSave({ dietary, allergies: val, notes })
  }
  const handleNotes = (val: string) => {
    setNotes(val)
    debouncedSave({ dietary, allergies, notes: val })
  }

  return (
    <tr className={`border-b border-border/40 hover:bg-muted/20 transition-colors ${isEven ? '' : 'bg-muted/10'}`}>
      <td className="px-4 py-2.5 font-medium text-sm">{person.is_group ? tt(KP.gruppeZeile).replace('{n}', String(person.headcount ?? 0)).replace('{name}', person.name) : person.name}</td>
      <td className="px-4 py-2.5">
        <Badge variant={person.person_type === 'cast' ? 'purple' : person.person_type === 'extra' ? 'cyan' : 'blue'} className="text-[10px]">
          {person.person_type === 'cast' ? tt(cateringListeT.darsteller) : person.person_type === 'extra' ? tt(cateringListeT.komparse) : tt(cateringListeT.crew)}
        </Badge>
      </td>
      <td className="px-4 py-2.5 min-w-[160px]">
        <Select value={dietary} onValueChange={handleDietary} disabled={!darfSchreiben}>
          <SelectTrigger className="h-8 text-xs" aria-label={von(cateringListeT.diaet)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DIETARY_OPTIONS.map(o => (
              <SelectItem key={o.value} value={o.value}>{tt(o.label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </td>
      <td className="px-4 py-2.5 min-w-[180px]">
        <Input
          value={allergies}
          onChange={e => handleAllergies(e.target.value)}
          disabled={!darfSchreiben}
          aria-label={von(cateringListeT.allergien)}
          placeholder={tt(cateringListeT.allergienPh)}
          className="h-8 text-xs"
        />
      </td>
      <td className="px-4 py-2.5 min-w-[180px]">
        <Input
          value={notes}
          onChange={e => handleNotes(e.target.value)}
          disabled={!darfSchreiben}
          aria-label={von(cateringListeT.notizen)}
          placeholder={tt(cateringListeT.notizenPh)}
          className="h-8 text-xs"
        />
      </td>
    </tr>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export function Component() {
  const { projectId: id } = useParams<{ projectId: string }>()
  const pid = Number(id)
  const [selectedDayId, setSelectedDayId] = useState<number | null>(null)
  const tt = useT()
  const gebietsschema = useGebietsschema()

  const token = localStorage.getItem('token')
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  // Catering preferences
  const { data: prefs, isLoading: loadingPrefs } = useQuery<CateringPref[]>({
    queryKey: ['catering-prefs', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/catering-preferences`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })

  // Cast
  const { data: cast } = useQuery<Person[]>({
    queryKey: ['cast', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/cast`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })

  // Crew
  const { data: crew } = useQuery<Person[]>({
    queryKey: ['crew', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/crew`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })

  // Komparsen, mit ihren Drehtagen
  const { data: extras } = useQuery<any[]>({
    queryKey: ['extras', pid],
    queryFn: () => api.extras.list(pid),
  })

  // Shoot days
  const { data: shootDays } = useQuery<ShootDay[]>({
    queryKey: ['shoot-days', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/shoot-days`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })

  // Catering list for selected day
  const { data: tagesliste, isLoading: loadingList } = useQuery<{ liste: CateringListEntry[]; vorlaeufig: boolean }>({
    queryKey: ['catering-list', selectedDayId],
    queryFn: async () => {
      if (!selectedDayId) return { liste: [], vorlaeufig: false }
      const res = await fetch(`/api/shoot-days/${selectedDayId}/catering-list`, { headers })
      if (!res.ok) throw new Error('Fehler')
      // Der Server liefert { entries: [...] } mit person_name - die Tabelle
      // erwartet eine Liste mit name
      const data = (await res.json()).data
      const entries: any[] = Array.isArray(data) ? data : (data?.entries ?? [])
      return { vorlaeufig: data?.vorlaeufig === true, liste: entries.map(e => ({ ...e, name: e.gruppe ? tt(KP.gruppeZeile).replace('{n}', String(e.anzahl)).replace('{name}', e.person_name ?? '') : (e.name ?? e.person_name ?? '') })) }
    },
    enabled: !!selectedDayId,
  })
  const cateringList = tagesliste?.liste
  // Ohne Dispo aus dem Drehplan zusammengestellt (AP D6)
  const vorlaeufig = !!tagesliste?.vorlaeufig && (cateringList ?? []).length > 0

  const allPersons: Person[] = [
    // Darsteller führen ihren Namen als actor_name
    ...(cast ?? []).map((p: any) => ({ ...p, name: p.actor_name || p.name || '', person_type: 'cast' as const })),
    ...(crew ?? []).map(p => ({ ...p, person_type: 'crew' as const })),
    // Komparsen essen an ihren Drehtagen mit - nur wer einem Tag zugeordnet ist
    ...(extras ?? []).filter((p: any) => (p.drehtage ?? []).length > 0).map((p: any) => ({ ...p, person_type: 'extra' as const })),
  ]

  // Komparsen ohne Drehtag essen nicht mit und stehen nicht in der Liste - die
  // Seite sagt, wie viele das sind (Testbericht SALZWIND: "Komparsen fehlen")
  const komparsenOhneTag = (extras ?? []).filter((p: any) => (p.drehtage ?? []).length === 0).length

  const prefMap = new Map<string, CateringPref>()
  for (const p of prefs ?? []) {
    prefMap.set(`${p.person_type}-${p.person_id}`, p)
  }

  // Summary chips for Tagesliste
  const dietarySummary = (cateringList ?? []).reduce((acc, e) => {
    if (e.dietary && e.dietary !== 'keine') {
      acc[e.dietary] = (acc[e.dietary] ?? 0) + (e.anzahl ?? 1)
    }
    return acc
  }, {} as Record<string, number>)

  // Köpfe, nicht Einträge: eine Gruppe zählt mit ihrer Kopfzahl (AP C1)
  const totalPersons = allPersons.reduce((s, p) => s + (p.is_group ? Number(p.headcount) || 0 : 1), 0)

  // Vorher stand hier ein dauerhaft gesperrter Knopf "PDF exportieren" - einen
  // PDF-Weg gibt es nicht. Die Tagesliste geht als CSV an das Catering.
  const typName = (t: string) => tt(t === 'cast' ? cateringListeT.darsteller : t === 'extra' ? cateringListeT.komparse : cateringListeT.crew)
  const csvAusfuhr = () => {
    const tag = (shootDays ?? []).find(d => d.id === selectedDayId)
    csvHerunterladen(
      tt(vorlaeufig ? cateringListeT.dateinameVorl : cateringListeT.dateiname).replace('{n}', String(tag?.day_number ?? selectedDayId)),
      [cateringListeT.name, cateringListeT.typ, cateringListeT.diaet, cateringListeT.allergien, cateringListeT.notizen].map(tt),
      (cateringList ?? []).map(e => [
        e.name, typName(e.person_type),
        e.dietary && e.dietary !== 'keine' ? (DIAET_KLEIN[e.dietary] ? tt(DIAET_KLEIN[e.dietary]) : e.dietary) : '',
        e.allergies, e.notes,
      ]),
    )
  }

  return (
    <div className="px-5 py-6 sm:p-7 max-w-6xl mx-auto animate-fade-up">
      {/* Page hero */}
      <div className="mb-8 pb-7 border-b border-border/40">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-[28px] sm:text-[34px]">{tt(cateringListeT.titel)}</h1>
            <p className="text-sm text-muted-foreground/60 mt-1.5">{tt(cateringListeT.untertitel)}</p>
          </div>
          {/* Stat card */}
          <div className="rounded-xl border border-border/60 bg-card p-5 card-lift group flex items-start gap-4 min-w-[160px]">
            <div className="w-9 h-9 rounded-xl bg-muted/50 flex items-center justify-center shrink-0">
              <Users className="h-4 w-4 text-muted-foreground" />
            </div>
            <div>
              <div className="text-[2.25rem] font-bold tabular-nums leading-none">{totalPersons}</div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] mt-2 text-muted-foreground">{tt(cateringListeT.personen)}</div>
            </div>
          </div>
        </div>
      </div>

      <Tabs defaultValue="praeferenzen">
        <TabsList data-einfuehrung="reiter" className="mb-6">
          <TabsTrigger value="praeferenzen" data-einfuehrung="reiter-praeferenzen" className="active:scale-[0.97]">{tt(cateringListeT.praeferenzen)}</TabsTrigger>
          <TabsTrigger value="tagesliste" data-einfuehrung="reiter-tagesliste" className="active:scale-[0.97]">{tt(cateringListeT.tagesliste)}</TabsTrigger>
        </TabsList>

        {/* ── Präferenzen ── */}
        <TabsContent value="praeferenzen">
          <div className="mb-4">
            <span className="text-[10px] font-bold uppercase tracking-[0.09em] text-muted-foreground/40">
              {tt(cateringListeT.allePersonen)}
            </span>
          </div>

          {loadingPrefs ? (
            <div className="space-y-2">
              {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-10 w-full rounded-xl" />)}
            </div>
          ) : allPersons.length === 0 ? (
            <div className="rounded-xl border border-border/60 bg-card p-16 flex flex-col items-center justify-center gap-3">
              <UtensilsCrossed className="h-10 w-10 opacity-20" />
              <p className="text-sm text-muted-foreground">{tt(cateringListeT.keinePersonen)}</p>
            </div>
          ) : (
            <div className="rounded-xl border border-border/60 bg-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/30 border-b border-border/40">
                      <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.name)}</th>
                      <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.typ)}</th>
                      <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.diaet)}</th>
                      <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.allergien)}</th>
                      <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.notizen)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allPersons.map((p, i) => (
                      <PrefRow
                        key={`${p.person_type}-${p.id}`}
                        person={p}
                        pref={prefMap.get(`${p.person_type}-${p.id}`)}
                        pid={pid}
                        isEven={i % 2 === 0}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {komparsenOhneTag > 0 && (
            <p className="text-xs text-muted-foreground mt-3">
              {komparsenOhneTag === 1
                ? tt(cateringListeT.komparseOhneTag)
                : tt(cateringListeT.komparsenOhneTag).replace('{n}', String(komparsenOhneTag))}
            </p>
          )}
        </TabsContent>

        {/* ── Tagesliste ── */}
        <TabsContent value="tagesliste" className="space-y-5">
          {/* Day selector card */}
          <div className="rounded-xl border border-border/60 bg-card p-5">
            <div className="mb-3">
              <span className="text-[10px] font-bold uppercase tracking-[0.09em] text-muted-foreground/40">{tt(cateringListeT.drehtagWaehlen)}</span>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
              <Select
                value={selectedDayId ? String(selectedDayId) : ''}
                onValueChange={v => setSelectedDayId(Number(v))}
              >
                <SelectTrigger aria-label={tt(cateringListeT.drehtagWaehlenPh)} className="w-64">
                  <SelectValue placeholder={tt(cateringListeT.drehtagWaehlenPh)} />
                </SelectTrigger>
                <SelectContent>
                  {(shootDays ?? []).map(d => (
                    <SelectItem key={d.id} value={String(d.id)}>
                      {tt(cateringListeT.dtOption).replace('{n}', tagNummer(d)).replace('{datum}', formatDate(d.date, gebietsschema))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" className="active:scale-[0.97]"
                disabled={!selectedDayId || !(cateringList ?? []).length} onClick={csvAusfuhr}>
                <Download className="mr-2 h-4 w-4" />
                {tt(cateringListeT.csvExportieren)}
              </Button>
            </div>
          </div>

          {!selectedDayId && (
            <div className="rounded-xl border border-border/60 bg-card p-16 flex flex-col items-center justify-center gap-3">
              <UtensilsCrossed className="h-10 w-10 opacity-20" />
              <p className="text-sm text-muted-foreground">{tt(cateringListeT.bitteDrehtag)}</p>
            </div>
          )}

          {selectedDayId && loadingList && (
            <div className="space-y-2">
              {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-10 w-full rounded-xl" />)}
            </div>
          )}

          {selectedDayId && !loadingList && (
            <>
              {vorlaeufig && (
                <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  <strong>{tt(cateringListeT.vorlaeufig)}</strong> {tt(cateringListeT.vorlaeufigHilfe)}
                </p>
              )}
              {/* Dietary summary chips banner */}
              {Object.keys(dietarySummary).length > 0 && (
                <div className="rounded-xl border border-border/60 bg-card p-4">
                  <div className="mb-3">
                    <span className="text-[10px] font-bold uppercase tracking-[0.09em] text-muted-foreground/40">{tt(cateringListeT.diaetSumme)}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(dietarySummary).map(([diet, count]) => (
                      <Badge
                        key={diet}
                        variant={(DIETARY_COLORS[diet] as any) ?? 'secondary'}
                        className="px-3 py-1 text-xs font-semibold"
                      >
                        {count}× {DIAET_KLEIN[diet] ? tt(DIAET_KLEIN[diet]) : diet}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {/* Table */}
              {(cateringList ?? []).length === 0 ? (
                <div className="rounded-xl border border-border/60 bg-card p-16 flex flex-col items-center justify-center gap-3">
                  <UtensilsCrossed className="h-10 w-10 opacity-20" />
                  <p className="text-sm text-muted-foreground">{tt(cateringListeT.keinePersonenTag)}</p>
                </div>
              ) : (
                <>
                  <div className="mb-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.09em] text-muted-foreground/40">
                      {tt(cateringListeT.anzahlPersonen).replace('{n}', String((cateringList ?? []).reduce((s, e) => s + (e.anzahl ?? 1), 0)))}
                    </span>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-card overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-muted/30 border-b border-border/40">
                            <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.name)}</th>
                            <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.typ)}</th>
                            <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.diaet)}</th>
                            <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.allergien)}</th>
                            <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{tt(cateringListeT.notizen)}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(cateringList ?? []).map((e, i) => (
                            <tr
                              key={`${e.person_type}-${e.person_id}`}
                              className={`border-b border-border/40 hover:bg-muted/20 transition-colors ${i % 2 === 0 ? '' : 'bg-muted/10'}`}
                            >
                              <td className="px-4 py-2.5 font-medium">{e.name}</td>
                              <td className="px-4 py-2.5">
                                <Badge variant={e.person_type === 'cast' ? 'purple' : e.person_type === 'extra' ? 'cyan' : 'blue'} className="text-[10px]">
                                  {e.person_type === 'cast' ? tt(cateringListeT.darsteller) : e.person_type === 'extra' ? tt(cateringListeT.komparse) : tt(cateringListeT.crew)}
                                </Badge>
                              </td>
                              <td className="px-4 py-2.5">
                                {e.dietary && e.dietary !== 'keine' ? (
                                  <Badge variant={(DIETARY_COLORS[e.dietary] as any) ?? 'secondary'}>
                                    {DIAET_KLEIN[e.dietary] ? tt(DIAET_KLEIN[e.dietary]) : e.dietary}
                                  </Badge>
                                ) : (
                                  <span className="text-muted-foreground/40">-</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-muted-foreground text-sm">{e.allergies || <span className="text-muted-foreground/40">-</span>}</td>
                              <td className="px-4 py-2.5 text-muted-foreground text-sm">{e.notes || <span className="text-muted-foreground/40">-</span>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
