import { useState } from 'react'
import { komparsenT as KP } from '@/lib/texte/Komparsen'
import { useParams } from 'react-router-dom'
import { useTagWahl } from '@/lib/useTagWahl'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { CheckCircle2, Circle, Clock, Users } from 'lucide-react'
import { useSchreibrecht } from '@/lib/useSchreibrecht'
import { useT, useGebietsschema } from '@/lib/useT'
import { tagNummer } from '@/lib/units'
import { checkinBoardT as ct } from '@/lib/texte/CheckinBoard'
import { parseISO } from 'date-fns'

// ─── Types ───────────────────────────────────────────────────────────────────

interface ShootDay {
  id: number
  day_number: number
  date: string
}

interface CallSheetEntry {
  id: number
  // Der Server liefert person_name; name nur bei aelteren Antworten
  person_name?: string
  name?: string
  person_type: 'cast' | 'crew' | 'extra'
  role?: string
  call_time?: number | string | null // Minuten seit Mitternacht (Datenbank), aeltere Daten HH:MM
  checked_in: boolean
  checked_in_at?: string
  // Gruppe (AP C1): Kopfzahl des Tages und wie viele da sind
  gruppe?: boolean
  headcount?: number
  checked_in_count?: number | null
}

interface CallSheet {
  id: number
  shoot_day_id: number
  entries: CallSheetEntry[]
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// call_time kommt aus der Datenbank als Minuten seit Mitternacht (420 = 07:00).
// Aeltere Eintraege koennen noch Text sein. Frueher nahm die Seite nur Text an
// und brach bei jeder echten Dispo mit "localeCompare is not a function" ab.
function callMinuten(val: number | string | null | undefined): number | null {
  if (val == null || val === '') return null
  if (typeof val === 'number') return val
  const m = String(val).match(/(\d{1,2}):(\d{2})/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

function formatTime(val: number | string | null | undefined) {
  const min = callMinuten(val)
  if (min == null) return '-'
  const h = Math.floor(min / 60) % 24
  return `${String(h).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

function formatDateTime(iso: string | undefined, gebietsschema: string) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleTimeString(gebietsschema, { hour: '2-digit', minute: '2-digit' })
}

function formatDateLong(iso: string, gebietsschema: string) {
  if (!iso) return ''
  return parseISO(iso).toLocaleDateString(gebietsschema, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })
}

function formatDateShort(iso: string, gebietsschema: string) {
  if (!iso) return ''
  return parseISO(iso).toLocaleDateString(gebietsschema, { weekday: 'short', day: '2-digit', month: '2-digit' })
}

// ─── Component ───────────────────────────────────────────────────────────────

export function Component() {
  const { projectId: id } = useParams<{ projectId: string }>()
  const pid = Number(id)
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const tt = useT()
  const gs = useGebietsschema()
  const { darfSchreiben } = useSchreibrecht()

  const token = localStorage.getItem('token')
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  // Shoot days
  const { data: shootDays, isLoading: loadingDays } = useQuery<ShootDay[]>({
    queryKey: ['shoot-days', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/shoot-days`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })
  // ?tag={id} vom Dashboard, sonst heute oder der letzte Tag davor (AP DA9)
  const [selectedDayId, setSelectedDayId] = useTagWahl(shootDays)

  // Call sheet for selected day
  const { data: callSheet, isLoading: loadingSheet } = useQuery<CallSheet | null>({
    queryKey: ['call-sheet', selectedDayId],
    queryFn: async () => {
      if (!selectedDayId) return null
      const res = await fetch(`/api/shoot-days/${selectedDayId}/call-sheet`, { headers })
      if (res.status === 404) return null
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
    enabled: !!selectedDayId,
    refetchInterval: 10000,
  })

  // Ein- und Auschecken. Auschecken konnte der Server schon, die Tafel bot es
  // nicht an - ein Fehltipp am Set ließ sich nicht zurücknehmen.
  const checkinMutation = useMutation({
    mutationFn: async ({ entryId, checkedIn, anzahl }: { entryId: number; checkedIn: boolean; anzahl?: number }) => {
      const res = await fetch(`/api/call-sheet-entries/${entryId}/checkin`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ checked_in: checkedIn, ...(anzahl !== undefined ? { anzahl } : {}) }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Fehler beim Einchecken')
      return (await res.json()).data
    },
    onSuccess: (_daten, { checkedIn }) => {
      queryClient.invalidateQueries({ queryKey: ['call-sheet', selectedDayId] })
      toast({ title: tt(checkedIn ? ct.erfolgreich : ct.ausgecheckt) })
    },
    onError: (e: any) => {
      toast({ variant: 'destructive', title: tt(ct.fehlerEinchecken), description: e?.message })
    },
  })
  // Was in das Zahlfeld einer Gruppe getippt ist, je Eintrag
  const [anzahlFeld, setAnzahlFeld] = useState<Record<number, string>>({})

  const entries = callSheet?.entries ?? []
  // Gezählt werden Köpfe: eine Gruppe mit ihrer Kopfzahl (AP C1)
  const koepfe = (e: CallSheetEntry) => (e.gruppe ? Number(e.headcount) || 0 : 1)
  const da = (e: CallSheetEntry) => (e.gruppe ? (e.checked_in_count ?? (e.checked_in ? Number(e.headcount) : 0)) : e.checked_in ? 1 : 0)
  const checkedIn = entries.reduce((s, e) => s + da(e), 0)
  const total = entries.reduce((s, e) => s + koepfe(e), 0)
  const progressPct = total > 0 ? Math.round((checkedIn / total) * 100) : 0

  const selectedDay = shootDays?.find(d => d.id === selectedDayId)

  const sortedEntries = entries
    .slice()
    .sort((a, b) => (callMinuten(a.call_time) ?? 9999) - (callMinuten(b.call_time) ?? 9999))

  return (
    <div className="px-5 py-6 sm:p-7 max-w-6xl mx-auto animate-fade-up">
      {/* Page hero */}
      <div className="mb-8 pb-7 border-b border-border/40">
        <div className="flex items-start justify-between gap-6 flex-wrap">
          <div>
            <h1 className="font-display text-[28px] sm:text-[34px]">{tt(ct.titel)}</h1>
            <p className="text-sm text-muted-foreground/60 mt-1.5">{tt(ct.untertitel)}</p>
          </div>

          {/* Stat card */}
          <div className="rounded-xl border border-border/60 bg-card p-5 card-lift group flex items-start gap-4 min-w-[180px]">
            <div className="w-9 h-9 rounded-xl bg-muted/50 flex items-center justify-center shrink-0">
              <Users className="h-4 w-4 text-muted-foreground" />
            </div>
            <div>
              <div className="text-[2.25rem] font-bold tabular-nums leading-none">
                {selectedDayId && !loadingSheet && callSheet
                  ? <><span className="text-green-500">{checkedIn}</span><span className="text-muted-foreground/40 text-2xl"> / {total}</span></>
                  : <span className="text-muted-foreground/30">-</span>
                }
              </div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] mt-2 text-muted-foreground">{tt(ct.eingechecktZahl)}</div>
            </div>
          </div>
        </div>

        {/* Progress bar - full width, below hero text */}
        {selectedDayId && !loadingSheet && callSheet && (
          <div className="mt-6 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium">{tt(ct.anwesend).replace('{pct}', String(progressPct))}</span>
              <span>{tt(ct.vonPersonen).replace('{n}', String(checkedIn)).replace('{total}', String(total))}</span>
            </div>
            <div className="h-2 w-full rounded-full bg-muted/40 overflow-hidden">
              <div
                className="h-full rounded-full bg-green-500 transition-all duration-500"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Day selector card */}
      <div data-einfuehrung="tag" className="rounded-xl border border-border/60 bg-card p-5 mb-6">
        <div className="mb-3">
          <span className="text-[10px] font-bold uppercase tracking-[0.09em] text-muted-foreground/40">{tt(ct.drehtag)}</span>
        </div>
        {loadingDays ? (
          <Skeleton className="h-10 w-64 rounded-lg" />
        ) : (
          <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
            <Select
              value={selectedDayId ? String(selectedDayId) : ''}
              onValueChange={v => setSelectedDayId(Number(v))}
            >
              <SelectTrigger aria-label={tt(ct.drehtagWaehlen)} className="w-72">
                <SelectValue placeholder={tt(ct.drehtagWaehlen)} />
              </SelectTrigger>
              <SelectContent>
                {(shootDays ?? []).map(d => (
                  <SelectItem key={d.id} value={String(d.id)}>
                    {tt(ct.drehtagKurz).replace('{n}', tagNummer(d))} - {formatDateShort(d.date, gs)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedDay && (
              <span className="text-sm text-muted-foreground">{formatDateLong(selectedDay.date, gs)}</span>
            )}
          </div>
        )}

        {/* Hier stand ein Hinweis auf /guest/checkin/{Drehtag}. Den Pfad gibt es
            nicht (Fund 79) - die Gastlink-Funktion hat keine Oberfläche. */}
      </div>

      {/* Empty / loading states */}
      {!selectedDayId && (
        <div className="rounded-xl border border-border/60 bg-card p-16 flex flex-col items-center justify-center gap-3">
          <CheckCircle2 className="h-10 w-10 opacity-20" />
          <p className="text-sm text-muted-foreground">{tt(ct.bitteDrehtag)}</p>
        </div>
      )}

      {selectedDayId && loadingSheet && (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      )}

      {selectedDayId && !loadingSheet && callSheet === null && (
        <div className="rounded-xl border border-border/60 bg-card p-16 flex flex-col items-center justify-center gap-3">
          <Circle className="h-10 w-10 opacity-20" />
          <p className="text-sm text-muted-foreground">{tt(ct.keineDispo)}</p>
        </div>
      )}

      {selectedDayId && !loadingSheet && callSheet && (
        <div data-einfuehrung="liste" className="space-y-3">
          {entries.length === 0 && (
            <div className="rounded-xl border border-border/60 bg-card p-16 flex flex-col items-center justify-center gap-3">
              <Circle className="h-10 w-10 opacity-20" />
              <p className="text-sm text-muted-foreground">{tt(ct.keineEintraege)}</p>
            </div>
          )}

          {sortedEntries.map(entry => (
            <div
              key={entry.id}
              className={[
                'rounded-xl border p-5 transition-all duration-300',
                entry.checked_in
                  ? 'border-success/30 bg-success/[0.05]'
                  : 'border-border/60 bg-card',
              ].join(' ')}
            >
              <div className="flex items-center gap-4">
                {/* Status icon */}
                <div className="shrink-0">
                  {entry.checked_in ? (
                    <div className="w-9 h-9 rounded-xl bg-green-500/10 flex items-center justify-center">
                      <CheckCircle2 className="h-5 w-5 text-green-500" />
                    </div>
                  ) : (
                    <div className="w-9 h-9 rounded-xl bg-muted/50 flex items-center justify-center">
                      <Circle className="h-5 w-5 text-muted-foreground/40" />
                    </div>
                  )}
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-[0.95rem]">{entry.gruppe ? tt(KP.gruppeZeile).replace('{n}', String(entry.headcount)).replace('{name}', entry.person_name ?? entry.name ?? '') : (entry.person_name ?? entry.name)}</span>
                    <Badge variant={entry.person_type === 'cast' ? 'purple' : entry.person_type === 'extra' ? 'cyan' : 'blue'} className="text-[10px]">
                      {entry.person_type === 'cast' ? tt(ct.darsteller) : entry.person_type === 'extra' ? tt(ct.komparse) : tt(ct.crew)}
                    </Badge>
                    {entry.role && (
                      <span className="text-xs text-muted-foreground/60">{entry.role}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 mt-1.5 flex-wrap">
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Clock className="h-3 w-3" />
                      <span>{tt(ct.call)} <span className="font-medium tabular-nums">{formatTime(entry.call_time)}</span></span>
                    </div>
                    {entry.checked_in && entry.checked_in_at && (
                      <span className="text-xs text-green-600 dark:text-green-400 font-medium">
                        {tt(ct.eingechecktUm).replace('{zeit}', formatDateTime(entry.checked_in_at, gs))}
                      </span>
                    )}
                  </div>
                </div>

                {/* Status pill + action */}
                <div className="shrink-0 flex items-center gap-3">
                  {entry.gruppe ? (
                    // Eine Gruppe checkt mit Zahl ein: "23 von 25 da" (AP C1)
                    <>
                      <Badge variant={da(entry) > 0 ? 'green' : 'secondary'} className="text-[11px] px-2.5 py-0.5 tabular-nums">
                        {tt(KP.daVon).replace('{da}', String(da(entry))).replace('{von}', String(entry.headcount ?? 0))}
                      </Badge>
                      {darfSchreiben && (
                        <>
                          <input type="number" min={0} max={entry.headcount ?? undefined} inputMode="numeric"
                            value={anzahlFeld[entry.id] ?? String(entry.checked_in_count ?? entry.headcount ?? '')}
                            onChange={e => setAnzahlFeld(a => ({ ...a, [entry.id]: e.target.value }))}
                            aria-label={tt(KP.anzahlDa).replace('{name}', entry.person_name ?? '')}
                            className="h-8 w-16 rounded-md border border-input bg-background px-2 text-sm tabular-nums" />
                          <Button size="sm" className="shrink-0" disabled={checkinMutation.isPending}
                            onClick={() => checkinMutation.mutate({ entryId: entry.id, checkedIn: true, anzahl: Number(anzahlFeld[entry.id] ?? entry.checked_in_count ?? entry.headcount ?? 0) })}>
                            {tt(ct.einchecken)}
                          </Button>
                        </>
                      )}
                    </>
                  ) : entry.checked_in ? (
                    <>
                      <Badge variant="green" className="text-[11px] px-2.5 py-0.5">{tt(ct.eingecheckt)}</Badge>
                      {darfSchreiben && (
                        <Button size="sm" variant="ghost" className="shrink-0 text-muted-foreground"
                          onClick={() => checkinMutation.mutate({ entryId: entry.id, checkedIn: false })}
                          disabled={checkinMutation.isPending}>
                          {tt(ct.zuruecknehmen)}
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      <Badge variant="secondary" className="text-muted-foreground text-[11px] px-2.5 py-0.5">{tt(ct.ausstehend)}</Badge>
                      {darfSchreiben && <Button
                        size="sm"
                        onClick={() => checkinMutation.mutate({ entryId: entry.id, checkedIn: true })}
                        disabled={checkinMutation.isPending}
                        className="active:scale-[0.97] shrink-0"
                      >
                        {tt(ct.einchecken)}
                      </Button>}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
