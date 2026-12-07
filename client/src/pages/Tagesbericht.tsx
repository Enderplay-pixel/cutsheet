import { useState, useEffect, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { useTagWahl } from '@/lib/useTagWahl'
import { useAutosave } from '@/lib/speicherstand'
import { vorstoppT } from '@/lib/texte/Vorstopp'
import { zeitText, zeitLesen } from '@/lib/vorstopp'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { useDownload } from '@/lib/useDownload'
import { formatDate, cn, dauer } from '@/lib/utils'
import { ChevronLeft, ChevronRight, FileText, Clock, Camera, AlertTriangle, Save, Download, ExternalLink } from 'lucide-react'
import { TimeInput } from '@/components/ui/time-input'
import { useT } from '@/lib/useT'
import { tagNummer } from '@/lib/units'
import { tagesberichtT } from '@/lib/texte/Tagesbericht'
import { useSchreibrecht } from '@/lib/useSchreibrecht'

export function Component() {
  const { projectId } = useParams()
  const pid = Number(projectId)
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const download = useDownload()
  const tt = useT()
  const { darfSchreiben } = useSchreibrecht()
  const { data: allDays } = useQuery({
    queryKey: ['shoot-days', pid],
    queryFn: () => api.drehplan.listDays(pid),
  })

  // ?tag={id} vom Dashboard, sonst der letzte Tag bis heute. Vorher stand hier
  // immer Drehtag 1 (gemessen am 30.11.2026, 767: Tag 1 statt Tag 20, AP DA9)
  const [selectedDayId, setSelectedDayId] = useTagWahl(allDays)
  const selectedDayIdx = Math.max(0, (allDays ?? []).findIndex((d: any) => Number(d.id) === selectedDayId))
  const selectedDay = allDays?.[selectedDayIdx]
  const blaettern = (i: number) => { const d = allDays?.[i]; if (d) setSelectedDayId(Number(d.id)) }

  const { data: project } = useQuery({
    queryKey: ['project', pid],
    queryFn: () => api.projects.get(pid),
  })

  const { data: report, isLoading } = useQuery({
    queryKey: ['daily-report', selectedDay?.id],
    queryFn: () => api.dailyReports.get(selectedDay!.id),
    enabled: !!selectedDay?.id,
  })

  const [form, setForm] = useState<any>(null)
  // Nur beim ersten Laden eines Tages übernehmen. Vorher setzte jedes Neuladen
  // (nach dem Speichern, beim Zurückkehren ins Fenster) das Formular auf den
  // Serverstand zurück - was inzwischen weitergetippt war, war weg.
  const geladenFuer = useRef<number | null>(null)
  useEffect(() => {
    if (report !== undefined && selectedDay && geladenFuer.current !== selectedDay.id) {
      geladenFuer.current = selectedDay.id
      const defCall = project?.settings?.default_call_time ?? 480
      const defWrap = project?.settings?.default_wrap_time ?? 1140
      setForm(report || {
        call_time: defCall, first_shot: defCall + 30, wrap: defWrap,
        pages_shot: 0, total_setups: 0,
        // Ohne diese beiden bleibt die Zeitanalyse leer: sie teilt die
        // Drehzeit des Tages auf genau die Szenen auf, die hier stehen.
        scenes_completed: [], scenes_partial: [],
        camera_rolls: '', sound_rolls: '', notes: '', production_notes: '',
      })
    }
  }, [report, selectedDay?.id])

  // Gemessene Minuten haengen an der Verbindung Drehtag-Szene, nicht am
  // Bericht - deshalb kommen sie aus dem Drehtag und werden beim Speichern
  // als eigene Abbildung mitgeschickt.
  const [istZeiten, setIstZeiten] = useState<Record<string, string>>({})
  useEffect(() => {
    const karte: Record<string, string> = {}
    for (const s of selectedDay?.scenes ?? []) {
      karte[String(s.scene_id)] = s.actual_minutes == null ? '' : String(s.actual_minutes)
    }
    setIstZeiten(karte)
  }, [selectedDay?.id])

  /*
   * Speichern: verzögert, aber an den Drehtag gebunden, für den getippt wurde.
   * Vorher las der Auftrag den Drehtag erst beim Auslösen - wer tippte und
   * gleich weiterblätterte, schrieb den Bericht in den nächsten Tag, und der
   * eigene Tag verlor die Eingabe (gemessen am 31.10.2026). Eine zweite
   * Eingabe innerhalb von 700 ms verdrängte außerdem die gemessenen
   * Szenenminuten aus dem Auftrag.
   */
  const saveMutation = useMutation({
    mutationFn: ({ tagId, daten }: { tagId: number; daten: any }) => api.dailyReports.createOrUpdate(tagId, daten),
    onSuccess: (_antwort, { tagId }) => {
      queryClient.invalidateQueries({ queryKey: ['daily-report', tagId] })
      // Szenenstand und Minuten gelten auch in Drehplan und Zeitanalyse
      queryClient.invalidateQueries({ queryKey: ['shoot-days', pid] })
      queryClient.invalidateQueries({ queryKey: ['time-analysis', pid] })
      // Abgedreht gilt auch an der Szene: Szenenliste und Hauptseite (Fund 264)
      queryClient.invalidateQueries({ queryKey: ['scenes', pid] })
      queryClient.invalidateQueries({ queryKey: ['stats', pid] })
      toast({ title: tt(tagesberichtT.gespeichert) })
    },
  })
  // Speichert nach kurzer Pause; beim Blättern, beim Verlassen und beim
  // Schließen des Tabs wird das Offene nachgereicht (lib/speicherstand.ts, AP D1)
  const wartend = useRef<{ tagId: number; daten: any } | null>(null)
  const auto = useAutosave((auftrag: { tagId: number; daten: any }) => {
    wartend.current = null
    return saveMutation.mutateAsync(auftrag)
  }, 700)
  const jetztSpeichern = auto.jetzt
  const spaeterSpeichern = (daten: any) => {
    if (!selectedDay) return
    if (wartend.current && wartend.current.tagId !== selectedDay.id) auto.jetzt()
    // Zusammenführen: Was noch aussteht (etwa die Minuten), bleibt im Auftrag
    wartend.current = { tagId: selectedDay.id, daten: { ...wartend.current?.daten, ...daten } }
    auto.spaeter(wartend.current)
  }
  useEffect(() => () => auto.jetzt(), [selectedDay?.id, auto])

  // Gedrehte Filmzeit als m:ss im Feld, gespeichert in Sekunden (AP E5)
  const [filmzeitText, setFilmzeitText] = useState('')
  useEffect(() => {
    setFilmzeitText(form?.screen_seconds_shot == null ? '' : zeitText(form.screen_seconds_shot))
  }, [selectedDay?.id, form === null])

  // Muster-Link (AP DA9, E7): erst beim Verlassen des Felds und nur mit http
  // oder https gespeichert - ein halb getippter Link hielte sonst jedes
  // Speichern des Berichts mit 400 auf
  const [musterText, setMusterText] = useState('')
  useEffect(() => {
    setMusterText(form?.dailies_url ?? '')
  }, [selectedDay?.id, form === null])
  const musterLink = /^https?:\/\/\S+$/i.test(String(form?.dailies_url ?? '').trim()) ? String(form.dailies_url).trim() : null

  const update = (key: string, value: any) => {
    if (!form) return
    const next = { ...form, [key]: value }
    setForm(next)
    spaeterSpeichern(next)
  }

  // Szenenstand des Tages. Eine Szene ist entweder offen, angefangen oder
  // abgedreht - nie zweierlei, deshalb beim Weiterschalten aus beiden Listen
  // entfernen und nur in die neue eintragen.
  const abgedreht: number[] = form?.scenes_completed ?? []
  const angefangen: number[] = form?.scenes_partial ?? []

  const szeneZeitSetzen = (sceneId: number, roh: string) => {
    if (!form) return
    const karte = { ...istZeiten, [String(sceneId)]: roh }
    setIstZeiten(karte)
    // Leeres Feld heisst "nicht gemessen", nicht "null Minuten"
    const abbildung: Record<string, number | null> = {}
    for (const [id, wert] of Object.entries(karte)) {
      abbildung[id] = wert.trim() === '' ? null : Number(wert)
    }
    spaeterSpeichern({ ...form, scene_actuals: abbildung })
  }

  const szeneWeiterschalten = (sceneId: number) => {
    if (!form) return
    const istFertig = abgedreht.includes(sceneId)
    const istTeil = angefangen.includes(sceneId)
    const ohne = (xs: number[]) => xs.filter(x => x !== sceneId)

    let fertig = ohne(abgedreht)
    let teil = ohne(angefangen)
    if (!istFertig && !istTeil) teil = [...teil, sceneId]        // offen → angefangen
    else if (istTeil) fertig = [...fertig, sceneId]              // angefangen → abgedreht
    // abgedreht → offen: beide Listen bleiben ohne die Szene

    const next = { ...form, scenes_completed: fertig, scenes_partial: teil }
    setForm(next)
    spaeterSpeichern(next)
  }

  if (!allDays || allDays.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full py-20 text-center text-muted-foreground">
        <FileText className="w-10 h-10 mb-3 opacity-20" />
        <p className="text-sm">{tt(tagesberichtT.keineDrehtage)}</p>
      </div>
    )
  }

  // dauer() trägt den Tageswechsel: ein Nachtdreh von 18:00 bis 02:00 sind
  // acht Stunden, nicht minus sechzehn.
  const shootDuration = form ? dauer(form.call_time, form.wrap) : 0
  const lunchBreak = dauer(form?.lunch_in, form?.lunch_out)
  // Geplant ist der Plan, wie er stand, bevor Szenen den Tag verließen (AP
  // DA2); ohne festgehaltenen Plan der jetzige
  const geplant: number = selectedDay?.plan_eighths ?? selectedDay?.total_eighths ?? 0
  const shootRatioWarning = form && geplant > 0 && form.pages_shot > geplant

  return (
    <div className="px-5 py-6 sm:p-7 max-w-4xl mx-auto animate-fade-up space-y-5">
      {/* Navigation */}
      <div data-einfuehrung="tage" className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className="w-8 h-8"
            aria-label={tt(tagesberichtT.vorheriger)} title={tt(tagesberichtT.vorheriger)}
            disabled={selectedDayIdx <= 0} onClick={() => blaettern(selectedDayIdx - 1)}>
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Select value={String(selectedDayIdx)} onValueChange={v => blaettern(Number(v))}>
            <SelectTrigger aria-label={tt(tagesberichtT.waehlen)} className="w-52 h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {allDays.map((d: any, i: number) => (
                <SelectItem key={d.id} value={String(i)} className="text-xs">
                  {tt(tagesberichtT.tagOption).replace('{n}', tagNummer(d)).replace('{datum}', formatDate(d.date))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" className="w-8 h-8"
            aria-label={tt(tagesberichtT.folgender)} title={tt(tagesberichtT.folgender)}
            disabled={selectedDayIdx >= allDays.length - 1} onClick={() => blaettern(selectedDayIdx + 1)}>
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
        <div>
          <h1 className="font-display text-[28px] sm:text-[34px]">{tt(tagesberichtT.titel)}</h1>
          {selectedDay && (
            <p className="text-sm text-muted-foreground">{tt(tagesberichtT.drehtagUnter).replace('{n}', tagNummer(selectedDay)).replace('{datum}', formatDate(selectedDay.date))}</p>
          )}
        </div>
      </div>

      {(isLoading || !form) ? (
        <div className="space-y-3">{[1,2,3].map(i => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
      ) : (
        <>
          {/* Ohne Schreibrecht gesperrt - vorher löste jede Eingabe eines Lesers
              einen Speicherversuch aus, der am Server scheiterte */}
          <fieldset disabled={!darfSchreiben} className="space-y-5 min-w-0 border-0 p-0 m-0">
          {/* Times */}
          <div data-einfuehrung="zeiten" className="bg-card border border-border/60 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-4">
              <Clock className="w-4 h-4 text-muted-foreground" />
              <h2 className="text-sm font-semibold">{tt(tagesberichtT.zeiten)}</h2>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.callTime)}</Label>
                <TimeInput label={tt(tagesberichtT.callTime)} value={form.call_time} onChange={v => update('call_time', v)} className="mt-1.5 h-10 text-lg font-bold" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.firstShot)}</Label>
                <TimeInput label={tt(tagesberichtT.firstShot)} value={form.first_shot} onChange={v => update('first_shot', v)} className="mt-1.5 h-10 text-lg font-bold" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.mittagspause)}</Label>
                <div className="flex gap-1 mt-1.5">
                  <TimeInput label={tt(tagesberichtT.mittagVon)} value={form.lunch_in || 720} onChange={v => update('lunch_in', v)} className="h-10 px-1 min-w-0" />
                  <TimeInput label={tt(tagesberichtT.mittagBis)} value={form.lunch_out || 780} onChange={v => update('lunch_out', v)} className="h-10 px-1 min-w-0" />
                </div>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.drehschluss)}</Label>
                <TimeInput label={tt(tagesberichtT.drehschluss)} value={form.wrap} onChange={v => update('wrap', v)} className="mt-1.5 h-10 text-lg font-bold" />
              </div>
            </div>
            {shootDuration > 0 && (
              <div className="mt-4 pt-4 border-t border-border/40 flex gap-6 text-sm text-muted-foreground">
                <span>{tt(tagesberichtT.drehdauer)} <span className="text-foreground font-medium">{tt(tagesberichtT.minuten).replace('{n}', String(Math.round(shootDuration)))}</span></span>
                {lunchBreak > 0 && <span>{tt(tagesberichtT.pause)} <span className="text-foreground font-medium">{tt(tagesberichtT.minuten).replace('{n}', String(lunchBreak))}</span></span>}
                {lunchBreak > 0 && <span>{tt(tagesberichtT.netto)} <span className="text-foreground font-medium">{tt(tagesberichtT.minuten).replace('{n}', String(Math.round(shootDuration - lunchBreak)))}</span></span>}
              </div>
            )}
          </div>

          {/* Production data */}
          <div data-einfuehrung="produktion" className="bg-card border border-border/60 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-4">
              <Camera className="w-4 h-4 text-muted-foreground" />
              <h2 className="text-sm font-semibold">{tt(tagesberichtT.produktionsdaten)}</h2>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.gedrehteSeiten)}</Label>
                <Input type="number" value={form.pages_shot || 0} onChange={e => update('pages_shot', Number(e.target.value))}
                  aria-label={tt(tagesberichtT.gedrehteSeitenAria)}
                  className={cn('mt-1.5 h-9', shootRatioWarning && 'border-warning')} />
                {geplant > 0 && (
                  <p className="text-[11px] text-muted-foreground mt-1">{tt(tagesberichtT.geplant).replace('{n}', String(geplant))}</p>
                )}
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.setups)}</Label>
                <Input type="number" value={form.total_setups || 0} onChange={e => update('total_setups', Number(e.target.value))}
                  aria-label={tt(tagesberichtT.anzahlSetups)}
                  className="mt-1.5 h-9" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.kamerarollen)}</Label>
                <Input aria-label={tt(tagesberichtT.kamerarollen)} value={form.camera_rolls || ''} onChange={e => update('camera_rolls', e.target.value)}
                  className="mt-1.5 h-9 text-sm" placeholder="A001-A003" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.tonrollen)}</Label>
                <Input aria-label={tt(tagesberichtT.tonrollen)} value={form.sound_rolls || ''} onChange={e => update('sound_rolls', e.target.value)}
                  className="mt-1.5 h-9 text-sm" placeholder="T001-T003" />
              </div>
            </div>
            {/* Gedrehte Filmzeit gegen den Vorstopp, aufgelaufen über alle Drehtage (AP E5) */}
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-[12rem_1fr] gap-4 items-start">
              <div>
                <Label className="text-xs text-muted-foreground" title={tt(vorstoppT.filmzeitHilfe)}>{tt(vorstoppT.filmzeit)}</Label>
                <Input value={filmzeitText} inputMode="numeric" placeholder="0:00"
                  onChange={e => setFilmzeitText(e.target.value)}
                  onBlur={() => {
                    const sek = zeitLesen(filmzeitText)
                    if (sek === undefined) { toast({ title: tt(vorstoppT.unlesbar), variant: 'destructive' }); return }
                    if (sek !== (form.screen_seconds_shot ?? null)) update('screen_seconds_shot', sek)
                    setFilmzeitText(sek === null ? '' : zeitText(sek))
                  }}
                  aria-label={tt(vorstoppT.filmzeit)} className="mt-1.5 h-9 font-mono" />
                {report?.vorstopp && (
                  <p className="text-[11px] text-muted-foreground mt-1">{tt(vorstoppT.heuteVorstopp).replace('{zeit}', zeitText(report.vorstopp.tag.sekunden))}</p>
                )}
              </div>
              {report?.vorstopp && (
                <div role="group" aria-label={tt(vorstoppT.aufgelaufen)} className="text-xs">
                  <p className="font-semibold mb-1">{tt(vorstoppT.aufgelaufen)}</p>
                  <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 w-max tabular-nums">
                    <dt className="text-muted-foreground">{tt(vorstoppT.gesamt)}</dt><dd className="font-mono">{zeitText(report.vorstopp.gesamt.sekunden)}</dd>
                    <dt className="text-muted-foreground">{tt(vorstoppT.davonAbgedreht)}</dt><dd className="font-mono">{zeitText(report.vorstopp.abgedreht.sekunden)}</dd>
                    <dt className="text-muted-foreground">{tt(vorstoppT.rest)}</dt><dd className="font-mono">{zeitText(report.vorstopp.rest_sekunden)}</dd>
                    <dt className="text-muted-foreground">{tt(vorstoppT.gedrehtGesamt)}</dt><dd className="font-mono">{zeitText(report.vorstopp.gedreht_gesamt_sekunden)}</dd>
                  </dl>
                </div>
              )}
            </div>
            <div className="mt-4">
              <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.musterLink)}</Label>
              <div className="mt-1.5 flex gap-2">
                <Input type="url" value={musterText} placeholder="https://" aria-label={tt(tagesberichtT.musterLink)}
                  onChange={e => setMusterText(e.target.value)}
                  onBlur={() => {
                    const wert = musterText.trim()
                    if (wert && !/^https?:\/\/\S+$/i.test(wert)) { toast({ title: tt(tagesberichtT.musterUngueltig), variant: 'destructive' }); return }
                    if ((wert || null) !== (form.dailies_url || null)) update('dailies_url', wert || null)
                    setMusterText(wert)
                  }}
                  className="h-9 text-sm" />
                {musterLink && (
                  <Button variant="outline" size="sm" className="h-9 shrink-0" asChild>
                    <a href={musterLink} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-4 h-4 mr-1.5" />{tt(tagesberichtT.muster)}</a>
                  </Button>
                )}
              </div>
            </div>
            {shootRatioWarning && (
              <div className="mt-4 flex items-start gap-2 p-3 bg-warning/[0.08] border border-warning/20 rounded-lg">
                <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                <p className="text-xs text-warning">{tt(tagesberichtT.mehrSeiten)}</p>
              </div>
            )}
          </div>

          {/* Szenen heute - antippen schaltet offen → angefangen → abgedreht */}
          {selectedDay?.scenes?.length > 0 && (
            <div data-einfuehrung="szenen" className="bg-card border border-border/60 rounded-xl p-5">
              <div className="flex items-baseline justify-between gap-3 mb-1">
                <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
                  {tt(tagesberichtT.szenenHeute)}
                </h2>
                <p className="text-[11px] text-muted-foreground/60">
                  {tt(tagesberichtT.stand).replace('{fertig}', String(abgedreht.length)).replace('{teil}', String(angefangen.length))}
                </p>
              </div>
              <p className="text-[11px] text-muted-foreground/60 mb-3 leading-snug">
                {tt(tagesberichtT.antippen)}
              </p>
              <div className="space-y-1.5">
                {selectedDay.scenes.map((s: any) => {
                  const stand = abgedreht.includes(s.scene_id) ? 'fertig'
                    : angefangen.includes(s.scene_id) ? 'teil' : 'offen'
                  return (
                    <div key={s.scene_id} className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => szeneWeiterschalten(s.scene_id)}
                        aria-label={tt(tagesberichtT.szeneAria).replace('{n}', String(s.scene_number)).replace('{stand}', tt(
                          stand === 'fertig' ? tagesberichtT.standAbgedreht : stand === 'teil' ? tagesberichtT.standAngefangen : tagesberichtT.standOffen
                        ))}
                        className={cn(
                          'flex-1 min-w-0 text-left text-xs px-2.5 py-1.5 rounded-lg border transition-colors min-h-[36px]',
                          stand === 'fertig' && 'bg-success/15 border-success/40 text-success font-semibold',
                          stand === 'teil' && 'bg-warning/15 border-warning/40 text-warning font-semibold',
                          stand === 'offen' && 'bg-muted border-transparent text-muted-foreground hover:border-border',
                        )}
                      >
                        {/* Farbe allein sagt es nicht - der Stand steht als Wort dabei */}
                        {stand === 'fertig' ? '✓ ' : stand === 'teil' ? '· ' : ''}
                        {tt(tagesberichtT.szKurz).replace('{n}', String(s.scene_number)).replace('{titel}', s.title ?? '')}
                        {stand === 'teil' && <span className="ml-1 opacity-70">{tt(tagesberichtT.angefangenKlammer)}</span>}
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <Input
                          type="number"
                          min={0}
                          inputMode="numeric"
                          value={istZeiten[String(s.scene_id)] ?? ''}
                          onChange={e => szeneZeitSetzen(s.scene_id, e.target.value)}
                          placeholder={s.estimated_minutes ? String(s.estimated_minutes) : '-'}
                          aria-label={tt(tagesberichtT.istMinutenAria).replace('{n}', String(s.scene_number))}
                          className="w-20 h-9 text-sm text-right tabular-nums"
                        />
                        <span className="text-[11px] text-muted-foreground/60 w-8">{tt(tagesberichtT.min)}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
              <p className="text-[11px] text-muted-foreground/60 mt-3 leading-snug">
                {tt(tagesberichtT.feldVorher)}<b>{tt(tagesberichtT.feldGemessen)}</b>{tt(tagesberichtT.feldNachher)}
              </p>
            </div>
          )}

          {/* Notes */}
          <div data-einfuehrung="notizen" className="bg-card border border-border/60 rounded-xl p-5 space-y-4">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
              {tt(tagesberichtT.berichteNotizen)}
            </h2>
            <div>
              <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.drehbericht)}</Label>
              <Textarea aria-label={tt(tagesberichtT.drehbericht)} value={form.production_notes || ''} onChange={e => update('production_notes', e.target.value)}
                rows={3} className="mt-1.5 text-sm resize-none"
                placeholder={tt(tagesberichtT.drehberichtPh)} />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">{tt(tagesberichtT.interneNotizen)}</Label>
              <Textarea aria-label={tt(tagesberichtT.interneNotizen)} value={form.notes || ''} onChange={e => update('notes', e.target.value)}
                rows={2} className="mt-1.5 text-sm resize-none" placeholder={tt(tagesberichtT.interneAnmerkPh)} />
            </div>
          </div>

          </fieldset>

          <div className="flex justify-end gap-2">
            {selectedDay?.id && (
              <Button variant="outline" onClick={() => download(api.pdf.tagesbericht(selectedDay.id), 'tagesbericht.pdf')}>
                  <Download className="w-3.5 h-3.5 mr-1.5" />PDF
                </Button>
            )}
            {darfSchreiben && (
              <Button onClick={() => { spaeterSpeichern(form); jetztSpeichern() }} disabled={saveMutation.isPending}>
                <Save className="w-3.5 h-3.5 mr-1.5" />
                {saveMutation.isPending ? tt(tagesberichtT.speichere) : tt(tagesberichtT.speichern)}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
