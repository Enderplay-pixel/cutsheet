import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { api } from '@/lib/api'
import { Label } from '@/components/ui/label'
import { formatCurrency, formatDate } from '@/lib/utils'
import { useT } from '@/lib/useT'
import { stammdatenT } from '@/lib/texte/Stammdaten'
import { finT, STAND_TEXT } from '@/lib/texte/Finanzierung'
import { FINANZIERUNGSART_TEXT, budgetT } from '@/lib/texte/Budget'
import { versicherungenT, artBeschriftung } from '@/lib/texte/Versicherungen'

/** Was `GET /projects/:id/absicherung` schickt (`absicherungLaden` im Server). */
type Absicherung = {
  herstellungskosten: { cents: number; kalkulation: string } | null
  finanzierung: { summe_cents: number; zugesagt_cents: number; luecke_cents: number | null } | null
  foerderer: Array<{ id: number; source: string; type: string; status: string; reference: string }>
  kennzeichen_fehlen: number
  versicherungen: Array<{ id: number; ins_type: string; provider: string; end_date: string | null }>
  versicherungshinweis: { code: 'keine' | 'endet'; datum: string } | null
}

const zeile = 'block rounded-md px-2 py-1.5 -mx-2 text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const warnung = 'flex items-start gap-1.5 text-amber-700 dark:text-amber-300'

/**
 * Geld und Absicherung (Plan "CutSheet Seitenaufbau - Stammdaten", E7, AP
 * ST7): Herstellungskosten, Finanzierung, Förderer und Versicherungen, nur
 * lesend, jede Zeile ein Link auf die Seite, die sie pflegt. Gemessen am
 * 05.12.2026: SALZWIND dreht ab dem 01.03.2027 ohne Versicherung, vier
 * zugesagte Förderungen ohne Kennzeichen - beides stand auf keiner Seite, die
 * man vor dem Dreh ohnehin öffnet.
 *
 * Die Seite bindet den Abschnitt nur ab Produktion ein; darunter fragt sie
 * gar nicht erst, damit keine 403 in der Konsole steht.
 */
export function AbsicherungFelder({ pid }: { pid: number }) {
  const tt = useT()
  const { data } = useQuery<Absicherung>({ queryKey: ['absicherung', pid], queryFn: () => api.projects.absicherung(pid) })
  if (!data) return null

  const budget = `/projects/${pid}/budget`
  const versicherungen = `/projects/${pid}/versicherungen`
  const f = data.finanzierung
  const hinweis = data.versicherungshinweis
  const kennzeichen = data.kennzeichen_fehlen

  return (
    <>
      <div className="col-span-2 sm:col-span-1">
        <Label className="text-xs text-muted-foreground">{tt(stammdatenT.herstellungskosten)}</Label>
        <Link to={budget} className={zeile}>
          {data.herstellungskosten ? (
            <>
              <span className="font-medium tabular-nums">{formatCurrency(data.herstellungskosten.cents)}</span>
              <span className="block text-xs text-muted-foreground">{tt(finT.ausKalkulation).replace('{name}', data.herstellungskosten.kalkulation)}</span>
            </>
          ) : <span className="text-muted-foreground">{tt(finT.ohneKalkulation)}</span>}
        </Link>
      </div>

      <div className="col-span-2 sm:col-span-1">
        <Label className="text-xs text-muted-foreground">{tt(stammdatenT.finanzierung)}</Label>
        <Link to={budget} className={zeile}>
          {f ? (
            <>
              <span className="font-medium tabular-nums">{formatCurrency(f.summe_cents)}</span>
              <span className="block text-xs text-muted-foreground">
                {tt(finT.zugesagt)} {formatCurrency(f.zugesagt_cents)}
                {f.luecke_cents !== null && f.luecke_cents > 0 && <> · {tt(finT.luecke)} {formatCurrency(f.luecke_cents)}</>}
              </span>
            </>
          ) : <span className="text-muted-foreground">{tt(budgetT.keineEintraege)}</span>}
        </Link>
      </div>

      {(data.foerderer.length > 0 || kennzeichen > 0) && (
        <div className="col-span-2">
          {kennzeichen > 0 && (
            <Link to={budget} className={`${zeile} ${warnung}`}>
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden />
              <span>{kennzeichen === 1 ? tt(stammdatenT.kennzeichenFehltEins) : tt(stammdatenT.kennzeichenFehlt).replace('{n}', String(kennzeichen))}</span>
            </Link>
          )}
          <ul>
            {data.foerderer.map((e) => {
              const art = FINANZIERUNGSART_TEXT[e.type] ? tt(FINANZIERUNGSART_TEXT[e.type]) : e.type
              return (
              <li key={e.id}>
                <Link to={budget} className={zeile}>
                  <span className="font-medium">{e.source || art}</span>
                  <span className="text-xs text-muted-foreground">
                    {e.source && <>{' · '}{art}</>}
                    {' · '}{STAND_TEXT[e.status] ? tt(STAND_TEXT[e.status]) : e.status}
                    {e.reference && <>{' · '}{tt(finT.aktenzeichen)}: {e.reference}</>}
                  </span>
                </Link>
              </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="col-span-2">
        <Label className="text-xs text-muted-foreground">{tt(versicherungenT.titel)}</Label>
        {hinweis && (
          <Link to={versicherungen} className={`${zeile} ${warnung}`}>
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden />
            <span>{tt(hinweis.code === 'keine' ? stammdatenT.keineVersicherung : stammdatenT.versicherungEndet).replace('{datum}', formatDate(hinweis.datum))}</span>
          </Link>
        )}
        {data.versicherungen.length > 0 ? (
          <ul>
            {data.versicherungen.map((v) => (
              <li key={v.id}>
                <Link to={versicherungen} className={zeile}>
                  <span className="font-medium">{artBeschriftung(v.ins_type, tt)}</span>
                  <span className="text-xs text-muted-foreground">
                    {v.provider && <>{' · '}{v.provider}</>}
                    {v.end_date && <>{' · '}{tt(versicherungenT.ende)} {formatDate(v.end_date)}</>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : !hinweis && (
          <Link to={versicherungen} className={zeile}><span className="text-muted-foreground">{tt(versicherungenT.leer)}</span></Link>
        )}
      </div>
    </>
  )
}
