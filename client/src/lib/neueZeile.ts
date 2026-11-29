/**
 * Nach dem Anlegen steht der Cursor im ersten Feld der neuen Zeile, der
 * Platzhaltertext ("Neue Position", "Neues Mitglied") ist markiert, und die
 * Zeile ist im Bild (Plan Kino-Ausbau, AP D10). Vorher musste man die neue
 * Zeile suchen und anklicken - im Budget lag sie oft außerhalb des Bildes.
 *
 * Die Zeile trägt `data-zeile="<id>"`, das Feld `data-erstes-feld`
 * (sonst gilt das erste Eingabefeld der Zeile). Eine zugeklappte Zeile hat
 * noch kein Feld: Ihr Kopf trägt `data-aufklappen` und `aria-expanded` und
 * wird einmal angeklickt. Die Zeile erscheint erst, wenn die Liste neu
 * geladen ist - deshalb wird kurz nachgesehen.
 */
import { useCallback, useEffect, useState } from 'react'

type Schritt = { art: 'fokus'; feld: HTMLInputElement } | { art: 'aufklappen'; griff: HTMLElement } | { art: 'warten' }

/** Was mit der neuen Zeile als Nächstes zu tun ist. Geprüft in `neueZeile.test.ts` (Server). */
export function naechsterSchritt(zeile: Pick<HTMLElement, 'querySelector'> | null | undefined, schonGeklappt: boolean): Schritt {
  if (!zeile) return { art: 'warten' }
  const feld = zeile.querySelector<HTMLInputElement>('[data-erstes-feld]')
    ?? zeile.querySelector<HTMLInputElement>('input:not([type=checkbox]):not([disabled]), textarea')
  if (feld) return { art: 'fokus', feld }
  // Nur einmal: Ein zweiter Klick, bevor die Zeile neu gezeichnet ist, klappte sie wieder zu
  const griff = schonGeklappt ? null : zeile.querySelector<HTMLElement>('[data-aufklappen][aria-expanded="false"]')
  return griff ? { art: 'aufklappen', griff } : { art: 'warten' }
}

export function useNeueZeile() {
  const [ziel, setZiel] = useState<number | null>(null)
  useEffect(() => {
    if (ziel == null) return
    let versuche = 0
    let geklappt = false
    const zeitgeber = setInterval(() => {
      const zeile = document.querySelector<HTMLElement>(`[data-zeile="${ziel}"]`)
      const s = naechsterSchritt(zeile, geklappt)
      if (s.art === 'fokus') {
        clearInterval(zeitgeber)
        zeile!.scrollIntoView({ block: 'center' })
        s.feld.focus()
        s.feld.select?.()
        setZiel(null)
      } else if (s.art === 'aufklappen') {
        geklappt = true
        s.griff.click()
      } else if (++versuche > 60) {
        clearInterval(zeitgeber)
        setZiel(null)
      }
    }, 50)
    return () => clearInterval(zeitgeber)
  }, [ziel])
  return useCallback((id: number | null | undefined) => { if (id != null) setZiel(Number(id)) }, [])
}
