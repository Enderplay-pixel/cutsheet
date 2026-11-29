/**
 * Die Kalkulation einer Großproduktion öffnet in unter zwei Sekunden
 * (Abnahme, Teil 4 Stabilität).
 *
 * Anlass: Abnahme am 29.11.2026, 265 Zeilen: 2,0 bis 2,4 Sekunden im gebauten
 * Client, 6,6 im Entwicklungsbetrieb. Jede Zeile legte die Einträge ihrer
 * geschlossenen Auswahl an, und das Kästchen maß je Zeile eine Animation.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const t = fs.readFileSync(path.join(__dirname, '../../../client/src/pages/Budget.tsx'), 'utf-8')
const zeile = t.slice(t.indexOf('function BudgetLineRow'), t.indexOf('* Raten eines Geldgebers'))

describe('Budgetzeile', () => {
  it('legt die Einträge einer Auswahl erst beim Aufklappen an', () => {
    expect(t).toMatch(/\{offen && \(\s*<SelectContent>/)
    expect(zeile).not.toMatch(/<Select\b|<SelectContent/)
    expect(zeile.match(/<ZeilenAuswahl/g)).toHaveLength(2)
  })

  it('markiert mit einem schlichten Kästchen', () => {
    expect(zeile).toMatch(/<input type="checkbox" checked=\{markiert\}/)
  })
})
