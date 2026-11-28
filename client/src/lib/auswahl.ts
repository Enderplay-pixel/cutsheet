/**
 * Mehrfachauswahl in Listen (Plan Kino-Ausbau, AP D3): umschalten, mit
 * Umschalt-Klick einen Bereich, alle (die gerade sichtbaren), keine.
 *
 * Gewählt bleibt nur, was in `ids` steht: Wer filtert, wählt damit ab, was
 * er nicht mehr sieht - eine Aktion trifft nie eine Zeile außer Sicht.
 */
import { useCallback, useMemo, useRef, useState } from 'react'

export function useAuswahl(ids: number[]) {
  const [roh, setRoh] = useState<Set<number>>(new Set())
  const letzte = useRef<number | null>(null)
  const sichtbar = useMemo(() => new Set(ids), [ids])
  const gewaehlt = useMemo(() => new Set([...roh].filter((id) => sichtbar.has(id))), [roh, sichtbar])

  const umschalten = useCallback((id: number, bereich = false) => {
    setRoh((alt) => {
      const neu = new Set([...alt].filter((x) => sichtbar.has(x)))
      const an = !neu.has(id)
      if (bereich && letzte.current !== null && ids.includes(letzte.current)) {
        const [a, b] = [ids.indexOf(letzte.current), ids.indexOf(id)].sort((x, y) => x - y)
        for (const x of ids.slice(a, b + 1)) { if (an) neu.add(x); else neu.delete(x) }
      } else if (an) neu.add(id)
      else neu.delete(id)
      return neu
    })
    letzte.current = id
  }, [ids, sichtbar])

  const alle = useCallback(() => setRoh(new Set(ids)), [ids])
  const keine = useCallback(() => { setRoh(new Set()); letzte.current = null }, [])

  return {
    gewaehlt,
    ist: (id: number) => gewaehlt.has(id),
    umschalten,
    alle,
    keine,
    anzahl: gewaehlt.size,
    alleGewaehlt: ids.length > 0 && gewaehlt.size === ids.length,
    liste: () => ids.filter((id) => gewaehlt.has(id)),
  }
}

export type Auswahl = ReturnType<typeof useAuswahl>
