/**
 * Agentur einer Person (Plan Kino-Ausbau, AP D6): Auswahl aus dem Adressbuch
 * der Firma mit "neu anlegen". Name und Kontakt folgen der Agentur.
 *
 * Ohne Firma, oder für Leute, die das Adressbuch der Firma nicht sehen
 * dürfen, bleibt es ein Textfeld; heißt der Text wie eine Agentur der Firma,
 * verknüpft ihn der Server (server/src/lib/agentur.ts).
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/useT'
import { agenturT } from '@/lib/texte/AgenturAuswahl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/use-toast'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type Agenturwert = { agency: string; agency_id?: number | null }

export function AgenturAuswahl({ pid, wert, onWahl, name, className, mitKontakt }: {
  pid: number
  wert: { agency?: string | null; agency_id?: number | null }
  onWahl: (wert: Agenturwert) => void
  /** Name für Vorleseprogramme */
  name: string
  className?: string
  mitKontakt?: boolean
}) {
  const tt = useT()
  const qc = useQueryClient()
  const { toast } = useToast()
  const [neu, setNeu] = useState<string | null>(null)
  const { data: projekt } = useQuery({ queryKey: ['project', pid], queryFn: () => api.projects.get(pid) })
  const firmaId = projekt?.company_id ?? null
  const { data: agenturen, isError } = useQuery({
    queryKey: ['agenturen', firmaId],
    queryFn: () => api.agenturen.liste(firmaId!),
    enabled: !!firmaId,
    retry: false,
  })

  const anlegen = useMutation({
    mutationFn: () => api.agenturen.anlegen(firmaId!, { name: (neu ?? '').trim() }),
    onSuccess: (a: any) => {
      qc.invalidateQueries({ queryKey: ['agenturen', firmaId] })
      setNeu(null)
      onWahl({ agency: a.name, agency_id: a.id })
      toast({ title: tt(agenturT.angelegt) })
    },
    onError: (f: any) => toast({ title: tt(agenturT.fehler), description: f.message, variant: 'destructive' }),
  })

  const text = wert.agency || ''
  if (!firmaId || isError) {
    return <Input aria-label={name} value={text} onChange={e => onWahl({ agency: e.target.value, agency_id: undefined })} className={className} />
  }
  if (neu !== null) {
    return (
      <div className="flex items-center gap-1.5">
        <Input autoFocus value={neu} onChange={e => setNeu(e.target.value)} maxLength={200}
          onKeyDown={e => {
            if (e.key === 'Enter' && neu.trim() && !anlegen.isPending) { e.preventDefault(); anlegen.mutate() }
            if (e.key === 'Escape') { e.stopPropagation(); setNeu(null) }
          }}
          aria-label={tt(agenturT.neuName)} placeholder={tt(agenturT.neuName)} className={className} />
        <Button type="button" size="sm" className="h-7 mt-1 px-2 text-xs" disabled={!neu.trim() || anlegen.isPending} onClick={() => anlegen.mutate()}>{tt(agenturT.anlegen)}</Button>
        <Button type="button" size="sm" variant="ghost" className="h-7 mt-1 px-2 text-xs" onClick={() => setNeu(null)}>{tt(agenturT.abbrechen)}</Button>
      </div>
    )
  }

  const liste: any[] = agenturen ?? []
  const gewaehlt = liste.find(a => a.id === wert.agency_id)
  return (
    <div>
      <Select value={gewaehlt ? String(gewaehlt.id) : text ? '__text__' : '__keine__'}
        onValueChange={v => {
          if (v === '__neu__') setNeu(gewaehlt ? '' : text)
          else if (v === '__keine__') onWahl({ agency: '', agency_id: null })
          else if (v !== '__text__') {
            const a = liste.find(x => String(x.id) === v)
            if (a) onWahl({ agency: a.name, agency_id: a.id })
          }
        }}>
        <SelectTrigger aria-label={name} className={className}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="__keine__" className="text-xs">{tt(agenturT.keine)}</SelectItem>
          {text && !gewaehlt && <SelectItem value="__text__" className="text-xs">{tt(agenturT.nurText).replace('{name}', text)}</SelectItem>}
          {liste.map(a => <SelectItem key={a.id} value={String(a.id)} className="text-xs">{a.name || '-'}</SelectItem>)}
          <SelectItem value="__neu__" className="text-xs">{tt(agenturT.neu)}</SelectItem>
        </SelectContent>
      </Select>
      {mitKontakt && gewaehlt && (
        <p className={cn('text-[11px] text-muted-foreground mt-1 break-words')}>
          {[gewaehlt.contact_name, gewaehlt.email, gewaehlt.phone].filter(Boolean).join(' · ') || tt(agenturT.ohneKontakt)}
        </p>
      )}
    </div>
  )
}
