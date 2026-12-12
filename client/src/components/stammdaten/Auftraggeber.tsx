import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/components/ui/use-toast'
import { useT } from '@/lib/useT'
import { FELD } from './Abschnitt'
import { stammdatenT } from '@/lib/texte/Stammdaten'
import { rechnungenT } from '@/lib/texte/Rechnungen'
import type { Firma } from './Produktionsfirma'

/** Der Auftraggeber, wie `GET /projects/:id` ihn schickt (`auftraggeberLaden`). */
export type Auftraggeber = { id: number; name: string }

/**
 * Auftraggeber bei Werbe- und Imagefilm (Plan "CutSheet Seitenaufbau -
 * Stammdaten", E6, AP ST6): gewählt aus den Kunden der verknüpften Firma,
 * ohne Firma der Hinweis, erst eine zu verknüpfen. Eine neue Rechnung zum
 * Projekt schlägt ihn vor (`auftraggeberNachProjekt`).
 */
export function AuftraggeberFeld({ pid, firma, auftraggeber, darf }: {
  pid: number
  firma: Firma | null
  auftraggeber: Auftraggeber | null
  darf: boolean
}) {
  const tt = useT()
  const qc = useQueryClient()
  const { toast } = useToast()
  // Die Kundenliste liest nur, wer zur Firma gehört (wie der Link zur Seite
  // Firma, AP ST5); dieselben Schlüssel wie Produktionsfirma und Rechnungen
  const { data: firmen = [] } = useQuery<any[]>({ queryKey: ['firmen'], queryFn: () => api.firmen.liste() })
  const eigene = !!firma && firmen.some((f) => Number(f.id) === firma.id)
  const { data: kunden = [] } = useQuery<any[]>({
    queryKey: ['kunden', firma?.id],
    queryFn: () => api.rechnungen.kunden(firma!.id),
    enabled: darf && eigene,
  })

  const setzen = useMutation({
    mutationFn: (clientId: number | null) => api.projects.auftraggeberSetzen(pid, clientId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['project', pid] })
      // Die Rechnung liest den Vorschlag aus der Projektliste
      qc.invalidateQueries({ queryKey: ['projects'] })
    },
    onError: (e: any) => toast({ title: tt(stammdatenT.speicherFehler), description: e?.message, variant: 'destructive' }),
  })

  const titel = tt(stammdatenT.auftraggeber)
  // Ein archivierter Kunde steht als eigene Zeile da, statt das Feld leer zu lassen
  const auswahl: Auftraggeber[] = auftraggeber && !kunden.some((k) => Number(k.id) === auftraggeber.id)
    ? [...kunden, auftraggeber] : kunden
  const waehlbar = darf && eigene && auswahl.length > 0

  return (
    <div className="sm:col-span-2">
      <Label className="text-xs text-muted-foreground">{titel}</Label>
      <div className="mt-1">
        {waehlbar ? (
          <Select value={auftraggeber ? String(auftraggeber.id) : ''} disabled={setzen.isPending}
            onValueChange={(v) => setzen.mutate(v === 'keiner' ? null : Number(v))}>
            <SelectTrigger className={`${FELD} w-full sm:w-72`} aria-label={titel}>
              <SelectValue placeholder={tt(rechnungenT.waehlen)} />
            </SelectTrigger>
            <SelectContent>
              {auftraggeber && <SelectItem value="keiner">{tt(rechnungenT.keiner)}</SelectItem>}
              {auswahl.map((k) => <SelectItem key={k.id} value={String(k.id)}>{k.name}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : auftraggeber ? (
          <p className="text-sm font-medium">{auftraggeber.name}</p>
        ) : darf && !firma ? (
          <p className="text-[11px] text-muted-foreground">{tt(stammdatenT.erstFirma)}</p>
        ) : (
          <p className="text-sm text-muted-foreground">-</p>
        )}
      </div>
    </div>
  )
}
