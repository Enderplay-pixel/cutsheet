import { useState, useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAutosave } from '@/lib/speicherstand'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { rueckfrage } from '@/components/ui/rueckfrage'
import { useToast } from '@/components/ui/use-toast'
import { formatDate, cn } from '@/lib/utils'
import { ALL_FORMATS, isCreatorProject } from '@/lib/projectKind'
import { Film, Calendar, Building2, Check, Camera, Shield } from 'lucide-react'
import { useT } from '@/lib/useT'
import { projectsT } from '@/lib/i18n'
import { onboardingFormatT } from '@/lib/texte/komponenten/OnboardingWizard'
import { stammdatenT } from '@/lib/texte/Stammdaten'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import type { Drehzeitraum, Zeitraum } from '@/lib/drehzeitraum'
import type { Phase } from '@/lib/dashboardSicht'
import { bereichFuer, type ArbeitsplatzArt } from '@/lib/bereiche'
import { Abschnitt, Feld, Sprungleiste, FELD, TIPP } from '@/components/stammdaten/Abschnitt'
import { KoepfeFelder } from '@/components/stammdaten/Koepfe'
import { ProduktionsfirmaFeld } from '@/components/stammdaten/Produktionsfirma'
import { AuftraggeberFeld } from '@/components/stammdaten/Auftraggeber'
import { AbsicherungFelder } from '@/components/stammdaten/Absicherung'
import { RegelnAbschnitt } from '@/components/stammdaten/Regeln'
import { ZugriffAbschnitt } from '@/components/stammdaten/Zugriff'
import { siehtGagen } from '@/lib/useSchreibrecht'
import { mitAuftraggeber } from '@/lib/auftraggeber'

const FORMATS = ALL_FORMATS
const STATUSES = ['Entwicklung', 'Vorproduktion', 'Produktion', 'Postproduktion', 'Abgeschlossen', 'Archiviert']
/** Diese Status bestimmen die Phase selbst; sonst kommt sie aus dem Drehplan (lib/phase.ts, R-5) */
const STATUS_MIT_PHASE = ['Postproduktion', 'Abgeschlossen', 'Archiviert']
/** Die alten Freitextfelder der Köpfe, nur noch Rückfall (AP ST3, R-9) */
const KOPF_SPALTEN = ['director', 'producer', 'dop']
/** Vorschläge fürs Bildformat; Freitext bleibt möglich, etwa "1.43:1, geschützt 1.90:1 und 2.39:1" (AP ST4, R19) */
const BILDFORMATE = ['1.33:1', '1.43:1', '1.66:1', '1.78:1', '1.85:1', '1.90:1', '2.00:1', '2.39:1']
/** Einordnung nach FFG § 40, gerechnet vom Server (lib/ffg.ts, R-6) */
const FFG_TEXT = { kurz: stammdatenT.ffgKurz, weder: stammdatenT.ffgWeder, kinder: stammdatenT.ffgKinder, lang: stammdatenT.ffgLang } as const
/** Die Phase in denselben Worten wie der Kopf des Dashboards */
const PHASE_TEXT = { vorbereitung: dashboardT.phaseVorbereitung, dreh: dashboardT.phaseDreh, post: dashboardT.phasePost, abschluss: dashboardT.phaseAbschluss } as const

/**
 * Stammdaten: das Projektblatt, das nichts doppelt hält (Plan "CutSheet
 * Seitenaufbau - Stammdaten", seit AP ST8 in sieben Abschnitten mit
 * Sprungleiste). Was woanders gepflegt wird, steht hier mit Link.
 * Gemessen am 05.12.2026 bei 1440 × 900: ein Formular mit 32 Feldern auf
 * 2544 Pixeln Höhe, Regeln und Einladen erst ab 1108 (S11).
 */
export function Component() {
  const tt = useT()
  const { projectId } = useParams()
  const pid = Number(projectId)
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [saved, setSaved] = useState(false)
  const [formData, setFormData] = useState<any>(null)

  // Bei jedem Öffnen neu holen: Köpfe, Drehzeitraum, Fertigstellung und Firma
  // pflegen andere Seiten. Mit der Vorgabe von 30 s (main.tsx) zeigte die
  // Seite nach dem Umbenennen im Stab bis zu 30 s den alten Namen, denn die
  // Stabliste erneuert nur `crew` (gelesen; AP ST8, Abnahme 13).
  const { data: project, isLoading } = useQuery({
    queryKey: ['project', pid],
    queryFn: () => api.projects.get(pid),
    refetchOnMount: 'always',
  })

  useEffect(() => {
    if (project && !formData) {
      setFormData({ ...project })
    }
  }, [project])

  const gespeichert = () => {
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  const mutation = useMutation({
    mutationFn: (data: any) => api.projects.update(pid, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project', pid] })
      // Titel, Status und Format stehen auch in der Projektliste. Gemessen am
      // 01.11.2026: 4,8 s nach dem Umbenennen zeigte sie noch den alten Titel.
      queryClient.invalidateQueries({ queryKey: ['projects'] })
      gespeichert()
    },
    // Der Server sagt, was nicht stimmt (Laufzeit, Drehzeitraum) - das steht in der Meldung
    onError: (e: any) => toast({ title: tt(stammdatenT.speicherFehler), description: e?.message, variant: 'destructive' }),
  })

  // Was diese Rolle ändern darf, sagt der Server (AP ST2, `FELD_STUFE` in
  // server/src/routes/projects.ts); `settings` steht für die Regeln des
  // Projekts. Vorher sperrte die Seite nur für Lesezugriff und die
  // Einstellungen für alle außer Projekt-Admins - gemessen am 05.12.2026.
  const schreibbar = new Set<string>(project?.schreibbare_felder ?? [])
  const darf = (feld: string) => schreibbar.has(feld)
  const darfRegeln = darf('settings')
  // Einmal je Abschnitt, wer die gesperrten Felder ändern darf. Die Technik
  // darf jede Rolle außer Nur-lesen (FELD_STUFE, AP ST4).
  const hinweise = (felder: string[]) => [...new Set(felder.filter(f => !darf(f))
    .map(f => tt(f === 'synopsis' ? stammdatenT.nurRegie
      : f === 'shooting_format' || f === 'aspect_ratio' ? stammdatenT.nurLesen : stammdatenT.nurProduktion)))]

  const debouncedSave = useAutosave((data: any) => mutation.mutateAsync(data), 600).spaeter
  const update = (key: string, value: any) => {
    const next = { ...formData, [key]: value }
    setFormData(next)
    // Ein Datumsfeld meldet beim Tippen der Jahreszahl "0002-…", "0020-…" -
    // erst ein vollständiges Jahr wird gespeichert (der Server prüft es auch)
    if ((key === 'shoot_start' || key === 'shoot_end') && value) {
      const jahr = Number(String(value).slice(0, 4))
      if (!(jahr >= 1900 && jahr <= 2200)) return
    }
    // Nur die Felder, die diese Rolle ändern darf: Ein inzwischen von der
    // Produktion geänderter Titel käme sonst als alter Stand zurück. Die
    // alten Spalten der Köpfe nie: Sie ändert nur "In den Stab übernehmen"
    // (AP ST3), und der Stand beim Öffnen schriebe den Namen zurück.
    debouncedSave(Object.fromEntries(Object.entries(next).filter(([feld]) => darf(feld) && !KOPF_SPALTEN.includes(feld))))
  }

  const [settingsData, setSettingsData] = useState<any>(null)
  useEffect(() => {
    if (project?.settings && !settingsData) setSettingsData({ ...project.settings })
  }, [project])

  // Die Antwort wird nicht ins Formular zurückgeschrieben: Kam sie, während
  // weiter getippt wurde, sprang das Feld auf den älteren Stand zurück -
  // gemessen am 01.11.2026, "Österr" wurde wieder "Ös".
  const settingsMutation = useMutation({
    mutationFn: (data: any) => api.projects.updateSettings(pid, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project', pid] })
      gespeichert()
    },
    // Seit dem 14.11.2026 prüft der Server Arbeitstage und Bundesland. Ohne
    // diese Zeile wäre eine Ablehnung still geblieben (Falle "Stille Antworten").
    onError: (e: any) => toast({ title: tt(stammdatenT.speicherFehler), description: e?.message, variant: 'destructive' }),
  })
  const debouncedSettingsSave = useAutosave((data: any) => settingsMutation.mutateAsync(data), 600).spaeter
  const updateSetting = (key: string, value: any) => {
    const next = { ...settingsData, [key]: value }
    setSettingsData(next)
    debouncedSettingsSave(next)
  }

  if (isLoading || !formData) {
    return (
      <div className="px-5 py-6 sm:p-7 max-w-3xl mx-auto">
        <div className="h-7 w-48 bg-muted animate-pulse rounded mb-6" />
        <div className="space-y-4">
          {[1,2,3].map(i => <div key={i} className="h-40 bg-muted animate-pulse rounded-xl" />)}
        </div>
      </div>
    )
  }

  // Drehtage je Unit aus dem Drehplan, sonst der geplante Zeitraum der zwei
  // Felder (Plan Seitenaufbau Stammdaten, AP ST1). Vorher rechnete die Seite
  // Kalendertage und nannte sie Drehtage - gemessen am 05.12.2026: SALZWIND
  // "26 Drehtage", der Drehplan hat 20 der Haupteinheit und 1 der 2. Unit.
  const zeitraum: Drehzeitraum | undefined = project?.drehzeitraum
  const ausDrehplan = zeitraum?.quelle === 'drehplan'
  const drehtageZeile = (z: Zeitraum, unit?: string) => {
    const text = unit
      ? (z.tage === 1 ? stammdatenT.unitDrehtageEins : stammdatenT.unitDrehtage)
      : (z.tage === 1 ? stammdatenT.drehtageEins : stammdatenT.drehtage)
    return tt(text).replace('{unit}', unit ?? '').replace('{n}', String(z.tage))
      .replace('{von}', formatDate(z.von)).replace('{bis}', formatDate(z.bis))
  }
  const endeVorBeginn = !!formData.shoot_start && !!formData.shoot_end && formData.shoot_end < formData.shoot_start
  // Die Kalendertage rechnet der Server; sie stehen nur da, solange die Felder
  // zeigen, was gespeichert ist - nicht mit einer Zahl zu älteren Daten
  const geplant = zeitraum?.geplant
  const kalendertage = geplant && geplant.kalendertage !== null
    && (formData.shoot_start || null) === geplant.von && (formData.shoot_end || null) === geplant.bis
    ? geplant.kalendertage : null
  const formatName = (f: string) => onboardingFormatT[f] ? tt(onboardingFormatT[f]) : f
  // Ein Format außerhalb der Liste steht als eigene Zeile da, statt das Feld
  // leer zu lassen (E4; gemessen am 05.12.2026 bei "Kinofilm"). Ohne Format
  // bleibt das Feld leer, statt "Kurzfilm" zu behaupten.
  const formate: string[] = formData.format && !(FORMATS as string[]).includes(formData.format) ? [...FORMATS, formData.format] : FORMATS
  const film = !isCreatorProject(project)
  const art: ArbeitsplatzArt = film ? 'film' : 'creator'
  const ffg: keyof typeof FFG_TEXT | null = project?.ffg_einordnung ?? null
  const vorstopp: { minuten: number; geschaetzt: boolean } | null = project?.vorstopp ?? null
  const statusName = (s: string) => projectsT.status[s] ? tt(projectsT.status[s]) : s
  const mitAbsicherung = film && siehtGagen(project?.my_role)

  // Phase aus den Drehtagen wie im Dashboard (lib/phase.ts, R-5). "Laut
  // Drehplan" nur, wenn der Status sie nicht selbst bestimmt; der Hinweis
  // status_veraltet nur, solange das Formular den gespeicherten Status zeigt.
  // Nur bei Filmprojekten: Creator-Projekte behalten ihre Seite.
  const phase: { phase: Phase; hinweis: { code: 'status_veraltet'; letzter_drehtag: string; status: string } | null } | null = film ? project?.phase ?? null : null
  const phaseAusDrehplan = phase && !STATUS_MIT_PHASE.includes(project?.status) && !project?.archived
  const statusVeraltet = phase?.hinweis?.code === 'status_veraltet' && formData.status === phase.hinweis.status ? phase.hinweis : null
  const kopfZeile = [
    formData.title,
    formData.format ? formatName(formData.format) : '',
    formData.length_minutes ? fuellen(tt(dashboardT.minuten), { n: formData.length_minutes }) : '',
  ].filter(Boolean).join(' · ')
  const aufPostSetzen = () => void rueckfrage({ titel: tt(dashboardT.statusFrage), ja: tt(dashboardT.statusSetzen) })
    .then(ok => { if (ok) update('status', 'Postproduktion') })

  const postplan = bereichFuer(art, 'postplan')
  const abschnitte = [
    { anker: 'werk', titel: tt(stammdatenT.abschnittWerk) },
    { anker: 'koepfe', titel: tt(stammdatenT.abschnittKoepfe) },
    { anker: 'zeitplan', titel: tt(stammdatenT.abschnittZeitplan) },
    ...(film ? [{ anker: 'technik', titel: tt(stammdatenT.abschnittTechnik) }] : []),
    ...(mitAbsicherung ? [{ anker: 'absicherung', titel: tt(stammdatenT.abschnittAbsicherung) }] : []),
    ...(settingsData ? [{ anker: 'regeln', titel: tt(stammdatenT.abschnittRegeln) }] : []),
    { anker: 'team', titel: tt(stammdatenT.abschnittZugriff) },
  ]

  return (
    <div className="px-5 py-6 sm:p-7 max-w-3xl xl:max-w-[63rem] mx-auto animate-fade-up">
      <div className="mb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="font-display text-[28px] sm:text-[34px]">{tt(stammdatenT.title)}</h1>
          <div className={cn(
            'flex items-center gap-1.5 text-xs transition-all',
            saved ? 'text-green-400' : 'text-muted-foreground/40'
          )}>
            <Check className="w-3.5 h-3.5" />
            {saved ? tt(stammdatenT.gespeichert) : tt(stammdatenT.autoGespeichert)}
          </div>
        </div>
        {/* Die Zeile aus der Skizze des Plans (AP ST9, Nachtrag aus ST8): Titel,
            Format und Laufzeit, wie sie im Formular stehen; bei Filmprojekten
            rechts die Phase in den Worten des Dashboards (R-5) */}
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 mt-0.5 text-sm text-muted-foreground">
          <p className="min-w-0 break-words">{kopfZeile}</p>
          {phase && <p>{tt(stammdatenT.phaseKopf).replace('{phase}', tt(PHASE_TEXT[phase.phase]))}</p>}
        </div>
      </div>

      {/* Ab 1280 Pixeln die Sprungleiste links, das Formular bleibt 768 breit:
          10rem + 1,5rem Abstand + 48rem + 2 × 1,75rem Rand = 63rem */}
      <div className="xl:grid xl:grid-cols-[10rem_minmax(0,48rem)] xl:gap-6 xl:items-start">
        <Sprungleiste abschnitte={abschnitte} />
        <div className="min-w-0 space-y-4">
          <Abschnitt icon={Film} titel={tt(stammdatenT.abschnittWerk)} anker="werk" hinweise={hinweise(['title', 'format', 'status', 'genre', 'length_minutes', 'languages', 'synopsis'])}>
            <Feld label={tt(stammdatenT.labelTitle)} voll>
              <Input disabled={!darf('title')} value={formData.title || ''} onChange={e => update('title', e.target.value)}
                aria-label={tt(stammdatenT.labelTitle)} placeholder={tt(stammdatenT.phTitel)} className={`${FELD} text-base font-medium`} />
            </Feld>
            <Feld label={tt(stammdatenT.labelFormat)}>
              <Select value={formData.format || ''} onValueChange={v => update('format', v)} disabled={!darf('format')}>
                <SelectTrigger className={FELD} aria-label={tt(stammdatenT.labelFormat)}><SelectValue placeholder="-" /></SelectTrigger>
                <SelectContent>{formate.map(f => <SelectItem key={f} value={f}>{formatName(f)}</SelectItem>)}</SelectContent>
              </Select>
            </Feld>
            <Feld label={tt(stammdatenT.labelStatus)}>
              <Select value={formData.status || 'Vorproduktion'} onValueChange={v => update('status', v)} disabled={!darf('status')}>
                <SelectTrigger className={FELD} aria-label={tt(stammdatenT.labelStatus)}><SelectValue /></SelectTrigger>
                <SelectContent>{STATUSES.map(s => <SelectItem key={s} value={s}>{statusName(s)}</SelectItem>)}</SelectContent>
              </Select>
              {phaseAusDrehplan && (
                <p className="text-[11px] text-muted-foreground mt-1">{tt(stammdatenT.phaseLaut).replace('{phase}', tt(PHASE_TEXT[phase.phase]))}</p>
              )}
            </Feld>
            {/* Der Dreh ist vorbei, der Status sagt etwas anderes: derselbe Hinweis
                und Knopf wie im Dashboard (Plan Dashboard, E4), mit Rückfrage */}
            {statusVeraltet && (
              <div className="sm:col-span-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border/60 bg-foreground/[0.02] px-3 py-2.5" role="note">
                <p className="text-sm">
                  {fuellen(tt(dashboardT.statusVeraltet), { datum: formatDate(statusVeraltet.letzter_drehtag), status: statusName(statusVeraltet.status) })}
                </p>
                {darf('status') && (
                  <Button size="sm" className="h-11 sm:h-8" onClick={aufPostSetzen}>{tt(dashboardT.statusSetzen)}</Button>
                )}
              </div>
            )}
            <Feld label={tt(stammdatenT.labelGenre)}>
              <Input disabled={!darf('genre')} value={formData.genre || ''} onChange={e => update('genre', e.target.value)}
                aria-label={tt(stammdatenT.labelGenre)} placeholder={tt(stammdatenT.phGenre)} className={FELD} />
            </Feld>
            <Feld label={tt(stammdatenT.laufzeitZiel)}>
              <Input disabled={!darf('length_minutes')} type="number" min={0} max={10000} value={formData.length_minutes || ''}
                onChange={e => update('length_minutes', Number(e.target.value))}
                aria-label={tt(stammdatenT.laufzeitZiel)} placeholder={tt(stammdatenT.phMinuten)} className={FELD} />
              {/* Einordnung nach FFG § 40 und Länge aus dem Drehbuch, beides vom Server (AP ST4, R-6, R-7) */}
              {film && ffg && <p className="text-[11px] text-muted-foreground mt-1">{tt(FFG_TEXT[ffg])}</p>}
              {vorstopp && (
                <p className="text-[11px] text-muted-foreground mt-1">
                  {tt(vorstopp.geschaetzt ? stammdatenT.vorstoppGeschaetzt : stammdatenT.vorstoppGestoppt).replace('{min}', String(vorstopp.minuten))}
                </p>
              )}
            </Feld>
            <Feld label={tt(stammdatenT.sprachen)}>
              <Input disabled={!darf('languages')} maxLength={200} value={formData.languages || ''} onChange={e => update('languages', e.target.value)}
                aria-label={tt(stammdatenT.sprachen)} placeholder={tt(stammdatenT.sprachenHinweis)} className={FELD} />
            </Feld>
            {/* Herkunftsland: Spalte bleibt in project_settings, gehört aber zum Werk (AP ST4) */}
            {settingsData && (
              <Feld label={tt(stammdatenT.herkunftsland)}>
                <Input disabled={!darfRegeln}
                  value={settingsData.country ?? 'Deutschland'}
                  onChange={e => updateSetting('country', e.target.value)}
                  aria-label={tt(stammdatenT.herkunftsland)}
                  className={FELD}
                  placeholder={tt(stammdatenT.phLand)}
                />
              </Feld>
            )}
            <Feld label={tt(stammdatenT.labelSynopsis)} voll>
              <Textarea disabled={!darf('synopsis')} value={formData.synopsis || ''} onChange={e => update('synopsis', e.target.value)}
                aria-label={tt(stammdatenT.labelSynopsis)} rows={3} className="resize-none text-sm" placeholder={tt(stammdatenT.phSynopsis)} />
            </Feld>
          </Abschnitt>

          <Abschnitt icon={Building2} titel={tt(stammdatenT.abschnittKoepfe)} anker="koepfe" hinweise={hinweise(['director', 'producer', 'dop', 'production_company'])}>
            {/* Regie, Drehbuch, Produktion, Bildgestaltung aus dem Stab (AP ST3) */}
            <KoepfeFelder pid={pid} koepfe={project?.koepfe} darf={darf('director')} />
            {/* Verknüpfte Firma mit Firmierung und Sitz, der Freitext nur ohne (AP ST5) */}
            <ProduktionsfirmaFeld pid={pid} firma={project?.firma ?? null} darf={darf('production_company')}
              freitext={formData.production_company || ''} onFreitext={v => update('production_company', v)} />
            {/* Auftraggeber nur bei Werbe- und Imagefilm, aus den Kunden der Firma (AP ST6);
                wählen darf, wer die Firma setzt */}
            {film && mitAuftraggeber(formData.format) && (
              <AuftraggeberFeld pid={pid} firma={project?.firma ?? null} auftraggeber={project?.auftraggeber ?? null}
                darf={darf('production_company')} />
            )}
          </Abschnitt>

          <Abschnitt icon={Calendar} titel={tt(stammdatenT.abschnittZeitplan)} anker="zeitplan" hinweise={ausDrehplan ? [] : hinweise(['shoot_start', 'shoot_end'])}>
            {ausDrehplan && zeitraum ? (
              // Aus dem Drehplan nur lesend: Haupteinheit und weitere Units
              // getrennt, nie zusammengezählt (R-2)
              <div className="sm:col-span-2 flex items-start gap-3 p-3 bg-primary/8 rounded-lg border border-primary/20">
                <Calendar className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1 text-sm text-primary">
                  {zeitraum.haupt && <p className="font-semibold">{drehtageZeile(zeitraum.haupt)}</p>}
                  {zeitraum.weitere.map(u => (
                    <p key={u.unit_id ?? u.name} className={zeitraum.haupt ? 'text-primary/80' : 'font-semibold'}>{drehtageZeile(u, u.name)}</p>
                  ))}
                  <Link to={`/projects/${pid}/drehplan`} className={`${TIPP} text-xs underline underline-offset-2 hover:text-primary/80`}>
                    {tt(stammdatenT.imDrehplan)}
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <p className="sm:col-span-2 -mt-2 text-xs text-muted-foreground">
                  {tt(stammdatenT.geplant)}
                  {/* Leerzustand: Der Drehplan hat noch keinen datierten Tag (Plan, Tabelle Leerzustand) */}
                  {film && <>{' · '}<Link to={`/projects/${pid}/drehplan`} className={`${TIPP} underline underline-offset-2 hover:text-foreground`}>{tt(stammdatenT.drehplanAnlegen)}</Link></>}
                </p>
                <Feld label={tt(stammdatenT.drehbeginn)}>
                  <Input disabled={!darf('shoot_start')} type="date" min="1900-01-01" max="2200-12-31" value={formData.shoot_start || ''} onChange={e => update('shoot_start', e.target.value)} aria-label={tt(stammdatenT.drehbeginn)} className={FELD} />
                </Feld>
                <Feld label={tt(stammdatenT.drehschluss)}>
                  <Input disabled={!darf('shoot_end')} type="date" min={formData.shoot_start || '1900-01-01'} max="2200-12-31" value={formData.shoot_end || ''} onChange={e => update('shoot_end', e.target.value)} aria-label={tt(stammdatenT.drehschluss)} className={FELD} />
                </Feld>
                {endeVorBeginn ? (
                  // Vorher stand hier eine negative Zahl ("-2 Drehtage" bei drei Tagen Rückstand)
                  <p className="sm:col-span-2 text-sm text-destructive">{tt(stammdatenT.endeVorBeginn)}</p>
                ) : kalendertage !== null && (
                  // Kalendertage, nie "Drehtage": Gedreht wird nicht an jedem Tag (R-3)
                  <div className="sm:col-span-2 flex items-center gap-3 p-3 bg-muted/40 rounded-lg border border-border/60">
                    <Calendar className="w-4 h-4 text-muted-foreground shrink-0" />
                    <p className="text-sm">{tt(stammdatenT.kalendertage).replace('{n}', String(kalendertage))}</p>
                  </div>
                )}
              </>
            )}
            {project?.fertigstellung ? (
              <p className="sm:col-span-2 text-sm text-muted-foreground">
                {tt(stammdatenT.fertigstellung).replace('{datum}', formatDate(project.fertigstellung))}
              </p>
            ) : film && postplan && (
              // Leerzustand: Kein Postplan mit Datum, also keine Fertigstellung, nur der Weg dorthin
              <p className="sm:col-span-2 text-xs text-muted-foreground">
                <Link to={`/projects/${pid}/postplan`} className={`${TIPP} underline underline-offset-2 hover:text-foreground`}>{tt(postplan.text)}</Link>
              </p>
            )}
          </Abschnitt>

          {/* Aufnahme- und Bildformat, nur bei Filmprojekten (AP ST4) */}
          {film && (
            <Abschnitt icon={Camera} titel={tt(stammdatenT.abschnittTechnik)} anker="technik" hinweise={hinweise(['shooting_format', 'aspect_ratio'])}>
              <Feld label={tt(stammdatenT.aufnahmeformat)}>
                <Input disabled={!darf('shooting_format')} maxLength={200} value={formData.shooting_format || ''} onChange={e => update('shooting_format', e.target.value)}
                  aria-label={tt(stammdatenT.aufnahmeformat)} className={FELD} />
                <p className="text-[11px] text-muted-foreground mt-1">{tt(stammdatenT.aufnahmeformatHinweis)}</p>
              </Feld>
              <Feld label={tt(stammdatenT.bildformat)}>
                <Input disabled={!darf('aspect_ratio')} maxLength={200} list="bildformate" value={formData.aspect_ratio || ''} onChange={e => update('aspect_ratio', e.target.value)}
                  aria-label={tt(stammdatenT.bildformat)} className={FELD} />
                <datalist id="bildformate">{BILDFORMATE.map(b => <option key={b} value={b} />)}</datalist>
              </Feld>
            </Abschnitt>
          )}

          {/* Geld und Absicherung, nur lesend und nur für die Produktion (AP ST7, E7) */}
          {mitAbsicherung && (
            <Abschnitt icon={Shield} titel={tt(stammdatenT.abschnittAbsicherung)} anker="absicherung">
              <AbsicherungFelder pid={pid} />
            </Abschnitt>
          )}

          {/* Produktionseinstellungen und Arbeitszeit, jede Regel mit "Wirkt auf" (AP ST8) */}
          {settingsData && (
            <RegelnAbschnitt art={art} einstellungen={settingsData} setzen={updateSetting} darf={darfRegeln} hinweise={hinweise(['settings'])} />
          )}

          <ZugriffAbschnitt pid={pid} />
        </div>
      </div>
    </div>
  )
}
