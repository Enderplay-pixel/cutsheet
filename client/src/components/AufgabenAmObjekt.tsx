/**
 * Der Block "Aufgaben" an Drehtag, Motiv, Szene und Rolle (Aufgaben-Plan
 * AU6): die offenen Aufgaben mit diesem Bezug (Titel, Zuständig, Frist), die
 * Zahl im Kopf, "+ Aufgabe" (das Detail aus AU5 mit dem Bezug vorbelegt) und
 * "Alle" (die Aufgabenseite, gefiltert auf diesen Bezug).
 *
 * Anlass, gemessen am 05.12.2026 (Befund A5): Die Titel der Testdaten handeln
 * genau von diesen Objekten ("Drehgenehmigung Köhlbrandbrücke nachreichen"),
 * aber am Motiv selbst stand keine Aufgabe. Liest dieselbe Abfrage wie die
 * Seite (`['tasks', pid]`): dieselben Rechte (AU2, Nur lesen nur die eigene
 * Person), dieselbe Frist (Z2), kein neuer Endpunkt.
 */
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import { api } from '@/lib/api'
import { cn, heuteISO } from '@/lib/utils'
import { useT, useGebietsschema } from '@/lib/useT'
import { useSchreibrecht } from '@/lib/useSchreibrecht'
import { isCreatorProject } from '@/lib/projectKind'
import { aufgabenT as at } from '@/lib/texte/Aufgaben'
import { amObjekt, bezugAdresse, bezugVorbelegung, fristText, type BezugArt } from '@/lib/aufgaben'
import { AufgabeDetail, useFristSaetze, VOLLBILD_TELEFON } from '@/components/AufgabeDetail'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'

/**
 * Am Drehtag: Der Drehplan hat keinen Detailbereich eines Tages, nur eine
 * 200 px breite Spalte, in die man Szenen zieht. Dort sitzt ein kleiner Knopf
 * "Aufgaben n" im Spaltenkopf, der den Block in einem Dialog öffnet (Florian,
 * 13.12.2026: "Knopf mit Dialog"). Ohne Aufgaben nur für die, die anlegen
 * dürfen; in Creator-Projekten gar nicht (E3).
 */
export function AufgabenKnopf({ art, id, titel }: { art: BezugArt; id: number; titel: string }) {
  const { projectId } = useParams()
  const pid = Number(projectId)
  const tt = useT()
  const { darfSchreiben } = useSchreibrecht()
  const { data: projekt } = useQuery({ queryKey: ['project', pid], queryFn: () => api.projects.get(pid), enabled: !!pid })
  const { data: aufgaben = [], isLoading } = useQuery({ queryKey: ['tasks', pid], queryFn: () => api.tasks.list(pid), enabled: !!pid })
  const [offen, setOffen] = useState(false)
  // Ohne Aufgaben legt der Knopf direkt an, statt einen Dialog mit nur "+ Aufgabe" zu öffnen
  const [neu, setNeu] = useState<{ id: number | null } | null>(null)
  if (!projekt || isCreatorProject(projekt) || isLoading) return null
  const n = amObjekt(aufgaben as any[], art, id).length
  if (n === 0 && !darfSchreiben && !neu) return null
  return (
    <>
      <button
        type="button" onClick={() => (n > 0 ? setOffen(true) : setNeu({ id: null }))} data-einfuehrung="aufgaben-knopf"
        aria-label={`${tt(at.amObjektTitel)} ${n} - ${titel}`}
        className={cn('text-[10px] hover:text-primary transition-colors', n > 0 ? 'text-foreground font-medium' : 'text-muted-foreground/60')}
      >
        {n > 0 ? `${tt(at.amObjektTitel)} ${n}` : tt(at.amObjektNeu)}
      </button>
      <Dialog open={offen} onOpenChange={setOffen}>
        <DialogContent className={cn('sm:max-w-lg gap-3', VOLLBILD_TELEFON)}>
          <DialogTitle className="pr-10">{`${tt(at.amObjektTitel)} · ${titel}`}</DialogTitle>
          <DialogDescription className="sr-only">{titel}</DialogDescription>
          {offen && <AufgabenAmObjekt art={art} id={id} />}
        </DialogContent>
      </Dialog>
      <AufgabeDetail
        projektId={pid}
        aufgabeId={neu?.id ?? null}
        offen={neu != null}
        vorbelegung={bezugVorbelegung(art, id)}
        schliessen={() => setNeu(null)}
        angelegt={(nid) => setNeu({ id: nid })}
      />
    </>
  )
}

export function AufgabenAmObjekt({ art, id }: { art: BezugArt; id: number }) {
  const { projectId } = useParams()
  const pid = Number(projectId)
  const tt = useT()
  const gs = useGebietsschema()
  const heute = heuteISO()
  const saetze = useFristSaetze()
  const { darfSchreiben } = useSchreibrecht()
  const { data: projekt } = useQuery({ queryKey: ['project', pid], queryFn: () => api.projects.get(pid), enabled: !!pid })
  const { data: aufgaben = [], isLoading } = useQuery({ queryKey: ['tasks', pid], queryFn: () => api.tasks.list(pid), enabled: !!pid })
  // null: zu; { id: null }: neue Aufgabe; sonst die Aufgabe im Detail
  const [detail, setDetail] = useState<{ id: number | null } | null>(null)

  // E3: Creator-Projekte bekommen in dieser Runde keinen Bezug
  if (!projekt || isCreatorProject(projekt) || isLoading) return null
  const liste = amObjekt(aufgaben as any[], art, id)
  // Nur lesen legt nichts an; ohne eigene Aufgabe hier gäbe es nichts zu zeigen
  if (liste.length === 0 && !darfSchreiben) return null

  return (
    <section data-einfuehrung="aufgaben-am-objekt" aria-label={tt(at.amObjektTitel)} className="pt-3 border-t border-border/40 space-y-1">
      {liste.length > 0 && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium">
            {tt(at.amObjektTitel)} <span className="text-muted-foreground tabular-nums">{liste.length}</span>
          </p>
          <Link
            to={bezugAdresse(pid, art, id)}
            className="inline-flex items-center justify-end gap-0.5 min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 text-[11px] text-muted-foreground hover:text-foreground"
          >
            {tt(at.amObjektAlle).replace('{n}', String(liste.length))}<ChevronRight className="w-3 h-3" />
          </Link>
        </div>
      )}
      {liste.length > 0 && (
        <ul className="divide-y divide-border/40">
          {liste.map((t: any) => {
            const frist = fristText(t, heute, gs, saetze)
            const zustaendig = [t.zustaendig?.name, t.zustaendig?.abteilung].filter(Boolean).join(' · ')
            return (
              <li key={t.id} className="py-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <button
                    type="button" onClick={() => setDetail({ id: Number(t.id) })}
                    className="min-w-0 flex-1 text-left text-sm font-medium break-words hover:underline min-h-11 sm:min-h-0"
                  >
                    {t.title}
                  </button>
                  {frist && (
                    <span className={cn('text-[11px] tabular-nums text-muted-foreground', frist.ueberfaellig && 'text-danger font-semibold')}>
                      {frist.text}
                    </span>
                  )}
                </div>
                {zustaendig && <p className="text-[11px] text-muted-foreground">{zustaendig}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {darfSchreiben && (
        <button
          type="button" onClick={() => setDetail({ id: null })}
          className="min-h-11 sm:min-h-7 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {tt(at.amObjektNeu)}
        </button>
      )}
      <AufgabeDetail
        projektId={pid}
        aufgabeId={detail?.id ?? null}
        offen={detail != null}
        vorbelegung={bezugVorbelegung(art, id)}
        schliessen={() => setDetail(null)}
        angelegt={(neu) => setDetail({ id: neu })}
      />
    </section>
  )
}
