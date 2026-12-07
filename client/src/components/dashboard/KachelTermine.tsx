/**
 * Kachel 9 "Termine" (Plan "CutSheet Seitenaufbau - Dashboard"): Termine aus
 * dem Kalender von heute bis 14 Tage, ohne Drehtage und Sperrtage (die stehen
 * im Plan und im Radar), höchstens fünf, mit ihren Personen. Die Auswahl
 * rechnet der Server.
 */
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/useT'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { Kachel, datumText, gescheitert, kurzDatum } from './Kachel'

type Termin = { id: number; titel: string; typ: string; von: string; bis: string | null; ganztags: boolean; personen: string[] }
type Termine = { bis: string; termine: Termin[] }
export type TermineDaten = Termine | { fehler: true }

export function KachelTermine({ termine, pid, darfSchreiben, fehler, onNochmal }: {
  termine: TermineDaten
  pid: number
  darfSchreiben: boolean
  fehler: boolean
  onNochmal: () => void
}) {
  const tt = useT()
  const kaputt = fehler || gescheitert(termine)
  if (kaputt) return <Kachel id="termine" titel={tt(dashboardT.termine)} fehler onNochmal={onNochmal} />
  const t = termine as Termine
  const kalender = `/projects/${pid}/kalender`

  return (
    <Kachel id="termine" titel={tt(dashboardT.termine)}>
      {t.termine.length === 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-[14px] text-muted-foreground">{fuellen(tt(dashboardT.keineTermine), { datum: datumText(t.bis) })}</p>
          {darfSchreiben && (
            <Button variant="outline" size="sm" className="h-11 sm:h-8" asChild>
              <Link to={kalender}>{tt(dashboardT.terminAnlegen)}</Link>
            </Button>
          )}
        </div>
      ) : (
        <ul className="mt-2">
          {t.termine.map(e => {
            // Uhrzeit nur, wenn der Termin eine hat ("2026-12-08T10:00")
            const zeit = !e.ganztags && e.von.length > 10 ? e.von.slice(11, 16) : ''
            const mehrtaegig = e.bis && e.bis.slice(0, 10) > e.von.slice(0, 10)
            return (
              <li key={e.id}>
                <Link to={kalender} className="block py-1.5 sm:py-1 min-h-11 sm:min-h-0 text-[14px] leading-snug hover:bg-foreground/[0.025] rounded-md -mx-1.5 px-1.5">
                  <span className="flex items-baseline gap-3">
                    <span className="flex-1 min-w-0">{e.titel}</span>
                    <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
                      {kurzDatum(e.von)}{mehrtaegig ? ` - ${kurzDatum(e.bis!)}` : ''}{zeit ? ` ${zeit}` : ''}
                    </span>
                  </span>
                  {e.personen.length > 0 && <span className="block text-[13px] text-muted-foreground">{e.personen.join(', ')}</span>}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Kachel>
  )
}
