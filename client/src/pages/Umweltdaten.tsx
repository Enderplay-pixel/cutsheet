import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { PageHeader } from '@/components/layout/PageHeader'
import { ArrowRight, Download, Info } from 'lucide-react'
import { useT, useGebietsschema } from '@/lib/useT'
import { useDownload } from '@/lib/useDownload'
import { umweltT as T, bereichT, einheitT, einheitEinsT, verkehrsmittelT, stromquelleT, angabeT, quelleT } from '@/lib/texte/Umweltdaten'

/**
 * Umweltdaten (Plan Kino-Ausbau, AP E9): die Tätigkeitsdaten für einen
 * CO2-Rechner, gerechnet auf dem Server (lib/umweltdaten.ts).
 */
export function Component() {
  const { projectId } = useParams()
  const pid = Number(projectId)
  const tt = useT()
  const gs = useGebietsschema()
  const download = useDownload()
  const [pdfLaeuft, setPdfLaeuft] = useState(false)

  const { data, isLoading } = useQuery<any>({
    queryKey: ['umweltdaten', pid],
    queryFn: () => api.umweltdaten.get(pid),
  })

  const angabe = (z: any): string => {
    if (z.schluessel === 'pkm') return verkehrsmittelT[z.zusatz] ? tt(verkehrsmittelT[z.zusatz]) : z.angabe
    if (z.schluessel === 'menge') return tt(stromquelleT[z.zusatz] ?? angabeT.ohne_quelle)
    return angabeT[z.schluessel] ? tt(angabeT[z.schluessel]) : z.zusatz ?? z.angabe
  }

  const einheit = (z: any): string => {
    const t = (z.wert === 1 ? einheitEinsT[z.einheit] : undefined) ?? einheitT[z.einheit]
    return t ? tt(t) : z.einheit
  }

  return (
    <div className="px-5 py-6 sm:p-6 max-w-5xl mx-auto space-y-4">
      <PageHeader
        title={tt(T.titel)}
        subtitle={tt(T.untertitel)}
        actions={
          <div data-einfuehrung="ausgabe" className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => download(api.umweltdaten.csv(pid), 'umweltdaten.csv')}>
              <Download className="w-4 h-4 mr-1.5" />{tt(T.csv)}
            </Button>
            <Button variant="outline" size="sm" disabled={pdfLaeuft}
              onClick={async () => { setPdfLaeuft(true); try { await download(api.umweltdaten.pdf(pid), 'umweltdaten.pdf') } finally { setPdfLaeuft(false) } }}>
              <Download className="w-4 h-4 mr-1.5" />PDF
            </Button>
          </div>
        }
      />

      <p data-einfuehrung="hinweis" className="text-xs text-muted-foreground flex items-start gap-2 rounded-lg bg-muted/40 p-3">
        <Info className="w-4 h-4 shrink-0" aria-hidden />
        <span>
          {tt(T.hinweis)}
          {data && <span className="block mt-1">{tt(T.stand).replace('{datum}', new Date(`${data.stand}T12:00:00`).toLocaleDateString(gs))}</span>}
        </span>
      </p>

      {isLoading || !data ? (
        <div className="space-y-3">{[1, 2, 3].map(i => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>
      ) : (
        <div data-einfuehrung="tabelle" className="space-y-6">
          {data.abschnitte.map((a: any) => {
            const b = bereichT[a.bereich]
            return (
              <section key={a.bereich} aria-labelledby={`umwelt-${a.bereich}`} data-einfuehrung={a.bereich}>
                <h2 id={`umwelt-${a.bereich}`} className="text-sm font-semibold mb-2">{tt(b.titel)}</h2>
                {a.zeilen.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {tt(T.nichts)}{' '}
                    <Link to={`/projects/${pid}/${b.seite}`} className="text-primary hover:underline">{tt(b.fehlt)}</Link>
                  </p>
                ) : (
                  <div className="rounded-xl border border-border/60 bg-card overflow-x-auto">
                    <table className="w-full text-sm min-w-[560px]">
                      <thead>
                        <tr className="border-b border-border/60 text-xs text-muted-foreground">
                          <th scope="col" className="text-left font-medium px-4 py-2 w-[30%]">{tt(T.angabe)}</th>
                          <th scope="col" className="text-right font-medium px-4 py-2 w-[18%]">{tt(T.wert)}</th>
                          <th scope="col" className="text-left font-medium px-4 py-2">{tt(T.quelle)}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {a.zeilen.map((z: any, i: number) => (
                          <tr key={i} className={z.schluessel === 'summe' ? 'font-medium' : ''}>
                            <th scope="row" className="text-left font-normal px-4 py-2">{angabe(z)}</th>
                            <td className="text-right px-4 py-2 tabular-nums whitespace-nowrap">
                              {z.wert.toLocaleString(gs, { maximumFractionDigits: 2 })} {einheit(z)}
                            </td>
                            <td className="px-4 py-2 text-xs text-muted-foreground">
                              <Link to={`/projects/${pid}/${z.seite}`} className="inline-flex items-baseline gap-1 hover:text-foreground hover:underline">
                                {quelleT[z.schluessel] ? tt(quelleT[z.schluessel]) : z.quelle}
                                <ArrowRight className="w-3 h-3 self-center shrink-0" aria-hidden />
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
