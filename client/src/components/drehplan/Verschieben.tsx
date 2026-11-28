/**
 * Tastaturweg für das Ziehen im Drehplan (Plan Kino-Ausbau, AP D5): je
 * Szene ein Menü "Verschieben nach…" mit allen Tagen und der Ablage; im Tag
 * ändert Alt mit Pfeil hoch oder runter die Reihenfolge. Vorher ging das
 * nur mit der Maus - der Drehplan hat keinen Tastatursensor.
 */
import { createContext, useContext } from 'react'
import { MoveRight } from 'lucide-react'
import { useT } from '@/lib/useT'
import { sceneStripT } from '@/lib/texte/komponenten/Drehplan'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

export type VerschiebeZiel = { id: number | null; label: string }

export const VerschiebenKontext = createContext<{
  ziele: VerschiebeZiel[]
  verschiebe: (scene: any, vonTag: number | null, nachTag: number | null) => void
  reihe: (scene: any, tagId: number, richtung: -1 | 1) => void
} | null>(null)

/** Alt mit Pfeil hoch oder runter: Reihenfolge im Tag. Am Streifen einhängen. */
export function useReiheTasten(scene: any, tagId: number | null) {
  const k = useContext(VerschiebenKontext)
  return (e: React.KeyboardEvent) => {
    if (!k || !tagId || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    e.preventDefault()
    k.reihe(scene, tagId, e.key === 'ArrowUp' ? -1 : 1)
  }
}

export function VerschiebenMenue({ scene, vonTag, name }: { scene: any; vonTag: number | null; name: string }) {
  const tt = useT()
  const k = useContext(VerschiebenKontext)
  if (!k) return null
  const ziele = k.ziele.filter((z) => z.id !== vonTag)
  if (ziele.length === 0) return null
  const label = tt(sceneStripT.verschiebenNach).replace('{szene}', name)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} title={label}
          // Kein Ziehen beginnen, wenn das Menü aufgeht
          onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
          className="px-1 py-2 text-muted-foreground hover:text-foreground opacity-60 group-hover:opacity-100 focus-visible:opacity-100">
          <MoveRight className="w-3 h-3" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
        <DropdownMenuLabel className="text-xs">{label}</DropdownMenuLabel>
        {ziele.map((z) => (
          <DropdownMenuItem key={String(z.id)} className="text-xs" onSelect={() => k.verschiebe(scene, vonTag, z.id)}>{z.label}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
