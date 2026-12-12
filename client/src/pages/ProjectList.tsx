import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ProjektLoeschenDialog } from '@/lib/loeschen'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { spannen } from '@/lib/drehzeitraum'
import { ALL_FORMATS, isCreatorFormat, isCreatorProject } from '@/lib/projectKind'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/components/ui/use-toast'
import { Archive, ArchiveRestore, Building2, ChevronRight, Copy, Film, Mic, Plus, Radio, Smartphone, Trash2, Youtube } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { OnboardingWizard } from '@/components/OnboardingWizard'
import { useT } from '@/lib/useT'
import { projectsT, uiT } from '@/lib/i18n'
import { kopfText } from '@/lib/koepfe'
import { useAuth } from '@/contexts/AuthContext'
import { onboardingFormatT } from '@/lib/texte/komponenten/OnboardingWizard'

// Status als Phase der Produktion: gedämpfte Punkte statt farbiger Kästen
const STATUS_META: Record<string, { text: string; dot: string }> = {
  'Entwicklung':    { text: 'text-muted-foreground', dot: 'bg-muted-foreground/60' },
  'Vorproduktion':  { text: 'text-info',             dot: 'bg-info' },
  'Produktion':     { text: 'text-orange-600 dark:text-orange-400', dot: 'bg-orange-500' },
  'Postproduktion': { text: 'text-violet-600 dark:text-violet-300', dot: 'bg-violet-500' },
  'Abgeschlossen':  { text: 'text-success',          dot: 'bg-success' },
}
Object.assign(STATUS_META, {
  'Development': STATUS_META['Entwicklung'],
  'Pre-Production': STATUS_META['Vorproduktion'],
  'Production': STATUS_META['Produktion'],
  'Post-Production': STATUS_META['Postproduktion'],
  'Completed': STATUS_META['Abgeschlossen'],
})
const DEFAULT_META = { text: 'text-muted-foreground', dot: 'bg-muted-foreground/60' }
// Farbige App-Kacheln je Projekt, damit man Projekte auf einen Blick unterscheidet
const TINTS = ['bg-blue-500', 'bg-orange-500', 'bg-violet-500', 'bg-green-500', 'bg-pink-500', 'bg-teal-500']

const FORMATS = ALL_FORMATS

type Tt = ReturnType<typeof useT>
/** Gespeicherte Werte (Format, Status) bleiben deutsch, angezeigt wird übersetzt. */
const formatName = (wert: string, tt: Tt) => (onboardingFormatT[wert] ? tt(onboardingFormatT[wert]) : wert)
const statusName = (wert: string, tt: Tt) => (projectsT.status[wert] ? tt(projectsT.status[wert]) : wert)

/**
 * Icon je Projektart. Film und Content sehen in der Liste sonst gleich aus,
 * obwohl dahinter völlig verschiedene Arbeitsweisen stecken - und wer beides
 * macht, sucht sonst in einer gemischten Liste.
 */
function projectIcon(project: any) {
  if (!isCreatorProject(project)) return Film
  switch (project.format) {
    case 'YouTube Shorts':
    case 'Reel / TikTok': return Smartphone
    case 'Podcast': return Mic
    case 'Stream / Live': return Radio
    default: return Youtube
  }
}

function NewProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ title: '', genre: '', format: 'Kurzfilm', director: '', producer: '', company_id: '' })
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  const tt = useT()

  const { data: firmen } = useQuery({ queryKey: ['firmen'], queryFn: () => api.firmen.liste() })

  const createMutation = useMutation({
    mutationFn: (data: any) =>
      api.projects.create({ ...data, company_id: data.company_id ? Number(data.company_id) : undefined }),
    onSuccess: (project) => {
      queryClient.invalidateQueries({ queryKey: ['projects'] })
      toast({ title: tt(projectsT.erstellt) })
      // Creator-Projekte starten bei den Videos - das Film-Dashboard zeigt
      // Drehtage und Dispo, die es dort nicht gibt.
      const isCreator = isCreatorProject(project) || isCreatorFormat(form.format)
      navigate(isCreator ? `/projects/${project.id}/creator` : `/projects/${project.id}`)
      onClose()
    },
    onError: () => toast({ title: tt(projectsT.fehlerErstellen), variant: 'destructive' }),
  })

  const f = (k: string, v: string) => setForm(prev => ({ ...prev, [k]: v }))

  return (
    <Dialog open={open} onOpenChange={v => !v && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{tt(projectsT.modalTitle)}</DialogTitle></DialogHeader>
        <div className="space-y-4 py-2">
          <div>
            <Label className="text-xs text-muted-foreground">{tt(projectsT.labelTitle)}</Label>
            <Input aria-label={tt(projectsT.labelTitle)} value={form.title} onChange={e => f('title', e.target.value)}
              placeholder={tt(projectsT.phTitel)} className="mt-1 h-10 text-base font-medium" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground">{tt(projectsT.labelGenre)}</Label>
              <Input aria-label={tt(projectsT.labelGenre)} value={form.genre} onChange={e => f('genre', e.target.value)} placeholder={tt(projectsT.phGenre)} className="mt-1" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">{tt(projectsT.labelFormat)}</Label>
              <Select value={form.format} onValueChange={v => f('format', v)}>
                <SelectTrigger aria-label={tt(projectsT.labelFormat)} className="mt-1 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FORMATS.map(v =>
                    <SelectItem key={v} value={v} className="text-xs">{formatName(v, tt)}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground">{tt(projectsT.regie)}</Label>
              <Input aria-label={tt(projectsT.regie)} value={form.director} onChange={e => f('director', e.target.value)} className="mt-1" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">{tt(projectsT.produzent)}</Label>
              <Input aria-label={tt(projectsT.produzent)} value={form.producer} onChange={e => f('producer', e.target.value)} className="mt-1" />
            </div>
          </div>
          {(firmen || []).length > 0 && (
            <div>
              <Label className="text-xs text-muted-foreground">{tt(projectsT.firma)}</Label>
              <Select value={form.company_id || 'keine'} onValueChange={v => f('company_id', v === 'keine' ? '' : v)}>
                <SelectTrigger aria-label={tt(projectsT.firma)} className="mt-1 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="keine" className="text-xs">{tt(projectsT.ohneFirma)}</SelectItem>
                  {(firmen || []).map((firma: any) => (
                    <SelectItem key={firma.id} value={String(firma.id)} className="text-xs">{firma.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-1">
                {tt(projectsT.firmaHinweis)}
              </p>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{tt(uiT.cancel)}</Button>
          <Button onClick={() => createMutation.mutate(form)} disabled={!form.title || createMutation.isPending}>
            {createMutation.isPending ? tt(projectsT.creating) : tt(uiT.create)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function Component() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const tt = useT()
  const [showNew, setShowNew] = useState(false)
  const [showArchived, setShowArchived] = useState(false)

  const { data: projects, isLoading } = useQuery({
    queryKey: ['projects', showArchived],
    queryFn: () => api.projects.list(showArchived),
  })

  // Das Willkommensfenster läuft genau dann, wenn App.tsx es öffnet:
  // frisch registriert und noch nicht gesehen. Derselbe Schlüssel, damit die
  // beiden Erstlauf-Fenster nicht uebereinander stehen.
  const { user, justRegistered } = useAuth()
  const tutorialLaeuft = !!user && justRegistered
    && !localStorage.getItem(`cutsheet-tutorial-seen-${user.id}`)
  // Das Demoprojekt zählt nicht als eigenes: wer nur das hat, steht noch am
  // Anfang und soll den Assistenten bekommen.
  // Nur in der normalen Liste: ein leeres Archiv heißt nicht "neues Konto".
  // Vorher sprang der Assistent auf, sobald jemand das leere Archiv öffnete.
  const zeigeAssistent = !!user && !tutorialLaeuft && !isLoading && !showArchived
    && Array.isArray(projects)
    && (projects as any[]).filter(p => !p.is_demo).length === 0

  /** Ab Abteilungsleitung darf geschrieben werden - so hält es der Server. */
  const darfAendern = (p: any) =>
    p.owner_id === user?.id || ['admin', 'producer', 'director', 'dept_head'].includes(p.my_role)
  const istEigentuemerin = (p: any) => p.owner_id === user?.id

  const duplicateMutation = useMutation({
    mutationFn: (id: number) => api.projects.duplicate(id),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['projects'] }); toast({ title: tt(projectsT.dupliziert) }) },
  })

  const archiveMutation = useMutation({
    mutationFn: ({ id, archived }: { id: number; archived: boolean }) => api.projects.archive(id, archived),
    onSuccess: (_, { archived }) => {
      queryClient.invalidateQueries({ queryKey: ['projects'] })
      toast({ title: archived ? tt(projectsT.archivedToast) : tt(projectsT.restoredToast) })
    },
  })

  // Projekt löschen nur mit getipptem Titel (AP D2)
  const [zuLoeschen, setZuLoeschen] = useState<{ id: number; title: string } | null>(null)
  const deleteMutation = useMutation({
    mutationFn: ({ id, titel }: { id: number; titel: string }) => api.projects.delete(id, titel),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['projects'] }); setZuLoeschen(null); toast({ title: tt(projectsT.geloescht) }) },
    onError: (e: any) => toast({ title: tt(projectsT.fehlerLoeschen), description: e?.message, variant: 'destructive' }),
  })

  return (
    <div className="min-h-full bg-background">
      {zuLoeschen && (
        <ProjektLoeschenDialog titel={zuLoeschen.title} laeuft={deleteMutation.isPending} schliessen={() => setZuLoeschen(null)}
          loeschen={(titel) => deleteMutation.mutate({ id: zuLoeschen.id, titel })} />
      )}
      <div className="max-w-5xl mx-auto px-5 sm:px-10 py-10 sm:py-16">
        {/* Kopf */}
        <header className="flex flex-wrap items-end justify-between gap-6 pb-8 animate-fade-up">
          <div>
            <p className="text-[15px] text-muted-foreground">{showArchived ? tt(projectsT.archived) : tt(projectsT.produktionen)}</p>
            <h1 className="font-display text-[40px] sm:text-[52px] mt-1">
              {showArchived ? tt(projectsT.archived) : tt(projectsT.title)}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setShowArchived(!showArchived)} aria-pressed={showArchived}>
              <Archive className="w-3.5 h-3.5" />
              {showArchived ? tt(projectsT.hideArchive) : tt(projectsT.showArchive)}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => navigate('/firma')}>
              <Building2 className="w-3.5 h-3.5" />
              {tt(projectsT.firma)}
            </Button>
            <Button onClick={() => setShowNew(true)}>
              <Plus className="w-4 h-4" />{tt(projectsT.newProject)}
            </Button>
          </div>
        </header>

        {/* Inhalt */}
        {isLoading ? (
          <div className="rounded-2xl border border-border/60 bg-card divide-y divide-border/70">
            {[1, 2, 3].map(i => (
              <div key={i} className="px-5 py-4 flex items-center gap-4">
                <Skeleton className="h-11 w-11 rounded-xl" />
                <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-1/4" /></div>
              </div>
            ))}
          </div>
        ) : !projects || projects.length === 0 ? (
          <div className="py-24 grid sm:grid-cols-[minmax(0,1fr)_auto] items-end gap-8 animate-fade-up">
            <div>
              <p className="font-display text-[32px] sm:text-[40px] max-w-[18ch]">
                {tt(projectsT.empty)}
              </p>
              <p className="text-[15px] text-muted-foreground mt-4 max-w-[46ch] leading-relaxed">
                {tt(projectsT.leerText)}
              </p>
            </div>
            <Button size="lg" onClick={() => setShowNew(true)}>
              <Plus className="w-4 h-4" />{tt(projectsT.createFirst)}
            </Button>
          </div>
        ) : (
          <>
            <ul className="rounded-2xl border border-border/60 bg-card shadow-sm overflow-hidden divide-y divide-border/70 stagger-sm">
              {(projects || []).map((project: any, idx: number) => {
                const meta = STATUS_META[project.status] || DEFAULT_META
                const Icon = projectIcon(project)
                return (
                  <li key={project.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => navigate(`/projects/${project.id}`)}
                      className="w-full text-left grid grid-cols-[44px_minmax(0,1fr)] sm:grid-cols-[44px_minmax(0,1fr)_150px_120px_20px] items-center gap-x-4 gap-y-2 px-4 sm:px-5 py-4 pr-28 sm:pr-5 transition-colors duration-150 hover:bg-foreground/[0.025]"
                    >
                      <span className={cn('w-11 h-11 rounded-xl flex items-center justify-center text-white shadow-sm', TINTS[idx % TINTS.length])}>
                        <Icon className="w-5 h-5" />
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-2.5">
                          <span className="text-[17px] font-semibold tracking-[-0.02em] truncate">{project.title}</span>
                          {project.is_demo && (
                            <span className="chip shrink-0" title={tt(projectsT.demoHinweis)}>Demo</span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-[13px] text-muted-foreground truncate">
                          {[project.format ? formatName(project.format, tt) : null, project.genre,
                            project.length_minutes ? tt(projectsT.minuten).replace('{n}', String(project.length_minutes)) : null,
                            // Regie aus dem Stab, sonst die alte Spalte (AP ST3)
                            kopfText(project.koepfe?.regie) ? tt(projectsT.regieVon).replace('{name}', kopfText(project.koepfe?.regie)) : null]
                            .filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className={cn('col-start-2 sm:col-start-auto flex items-center gap-2 text-[13px]', meta.text)}>
                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', meta.dot)} />
                        {statusName(project.status, tt)}
                      </span>
                      {/* Hier stand eine zweite Demo-Plakette als eigenes Rasterelement:
                          Sie schob das Datum in die Pfeilspalte und den Pfeil in eine
                          neue Zeile. Die Plakette am Titel genügt. */}
                      {/* Der Zeitraum aus dem Drehplan, sonst der geplante (AP ST1).
                          Vorher die Spalten: SALZWIND bis 26.03.2027, der letzte
                          Drehtag der Haupteinheit ist der 30.03.2027. */}
                      <span className="hidden sm:block text-right text-[13px] text-muted-foreground tabular-nums">
                        {(() => {
                          const z = spannen(project.drehzeitraum)[0]
                          if (!z) return '-'
                          return <>{formatDate(z.von)}{z.bis !== z.von ? <><br />{formatDate(z.bis)}</> : null}</>
                        })()}
                      </span>
                      <ChevronRight className="hidden sm:block w-4 h-4 text-muted-foreground/50" />
                    </button>

                    {/*
                      Aktionen nur, wo sie auch erlaubt sind. Gemessen am
                      27.09.2026: ein Konto mit Lesezugriff bekam an einem
                      fremden Projekt Duplizieren, Archivieren und Loeschen
                      angeboten - jeder Klick wäre am Server gescheitert.
                      Löschen kann ohnehin nur die Eigentümerin.
                    */}
                    <div className="absolute right-0 top-6 sm:top-1/2 sm:-translate-y-1/2 sm:right-[170px] flex items-center gap-0.5 opacity-100 md:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150 bg-card/95 rounded-full">
                      {!showArchived && darfAendern(project) && (
                        <Button variant="ghost" size="icon" className="h-8 w-8" disabled={duplicateMutation.isPending}
                          onClick={() => duplicateMutation.mutate(project.id)} title={tt(projectsT.duplizieren)} aria-label={tt(projectsT.duplizieren)}>
                          <Copy className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      {darfAendern(project) && (
                        <Button variant="ghost" size="icon" className="h-8 w-8"
                          onClick={() => archiveMutation.mutate({ id: project.id, archived: !showArchived })}
                          title={showArchived ? tt(projectsT.restore) : tt(projectsT.archive)}
                          aria-label={showArchived ? tt(projectsT.restore) : tt(projectsT.archive)}>
                          {showArchived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                        </Button>
                      )}
                      {istEigentuemerin(project) && (
                        <Button variant="ghost" size="icon" className="h-8 w-8 hover:text-danger hover:bg-danger/[0.08]"
                          onClick={() => setZuLoeschen({ id: project.id, title: project.title })}
                          title={tt(projectsT.loeschen)} aria-label={tt(projectsT.loeschen)}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
            <p className="mt-3 px-4 text-[12px] text-muted-foreground tabular-nums">
              {projects.length === 1 ? tt(projectsT.anzahlEins) : tt(projectsT.anzahl).replace('{n}', String(projects.length))}
            </p>
          </>
        )}
      </div>

      <NewProjectDialog open={showNew} onClose={() => setShowNew(false)} />
      {/*
        Nur für ein Konto ohne Projekte - und nicht, solange das
        Willkommensfenster läuft. Vorher standen beide übereinander, und der
        Assistent erschien auch jemandem mit zwanzig Projekten, sobald er den
        Browser wechselte.
      */}
      {zeigeAssistent && <OnboardingWizard kontoId={user?.id} />}
    </div>
  )
}
