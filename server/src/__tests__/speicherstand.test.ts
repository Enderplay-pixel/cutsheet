/**
 * Beim Schließen des Tabs verliert das Feld mit dem Fokus ihn zuerst, damit
 * auch Felder speichern, die beim Verlassen speichern (Plan Kino-Ausbau, AP D1).
 *
 * Anlass: Abnahme am 29.11.2026. Nach "Geburtsdatum tippen, Tab" steht der
 * Fokus auf dem Kalendersymbol im Datumsfeld. Chrome nennt als aktives
 * Element weiter das Feld, aber `blur()` darauf tut nichts - neu geladen war
 * das Datum weg, 6 von 6 Mal (Fund 348).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { allesSofortSenden } from '../../../client/src/lib/speicherstand'

function seite(blurWirkt: boolean) {
  const doc: any = { body: { append() {} }, activeElement: null }
  doc.createElement = () => ({ style: {}, setAttribute() {}, remove() {}, focus() { doc.activeElement = this } })
  const feld: any = { blur() { if (blurWirkt) doc.activeElement = doc.body } }
  doc.activeElement = feld
  ;(globalThis as any).document = doc
  return { doc, feld }
}

describe('Fokus lösen beim Schließen', () => {
  afterEach(() => { delete (globalThis as any).document })

  it('löst ein gewöhnliches Feld mit blur()', () => {
    const { doc } = seite(true)
    allesSofortSenden(true)
    expect(doc.activeElement).toBe(doc.body)
  })

  it('löst auch ein Datumsfeld, dessen Kalendersymbol den Fokus hat', () => {
    const { doc, feld } = seite(false)
    allesSofortSenden(true)
    expect(doc.activeElement).not.toBe(feld)
  })

  it('lässt den Fokus beim bloßen Ausblenden', () => {
    const { doc, feld } = seite(true)
    allesSofortSenden(false)
    expect(doc.activeElement).toBe(feld)
  })
})
