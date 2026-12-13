import { useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Rss } from 'lucide-react'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/use-toast'
import { useT, useGebietsschema } from '@/lib/useT'
import { terminkalenderT as T } from '@/lib/texte/Terminkalender'

/**
 * Kalender-Abo mit eigener Adresse (Aufgaben-Plan AU4b, Florian 13.12.2026).
 *
 * Die Adresse steht nur direkt nach dem Erzeugen hier: der Server speichert
 * danach nur ihren Hash und kann sie nicht noch einmal nennen. Wer sie
 * verloren hat, erneuert den Link; die alte Adresse gilt dann sofort nicht mehr.
 */
export function KalenderAbo({ projectId }: { projectId: number }) {
  const tt = useT()
  const gebietsschema = useGebietsschema()
  const { toast } = useToast()
  const qc = useQueryClient()
  const [offen, setOffen] = useState(false)
  const [adresse, setAdresse] = useState<string | null>(null)
  const [kopiert, setKopiert] = useState(false)
  const feld = useRef<HTMLInputElement>(null)
  const schluessel = ['kalender-abo', projectId]

  const { data: stand } = useQuery({ queryKey: schluessel, queryFn: () => api.ical.abo(projectId), enabled: offen })
  const fehler = (f: any) => toast({ title: tt(T.fehler), description: f.message, variant: 'destructive' })
  const anlegen = useMutation({
    mutationFn: () => api.ical.aboAnlegen(projectId),
    onSuccess: (neu) => {
      setAdresse(`${window.location.origin}${neu.pfad}`)
      setKopiert(false)
      qc.setQueryData(schluessel, { aktiv: true, angelegt_am: neu.angelegt_am })
    },
    onError: fehler,
  })
  const beenden = useMutation({
    mutationFn: () => api.ical.aboBeenden(projectId),
    onSuccess: () => {
      setAdresse(null)
      qc.setQueryData(schluessel, { aktiv: false, angelegt_am: null })
    },
    onError: fehler,
  })
  const beschaeftigt = anlegen.isPending || beenden.isPending

  // Ohne Erlaubnis für die Zwischenablage (gemessen im Vorschaufenster,
  // 13.12.2026) kam die englische Meldung des Browsers. Jetzt ein eigener Satz,
  // und die Adresse steht markiert im Feld zum Kopieren von Hand.
  const kopieren = () => {
    if (!adresse) return
    navigator.clipboard.writeText(adresse).then(() => setKopiert(true), () => {
      feld.current?.focus()
      feld.current?.select()
      toast({ title: tt(T.kopierenFehler), variant: 'destructive' })
    })
  }
  const schliessen = (auf: boolean) => {
    setOffen(auf)
    if (!auf) { setAdresse(null); setKopiert(false) }
  }
  const seit = stand?.angelegt_am
    ? new Date(stand.angelegt_am).toLocaleDateString(gebietsschema, { day: '2-digit', month: '2-digit', year: 'numeric' })
    : ''

  return (
    <>
      <Button size="sm" variant="outline" title={tt(T.aboKnopfTitel)} onClick={() => setOffen(true)}>
        <Rss className="w-4 h-4 mr-2" />{tt(T.aboKnopf)}
      </Button>
      <Dialog open={offen} onOpenChange={schliessen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{tt(T.aboTitel)}</DialogTitle>
            <DialogDescription>{tt(T.aboText)}</DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium">{tt(T.aboWarnung)}</p>

          {adresse ? (
            <div className="space-y-2">
              <Label htmlFor="kalender-abo-adresse">{tt(T.aboAdresse)}</Label>
              <div className="flex gap-2">
                <Input id="kalender-abo-adresse" ref={feld} readOnly value={adresse} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
                <Button type="button" variant="outline" onClick={kopieren} className="shrink-0">
                  {kopiert ? <Check className="w-4 h-4 mr-2" /> : <Copy className="w-4 h-4 mr-2" />}
                  {tt(kopiert ? T.kopiert : T.kopieren)}
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">{tt(T.aboEinmal)}</p>
            </div>
          ) : stand?.aktiv ? (
            <p className="text-sm text-muted-foreground">{tt(T.aboAktivSeit).replace('{datum}', seit)}</p>
          ) : null}

          {stand?.aktiv && <p className="text-sm text-muted-foreground">{tt(T.aboUngueltig)}</p>}

          {stand && (
            <DialogFooter className="gap-2 sm:gap-0">
              {stand.aktiv ? (
                <>
                  <Button variant="outline" disabled={beschaeftigt} onClick={() => beenden.mutate()}>{tt(T.aboBeenden)}</Button>
                  <Button disabled={beschaeftigt} onClick={() => anlegen.mutate()}>{tt(T.aboErneuern)}</Button>
                </>
              ) : (
                <Button disabled={beschaeftigt} onClick={() => anlegen.mutate()}>{tt(T.aboErzeugen)}</Button>
              )}
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
