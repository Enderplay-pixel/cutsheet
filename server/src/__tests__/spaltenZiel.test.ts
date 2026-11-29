/**
 * Ziehen in der Spaltenansicht: Die Szene landet dort, wo sie losgelassen
 * wird - nicht nur am richtigen Tag (Fund 352).
 *
 * Anlass: Abnahme am 29.11.2026, zwanzig Züge nacheinander. Der Tag stimmte
 * jedes Mal, die Stelle im Tag in einem von zwanzig Fällen: Die Seite schickte
 * immer `sortOrder: 0`, und bei gleicher Nummer entschied die Zeilenkennung.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { vorInSpalte } from '../../../client/src/lib/spaltenZiel'

const karten = [{ id: 7, mitte: 365 }, { id: 1, mitte: 415 }, { id: 9, mitte: 465 }]

describe('Stelle in der Zielspalte', () => {
  it('vor der ersten Karte, deren Mitte unter dem Losgelassenen liegt', () => {
    expect(vorInSpalte(karten, 4, 350)).toBe(7)
    expect(vorInSpalte(karten, 4, 380)).toBe(1)
    expect(vorInSpalte(karten, 4, 440)).toBe(9)
  })

  it('unter der letzten Karte und in einer leeren Spalte ans Ende', () => {
    expect(vorInSpalte(karten, 4, 470)).toBeNull()
    expect(vorInSpalte([], 4, 300)).toBeNull()
  })

  it('zählt die gezogene Szene selbst nicht mit (zweiter Teil einer geteilten)', () => {
    expect(vorInSpalte(karten, 1, 380)).toBe(9)
  })
})

describe('Drehplan', () => {
  const seite = fs.readFileSync(path.join(__dirname, '../../../client/src/pages/Drehplan.tsx'), 'utf-8')

  it('verschiebt über denselben Weg wie das Board, mit Stelle', () => {
    expect(seite).toMatch(/api\.drehplan\.verschieben\(/)
    expect(seite).toMatch(/vorInSpalte\(/)
    expect(seite).not.toMatch(/sortOrder: 0/)
  })
})
