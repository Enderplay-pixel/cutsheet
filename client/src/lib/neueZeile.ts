/**
 * Nach dem Anlegen steht der Cursor im ersten Feld der neuen Zeile, der
 * Platzhaltertext ("Neue Position", "Neues Mitglied") ist markiert, und die
 * Zeile ist im Bild (Plan Kino-Ausbau, AP D10). Vorher musste man die neue
 * Zeile suchen und anklicken - im Budget lag sie oft außerhalb des Bildes.
 *
 * Die Zeile trägt `data-zeile="<id>"`, das Feld `data-erstes-feld`
 * (sonst gilt das erste Eingabefeld der Zeile). Die Zeile erscheint erst,
 * wenn die Liste neu geladen ist - deshalb wird kurz nachgesehen.
 */
import { useCallback, useEffect, useState } from 'react'

export function useNeueZeile() {
  const [ziel, setZiel] = useState<number | null>(null)
  useEffect(() => {
    if (ziel == null) return
    let versuche = 0
    const zeitgeber = setInterval(() => {
      const zeile = document.querySelector<HTMLElement>(`[data-zeile="${ziel}"]`)
      const feld = zeile?.querySelector<HTMLInputElement>('[data-erstes-feld]')
        ?? zeile?.querySelector<HTMLInputElement>('input:not([type=checkbox]):not([disabled]), textarea')
      if (zeile && feld) {
        clearInterval(zeitgeber)
        zeile.scrollIntoView({ block: 'center' })
        feld.focus()
        feld.select?.()
        setZiel(null)
      } else if (++versuche > 60) {
        clearInterval(zeitgeber)
        setZiel(null)
      }
    }, 50)
    return () => clearInterval(zeitgeber)
  }, [ziel])
  return useCallback((id: number | null | undefined) => { if (id != null) setZiel(Number(id)) }, [])
}
