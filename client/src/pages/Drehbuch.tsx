import { useState, useRef, useEffect } from 'react'
import { drehortT as DT } from '@/lib/texte/MotivDrehort'
import { szenenkopf } from '@/lib/szenenkopf'
import { useAutosave, verfolge } from '@/lib/speicherstand'
import { planErneuern } from '@/lib/planErneuern'
import { useDownload } from '@/lib/useDownload'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { vorstopp, zeitText, zeitLesen } from '@/lib/vorstopp'
import { vorstoppT } from '@/lib/texte/Vorstopp'
import { coverT } from '@/lib/texte/CoverSets'
import { Switch } from '@/components/ui/switch'
import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNeueZeile } from '@/lib/neueZeile'
import { useSprungZiel } from '@/lib/sprungZiel'
import { AufgabenAmObjekt } from '@/components/AufgabenAmObjekt'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/use-toast'
import { Skeleton } from '@/components/ui/skeleton'
import { cn, eighthsToString, szenenArt, formatDate } from '@/lib/utils'
import { Plus, Trash2, Upload, Download, FileText, MapPin, Users, ChevronDown, ChevronUp, Tag, Search, Film, Umbrella } from 'lucide-react'
import { useProjectPerms } from '@/contexts/ProjectRoleContext'
import { useT } from '@/lib/useT'
import { tagNummer } from '@/lib/units'
import { scenesT, uiT } from '@/lib/i18n'
import { useSchreibrecht } from '@/lib/useSchreibrecht'
import { fassungT } from '@/lib/texte/Fassungen'
import { useAuswahl } from '@/lib/auswahl'
import { Aktionsleiste, AuswahlKaestchen, AlleKaestchen, menge, type Massenaktion } from '@/components/Aktionsleiste'
import { massT } from '@/lib/texte/Massenaktion'
import { meldeMassenLoeschung } from '@/lib/loeschen'

const INT_EXT_OPTIONS = ['INT', 'EXT', 'INT/EXT']
const DAY_NIGHT_OPTIONS = ['TAG', 'NACHT', 'DÄMMERUNG', 'MORGEN']
const INVENTORY_CATS = ['Requisite', 'Kostüm', 'Maske', 'SFX', 'VFX', 'Fahrzeuge', 'Tiere', 'Waffen', 'Stunts', 'Sonstiges']

/** Farben wie im Drehplan und in der Tagesdispo (index.css, `.szene-*`). */
function getColor(int_ext: string, day_night: string) {
  const art = `szene-${szenenArt(int_ext, day_night)}`
  return { dot: cn(art, 'szene-punkt'), row: 'hover:bg-muted/30', border: cn(art, 'szene-kante') }
}

// Ein geleertes Zahlenfeld ist ein Zwischenstand beim Tippen. Vorher sprang es
// sofort auf 8 bzw. 60 zurück (gemessen am 01.11.2026).
const zahl = (wert: string) => (wert === '' ? '' : Number(wert))

/**
 * Szenen stehen auch im Drehplan (über die Drehtage) und im Drehbuch-Editor.
 * Vorher wurde nur die Szenenliste erneuert - gemessen am 01.11.2026: Szene
 * in "BAD" umbenannt, der Drehplan zeigte danach weiter den alten Titel.
 */
function szenenErneuern(queryClient: ReturnType<typeof useQueryClient>, projectId: number) {
  planErneuern(queryClient, projectId)
}

function SceneRow({ scene, locations, characters, projectId, gesperrt, auswahl }: {
  scene: any; locations: any[]; characters: any[]; projectId: number; gesperrt: boolean
  /** Mehrfachauswahl (AP D3) - nur mit Schreibrecht */
  auswahl?: { an: boolean; umschalten: (bereich: boolean) => void }
}) {
  const { canEdit } = useProjectPerms()
  const tt = useT()
  const [expanded, setExpanded] = useState(false)
  const [form, setForm] = useState(scene)
  // Vorstopp als m:ss im Feld, gespeichert in Sekunden (AP E5)
  const [vorstoppText, setVorstoppText] = useState(scene.pretimed_seconds == null ? '' : zeitText(scene.pretimed_seconds))
  const [newItem, setNewItem] = useState('')
  const [newItemCat, setNewItemCat] = useState('Requisite')
  const queryClient = useQueryClient()
  const { toast } = useToast()

  /**
   * Speichern läuft nacheinander, nie nebeneinander.
   *
   * Der Server vergleicht beim Speichern den mitgeschickten Zeitstempel mit
   * dem gespeicherten, um fremde Änderungen zu erkennen. Zwei eigene
   * Speichervorgänge sahen für ihn aus wie zwei Personen: Der zweite brachte
   * den Stand von vor dem ersten mit und wurde abgelehnt.
   *
   * Gemessen am 24.10.2026 beim Tippen eines Szenentitels: erstes Speichern
   * 200, jedes weitere 409. Im Eingabefeld stand "LAGERHALLE EINS ZWEI DREI",
   * in der Datenbank "LAGERHALLE EINS" - ab dem ersten Speichern kam nichts
   * mehr an, bis die Seite neu geladen wurde.
   *
   * Deshalb zwei Dinge: Der bestätigte Zeitstempel wird übernommen, und es
   * ist immer nur ein Speichervorgang unterwegs. Was währenddessen anfällt,
   * wartet und geht mit dem dann gültigen Stand hinterher. Die Sperre gegen
   * fremde Änderungen bleibt damit erhalten - sie trifft nur nicht mehr den,
   * der gerade selbst schreibt.
   */
  const stand = useRef<string | undefined>(scene.updated_at)
  const laeuftGerade = useRef(false)
  const wartet = useRef<any>(null)
  const offen = useRef(false)

  /**
   * Fremde Änderungen übernehmen. Vorher übernahm das Formular neue Daten nur
   * bei einer neuen Szenen-id, Zeitstempel inklusive - gemessen am 01.11.2026:
   * Szene von außen geändert, danach jedes Speichern 409, im Feld der alte
   * Titel, bis die Seite neu geladen wurde. Jetzt gilt der neue Stand, sobald
   * hier nichts auf das Speichern wartet. Der eigene Abruf nach dem Speichern
   * trägt den Zeitstempel, den `onSuccess` schon gesetzt hat, und ändert nichts.
   */
  useEffect(() => {
    if (offen.current || laeuftGerade.current || wartet.current) return
    if (scene.updated_at === stand.current) return
    stand.current = scene.updated_at
    setForm(scene)
    setVorstoppText(scene.pretimed_seconds == null ? '' : zeitText(scene.pretimed_seconds))
  }, [scene])

  const updateMutation = useMutation({
    mutationFn: (data: any) => api.scenes.update(scene.id, { ...data, updated_at: stand.current }),
    onSuccess: (gespeichert: any) => {
      if (gespeichert?.updated_at) stand.current = gespeichert.updated_at
      szenenErneuern(queryClient, projectId)
    },
    // Ohne diesen Zweig waere ein Konflikt stumm: die Aenderung ginge
    // verloren und niemand erfuehre davon. Deshalb Meldung plus Neuladen -
    // danach sieht man den fremden Stand und kann bewusst entscheiden.
    onError: (e: any) => {
      // Ein echter Konflikt: Das Wartende nachzuschicken würde den fremden
      // Stand überschreiben, ohne dass es jemand gesehen hat.
      wartet.current = null
      queryClient.invalidateQueries({ queryKey: ['scenes', projectId] })
      toast({
        variant: 'destructive',
        title: tt(scenesT.nichtGespeichert),
        description: e?.message || tt(scenesT.nichtGespeichertText),
      })
    },
    onSettled: () => {
      laeuftGerade.current = false
      const naechstes = wartet.current
      if (naechstes) { wartet.current = null; speichere(naechstes) }
    },
  })

  function speichere(daten: any) {
    if (laeuftGerade.current) { wartet.current = daten; return }
    laeuftGerade.current = true
    // Stand in der Kopfleiste (AP D1); den Konflikt meldet onError
    verfolge(updateMutation.mutateAsync(daten)).catch(() => {})
  }
  // Gelöschte Szenen landen im Papierkorb (papierkorbWaechter), deshalb ohne
  // Rückfrage. Im gesperrten Drehbuch entfallen sie nur (AP A3).
  const deleteMutation = useMutation({
    mutationFn: () => api.scenes.delete(scene.id),
    onSuccess: () => szenenErneuern(queryClient, projectId),
    onError: () => toast({ title: tt(scenesT.loeschFehler), variant: 'destructive' }),
  })
  const zurueckholenMutation = useMutation({
    mutationFn: () => api.scenes.update(scene.id, { omitted: false }),
    onSuccess: () => szenenErneuern(queryClient, projectId),
    onError: (e: any) => toast({ title: tt(scenesT.loeschFehler), description: e.message, variant: 'destructive' }),
  })
  const addCharMutation = useMutation({
    mutationFn: (charId: number) => api.scenes.addCharacter(scene.id, { character_id: charId }),
    onSuccess: () => szenenErneuern(queryClient, projectId),
  })
  const removeCharMutation = useMutation({
    mutationFn: (charId: number) => api.scenes.removeCharacter(scene.id, charId),
    onSuccess: () => szenenErneuern(queryClient, projectId),
  })
  const addInventoryMutation = useMutation({
    mutationFn: () => api.scenes.addInventory(scene.id, { item: newItem, category: newItemCat }),
    onSuccess: () => { szenenErneuern(queryClient, projectId); setNewItem('') },
  })
  const removeInventoryMutation = useMutation({
    mutationFn: (itemId: number) => api.scenes.removeInventory(scene.id, itemId),
    onSuccess: () => szenenErneuern(queryClient, projectId),
  })

  // Beim Verlassen wird das Offene nachgereicht (AP D1); verfolgt wird in speichere
  const debouncedUpdate = useAutosave((data: any) => {
    offen.current = false
    speichere(data)
    return undefined
  }, 500).spaeter
  const updateField = (key: string, value: any) => {
    // Ein Set gehört zum Motiv (AP C3): Wer das Motiv wechselt, lässt das Set los
    const next = { ...form, [key]: value, ...(key === 'location_id' ? { set_id: null, set_name: null } : {}) }
    setForm(next)
    offen.current = true
    debouncedUpdate({ ...next, eighths: Number(next.eighths) || 8, estimated_minutes: Number(next.estimated_minutes) || 60 })
  }
  const tageszeit = (d: string) => scenesT.tageszeit[d] ? tt(scenesT.tageszeit[d]) : d
  const umschalten = () => setExpanded(e => !e)

  const color = getColor(scene.int_ext, scene.day_night)
  const assignedCharIds = new Set((scene.characters || []).map((c: any) => c.character_id))
  const unassignedChars = characters.filter(c => !assignedCharIds.has(c.id))

  return (
    <div data-zeile={scene.id} data-objekt={`szene-${scene.id}`} className={cn('group border-b border-border/40 last:border-0')}>
      {/* Compact header row - per Tastatur aufklappbar wie in der Besetzung */}
      <div
        className={cn(
          'flex items-center gap-4 px-4 py-2.5 cursor-pointer transition-colors border-l-2',
          color.row, color.border
        )}
        role="button"
        tabIndex={0}
        data-einfuehrung="szene"
        aria-expanded={expanded}
        data-aufklappen
        onClick={umschalten}
        onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); umschalten() } }}
      >
        {auswahl && <AuswahlKaestchen an={auswahl.an} name={tt(scenesT.colNumber) + ' ' + scene.scene_number} onUmschalten={auswahl.umschalten} />}
        {/* Color dot + number */}
        <div className="flex items-center gap-2.5 shrink-0 w-14">
          <span className={cn('w-2 h-2 rounded-full shrink-0', color.dot)} />
          <span className="font-mono text-xs font-semibold text-muted-foreground w-6">{scene.scene_number}</span>
        </div>

        {/* Type badges */}
        <div className="flex gap-1 shrink-0">
          <span className="text-[10px] font-medium text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded">
            {scene.int_ext}
          </span>
          <span className="text-[10px] font-medium text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded">
            {tageszeit(scene.day_night)}
          </span>
        </div>

        {/* Szenenkopf, wie im Drehbuch, darunter die Kurzbeschreibung (AP D4) */}
        <span className={cn('flex-1 min-w-0', scene.omitted && 'line-through text-muted-foreground')}>
          <span className="block text-sm font-medium truncate">{scene.title ? szenenkopf(scene, false) : tt(scenesT.ohneTitel)}</span>
          {scene.summary && <span className="block text-xs text-muted-foreground truncate">{scene.summary}</span>}
        </span>
        {scene.omitted && (
          <span className="text-[10px] font-bold tracking-wide text-muted-foreground bg-muted px-1.5 py-0.5 rounded shrink-0">{tt(fassungT.entfaellt)}</span>
        )}

        {/* Location */}
        {scene.location_name && (
          <span className="text-xs text-muted-foreground truncate max-w-[160px] hidden md:block" title={[scene.location_name, scene.set_name].filter(Boolean).join(' · ')}>
            {scene.location_name}{scene.set_name ? ` · ${scene.set_name}` : ''}
          </span>
        )}

        {/* Characters */}
        {(scene.characters || []).length > 0 && (
          <span className="text-xs text-muted-foreground flex items-center gap-1 shrink-0">
            <Users className="w-3 h-3" />{scene.characters.length}
          </span>
        )}

        {/* Duration */}
        <span className="text-xs text-muted-foreground font-mono shrink-0 w-12 text-right">
          {eighthsToString(scene.eighths || 0)}
        </span>

        <div className="flex items-center gap-1 shrink-0">
          {/* Shot status toggle */}
          <button
            onClick={e => {
              e.stopPropagation()
              const next = scene.shot_status === 'abgedreht' ? 'offen' : 'abgedreht'
              speichere({ ...form, shot_status: next })
              setForm((f: any) => ({ ...f, shot_status: next }))
            }}
            onKeyDown={e => e.stopPropagation()}
            disabled={!canEdit}
            aria-pressed={scene.shot_status === 'abgedreht'}
            data-einfuehrung="abgedreht"
            aria-label={`${tt(scenesT.shotStatus)}: ${scene.scene_number}`}
            title={scene.shot_status === 'abgedreht' ? tt(scenesT.shotStatus) : tt(scenesT.nochNicht)}
            className={cn(
              'w-8 h-8 md:w-5 md:h-5 flex items-center justify-center rounded-full text-xs font-bold transition-colors shrink-0',
              scene.shot_status === 'abgedreht'
                ? 'bg-green-500/15 text-green-500 ring-1 ring-green-500/30'
                : 'bg-muted/60 text-muted-foreground/40 hover:text-muted-foreground'
            )}
          >
            ✓
          </button>
          {canEdit && scene.omitted && (
            <button
              onClick={e => { e.stopPropagation(); zurueckholenMutation.mutate() }}
              onKeyDown={e => e.stopPropagation()}
              aria-label={tt(fassungT.zurueckholenName).replace('{n}', scene.scene_number)}
              className="text-xs font-medium text-primary hover:underline px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {tt(fassungT.zurueckholen)}
            </button>
          )}
          {canEdit && !scene.omitted && (
            <button
              onClick={e => { e.stopPropagation(); deleteMutation.mutate() }}
              onKeyDown={e => e.stopPropagation()}
              title={gesperrt ? tt(fassungT.entfallenLassen).replace('{n}', scene.scene_number) : tt(uiT.delete)}
              aria-label={gesperrt ? tt(fassungT.entfallenLassen).replace('{n}', scene.scene_number) : tt(scenesT.szeneLoeschen).replace('{n}', scene.scene_number)}
              className="w-6 h-6 flex items-center justify-center rounded hover:bg-destructive/10 text-muted-foreground/40 hover:text-destructive transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-within:opacity-100"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
          {expanded ? <ChevronUp className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
        </div>
      </div>

      {/* Expanded edit panel */}
      {expanded && (
        <fieldset disabled={!canEdit} className="px-5 py-5 border-0 border-t border-border/40 m-0 min-w-0 bg-muted/20 space-y-4 animate-fade-up">
          {/* Der Kopf, wie er im Drehbuch steht - aus Nummer, Innen/Außen, Schauplatz, Tageszeit (AP D4) */}
          <p className="font-mono text-sm font-semibold tracking-wide" aria-label={tt(scenesT.colTitle)}>{szenenkopf(form)}</p>
          <div className="grid grid-cols-12 gap-3">
            <div className="col-span-1">
              <Label className="text-xs text-muted-foreground">{tt(scenesT.colNumber)}</Label>
              {/* Im gesperrten Drehbuch bleibt die Nummer (AP A3) - der Server lehnt sonst ab */}
              <Input value={form.scene_number || ''} onChange={e => updateField('scene_number', e.target.value)}
                aria-label={tt(scenesT.colNumber)} className="mt-1 h-8 text-sm font-mono"
                disabled={gesperrt} title={gesperrt ? tt(fassungT.nummerGesperrt) : undefined} />
            </div>
            <div className="col-span-5">
              <Label className="text-xs text-muted-foreground">{tt(scenesT.detailTitle)}</Label>
              <Input value={form.title || ''} onChange={e => updateField('title', e.target.value)}
                aria-label={tt(scenesT.detailTitle)} data-erstes-feld className="mt-1 h-8 text-sm" />
            </div>
            <div className="col-span-2">
              <Label className="text-xs text-muted-foreground">{tt(scenesT.detailIntExt)}</Label>
              <Select value={form.int_ext || 'INT'} onValueChange={v => updateField('int_ext', v)} disabled={!canEdit}>
                <SelectTrigger className="mt-1 h-8 text-xs" aria-label={tt(scenesT.detailIntExt)}><SelectValue /></SelectTrigger>
                <SelectContent>{INT_EXT_OPTIONS.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="col-span-2">
              <Label className="text-xs text-muted-foreground">{tt(scenesT.detailDayNight)}</Label>
              <Select value={form.day_night || 'TAG'} onValueChange={v => updateField('day_night', v)} disabled={!canEdit}>
                <SelectTrigger className="mt-1 h-8 text-xs" aria-label={tt(scenesT.detailDayNight)}><SelectValue /></SelectTrigger>
                <SelectContent>{DAY_NIGHT_OPTIONS.map(o => <SelectItem key={o} value={o}>{tageszeit(o)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="col-span-2">
              <Label className="text-xs text-muted-foreground">{tt(scenesT.detailPages)}</Label>
              <Input type="number" min="1" max="80" value={form.eighths ?? ''}
                onChange={e => updateField('eighths', zahl(e.target.value))} aria-label={tt(scenesT.detailPages)} className="mt-1 h-8 text-sm" />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground">{tt(scenesT.detailLocation)}</Label>
              <Select value={String(form.location_id || '__none__')} onValueChange={v => updateField('location_id', v === '__none__' ? null : Number(v))} disabled={!canEdit}>
                <SelectTrigger className="mt-1 h-8 text-xs" aria-label={tt(scenesT.detailLocation)}><SelectValue placeholder={tt(scenesT.keinMotiv)} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{tt(scenesT.keinMotiv)}</SelectItem>
                  {locations.map(l => <SelectItem key={l.id} value={String(l.id)}>{l.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {/* Set im Motiv (AP C3) */}
            <div>
              <Label className="text-xs text-muted-foreground">{tt(DT.sets)}</Label>
              <Select value={String(form.set_id || '__none__')} onValueChange={v => updateField('set_id', v === '__none__' ? null : Number(v))}
                disabled={!canEdit || !form.location_id}>
                <SelectTrigger className="mt-1 h-8 text-xs" aria-label={tt(DT.sets)}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">-</SelectItem>
                  {((locations.find((l: any) => l.id === form.location_id) as any)?.sets ?? []).map((st: any) => <SelectItem key={st.id} value={String(st.id)}>{st.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">{tt(scenesT.drehzeit)}</Label>
              <Input type="number" min="0" value={form.estimated_minutes ?? ''}
                onChange={e => updateField('estimated_minutes', zahl(e.target.value))} aria-label={tt(scenesT.drehzeit)} className="mt-1 h-8 text-sm" />
            </div>
          </div>

          {/* Erzähltag und Vorstopp (AP E5) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground" title={tt(vorstoppT.erzaehltagHilfe)}>{tt(vorstoppT.erzaehltag)}</Label>
              <Input value={form.story_day || ''} maxLength={12} disabled={!canEdit} onChange={e => updateField('story_day', e.target.value)}
                aria-label={tt(vorstoppT.erzaehltag)} placeholder="1" className="mt-1 h-8 text-sm" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground" title={tt(vorstoppT.vorstoppHilfe)}>{tt(vorstoppT.vorstopp)}</Label>
              <Input value={vorstoppText} disabled={!canEdit} inputMode="numeric"
                onChange={e => setVorstoppText(e.target.value)}
                onBlur={() => {
                  const sek = zeitLesen(vorstoppText)
                  if (sek === undefined) { toast({ title: tt(vorstoppT.unlesbar), variant: 'destructive' }); return }
                  if (sek !== (form.pretimed_seconds ?? null)) updateField('pretimed_seconds', sek)
                  setVorstoppText(sek === null ? '' : zeitText(sek))
                }}
                aria-label={tt(vorstoppT.vorstopp)}
                placeholder={tt(vorstoppT.geschaetzt).replace('{zeit}', zeitText(vorstopp({ eighths: form.eighths }).sekunden))}
                className="mt-1 h-8 text-sm" />
            </div>
          </div>

          {/* Cover-Set und Tag für Nacht (AP C5) */}
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <label className="flex items-center gap-2 text-xs" title={tt(coverT.coverSetHilfe)}>
              <Switch checked={!!form.cover_set} disabled={!canEdit} onCheckedChange={v => updateField('cover_set', v)} aria-label={tt(coverT.coverSet)} />
              <Umbrella className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />{tt(coverT.coverSet)}
            </label>
            {/nacht|night/i.test(String(form.day_night || '')) || form.day_for_night ? (
              <label className="flex items-center gap-2 text-xs" title={tt(coverT.tagFuerNachtHilfe)}>
                <Switch checked={!!form.day_for_night} disabled={!canEdit} onCheckedChange={v => updateField('day_for_night', v)} aria-label={tt(coverT.tagFuerNacht)} />
                {tt(coverT.tagFuerNacht)}
              </label>
            ) : null}
          </div>

          <div>
            <Label className="text-xs text-muted-foreground" htmlFor={`kurz-${scene.id}`}>{tt(scenesT.detailKurz)}</Label>
            <Input id={`kurz-${scene.id}`} value={form.summary || ''} maxLength={120} onChange={e => updateField('summary', e.target.value)}
              placeholder={tt(scenesT.detailKurzHilfe)} className="mt-1 h-8 text-sm" />
          </div>

          <div>
            <Label className="text-xs text-muted-foreground">{tt(scenesT.detailDescr)}</Label>
            <Textarea value={form.description || ''} onChange={e => updateField('description', e.target.value)}
              aria-label={tt(scenesT.detailDescr)} rows={2} className="mt-1 text-sm resize-none" />
          </div>

          {/* Characters */}
          <div>
            <Label className="text-xs text-muted-foreground flex items-center gap-1 mb-2">
              <Users className="w-3 h-3" />{tt(scenesT.detailChars)}
            </Label>
            <div className="flex flex-wrap gap-1.5">
              {(scene.characters || []).map((c: any) => (
                <button key={c.character_id}
                  onClick={() => removeCharMutation.mutate(c.character_id)}
                  aria-label={tt(scenesT.figurRaus).replace('{name}', c.character_name)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-primary/12 text-primary text-xs font-medium hover:bg-red-500/15 hover:text-red-400 transition-colors"
                >
                  {c.character_name} <span className="opacity-60">×</span>
                </button>
              ))}
              {unassignedChars.map(c => (
                <button key={c.id} disabled={addCharMutation.isPending}
                  onClick={() => addCharMutation.mutate(c.id)}
                  aria-label={tt(scenesT.figurRein).replace('{name}', c.name)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md border border-border/60 text-muted-foreground text-xs hover:border-primary/40 hover:text-primary transition-colors disabled:opacity-50 disabled:cursor-wait"
                >
                  <Plus className="w-3 h-3" />{c.name}
                </button>
              ))}
            </div>
          </div>

          {/* Inventory */}
          <div>
            <Label className="text-xs text-muted-foreground flex items-center gap-1 mb-2">
              <Tag className="w-3 h-3" />{tt(scenesT.detailInventory)}
            </Label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {(scene.inventory || []).map((item: any) => (
                <button key={item.id}
                  onClick={() => removeInventoryMutation.mutate(item.id)}
                  aria-label={tt(scenesT.eintragRaus).replace('{name}', item.item)}
                  className="flex items-center gap-1.5 px-2 py-0.5 rounded text-xs border border-border/60 text-muted-foreground hover:border-red-500/40 hover:text-red-400 transition-colors"
                >
                  <span className="text-muted-foreground/50">{scenesT.inventar[item.category] ? tt(scenesT.inventar[item.category]) : item.category}:</span>
                  {item.item} <span className="opacity-50">×</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2 flex-wrap">
              <Select value={newItemCat} onValueChange={setNewItemCat} disabled={!canEdit}>
                <SelectTrigger className="w-32 h-7 text-xs" aria-label={tt(scenesT.kategorie)}><SelectValue /></SelectTrigger>
                <SelectContent>{INVENTORY_CATS.map(c => <SelectItem key={c} value={c} className="text-xs">{scenesT.inventar[c] ? tt(scenesT.inventar[c]) : c}</SelectItem>)}</SelectContent>
              </Select>
              <Input value={newItem} onChange={e => setNewItem(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && newItem && !addInventoryMutation.isPending && addInventoryMutation.mutate()}
                aria-label={tt(scenesT.eintragPh)} placeholder={tt(scenesT.eintragPh)} className="h-7 text-xs flex-1" />
              <Button size="sm" variant="outline" className="h-7 px-2.5" title={tt(scenesT.addInventory)} onClick={() => newItem && addInventoryMutation.mutate()} disabled={!newItem || addInventoryMutation.isPending}>
                <Plus className="w-3 h-3" />
              </Button>
            </div>
          </div>

          <div>
            <Label className="text-xs text-muted-foreground">{tt(scenesT.anmerkungen)}</Label>
            <Textarea value={form.notes || ''} onChange={e => updateField('notes', e.target.value)}
              aria-label={tt(scenesT.anmerkungen)} rows={1} className="mt-1 text-sm resize-none" placeholder={tt(scenesT.notizenPh)} />
          </div>
        </fieldset>
      )}
      {/* Aufgaben an dieser Szene (Aufgaben-Plan AU6); außerhalb des Fieldsets,
          das ohne Schreibrecht auch das Öffnen einer Aufgabe sperren würde */}
      {expanded && (
        <div className="px-5 pb-4 bg-muted/20">
          <AufgabenAmObjekt art="szene" id={Number(scene.id)} />
        </div>
      )}
    </div>
  )
}

function ImportDialog({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId: number }) {
  const [text, setText] = useState('')
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const tt = useT()
  const importMutation = useMutation({
    mutationFn: () => api.scenes.import(projectId, text),
    onSuccess: ({ szenen, uebersprungen }) => {
      szenenErneuern(queryClient, projectId)
      // Übersprungene Zeilen nennen, statt sie still wegfallen zu lassen
      const nr = uebersprungen.slice(0, 5).map(u => u.zeile).join(', ') + (uebersprungen.length > 5 ? ' …' : '')
      toast({
        title: tt(scenesT.importiert).replace('{n}', String(szenen.length)),
        description: uebersprungen.length > 0 ? tt(scenesT.importUebersprungen).replace('{n}', String(uebersprungen.length)).replace('{zeilen}', nr) : undefined,
        variant: szenen.length === 0 ? 'destructive' : undefined,
      })
      // Hat nichts gepasst, bleibt der Text zum Korrigieren stehen
      if (szenen.length > 0) { onClose(); setText('') }
    },
    onError: () => toast({ title: tt(scenesT.importFehler), variant: 'destructive' }),
  })
  return (
    <Dialog open={open} onOpenChange={v => !v && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{tt(scenesT.importTitle)}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">
          {tt(scenesT.importHint)}
        </p>
        <Textarea aria-label={tt(scenesT.importHint)} value={text} onChange={e => setText(e.target.value)} rows={10}
          placeholder={"1 INT. WOHNKÜCHE - TAG\n2 EXT. PARK - TAG\n3 INT. CAFÉ - NACHT"} className="font-mono text-sm" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{tt(uiT.cancel)}</Button>
          <Button onClick={() => importMutation.mutate()} disabled={!text.trim() || importMutation.isPending}>
            {importMutation.isPending ? tt(scenesT.importing) : tt(scenesT.importBtn2)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function Component() {
  const { darfSchreiben } = useSchreibrecht()
  const { projectId } = useParams()
  const pid = Number(projectId)
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { canEdit } = useProjectPerms()
  const tt = useT()
  // ?szene={id}: Sprung von einer Aufgabe auf diese Szene (AU6)
  useSprungZiel('szene')
  const herunterladen = useDownload()
  const [importOpen, setImportOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [filterType, setFilterType] = useState<string>('all')
  const { data: projekt } = useQuery<any>({ queryKey: ['project', pid], queryFn: () => api.projects.get(pid), enabled: !!pid })
  const gesperrt = !!projekt?.settings?.script_locked_at

  const { data: scenes, isLoading } = useQuery({
    queryKey: ['scenes', pid],
    queryFn: () => api.scenes.list(pid),
  })
  const { data: locations } = useQuery({
    queryKey: ['locations', pid],
    queryFn: () => api.locations.list(pid),
  })
  const { data: characters } = useQuery({
    queryKey: ['characters', pid],
    queryFn: () => api.characters.list(pid),
  })

  // Nach dem Anlegen: Szene auf, Cursor im Schauplatz, Platzhalter markiert (AP D10)
  const neueZeile = useNeueZeile()
  const createMutation = useMutation({
    // Die Nummer vergibt der Server - er kennt die höchste vergebene.
    mutationFn: () => api.scenes.create(pid, {
      title: 'Neue Szene', int_ext: 'INT', day_night: 'TAG', eighths: 8,
    }),
    onSuccess: (neu: any) => {
      // Ein Filter, in den die neue Szene nicht passt, versteckte sie samt Cursor
      if (neu && !passt(neu)) { setFilterType('all'); setSearch('') }
      queryClient.invalidateQueries({ queryKey: ['scenes', pid] })
      queryClient.invalidateQueries({ queryKey: ['screenplay', pid] })
      neueZeile(neu?.id)
    },
    onError: () => toast({ title: tt(scenesT.fehler), variant: 'destructive' }),
  })

  const totalEighths = (scenes || []).reduce((s: number, sc: any) => s + (sc.eighths || 0), 0)
  // Laufzeit: eine Seite ist etwa eine Minute Film. Vorher stand hier Seiten
  // mal 60 als "ca. … Min." - 16,5 Seiten wurden "ca. 990 Min.", weder
  // Laufzeit noch Drehzeit (Testbericht SALZWIND).
  const totalMinutes = Math.round(totalEighths / 8)
  // Drehzeit: was in den Szenen als geplante Minuten steht
  const drehzeitMinuten = (scenes || []).reduce((s: number, sc: any) => s + (Number(sc.estimated_minutes) || 0), 0)
  const drehzeitText = drehzeitMinuten >= 60
    ? `${Math.floor(drehzeitMinuten / 60)} Std.${drehzeitMinuten % 60 ? ` ${drehzeitMinuten % 60} Min.` : ''}`
    : `${drehzeitMinuten} Min.`
  // Eine INT/EXT-Szene hat Innen und Außen - sie gehört in beide Filter.
  // Vorher fehlte sie in beiden (Testbericht SALZWIND, Fahrszene).
  const teilVon = (intExt: string, art: string) => intExt === art || intExt === 'INT/EXT'
  // Entfallene Szenen (AP A3) zählen in keinem Filter außer "Alle" und "Entfällt"
  const aktive = (scenes || []).filter((s: any) => !s.omitted)
  const intCount = aktive.filter((s: any) => teilVon(s.int_ext, 'INT')).length
  const extCount = aktive.filter((s: any) => teilVon(s.int_ext, 'EXT')).length
  const nightCount = aktive.filter((s: any) => s.day_night === 'NACHT').length
  const dayCount = aktive.filter((s: any) => s.day_night === 'TAG').length
  const shotCount = aktive.filter((s: any) => s.shot_status === 'abgedreht').length
  const entfallenCount = (scenes || []).length - aktive.length

  const passt = (s: any) => {
    const matchSearch = !search || s.title?.toLowerCase().includes(search.toLowerCase()) ||
      s.scene_number?.includes(search) || s.location_name?.toLowerCase().includes(search.toLowerCase())
    const matchFilter = filterType === 'all' ||
      (filterType === 'entfaellt' ? !!s.omitted : !s.omitted && (s.day_night === filterType ||
      ((filterType === 'INT' || filterType === 'EXT') && teilVon(s.int_ext, filterType)) ||
      (filterType === 'abgedreht' && s.shot_status === 'abgedreht') ||
      (filterType === 'offen' && s.shot_status !== 'abgedreht')))
    return matchSearch && matchFilter
  }
  const filtered = (scenes || []).filter(passt)

  // Massenaktionen (AP D3): Bericht SALZWIND - "20 Duplikate einzeln löschen,
  // 32 Szenen einzeln ziehen". Gewählt wird aus den sichtbaren Szenen.
  const auswahl = useAuswahl(filtered.map((s: any) => Number(s.id)))
  const { data: drehtage } = useQuery<any[]>({ queryKey: ['shoot-days', pid], queryFn: () => api.drehplan.listDays(pid), enabled: !!pid && darfSchreiben })
  const massen = useMutation({
    mutationFn: ({ aktion, wert }: { aktion: string; wert?: unknown }) => api.massen.szenen(pid, auswahl.liste(), aktion, wert),
    meta: { stumm: true },
    onSuccess: (r: any, { aktion }) => {
      szenenErneuern(queryClient, pid)
      if (aktion === 'loeschen') {
        meldeMassenLoeschung({
          projektId: pid, papierkorb: r.papierkorb ?? [], tt, qc: queryClient,
          titel: r.entfaellt ? tt(massT.entfallen).replace('{n}', String(r.entfaellt)) : tt(massT.geloescht).replace('{n}', menge(r.geloescht, [tt(massT.szene), tt(massT.szenen)])),
        })
      } else if (aktion === 'figur_dazu') {
        toast({ title: tt(massT.figurDazu).replace('{dazu}', String(r.dazu)).replace('{schon}', String(r.schon)) })
      } else if (aktion === 'figur_weg') {
        toast({ title: tt(massT.figurWeg).replace('{weg}', String(r.weg)).replace('{ohne}', String(r.ohne)) })
      } else {
        toast({ title: tt(massT.geaendert).replace('{n}', menge(r.geaendert, [tt(massT.szene), tt(massT.szenen)])) })
      }
      auswahl.keine()
    },
    onError: (e: any) => toast({ variant: 'destructive', title: tt(massT.fehler), description: e?.message }),
  })
  const anwenden = (aktion: string, roh: string) => {
    const zahlOderNull = (w: string) => (w === 'ohne' ? null : Number(w))
    const wert = aktion === 'location_id' || aktion === 'drehtag' ? zahlOderNull(roh)
      : aktion === 'cover_set' ? roh === 'ja'
      : aktion === 'figur_dazu' || aktion === 'figur_weg' ? Number(roh)
      : roh
    massen.mutate({ aktion, wert })
  }
  const figurOptionen = (characters || []).map((c: any) => ({ wert: String(c.id), label: c.name }))
  const szenenAktionen: Massenaktion[] = [
    { schluessel: 'int_ext', label: tt(massT.intExt), eingabe: { art: 'auswahl', optionen: INT_EXT_OPTIONS.map((o) => ({ wert: o, label: o })) } },
    { schluessel: 'day_night', label: tt(massT.tageszeit), eingabe: { art: 'auswahl', optionen: DAY_NIGHT_OPTIONS.map((o) => ({ wert: o, label: scenesT.tageszeit[o] ? tt(scenesT.tageszeit[o]) : o })) } },
    { schluessel: 'location_id', label: tt(massT.motiv), eingabe: { art: 'auswahl', optionen: [{ wert: 'ohne', label: tt(massT.ohneMotiv) }, ...(locations || []).map((l: any) => ({ wert: String(l.id), label: l.name }))] } },
    { schluessel: 'shot_status', label: tt(massT.status), eingabe: { art: 'auswahl', optionen: [{ wert: 'offen', label: tt(massT.offen) }, { wert: 'abgedreht', label: tt(massT.abgedreht) }] } },
    { schluessel: 'drehtag', label: tt(massT.drehtag), eingabe: { art: 'auswahl', optionen: [{ wert: 'ohne', label: tt(massT.ausDemPlan) }, ...(drehtage || []).map((d: any) => ({ wert: String(d.id), label: `${tt(massT.tagN).replace('{n}', tagNummer(d))}${d.date ? ` · ${formatDate(d.date)}` : ''}` }))] } },
    { schluessel: 'cover_set', label: tt(massT.coverSet), eingabe: { art: 'auswahl', optionen: [{ wert: 'ja', label: tt(massT.ja) }, { wert: 'nein', label: tt(massT.nein) }] } },
    { schluessel: 'story_day', label: tt(massT.erzaehltag), eingabe: { art: 'text', max: 12 } },
    { schluessel: 'figur_dazu', label: tt(massT.figurHinzu), eingabe: { art: 'auswahl', optionen: figurOptionen } },
    { schluessel: 'figur_weg', label: tt(massT.figurEntfernen), eingabe: { art: 'auswahl', optionen: figurOptionen } },
  ]

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="px-7 pt-7 pb-4 border-b border-border/40 shrink-0">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div>
            <h1 className="font-display text-[28px] sm:text-[34px]">{tt(scenesT.title)}</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {tt(scenesT.subtitle)
                .replace('{n}', String(scenes?.length || 0))
                .replace('{p}', eighthsToString(totalEighths))
                .replace('{m}', String(totalMinutes))}
              {drehzeitMinuten > 0 && tt(scenesT.drehzeitSumme).replace('{d}', drehzeitText)}
            </p>
          </div>
          <div data-einfuehrung="aktionen" className="flex gap-2 flex-wrap">
            <Button variant="outline" size="sm" onClick={() => setImportOpen(true)} disabled={!darfSchreiben}>
              <Upload className="w-3.5 h-3.5 mr-1.5" />{tt(scenesT.importBtn)}
            </Button>
            <Button
              variant="outline"
              size="sm"
              title={tt(scenesT.exportTitel)}
              onClick={async () => {
                const token = localStorage.getItem('token')
                const res = await fetch(api.screenplayIO.fountainExportUrl(pid), { headers: { Authorization: `Bearer ${token}` } })
                if (!res.ok) { toast({ title: tt(scenesT.fehler), variant: 'destructive' }); return }
                const blob = await res.blob()
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a'); a.href = url; a.download = 'drehbuch.fountain'; a.click()
                URL.revokeObjectURL(url)
              }}
            >
              <Download className="w-3.5 h-3.5 mr-1.5" />{tt(scenesT.export)}
            </Button>
            {/* Requisiten-, Kostüm- und Maskenliste nach Erzähltag (AP E5) */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm"><FileText className="w-3.5 h-3.5 mr-1.5" />{tt(vorstoppT.listen)}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {([['requisite', vorstoppT.requisitenliste], ['kostuem', vorstoppT.kostuemliste], ['maske', vorstoppT.maskenliste]] as const).map(([liste, text]) => (
                  <DropdownMenuItem key={liste} onSelect={() => herunterladen(api.pdf.breakdown(pid, liste), `${liste}.pdf`)}>{tt(text)}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" onClick={() => createMutation.mutate()} disabled={createMutation.isPending || !darfSchreiben}>
              <Plus className="w-3.5 h-3.5 mr-1.5" />{tt(scenesT.newScene)}
            </Button>
          </div>
        </div>

        {/* Stats pills */}
        <div data-einfuehrung="filter" className="flex items-center gap-2 mb-4 flex-wrap">
          {[
            { label: tt(scenesT.filterAll), value: 'all', count: scenes?.length || 0 },
            { label: 'INT', value: 'INT', count: intCount },
            { label: 'EXT', value: 'EXT', count: extCount },
            { label: tt(scenesT.filterDay), value: 'TAG', count: dayCount },
            { label: tt(scenesT.filterNight), value: 'NACHT', count: nightCount },
            { label: tt(scenesT.filterShot), value: 'abgedreht', count: shotCount },
            { label: tt(scenesT.filterOpen), value: 'offen', count: aktive.length - shotCount },
            ...(entfallenCount > 0 ? [{ label: tt(fassungT.filterEntfaellt), value: 'entfaellt', count: entfallenCount }] : []),
          ].map(f => (
            <button key={f.value}
              onClick={() => setFilterType(f.value)}
              aria-pressed={filterType === f.value}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors border',
                filterType === f.value
                  ? 'bg-primary/12 border-primary/30 text-primary'
                  : 'border-border/60 text-muted-foreground hover:text-foreground hover:border-border'
              )}
            >
              {f.label} <span className={cn('tabular-nums', filterType === f.value ? 'text-primary' : 'text-muted-foreground/60')}>{f.count}</span>
            </button>
          ))}
          <div className="flex-1 max-w-xs ml-auto">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input value={search} onChange={e => setSearch(e.target.value)}
                placeholder={tt(uiT.search)} aria-label={tt(uiT.search)} className="pl-8 h-7 text-xs" />
            </div>
          </div>
        </div>

        {/* Table header */}
        <div className="flex items-center gap-4 px-4 text-[11px] font-medium text-muted-foreground/60 uppercase tracking-wider">
          {darfSchreiben && filtered.length > 0 && <AlleKaestchen an={auswahl.alleGewaehlt} onUmschalten={() => (auswahl.alleGewaehlt ? auswahl.keine() : auswahl.alle())} />}
          <div className="w-14">{tt(scenesT.colNumber)}</div>
          <div className="w-24">{tt(scenesT.colType)}</div>
          <div className="flex-1">{tt(scenesT.colTitle)}</div>
          <div className="w-28 hidden md:block">{tt(scenesT.colLocation)}</div>
          <div className="w-8">{tt(scenesT.colChars)}</div>
          <div className="w-12 text-right">{tt(scenesT.colPages)}</div>
          <div className="w-6" />
        </div>
      </div>

      {/* Scene list */}
      <div className="flex-1 overflow-y-auto bg-card rounded-none">
        {isLoading ? (
          <div className="p-4 space-y-0">
            {[1,2,3,4,5].map(i => <Skeleton key={i} className="h-11 rounded-none border-b border-border/30" />)}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
            <Film className="w-10 h-10 mb-3 opacity-20" />
            {search || filterType !== 'all' ? (
              <p className="text-sm">{tt(scenesT.noneFound)}</p>
            ) : (
              <>
                <p className="text-sm font-medium mb-1">{tt(scenesT.noScenes)}</p>
                <p className="text-xs mb-4">{tt(scenesT.noScenesHint)}</p>
                <Button size="sm" onClick={() => createMutation.mutate()} disabled={createMutation.isPending || !darfSchreiben}>
                  <Plus className="w-3.5 h-3.5 mr-1.5" />{tt(scenesT.newScene)}
                </Button>
              </>
            )}
          </div>
        ) : (
          <div>
            {filtered.map((scene: any) => (
              <SceneRow key={scene.id} scene={scene} locations={locations || []} characters={characters || []} projectId={pid} gesperrt={gesperrt}
                auswahl={darfSchreiben ? { an: auswahl.ist(Number(scene.id)), umschalten: (bereich) => auswahl.umschalten(Number(scene.id), bereich) } : undefined} />
            ))}
            <Aktionsleiste anzahl={auswahl.anzahl} was={[tt(massT.szene), tt(massT.szenen)]} aktionen={szenenAktionen} laeuft={massen.isPending}
              onAnwenden={anwenden} onAufheben={auswahl.keine}
              // Im gesperrten Drehbuch entfällt eine Szene statt zu verschwinden (AP A3)
              loeschenLabel={gesperrt ? tt(massT.entfaellt) : undefined}
              onLoeschen={() => massen.mutate({ aktion: 'loeschen' })} />
          </div>
        )}
      </div>

      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} projectId={pid} />
    </div>
  )
}
