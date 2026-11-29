import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { VerschiebenMenue, useReiheTasten } from './Verschieben'
import { teilenT } from '@/lib/texte/Teilen'
import { vorstoppT } from '@/lib/texte/Vorstopp'
import { coverT } from '@/lib/texte/CoverSets'
import { cn, getStripClass, eighthsToString } from '@/lib/utils'
import { GripVertical, X, Umbrella, AlertTriangle } from 'lucide-react'
import { useT } from '@/lib/useT'
import { sceneStripT } from '@/lib/texte/komponenten/Drehplan'

interface SceneStripProps {
  scene: any
  shootDayId: number
  onRemove?: (sceneId: number) => void
  draggable?: boolean
  /** Teil einer geteilten Szene (AP E6) */
  teil?: { nr: number; von: number; ganz: boolean }
}

export function SceneStrip({ scene, shootDayId, onRemove, draggable = true, teil }: SceneStripProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    // Mit dem Tag: Eine geteilte Szene steht in zwei Spalten (AP E6)
    id: `scene-${scene.scene_id || scene.id}-${shootDayId}`,
    data: { type: 'scene', scene, shootDayId },
    disabled: !draggable,
  })

  const style = { transform: CSS.Transform.toString(transform), transition }
  const tt = useT()
  const stripClass = getStripClass(scene.int_ext, scene.day_night)
  const sceneLabel = tt(sceneStripT.szene).replace('{n}', scene.scene_number).replace('{titel}', scene.title)
  const verschieben = `${tt(sceneStripT.verschieben).replace('{szene}', sceneLabel)} - ${tt(sceneStripT.reiheHilfe)}`
  const reiheTasten = useReiheTasten(scene, shootDayId || null)

  return (
    <div
      ref={setNodeRef}
      style={style}
      role="listitem"
      data-szene={scene.scene_id || scene.id}
      aria-label={sceneLabel}
      aria-grabbed={isDragging}
      // Die ganze Karte ist Greiffläche; der Entfernen-Knopf bleibt ein Klick
      // (MouseSensor startet erst nach 8 px Bewegung)
      {...(draggable ? listeners : {})}
      onKeyDown={draggable ? reiheTasten : undefined}
      className={cn(
        'group flex items-center gap-1 rounded text-xs mb-1 cursor-grab active:cursor-grabbing select-none',
        stripClass,
        isDragging && 'opacity-50 ring-1 ring-primary',
      )}
    >
      {draggable && (
        <div
          {...attributes}
          className="px-1 py-2 text-muted-foreground hover:text-foreground"
          aria-label={verschieben}
          title={verschieben}
        >
          <GripVertical className="w-3 h-3" aria-hidden="true" />
        </div>
      )}

      <div className={cn('flex-1 py-1.5 min-w-0', !draggable && 'pl-2')}>
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-mono font-semibold text-xs shrink-0">{scene.scene_number}</span>
          {teil && <span className="text-[10px] shrink-0">{tt(teilenT.teilNr).replace('{nr}', String(teil.nr)).replace('{von}', String(teil.von))}</span>}
          {teil && !teil.ganz && <AlertTriangle className="w-3 h-3 shrink-0" aria-label={tt(teilenT.nichtGanzKurz)} />}
          <span className="truncate text-xs opacity-80">{scene.title}</span>
        </div>
        {/* Kurzbeschreibung als eigene Zeile (AP D4) */}
        {scene.summary && <div className="truncate text-[11px] opacity-70">{scene.summary}</div>}
        <div className="flex items-center gap-1.5 mt-0.5 opacity-60 flex-wrap">
          <span className="font-mono text-[10px]">{scene.int_ext}</span>
          {/* Tag für Nacht behält die Nachtfarbe und trägt T/N (AP C5) */}
          <span className="text-[10px]">{scene.day_for_night ? tt(coverT.tn) : scene.day_night}{scene.story_day ? ` · ${tt(vorstoppT.erzaehltag)} ${scene.story_day}` : ''}</span>
          {scene.cover_set && <Umbrella className="w-3 h-3" aria-label={tt(coverT.coverSet)} />}
          {scene.location_name && <span className="text-[10px] truncate">{scene.location_name}</span>}
          <span className="font-mono text-[10px] ml-auto">{eighthsToString(scene.eighths)}</span>
        </div>
      </div>

      {draggable && <VerschiebenMenue scene={scene} vonTag={shootDayId || null} name={sceneLabel} />}
      {onRemove && (
        <button
          onClick={() => onRemove(scene.scene_id || scene.id)}
          aria-label={tt(sceneStripT.entfernen).replace('{szene}', sceneLabel)}
          // Mit der Tastatur sichtbar, nicht nur beim Überfahren (AP D5)
          className="px-1 py-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-destructive transition-opacity"
        >
          <X className="w-3 h-3" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
