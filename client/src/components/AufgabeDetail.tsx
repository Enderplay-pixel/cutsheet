/**
 * Das Detail einer Aufgabe (Aufgaben-Plan AU5, "Aufbau der Seite" Punkt 5).
 * Eigene Datei, weil die Blöcke an Drehtag, Motiv, Szene und Rolle (AU6) es
 * wiederverwenden.
 *
 * Gemessen am 05.12.2026 (Befund A3): Nach dem Anlegen ließ sich nur der
 * Status ändern; Titel, Zuständige und Frist nicht, Abteilung und
 * Beschreibung nicht einmal setzen. Hier ist jedes Feld änderbar und
 * speichert beim Verlassen; eine Absage steht am Feld. Wer die Aufgabe nicht
 * ändern darf (AU2), sieht die Felder gesperrt und den Satz, wer es darf,
 * statt eines Fehlers beim Speichern.
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, CircleDashed, CircleDot, Eye, CheckCircle2, Trash2, ArrowUpRight } from 'lucide-react'
import { api } from '@/lib/api'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { rueckfrage } from '@/components/ui/rueckfrage'
import { cn, heuteISO } from '@/lib/utils'
import { useT, useGebietsschema } from '@/lib/useT'
import { type Lang } from '@/lib/i18n'
import { useSchreibrecht } from '@/lib/useSchreibrecht'
import { isCreatorProject } from '@/lib/projectKind'
import { feiern } from '@/lib/belohnung'
import { aufgabenT as at } from '@/lib/texte/Aufgaben'
import { fristText, personVon, type FristSaetze } from '@/lib/aufgaben'

// Vier Stufen (E5): offen, in Arbeit, zur Prüfung, erledigt. Der gespeicherte
// Wert der dritten bleibt `abnahme`; geprüft wird von der Person, die die
// Aufgabe angelegt hat.
export const STATUS_META: Record<string, { label: Record<Lang, string>; icon: any; cls: string }> = {
  offen:     { label: at.statusOffen, icon: CircleDashed, cls: 'text-muted-foreground' },
  in_arbeit: { label: at.statusInArbeit, icon: CircleDot, cls: 'text-info' },
  abnahme:   { label: at.statusAbnahme, icon: Eye, cls: 'text-warning' },
  erledigt:  { label: at.statusErledigt, icon: CheckCircle2, cls: 'text-success' },
}
export const STATUS_ORDER = ['offen', 'in_arbeit', 'abnahme', 'erledigt']
export const nextStatus = (s: string) => STATUS_ORDER[(STATUS_ORDER.indexOf(s) + 1) % STATUS_ORDER.length]
export const BEZUG_ART: Record<string, Record<Lang, string>> = {
  szene: at.bezugSzene, drehtag: at.bezugDrehtag, motiv: at.bezugMotiv, rolle: at.bezugRolle,
}

/** Die Sätze für `fristText` in der Sprache der Seite. */
export function useFristSaetze(): FristSaetze {
  const tt = useT()
  return {
    vor: tt(at.fristVorDrehtag), tagVor: tt(at.fristTagVorDrehtag), am: tt(at.fristAmDrehtag),
    ohneDatum: tt(at.drehtagOhneDatum), tageDrueber: tt(at.tageDrueber), tagDrueber: tt(at.tagDrueber),
  }
}

/**
 * Dialog auf dem Telefon bildschirmfüllend ("Bereiche": Detail mobil), der
 * Schließen-Knopf dort 44 × 44 (Tippfläche, L26; der Knopf ist das letzte
 * Kind des Inhalts in `ui/dialog.tsx`).
 */
export const VOLLBILD_TELEFON = cn(
  'max-sm:left-0 max-sm:top-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:w-full max-sm:max-w-none',
  'max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:rounded-none max-sm:border-0 content-start',
  'max-sm:[&>button:last-child]:p-3.5',
)

const SPALTE: Record<string, string> = { szene: 'scene_id', drehtag: 'shoot_day_id', motiv: 'location_id', rolle: 'character_id' }

type Props = {
  projektId: number
  /** Die Aufgabe; null mit `offen` legt eine neue an */
  aufgabeId: number | null
  offen: boolean
  /** Felder einer neuen Aufgabe aus der Ansicht (`vorbelegung` in lib/aufgaben.ts) */
  vorbelegung?: Record<string, unknown>
  schliessen: () => void
  /** Nach dem Anlegen: die neue Aufgabe bleibt im Detail */
  angelegt: (id: number) => void
}

export function AufgabeDetail(p: Props) {
  return (
    <Dialog open={p.offen} onOpenChange={(o) => { if (!o) p.schliessen() }}>
      <DialogContent className={cn('sm:max-w-xl gap-5', VOLLBILD_TELEFON)}>
        {p.offen && (p.aufgabeId == null
          ? <Neu key="neu" {...p} />
          : <Bearbeiten key={p.aufgabeId} {...p} aufgabeId={p.aufgabeId} />)}
      </DialogContent>
    </Dialog>
  )
}

function Feld({ label, fehler, children, id }: { label: string; fehler?: string; children: React.ReactNode; id?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[12px] font-medium text-muted-foreground">{label}</label>
      {children}
      {fehler && <p role="alert" className="text-[12px] text-danger">{fehler}</p>}
    </div>
  )
}

/** "Neu": nur der Titel; Enter oder "Anlegen" legt an, danach steht das ganze Detail da. */
function Neu({ projektId: pid, vorbelegung, angelegt }: Props) {
  const tt = useT()
  const qc = useQueryClient()
  const [titel, setTitel] = useState('')
  const [fehler, setFehler] = useState('')
  const anlegen = useMutation({
    mutationFn: () => api.tasks.create(pid, { ...vorbelegung, title: titel.trim() }),
    onSuccess: (t: any) => {
      qc.setQueryData(['tasks', pid], (alt: any[] | undefined) => [...(alt ?? []), t])
      void qc.invalidateQueries({ queryKey: ['tasks', pid] })
      angelegt(Number(t.id))
    },
    onError: (e: any) => setFehler(e.message),
  })
  const los = () => { if (titel.trim() && !anlegen.isPending) anlegen.mutate() }
  return (
    <>
      <DialogTitle className="pr-10">{tt(at.neueAufgabe)}</DialogTitle>
      <DialogDescription className="sr-only">{tt(at.neuPlatzhalter)}</DialogDescription>
      <Feld label={tt(at.feldTitel)} fehler={fehler} id="aufgabe-neu-titel">
        <Textarea
          id="aufgabe-neu-titel" autoFocus rows={2} value={titel} placeholder={tt(at.neuPlatzhalter)}
          onChange={(e) => { setTitel(e.target.value); setFehler('') }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); los() } }}
          className="resize-none text-[15px]"
        />
      </Feld>
      <Button onClick={los} disabled={!titel.trim() || anlegen.isPending} className="min-h-11 sm:min-h-9 sm:justify-self-end">
        {tt(at.anlegen)}
      </Button>
    </>
  )
}

type Option = { k: string; text: string; zusatz?: string }

/**
 * Auswahl mit Suche, im Dialog aufklappend statt in einer Ebene darüber: Der
 * Stab von 767 hat 103 Personen, das Drehbuch 160 Szenen.
 */
function SuchAuswahl({ id, label, wert, wertText, optionen, waehlen, gesperrt }: {
  id: string
  label: string
  wert: string
  /** Was dasteht, wenn `wert` keine der Optionen ist (Name als bloßer Text) */
  wertText?: string
  optionen: Option[]
  waehlen: (k: string) => void
  gesperrt: boolean
}) {
  const tt = useT()
  const [auf, setAuf] = useState(false)
  const [q, setQ] = useState('')
  const aktuell = optionen.find((o) => o.k === wert)
  const such = q.trim().toLocaleLowerCase()
  const sichtbar = optionen.filter((o) => !such || `${o.text} ${o.zusatz ?? ''}`.toLocaleLowerCase().includes(such))
  return (
    <div>
      <button
        id={id} type="button" disabled={gesperrt} aria-expanded={auf} onClick={() => setAuf(!auf)}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 text-left text-sm',
          'min-h-11 sm:min-h-9 disabled:cursor-not-allowed disabled:opacity-60',
        )}
      >
        <span className="min-w-0 truncate">
          {aktuell ? aktuell.text : (wertText || optionen[0]?.text)}
          {aktuell?.zusatz && <span className="text-muted-foreground"> · {aktuell.zusatz}</span>}
        </span>
        <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground" />
      </button>
      {auf && (
        <div className="mt-1 rounded-lg border border-border/60 bg-card p-1">
          <Input
            autoFocus value={q} onChange={(e) => setQ(e.target.value)}
            placeholder={tt(at.suchen)} aria-label={`${label}: ${tt(at.suchen)}`} className="mb-1 min-h-11 sm:min-h-9"
          />
          <div className="max-h-56 overflow-y-auto overscroll-contain" role="listbox" aria-label={label}>
            {sichtbar.map((o) => (
              <button
                key={o.k} type="button" role="option" aria-selected={o.k === wert}
                onClick={() => { setAuf(false); setQ(''); if (o.k !== wert) waehlen(o.k) }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2 text-left text-sm min-h-11 sm:min-h-8',
                  'hover:bg-foreground/5', o.k === wert && 'bg-primary/10',
                )}
              >
                <span className="min-w-0 break-words">{o.text}</span>
                {o.zusatz && <span className="shrink-0 text-[11px] text-muted-foreground">{o.zusatz}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

const SELECT = 'w-full rounded-lg border border-input bg-background px-3 text-sm min-h-11 sm:min-h-9 disabled:cursor-not-allowed disabled:opacity-60'

function Bearbeiten({ projektId: pid, aufgabeId, schliessen }: Props & { aufgabeId: number }) {
  const tt = useT()
  const gs = useGebietsschema()
  const qc = useQueryClient()
  const heute = heuteISO()
  const saetze = useFristSaetze()
  const { darfSchreiben } = useSchreibrecht()
  const { data: projekt } = useQuery({ queryKey: ['project', pid], queryFn: () => api.projects.get(pid) })
  const creator = isCreatorProject(projekt)
  const { data: aufgaben = [], isLoading } = useQuery({ queryKey: ['tasks', pid], queryFn: () => api.tasks.list(pid) })
  const t: any = aufgaben.find((a: any) => Number(a.id) === aufgabeId) ?? null
  const { data: auswahl } = useQuery({ queryKey: ['tasks-auswahl', pid], queryFn: () => api.tasks.auswahl(pid) })
  // Bezüge nur im Film (E3: Creator-Projekte bekommen in dieser Runde keinen)
  const { data: ziele } = useQuery({
    queryKey: ['aufgabe-bezuege', pid],
    enabled: !!projekt && !creator,
    queryFn: async () => {
      const [szenen, tage, motive, rollen] = await Promise.all([
        api.scenes.list(pid), api.drehplan.listDays(pid), api.locations.list(pid), api.characters.list(pid),
      ])
      return { szenen, tage, motive, rollen }
    },
  })

  const fristAnfang = (a: any) => ({
    art: (a?.due_offset_days != null ? 'tage' : 'datum') as 'tage' | 'datum',
    datum: a?.due_offset_days == null ? String(a?.frist ?? '') : '',
    tage: a?.due_offset_days != null ? String(a.due_offset_days) : '',
  })
  // Getippte Felder: einmal aus der Aufgabe, danach nie aus einer Antwort des
  // Servers, solange das Detail offen ist (Falle 12, Formularkopie)
  const [titel, setTitel] = useState(String(t?.title ?? ''))
  const [beschreibung, setBeschreibung] = useState(String(t?.description ?? ''))
  const [frist, setFrist] = useState(() => fristAnfang(t))
  const [fehler, setFehler] = useState<Record<string, string>>({})

  const speichern = useMutation({
    mutationFn: ({ daten }: { feld: string; daten: Record<string, unknown> }) => api.tasks.update(aufgabeId, daten),
    onSuccess: (neu: any, { feld }) => {
      setFehler((f) => ({ ...f, [feld]: '' }))
      qc.setQueryData(['tasks', pid], (alt: any[] | undefined) => (alt ?? []).map((a) => (Number(a.id) === aufgabeId ? neu : a)))
      void qc.invalidateQueries({ queryKey: ['tasks', pid] })
      // Wer den Drehtag löst, behält die letzte Frist als Datum (AU3): das Feld zeigt sie
      if (feld === 'bezug-drehtag') setFrist(fristAnfang(neu))
    },
    onError: (e: any, { feld }) => setFehler((f) => ({ ...f, [feld]: e.message })),
  })
  const senden = (feld: string, daten: Record<string, unknown>) => speichern.mutate({ feld, daten })

  const loeschen = useMutation({
    mutationFn: () => api.tasks.delete(aufgabeId),
    onSuccess: () => {
      schliessen()
      qc.setQueryData(['tasks', pid], (alt: any[] | undefined) => (alt ?? []).filter((a) => Number(a.id) !== aufgabeId))
      void qc.invalidateQueries({ queryKey: ['tasks', pid] })
    },
    onError: (e: any) => setFehler((f) => ({ ...f, loeschen: e.message })),
  })

  if (!t) {
    return (
      <>
        <DialogTitle>{tt(at.titel)}</DialogTitle>
        <DialogDescription>{isLoading ? '' : tt(at.nichtGefunden)}</DialogDescription>
      </>
    )
  }

  const darf = darfSchreiben && t.darf_aendern !== false
  const drehtag = (t.bezug ?? []).find((b: any) => b.art === 'drehtag')
  const fristArt = frist.art === 'tage' && !drehtag ? 'datum' : frist.art
  const fristJetzt = fristText(t, heute, gs, saetze)
  const datumLang = (iso: string) => new Date(iso).toLocaleDateString(gs, { day: '2-digit', month: '2-digit', year: 'numeric' })

  // Zuständig (E1): Person aus dem Stab, Mitglied ohne Stabeintrag oder nur die Abteilung
  const personen: Option[] = [
    { k: '', text: tt(at.nurAbteilung) },
    ...(auswahl?.personen ?? []).map((p: any) => ({ k: `c${p.crew_id}`, text: String(p.name), zusatz: p.abteilung || undefined })),
    ...(auswahl?.mitglieder ?? []).map((m: any) => ({ k: `k${m.user_id}`, text: String(m.name ?? ''), zusatz: tt(at.konto) })),
  ]
  const personWaehlen = (k: string) => {
    if (!k) return senden('zustaendig', { assignee_crew_id: null, assignee_user_id: null })
    if (k.startsWith('k')) return senden('zustaendig', { assignee_user_id: Number(k.slice(1)) })
    // Wählt man eine Person, steht ihre Abteilung vorbelegt daneben (E1)
    const p = (auswahl?.personen ?? []).find((x: any) => `c${x.crew_id}` === k)
    senden('zustaendig', { assignee_crew_id: Number(k.slice(1)), ...(p?.abteilung ? { department: p.abteilung } : {}) })
  }
  const abteilungen: string[] = [...new Set([...(auswahl?.abteilungen ?? []), String(t.department ?? '').trim()].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'de'))

  const bezugOptionen = (art: string): Option[] => {
    const leer = { k: '', text: tt(at.keiner) }
    if (!ziele) return [leer]
    if (art === 'szene') return [leer, ...ziele.szenen.map((s: any) => ({ k: String(s.id), text: `${tt(at.bezugSzene)} ${s.scene_number}`, zusatz: s.title || undefined }))]
    if (art === 'drehtag') {
      return [leer, ...ziele.tage.map((d: any) => ({
        k: String(d.id), text: `${tt(at.bezugDrehtag)} ${d.day_number}`,
        zusatz: /^\d{4}-\d{2}-\d{2}/.test(String(d.date ?? '')) ? datumLang(String(d.date).slice(0, 10) + 'T12:00:00') : undefined,
      }))]
    }
    const liste = art === 'motiv' ? ziele.motive : ziele.rollen
    return [leer, ...liste.map((x: any) => ({ k: String(x.id), text: String(x.name ?? '') }))]
  }

  const gesperrtSatz = String(t.department ?? '').trim()
    ? tt(at.gesperrt).replace('{abteilung}', String(t.department).trim())
    : tt(at.gesperrtOhneAbteilung)

  return (
    <>
      <DialogTitle className="sr-only">{t.title}</DialogTitle>
      <DialogDescription className="sr-only">{tt(at.titel)}</DialogDescription>

      <Feld label={tt(at.feldTitel)} fehler={fehler.titel} id="aufgabe-titel">
        <Textarea
          id="aufgabe-titel" rows={2} value={titel} disabled={!darf}
          onChange={(e) => setTitel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur() } }}
          onBlur={() => {
            if (titel.trim() === String(t.title)) return
            if (!titel.trim()) return setFehler((f) => ({ ...f, titel: tt(at.titelNoetig) }))
            senden('titel', { title: titel.trim() })
          }}
          className="resize-none text-[15px] font-medium"
        />
      </Feld>

      {!darf && <p className="rounded-lg bg-foreground/5 px-3 py-2 text-[12px] text-muted-foreground">{gesperrtSatz}</p>}

      <Feld label={tt(at.feldStatus)} fehler={fehler.status}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5" data-einfuehrung="status">
          {STATUS_ORDER.map((s) => {
            const m = STATUS_META[s]
            const Icon = m.icon
            const aktiv = t.status === s
            return (
              <button
                key={s} type="button" disabled={!darf} aria-pressed={aktiv}
                onClick={(e) => { if (aktiv) return; if (s === 'erledigt') feiern(e.currentTarget); senden('status', { status: s }) }}
                // `!`: auf Touch-Geräten setzt index.css Knöpfe mit einem Symbol auf 36 px
                // Mindesthöhe, spezifischer als `min-h-11` (gemessen 13.12.2026, 375 × 812)
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium !min-h-11 sm:!min-h-9',
                  aktiv ? 'border-primary/60 bg-primary/10 text-foreground' : 'border-border/60 text-muted-foreground hover:text-foreground',
                  'disabled:cursor-not-allowed',
                )}
              >
                <Icon className={cn('w-4 h-4', m.cls)} />{tt(m.label)}
              </button>
            )
          })}
        </div>
        {t.status === 'abnahme' && t.created_by_name && (
          <p className="text-[12px] text-warning">{tt(at.prueft).replace('{name}', t.created_by_name)}</p>
        )}
      </Feld>

      <div className="grid gap-4 sm:grid-cols-2">
        <Feld label={tt(at.zustaendig)} fehler={fehler.zustaendig} id="aufgabe-person">
          <SuchAuswahl
            id="aufgabe-person" label={tt(at.zustaendig)} wert={personVon(t).startsWith('n:') ? '-' : personVon(t)}
            wertText={t.zustaendig?.name || undefined} optionen={personen} waehlen={personWaehlen} gesperrt={!darf}
          />
        </Feld>
        <Feld label={tt(at.ordnenAbteilung)} fehler={fehler.abteilung} id="aufgabe-abteilung">
          <select
            id="aufgabe-abteilung" className={SELECT} disabled={!darf} value={String(t.department ?? '').trim()}
            onChange={(e) => senden('abteilung', { department: e.target.value })}
          >
            <option value="">-</option>
            {abteilungen.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </Feld>
      </div>

      <Feld label={tt(at.frist)} fehler={fehler.frist} id={fristArt === 'tage' ? 'aufgabe-tage' : 'aufgabe-datum'}>
        <div className="flex flex-wrap items-center gap-2" data-einfuehrung="frist">
          {!creator && (
            <div role="group" aria-label={tt(at.frist)} className="inline-flex rounded-lg border border-border/60 p-0.5">
              {(['datum', 'tage'] as const).map((art) => (
                <button
                  key={art} type="button" aria-pressed={fristArt === art} disabled={!darf || (art === 'tage' && !drehtag)}
                  onClick={() => setFrist((f) => ({ ...f, art }))}
                  className={cn('rounded-md px-3 text-[12px] min-h-11 sm:min-h-8 disabled:opacity-50',
                    fristArt === art ? 'bg-primary/10 text-foreground font-medium' : 'text-muted-foreground')}
                >
                  {tt(art === 'datum' ? at.fristDatum : at.fristTageVor)}
                </button>
              ))}
            </div>
          )}
          {fristArt === 'datum' ? (
            <Input
              id="aufgabe-datum" type="date" value={frist.datum} disabled={!darf} className="w-auto min-h-11 sm:min-h-9"
              onChange={(e) => setFrist((f) => ({ ...f, datum: e.target.value }))}
              onBlur={() => {
                const vorher = t.due_offset_days == null ? String(t.frist ?? '') : ''
                if (frist.datum === vorher) return
                senden('frist', frist.datum ? { due_date: frist.datum } : { due_date: null, due_offset_days: null })
              }}
            />
          ) : (
            <Input
              id="aufgabe-tage" type="number" min={0} max={365} step={1} value={frist.tage} disabled={!darf}
              className="w-24 min-h-11 sm:min-h-9"
              onChange={(e) => setFrist((f) => ({ ...f, tage: e.target.value }))}
              onBlur={() => {
                const vorher = t.due_offset_days != null ? String(t.due_offset_days) : ''
                if (frist.tage === vorher) return
                senden('frist', frist.tage === '' ? { due_offset_days: null, due_date: null } : { due_offset_days: Number(frist.tage) })
              }}
            />
          )}
        </div>
        {fristJetzt && <p className={cn('text-[12px] text-muted-foreground', fristJetzt.ueberfaellig && 'text-danger')}>{fristJetzt.text}</p>}
        {t.drehtag_ausgefallen && <p className="text-[12px] text-warning">{tt(at.drehtagAusgefallen)}</p>}
      </Feld>

      {!creator && (
        <div className="space-y-2">
          <p className="text-[12px] font-medium text-muted-foreground">{tt(at.feldBezug)}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['drehtag', 'motiv', 'szene', 'rolle'] as const).map((art) => {
              const b = (t.bezug ?? []).find((x: any) => x.art === art)
              return (
                <Feld key={art} label={tt(BEZUG_ART[art])} fehler={fehler[`bezug-${art}`]} id={`aufgabe-bezug-${art}`}>
                  <div className="flex items-start gap-1">
                    <div className="min-w-0 flex-1">
                      <SuchAuswahl
                        id={`aufgabe-bezug-${art}`} label={tt(BEZUG_ART[art])} wert={b ? String(b.id) : ''}
                        wertText={b ? `${tt(BEZUG_ART[art])} ${b.text}` : undefined}
                        optionen={bezugOptionen(art)} gesperrt={!darf}
                        waehlen={(k) => senden(`bezug-${art}`, { [SPALTE[art]]: k ? Number(k) : null })}
                      />
                    </div>
                    {b && (
                      <Link
                        to={`/projects/${pid}/${b.pfad}`} aria-label={`${tt(BEZUG_ART[art])} ${b.text}`}
                        className="flex shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-foreground/5 w-11 h-11 sm:w-9 sm:h-9"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                      </Link>
                    )}
                  </div>
                </Feld>
              )
            })}
          </div>
        </div>
      )}

      <Feld label={tt(at.beschreibung)} fehler={fehler.beschreibung} id="aufgabe-beschreibung">
        <Textarea
          id="aufgabe-beschreibung" rows={4} value={beschreibung} disabled={!darf}
          onChange={(e) => setBeschreibung(e.target.value)}
          onBlur={() => { if (beschreibung !== String(t.description ?? '')) senden('beschreibung', { description: beschreibung }) }}
        />
      </Feld>

      <div className="space-y-0.5 text-[12px] text-muted-foreground">
        {t.created_at && (
          <p>{tt(at.angelegtVon).replace('{name}', t.created_by_name || '-').replace('{datum}', datumLang(t.created_at))}</p>
        )}
        {t.status === 'erledigt' && t.completed_at && <p>{tt(at.erledigtAm).replace('{datum}', datumLang(t.completed_at))}</p>}
      </div>

      {darf && (
        <div className="space-y-1">
          <Button
            variant="ghost" disabled={loeschen.isPending}
            className="!min-h-11 sm:!min-h-9 text-destructive hover:text-destructive hover:bg-destructive/10 justify-self-start"
            onClick={() => {
              void rueckfrage({ titel: tt(at.loeschenFrage).replace('{titel}', t.title), ja: tt(at.aufgabeLoeschen), gefaehrlich: true })
                .then((ok) => { if (ok) loeschen.mutate() })
            }}
          >
            <Trash2 className="w-4 h-4 mr-1.5" />{tt(at.aufgabeLoeschen)}
          </Button>
          {fehler.loeschen && <p role="alert" className="text-[12px] text-danger">{fehler.loeschen}</p>}
        </div>
      )}
    </>
  )
}
