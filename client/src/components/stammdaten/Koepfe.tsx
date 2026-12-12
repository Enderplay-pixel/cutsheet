import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { api } from '@/lib/api'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/components/ui/use-toast'
import { useT } from '@/lib/useT'
import { FELD, TIPP } from './Abschnitt'
import { stammdatenT } from '@/lib/texte/Stammdaten'
import { GRUPPEN, type Gruppe, type Koepfe } from '@/lib/koepfe'

/** Rolle und Abteilung, die "Neu im Stab anlegen" und "Aus dem Stab wählen" setzen (Plan, AP ST3). */
const NEU: Record<Gruppe, { role: string; department: string }> = {
  regie: { role: 'Regie', department: 'Regie' },
  drehbuch: { role: 'Drehbuch', department: 'Regie' },
  produktion: { role: 'Produzent', department: 'Produktion' },
  bildgestaltung: { role: 'Bildgestaltung', department: 'Kamera' },
}

/** Die alte Spalte, die "In den Stab übernehmen" leert. Das Drehbuch hat keine (R-9). */
const SPALTE: Record<Gruppe, 'director' | 'producer' | 'dop' | null> = {
  regie: 'director', drehbuch: null, produktion: 'producer', bildgestaltung: 'dop',
}

/**
 * Regie, Drehbuch, Produktion und Bildgestaltung aus dem Stab (Plan "CutSheet
 * Seitenaufbau - Stammdaten", E1, AP ST3). Vorher drei Freitextfelder neben
 * dem Stab, ohne Verbindung; die Regie stand als Autorin im Drehbuch-Export
 * (gemessen am 05.12.2026 an SALZWIND). Jede Person verweist auf ihren
 * Stab-Eintrag; wer fehlt, wird von hier aus dort angelegt.
 */
export function KoepfeFelder({ pid, koepfe, darf }: { pid: number; koepfe: Koepfe | undefined; darf: boolean }) {
  const tt = useT()
  const qc = useQueryClient()
  const { toast } = useToast()
  const [neu, setNeu] = useState<Record<Gruppe, string>>({ regie: '', drehbuch: '', produktion: '', bildgestaltung: '' })
  // Der Stab wird nur für die Auswahl gebraucht, also nur, wer ändern darf
  const { data: stab = [] } = useQuery<any[]>({ queryKey: ['crew', pid], queryFn: () => api.crew.list(pid), enabled: darf })

  const neuLaden = () => {
    qc.invalidateQueries({ queryKey: ['project', pid] })
    qc.invalidateQueries({ queryKey: ['crew', pid] })
    // Die Projektliste nennt die Regie
    qc.invalidateQueries({ queryKey: ['projects'] })
  }
  const fehler = (e: any) => toast({ title: tt(stammdatenT.speicherFehler), description: e?.message, variant: 'destructive' })

  const waehlen = useMutation({
    mutationFn: ({ eintrag, gruppe }: { eintrag: any; gruppe: Gruppe }) => api.crew.update(eintrag.id, { ...eintrag, role: NEU[gruppe].role }),
    onSuccess: neuLaden,
    onError: fehler,
  })
  const anlegen = useMutation({
    mutationFn: ({ name, gruppe }: { name: string; gruppe: Gruppe }) => api.crew.create(pid, { name, ...NEU[gruppe] }),
    onSuccess: (_d, { gruppe }) => { setNeu((n) => ({ ...n, [gruppe]: '' })); neuLaden() },
    onError: fehler,
  })
  // Erst der Eintrag, dann die Spalte leeren: Scheitert das Leeren, gilt
  // trotzdem der Stab (R-9), und der Name steht nicht zweimal da
  const uebernehmen = useMutation({
    mutationFn: async ({ name, gruppe }: { name: string; gruppe: Gruppe }) => {
      await api.crew.create(pid, { name, ...NEU[gruppe] })
      await api.projects.update(pid, { [SPALTE[gruppe]!]: '' })
    },
    onSuccess: neuLaden,
    onError: fehler,
  })

  if (!koepfe) return null
  const beschaeftigt = waehlen.isPending || anlegen.isPending || uebernehmen.isPending
  // Wählbar ist ein Eintrag mit Namen, der noch kein Kopf ist - sonst verlöre
  // die andere Gruppe die Person; dieselbe Person in zwei Gruppen ist ein
  // zweiter Eintrag über "Neu im Stab anlegen". Dazu nur Einträge der
  // Haupteinheit oder aller Units: Einer nur an einer Nebeneinheit zählte
  // nach R-8 nicht und verschwände nach der Auswahl still.
  const kopfIds = new Set(GRUPPEN.flatMap((g) => koepfe[g].personen.map((p) => p.crew_id)))
  const waehlbar = stab.filter((c) => String(c.name ?? '').trim() && !kopfIds.has(Number(c.id)) && (c.all_units || c.unit_id == null))

  return (
    <>
      {GRUPPEN.map((g) => {
        const gruppe = koepfe[g]
        const titel = tt(stammdatenT[g])
        const name = neu[g].trim()
        return (
          <div key={g} className="sm:col-span-2">
            <Label className="text-xs text-muted-foreground">{titel}</Label>
            <div className="mt-1 space-y-2">
              {gruppe.personen.length > 0 && (
                <p className="text-sm">
                  {gruppe.personen.map((p, i) => (
                    <span key={p.crew_id}>
                      {i > 0 && ', '}
                      <Link to={`/projects/${pid}/stabliste?person=${p.crew_id}`} className={`${TIPP} font-medium underline-offset-2 hover:underline`}>{p.name}</Link>
                    </span>
                  ))}
                </p>
              )}
              {gruppe.rueckfall && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className="font-medium">{gruppe.rueckfall}</span>
                  <span className="text-xs text-muted-foreground">{tt(stammdatenT.nichtImStab)}</span>
                  {darf && SPALTE[g] && (
                    <Button type="button" size="sm" variant="outline" className="h-11 sm:h-7 text-xs" disabled={beschaeftigt}
                      onClick={() => uebernehmen.mutate({ name: gruppe.rueckfall!, gruppe: g })}>
                      {tt(stammdatenT.inStabUebernehmen)}
                    </Button>
                  )}
                </div>
              )}
              {g === 'drehbuch' && gruppe.personen.length === 0 && (
                <p className="text-xs text-muted-foreground">{tt(stammdatenT.drehbuchFehlt)}</p>
              )}
              {!darf && g !== 'drehbuch' && gruppe.personen.length === 0 && !gruppe.rueckfall && (
                <p className="text-sm text-muted-foreground">-</p>
              )}
              {darf && (
                <div className="flex flex-wrap gap-2">
                  {waehlbar.length > 0 && (
                    <Select value="" disabled={beschaeftigt} onValueChange={(id) => {
                      const eintrag = waehlbar.find((c) => String(c.id) === id)
                      if (eintrag) waehlen.mutate({ eintrag, gruppe: g })
                    }}>
                      <SelectTrigger className={`${FELD} w-full sm:w-56`} aria-label={`${titel}: ${tt(stammdatenT.ausStab)}`}>
                        <SelectValue placeholder={tt(stammdatenT.ausStab)} />
                      </SelectTrigger>
                      <SelectContent>
                        {waehlbar.map((c) => (
                          <SelectItem key={c.id} value={String(c.id)}>{c.role ? `${c.name} · ${c.role}` : c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  <form className="flex flex-1 min-w-[12rem] gap-2" onSubmit={(e) => {
                    e.preventDefault()
                    if (name && !beschaeftigt) anlegen.mutate({ name, gruppe: g })
                  }}>
                    <Input value={neu[g]} onChange={(e) => setNeu((n) => ({ ...n, [g]: e.target.value }))} maxLength={200}
                      placeholder={tt(stammdatenT.neuImStab)} aria-label={`${titel}: ${tt(stammdatenT.neuImStab)}`} className={FELD} />
                    <Button type="submit" size="sm" variant="outline" className={`${FELD} shrink-0`} disabled={!name || beschaeftigt}
                      aria-label={`${titel}: ${tt(stammdatenT.neuImStab)}`}>
                      <Plus className="w-4 h-4" />
                    </Button>
                  </form>
                </div>
              )}
            </div>
          </div>
        )
      })}
    </>
  )
}
