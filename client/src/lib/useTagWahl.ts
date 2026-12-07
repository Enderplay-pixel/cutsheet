import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { heuteISO } from './utils'
import { tagWahl, type TagFuerWahl } from './tagWahl'

/**
 * Der gewählte Drehtag einer Seite (AP DA9): erst was man auf der Seite
 * selbst wählt, sonst `?tag={id}`, sonst der Standard aus `tagWahl`.
 */
export function useTagWahl(tage: TagFuerWahl[] | null | undefined): [number | null, (id: number) => void] {
  const [suche] = useSearchParams()
  const roh = suche.get('tag')
  const [eigene, setEigene] = useState<number | null>(null)
  // Ein neuer Sprung auf dieselbe Seite gilt wieder vor der eigenen Wahl
  useEffect(() => setEigene(null), [roh])
  const gibtEs = eigene != null && (tage ?? []).some(t => Number(t.id) === eigene)
  return [gibtEs ? eigene : tagWahl(tage, roh, heuteISO()), setEigene]
}
