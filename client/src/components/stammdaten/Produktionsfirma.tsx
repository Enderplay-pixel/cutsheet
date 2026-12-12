import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/components/ui/use-toast'
import { useT } from '@/lib/useT'
import { projectsT } from '@/lib/i18n'
import { FELD, TIPP } from './Abschnitt'
import { stammdatenT } from '@/lib/texte/Stammdaten'

/** Die verknüpfte Firma, wie `GET /projects/:id` sie schickt (`firmaLaden`). */
export type Firma = { id: number; name: string; firmierung: string; ort: string }

/**
 * Produktionsfirma (Plan "CutSheet Seitenaufbau - Stammdaten", E9, AP ST5):
 * die verknüpfte Firma mit Firmierung und Sitz, gewählt aus den Firmen des
 * Kontos; der Freitext nur ohne Verknüpfung. Gemessen am 05.12.2026: SALZWIND
 * war mit "Nordlicht Film" verknüpft, die Seite zeigte nur das leere
 * Freitextfeld, und zuordnen ging nur auf der Seite Firma.
 */
export function ProduktionsfirmaFeld({ pid, firma, darf, freitext, onFreitext }: {
  pid: number
  firma: Firma | null
  darf: boolean
  freitext: string
  onFreitext: (wert: string) => void
}) {
  const tt = useT()
  const qc = useQueryClient()
  const { toast } = useToast()
  // Dieselbe Liste wie beim Anlegen eines Projekts (ProjectList.tsx). Auch
  // ohne Schreibrecht: Der Link zur Seite Firma steht nur bei einer eigenen
  // Firma, sonst endete er in "Kein Zugriff auf diese Firma".
  const { data: firmen = [] } = useQuery<any[]>({ queryKey: ['firmen'], queryFn: () => api.firmen.liste() })

  const setzen = useMutation({
    mutationFn: (companyId: number | null) => api.projects.firmaSetzen(pid, companyId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['project', pid] })
      qc.invalidateQueries({ queryKey: ['projects'] })
      // Die Seite Firma zählt ihre Projekte
      qc.invalidateQueries({ queryKey: ['firmen'] })
    },
    onError: (e: any) => toast({ title: tt(stammdatenT.speicherFehler), description: e?.message, variant: 'destructive' }),
  })

  const titel = tt(stammdatenT.produktionsfirma)
  const eigene = !!firma && firmen.some((f) => Number(f.id) === firma.id)
  // Eine verknüpfte Firma, zu der das Konto nicht gehört, steht als eigene
  // Zeile in der Auswahl, statt das Feld leer zu lassen (wie ein Format
  // außerhalb der Liste, AP ST4)
  const auswahl: Array<{ id: number; name: string }> = firma && !eigene ? [...firmen, { id: firma.id, name: firma.name }] : firmen
  const anzeige = firma ? (firma.firmierung || firma.name) : ''

  return (
    <div className="sm:col-span-2">
      <Label className="text-xs text-muted-foreground">{titel}</Label>
      <div className="mt-1 space-y-2">
        {firma ? (
          <div className="text-sm">
            {eigene
              ? <Link to={`/firma/${firma.id}`} className={`${TIPP} font-medium underline-offset-2 hover:underline`}>{anzeige}</Link>
              : <span className="font-medium">{anzeige}</span>}
            {firma.ort && <p className="text-xs text-muted-foreground">{tt(stammdatenT.firmaSitz).replace('{ort}', firma.ort)}</p>}
          </div>
        ) : (
          <Input disabled={!darf} value={freitext} onChange={(e) => onFreitext(e.target.value)}
            aria-label={titel} placeholder={tt(stammdatenT.phFirma)} className={FELD} />
        )}
        {darf && auswahl.length > 0 && (
          <Select value={firma ? String(firma.id) : ''} disabled={setzen.isPending}
            onValueChange={(v) => setzen.mutate(v === 'keine' ? null : Number(v))}>
            <SelectTrigger className={`${FELD} w-full sm:w-72`} aria-label={`${titel}: ${tt(stammdatenT.firmaVerknuepfen)}`}>
              <SelectValue placeholder={tt(stammdatenT.firmaVerknuepfen)} />
            </SelectTrigger>
            <SelectContent>
              {firma && <SelectItem value="keine">{tt(projectsT.ohneFirma)}</SelectItem>}
              {auswahl.map((f) => <SelectItem key={f.id} value={String(f.id)}>{f.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>
    </div>
  )
}
