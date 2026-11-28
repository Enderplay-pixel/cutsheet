import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { sceneStripT } from '@/lib/texte/komponenten/Drehplan'
import { VerschiebenMenue } from './Verschieben'
import { vorstoppT } from '@/lib/texte/Vorstopp'
import { cn, getStripClass, eighthsToString } from '@/lib/utils'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Umbrella } from 'lucide-react'
import { useT } from '@/lib/useT'
import { scenePoolT } from '@/lib/texte/komponenten/Drehplan'
import { coverT } from '@/lib/texte/CoverSets'

function PoolSceneStrip({ scene }: { scene: any }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `scene-${scene.id}`,
    data: { type: 'scene', scene: { ...scene, scene_id: scene.id }, shootDayId: null },
  })

  const style = { transform: CSS.Transform.toString(transform), transition }
  const stripClass = getStripClass(scene.int_ext, scene.day_night)
  const tt = useT()

  return (
    // Die ganze Karte ist Greiffläche, nicht nur der Griff (Testbericht
    // SALZWIND: 32 Szenen am 12-Pixel-Griff einzeln gezogen)
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      className={cn(
        'flex items-center gap-1 rounded text-xs mb-1 cursor-grab active:cursor-grabbing select-none',
        stripClass,
        isDragging && 'opacity-50 ring-1 ring-primary'
      )}
    >
      {/* Mit Namen für Vorleseprogramme (AP D5) */}
      <div {...attributes} className="px-1 py-2 text-muted-foreground"
        aria-label={tt(sceneStripT.verschieben).replace('{szene}', tt(sceneStripT.szene).replace('{n}', scene.scene_number).replace('{titel}', scene.title ?? ''))}>
        <GripVertical className="w-3 h-3" aria-hidden="true" />
      </div>
      <div className="flex-1 py-1.5 min-w-0">
        <div className="flex items-center gap-1 flex-wrap">
          <span className="font-mono font-semibold text-xs shrink-0">{scene.scene_number}</span>
          <span className="truncate text-xs opacity-80">{scene.title}</span>
        </div>
        <div className="flex gap-1 mt-0.5 opacity-60 text-[10px]">
          <span className="font-mono">{scene.int_ext}</span>
          {/* Cover-Set und Tag für Nacht wie am Streifen im Tag (AP C5) */}
          <span>{scene.day_for_night ? tt(coverT.tn) : scene.day_night}{scene.story_day ? ` · ${tt(vorstoppT.erzaehltag)} ${scene.story_day}` : ''}</span>
          {scene.cover_set && <Umbrella className="w-3 h-3" aria-label={tt(coverT.coverSet)} />}
          <span className="ml-auto font-mono">{eighthsToString(scene.eighths)}</span>
        </div>
      </div>
      {/* Tastaturweg in einen Tag (AP D5) */}
      <VerschiebenMenue scene={{ ...scene, scene_id: scene.id }} vonTag={null} name={`${scene.scene_number} ${scene.title ?? ''}`.trim()} />
    </div>
  )
}

interface ScenePoolProps {
  scenes: any[]
}

export function ScenePool({ scenes }: ScenePoolProps) {
  const tt = useT()
  const { setNodeRef, isOver } = useDroppable({
    id: 'scene-pool',
    data: { type: 'pool' },
  })

  const sceneIds = scenes.map(s => `scene-${s.id}`)

  return (
    <div data-einfuehrung="pool" className="w-[200px] shrink-0 border border-border rounded-lg overflow-hidden bg-card flex flex-col">
      <div className="px-3 py-2 border-b border-border">
        <h3 className="text-sm font-semibold">{tt(scenePoolT.ablage)}</h3>
        <p className="text-xs text-muted-foreground">{tt(scenePoolT.ungeplant).replace('{n}', String(scenes.length))}</p>
      </div>
      <div
        ref={setNodeRef}
        className={cn(
          'flex-1 p-2 overflow-y-auto min-h-[200px]',
          isOver && 'bg-primary/10'
        )}
      >
        {scenes.length === 0 ? (
          <div className="flex items-center justify-center h-full text-xs text-muted-foreground italic">{tt(scenePoolT.alleGeplant)}</div>
        ) : (
          <SortableContext items={sceneIds} strategy={verticalListSortingStrategy}>
            {scenes.map(scene => <PoolSceneStrip key={scene.id} scene={scene} />)}
          </SortableContext>
        )}
      </div>
    </div>
  )
}
