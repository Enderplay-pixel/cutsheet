/**
 * Rahmen einer Kachel des Dashboards (Plan "CutSheet Seitenaufbau -
 * Dashboard", Abschnitt "Die Kacheln"): Überschrift 17 Pixel, rechts eine
 * Zahl oder ein Knopf, darunter der Inhalt. Lädt die Kachel nicht, sagt sie
 * das und bietet "Nochmal" - die anderen bleiben stehen.
 *
 * Kein `lift` und kein Drückeffekt auf der Fläche: Sie trägt eigene Knöpfe
 * (Falle 2 im Kino-Ausbau).
 */
import type { ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn, formatTime } from '@/lib/utils'
import { useT, aktuellesGebietsschema } from '@/lib/useT'
import { dashboardT } from '@/lib/texte/Dashboard'

export function Kachel({ id, titel, rechts, fehler, onNochmal, children, className }: {
  id: string
  titel: ReactNode
  rechts?: ReactNode
  /** Der Block kam als `{ fehler: true }` oder die ganze Abfrage scheiterte */
  fehler?: boolean
  onNochmal?: () => void
  children?: ReactNode
  className?: string
}) {
  const tt = useT()
  return (
    <section
      data-einfuehrung={id}
      aria-labelledby={`kachel-${id}`}
      className={cn('min-w-0 rounded-2xl border border-border/60 bg-card p-5 sm:p-6 shadow-sm', className)}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={`kachel-${id}`} className="text-[17px] font-semibold tracking-[-0.02em] min-w-0">{titel}</h2>
        {!fehler && rechts}
      </div>
      {fehler ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2" role="status">
          <p className="text-[14px] text-muted-foreground">{tt(dashboardT.laedtNicht)}</p>
          {onNochmal && (
            <Button variant="outline" size="sm" className="h-11 sm:h-8" onClick={onNochmal}>
              <RotateCcw className="w-3.5 h-3.5" aria-hidden />
              {tt(dashboardT.nochmal)}
            </Button>
          )}
        </div>
      ) : children}
    </section>
  )
}

/** Platzhalter, solange die erste Antwort fehlt */
export function KachelLaedt({ zeilen = 4 }: { zeilen?: number }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-5 sm:p-6 shadow-sm space-y-3" aria-hidden>
      <Skeleton className="h-4 w-32" />
      {Array.from({ length: zeilen }, (_, i) => <Skeleton key={i} className="h-3.5 w-full" />)}
    </div>
  )
}

/** Ein Block der Antwort: null = gibt es nicht, { fehler: true } = gescheitert */
export const gescheitert = (block: unknown) => !!block && typeof block === 'object' && (block as any).fehler === true

/** Uhrzeit aus Minuten seit Mitternacht (Dispo) oder als Text, wie sie kommt */
export function uhrzeit(wert: unknown): string | null {
  if (wert === null || wert === undefined || wert === '') return null
  return typeof wert === 'number' ? formatTime(wert) : String(wert)
}

/** "Mo., 30.11." in der Sprache der Oberfläche */
export function kurzDatum(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split('-').map(Number)
  return new Date(j, m - 1, t).toLocaleDateString(aktuellesGebietsschema(), { weekday: 'short', day: '2-digit', month: '2-digit' })
}

/** "30.11.2026" */
export function datumText(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split('-').map(Number)
  return new Date(j, m - 1, t).toLocaleDateString(aktuellesGebietsschema(), { day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** Ganze Tage von `heute` bis `iso`, beide als Kalenderdatum */
export function tageBis(heute: string, iso: string): number {
  const ab = (s: string) => { const [j, m, t] = s.slice(0, 10).split('-').map(Number); return Date.UTC(j, m - 1, t) }
  return Math.round((ab(iso) - ab(heute)) / 86_400_000)
}

/** Kleiner Punkt vor einer Zeile; die Farbe steht nie allein (Plan, Q1) */
export function Zeichen({ stufe }: { stufe: 'sofort' | 'bald' | 'fern' }) {
  return (
    <span
      aria-hidden
      className={cn('mt-[7px] w-1.5 h-1.5 shrink-0 rounded-full',
        stufe === 'sofort' ? 'bg-danger' : stufe === 'bald' ? 'bg-warning' : 'bg-muted-foreground/50')}
    />
  )
}
