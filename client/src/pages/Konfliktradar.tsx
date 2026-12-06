import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { AlertTriangle, CheckCircle, AlertCircle, ArrowRight, RefreshCw, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/useT'
import { useProjectStore } from '@/store/useProjectStore'
import type { Lang } from '@/lib/i18n'
import { konfliktradarT as T } from '@/lib/texte/Konfliktradar'
import { konfliktText } from '@/lib/texte/Konflikte'

const SEV_CONFIG = {
  error:   { label: T.fehler, mehr: T.fehlerMehr,   icon: AlertCircle,  color: 'text-red-400',    bg: 'bg-red-500/5 border-red-500/20',    dot: 'bg-red-400' },
  warning: { label: T.warnung, mehr: T.warnungMehr,  icon: AlertTriangle, color: 'text-warning',    bg: 'bg-warning/5 border-warning/20',     dot: 'bg-warning' },
  info:    { label: T.hinweis, mehr: T.hinweisMehr,  icon: AlertCircle,  color: 'text-blue-400',   bg: 'bg-blue-500/5 border-blue-500/20',  dot: 'bg-blue-400' },
} as const

type Severity = keyof typeof SEV_CONFIG
const RANG: Record<string, number> = { error: 0, warning: 1, info: 2 }

/** Nach Schwere, dann nach Datum; ohne Datum zuletzt (AP DA3). */
const reihenfolge = (x: any, y: any) =>
  (RANG[x.severity] ?? 3) - (RANG[y.severity] ?? 3)
  || (x.datum ? 0 : 1) - (y.datum ? 0 : 1)
  || String(x.datum ?? '').localeCompare(String(y.datum ?? ''))

/**
 * Überschneidungen und Nicht verfügbar getrennt (AP D7, R3): Das eine löst
 * man durch Verschieben, das andere durch Klären - je mit eigenem Zähler.
 */
const GRUPPEN = [
  { id: 'ueberschneidung', titel: T.ueberschneidung, hilfe: T.ueberschneidungHilfe, immer: true },
  { id: 'nicht_verfuegbar', titel: T.nichtVerfuegbar, hilfe: T.nichtVerfuegbarHilfe, immer: true },
  { id: 'weitere', titel: T.weitere, hilfe: null, immer: false },
] as const

export function Component() {
  const { projectId } = useParams()
  const pid = Number(projectId)
  const navigate = useNavigate()
  const tt = useT()
  const lang = useProjectStore(s => s.language) as Lang

  const { data: conflicts, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['conflicts', pid],
    queryFn: () => api.conflicts(pid),
    refetchInterval: 30_000, // auto-refresh every 30s
  })

  // Meldungen zu Tagen vor heute zählen nicht mit (Entscheidung E6) und
  // stehen zugeklappt unter "Vergangen"
  const aktuell = (conflicts || []).filter((c: any) => !c.vergangen)
  const vergangen = (conflicts || []).filter((c: any) => c.vergangen).sort(reihenfolge)

  const errors   = aktuell.filter((c: any) => c.severity === 'error')
  const warnings = aktuell.filter((c: any) => c.severity === 'warning')
  const infos    = aktuell.filter((c: any) => c.severity === 'info')

  const gruppen = GRUPPEN.map(g => ({
    ...g,
    meldungen: aktuell
      .filter((c: any) => (c.gruppe ?? 'weitere') === g.id)
      .sort(reihenfolge),
  })).filter(g => g.immer || g.meldungen.length > 0)

  const zeile = (conflict: any, i: number) => {
    const cfg = SEV_CONFIG[conflict.severity as Severity] ?? SEV_CONFIG.info
    const text = konfliktText(conflict, lang)
    return (
      <li key={i} className={cn('flex items-start gap-3 p-4 rounded-xl border', cfg.bg)}>
        <span className={cn('w-1.5 h-1.5 rounded-full mt-1.5 shrink-0', cfg.dot)} />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium leading-snug">{text.titel}</p>
          {text.detail && (
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{text.detail}</p>
          )}
          <p className="text-[11px] uppercase tracking-wide mt-1.5">
            <span className={cfg.color}>{tt(cfg.label)}</span>
            <span className="text-muted-foreground/60"> · {text.kategorie}</span>
          </p>
        </div>
        {conflict.link && (
          <Button variant="ghost" size="sm"
            data-einfuehrung="sprung"
            aria-label={`${tt(T.oeffnen)}: ${text.titel}`}
            className={cn('shrink-0 h-7 text-xs gap-1', cfg.color)}
            onClick={() => navigate(`/projects/${pid}/${conflict.link}`)}>
            {tt(T.oeffnen)} <ArrowRight className="w-3 h-3" />
          </Button>
        )}
      </li>
    )
  }

  return (
    <div className="px-5 py-6 sm:p-7 max-w-3xl mx-auto animate-fade-up">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-7">
        <div>
          <h1 className="font-display text-[28px] sm:text-[34px]">{tt(T.titel)}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">{tt(T.untertitel)}</p>
        </div>
        <Button variant="outline" size="sm" data-einfuehrung="aktualisieren" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={cn('w-3.5 h-3.5 mr-1.5', isFetching && 'animate-spin')} />
          {tt(T.neuPruefen)}
        </Button>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-3 gap-3 mb-7">
        {[
          { sev: 'error' as Severity,   count: errors.length },
          { sev: 'warning' as Severity, count: warnings.length },
          { sev: 'info' as Severity,    count: infos.length },
        ].map(({ sev, count }) => {
          const cfg = SEV_CONFIG[sev]
          return (
            <div key={sev} className={cn(
              'rounded-xl border p-4 flex items-center gap-3',
              count > 0 ? cfg.bg : 'bg-card border-border/60'
            )}>
              <cfg.icon className={cn('w-5 h-5', count > 0 ? cfg.color : 'text-muted-foreground/40')} />
              <div>
                <div className={cn('text-2xl font-bold tabular-nums', count > 0 ? cfg.color : 'text-muted-foreground')}>
                  {count}
                </div>
                <div className="text-xs text-muted-foreground">{tt(count !== 1 ? cfg.mehr : cfg.label)}</div>
              </div>
            </div>
          )
        })}
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[1,2,3].map(i => <Skeleton key={i} className="h-16 rounded-xl" />)}
        </div>
      ) : aktuell.length === 0 ? (
        <div className="flex flex-col items-center py-20 text-center">
          <div className="w-16 h-16 rounded-full bg-green-500/10 flex items-center justify-center mb-4">
            <CheckCircle className="w-8 h-8 text-green-400" />
          </div>
          <h2 className="text-lg font-semibold text-foreground">{tt(T.allesOk)}</h2>
          <p className="text-sm text-muted-foreground mt-1">{tt(T.keineKonflikte)}</p>
        </div>
      ) : (
        <div data-einfuehrung="liste" className="space-y-7">
          {gruppen.map(g => (
            <section key={g.id} aria-labelledby={`radar-${g.id}`} data-einfuehrung={g.id}>
              <div className="flex items-baseline gap-2 mb-1">
                <h2 id={`radar-${g.id}`} className="text-sm font-semibold">{tt(g.titel)}</h2>
                <span className="text-sm tabular-nums text-muted-foreground">{g.meldungen.length}</span>
              </div>
              {g.hilfe && <p className="text-xs text-muted-foreground mb-3">{tt(g.hilfe)}</p>}
              {g.meldungen.length === 0 && <p className="text-sm text-muted-foreground">{tt(T.nichts)}</p>}
              <ul className={cn('space-y-2', !g.hilfe && 'mt-3')}>
                {g.meldungen.map(zeile)}
              </ul>
            </section>
          ))}
        </div>
      )}

      {!isLoading && vergangen.length > 0 && (
        <details data-einfuehrung="vergangen" className="group mt-7">
          <summary className="flex items-center gap-1.5 cursor-pointer list-none text-sm font-semibold rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            {tt(T.vergangen).replace('{n}', String(vergangen.length))}
          </summary>
          <p className="text-xs text-muted-foreground mt-1 mb-3">{tt(T.vergangenHilfe)}</p>
          <ul className="space-y-2">
            {vergangen.map(zeile)}
          </ul>
        </details>
      )}
    </div>
  )
}
