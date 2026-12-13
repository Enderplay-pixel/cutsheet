import { useState, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { meldeMassenLoeschung } from '@/lib/loeschen'
import { massT } from '@/lib/texte/Massenaktion'
import { Aktionsleiste, AuswahlKaestchen, AlleKaestchen, menge, type Massenaktion } from '@/components/Aktionsleiste'
import { useAuswahl } from '@/lib/auswahl'
import { useAutosave } from '@/lib/speicherstand'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNeueZeile } from '@/lib/neueZeile'
import { useSprungZiel } from '@/lib/sprungZiel'
import { AufgabenAmObjekt } from '@/components/AufgabenAmObjekt'
import { api } from '@/lib/api'
import { csvHerunterladen, betragCsv } from '@/lib/csv'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { geburtsdatumT } from '@/lib/texte/Vertraege'
import { useDownload } from '@/lib/useDownload'
import { formatCurrency, cn } from '@/lib/utils'
import { Plus, Trash2, User, Users, Phone, Mail, ChevronDown, ChevronUp, Download } from 'lucide-react'
import { useProjectPerms } from '@/contexts/ProjectRoleContext'
import { useT } from '@/lib/useT'
import { castT, uiT } from '@/lib/i18n'
import { useSchreibrecht } from '@/lib/useSchreibrecht'
import { Switch } from '@/components/ui/switch'
import { planungT } from '@/lib/texte/Besetzung'
import { AgenturAuswahl } from '@/components/AgenturAuswahl'

function Avatar({ name, color = 'primary' }: { name: string; color?: string }) {
  return (
    <div className={cn(
      'w-9 h-9 rounded-full flex items-center justify-center text-sm font-semibold shrink-0',
      color === 'primary' ? 'bg-primary/15 text-primary' : 'bg-amber-500/15 text-amber-400'
    )}>
      {name?.[0]?.toUpperCase() || '?'}
    </div>
  )
}

/** Kopfzeile einer Karte: per Maus und per Tastatur (Enter, Leertaste) aufklappbar. */
const aufklappbar = (expanded: boolean, umschalten: () => void) => ({
  role: 'button' as const,
  tabIndex: 0,
  'aria-expanded': expanded,
  // Die neue Karte klappt sich nach dem Anlegen auf (lib/neueZeile.ts)
  'data-aufklappen': '',
  onClick: umschalten,
  onKeyDown: (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); umschalten() }
  },
})

function CharacterCard({ char, scenes, onDelete }: { char: any; scenes: any[]; onDelete: () => void }) {
  const [expanded, setExpanded] = useState(false)
  const [form, setForm] = useState(char)
  const queryClient = useQueryClient()
  const { projectId } = useParams()
  const pid = Number(projectId)
  const { canEdit } = useProjectPerms()
  const { darfSchreiben } = useSchreibrecht()

  const tt = useT()

  const mutation = useMutation({
    mutationFn: (data: any) => api.characters.update(char.id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['characters', pid] }),
  })
  const debouncedUpdate = useAutosave((data: any) => mutation.mutateAsync(data), 500).spaeter
  const update = (key: string, value: any) => {
    const next = { ...form, [key]: value }
    setForm(next)
    debouncedUpdate(next)
  }

  const sceneList = scenes.filter(s => s.characters?.some((c: any) => c.character_id === char.id))

  return (
    <div data-einfuehrung="rolle" data-zeile={char.id} data-objekt={`rolle-${char.id}`} className="border border-border/60 rounded-xl overflow-hidden bg-card hover:border-border transition-colors">
      <div
        className="flex items-center gap-3 p-4 cursor-pointer"
        {...aufklappbar(expanded, () => setExpanded(!expanded))}
      >
        <Avatar name={form.name} color="primary" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold truncate">{form.name || tt(castT.keinName)}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {[form.age_range, form.gender].filter(Boolean).join(' · ')}
            {sceneList.length > 0 && ` · ${sceneList.length} ${tt(castT.scenesList)}`}
          </p>
        </div>
        {canEdit && (
          <button onClick={e => { e.stopPropagation(); onDelete() }}
            aria-label={tt(castT.figurLoeschen).replace('{name}', form.name || '')} title={tt(castT.figurLoeschen).replace('{name}', form.name || '')}
            className="w-7 h-7 flex items-center justify-center rounded hover:bg-destructive/10 text-muted-foreground/40 hover:text-destructive transition-colors">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
        {expanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
      </div>

      {expanded && (
        // Ohne Schreibrecht gesperrt - vorher scheiterten Eingaben erst am Server
        <fieldset disabled={!darfSchreiben} className="border-0 border-t border-border/40 m-0 min-w-0 p-4 bg-muted/20 space-y-3 animate-fade-up">
          <div>
            <Label className="text-xs text-muted-foreground">{tt(uiT.name)}</Label>
            <Input aria-label={tt(uiT.name)} data-erstes-feld value={form.name || ''} onChange={e => update('name', e.target.value)} className="mt-1 h-8 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground">{tt(castT.labelAge)}</Label>
              <Input aria-label={tt(castT.labelAge)} value={form.age_range || ''} onChange={e => update('age_range', e.target.value)} className="mt-1 h-8 text-sm" placeholder={tt(castT.alterBeispiel)} />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">{tt(castT.labelGender)}</Label>
              <Select value={form.gender || ''} onValueChange={v => update('gender', v)}>
                <SelectTrigger aria-label={tt(castT.labelGender)} className="mt-1 h-8 text-xs"><SelectValue placeholder="-" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Männlich" className="text-xs">{tt(castT.genderM)}</SelectItem>
                  <SelectItem value="Weiblich" className="text-xs">{tt(castT.genderF)}</SelectItem>
                  <SelectItem value="Divers" className="text-xs">{tt(castT.genderD)}</SelectItem>
                  <SelectItem value="Keine Angabe" className="text-xs">{tt(castT.genderN)}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">{tt(castT.labelDescr)}</Label>
            <Textarea aria-label={tt(castT.labelDescr)} value={form.description || ''} onChange={e => update('description', e.target.value)}
              rows={2} className="mt-1 text-xs resize-none" />
          </div>
          {sceneList.length > 0 && (
            <div>
              <Label className="text-xs text-muted-foreground mb-1.5 block">{tt(castT.scenesList)}</Label>
              <div className="flex flex-wrap gap-1">
                {sceneList.map((s: any) => (
                  <span key={s.id} className="text-[11px] bg-muted px-2 py-0.5 rounded text-muted-foreground">
                    {tt(castT.scene)} {s.scene_number}
                  </span>
                ))}
              </div>
            </div>
          )}
        </fieldset>
      )}
      {/* Aufgaben an dieser Rolle (Aufgaben-Plan AU6); außerhalb des Fieldsets,
          das ohne Schreibrecht auch das Öffnen einer Aufgabe sperren würde */}
      {expanded && (
        <div className="px-4 pb-4 bg-muted/20">
          <AufgabenAmObjekt art="rolle" id={Number(char.id)} />
        </div>
      )}
    </div>
  )
}

function CastCard({ castMember, characters, daysCount, onDelete, auswahl }: {
  castMember: any; characters: any[]; daysCount: number; onDelete: () => void
  auswahl?: { an: boolean; umschalten: (bereich: boolean) => void }
}) {
  const [expanded, setExpanded] = useState(false)
  const [form, setForm] = useState(castMember)
  const queryClient = useQueryClient()
  const { projectId } = useParams()
  const pid = Number(projectId)
  const { canEdit } = useProjectPerms()
  const { darfSchreiben, siehtGagen } = useSchreibrecht()

  const tt = useT()

  const { toast } = useToast()
  const mutation = useMutation({
    mutationFn: (data: any) => api.cast.update(castMember.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cast', pid] })
      // Eine andere Rolle heißt andere Drehtage; Haltetage ändern den DOOD
      queryClient.invalidateQueries({ queryKey: ['drehtage', pid] })
      queryClient.invalidateQueries({ queryKey: ['dood-report', pid] })
    },
    // Bis zum 13.11.2026 ohne: Eine Ablehnung blieb unsichtbar
    onError: (f: any) => toast({ title: tt(planungT.nichtGespeichert), description: f.message, variant: 'destructive' }),
  })
  const debouncedUpdate = useAutosave((data: any) => mutation.mutateAsync(data), 500).spaeter
  const update = (key: string, value: any) => uebernimm({ [key]: value })
  const uebernimm = (felder: Record<string, any>) => {
    const next = { ...form, ...felder }
    // Drop hängt an den Haltetagen und an einer Mindestzahl (der Server prüft dasselbe)
    if (!next.hold_allowed || !(Number(next.drop_min_days) > 0)) next.drop_allowed = false
    setForm(next)
    debouncedUpdate(next)
  }

  const character = characters.find(c => c.id === castMember.character_id)
  const totalFee = (form.fee_per_day || 0) * daysCount

  // Das Geburtsdatum geht über die Jugendschutz-Route, die es prüft. Beim
  // Verlassen des Felds, nicht beim Tippen: Das Feld meldet sonst schon
  // "0002-…", während die Jahreszahl entsteht (Fund 263).
  const geburtsdatum = useMutation({
    mutationFn: (wert: string) => api.jugendschutz.speichern(pid, 'cast', castMember.id, { birthdate: wert || null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cast', pid] })
      queryClient.invalidateQueries({ queryKey: ['jugendschutz', pid] })
    },
    onError: (f: any) => toast({ title: tt(geburtsdatumT.nichtGespeichert), description: f.message, variant: 'destructive' }),
  })
  const bisher = castMember.birthdate ? String(castMember.birthdate).slice(0, 10) : ''

  return (
    <div data-einfuehrung="darsteller" data-zeile={castMember.id} className="border border-border/60 rounded-xl overflow-hidden bg-card hover:border-border transition-colors">
      <div className="flex items-center gap-3 p-4 cursor-pointer" {...aufklappbar(expanded, () => setExpanded(!expanded))}>
        {/* Mehrfachauswahl (AP D3) */}
        {auswahl && <AuswahlKaestchen an={auswahl.an} name={form.actor_name || tt(castT.keinName)} onUmschalten={auswahl.umschalten} />}
        <Avatar name={form.actor_name} color="amber" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold truncate">{form.actor_name || tt(castT.keinName)}</div>
          <p className="text-xs text-muted-foreground">
            {character ? tt(castT.als).replace('{name}', character.name) : tt(castT.noRole)}
            {daysCount > 0 && ` · ${daysCount} ${tt(castT.shootDays)}`}
            {totalFee > 0 && ` · ${formatCurrency(totalFee)}`}
          </p>
        </div>
        {canEdit && (
          <button onClick={e => { e.stopPropagation(); onDelete() }}
            aria-label={tt(castT.darstellerLoeschen).replace('{name}', form.actor_name || '')} title={tt(castT.darstellerLoeschen).replace('{name}', form.actor_name || '')}
            className="w-7 h-7 flex items-center justify-center rounded hover:bg-destructive/10 text-muted-foreground/40 hover:text-destructive transition-colors">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
        {expanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
      </div>

      {expanded && (
        <fieldset disabled={!darfSchreiben} className="border-0 border-t border-border/40 m-0 min-w-0 p-4 bg-muted/20 space-y-3 animate-fade-up">
          <div>
            <Label className="text-xs text-muted-foreground">{tt(castT.labelActor)}</Label>
            <Input aria-label={tt(castT.labelActor)} data-erstes-feld value={form.actor_name || ''} onChange={e => update('actor_name', e.target.value)} className="mt-1 h-8 text-sm" />
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">{tt(castT.labelRole)}</Label>
            <Select value={String(form.character_id || '__none__')} onValueChange={v => update('character_id', v === '__none__' ? null : Number(v))}>
              <SelectTrigger aria-label={tt(castT.labelRole)} className="mt-1 h-8 text-xs"><SelectValue placeholder={tt(castT.rolleWaehlen)} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__" className="text-xs">{tt(castT.noRole)}</SelectItem>
                {characters.map(c => <SelectItem key={c.id} value={String(c.id)} className="text-xs">{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground flex items-center gap-1"><Mail className="w-3 h-3" />{tt(uiT.email)}</Label>
              <Input aria-label={tt(uiT.email)} value={form.email || ''} onChange={e => update('email', e.target.value)} className="mt-1 h-8 text-xs" type="email" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground flex items-center gap-1"><Phone className="w-3 h-3" />{tt(uiT.phone)}</Label>
              <Input aria-label={tt(uiT.phone)} value={form.phone || ''} onChange={e => update('phone', e.target.value)} className="mt-1 h-8 text-xs" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground">{tt(castT.labelAgency)}</Label>
              <AgenturAuswahl pid={pid} name={tt(castT.labelAgency)} wert={form} onWahl={uebernimm} className="mt-1 h-8 text-xs" mitKontakt />
            </div>
            {siehtGagen && (
            <div>
              <Label className="text-xs text-muted-foreground">{tt(castT.labelFee)}</Label>
              <Input aria-label={tt(castT.labelFee)} type="number" value={(form.fee_per_day || 0) / 100}
                onChange={e => update('fee_per_day', Math.round(Number(e.target.value) * 100))}
                className="mt-1 h-8 text-xs" />
            </div>
            )}
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">{tt(geburtsdatumT.label)}</Label>
            <Input
              type="date"
              key={bisher}
              defaultValue={bisher}
              max={new Date().toISOString().slice(0, 10)}
              onBlur={e => { if (e.target.value !== bisher) geburtsdatum.mutate(e.target.value) }}
              aria-label={tt(geburtsdatumT.feld).replace('{name}', form.actor_name || '')}
              className="mt-1 h-8 text-xs w-44"
            />
            <p className="text-[11px] text-muted-foreground mt-1">{tt(geburtsdatumT.hinweis)}</p>
          </div>
          <div data-einfuehrung="planung" className="pt-3 border-t border-border/40 space-y-2.5">
            <p className="text-xs font-semibold">{tt(planungT.titel)}</p>
            <div className="flex items-start gap-2.5">
              <Switch id={`halt-${castMember.id}`} checked={!!form.hold_allowed} onCheckedChange={v => update('hold_allowed', v)} />
              <div>
                <Label htmlFor={`halt-${castMember.id}`} className="text-xs cursor-pointer">{tt(planungT.haltetage)}</Label>
                <p className="text-[11px] text-muted-foreground">{tt(planungT.haltetageHilfe)}</p>
              </div>
            </div>
            {siehtGagen && form.hold_allowed && (
              <div>
                <Label htmlFor={`haltegage-${castMember.id}`} className="text-xs text-muted-foreground">{tt(planungT.haltegage)}</Label>
                <Input id={`haltegage-${castMember.id}`} type="number" min="0" step="0.01" value={(Number(form.hold_fee_per_day) || 0) / 100}
                  onChange={e => update('hold_fee_per_day', Math.max(0, Math.round(Number(e.target.value) * 100) || 0))}
                  className="mt-1 h-8 text-xs w-40" />
                <p className="text-[11px] text-muted-foreground mt-1">{tt(planungT.haltegageHilfe)}</p>
              </div>
            )}
            <div className="flex items-start gap-2.5">
              <Switch id={`drop-${castMember.id}`} checked={!!form.drop_allowed}
                disabled={!form.hold_allowed || !(Number(form.drop_min_days) > 0)}
                onCheckedChange={v => update('drop_allowed', v)} />
              <div className="space-y-1">
                <Label htmlFor={`drop-${castMember.id}`} className="text-xs cursor-pointer">{tt(planungT.drop)}</Label>
                <div className="flex items-center gap-2">
                  <Input id={`droptage-${castMember.id}`} type="number" min="0" max="366" step="1" disabled={!form.hold_allowed}
                    value={form.drop_min_days ?? 0}
                    onChange={e => update('drop_min_days', Math.min(366, Math.max(0, Math.round(Number(e.target.value)) || 0)))}
                    aria-label={tt(planungT.dropTage)} className="h-7 text-xs w-20" />
                  <span className="text-[11px] text-muted-foreground">{tt(planungT.dropTage)}</span>
                </div>
                {!form.hold_allowed
                  ? <p className="text-[11px] text-muted-foreground">{tt(planungT.dropOhneHalt)}</p>
                  : !(Number(form.drop_min_days) > 0) && <p className="text-[11px] text-muted-foreground">{tt(planungT.dropOhneTage)}</p>}
              </div>
            </div>
          </div>
          {form.fee_per_day > 0 && daysCount > 0 && (
            <div className="pt-2 border-t border-border/40 flex items-center justify-between">
              <span className="text-xs text-muted-foreground">{daysCount} {tt(castT.shootDays)} × {formatCurrency(form.fee_per_day)}</span>
              <span className="text-sm font-semibold">{formatCurrency(totalFee)}</span>
            </div>
          )}
        </fieldset>
      )}
    </div>
  )
}

export function Component() {
  const { projectId } = useParams()
  const pid = Number(projectId)
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const download = useDownload()
  const { canEdit } = useProjectPerms()
  const { siehtGagen } = useSchreibrecht()
  // ?rolle={id}: Sprung von einer Aufgabe auf diese Rolle (AU6)
  useSprungZiel('rolle')

  const tt = useT()

  const { data: characters, isLoading: charsLoading } = useQuery({
    queryKey: ['characters', pid],
    queryFn: () => api.characters.list(pid),
  })
  const { data: castList, isLoading: castLoading } = useQuery({
    queryKey: ['cast', pid],
    queryFn: () => api.cast.list(pid),
  })
  const { data: scenes } = useQuery({
    queryKey: ['scenes', pid],
    queryFn: () => api.scenes.list(pid),
  })
  // Drehtage je Darsteller aus dem DOOD-Bericht - dieselbe Zählung wie
  // Kalkulation und DOOD (server/src/lib/drehtage.ts). Vorher suchte die
  // Seite Rollen in der Drehtag-Liste, die dort nie stehen: Gemessen am
  // 03.11.2026 hatte jede Darstellerin 0 Drehtage und die Gagensumme war 0.
  const { data: drehtage } = useQuery({
    queryKey: ['drehtage', pid],
    queryFn: async () => new Map<number, number>(
      (((await api.dood.report(pid)) as any)?.cast ?? []).map((c: any) => [Number(c.id), Number(c.total_work_days) || 0])
    ),
  })

  // Nach dem Anlegen: Karte auf, Cursor im Namen, Platzhalter markiert (AP D10)
  const neueZeile = useNeueZeile()
  const createChar = useMutation({
    mutationFn: () => api.characters.create(pid, { name: tt(castT.neueFigurName), gender: '', age_range: '' }),
    onSuccess: (neu: any) => { queryClient.invalidateQueries({ queryKey: ['characters', pid] }); neueZeile(neu?.id) },
  })
  const deleteChar = useMutation({
    mutationFn: (id: number) => api.characters.delete(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['characters', pid] }),
  })
  const createCast = useMutation({
    mutationFn: () => api.cast.create(pid, { actor_name: tt(castT.neuerDarstellerName) }),
    onSuccess: (neu: any) => { queryClient.invalidateQueries({ queryKey: ['cast', pid] }); neueZeile(neu?.id) },
  })
  // Massenaktionen in der Besetzung (AP D3): löschen, Agentur setzen
  const castAuswahl = useAuswahl((castList || []).map((c: any) => Number(c.id)))
  const castMassen = useMutation({
    mutationFn: ({ aktion, wert }: { aktion: string; wert?: unknown }) => api.massen.besetzung(pid, castAuswahl.liste(), aktion, wert),
    meta: { stumm: true },
    onSuccess: (r: any, { aktion }) => {
      queryClient.invalidateQueries({ queryKey: ['cast', pid] })
      if (aktion === 'loeschen') meldeMassenLoeschung({ projektId: pid, papierkorb: r.papierkorb ?? [], tt, qc: queryClient, titel: tt(massT.geloescht).replace('{n}', menge(r.geloescht, [tt(massT.person), tt(massT.stab)])) })
      else toast({ title: tt(massT.geaendert).replace('{n}', menge(r.geaendert, [tt(massT.person), tt(massT.stab)])) })
      castAuswahl.keine()
    },
    onError: (e: any) => toast({ variant: 'destructive', title: tt(massT.fehler), description: e?.message }),
  })
  const deleteCast = useMutation({
    mutationFn: (id: number) => api.cast.delete(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['cast', pid] }),
  })

  const totalCastFee = (castList || []).reduce((sum: number, c: any) =>
    sum + (c.fee_per_day || 0) * (drehtage?.get(Number(c.id)) ?? 0), 0)

  const exportCsv = () => {
    csvHerunterladen('besetzung.csv', [castT.darsteller, castT.figur, uiT.email, uiT.phone, castT.agentur, ...(siehtGagen ? [uiT.feePerDay] : [])].map(tt),
      (castList || []).map((c: any) => {
        const char = (characters || []).find((ch: any) => ch.id === c.character_id)
        return [c.actor_name, char?.name, c.email, c.phone, c.agency, ...(siehtGagen ? [betragCsv(c.fee_per_day || 0)] : [])]
      }))
  }

  return (
    <div className="px-5 py-6 sm:p-7 max-w-5xl mx-auto animate-fade-up">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-7">
        <div>
          <h1 className="font-display text-[28px] sm:text-[34px]">{tt(castT.title)}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {tt(castT.subtitle).replace('{c}', String(characters?.length || 0)).replace('{d}', String(castList?.length || 0))}
            {totalCastFee > 0 && ` · ${formatCurrency(totalCastFee)} ${tt(castT.totalFee)}`}
          </p>
        </div>
      </div>

      <div data-einfuehrung="export" className="flex justify-end mb-5 gap-2">
        <Button variant="outline" size="sm" onClick={exportCsv}>
          <Download className="w-3.5 h-3.5 mr-1.5" />CSV
        </Button>
        <Button variant="outline" size="sm" onClick={() => download(api.pdf.besetzung(pid), 'besetzung.pdf')}>
            <Download className="w-3.5 h-3.5 mr-1.5" />{tt(castT.pdfBtn)}
          </Button>
      </div>

      <Tabs defaultValue="characters">
        <TabsList data-einfuehrung="reiter" className="h-9 mb-6">
          <TabsTrigger value="characters" data-einfuehrung="reiter-rollen" className="gap-2 text-xs">
            <Users className="w-3.5 h-3.5" />{tt(castT.tabChars)} ({characters?.length || 0})
          </TabsTrigger>
          <TabsTrigger value="cast" data-einfuehrung="reiter-darsteller" className="gap-2 text-xs">
            <User className="w-3.5 h-3.5" />{tt(castT.tabCast)} ({castList?.length || 0})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="characters">
          {canEdit && (
            <div className="flex justify-end mb-4">
              <Button size="sm" onClick={() => createChar.mutate()} disabled={createChar.isPending}>
                <Plus className="w-3.5 h-3.5 mr-1.5" />{tt(castT.newChar)}
              </Button>
            </div>
          )}
          {charsLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[1,2,3].map(i => <Skeleton key={i} className="h-20 rounded-xl" />)}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(characters || []).map((char: any) => (
                <CharacterCard key={char.id} char={char} scenes={scenes || []} onDelete={() => deleteChar.mutate(char.id)} />
              ))}
              {(!characters || characters.length === 0) && (
                <div className="col-span-2 text-center py-16 text-muted-foreground">
                  <Users className="w-10 h-10 mx-auto mb-3 opacity-20" />
                  <p className="text-sm">{tt(castT.noChars)}</p>
                  {canEdit && (
                    <Button size="sm" className="mt-4" onClick={() => createChar.mutate()} disabled={createChar.isPending}>
                      <Plus className="w-3.5 h-3.5 mr-1.5" />{tt(castT.firstChar)}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent value="cast">
          {canEdit && (
            <div className="flex items-center justify-between mb-4">
              {(castList || []).length > 0 ? (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <AlleKaestchen an={castAuswahl.alleGewaehlt} onUmschalten={() => (castAuswahl.alleGewaehlt ? castAuswahl.keine() : castAuswahl.alle())} />
                  {tt(massT.alle)}
                </label>
              ) : <span />}
              <Button size="sm" onClick={() => createCast.mutate()} disabled={createCast.isPending}>
                <Plus className="w-3.5 h-3.5 mr-1.5" />{tt(castT.newCast)}
              </Button>
            </div>
          )}
          {castLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[1,2].map(i => <Skeleton key={i} className="h-20 rounded-xl" />)}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(castList || []).map((c: any) => (
                <CastCard key={c.id} castMember={c} characters={characters || []} daysCount={drehtage?.get(Number(c.id)) ?? 0} onDelete={() => deleteCast.mutate(c.id)}
                  auswahl={canEdit ? { an: castAuswahl.ist(Number(c.id)), umschalten: (bereich) => castAuswahl.umschalten(Number(c.id), bereich) } : undefined} />
              ))}
              <div className="md:col-span-2">
                <Aktionsleiste anzahl={castAuswahl.anzahl} was={[tt(massT.person), tt(massT.stab)]} laeuft={castMassen.isPending}
                  aktionen={[{ schluessel: 'agency', label: tt(massT.agentur), eingabe: { art: 'text', max: 200, vorschlaege: [...new Set((castList || []).map((c: any) => c.agency).filter(Boolean))] as string[] } }]}
                  onAnwenden={(aktion, roh) => castMassen.mutate({ aktion, wert: roh })}
                  onLoeschen={() => castMassen.mutate({ aktion: 'loeschen' })} onAufheben={castAuswahl.keine} />
              </div>
              {(!castList || castList.length === 0) && (
                <div className="col-span-2 text-center py-16 text-muted-foreground">
                  <User className="w-10 h-10 mx-auto mb-3 opacity-20" />
                  <p className="text-sm">{tt(castT.noCast)}</p>
                  {canEdit && (
                    <Button size="sm" className="mt-4" onClick={() => createCast.mutate()} disabled={createCast.isPending}>
                      <Plus className="w-3.5 h-3.5 mr-1.5" />{tt(castT.firstCast)}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
