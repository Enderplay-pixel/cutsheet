/**
 * Auftraggeber bei Werbung (Plan "CutSheet Seitenaufbau - Stammdaten", E6,
 * AP ST6): Die Stammdaten zeigen das Feld nur bei Werbe- und Imagefilm, und
 * eine neue Rechnung schlägt nach der Wahl des Projekts dessen Auftraggeber
 * vor.
 */
import { describe, it, expect } from 'vitest'
import { auftraggeberNachProjekt, mitAuftraggeber } from '../../../client/src/lib/auftraggeber'

describe('Auftraggeber bei Werbung (AP ST6)', () => {
  it('gibt es nur bei Werbe- und Imagefilm', () => {
    expect(['Werbefilm', 'Imagefilm', ' Werbefilm '].map(mitAuftraggeber)).toEqual([true, true, true])
    expect(['Spielfilm', 'Kurzfilm', 'Dokumentation', 'YouTube-Video', '', null, undefined].map(mitAuftraggeber))
      .toEqual([false, false, false, false, false, false, false])
  })

  it('schlägt in der Rechnung den Auftraggeber des Projekts vor', () => {
    const kunden = [{ id: 3 }, { id: 5 }]
    expect(auftraggeberNachProjekt(null, { client_id: 5 }, kunden)).toBe(5)
    expect(auftraggeberNachProjekt(undefined, { client_id: 5 }, kunden)).toBe(5)
    // Eine getroffene Wahl bleibt
    expect(auftraggeberNachProjekt(3, { client_id: 5 }, kunden)).toBe(3)
    expect(auftraggeberNachProjekt(3, undefined, kunden)).toBe(3)
    // Projekt ohne Auftraggeber, kein Projekt
    expect(auftraggeberNachProjekt(null, { client_id: null }, kunden)).toBeNull()
    expect(auftraggeberNachProjekt(null, undefined, kunden)).toBeNull()
    // Nicht in der Auswahl der Firma (archiviert): kein Vorschlag
    expect(auftraggeberNachProjekt(null, { client_id: 9 }, kunden)).toBeNull()
  })
})
