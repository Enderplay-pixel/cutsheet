import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useTagWahl } from '@/lib/useTagWahl'
import { meldePapierkorb } from '@/lib/api'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { useDownload } from '@/lib/useDownload'
import { api } from '@/lib/api'
import { tagNummer } from '@/lib/units'
import { zahlText } from '@/lib/utils'
import { Plus, Download, AlertTriangle, Clock, Users, FileText, CalendarDays, Euro, User } from 'lucide-react'
import { parseISO, addDays, format } from 'date-fns'
import { useSchreibrecht } from '@/lib/useSchreibrecht'

// ─── Types ───────────────────────────────────────────────────────────────────

interface ShootDay {
  id: number
  day_number: number
  date: string
}

interface Timesheet {
  id: number
  person_id: number
  person_name: string
  person_type: 'cast' | 'crew'
  call_time: number | null
  wrap_time: number | null
  meal_penalty: boolean
  notes: string
  overtime_hours: number | null
  /** Pause in Minuten - keine Arbeitszeit (AP B3) */
  break_minutes?: number
  /** Prüfung nach der Arbeitszeit-Regel der Stammdaten, mit Fundstelle */
  befunde?: Array<{ art: 'verstoss' | 'zuschlag' | 'hinweis'; text: string; quelle: string }>
  /** Überstunden und Zuschläge in Cent - nur für die Produktion, sonst null */
  surcharge_cents?: number | null
  /** Arbeitszeit in Minuten nach der Regel der Stammdaten (ohne Pause, mit gezählter Fahrzeit) */
  arbeitszeit_minuten?: number | null
  /** Fahrzeit in Minuten (AP E8) */
  travel_minutes?: number
  /** Stand und was dieses Konto an der Zeile darf - der Server rechnet es aus (AP E8) */
  status?: Stand
  staende?: Stand[]
  darf_aendern?: boolean
  abteilung?: string
  /** Nur in der Ansicht je Person */
  date?: string
  day_number?: number
}

type Stand = 'erfasst' | 'geprueft' | 'freigegeben' | 'abgerechnet'
const STAND_NAME: Record<Stand, string> = { erfasst: 'Erfasst', geprueft: 'Geprüft', freigegeben: 'Freigegeben', abgerechnet: 'Abgerechnet' }
const STAND_STUFE: Record<Stand, number> = { erfasst: 0, geprueft: 1, freigegeben: 2, abgerechnet: 3 }
const STAND_FARBE: Record<Stand, string> = {
  erfasst: 'text-muted-foreground',
  geprueft: 'text-sky-700 dark:text-sky-300',
  freigegeben: 'text-emerald-700 dark:text-emerald-300',
  abgerechnet: 'text-violet-700 dark:text-violet-300',
}

const euro = (cent: number) => (cent / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })
const stunden = (minuten: number) => `${(Math.round(minuten / 6) / 10).toLocaleString('de-DE')} Std.`

interface Person {
  id: number
  // Stab hat `name`, Besetzung `actor_name` - vorher stand jede Darstellerin
  // als leerer Eintrag in der Auswahl (gemessen am 01.11.2026)
  name?: string
  actor_name?: string
  person_type: 'cast' | 'crew'
  department?: string
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function minutesToHHMM(minutes: number | null | undefined): string {
  if (minutes == null) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/**
 * "8", "830", "8:30", "08:30" → Minuten. Leer → null (Zeit bewusst gelöscht).
 * Unlesbar → undefined. Vorher wurde Unlesbares zu null und gespeichert -
 * gemessen am 01.11.2026: "8" getippt, der Call 14:00 auf dem Server gelöscht,
 * im Feld stand weiter "8".
 */
function parseHHMM(val: string): number | null | undefined {
  const trimmed = val.trim()
  if (!trimmed) return null
  const match = trimmed.match(/^(\d{1,2})(?::?(\d{2}))?$/)
  if (!match) return undefined
  const h = parseInt(match[1]), m = match[2] ? parseInt(match[2]) : 0
  if (h > 23 || m > 59) return undefined
  return h * 60 + m
}

/** Ruhezeit wie `ruhezeit()` im Server (lib/drehzeit.ts): Wrap vor dem Call heißt nach Mitternacht. */
function ruhezeit(wrap: number, callHeute: number | null, callMorgen: number): number {
  if (callHeute != null && wrap < callHeute) return Math.max(0, callMorgen - wrap)
  return 1440 - wrap + callMorgen
}

function calcOvertime(callMin: number | null, wrapMin: number | null, pause = 0, fahrzeit = 0): number {
  if (callMin == null || wrapMin == null) return 0
  const worked = wrapMin > callMin ? wrapMin - callMin : wrapMin + 1440 - callMin
  const standard = 10 * 60 // 10h standard day
  // Die Pause ist keine Arbeitszeit - wie der Server rechnet (AP B3); die
  // Fahrzeit nur, wenn die Stammdaten sie zählen (AP E8)
  return Math.max(0, worked - (pause > worked ? 0 : pause) + fahrzeit - standard)
}

const BEFUND_FARBE: Record<string, string> = {
  verstoss: 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30',
  zuschlag: 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30',
  hinweis: 'bg-muted text-muted-foreground border-border',
}

function formatDate(iso: string) {
  if (!iso) return ''
  return parseISO(iso).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })
}

function totalMinutesToH(mins: number) {
  return `${zahlText(mins / 60, 1)} Std.`
}

// ─── Timesheet row ────────────────────────────────────────────────────────────

function TimesheetRow({ ts, darf: schreibrecht, mitGeld, fahrzeitZaehlt, titel }: {
  ts: Timesheet; darf: boolean; mitGeld: boolean; fahrzeitZaehlt: boolean
  /** Erste Spalte in der Ansicht je Person: der Drehtag statt Name und Art */
  titel?: string
}) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  // Ab "freigegeben" ändert nur die Produktion (AP E8) - der Server sagt es je Zeile
  const darf = schreibrecht && ts.darf_aendern !== false
  const [fahrtVal, setFahrtVal] = useState(String(ts.travel_minutes ?? 0))
  // Alle Ansichten und Zähler, die an Stundenzetteln hängen
  const neuLaden = () => queryClient.invalidateQueries({ queryKey: ['timesheets'] })

  const [callVal, setCallVal] = useState(minutesToHHMM(ts.call_time))
  const [wrapVal, setWrapVal] = useState(minutesToHHMM(ts.wrap_time))
  const [pauseVal, setPauseVal] = useState(String(ts.break_minutes ?? 0))
  const [mealPenalty, setMealPenalty] = useState(ts.meal_penalty)
  const [notes, setNotes] = useState(ts.notes ?? '')

  const token = localStorage.getItem('token')
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  const updateMutation = useMutation({
    mutationFn: async (data: Partial<Timesheet>) => {
      const res = await fetch(`/api/timesheets/${ts.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(data),
      })
      // Der Grund des Servers in die Meldung (etwa "Die Pause liegt zwischen 0 und 720 Minuten")
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error || 'Fehler')
      return json?.data
    },
    onSuccess: neuLaden,
    onError: (e: any) => toast({ variant: 'destructive', title: 'Fehler beim Speichern', description: e?.message }),
  })

  const standMutation = useMutation({
    mutationFn: async (status: Stand) => {
      const res = await fetch(`/api/timesheets/${ts.id}/stand`, { method: 'POST', headers, body: JSON.stringify({ status }) })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error || 'Fehler')
      return json?.data
    },
    onSuccess: neuLaden,
    onError: (e: any) => toast({ variant: 'destructive', title: 'Stand nicht geändert', description: e?.message }),
  })

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/timesheets/${ts.id}`, { method: 'DELETE', headers })
      if (!res.ok) throw new Error('Fehler')
      meldePapierkorb(res)
    },
    onSuccess: () => {
      neuLaden()
      // Die Meldung mit "Rückgängig" kommt aus lib/loeschen.tsx (AP D2)
    },
    onError: () => toast({ variant: 'destructive', title: 'Fehler beim Löschen' }),
  })

  const callMin = parseHHMM(callVal)
  const wrapMin = parseHHMM(wrapVal)
  const pauseMin = /^\d{1,3}$/.test(pauseVal.trim()) ? Number(pauseVal.trim()) : NaN
  const fahrtMin = /^\d{1,4}$/.test(fahrtVal.trim()) ? Number(fahrtVal.trim()) : NaN
  const overtime = calcOvertime(callMin ?? null, wrapMin ?? null, Number.isFinite(pauseMin) ? pauseMin : (ts.break_minutes ?? 0),
    fahrzeitZaehlt ? (Number.isFinite(fahrtMin) ? fahrtMin : (ts.travel_minutes ?? 0)) : 0)
  const saveFahrt = () => {
    if (!Number.isFinite(fahrtMin) || fahrtMin > 1440) {
      toast({ variant: 'destructive', title: 'Fahrzeit nicht erkannt', description: 'Bitte die Fahrzeit in Minuten eingeben, 0 bis 1440.' })
      setFahrtVal(String(ts.travel_minutes ?? 0))
      return
    }
    if (fahrtMin !== (ts.travel_minutes ?? 0)) updateMutation.mutate({ travel_minutes: fahrtMin })
  }
  const stand: Stand = ts.status ?? 'erfasst'
  const staende = ts.staende ?? [stand]
  const savePause = () => {
    if (!Number.isFinite(pauseMin) || pauseMin > 720) {
      toast({ variant: 'destructive', title: 'Pause nicht erkannt', description: 'Bitte die Pause in Minuten eingeben, 0 bis 720.' })
      setPauseVal(String(ts.break_minutes ?? 0))
      return
    }
    if (pauseMin !== (ts.break_minutes ?? 0)) updateMutation.mutate({ break_minutes: pauseMin })
  }

  // Unlesbare Zeit: nicht speichern, gespeicherten Wert zurück ins Feld
  const zeitSpeichern = (feld: 'call_time' | 'wrap_time', wert: number | null | undefined, setze: (v: string) => void) => {
    if (wert === undefined) {
      toast({ variant: 'destructive', title: 'Uhrzeit nicht erkannt', description: 'Bitte als HH:MM eingeben, z. B. 08:30.' })
      setze(minutesToHHMM(ts[feld]))
      return
    }
    setze(minutesToHHMM(wert))
    if (wert !== ts[feld]) updateMutation.mutate({ [feld]: wert })
  }
  const saveCall = () => zeitSpeichern('call_time', callMin, setCallVal)
  const saveWrap = () => zeitSpeichern('wrap_time', wrapMin, setWrapVal)
  const saveNotes = () => updateMutation.mutate({ notes })
  const saveMeal = (val: boolean) => {
    setMealPenalty(val)
    updateMutation.mutate({ meal_penalty: val })
  }

  return (
    <tr className="border-b border-border/30 hover:bg-muted/20 transition-colors">
      <td className="px-4 py-3 font-medium text-sm">
        {titel ?? ts.person_name}
        {/* Befunde nach der Regel der Stammdaten (AP B3) - sie melden, sie sperren nichts */}
        {(ts.befunde ?? []).length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1">
            {(ts.befunde ?? []).map((b, i) => (
              <span key={i} title={b.text} className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${BEFUND_FARBE[b.art] ?? BEFUND_FARBE.hinweis}`}>
                {b.quelle}<span className="sr-only">: {b.text}</span>
              </span>
            ))}
          </div>
        )}
      </td>
      {titel === undefined && (
        <td className="px-4 py-3">
          <Badge variant={ts.person_type === 'cast' ? 'purple' : 'blue'} className="text-[10px] font-semibold uppercase tracking-wide">
            {ts.person_type === 'cast' ? 'Darsteller' : 'Crew'}
          </Badge>
          {ts.abteilung && <span className="block text-[10px] text-muted-foreground mt-1">{ts.abteilung}</span>}
        </td>
      )}
      <td className="px-4 py-3 w-28">
        <Input
          value={callVal}
          onChange={e => setCallVal(e.target.value)}
          onBlur={saveCall}
          disabled={!darf}
          aria-label={`Call ${ts.person_name}`}
          placeholder="08:00"
          className="h-8 text-xs font-mono w-full min-w-[4.5rem] bg-muted/30 border-border/40 focus:bg-background"
        />
      </td>
      <td className="px-4 py-3 w-28">
        <Input
          value={wrapVal}
          onChange={e => setWrapVal(e.target.value)}
          onBlur={saveWrap}
          disabled={!darf}
          aria-label={`Ende ${ts.person_name}`}
          placeholder="18:00"
          className="h-8 text-xs font-mono w-full min-w-[4.5rem] bg-muted/30 border-border/40 focus:bg-background"
        />
      </td>
      <td className="px-4 py-3 w-24">
        <Input
          value={pauseVal}
          onChange={e => setPauseVal(e.target.value)}
          onBlur={savePause}
          disabled={!darf}
          inputMode="numeric"
          aria-label={`Pause in Minuten ${ts.person_name}`}
          placeholder="45"
          className="h-8 text-xs font-mono w-full min-w-[3.5rem] bg-muted/30 border-border/40 focus:bg-background"
        />
      </td>
      <td className="px-4 py-3 w-24">
        <Input
          value={fahrtVal}
          onChange={e => setFahrtVal(e.target.value)}
          onBlur={saveFahrt}
          disabled={!darf}
          inputMode="numeric"
          aria-label={`Fahrzeit in Minuten ${ts.person_name}`}
          title={fahrzeitZaehlt ? 'Zählt als Arbeitszeit (Stammdaten)' : 'Zählt nicht als Arbeitszeit (Stammdaten)'}
          placeholder="0"
          className="h-8 text-xs font-mono w-full min-w-[3.5rem] bg-muted/30 border-border/40 focus:bg-background"
        />
      </td>
      <td className="px-4 py-3 text-center">
        {overtime > 0 ? (
          <span className="inline-flex items-center gap-1 text-red-500 font-bold text-sm tabular-nums">
            <Clock className="w-3 h-3" />
            {totalMinutesToH(overtime)}
          </span>
        ) : (
          <span className="text-muted-foreground/40 text-sm">-</span>
        )}
      </td>
      {mitGeld && (
        <td className="px-4 py-3 text-right font-mono text-sm tabular-nums">
          {ts.surcharge_cents ? euro(ts.surcharge_cents) : '-'}
        </td>
      )}
      <td className="px-4 py-3 text-center">
        <Checkbox
          checked={!!mealPenalty}
          onCheckedChange={v => saveMeal(Boolean(v))}
          disabled={!darf}
          aria-label={`Mahlzeit verspätet ${ts.person_name}`}
          className="data-[state=checked]:bg-amber-500 data-[state=checked]:border-amber-500"
        />
      </td>
      <td className="px-4 py-3 min-w-[160px]">
        <Input
          value={notes}
          onChange={e => setNotes(e.target.value)}
          onBlur={saveNotes}
          disabled={!darf}
          aria-label={`Notizen ${ts.person_name}`}
          placeholder="Notizen…"
          className="h-8 text-xs w-full bg-muted/30 border-border/40 focus:bg-background"
        />
      </td>
      <td className="px-4 py-3 w-36">
        {/* Stand (AP E8): wählbar ist, was dieses Konto setzen darf */}
        <Select value={stand} onValueChange={v => v !== stand && standMutation.mutate(v as Stand)}
          disabled={!schreibrecht || staende.length < 2 || standMutation.isPending}>
          <SelectTrigger aria-label={`Stand ${ts.person_name}`} className={`h-8 min-w-[7.5rem] text-xs font-medium bg-muted/30 border-border/40 ${STAND_FARBE[stand]}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {staende.map(s => <SelectItem key={s} value={s}>{STAND_NAME[s]}</SelectItem>)}
          </SelectContent>
        </Select>
      </td>
      <td className="px-4 py-3">
        {/* In den Papierkorb, danach Rückgängig (AP D2) */}
        {darf && (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive/60 hover:text-destructive hover:bg-destructive/10 text-xs active:scale-[0.97]"
            onClick={() => deleteMutation.mutate()}
            disabled={deleteMutation.isPending}
            aria-label={`Eintrag von ${ts.person_name} löschen`}
          >
            Löschen
          </Button>
        )}
      </td>
    </tr>
  )
}

// ─── Add dialog ───────────────────────────────────────────────────────────────

function AddTimesheetDialog({
  open,
  onClose,
  dayId,
  pid,
}: {
  open: boolean
  onClose: () => void
  dayId: number
  pid: number
}) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [personId, setPersonId] = useState('')
  const [personType, setPersonType] = useState<'cast' | 'crew'>('crew')
  const [callVal, setCallVal] = useState('')
  const [wrapVal, setWrapVal] = useState('')

  const token = localStorage.getItem('token')
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  const { data: cast } = useQuery<Person[]>({
    queryKey: ['cast', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/cast`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })

  const { data: crew } = useQuery<Person[]>({
    queryKey: ['crew', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/crew`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })

  const callMin = parseHHMM(callVal)
  const wrapMin = parseHHMM(wrapVal)
  const zeitFalsch = callMin === undefined || wrapMin === undefined

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/shoot-days/${dayId}/timesheets`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          person_id: Number(personId),
          person_type: personType,
          call_time: callMin,
          wrap_time: wrapMin,
        }),
      })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['timesheets'] })
      toast({ title: 'Eintrag erstellt' })
      onClose()
    },
    onError: () => toast({ variant: 'destructive', title: 'Fehler beim Erstellen' }),
  })

  const persons = personType === 'cast' ? (cast ?? []) : (crew ?? [])

  return (
    <Dialog open={open} onOpenChange={v => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Stundenzettel hinzufügen</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1">
            <label className="text-sm font-medium">Typ</label>
            <Select value={personType} onValueChange={v => { setPersonType(v as 'cast' | 'crew'); setPersonId('') }}>
              <SelectTrigger aria-label="Typ">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cast">Darsteller</SelectItem>
                <SelectItem value="crew">Crew</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Person</label>
            <Select value={personId} onValueChange={setPersonId}>
              <SelectTrigger aria-label="Person">
                <SelectValue placeholder="Person auswählen…" />
              </SelectTrigger>
              <SelectContent>
                {persons.map(p => (
                  <SelectItem key={p.id} value={String(p.id)}>{p.name ?? p.actor_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-sm font-medium">Call (HH:MM)</label>
              <Input value={callVal} onChange={e => setCallVal(e.target.value)} placeholder="08:00" aria-label="Call" aria-invalid={callMin === undefined} className="font-mono" />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium">Ende (HH:MM)</label>
              <Input value={wrapVal} onChange={e => setWrapVal(e.target.value)} placeholder="18:00" aria-label="Ende" aria-invalid={wrapMin === undefined} className="font-mono" />
            </div>
          </div>
          {zeitFalsch && <p className="text-xs text-destructive">Uhrzeit bitte als HH:MM eingeben, z. B. 08:30.</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} className="active:scale-[0.97]">Abbrechen</Button>
          <Button onClick={() => createMutation.mutate()} disabled={!personId || zeitFalsch || createMutation.isPending} className="active:scale-[0.97]">
            Erstellen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export function Component() {
  const { projectId: id } = useParams<{ projectId: string }>()
  const pid = Number(id)
  const download = useDownload()
  // Zuschlag in Euro nur für die Produktion (Gagenschutz, AP B3)
  const { darfSchreiben, siehtGagen } = useSchreibrecht()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [showAdd, setShowAdd] = useState(false)
  // Ansicht je Drehtag (alle Personen) oder je Person (alle Tage) - AP E8
  const [ansicht, setAnsicht] = useState<'tag' | 'person'>('tag')
  const [personKey, setPersonKey] = useState('')
  // Sammelfreigabe: alle Zettel des Tags, auf Wunsch nur einer Abteilung - auch über alle Tage
  const [abteilung, setAbteilung] = useState('')
  const [umfang, setUmfang] = useState<'tag' | 'alle'>('tag')

  const token = localStorage.getItem('token')
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  const { data: shootDays } = useQuery<ShootDay[]>({
    queryKey: ['shoot-days', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/shoot-days`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })
  // ?tag={id} vom Dashboard, sonst der letzte Tag bis heute (AP DA9)
  const [selectedDayId, setSelectedDayId] = useTagWahl(shootDays)

  const { data: timesheets, isLoading } = useQuery<Timesheet[]>({
    queryKey: ['timesheets', selectedDayId],
    queryFn: async () => {
      if (!selectedDayId) return []
      const res = await fetch(`/api/shoot-days/${selectedDayId}/timesheets`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
    enabled: !!selectedDayId,
  })

  const sheets = timesheets ?? []
  const selectedDay = (shootDays ?? []).find(d => d.id === selectedDayId)

  const { data: castListe } = useQuery<Person[]>({
    queryKey: ['cast', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/cast`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })
  const { data: crewListe } = useQuery<Person[]>({
    queryKey: ['crew', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/crew`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
  })
  const abteilungen = [...new Set((crewListe ?? []).map(c => (c.department ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'))

  // Ansicht je Person
  const [personArt, personId] = personKey ? personKey.split(':') : ['', '']
  const { data: personSheets, isLoading: personLaedt } = useQuery<Timesheet[]>({
    queryKey: ['timesheets', 'person', personKey],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/timesheets?person_type=${personArt}&person_id=${personId}`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
    enabled: ansicht === 'person' && !!personKey,
  })

  // Wie viele Zettel noch nicht freigegeben sind - der Lohnexport nimmt sie nicht mit
  const { data: staende } = useQuery<{ nicht_freigegeben: number }>({
    queryKey: ['timesheets', 'staende', pid],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${pid}/timesheets/staende`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
    enabled: siehtGagen,
  })

  const sammelMutation = useMutation({
    mutationFn: async (status: Stand) => {
      const res = await fetch(`/api/projects/${pid}/timesheets/stand`, {
        method: 'POST', headers,
        body: JSON.stringify({ status, ...(umfang === 'tag' || !abteilung ? { shoot_day_id: selectedDayId } : {}), ...(abteilung ? { department: abteilung } : {}) }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error || 'Fehler')
      return json?.data as { geaendert: number; schon: number; ohne_recht: number; status: Stand }
    },
    onSuccess: (d) => {
      queryClient.invalidateQueries({ queryKey: ['timesheets'] })
      const rest = [d.schon > 0 ? `${d.schon} schon so weit` : '', d.ohne_recht > 0 ? `${d.ohne_recht} ohne Berechtigung übersprungen` : ''].filter(Boolean).join(', ')
      toast({ title: `${d.geaendert} Stundenzettel ${STAND_NAME[d.status].toLowerCase()}`, description: rest || undefined })
    },
    onError: (e: any) => toast({ variant: 'destructive', title: 'Nichts geändert', description: e?.message }),
  })

  // Ruhezeit aus den Stammdaten (Mindest-Ruhezeit), wie im Konfliktradar
  const { data: projekt } = useQuery({ queryKey: ['project', pid], queryFn: () => api.projects.get(pid) })
  const mindestRuhe = ((projekt as any)?.settings?.turnaround_hours ?? 11) * 60
  const fahrzeitZaehlt = (projekt as any)?.settings?.travel_counts === true
  // Der Drehtag am folgenden Kalendertag, falls es einen gibt
  const folgetag = selectedDay?.date
    ? (shootDays ?? []).find(d => d.date === format(addDays(parseISO(selectedDay.date), 1), 'yyyy-MM-dd'))
    : undefined
  const { data: folgeSheets } = useQuery<Timesheet[]>({
    queryKey: ['timesheets', folgetag?.id ?? null],
    queryFn: async () => {
      const res = await fetch(`/api/shoot-days/${folgetag!.id}/timesheets`, { headers })
      if (!res.ok) throw new Error('Fehler')
      return (await res.json()).data
    },
    enabled: !!folgetag,
  })

  // Summary stats
  const fahrt = (ts: Timesheet) => (fahrzeitZaehlt ? ts.travel_minutes ?? 0 : 0)
  const totalOvertimeMins = sheets.reduce((sum, ts) => {
    return sum + calcOvertime(ts.call_time, ts.wrap_time, ts.break_minutes ?? 0, fahrt(ts))
  }, 0)
  const countWithOT = sheets.filter(ts => calcOvertime(ts.call_time, ts.wrap_time, ts.break_minutes ?? 0, fahrt(ts)) > 0).length
  // Summen nach der Rechnung des Servers (Arbeitszeit-Regel der Stammdaten)
  const summe = (liste: Timesheet[]) => ({
    minuten: liste.reduce((s, ts) => s + (ts.arbeitszeit_minuten ?? 0), 0),
    ueberstunden: liste.reduce((s, ts) => s + Number(ts.overtime_hours ?? 0), 0),
    cent: liste.reduce((s, ts) => s + (ts.surcharge_cents ?? 0), 0),
  })
  const tagSumme = summe(sheets)
  const kannPruefen = sheets.some(ts => ts.status === 'erfasst' && ts.staende?.includes('geprueft'))
  const kannFreigeben = sheets.some(ts => STAND_STUFE[ts.status ?? 'erfasst'] < 2 && ts.staende?.includes('freigegeben'))

  /**
   * Ruhezeit je Person. Vorher: "Wrap ab 22:00" als Faustregel - ein Wrap nach
   * Mitternacht (01:00 steht als 60) fiel nie darunter, gemessen am 01.11.2026:
   * Wrap 22:30 wurde gemeldet, Wrap 01:00 nicht. Jetzt mit dem echten Call am
   * Folgetag, sonst der früheste erlaubte Call.
   */
  const ruheWarnungen = sheets.flatMap(ts => {
    if (ts.wrap_time == null) return []
    const morgen = (folgeSheets ?? []).find(f => f.person_type === ts.person_type && f.person_id === ts.person_id && f.call_time != null)
    if (morgen) {
      const ruhe = ruhezeit(ts.wrap_time, ts.call_time, morgen.call_time!)
      return ruhe < mindestRuhe
        ? [`${ts.person_name}: ${(ruhe / 60).toFixed(1).replace('.', ',')} h zwischen Ende ${minutesToHHMM(ts.wrap_time)} und Call ${minutesToHHMM(morgen.call_time)} am Folgetag`]
        : []
    }
    // Ohne Call am Folgetag: spät heißt, die Ruhezeit reicht in den Vormittag
    const nachMitternacht = ts.call_time != null && ts.wrap_time < ts.call_time
    const fruehesterCall = (ts.wrap_time + mindestRuhe) % 1440
    return nachMitternacht || ts.wrap_time >= 22 * 60
      ? [`${ts.person_name}: Ende ${minutesToHHMM(ts.wrap_time)}, frühester Call am Folgetag ${minutesToHHMM(fruehesterCall)}`]
      : []
  })

  return (
    <div className="px-5 py-6 sm:p-7 max-w-6xl mx-auto animate-fade-up">
      {/* Page hero */}
      <div className="mb-8 pb-7 border-b border-border/40 flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-[28px] sm:text-[34px]">Stundenzettel</h1>
          <p className="text-sm text-muted-foreground/60 mt-1.5">Call und Ende, Überstunden und verspätete Mahlzeiten</p>
        </div>
        <div data-einfuehrung="aktionen" className="flex flex-wrap gap-2 shrink-0 justify-end">
          {/* Über useDownload mit Token: der frühere direkte Link lief ohne
              Anmeldung und endete immer mit 401 */}
          <Button
            variant="outline"
            size="sm"
            className="active:scale-[0.97]"
            onClick={() => download(`/api/projects/${pid}/timesheets/export.csv`, 'timesheets.csv')}
          >
            <Download className="mr-2 h-4 w-4" />
            CSV exportieren
          </Button>
          {/* Nur für die Produktion: alle anderen bekamen beim Klick 403 (gemessen 15.11.2026, AP B3) */}
          {siehtGagen && <Button
            variant="outline"
            size="sm"
            className="active:scale-[0.97]"
            title="Drehtage laut Drehplan, Dispo und Stundenzetteln × Tagesgage, dazu Haltetage, Überstunden, Zuschläge und Befunde nach der Arbeitszeit-Regel der Stammdaten - für die Lohnbuchhaltung"
            onClick={() => download(api.payroll.export(pid), 'lohnexport.csv')}
          >
            <FileText className="mr-2 h-4 w-4" />
            Lohnexport
          </Button>}
        </div>
      </div>

      {/* Der Lohnexport nimmt nur freigegebene Zettel - die übrigen nicht still weglassen (AP E8) */}
      {siehtGagen && (staende?.nicht_freigegeben ?? 0) > 0 && (
        <p role="status" className="mb-6 -mt-3 text-xs text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
          {staende!.nicht_freigegeben === 1 ? '1 Stundenzettel ist' : `${staende!.nicht_freigegeben} Stundenzettel sind`} noch nicht freigegeben.
          Der Lohnexport nimmt nur freigegebene - Überstunden, Zuschläge, Befunde und Drehtage aus diesen Zetteln fehlen dort, bis die Produktion sie freigibt.
        </p>
      )}

      {/* Ansicht je Drehtag oder je Person (AP E8) */}
      <div role="tablist" aria-label="Ansicht" className="mb-4 inline-flex rounded-lg border border-border/60 bg-muted/30 p-0.5">
        {([['tag', 'Je Drehtag', CalendarDays], ['person', 'Je Person', User]] as const).map(([wert, name, Icon]) => (
          <button key={wert} type="button" role="tab" aria-selected={ansicht === wert} onClick={() => setAnsicht(wert)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${ansicht === wert ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
            <Icon className="w-3.5 h-3.5" />{name}
          </button>
        ))}
      </div>

      {ansicht === 'person' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-border/60 bg-card p-5 flex flex-col sm:flex-row gap-4 items-start sm:items-center">
            <Select value={personKey} onValueChange={setPersonKey}>
              <SelectTrigger className="w-full sm:w-72 bg-muted/30 border-border/40" aria-label="Person">
                <SelectValue placeholder="Person auswählen…" />
              </SelectTrigger>
              <SelectContent>
                {(crewListe ?? []).map(p => <SelectItem key={`crew:${p.id}`} value={`crew:${p.id}`}>{p.name}{p.department ? ` · ${p.department}` : ''}</SelectItem>)}
                {(castListe ?? []).map(p => <SelectItem key={`cast:${p.id}`} value={`cast:${p.id}`}>{p.actor_name ?? p.name} · Darsteller</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {!personKey && (
            <div className="text-center py-16 text-muted-foreground/40">
              <User className="w-10 h-10 mx-auto mb-3 opacity-30" />
              <p className="text-sm">Bitte eine Person auswählen</p>
            </div>
          )}
          {personKey && personLaedt && <Skeleton className="h-24 w-full rounded-xl" />}
          {personKey && !personLaedt && (personSheets ?? []).length === 0 && (
            <p className="text-center py-16 text-sm text-muted-foreground/60">Für diese Person gibt es noch keine Stundenzettel.</p>
          )}
          {personKey && !personLaedt && (personSheets ?? []).length > 0 && (() => {
            const liste = personSheets!
            const s = summe(liste)
            return (
              <div>
                <p role="status" className="text-sm mb-3">
                  <span className="font-semibold">{liste.length} {liste.length === 1 ? 'Tag' : 'Tage'}</span>
                  <span className="text-muted-foreground"> · {stunden(s.minuten)} · {stunden(s.ueberstunden * 60)} Überstunden{siehtGagen ? ` · Zuschlag ${euro(s.cent)}` : ''}</span>
                </p>
                <div className="rounded-xl border border-border/60 bg-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-muted/30 border-b border-border/40">
                          <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Drehtag</th>
                          <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Call</th>
                          <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Ende</th>
                          <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Pause (Min.)</th>
                          <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Fahrt (Min.)</th>
                          <th className="px-4 py-3 text-center text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Überstunden</th>
                          {siehtGagen && <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Zuschlag €</th>}
                          <th className="px-4 py-3 text-center text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Mahlzeit verspätet</th>
                          <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Notizen</th>
                          <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Stand</th>
                          <th className="px-4 py-3 w-20" />
                        </tr>
                      </thead>
                      <tbody>
                        {liste.map(ts => (
                          <TimesheetRow key={ts.id} ts={ts} darf={darfSchreiben} mitGeld={siehtGagen} fahrzeitZaehlt={fahrzeitZaehlt}
                            titel={`DT ${ts.day_number ?? '?'} · ${formatDate(String(ts.date ?? '').slice(0, 10))}`} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )
          })()}
        </div>
      )}

      {ansicht === 'tag' && (<>

      {/* Day selector card */}
      <div data-einfuehrung="tag" className="mb-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.09em] text-muted-foreground/40 mb-3">Drehtag auswählen</p>
        <div className="rounded-xl border border-border/60 bg-card p-5 flex flex-col sm:flex-row gap-4 items-start sm:items-center">
          <div className="w-9 h-9 rounded-xl bg-muted/50 flex items-center justify-center shrink-0">
            <CalendarDays className="w-4 h-4 text-muted-foreground/70" />
          </div>
          <div className="flex-1 min-w-0">
            <Select
              value={selectedDayId ? String(selectedDayId) : ''}
              onValueChange={v => setSelectedDayId(Number(v))}
            >
              <SelectTrigger className="w-full sm:w-72 bg-muted/30 border-border/40" aria-label="Drehtag">
                <SelectValue placeholder="Drehtag auswählen…" />
              </SelectTrigger>
              <SelectContent>
                {(shootDays ?? []).map(d => (
                  <SelectItem key={d.id} value={String(d.id)}>
                    DT {tagNummer(d)} - {formatDate(d.date)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {selectedDayId && darfSchreiben && (
            <Button size="sm" onClick={() => setShowAdd(true)} className="active:scale-[0.97]">
              <Plus className="mr-2 h-4 w-4" />
              Eintrag hinzufügen
            </Button>
          )}
        </div>
      </div>

      {!selectedDayId && (
        <div className="text-center py-20 text-muted-foreground/40">
          <CalendarDays className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p className="text-sm">Bitte einen Drehtag auswählen</p>
        </div>
      )}

      {selectedDayId && isLoading && (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-12 w-full rounded-xl" />)}
        </div>
      )}

      {selectedDayId && !isLoading && (
        <div className="space-y-6">
          {/* Stat cards */}
          {sheets.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.09em] text-muted-foreground/40 mb-3">Übersicht</p>
              <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${siehtGagen ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
                <div className="rounded-xl border border-border/60 bg-card p-5 card-lift group">
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-9 h-9 rounded-xl bg-muted/50 flex items-center justify-center">
                      <Clock className="w-4 h-4 text-muted-foreground/70" />
                    </div>
                  </div>
                  <div className="text-[2.25rem] font-bold tabular-nums leading-none mb-1">
                    {totalMinutesToH(tagSumme.minuten)}
                  </div>
                  <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/60">
                    Gesamt Stunden
                  </div>
                </div>

                <div className="rounded-xl border border-border/60 bg-card p-5 card-lift group">
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-9 h-9 rounded-xl bg-red-500/10 flex items-center justify-center">
                      <Clock className="w-4 h-4 text-red-500" />
                    </div>
                  </div>
                  <div className="text-[2.25rem] font-bold tabular-nums text-red-500 leading-none mb-1">
                    {totalMinutesToH(totalOvertimeMins)}
                  </div>
                  <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/60">
                    Gesamt Überstunden
                  </div>
                </div>

                <div className="rounded-xl border border-border/60 bg-card p-5 card-lift group">
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-9 h-9 rounded-xl bg-muted/50 flex items-center justify-center">
                      <Users className="w-4 h-4 text-muted-foreground/70" />
                    </div>
                  </div>
                  <div className="text-[2.25rem] font-bold tabular-nums leading-none mb-1">
                    {countWithOT}
                  </div>
                  <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/60">
                    Personen mit Überstunden
                  </div>
                </div>

                <div className="rounded-xl border border-border/60 bg-card p-5 card-lift group">
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-9 h-9 rounded-xl bg-muted/50 flex items-center justify-center">
                      <FileText className="w-4 h-4 text-muted-foreground/70" />
                    </div>
                  </div>
                  <div className="text-[2.25rem] font-bold tabular-nums leading-none mb-1">
                    {sheets.length}
                  </div>
                  <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/60">
                    Einträge gesamt
                  </div>
                </div>

                {siehtGagen && (
                  <div className="rounded-xl border border-border/60 bg-card p-5 card-lift group">
                    <div className="flex items-center gap-3 mb-3">
                      <div className="w-9 h-9 rounded-xl bg-amber-500/10 flex items-center justify-center">
                        <Euro className="w-4 h-4 text-amber-600" />
                      </div>
                    </div>
                    <div className="text-[2.25rem] font-bold tabular-nums leading-none mb-1">
                      {euro(tagSumme.cent)}
                    </div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/60">
                      Zuschlag gesamt
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Turnaround warnings */}
          {ruheWarnungen.length > 0 && (
            <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-4 flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-red-500/10 flex items-center justify-center shrink-0 mt-0.5">
                <AlertTriangle className="h-4 w-4 text-red-500" />
              </div>
              <div className="text-sm pt-0.5">
                <span className="font-semibold text-red-600 dark:text-red-400">Ruhezeit unterschritten (mindestens {mindestRuhe / 60} h):</span>
                <ul className="text-muted-foreground mt-1 space-y-0.5">
                  {ruheWarnungen.map(w => <li key={w}>{w}</li>)}
                </ul>
              </div>
            </div>
          )}

          {/* Table */}
          {sheets.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground/40">
              <FileText className="w-10 h-10 mx-auto mb-3 opacity-30" />
              <p className="text-sm">Keine Stundenzettel für diesen Drehtag</p>
              {darfSchreiben && (
                <Button size="sm" className="mt-4 active:scale-[0.97]" onClick={() => setShowAdd(true)}>
                  <Plus className="mr-2 h-4 w-4" />
                  Ersten Eintrag hinzufügen
                </Button>
              )}
            </div>
          ) : (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.09em] text-muted-foreground/40 mb-3">
                Einträge{selectedDay ? ` - DT ${tagNummer(selectedDay)} · ${formatDate(selectedDay.date)}` : ''}
              </p>
              {/* Sammelfreigabe (AP E8): alle Zettel des Tags, auf Wunsch einer Abteilung */}
              {darfSchreiben && (kannPruefen || kannFreigeben) && (
                <div data-einfuehrung="freigabe" className="flex flex-wrap items-center gap-2 mb-3">
                  <Select value={abteilung || '__alle'} onValueChange={v => setAbteilung(v === '__alle' ? '' : v)}>
                    <SelectTrigger className="h-8 w-48 text-xs bg-muted/30 border-border/40" aria-label="Abteilung für die Sammelfreigabe">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__alle">Alle Abteilungen</SelectItem>
                      {abteilungen.map(a => <SelectItem key={a} value={a}>{a}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {abteilung && (
                    <Select value={umfang} onValueChange={v => setUmfang(v as 'tag' | 'alle')}>
                      <SelectTrigger className="h-8 w-44 text-xs bg-muted/30 border-border/40" aria-label="Umfang der Sammelfreigabe">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="tag">Nur dieser Drehtag</SelectItem>
                        <SelectItem value="alle">Alle Drehtage</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                  {kannPruefen && (
                    <Button variant="outline" size="sm" className="h-8 text-xs active:scale-[0.97]" disabled={sammelMutation.isPending}
                      onClick={() => sammelMutation.mutate('geprueft')}>Alle prüfen</Button>
                  )}
                  {kannFreigeben && (
                    <Button size="sm" className="h-8 text-xs active:scale-[0.97]" disabled={sammelMutation.isPending}
                      onClick={() => sammelMutation.mutate('freigegeben')}>Alle freigeben</Button>
                  )}
                </div>
              )}
              <div data-einfuehrung="eintraege" className="rounded-xl border border-border/60 bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/30 border-b border-border/40">
                        <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Name</th>
                        <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Typ</th>
                        <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Call</th>
                        <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Ende</th>
                        <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Pause (Min.)</th>
                        <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Fahrt (Min.)</th>
                        <th className="px-4 py-3 text-center text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Überstunden</th>
                        {siehtGagen && <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Zuschlag €</th>}
                        <th className="px-4 py-3 text-center text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Mahlzeit verspätet</th>
                        <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Notizen</th>
                        <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Stand</th>
                        <th className="px-4 py-3 w-20" />
                      </tr>
                    </thead>
                    <tbody>
                      {sheets.map(ts => (
                        <TimesheetRow key={ts.id} ts={ts} darf={darfSchreiben} mitGeld={siehtGagen} fahrzeitZaehlt={fahrzeitZaehlt} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      </>)}

      {showAdd && selectedDayId && (
        <AddTimesheetDialog
          open={showAdd}
          onClose={() => setShowAdd(false)}
          dayId={selectedDayId}
          pid={pid}
        />
      )}
    </div>
  )
}
