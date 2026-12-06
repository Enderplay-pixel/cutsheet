/**
 * Anordenbare Abschnitte innerhalb einer Seite (Florian, 03.11.2026: "je
 * Seite sinnvoll"). Die Seite gibt ihre Abschnitte in der Standardreihenfolge
 * an; gespeichert wird je Konto unter "seite:<name>" nur die Reihenfolge der
 * Kennungen, gleich für alle Projekte.
 *
 * Seit AP DA6 (Dashboard) kann ein Abschnitt zusätzlich eine Spalte haben und
 * ein- und ausblendbar sein. Die Sicht liegt unter "seite:<name>:sicht", nur
 * die Abweichungen vom Standard. Ohne diese Angaben bleibt alles wie vorher
 * (Tagesdispo).
 *
 * Zum Anordnen klappen die Abschnitte zu Leisten zusammen: Einen Block von
 * Bildschirmhöhe zieht niemand gern, eine Leiste mit Namen schon.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter,
  useSensor, useSensors, type Announcements, type CollisionDetection, type DragEndEvent, type DragStartEvent, type Modifier,
} from '@dnd-kit/core'
import {
  SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, ChevronDown, ChevronUp, GripVertical, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/useT'
import type { Lang } from '@/lib/i18n'
import { prefersReducedMotion } from '@/lib/motion'
import { useEinstellung } from '@/lib/einstellungen'
import { useSeitenAnordnung } from '@/lib/seitenAnordnung'
import {
  inSpalteVerschieben, istSichtbar, ordnen, sichtAbweichend, sichtLesen, sichtSetzen, type Sicht,
} from '@/lib/bloeckeOrdnen'
import { arbeitsplatzT } from '@/lib/texte/Arbeitsplatz'

type Text = Record<Lang, string>

export type SeitenBlock = {
  id: string
  titel: Text
  /** Was die Seite an dieser Stelle zeigt; leer heißt: gerade nichts, Platz behält er trotzdem. */
  inhalt: ReactNode
  /** Spalte, in der der Abschnitt beim Anordnen steht. Ohne Angabe eine Liste wie bisher. */
  spalte?: 'breit' | 'schmal' | 'voll'
  /** Im Standard sichtbar (Vorgabe ja). `false` heißt: aus, aber einblendbar. */
  sichtbar?: boolean
  /** Darf das Konto den Abschnitt ein- und ausblenden? */
  ausblendbar?: boolean
}

const SPALTEN = [
  { spalte: 'breit', titel: arbeitsplatzT.spalteBreit },
  { spalte: 'schmal', titel: arbeitsplatzT.spalteSchmal },
  { spalte: 'voll', titel: arbeitsplatzT.spalteVoll },
] as const

/** Leisten wandern nur nach oben und unten. */
const nurSenkrecht: Modifier = ({ transform }) => ({ ...transform, x: 0 })

const fuellen = (text: string, werte: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k) => werte[k] ?? '')

export function SeitenBloecke({ seite, bloecke, className }: {
  seite: string
  bloecke: SeitenBlock[]
  className?: string
}) {
  const { wert, bereit, setzen } = useEinstellung<string[]>(`seite:${seite}`)
  const sichtEinstellung = useEinstellung<Sicht>(`seite:${seite}:sicht`)
  const { anordnen, anmelden, abmelden } = useSeitenAnordnung()
  const ids = bloecke.map(b => b.id)
  const schluessel = ids.join('|')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reihenfolge = useMemo(() => ordnen(ids, wert), [schluessel, wert])
  const sicht = useMemo(() => sichtLesen(sichtEinstellung.wert), [sichtEinstellung.wert])

  useEffect(() => {
    anmelden(seite)
    return () => abmelden(seite)
  }, [seite, anmelden, abmelden])

  // Bis Reihenfolge und Sicht geladen sind, nichts zeigen statt kurz die falsche
  if (!bereit || !sichtEinstellung.bereit) return null

  if (anordnen) {
    return (
      <Anordnen
        bloecke={reihenfolge.map(id => bloecke.find(b => b.id === id)!)}
        sicht={sicht}
        istStandard={reihenfolge.join('|') === schluessel && !sichtAbweichend(bloecke, sicht)}
        onChange={setzen}
        onSicht={(block, an) => sichtEinstellung.setzen(sichtSetzen(sicht, block, an))}
        onStandard={() => {
          setzen(ids)
          // Zurück auf den Standard heißt: auch keine Abweichung aus einer anderen Phase
          if (Object.keys(sicht).length > 0) sichtEinstellung.setzen({})
        }}
        className={className}
      />
    )
  }

  const sichtbar = reihenfolge
    .map(id => bloecke.find(b => b.id === id)!)
    .filter(block => block.inhalt && istSichtbar(block, sicht))
  if (bloecke.some(b => b.spalte)) return <Spalten bloecke={sichtbar} className={className} />

  return (
    <div className={className}>
      {sichtbar.map(b => <Fragment key={b.id}>{b.inhalt}</Fragment>)}
    </div>
  )
}

/** Ab dieser Inhaltsbreite stehen "breit" und "schmal" nebeneinander (Dashboard-Plan, "Kacheln und Standard"). */
const SPALTEN_AB = 1100

/**
 * Anzeige in Spalten (seit AP DA7): ab 1100 Pixel Inhaltsbreite links die
 * breiten Abschnitte (2/3), rechts die schmalen (1/3, mindestens 340), darunter
 * die vollen. Schmaler eine Spalte in der gespeicherten Reihenfolge, die vollen
 * zuletzt - wie beim Anordnen, wo sie einen eigenen Abschnitt haben.
 *
 * Gemessen wird die eigene Breite, nicht das Fenster: Die Seitenleiste nimmt
 * je nach Zustand verschieden viel weg.
 */
function Spalten({ bloecke, className }: { bloecke: SeitenBlock[]; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [nebeneinander, setNebeneinander] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const messen = () => setNebeneinander(el.clientWidth >= SPALTEN_AB)
    messen()
    const beobachter = new ResizeObserver(messen)
    beobachter.observe(el)
    return () => beobachter.disconnect()
  }, [])

  const breit = bloecke.filter(b => b.spalte === 'breit')
  const schmal = bloecke.filter(b => b.spalte === 'schmal')
  const voll = bloecke.filter(b => (b.spalte ?? 'voll') === 'voll')
  const zeigen = (liste: SeitenBlock[]) => liste.map(b => <Fragment key={b.id}>{b.inhalt}</Fragment>)

  return (
    <div ref={ref} className={cn('flex flex-col gap-6', className)}>
      {nebeneinander && breit.length > 0 && schmal.length > 0 ? (
        <div className="grid items-start gap-6 grid-cols-[minmax(0,2fr)_minmax(340px,1fr)]">
          <div className="flex flex-col gap-6 min-w-0">{zeigen(breit)}</div>
          <div className="flex flex-col gap-6 min-w-0">{zeigen(schmal)}</div>
        </div>
      ) : zeigen(bloecke.filter(b => (b.spalte ?? 'voll') !== 'voll'))}
      {zeigen(voll)}
    </div>
  )
}

function Anordnen({ bloecke, sicht, istStandard, onChange, onSicht, onStandard, className }: {
  bloecke: SeitenBlock[]
  sicht: Sicht
  istStandard: boolean
  onChange: (ids: string[]) => void
  onSicht: (block: SeitenBlock, an: boolean) => void
  onStandard: () => void
  className?: string
}) {
  const tt = useT()
  const setAnordnen = useSeitenAnordnung(s => s.setAnordnen)
  const [aktiv, setAktiv] = useState<string | null>(null)
  const ref = useRef<HTMLElement>(null)
  const fertigRef = useRef<HTMLButtonElement>(null)

  // Je Spalte ein Abschnitt; ohne Spalten eine Liste wie vorher
  const mitSpalten = bloecke.some(b => b.spalte)
  const spalteVon = (id: unknown) => {
    const b = bloecke.find(x => x.id === id)
    return mitSpalten ? (b?.spalte ?? 'voll') : null
  }
  const gruppen = mitSpalten
    ? SPALTEN.map(s => ({ ...s, bloecke: bloecke.filter(b => (b.spalte ?? 'voll') === s.spalte) })).filter(g => g.bloecke.length > 0)
    : [{ spalte: null, titel: null, bloecke }]
  const alleIds = bloecke.map(b => b.id)
  const verschieben = (spalte: SeitenBlock[], von: number, nach: number) =>
    onChange(inSpalteVerschieben(alleIds, spalte.map(b => b.id), von, nach))

  // Ein Abschnitt bleibt in seiner Spalte: Ziele sind nur die Leisten daneben
  const inDerSpalte: CollisionDetection = args => closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter(c => spalteVon(c.id) === spalteVon(args.active.id)),
  })

  // Der Schalter sitzt oben in der Kopfleiste, die Abschnitte oft weiter
  // unten - also dorthin, wo jetzt angeordnet wird.
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
    ref.current?.focus({ preventScroll: true })
  }, [])

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const titel = (id: unknown) => {
    const b = bloecke.find(x => x.id === id)
    return b ? tt(b.titel) : ''
  }
  const announcements: Announcements = {
    onDragStart: ({ active }) => fuellen(tt(arbeitsplatzT.aufgenommen), { name: titel(active.id) }),
    onDragOver: ({ active, over }) => over && over.id !== active.id
      ? fuellen(tt(arbeitsplatzT.ueber), { name: titel(active.id), ziel: titel(over.id) })
      : undefined,
    onDragEnd: ({ active }) => fuellen(tt(arbeitsplatzT.abgelegt), { name: titel(active.id) }),
    onDragCancel: ({ active }) => fuellen(tt(arbeitsplatzT.abgebrochen), { name: titel(active.id) }),
  }

  function beimStart({ active }: DragStartEvent) {
    setAktiv(String(active.id))
  }

  function beimAblegen({ active, over }: DragEndEvent) {
    setAktiv(null)
    if (!over || over.id === active.id) return
    const gruppe = gruppen.find(g => g.bloecke.some(b => b.id === active.id))
    if (!gruppe || !gruppe.bloecke.some(b => b.id === over.id)) return
    const spalte = gruppe.bloecke.map(b => b.id)
    verschieben(gruppe.bloecke, spalte.indexOf(String(active.id)), spalte.indexOf(String(over.id)))
  }

  const aktiverBlock = bloecke.find(b => b.id === aktiv)
  const aktiveGruppe = gruppen.find(g => g.bloecke.some(b => b.id === aktiv))

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby="seite-anordnen-titel"
      className={cn('rounded-2xl border border-primary/25 bg-primary/[0.035] p-4 sm:p-5 scroll-mt-20 outline-none animate-fade-up', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-[62ch]">
          <h2 id="seite-anordnen-titel" className="text-[17px] font-semibold tracking-[-0.02em]">{tt(arbeitsplatzT.seiteTitel)}</h2>
          <p className="text-[13px] text-muted-foreground mt-1 leading-relaxed">
            {tt(arbeitsplatzT.seiteText)}
            {bloecke.some(b => b.ausblendbar) && <> {tt(arbeitsplatzT.seiteSicht)}</>}
          </p>
          <p className="text-[12px] text-muted-foreground/80 mt-0.5 [@media(hover:hover)]:hidden">{tt(arbeitsplatzT.seiteTelefon)}</p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {!istStandard && (
            // Der Knopf verschwindet danach; der Fokus geht auf "Fertig" statt verloren
            // (gemessen am 06.12.2026: danach stand er auf body)
            <Button variant="ghost" size="sm" onClick={() => { onStandard(); fertigRef.current?.focus() }}>
              <RotateCcw className="w-3.5 h-3.5" />
              {tt(arbeitsplatzT.standard)}
            </Button>
          )}
          <Button ref={fertigRef} size="sm" onClick={() => setAnordnen(false)}>
            <Check className="w-3.5 h-3.5" />
            {tt(arbeitsplatzT.fertig)}
          </Button>
        </div>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={inDerSpalte}
        modifiers={[nurSenkrecht]}
        onDragStart={beimStart}
        onDragEnd={beimAblegen}
        onDragCancel={() => setAktiv(null)}
        accessibility={{ announcements, screenReaderInstructions: { draggable: tt(arbeitsplatzT.anleitung) } }}
      >
        {gruppen.map(g => (
          <Fragment key={g.spalte ?? 'alle'}>
            {g.titel && (
              <h3 id={`seite-spalte-${g.spalte}`} className="mt-5 mb-2 text-[12px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                {tt(g.titel)}
              </h3>
            )}
            <SortableContext items={g.bloecke.map(b => b.id)} strategy={verticalListSortingStrategy}>
              <ol className={cn('space-y-2', g.titel ? '' : 'mt-4')} aria-labelledby={g.titel ? `seite-spalte-${g.spalte}` : undefined}>
                {g.bloecke.map((b, i) => (
                  <Leiste key={b.id} block={b} nummer={i + 1}
                    sichtbar={istSichtbar(b, sicht)}
                    umschalten={b.ausblendbar ? an => onSicht(b, an) : undefined}
                    // Knöpfe statt nur Ziehen (AP D5): Gemessen am 28.11.2026 nahm die
                    // Tastatur einen Abschnitt auf und legte ihn ab, der Pfeil bewegte ihn nicht
                    hoch={i > 0 ? () => verschieben(g.bloecke, i, i - 1) : undefined}
                    runter={i < g.bloecke.length - 1 ? () => verschieben(g.bloecke, i, i + 1) : undefined} />
                ))}
              </ol>
            </SortableContext>
          </Fragment>
        ))}
        {createPortal(
          <DragOverlay modifiers={[nurSenkrecht]}>
            {aktiverBlock && aktiveGruppe
              ? <LeisteInhalt titel={tt(aktiverBlock.titel)} nummer={aktiveGruppe.bloecke.indexOf(aktiverBlock) + 1}
                  leise={!istSichtbar(aktiverBlock, sicht)} schwebend />
              : null}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>
    </section>
  )
}

/** Tasten und Zeiger auf einem Knopf der Leiste sollen die Leiste nicht aufnehmen. */
const nichtZiehen = {
  onPointerDown: (e: SyntheticEvent) => e.stopPropagation(),
  onMouseDown: (e: SyntheticEvent) => e.stopPropagation(),
  onKeyDown: (e: SyntheticEvent) => e.stopPropagation(),
}

function Leiste({ block, nummer, sichtbar, umschalten, hoch, runter }: {
  block: SeitenBlock
  nummer: number
  sichtbar: boolean
  umschalten?: (an: boolean) => void
  hoch?: () => void
  runter?: () => void
}) {
  const tt = useT()
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: block.id,
    attributes: { roleDescription: tt(arbeitsplatzT.verschiebbar) },
  })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      className={cn(
        'rounded-xl cursor-grab active:cursor-grabbing touch-manipulation select-none',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isDragging && 'opacity-40',
      )}
    >
      <div className="flex items-center gap-1">
        <div className="flex-1 min-w-0"><LeisteInhalt titel={tt(block.titel)} nummer={nummer} leise={!sichtbar} /></div>
        {umschalten && (
          // Schalter "Anzeigen" (AP DA6); die Beschriftung steht daneben, der Name im Schalter
          <label className="flex items-center gap-2 h-8 pl-2 pr-1 shrink-0 cursor-pointer text-[12px] text-muted-foreground" {...nichtZiehen}>
            <span aria-hidden="true">{tt(arbeitsplatzT.anzeigen)}</span>
            <Switch checked={sichtbar} onCheckedChange={umschalten}
              aria-label={fuellen(tt(arbeitsplatzT.anzeigenName), { name: tt(block.titel) })} />
          </label>
        )}
        {[
          { an: hoch, icon: ChevronUp, text: arbeitsplatzT.nachOben },
          { an: runter, icon: ChevronDown, text: arbeitsplatzT.nachUnten },
        ].map(({ an, icon: Icon, text }) => (
          <button key={text.de} type="button" disabled={!an}
            onClick={e => {
              const zeile = e.currentTarget.closest('li')
              an?.()
              // Ganz oben oder unten wird dieser Knopf gesperrt - der Fokus geht
              // dann auf den anderen, nicht verloren (AP D5)
              setTimeout(() => {
                if (!document.activeElement || document.activeElement === document.body) zeile?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
              }, 50)
            }}
            aria-label={fuellen(tt(text), { name: tt(block.titel) })} title={fuellen(tt(text), { name: tt(block.titel) })}
            {...nichtZiehen}
            className="w-8 h-8 shrink-0 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Icon className="w-4 h-4" aria-hidden="true" />
          </button>
        ))}
      </div>
    </li>
  )
}

function LeisteInhalt({ titel, nummer, leise, schwebend }: { titel: string; nummer: number; leise?: boolean; schwebend?: boolean }) {
  return (
    <div className={cn(
      'flex items-center gap-3 h-12 pl-3 pr-4 rounded-xl border border-border/60 bg-card',
      schwebend ? 'shadow-xl ring-1 ring-border/80 scale-[1.01] cursor-grabbing' : 'shadow-sm hover:border-border transition-colors duration-150',
    )}>
      <GripVertical className="w-4 h-4 shrink-0 text-muted-foreground/70" aria-hidden />
      <span className="w-6 h-6 shrink-0 rounded-md bg-foreground/[0.06] text-[12px] font-semibold tabular-nums flex items-center justify-center text-muted-foreground">
        {nummer}
      </span>
      <span className={cn('flex-1 min-w-0 truncate text-[14px] font-medium', leise && 'text-muted-foreground')}>{titel}</span>
    </div>
  )
}
