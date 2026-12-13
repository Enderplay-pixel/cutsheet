/**
 * Sprung von einer Aufgabe auf ihr Objekt (Aufgaben-Plan AU6): Die Seite des
 * Objekts liest `?{art}={id}` (`objektAdresse` in `lib/aufgaben.ts`), klappt
 * das Objekt einmal auf und holt es ins Bild. Bis AU6 führte der Verweis nur
 * auf die Seite; bei 103 Motiven oder 160 Szenen musste man suchen (AU3).
 *
 * Das Objekt trägt `data-objekt="{art}-{id}"`; ist es zugeklappt, trägt sein
 * Kopf `data-aufklappen` und `aria-expanded` wie bei `lib/neueZeile.ts`. Die
 * Liste lädt nach dem Seitenwechsel erst, deshalb wird kurz nachgesehen.
 * Danach verschwindet der Parameter aus der Adresse, damit ein Zuklappen
 * nicht gegen ihn arbeitet.
 */
import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { BezugArt } from '@/lib/aufgaben'

/** Bewegt gerade eine Animation das Objekt oder etwas darüber? */
function laeuftAnimation(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (e.getAnimations().some((a) => a.playState === 'running')) return true
  }
  return false
}

export function useSprungZiel(art: BezugArt) {
  const [params, setParams] = useSearchParams()
  const id = params.get(art)
  useEffect(() => {
    if (!id || !/^\d+$/.test(id)) return
    const fertig = () => setParams((p) => { const n = new URLSearchParams(p); n.delete(art); return n }, { replace: true })
    let versuche = 0
    let geklappt = false
    const zeitgeber = setInterval(() => {
      const objekt = document.querySelector<HTMLElement>(`[data-objekt="${art}-${id}"]`)
      if (!objekt) {
        if (++versuche > 100) { clearInterval(zeitgeber); fertig() }
        return
      }
      // Nur einmal: ein zweiter Klick vor dem neuen Zeichnen klappte es wieder zu
      const griff = geklappt ? null : objekt.querySelector<HTMLElement>(':scope > [data-aufklappen][aria-expanded="false"]')
      if (griff) { geklappt = true; griff.click(); return }
      // Erst nach dem Einblenden der Seite (`animate-fade-up` verschiebt sie):
      // gemessen am 13.12.2026 lag das Motiv sonst 30 px unter der Kopfleiste
      if (laeuftAnimation(objekt) && ++versuche <= 100) return
      clearInterval(zeitgeber)
      objekt.scrollIntoView({ block: 'start', inline: 'center' })
      fertig()
    }, 50)
    return () => clearInterval(zeitgeber)
  }, [art, id]) // eslint-disable-line react-hooks/exhaustive-deps
}
