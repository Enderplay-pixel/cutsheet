import { useState, useEffect, useRef, Fragment } from 'react'
import { komparsenT as KP } from '@/lib/texte/Komparsen'
import { rueckfrage } from '@/components/ui/rueckfrage'
import { useAutosave, erstAllesSpeichern } from '@/lib/speicherstand'
import { mitOffenen, ohneGesendete } from '@/lib/offeneFelder'
import { FahrdispoBlock } from '@/components/dispo/FahrdispoBlock'
import { fahrT } from '@/lib/texte/Fahrdispo'
import { vorstopp, zeitText } from '@/lib/vorstopp'
import { vorstoppT } from '@/lib/texte/Vorstopp'
import { coverT } from '@/lib/texte/CoverSets'
import { useUnits, mitUnit } from '@/lib/units'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { useDownload } from '@/lib/useDownload'
import { formatDate, formatDateLong, cn, eighthsToString, szenenArt, SZENEN_ARTEN, type SzenenArt, parseTime, formatTime } from '@/lib/utils'
import {
  ChevronLeft, ChevronRight, MapPin, Clock, Users,
  Plus, Minus, ClipboardList, Save, Download, Trash2, Clapperboard,
  CloudSun, Sunrise, Sunset, Film, Send, Eye, CheckCircle2, AlertTriangle, FileText, Link2, HeartPulse, Umbrella
} from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle
} from '@/components/ui/dialog'
import { TimeInput } from '@/components/ui/time-input'
import { useT, useGebietsschema } from '@/lib/useT'
import { dispoT, uiT, scenesT } from '@/lib/i18n'
import { tagesdispoT as D } from '@/lib/texte/Tagesdispo'
import { dashboardT, fuellen, wetterLageT } from '@/lib/texte/Dashboard'
import { grundText, standZeile, vorhersageZeile, type Vorhersage } from '@/lib/wetter'
import { ToastAction } from '@/components/ui/toast'
import { track } from '@/lib/analytics'
import { useSchreibrecht } from '@/lib/useSchreibrecht'
import { SeitenBloecke } from '@/components/arbeitsplatz/SeitenBloecke'
import { bloeckeT } from '@/lib/texte/Arbeitsplatz'
import { kopfT as KT } from '@/lib/texte/DispoKopf'
import { stromquelleT, einheitT } from '@/lib/texte/Umweltdaten'

// ─── Dispo versenden ─────────────────────────────────────────────────────────

function entryStatus(e: any): { label: typeof D.statusBestaetigt; cls: string; icon: any } | null {
  if (e.confirmed_at) return { label: D.statusBestaetigt, cls: 'text-success', icon: CheckCircle2 }
  if (e.viewed_at) return { label: D.statusGesehen, cls: 'text-info', icon: Eye }
  if (e.sent_at) return { label: D.statusVersendet, cls: 'text-muted-foreground', icon: Send }
  return null
}

function SendDispoButton({ dayId, entries, onSent }: {
  dayId: number
  entries: any[]
  onSent: () => void
}) {
  const [open, setOpen] = useState(false)
  const { toast } = useToast()
  const tt = useT()
  const gs = useGebietsschema()

  // Leer heisst sofort. Mit Zeitpunkt wandert die Dispo in den Postausgang und
  // geht am Vorabend raus, ohne dass jemand um 20 Uhr am Rechner sitzen muss.
  const [zeitpunkt, setZeitpunkt] = useState('')

  const sendMutation = useMutation({
    mutationFn: () => api.callsheetSend.send(dayId, zeitpunkt ? new Date(zeitpunkt).toISOString() : undefined),
    onSuccess: (result) => {
      track('call_sheet_sent', { recipients: result.sent + (result.queued || 0) })
      setOpen(false)
      onSent()
      if (result.scheduled_for) {
        toast({
          title: tt(result.queued === 1 ? D.eingeplantEine : D.eingeplantMehr).replace('{n}', String(result.queued)),
          description: tt(D.versandAm).replace('{zeit}', new Date(result.scheduled_for).toLocaleString(gs, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })),
        })
        return
      }
      // Ohne Mailserver geht keine Dispo hinaus - nicht als "Testadresse" zählen
      if (result.smtp_configured === false) {
        toast({ variant: 'destructive', title: tt(D.ohneMailserver), description: tt(D.ohneMailserverText) })
        return
      }
      toast({
        title: tt(result.sent === 1 ? D.versendetEine : D.versendetMehr).replace('{n}', String(result.sent)),
        description: [
          result.queued > 0 && tt(D.warteschlange).replace('{n}', String(result.queued)),
          (result.nicht_zustellbar ?? 0) > 0 && tt(D.testadresse).replace('{n}', String(result.nicht_zustellbar)),
          result.skipped_no_email.length > 0 && tt(D.ohneMail).replace('{namen}', result.skipped_no_email.join(', ')),
          result.failed.length > 0 && tt(D.fehlgeschlagen).replace('{namen}', result.failed.join(', ')),
        ].filter(Boolean).join(' · ') || tt(D.alleErreicht),
      })
    },
    onError: (e: any) => {
      setOpen(false)
      toast({ variant: 'destructive', title: tt(D.versandFehler), description: e.message })
    },
  })

  const withEmail = entries.filter((e: any) => e.email || e.person_email)
  const recipientCount = withEmail.length
  // Server löst E-Mails selbst auf - die Client-Zählung ist nur eine Vorschau;
  // wenn der Call Sheet-Endpoint keine E-Mails liefert, zeigen wir alle Einträge.
  const previewEntries = recipientCount > 0 ? withEmail : entries

  return (
    <>
      <Button size="sm" className="gap-1.5" data-einfuehrung="versenden" onClick={() => setOpen(true)} disabled={entries.length === 0}>
        <Send className="w-3.5 h-3.5" />
        {tt(D.versenden)}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{tt(D.versenden)}</DialogTitle>
            <DialogDescription>{tt(D.versendenText)}</DialogDescription>
          </DialogHeader>

          <div className="max-h-56 overflow-y-auto rounded-lg border border-border/60 divide-y divide-border/40">
            {previewEntries.map((e: any) => (
              <div key={e.id} className="flex items-center gap-2.5 px-3 py-2 text-sm">
                <span className="font-medium flex-1 truncate">{e.person_name || e.name || '-'}</span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {e.call_time != null ? `${String(Math.floor(e.call_time / 60)).padStart(2, '0')}:${String(e.call_time % 60).padStart(2, '0')}` : ''}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-start gap-2 text-[12px] text-muted-foreground">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-warning" />
            <span>{tt(D.ohneMailHinweis)}</span>
          </div>

          <div className="space-y-1">
            <label className="text-[12px] text-muted-foreground" htmlFor="dispo-zeitpunkt">
              {tt(D.spaeter)}
            </label>
            <Input id="dispo-zeitpunkt" type="datetime-local" value={zeitpunkt}
              onChange={e => setZeitpunkt(e.target.value)} className="h-8 text-sm" />
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>{tt(D.abbrechen)}</Button>
            <Button onClick={() => sendMutation.mutate()} disabled={sendMutation.isPending} className="gap-1.5">
              <Send className="w-3.5 h-3.5" />
              {sendMutation.isPending
                ? tt(zeitpunkt ? D.wirdEingeplant : D.wirdVersendet)
                : tt(zeitpunkt ? D.einplanen : D.jetztVersenden)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ─── helpers ────────────────────────────────────────────────────────────────

/**
 * Farben wie im Drehplan und in der Szenenübersicht (index.css, `.szene-*`,
 * Einteilung `szenenArt` in lib/utils.ts). Bis zum 03.11.2026 hatte die Dispo
 * ein eigenes Schema: Orange hieß hier Innen-Nacht, im Drehplan Innen-Tag.
 */
function szenenFarbe(art: SzenenArt) {
  return {
    strip: cn(`szene-${art}`, 'szene-punkt'),
    row: cn(`szene-${art}`, 'szene-flaeche'),
    badge: cn(`szene-${art}`, 'szene-marke'),
  }
}
const LEGENDE: Record<SzenenArt, keyof typeof D> = {
  'int-tag': 'intTag', 'ext-tag': 'extTag', 'int-nacht': 'intNacht', 'ext-nacht': 'extNacht',
}

// ─── Add-person inline panel ─────────────────────────────────────────────────

function AddPersonPanel({
  callSheet, projectId, onAdded, onClose
}: {
  callSheet: any; projectId: number; onAdded: () => void; onClose: () => void
}) {
  const tt = useT()
  const { data: crew } = useQuery({
    queryKey: ['crew', projectId],
    queryFn: () => api.crew.list(projectId),
  })
  const { data: castList } = useQuery({
    queryKey: ['cast', projectId],
    queryFn: () => api.cast.list(projectId),
  })
  const { data: extras } = useQuery({
    queryKey: ['extras', projectId],
    queryFn: () => api.extras.list(projectId),
  })
  const queryClient = useQueryClient()

  const addEntryMutation = useMutation({
    mutationFn: (data: { person_type: string; person_id: number; call_time: number }) =>
      api.callSheets.addEntry(callSheet.id, data),
    onSuccess: () => {
      // Die Komparsenliste zeigt die Drehtage aus der Dispo
      queryClient.invalidateQueries({ queryKey: ['extras', projectId] })
      onAdded()
    },
  })

  const assignedIds = new Set((callSheet?.entries || []).map((e: any) => `${e.person_type}:${e.person_id}`))
  const availableCrew = (crew || []).filter((c: any) => !assignedIds.has(`crew:${c.id}`))
  const availableCast = (castList || []).filter((c: any) => !assignedIds.has(`cast:${c.id}`))
  const availableExtras = (extras || []).filter((c: any) => !assignedIds.has(`extra:${c.id}`))
  const defaultCall = callSheet?.general_call || 480

  return (
    <div className="p-4 border border-border/60 rounded-xl bg-muted/20 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          {tt(dispoT.addPerson)}
        </span>
        <button onClick={onClose} aria-label={tt(D.schliessen)} className="text-xs text-muted-foreground hover:text-foreground">✕</button>
      </div>

      {availableCast.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-[11px] font-medium text-muted-foreground/60 uppercase tracking-wide">
              {tt(dispoT.castSection)}
            </p>
            <button
              disabled={addEntryMutation.isPending}
              onClick={() => availableCast.forEach(c => addEntryMutation.mutate({ person_type: 'cast', person_id: c.id, call_time: defaultCall }))}
              className="text-[11px] text-primary hover:underline disabled:opacity-50 disabled:cursor-wait"
            >
              {tt(D.alleHinzufuegen)}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {availableCast.map((c: any) => (
              <button key={c.id}
                disabled={addEntryMutation.isPending}
                onClick={() => addEntryMutation.mutate({ person_type: 'cast', person_id: c.id, call_time: defaultCall })}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-primary/30 text-xs hover:border-primary/60 hover:bg-primary/10 transition-colors bg-card disabled:opacity-50 disabled:cursor-wait"
              >
                <Plus className="w-3 h-3" />
                <span className="font-medium">{c.actor_name}</span>
                {c.character_name && <span className="text-muted-foreground">· {c.character_name}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {availableCrew.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-[11px] font-medium text-muted-foreground/60 uppercase tracking-wide">
              {tt(dispoT.crewSection)}
            </p>
            <button
              disabled={addEntryMutation.isPending}
              onClick={() => availableCrew.forEach(c => addEntryMutation.mutate({ person_type: 'crew', person_id: c.id, call_time: defaultCall }))}
              className="text-[11px] text-primary hover:underline disabled:opacity-50 disabled:cursor-wait"
            >
              {tt(D.alleHinzufuegen)}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {availableCrew.map((c: any) => (
              <button key={c.id}
                disabled={addEntryMutation.isPending}
                onClick={() => addEntryMutation.mutate({ person_type: 'crew', person_id: c.id, call_time: defaultCall })}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-border/60 text-xs hover:border-primary/40 hover:bg-muted/40 transition-colors bg-card disabled:opacity-50 disabled:cursor-wait"
              >
                <Plus className="w-3 h-3" />
                <span className="font-medium">{c.name}</span>
                {c.role && <span className="text-muted-foreground">· {c.role}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {availableExtras.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-[11px] font-medium text-muted-foreground/60 uppercase tracking-wide">
              {tt(dispoT.extrasSection)}
            </p>
            <button
              onClick={() => availableExtras.forEach((c: any) => addEntryMutation.mutate({ person_type: 'extra', person_id: c.id, call_time: defaultCall }))}
              className="text-[11px] text-primary hover:underline disabled:opacity-50 disabled:cursor-wait"
            >
              {tt(D.alleHinzufuegen)}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {availableExtras.map((c: any) => (
              <button key={c.id}
                onClick={() => addEntryMutation.mutate({ person_type: 'extra', person_id: c.id, call_time: defaultCall })}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-border/60 text-xs hover:border-primary/40 hover:bg-muted/40 transition-colors bg-card disabled:opacity-50 disabled:cursor-wait"
              >
                <Plus className="w-3 h-3" />
                <span className="font-medium">{c.name}</span>
                {c.tariff_group && <span className="text-muted-foreground">· {c.tariff_group}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {availableCrew.length === 0 && availableCast.length === 0 && availableExtras.length === 0 && (
        <p className="text-xs text-muted-foreground">{tt(dispoT.allPersonsAdded)}</p>
      )}
    </div>
  )
}

// ─── Kopf, Abteilungen, Links (AP C4) ─────────────────────────────────────────

/** Eine Uhrzeit, die auch fehlen darf: leer heißt keine Angabe (gespeichert als 0). */
function OptionaleZeit({ value, onChange, label, disabled }: { value: number; onChange: (v: number) => void; label: string; disabled?: boolean }) {
  const tt = useT()
  const { toast } = useToast()
  const [text, setText] = useState(value ? formatTime(value) : '')
  useEffect(() => setText(value ? formatTime(value) : ''), [value])
  const verlassen = () => {
    const roh = text.trim()
    if (!roh) { if (value) onChange(0); return }
    const minuten = parseTime(roh)
    if (Number.isNaN(minuten)) {
      setText(value ? formatTime(value) : '')
      toast({ variant: 'destructive', title: tt(KT.keineZeit).replace('{x}', roh) })
      return
    }
    setText(formatTime(minuten))
    if (minuten !== value) onChange(minuten)
  }
  return (
    <Input value={text} onChange={e => setText(e.target.value)} onBlur={verlassen} onKeyDown={e => { if (e.key === 'Enter') verlassen() }}
      disabled={disabled} aria-label={label} placeholder="--:--" className="h-8 text-sm font-mono w-24" />
  )
}

/**
 * Strom des Drehtags (AP E9): Quelle, Menge, Einheit. Beim Wechsel der Quelle
 * springt die Einheit mit - ein Aggregat misst man in Litern.
 */
function StromFeld({ form, setzen, disabled }: { form: any; setzen: (felder: Record<string, any>) => void; disabled?: boolean }) {
  const tt = useT()
  const gs = useGebietsschema()
  const { toast } = useToast()
  const menge = form.power_amount ?? null
  const alsText = (m: number | null) => (m === null ? '' : Number(m).toLocaleString(gs, { maximumFractionDigits: 2, useGrouping: false }))
  const [text, setText] = useState(alsText(menge))
  useEffect(() => setText(alsText(menge)), [menge, gs])
  const verlassen = () => {
    const roh = text.trim()
    if (!roh) { if (menge !== null) setzen({ power_amount: null }); return }
    const n = Number(roh.replace(',', '.'))
    if (!Number.isFinite(n) || n < 0) {
      setText(alsText(menge))
      toast({ variant: 'destructive', title: tt(KT.keineMenge).replace('{x}', roh) })
      return
    }
    if (n !== menge) setzen({ power_amount: n, power_unit: form.power_unit || (form.power_source === 'aggregat' ? 'Liter' : 'kWh') })
  }
  return (
    <div className="flex flex-wrap items-end gap-3" data-einfuehrung="strom">
      <label className="space-y-1 text-[11px] text-muted-foreground"><span className="block">{tt(KT.strom)}</span>
        <Select disabled={disabled} value={form.power_source || '-'}
          onValueChange={v => setzen({ power_source: v === '-' ? '' : v, power_unit: v === 'aggregat' ? 'Liter' : 'kWh' })}>
          <SelectTrigger aria-label={tt(KT.strom)} className="h-8 text-sm w-40 text-foreground"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="-">{tt(KT.stromKeine)}</SelectItem>
            {Object.entries(stromquelleT).map(([w, t]) => <SelectItem key={w} value={w}>{tt(t)}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>
      <label className="space-y-1 text-[11px] text-muted-foreground"><span className="block">{tt(KT.stromMenge)}</span>
        <Input value={text} onChange={e => setText(e.target.value)} onBlur={verlassen} onKeyDown={e => { if (e.key === 'Enter') verlassen() }}
          disabled={disabled} aria-label={tt(KT.stromMenge)} inputMode="decimal" placeholder="0" className="h-8 text-sm w-24 text-foreground" />
      </label>
      <label className="space-y-1 text-[11px] text-muted-foreground"><span className="block">{tt(KT.stromEinheit)}</span>
        <Select disabled={disabled} value={form.power_unit || (form.power_source === 'aggregat' ? 'Liter' : 'kWh')} onValueChange={v => setzen({ power_unit: v })}>
          <SelectTrigger aria-label={tt(KT.stromEinheit)} className="h-8 text-sm w-24 text-foreground"><SelectValue /></SelectTrigger>
          <SelectContent>
            {(['kWh', 'Liter'] as const).map(e => <SelectItem key={e} value={e}>{tt(einheitT[e])}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>
      <p className="text-[11px] text-muted-foreground pb-1.5 flex-1 min-w-[12rem]">{tt(KT.stromHilfe)}</p>
    </div>
  )
}

/** Abteilungsnotizen lesen wie der Server (lib/callSheetLayout.ts, parseDeptNotes) - in ihrer Reihenfolge. */
function leseAbteilungen(roh: string | null | undefined): Array<[string, string]> {
  const liste: Array<[string, string]> = []
  for (const zeile of String(roh ?? '').split('\n')) {
    const m = /^\s*([A-Za-zÄÖÜäöü/ .-]{2,20}?)\s*:\s*(.*)$/.exec(zeile)
    if (m) {
      const k = m[1].trim().toUpperCase()
      const da = liste.find(([x]) => x === k)
      if (da) da[1] = (da[1] ? da[1] + ' ' : '') + m[2].trim()
      else liste.push([k, m[2].trim()])
    } else if (liste.length && zeile.trim()) {
      liste[liste.length - 1][1] += ' ' + zeile.trim()
    }
  }
  return liste
}
const schreibeAbteilungen = (liste: Array<[string, string]>) => liste.map(([k, v]) => `${k}: ${v}`).join('\n')

/** Den Link der Bestätigungsseite in die Zwischenablage; geht das nicht, steht er in der Meldung. */
async function inZwischenablage(text: string, titel: string, toast: ReturnType<typeof useToast>['toast'], tt: ReturnType<typeof useT>) {
  try {
    await navigator.clipboard.writeText(text)
    toast({ title: titel, description: text.length < 160 ? text : undefined })
  } catch {
    toast({ title: tt(KT.nichtKopiert), description: text })
  }
}
const dispoLink = (token: string) => `${window.location.origin}/dispo/${token}`

/**
 * Was die Szenen des Tages laut Breakdown brauchen, je Abteilung (AP C4) - als
 * Vorschlag neben den Abteilungsnotizen. Übernommen wird je Abteilung; eigener
 * Text wird nur nach Rückfrage ersetzt.
 */
function AbteilungenBlock({ callSheet, notizen, setzen, darf }: { callSheet: any; notizen: string; setzen: (text: string) => void; darf: boolean }) {
  const tt = useT()
  const vorschlag: Record<string, string> = callSheet?.dept_vorschlag ?? {}
  const liste = leseAbteilungen(notizen)
  const aktuell = (k: string) => liste.find(([x]) => x === k)?.[1] ?? ''
  const abteilungen = Object.keys(vorschlag)
  const uebernehmen = async (welche: string[]) => {
    const eigene = welche.filter((k) => aktuell(k) && aktuell(k) !== vorschlag[k])
    if (eigene.length && !(await rueckfrage({ titel: tt(KT.ersetzenFrage).replace('{abteilungen}', eigene.join(', ')) }))) return
    const neu = leseAbteilungen(notizen)
    for (const k of welche) {
      const da = neu.find(([x]) => x === k)
      if (da) da[1] = vorschlag[k]
      else neu.push([k, vorschlag[k]])
    }
    setzen(schreibeAbteilungen(neu))
  }
  const offen = abteilungen.filter((k) => aktuell(k) !== vorschlag[k])
  return (
    <div data-einfuehrung="abteilungen" className="bg-card border border-border/60 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{tt(KT.abteilungen)}</p>
        {darf && offen.length > 1 && <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => uebernehmen(offen)}>{tt(KT.alleUebernehmen)}</Button>}
      </div>
      <p className="text-[11px] text-muted-foreground">{tt(KT.abteilungenHilfe)}</p>
      {abteilungen.length === 0 ? <p className="text-xs italic text-muted-foreground">{tt(KT.keinVorschlag)}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[520px]">
            <thead><tr className="text-[10px] text-muted-foreground text-left">
              <th className="font-semibold pb-1 w-28">{tt(KT.abteilungen)}</th><th className="font-semibold pb-1">{tt(KT.vorschlag)}</th>
              <th className="font-semibold pb-1">{tt(KT.aufDerDispo)}</th><th className="w-24" />
            </tr></thead>
            <tbody>{abteilungen.map((k) => (
              <tr key={k} className="border-t border-border/30 align-top">
                <td className="py-1.5 font-semibold">{k}</td>
                <td className="py-1.5 pr-2">{vorschlag[k]}</td>
                <td className="py-1.5 pr-2 text-muted-foreground">{aktuell(k) || '-'}</td>
                <td className="py-1.5 text-right">
                  {aktuell(k) === vorschlag[k]
                    ? <span className="text-[11px] text-success">{tt(KT.uebernommen)}</span>
                    : darf && <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={() => uebernehmen([k])}>{tt(KT.uebernehmen)}</Button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div>
        <p className="text-[11px] font-semibold text-muted-foreground mb-1">{tt(KT.notizen)}</p>
        <Textarea disabled={!darf} value={notizen} onChange={e => setzen(e.target.value)} rows={4} aria-label={tt(KT.notizen)}
          className="text-xs font-mono resize-y" placeholder="PROPS: …" />
        <p className="text-[10px] text-muted-foreground mt-1">{tt(KT.notizenHilfe)}</p>
      </div>
    </div>
  )
}

// ─── Cast / Crew section table ────────────────────────────────────────────────

/** Leere Zeit (null) als 0 für das Feld, 0 zurück als null (AP E7). */
const zeitFeld = (v: number | null | undefined) => v ?? 0
const zeitWert = (v: number) => (v === 0 ? null : v)

function PersonSection({
  title, entries, onUpdate, onDelete, isCast, onLink
}: {
  title: string
  entries: any[]
  onUpdate: (idx: number, key: string, value: any) => void
  onDelete: (id: number) => void
  isCast: boolean
  /** Bestätigungslink kopieren (AP C4); nur mit Schreibrecht */
  onLink?: (entry: any) => void
}) {
  const { darfSchreiben } = useSchreibrecht()
  const tt = useT()
  const gs = useGebietsschema()
  // Welche Darsteller ihre Zeilen mit Abholung, Maske, Kostüm ... offen haben (AP E7)
  const [offeneZeiten, setOffeneZeiten] = useState<Record<number, boolean>>({})
  if (entries.length === 0) return null
  // Der Name steht in person_name - vorher lasen die Feldnamen `name` und
  // hießen für alle "von dieser Person" (gemessen am 02.11.2026)
  const wer = (e: any) => e.person_name || tt(D.dieserPerson)
  // Eine Gruppe zählt mit ihrer Kopfzahl des Tages (AP C1)
  const koepfe = entries.reduce((n: number, e: any) => n + (e.gruppe ? Number(e.headcount) || 1 : 1), 0)

  return (
    <div>
      {/* Section header */}
      <div className={cn(
        'flex items-center gap-2 px-4 py-2 rounded-t-lg border-b border-border/40',
        isCast ? 'bg-primary/8' : 'bg-muted/40'
      )}>
        <Users className="w-3.5 h-3.5 text-muted-foreground" />
        <span className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
          {title}
        </span>
        <span className="ml-auto text-xs text-muted-foreground/60">{koepfe} {tt(koepfe === 1 ? uiT.person : uiT.persons)}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[560px]">
          <thead>
            <tr className="border-b border-border/30 bg-muted/20">
              <th className="text-left text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 pl-4 pr-2 w-40">
                {tt(dispoT.colName)}
              </th>
              <th className="text-left text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2 w-36">
                {isCast ? tt(dispoT.colRole) : tt(dispoT.colFunction)}
              </th>
              <th className="text-left text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2 w-28">
                {tt(dispoT.colCallTime)}
              </th>
              <th className="text-left text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2">
                {tt(dispoT.colPickup)}
              </th>
              <th className="text-left text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2">
                {tt(dispoT.colNotes)}
              </th>
              <th className="text-left text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2 w-24">
                {tt(D.status)}
              </th>
              <th className="py-2 pr-4 w-16" />
            </tr>
          </thead>
          <tbody>
            {entries.map((entry: any) => (
              <Fragment key={entry.id}>
              <tr className="border-b border-border/20 last:border-0 hover:bg-muted/10 transition-colors group">
                <td className="py-2.5 pl-4 pr-2">
                  {/* Eine Gruppe steht mit ihrer Kopfzahl des Tages (AP C1) */}
                  <span className="font-semibold text-sm">{entry.gruppe ? tt(KP.gruppeZeile).replace('{n}', String(entry.headcount)).replace('{name}', entry.person_name || '-') : (entry.person_name || '-')}</span>
                </td>
                <td className="py-2.5 px-2">
                  <span className="text-sm text-muted-foreground">{entry.gruppe ? `${entry.role || ''} (${tt(KP.komparserie)})`.trim() : (entry.role || '-')}</span>
                </td>
                <td className="py-2.5 px-2">
                  <TimeInput disabled={!darfSchreiben}
                    value={entry.call_time || 480}
                    onChange={v => onUpdate(entry._idx, 'call_time', v)}
                    className="w-20 h-7 text-xs font-mono font-bold"
                    label={tt(D.callVon).replace('{name}', wer(entry))}
                  />
                </td>
                <td className="py-2.5 px-2">
                  <Input disabled={!darfSchreiben}
                    value={entry.pickup_location || ''}
                    onChange={e => onUpdate(entry._idx, 'pickup_location', e.target.value)}
                    aria-label={tt(D.abholortVon).replace('{name}', wer(entry))}
                    className="h-7 text-xs w-36"
                    placeholder="-"
                  />
                </td>
                <td className="py-2.5 px-2">
                  <Input disabled={!darfSchreiben}
                    value={entry.notes || ''}
                    aria-label={tt(D.hinweisZu).replace('{name}', wer(entry))}
                    onChange={e => onUpdate(entry._idx, 'notes', e.target.value)}
                    className="h-7 text-xs w-44"
                    placeholder="-"
                  />
                </td>
                <td className="py-2.5 px-2">
                  {(() => {
                    const st = entryStatus(entry)
                    if (!st) return <span className="text-[11px] text-muted-foreground/30">-</span>
                    const StIcon = st.icon
                    return (
                      <span
                        className={cn('inline-flex items-center gap-1 text-[11px] font-semibold', st.cls)}
                        title={[
                          entry.sent_at && tt(D.versendetAm).replace('{zeit}', new Date(entry.sent_at).toLocaleString(gs)),
                          entry.viewed_at && tt(D.gesehenAm).replace('{zeit}', new Date(entry.viewed_at).toLocaleString(gs)),
                          entry.confirmed_at && tt(D.bestaetigtAm).replace('{zeit}', new Date(entry.confirmed_at).toLocaleString(gs)),
                        ].filter(Boolean).join('\n')}
                      >
                        <StIcon className="w-3 h-3" />
                        {tt(st.label)}
                      </span>
                    )
                  })()}
                </td>
                <td className="py-2.5 pr-4 whitespace-nowrap">
                  {isCast && (
                    <button onClick={() => setOffeneZeiten((z) => ({ ...z, [entry.id]: !z[entry.id] }))}
                      aria-expanded={!!offeneZeiten[entry.id]} aria-label={tt(fahrT.zeitenVon).replace('{name}', wer(entry))} title={tt(fahrT.zeitenVon).replace('{name}', wer(entry))}
                      className="w-6 h-6 inline-flex items-center justify-center rounded hover:bg-primary/10 text-muted-foreground hover:text-primary transition-colors">
                      <Clock className="w-3 h-3" />
                    </button>
                  )}
                  {darfSchreiben && onLink && (
                    <button onClick={() => onLink(entry)} aria-label={tt(KT.linkVon).replace('{name}', wer(entry))} title={tt(KT.linkKopieren)}
                      className="w-6 h-6 inline-flex items-center justify-center rounded hover:bg-primary/10 text-muted-foreground hover:text-primary transition-colors">
                      <Link2 className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    onClick={() => onDelete(entry.id)}
                    aria-label={tt(D.ausDispo).replace('{name}', wer(entry))}
                    title={tt(D.ausDispoKurz)}
                    className="w-6 h-6 inline-flex items-center justify-center rounded opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-within:opacity-100 hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-all"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </td>
              </tr>
              {/* Zeiten je Darsteller (AP E7): Abholung, Maske, Kostüm, Probe, am Set, Ende */}
              {isCast && offeneZeiten[entry.id] && (
                <tr className="border-b border-border/20 bg-muted/10">
                  <td colSpan={7} className="px-4 py-2">
                    <div className="flex flex-wrap items-end gap-3">
                      {([['pickup_time', fahrT.abholung], ['makeup_time', fahrT.maske], ['wardrobe_time', fahrT.kostuem],
                        ['blk_reh', fahrT.probe], ['on_set', fahrT.amSet], ['lose_at', fahrT.ende]] as const).map(([feld, name]) => (
                        <label key={feld} className="space-y-1 text-[11px] text-muted-foreground">
                          <span className="block">{tt(name)}</span>
                          <OptionaleZeit value={zeitFeld(entry[feld])} onChange={v => onUpdate(entry._idx, feld, zeitWert(v))}
                            label={tt(fahrT.feldVon).replace('{feld}', tt(name)).replace('{name}', wer(entry))} disabled={!darfSchreiben} />
                        </label>
                      ))}
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ─── Main call sheet entries block ───────────────────────────────────────────

function CallSheetBlock({ callSheet, projectId, onSaveEntries, onRefresh }: {
  callSheet: any; projectId: number; onSaveEntries: (entries: any[]) => Promise<unknown>; onRefresh: () => void
}) {
  const tt = useT()
  const [entries, setEntries] = useState<any[]>([])
  const [showAdd, setShowAdd] = useState(false)
  const queryClient = useQueryClient()

  /**
   * Noch nicht gespeicherte Eingaben je Eintrag. Vorher setzte jedes Neuladen
   * der Dispo die Liste auf den Serverstand zurück - gemessen am 02.11.2026:
   * Abholort getippt, dann eine Person hinzugefügt, der Abholort war weg und
   * "Speichern" verschwand. Dasselbe passiert beim Abfragen der Bestätigungen
   * alle 30 s. Jetzt legt sich das Eingetippte über den neuen Serverstand,
   * bis gespeichert ist.
   */
  const offen = useRef<Record<number, Record<string, any>>>({})

  useEffect(() => {
    setEntries((callSheet?.entries || []).map((e: any, i: number) => ({ ...e, ...(offen.current[e.id] || {}), _idx: i })))
  }, [callSheet?.entries])

  /**
   * Speichert von selbst (AP D1). Vorher brauchte es "Speichern", und wer
   * ohne Klick die Seite wechselte, verlor die Eingabe (Testbericht
   * SALZWIND). Gesendet werden nur die geänderten Felder je Eintrag; nach
   * der Antwort fällt aus dem Offenen, was seitdem nicht weitergetippt wurde.
   */
  const auto = useAutosave((stand: Record<number, Record<string, any>>) => {
    const liste = Object.entries(stand).map(([id, felder]) => ({ id: Number(id), ...felder }))
    if (liste.length === 0) return
    return onSaveEntries(liste).then(() => {
      for (const [id, felder] of Object.entries(stand)) {
        const jetzt = offen.current[Number(id)]
        if (!jetzt) continue
        const rest = Object.fromEntries(Object.entries(jetzt).filter(([k, v]) => felder[k] !== v))
        if (Object.keys(rest).length) offen.current[Number(id)] = rest
        else delete offen.current[Number(id)]
      }
    })
  }, 600)

  const updateEntry = (idx: number, key: string, value: any) => {
    const id = entries[idx]?.id
    if (id != null) {
      offen.current[id] = { ...offen.current[id], [key]: value }
      auto.spaeter({ ...offen.current })
    }
    setEntries(prev => {
      const next = [...prev]
      next[idx] = { ...next[idx], [key]: value }
      return next
    })
  }

  const deleteEntryMutation = useMutation({
    mutationFn: (entryId: number) => api.callSheets.deleteEntry(callSheet.id, entryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extras', projectId] })
      onRefresh()
    },
  })

  const castEntries = entries.filter(e => e.person_type === 'cast')
  const crewEntries = entries.filter(e => e.person_type === 'crew')
  const extraEntries = entries.filter(e => e.person_type === 'extra')

  // Bestätigungslinks ohne Versand (AP C4): fehlt das Token, legt der Server es an
  const { toast } = useToast()
  const { darfSchreiben } = useSchreibrecht()
  const tokenVon = async (e: any) => e.public_token || (await api.callSheets.link(e.id)).token
  const linkKopieren = async (e: any) => {
    try {
      const token = await tokenVon(e)
      if (!e.public_token) onRefresh()
      await inZwischenablage(dispoLink(token), tt(KT.kopiert), toast, tt)
    } catch (err: any) { toast({ variant: 'destructive', title: tt(D.nichtGespeichert), description: err?.message }) }
  }
  const alleLinks = async () => {
    try {
      const zeilen: string[] = []
      let neu = false
      for (const e of entries) {
        if (!e.public_token) neu = true
        zeilen.push(`${e.person_name || '-'}: ${dispoLink(await tokenVon(e))}`)
      }
      if (neu) onRefresh()
      await inZwischenablage(zeilen.join('\n'), tt(KT.alleKopiert).replace('{n}', String(zeilen.length)), toast, tt)
    } catch (err: any) { toast({ variant: 'destructive', title: tt(D.nichtGespeichert), description: err?.message }) }
  }

  return (
    <div data-einfuehrung="personen" className="bg-card border border-border/60 rounded-xl overflow-hidden">
      {/* Block header */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-border/40 bg-muted/30">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-muted-foreground" />
          <span className="text-sm font-bold uppercase tracking-widest">{tt(dispoT.disposition)}</span>
        </div>
        <div className="flex items-center gap-2">
          {darfSchreiben && entries.length > 0 && (
            <Button variant="outline" size="sm" onClick={alleLinks} data-einfuehrung="links">
              <Link2 className="w-3.5 h-3.5 mr-1.5" />{tt(KT.alleLinks)}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setShowAdd(v => !v)}>
            <Plus className="w-3.5 h-3.5 mr-1.5" />{tt(dispoT.addPerson)}
          </Button>
        </div>
      </div>

      {showAdd && callSheet && (
        <div className="p-4 border-b border-border/40">
          <AddPersonPanel
            callSheet={callSheet}
            projectId={projectId}
            onAdded={() => { onRefresh(); setShowAdd(false) }}
            onClose={() => setShowAdd(false)}
          />
        </div>
      )}

      {/* Cast section */}
      <PersonSection
        title={tt(dispoT.castSection)}
        entries={castEntries}
        isCast={true}
        onUpdate={updateEntry}
        onDelete={(id) => deleteEntryMutation.mutate(id)}
        onLink={linkKopieren}
      />

      {/* Divider between sections */}
      {castEntries.length > 0 && crewEntries.length > 0 && (
        <div className="border-t border-border/40" />
      )}

      {/* Crew section */}
      <PersonSection
        title={tt(dispoT.crewSection)}
        entries={crewEntries}
        isCast={false}
        onUpdate={updateEntry}
        onDelete={(id) => deleteEntryMutation.mutate(id)}
        onLink={linkKopieren}
      />

      {(castEntries.length > 0 || crewEntries.length > 0) && extraEntries.length > 0 && (
        <div className="border-t border-border/40" />
      )}

      {/* Komparserie: zugeordnet hier oder auf der Komparsen-Seite */}
      <PersonSection
        title={tt(dispoT.extrasSection)}
        entries={extraEntries}
        isCast={false}
        onUpdate={updateEntry}
        onDelete={(id) => deleteEntryMutation.mutate(id)}
        onLink={linkKopieren}
      />

      {castEntries.length === 0 && crewEntries.length === 0 && extraEntries.length === 0 && (
        <div className="py-10 text-center text-muted-foreground">
          <ClipboardList className="w-8 h-8 mx-auto mb-2 opacity-20" />
          <p className="text-sm">{tt(dispoT.noPeople)}</p>
          <p className="text-xs mt-1 opacity-60">{tt(dispoT.noPeopleHint)}</p>
        </div>
      )}
    </div>
  )
}

// ─── Scenes table ─────────────────────────────────────────────────────────────

function ScenesTable({ scenes, zeitplan, dayId, darf, onGeaendert, mittag }: {
  scenes: any[]; zeitplan?: any[]; dayId?: number; darf?: boolean; onGeaendert?: () => void; mittag?: number | null
}) {
  const tt = useT()
  const { toast } = useToast()
  if (!scenes || scenes.length === 0) return null
  // Geplanter Beginn je Szene (AP E7): aus Shooting Call und Drehzeit davor, von Hand überschreibbar
  const planVon = (id: number) => zeitplan?.find((z: any) => z.art === 'szene' && z.id === id)
  const setzen = async (id: number, beginn: number | null) => {
    try { await api.callSheets.zeitplanSetzen(dayId!, id, beginn); onGeaendert?.() }
    catch (e: any) { toast({ variant: 'destructive', title: e.message }) }
  }

  return (
    <div data-einfuehrung="szenen" className="bg-card border border-border/60 rounded-xl overflow-hidden">
      {/* Table header */}
      <div className="flex items-center gap-2 px-5 py-3 border-b border-border/40 bg-muted/30">
        <Film className="w-4 h-4 text-muted-foreground" />
        <span className="text-sm font-bold uppercase tracking-widest">{tt(dispoT.scenesSection)}</span>
        <span className="ml-auto text-xs text-muted-foreground/60">
          {scenes.length} {tt(uiT.scenes)}
          {/* Vorstopp des Tages (AP E5) */}
          {(() => {
            const summe = scenes.reduce((n: number, s: any) => n + vorstopp(s).sekunden, 0)
            const geschaetzt = scenes.reduce((n: number, s: any) => n + (vorstopp(s).geschaetzt ? vorstopp(s).sekunden : 0), 0)
            return ` · ${geschaetzt > 0
              ? tt(vorstoppT.summeGeschaetzt).replace('{zeit}', zeitText(summe)).replace('{geschaetzt}', zeitText(geschaetzt))
              : tt(vorstoppT.summe).replace('{zeit}', zeitText(summe))}`
          })()}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[560px]">
          <thead>
            <tr className="border-b border-border/30 bg-muted/20">
              <th className="text-center text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 pl-4 pr-2 w-14">#</th>
              {zeitplan && <th className="text-left text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2 w-28">{tt(fahrT.zeit)}</th>}
              <th className="text-left text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-3">{tt(D.setBeschreibung)}</th>
              <th className="text-center text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2 w-20">INT/EXT</th>
              <th className="text-center text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2 w-16">{tt(D.tagNacht)}</th>
              <th className="text-center text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2 w-16">{tt(D.seiten)}</th>
              <th className="text-left text-[10px] text-muted-foreground/50 font-semibold uppercase tracking-wider py-2 px-2">{tt(D.motiv)}</th>
            </tr>
          </thead>
          <tbody>
            {scenes.map((s: any) => {
              const farbe = szenenFarbe(szenenArt(s.int_ext, s.day_night))
              const stripColor = farbe.strip
              const rowBg = farbe.row
              const badgeColor = farbe.badge
              return (
                <Fragment key={s.scene_id}>
                {planVon(s.scene_id)?.mittag_davor && !!mittag && (
                  <tr className="border-b border-border/20 bg-amber-500/5">
                    <td colSpan={7} className="px-4 py-1 text-[11px] text-amber-700 dark:text-amber-400">{tt(fahrT.mittag).replace('{zeit}', formatTime(mittag ?? 0))}</td>
                  </tr>
                )}
                <tr className={cn('border-b border-border/20 last:border-0 group', rowBg)}>
                  {/* Colored left strip + scene number */}
                  <td className="py-3 pl-0 pr-2 text-center">
                    <div className="flex items-center">
                      <div className={cn('w-1 self-stretch rounded-r mr-3 flex-shrink-0', stripColor)} style={{ minHeight: '100%' }} />
                      <span className="font-mono font-bold text-base tabular-nums">{s.scene_number}</span>
                    </div>
                  </td>
                  {zeitplan && (
                    <td className="py-3 px-2">
                      <div className="flex items-center gap-1">
                        <OptionaleZeit value={planVon(s.scene_id)?.beginn ?? 0} disabled={!darf}
                          onChange={v => setzen(s.scene_id, v === 0 ? null : v)} label={tt(fahrT.zeitVon).replace('{n}', s.scene_number)} />
                        {planVon(s.scene_id)?.von_hand && (
                          <button type="button" disabled={!darf} onClick={() => setzen(s.scene_id, null)} title={tt(fahrT.vonHand)}
                            className="text-[10px] text-muted-foreground underline">{tt(fahrT.vonHand)}</button>
                        )}
                      </div>
                    </td>
                  )}
                  <td className="py-3 px-3">
                    <span className="font-medium">{s.title || '-'}</span>
                    {/* Kurzbeschreibung (AP D4) */}
                    {s.summary && <span className="block text-xs text-muted-foreground">{s.summary}</span>}
                  </td>
                  <td className="py-3 px-2 text-center">
                    <span className={cn('text-[11px] px-2 py-0.5 rounded font-bold uppercase', badgeColor)}>
                      {s.int_ext || '-'}
                    </span>
                  </td>
                  <td className="py-3 px-2 text-center">
                    <span className="text-xs font-semibold text-muted-foreground uppercase">
                      {/* Tag für Nacht trägt T/N (AP C5) */}
                      {s.day_for_night ? tt(coverT.tn) : scenesT.tageszeit[s.day_night] ? tt(scenesT.tageszeit[s.day_night]) : (s.day_night || '-')}
                      {/* Erzähltag (AP E5) */}
                      {s.story_day ? <span className="block text-[10px] normal-case font-medium">{tt(vorstoppT.erzaehltag)} {s.story_day}</span> : null}
                    </span>
                  </td>
                  <td className="py-3 px-2 text-center">
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {s.eighths != null ? eighthsToString(s.eighths) : '-'}
                    </span>
                  </td>
                  <td className="py-3 px-2">
                    {s.location_name ? (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <MapPin className="w-3 h-3 flex-shrink-0" />
                        {s.location_name}
                      </span>
                    ) : (
                      <span className="text-muted-foreground/40 text-xs">-</span>
                    )}
                  </td>
                </tr>
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Legend */}
      <div className="flex items-center gap-4 flex-wrap px-5 py-2.5 border-t border-border/30 bg-muted/10">
        {SZENEN_ARTEN.map(art => ({ label: tt(D[LEGENDE[art]] as any), color: szenenFarbe(art).strip })).map(({ label, color }) => (
          <div key={label} className="flex items-center gap-1.5">
            <div className={cn('w-2.5 h-2.5 rounded-sm', color)} />
            <span className="text-[11px] text-muted-foreground">{label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── Bei Schlechtwetter (AP C5) ───────────────────────────────────────────────

/** Cover-Sets für einen Tag mit Außenszenen - der Server rechnet sie aus. */
function Schlechtwetter({ szenen }: { szenen: any[] }) {
  const tt = useT()
  if (!szenen || szenen.length === 0) return null
  return (
    <section aria-label={tt(coverT.schlechtwetter)} className="bg-card border border-border/60 rounded-xl overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-3 border-b border-border/40 bg-muted/30">
        <Umbrella className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
        <span className="text-sm font-bold uppercase tracking-widest">{tt(coverT.schlechtwetter)}</span>
      </div>
      <p className="px-5 pt-2 text-xs text-muted-foreground">{tt(coverT.schlechtwetterHilfe)}</p>
      <ul className="px-5 py-2 text-sm">
        {szenen.map((k: any) => (
          <li key={k.id} className="flex items-center gap-3 py-1">
            <span className="font-mono font-bold w-10 tabular-nums">{k.scene_number}</span>
            <span className="font-medium flex-1 min-w-0 truncate">{k.int_ext}. {k.title}</span>
            {k.location_name && <span className="text-xs text-muted-foreground">{k.location_name}</span>}
            <span className="font-mono text-xs text-muted-foreground">{eighthsToString(k.eighths)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export function Component() {
  const { darfSchreiben } = useSchreibrecht()
  const tt = useT()
  const { projectId, dayId } = useParams()
  const pid = Number(projectId)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const download = useDownload()

  const { data: allDays } = useQuery({
    queryKey: ['shoot-days', pid],
    queryFn: () => api.drehplan.listDays(pid),
  })

  const { data: project } = useQuery({
    queryKey: ['project', pid],
    queryFn: () => api.projects.get(pid),
  })

  const selectedDayId = dayId ? Number(dayId) : allDays?.[0]?.id
  const currentDay = allDays?.find((d: any) => d.id === selectedDayId)
  // Die Unit des Tages im Kopf (AP C2); "Tag 3 von 5" zählt die Tage der eigenen Unit
  const { data: units } = useUnits(pid)
  const hauptUnitId = units?.find((u) => u.is_main)?.id
  const tageDerUnit = (allDays ?? []).filter((d: any) => (d.unit_id ?? hauptUnitId) === (currentDay?.unit_id ?? hauptUnitId)).length
  const currentIndex = allDays?.findIndex((d: any) => d.id === selectedDayId) ?? -1

  const { data: callSheet, isLoading } = useQuery({
    queryKey: ['call-sheet', selectedDayId],
    queryFn: () => api.callSheets.get(selectedDayId!),
    enabled: !!selectedDayId,
    // Solange versendete, aber unbestätigte Einträge existieren, den
    // Bestätigungs-Status alle 30 s aktualisieren
    refetchInterval: (query) => {
      const entries = (query.state.data as any)?.entries || []
      return entries.some((e: any) => e.sent_at && !e.confirmed_at) ? 30_000 : false
    },
  })

  const [headerForm, setHeaderForm] = useState<any>(null)
  // Getippt, aber noch nicht bestätigt - die Antwort auf ein anderes Feld darf
  // es nicht überschreiben (lib/offeneFelder.ts). Je Tag eigenes Offenes.
  const kopfOffen = useRef<Record<string, any>>({})
  useEffect(() => { kopfOffen.current = {} }, [selectedDayId])
  useEffect(() => {
    if (callSheet !== undefined) {
      const defCall = project?.settings?.default_call_time ?? 480
      setHeaderForm(mitOffenen(callSheet || {
        general_call: defCall,
        shooting_call: defCall + 30,
        weather_forecast: '',
        sunrise: '',
        sunset: '',
        notes: '',
      }, kopfOffen.current))
    }
  }, [callSheet, selectedDayId])

  // Fehler sichtbar machen: Ohne onError schlug das Speichern still fehl, und
  // die Aenderung war beim naechsten Laden einfach wieder weg.
  const saveFailed = (err: any) =>
    toast({ title: tt(D.nichtGespeichert), description: err?.message, variant: 'destructive' })

  const saveMutation = useMutation({
    mutationFn: (data: any) => api.callSheets.createOrUpdate(selectedDayId!, data),
    // Der Kopf speichert von selbst, der Stand steht in der Kopfleiste (AP D1);
    // gemeldet wird nur das Anlegen (siehe dort)
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['call-sheet', selectedDayId] })
    },
    onError: saveFailed,
  })

  const saveEntriesMutation = useMutation({
    mutationFn: (entries: any[]) => api.callSheets.updateEntries(callSheet?.id!, entries),
    // Ohne Meldung: Die Einträge speichern von selbst, der Stand steht in der Kopfleiste (AP D1)
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['call-sheet', selectedDayId] })
    },
    onError: saveFailed,
  })

  // Verzögert speichern; beim Verlassen und vor dem PDF wird das Offene
  // nachgereicht (lib/speicherstand.ts, AP D1)
  const kopfAuto = useAutosave((data: any) => {
    const gesendet = { ...kopfOffen.current }
    return saveMutation.mutateAsync(data).then((r) => { kopfOffen.current = ohneGesendete(kopfOffen.current, gesendet); return r })
  }, 600)

  const updateHeader = (key: string, value: any) => aendereKopf({ [key]: value })
  /**
   * Mehrere Felder auf einmal. Gemessen am 14.11.2026: Nach "Abrufen" der
   * Sonnenzeiten stand nur der Sonnenuntergang da - zwei Aufrufe nacheinander
   * gingen vom selben alten Stand aus, der zweite überschrieb den ersten.
   */
  const aendereKopf = (felder: Record<string, any>) => {
    kopfOffen.current = { ...kopfOffen.current, ...felder }
    const next = { ...headerForm, ...kopfOffen.current }
    setHeaderForm(next)
    const key = Object.keys(felder).length === 1 ? Object.keys(felder)[0] : ''
    const value = key ? felder[key] : undefined
    // Sonnenauf- und -untergang sind Text: Gespeichert wird erst eine gültige
    // Uhrzeit - vorher landete "25:99" in Dispo und PDF (Testbericht SALZWIND)
    if ((key === 'sunrise' || key === 'sunset') && value && Number.isNaN(parseTime(String(value)))) return
    kopfAuto.spaeter(next)
  }

  /** Beim Verlassen: gültige Zeit vereinheitlichen, ungültige zurücknehmen und sagen. */
  const sonnenzeitPruefen = (key: 'sunrise' | 'sunset', text: string) => {
    const roh = text.trim()
    if (!roh) return
    const minuten = parseTime(roh)
    if (Number.isNaN(minuten)) {
      updateHeader(key, callSheet?.[key] ?? '')
      toast({ variant: 'destructive', title: tt(D.keineUhrzeit).replace('{x}', roh), description: tt(D.uhrzeitGueltig) })
    } else if (formatTime(minuten) !== roh) {
      updateHeader(key, formatTime(minuten))
    }
  }


  const shiftMutation = useMutation({
    mutationFn: (mins: number) => api.callSheets.shiftTimes(callSheet?.id!, mins),
    onSuccess: (_data, mins) => {
      queryClient.invalidateQueries({ queryKey: ['call-sheet', selectedDayId] })
      toast({ title: tt(dispoT.shiftedToast).replace('{n}', mins > 0 ? `+${mins}` : String(mins)) })
      setVerschiebeVorschau(null)
      setLetzteVerschiebung(letzteVerschiebung !== null && letzteVerschiebung === -mins ? null : mins)
    },
    onError: (e: any) => toast({ variant: 'destructive', title: e.message }),
  })

  const [shiftAmount, setShiftAmount] = useState(15)
  // Vorschau vor dem Verschieben, danach Rückgängig (AP E7)
  const [verschiebeVorschau, setVerschiebeVorschau] = useState<{ anzahl: number; general_call: { alt: number; neu: number } | null; minuten: number } | null>(null)
  const [letzteVerschiebung, setLetzteVerschiebung] = useState<number | null>(null)
  const vorschauHolen = async (minuten: number) => {
    try { setVerschiebeVorschau(await api.callSheets.zeitenVorschau(callSheet!.id, minuten)) }
    catch (e: any) { toast({ variant: 'destructive', title: e.message }) }
  }
  const [weatherLoading, setWeatherLoading] = useState(false)
  const [sonneLaedt, setSonneLaedt] = useState(false)

  // First scene location for header display
  const firstScene = currentDay?.scenes?.[0]
  const locationName = firstScene?.location_name

  /**
   * Sonnenzeiten aus dem Motiv des Tages. Die Werte kamen bisher nur aus dem
   * Kopf: die Rechnung lag im Server, die Felder im Formular, dazwischen war
   * nichts. Golden Hour ist keine Nebensache - danach wird gedreht.
   */
  const holeSonnenzeiten = async () => {
    const motivId = firstScene?.location_id
    if (!motivId || !currentDay?.date) {
      toast({ title: tt(D.keinMotivDatum), variant: 'destructive' }); return
    }
    setSonneLaedt(true)
    try {
      const d = await api.sun.get(Number(motivId), String(currentDay.date).slice(0, 10))
      // Fest de-DE: das Ergebnis landet als "05:30" im Feld und auf dem PDF,
      // en-US gäbe "05:30 AM"
      const uhr = (iso: string | null) => iso
        ? new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
        : ''
      const auf = uhr(d.sunrise)
      const unter = uhr(d.sunset)
      if (!auf && !unter) { toast({ title: tt(D.keineSonne), variant: 'destructive' }); return }
      aendereKopf({ ...(auf ? { sunrise: auf } : {}), ...(unter ? { sunset: unter } : {}) })
      const golden = uhr(d.golden_hour_evening_start)
      toast({
        title: tt(D.sonne).replace('{auf}', auf).replace('{unter}', unter),
        description: d.koordinaten === 'standard'
          // Nicht verschweigen: ohne Koordinaten am Motiv ist das geraten.
          ? tt(D.ohneKoordinaten)
          : golden ? tt(D.goldenHour).replace('{zeit}', golden) : undefined,
      })
    } catch {
      toast({ title: tt(D.sonneFehler), variant: 'destructive' })
    } finally {
      setSonneLaedt(false)
    }
  }

  /**
   * Wetter aus der Vorhersage (AP DA10). Vorher fragte der Browser Open-Meteo
   * nach dem Namen des Motivs und trug den ersten Treffer ein, ohne ihn zu
   * nennen ("Hafen" ergab den Kanton Aargau). Jetzt fragt der Server mit dem
   * Punkt des Motivs (Koordinaten, sonst Postleitzahl) und nennt Ort, Stand
   * und Quelle. Geschrieben wird nur auf diesen Klick: Die Dispo ist ein
   * bestätigtes Dokument.
   */
  const fetchWeather = async () => {
    if (!currentDay?.id) return
    setWeatherLoading(true)
    try {
      const v: Vorhersage = await api.wetter.tag(Number(currentDay.id))
      if (!v.werte) {
        toast({
          title: grundText(v.grund ?? 'keine_werte', tt), variant: 'destructive',
          ...(v.grund === 'kein_ort' ? {
            action: <ToastAction altText={tt(dashboardT.motiveOeffnen)} onClick={() => navigate(`/projects/${pid}/motive`)}>{tt(dashboardT.motiveOeffnen)}</ToastAction>,
          } : {}),
        })
        return
      }
      const w = v.werte
      const lage = [w.lage ? tt(wetterLageT[w.lage]) : null, w.regen !== null ? fuellen(tt(dashboardT.wetterRegen), { regen: w.regen }) : null]
        .filter(Boolean).join(', ')
      aendereKopf({
        ...(lage ? { weather_forecast: lage } : {}),
        ...(w.max !== null ? { weather_high: `${w.max} °C` } : {}),
        ...(w.min !== null ? { weather_low: `${w.min} °C` } : {}),
      })
      toast({
        title: tt(D.wetter).replace('{f}', vorhersageZeile(w, tt)),
        description: [standZeile(v, tt), v.grund === 'nicht_erreichbar' ? tt(dashboardT.wetterAusfall) : null].filter(Boolean).join(' · '),
      })
    } catch {
      toast({ title: tt(D.wetterFehler), variant: 'destructive' })
    } finally {
      setWeatherLoading(false)
    }
  }

  if (!allDays || allDays.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full py-20 text-center text-muted-foreground">
        <Clock className="w-10 h-10 mb-3 opacity-20" />
        <p className="text-sm">{tt(dispoT.nodays)}</p>
        <p className="text-xs mt-1">{tt(dispoT.nodaysHint)}</p>
      </div>
    )
  }

  return (
    <div className="px-5 py-6 sm:p-6 max-w-5xl mx-auto animate-fade-up space-y-5">

      {/* ── Top navigation bar ──────────────────────────────────────────────── */}
      <div data-einfuehrung="tage" className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className="w-8 h-8"
            disabled={currentIndex <= 0}
            aria-label={tt(D.vorheriger)} title={tt(D.vorheriger)}
            onClick={() => navigate(`/projects/${pid}/tagesdispo/${allDays[currentIndex - 1].id}`)}>
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Select value={String(selectedDayId)} onValueChange={v => navigate(`/projects/${pid}/tagesdispo/${v}`)}>
            <SelectTrigger aria-label={tt(D.tagWaehlen)} className="w-52 h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {allDays.map((d: any) => (
                <SelectItem key={d.id} value={String(d.id)} className="text-xs">
                  {mitUnit(`${tt(dispoT.dayLabel)} ${d.day_number}`, d)} - {formatDate(d.date)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" className="w-8 h-8"
            disabled={currentIndex >= allDays.length - 1}
            aria-label={tt(D.naechster)} title={tt(D.naechster)}
            onClick={() => navigate(`/projects/${pid}/tagesdispo/${allDays[currentIndex + 1].id}`)}>
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>

        {/* Spacer */}
        <div className="flex-1" />

        {/* Übersicht aller Dispos (AP E7) */}
        <Button variant="outline" size="sm" onClick={() => navigate(`/projects/${pid}/dispos`)}>{tt(fahrT.uebersichtKurz)}</Button>

        {/* PDF download */}
        {selectedDayId && (
          <Button variant="outline" size="sm" className="gap-1.5" onClick={async () => {
            // Erst offene Änderungen schreiben (Kopf und Einträge), sonst
            // druckt der Server den Stand von vor der letzten Eingabe. Vorher
            // wurde nur der Kopf gesendet und 250 ms gewartet - ohne Gewähr.
            await erstAllesSpeichern()
            download(api.pdf.tagesdispo(selectedDayId), 'tagesdispo.pdf')
          }}>
              <Download className="w-3.5 h-3.5" />PDF
            </Button>
        )}

        {/* Script Sides: die Drehbuchseiten nur der Szenen dieses Tages */}
        {selectedDayId && (
          <Button variant="outline" size="sm" className="gap-1.5" title={tt(D.sidesTitel)}
            onClick={() => download(api.scriptSides.pdf(selectedDayId), 'script-sides.pdf')}>
            <FileText className="w-3.5 h-3.5" />{tt(D.drehbuchseiten)}
          </Button>
        )}

        {/* Dispo versenden */}
        {selectedDayId && callSheet && (
          <SendDispoButton
            dayId={Number(selectedDayId)}
            entries={callSheet.entries || []}
            onSent={() => queryClient.invalidateQueries({ queryKey: ['call-sheet', selectedDayId] })}
          />
        )}
      </div>

      {/* ── Call Sheet header card ───────────────────────────────────────────── */}
      <div data-einfuehrung="kopf" className="bg-card border border-border/60 rounded-2xl overflow-hidden shadow-sm">
        {/* Kopfzeile. Am Telefon untereinander statt nebeneinander: drei Angaben
            in einer 375px-Zeile quetschen "Tag 1 von 8" sonst in eine
            dreizeilige Spalte. Gemessen am 27.09.2026 am Telefon. */}
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between px-4 sm:px-6 py-3 border-b border-border/40 bg-muted/20">
          <div className="flex items-center gap-2.5 min-w-0">
            <Clapperboard className="w-4 h-4 text-muted-foreground shrink-0" />
            <h1 className="font-bold text-sm uppercase tracking-widest truncate">
              {project?.title || tt(D.produktion)}
            </h1>
            {currentDay && (
              <span className="text-xs text-muted-foreground font-medium ml-1 whitespace-nowrap">
                · {(units?.length ?? 0) > 1 && currentDay.unit_name ? `${currentDay.unit_name} · ` : ''}{mitUnit(tt(dispoT.dayLabel), currentDay)} {tt(D.vonGesamt).replace('{n}', String(currentDay.day_number)).replace('{gesamt}', String(tageDerUnit))}
              </span>
            )}
          </div>
          {currentDay?.date && (
            <span className="text-sm font-medium text-muted-foreground whitespace-nowrap">
              {formatDateLong(currentDay.date)}
            </span>
          )}
        </div>

        {isLoading || !headerForm ? (
          <div className="p-6 space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Skeleton className="h-28 rounded-xl" />
              <Skeleton className="h-28 rounded-xl" />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[1,2,3,4].map(i => <Skeleton key={i} className="h-16 rounded-xl" />)}
            </div>
          </div>
        ) : (
          <div className="p-6 space-y-4">
            {/* ── Big call time cards ─────────────────────────────────────── */}
            <div className="grid grid-cols-2 gap-4">
              {/* General Call */}
              <div className="bg-foreground/5 border border-border/60 rounded-xl p-5 text-center">
                <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
                  {tt(dispoT.generalCall)}
                </p>
                <TimeInput disabled={!darfSchreiben}
                  value={headerForm.general_call || 480}
                  onChange={v => updateHeader('general_call', v)}
                  label={tt(D.generalCallName)}
                  className="h-16 text-5xl font-black text-center border-0 bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0 p-0 shadow-none"
                />
              </div>
              {/* Shooting Call */}
              <div className="bg-primary/5 border border-primary/20 rounded-xl p-5 text-center">
                <p className="text-[11px] font-bold uppercase tracking-widest text-primary/60 mb-2">
                  {tt(dispoT.shootingCall)}
                </p>
                <TimeInput disabled={!darfSchreiben}
                  value={headerForm.shooting_call || 510}
                  onChange={v => updateHeader('shooting_call', v)}
                  label={tt(D.shootingCallName)}
                  className="h-16 text-5xl font-black text-center border-0 bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0 p-0 shadow-none text-primary"
                />
              </div>
            </div>

            {/* ── Geplanter Drehschluss und Arbeitszeit (AP B3) ─────────────── */}
            <div className="flex flex-wrap items-start gap-4 bg-muted/30 border border-border/50 rounded-lg px-3 py-2.5">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60 mb-1">{tt(D.geplanterDrehschluss)}</p>
                <TimeInput disabled={!darfSchreiben}
                  value={headerForm.planned_wrap ?? project?.settings?.default_wrap_time ?? 1200}
                  onChange={v => updateHeader('planned_wrap', v)}
                  label={tt(D.geplanterDrehschlussName)}
                  className="h-9 w-28 font-mono"
                />
                {headerForm.planned_wrap == null && <p className="text-[10px] text-muted-foreground mt-1 max-w-[14rem]">{tt(D.ausStammdaten)}</p>}
              </div>
              {(callSheet?.arbeitszeit?.befunde ?? []).length > 0 && (
                <div role="status" className="flex-1 min-w-[14rem]">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-amber-700 dark:text-amber-400 mb-1">{tt(D.arbeitszeitTitel)}</p>
                  <ul className="text-xs space-y-0.5">
                    {(callSheet.arbeitszeit.befunde as any[]).map((b, i) => (
                      <li key={i}>
                        <span className="font-semibold">{b.quelle}</span>: {b.text}
                        {b.personen?.length > 0 && <span className="text-muted-foreground"> ({b.personen.slice(0, 4).join(', ')}{b.personen.length > 4 ? ` +${b.personen.length - 4}` : ''})</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* ── Info strip: location, weather, sunrise, sunset ─────────── */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Location */}
              <div className="bg-muted/30 border border-border/50 rounded-lg px-3 py-2.5">
                <div className="flex items-center gap-1.5 mb-1.5">
                  <MapPin className="w-3 h-3 text-muted-foreground" />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60 truncate min-w-0">{tt(dispoT.location)}</span>
                </div>
                <p className="text-sm font-semibold truncate">
                  {locationName || <span className="text-muted-foreground font-normal">-</span>}
                </p>
              </div>

              {/* Weather */}
              <div className="bg-muted/30 border border-border/50 rounded-lg px-3 py-2.5">
                <div className="flex items-center gap-1.5 mb-1">
                  <CloudSun className="w-3 h-3 text-muted-foreground" />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60 truncate min-w-0">{tt(dispoT.weather)}</span>
                  <button
                    onClick={fetchWeather}
                    disabled={weatherLoading}
                    className="ml-auto shrink-0 -my-2 -mr-2 px-2 py-2 text-[10px] text-primary hover:underline disabled:opacity-50"
                    title={tt(dispoT.weather)}
                  >
                    {weatherLoading ? tt(dispoT.weatherFetching) : tt(dispoT.weatherFetch)}
                  </button>
                </div>
                <Input disabled={!darfSchreiben}
                  value={headerForm.weather_forecast || ''}
                  aria-label={tt(D.wetterlage)}
                  onChange={e => updateHeader('weather_forecast', e.target.value)}
                  className="h-7 text-xs border-0 bg-transparent p-0 focus-visible:ring-0 focus-visible:ring-offset-0 font-semibold shadow-none"
                  placeholder={tt(dispoT.weatherPlaceholder)}
                />
              </div>

              {/* Sunrise */}
              <div className="bg-muted/30 border border-border/50 rounded-lg px-3 py-2.5">
                <div className="flex items-center gap-1.5 mb-1">
                  <Sunrise className="w-3 h-3 text-amber-400" />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60 truncate min-w-0">{tt(dispoT.sunrise)}</span>
                  <button
                    onClick={holeSonnenzeiten}
                    disabled={sonneLaedt}
                    className="ml-auto shrink-0 -my-2 -mr-2 px-2 py-2 text-[10px] text-primary hover:underline disabled:opacity-50"
                    title={tt(D.sonnenTitel)}
                  >
                    {sonneLaedt ? tt(dispoT.weatherFetching) : tt(dispoT.weatherFetch)}
                  </button>
                </div>
                <Input disabled={!darfSchreiben}
                  value={headerForm.sunrise || ''}
                  aria-label={tt(D.sonnenaufgang)}
                  onChange={e => updateHeader('sunrise', e.target.value)}
                  onBlur={e => sonnenzeitPruefen('sunrise', e.target.value)}
                  className="h-7 text-xs border-0 bg-transparent p-0 focus-visible:ring-0 focus-visible:ring-offset-0 font-mono font-semibold shadow-none"
                  placeholder="05:30"
                />
              </div>

              {/* Sunset */}
              <div className="bg-muted/30 border border-border/50 rounded-lg px-3 py-2.5">
                <div className="flex items-center gap-1.5 mb-1">
                  <Sunset className="w-3 h-3 text-orange-400" />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60 truncate min-w-0">{tt(dispoT.sunset)}</span>
                </div>
                <Input disabled={!darfSchreiben}
                  value={headerForm.sunset || ''}
                  aria-label={tt(D.sonnenuntergang)}
                  onChange={e => updateHeader('sunset', e.target.value)}
                  onBlur={e => sonnenzeitPruefen('sunset', e.target.value)}
                  className="h-7 text-xs border-0 bg-transparent p-0 focus-visible:ring-0 focus-visible:ring-offset-0 font-mono font-semibold shadow-none"
                  placeholder="20:45"
                />
              </div>
            </div>

            {/* ── Drehort und Versorgung (AP C4): Krankenhaus, Basecamp, Parken
                vom Motiv vorbelegt, dazu Frühstück, Mittag, Temperaturen, Funk ── */}
            <div data-einfuehrung="versorgung" className="bg-muted/30 border border-border/50 rounded-lg px-3 py-3 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <HeartPulse className="w-3.5 h-3.5 text-muted-foreground" />
                <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60">{tt(KT.versorgung)}</span>
                {darfSchreiben && callSheet?.vom_motiv && (
                  <button type="button" className="ml-auto text-[11px] text-primary hover:underline"
                    title={tt(KT.vomMotivTitel).replace('{motiv}', callSheet.vom_motiv.motiv)}
                    onClick={() => {
                      const m = callSheet.vom_motiv
                      aendereKopf({ hospital_name: m.hospital_name, hospital_address: m.hospital_address, basecamp: m.basecamp, crew_parking: m.crew_parking })
                      toast({ title: tt(KT.vomMotivErledigt) })
                    }}>
                    {tt(KT.vomMotiv)}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {([['hospital_name', KT.krankenhaus], ['hospital_address', KT.krankenhausAdresse], ['basecamp', KT.basecamp], ['crew_parking', KT.parken]] as const).map(([k, text]) => (
                  <label key={k} className="space-y-1 text-[11px] text-muted-foreground">
                    <span>{tt(text)}</span>
                    <Input disabled={!darfSchreiben} value={headerForm[k] || ''} onChange={e => updateHeader(k, e.target.value)} className="h-8 text-sm text-foreground" />
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <label className="space-y-1 text-[11px] text-muted-foreground"><span className="block">{tt(KT.fruehstueck)}</span>
                  <OptionaleZeit value={headerForm.breakfast_call || 0} onChange={v => updateHeader('breakfast_call', v)} label={tt(KT.fruehstueck)} disabled={!darfSchreiben} />
                </label>
                <label className="space-y-1 text-[11px] text-muted-foreground"><span className="block">{tt(KT.mittag)}</span>
                  <OptionaleZeit value={headerForm.lunch_call || 0} onChange={v => updateHeader('lunch_call', v)} label={tt(KT.mittag)} disabled={!darfSchreiben} />
                </label>
                <label className="space-y-1 text-[11px] text-muted-foreground"><span className="block">{tt(KT.tempHoch)}</span>
                  <Input disabled={!darfSchreiben} value={headerForm.weather_high || ''} onChange={e => updateHeader('weather_high', e.target.value)} placeholder="14 °C" className="h-8 text-sm w-24 text-foreground" />
                </label>
                <label className="space-y-1 text-[11px] text-muted-foreground"><span className="block">{tt(KT.tempTief)}</span>
                  <Input disabled={!darfSchreiben} value={headerForm.weather_low || ''} onChange={e => updateHeader('weather_low', e.target.value)} placeholder="6 °C" className="h-8 text-sm w-24 text-foreground" />
                </label>
                <label className="space-y-1 text-[11px] text-muted-foreground flex-1 min-w-[12rem]"><span className="block">{tt(KT.funk)}</span>
                  <Input disabled={!darfSchreiben} value={headerForm.walkie_channels || ''} onChange={e => updateHeader('walkie_channels', e.target.value)} placeholder={tt(KT.funkPh)} className="h-8 text-sm text-foreground" />
                </label>
              </div>
              <StromFeld form={headerForm} setzen={aendereKopf} disabled={!darfSchreiben} />
            </div>
          </div>
        )}
      </div>

      {/* ── Anordenbare Abschnitte (Kopfleiste: Seite anordnen) ── */}
      <SeitenBloecke
        seite="tagesdispo"
        className="space-y-5"
        bloecke={[
          {
            id: 'szenen', titel: bloeckeT.szenen, inhalt: currentDay?.scenes?.length > 0 && (
              <div className="space-y-5">
                <ScenesTable scenes={currentDay.scenes} zeitplan={callSheet?.zeitplan} dayId={selectedDayId} darf={darfSchreiben} mittag={callSheet?.lunch_call || null}
                  onGeaendert={() => queryClient.invalidateQueries({ queryKey: ['call-sheet', selectedDayId] })} />
                <Schlechtwetter szenen={currentDay.cover_sets} />
              </div>
            ),
          },
          {
            // Besetzung und Stab des Tages
            id: 'dispo', titel: bloeckeT.dispo, inhalt: !isLoading && headerForm && (
            <>
              {!callSheet?.id ? (
                <div className="bg-card border border-border/60 rounded-xl p-8 text-center">
                  <ClipboardList className="w-10 h-10 mx-auto mb-3 text-muted-foreground/30" />
                  <p className="text-sm text-muted-foreground mb-1">{tt(dispoT.callSheetNotCreated)}</p>
                  <p className="text-xs text-muted-foreground/60 mb-4">
                    {tt(dispoT.callSheetHint)}
                  </p>
                  <Button size="sm" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate(headerForm, { onSuccess: () => toast({ title: tt(dispoT.saved) }) })}>
                    <Save className="w-3.5 h-3.5 mr-1.5" />{tt(dispoT.createDispo)}
                  </Button>
                </div>
              ) : (
                <CallSheetBlock
                  callSheet={callSheet}
                  projectId={pid}
                  onSaveEntries={(entries) => saveEntriesMutation.mutateAsync(entries)}
                  onRefresh={() => queryClient.invalidateQueries({ queryKey: ['call-sheet', selectedDayId] })}
                />
              )}
            </>
      
            ),
          },
          {
            // Fahrdispo (AP E7)
            id: 'fahrdispo', titel: bloeckeT.fahrdispo, inhalt: !isLoading && callSheet?.id && (
              <FahrdispoBlock callSheet={callSheet} pid={pid} darf={darfSchreiben}
                onGeaendert={() => queryClient.invalidateQueries({ queryKey: ['call-sheet', selectedDayId] })} />
            ),
          },
          {
            // Abteilungen aus dem Breakdown (AP C4)
            id: 'abteilungen', titel: bloeckeT.abteilungen, inhalt: !isLoading && headerForm && callSheet?.id && (
              <AbteilungenBlock callSheet={callSheet} notizen={headerForm.dept_notes || ''} darf={darfSchreiben}
                setzen={text => updateHeader('dept_notes', text)} />
            ),
          },
          {
            // Zeiten verschieben, Hinweise, Catering
            id: 'zeiten', titel: bloeckeT.zeitenHinweise, inhalt: !isLoading && headerForm && (
            <div data-einfuehrung="zeiten" className="grid grid-cols-1 lg:grid-cols-5 gap-4">
              {/* Time shift card */}
              <div className="lg:col-span-2 bg-card border border-border/60 rounded-xl p-4 h-fit">
                <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-3">
                  {tt(dispoT.shiftTimes)}
                </p>
                <div className="flex items-center gap-2 mb-3">
                  <Button variant="outline" size="icon" className="w-7 h-7"
                    aria-label={tt(D.weniger5)}
                    onClick={() => setShiftAmount(Math.max(5, shiftAmount - 5))}>
                    <Minus className="w-3 h-3" />
                  </Button>
                  <span className="text-sm font-mono font-bold w-14 text-center tabular-nums">
                    {shiftAmount} {tt(D.min)}
                  </span>
                  <Button variant="outline" size="icon" className="w-7 h-7"
                    aria-label={tt(D.mehr5)}
                    onClick={() => setShiftAmount(shiftAmount + 5)}>
                    <Plus className="w-3 h-3" />
                  </Button>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" className="flex-1 h-8 text-xs font-bold"
                    onClick={() => vorschauHolen(-shiftAmount)} disabled={!callSheet?.id || !darfSchreiben}>
                    −{shiftAmount} {tt(D.min)}
                  </Button>
                  <Button variant="outline" size="sm" className="flex-1 h-8 text-xs font-bold"
                    onClick={() => vorschauHolen(shiftAmount)} disabled={!callSheet?.id || !darfSchreiben}>
                    +{shiftAmount} {tt(D.min)}
                  </Button>
                </div>
                {verschiebeVorschau && (
                  <div role="status" className="mt-3 space-y-2 text-xs">
                    <p>
                      {verschiebeVorschau.general_call
                        ? tt(fahrT.vorschauText).replace('{alt}', formatTime(verschiebeVorschau.general_call.alt)).replace('{neu}', formatTime(verschiebeVorschau.general_call.neu)).replace('{n}', String(verschiebeVorschau.anzahl))
                        : tt(fahrT.vorschauOhneCall).replace('{n}', String(verschiebeVorschau.anzahl))}
                    </p>
                    <div className="flex gap-2">
                      <Button size="sm" className="h-7 text-xs" onClick={() => shiftMutation.mutate(verschiebeVorschau.minuten)} disabled={shiftMutation.isPending}>
                        {tt(fahrT.verschieben)} ({verschiebeVorschau.minuten > 0 ? '+' : ''}{verschiebeVorschau.minuten} {tt(D.min)})
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setVerschiebeVorschau(null)}>{tt(uiT.cancel)}</Button>
                    </div>
                  </div>
                )}
                {letzteVerschiebung !== null && !verschiebeVorschau && (
                  <Button size="sm" variant="outline" className="mt-3 h-7 text-xs w-full" disabled={shiftMutation.isPending}
                    onClick={() => shiftMutation.mutate(-letzteVerschiebung)}>
                    {tt(fahrT.rueckgaengig).replace('{n}', `${-letzteVerschiebung > 0 ? '+' : ''}${-letzteVerschiebung}`)}
                  </Button>
                )}
              </div>

              {/* Notes + Catering card */}
              <div className="lg:col-span-3 space-y-3">
                <div className="bg-card border border-border/60 rounded-xl p-4">
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                      {tt(dispoT.generalNotes)}
                    </p>
                  </div>
                  <Textarea disabled={!darfSchreiben}
                    value={headerForm?.notes || ''}
                    aria-label={tt(D.hinweiseAlle)}
                    onChange={e => updateHeader('notes', e.target.value)}
                    rows={3}
                    className="text-sm resize-none"
                    placeholder={tt(dispoT.notesPlaceholder)}
                  />
                </div>
                <div className="bg-card border border-border/60 rounded-xl p-4">
                  <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-3">
                    🍽 {tt(dispoT.catering)}
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button variant="outline" size="icon" className="w-8 h-8"
                      aria-label={tt(D.verpflegungWeniger)}
                      onClick={() => {
                        const n = Math.max(0, (currentDay?.catering_count || 0) - 1)
                        api.drehplan.updateDay(selectedDayId!, { catering_count: n }).then(() =>
                          queryClient.invalidateQueries({ queryKey: ['shoot-days', pid] })
                        )
                      }}>
                      <Minus className="w-3.5 h-3.5" />
                    </Button>
                    <div className="text-center">
                      <div className="text-2xl font-black tabular-nums">{currentDay?.catering_count || 0}</div>
                      <div className="text-[10px] text-muted-foreground uppercase tracking-wide">{tt(dispoT.cateringPersons)}</div>
                    </div>
                    <Button variant="outline" size="icon" className="w-8 h-8"
                      aria-label={tt(D.verpflegungMehr)}
                      onClick={() => {
                        const n = (currentDay?.catering_count || 0) + 1
                        api.drehplan.updateDay(selectedDayId!, { catering_count: n }).then(() =>
                          queryClient.invalidateQueries({ queryKey: ['shoot-days', pid] })
                        )
                      }}>
                      <Plus className="w-3.5 h-3.5" />
                    </Button>
                    <span className="text-xs text-muted-foreground ml-2">
                      {(currentDay?.catering_count || 0) === 0 ? tt(dispoT.cateringEmpty) : tt(dispoT.cateringPlan)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
      
            ),
          },
        ]}
      />
    </div>
  )
}
