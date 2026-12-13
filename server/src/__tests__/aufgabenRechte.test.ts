/**
 * Rechte an einer Aufgabe (Aufgaben-Plan AU2, Entscheidung E2): je Rolle eine
 * eigene und eine fremde Aufgabe.
 */
import { describe, it, expect } from 'vitest'
import { darfAendern, darfSehen, type AufgabenKonto } from '../lib/aufgabenRechte'

// Konto 6 ist im Stab Person 60 in der Kamera
const konto = (rolle: string | null, mehr: Partial<AufgabenKonto> = {}): AufgabenKonto =>
  ({ rolle, kontoId: 6, personen: [60], abteilungen: ['Kamera'], ...mehr })

const fremd = { created_by: 4, assignee_crew_id: 70, assignee_user_id: null, department: 'Produktion' }
const angelegt = { ...fremd, created_by: 6 }
const meinePerson = { ...fremd, assignee_crew_id: 60 }
const meinKonto = { ...fremd, assignee_crew_id: null, assignee_user_id: 6 }
const meineAbteilung = { ...fremd, department: 'Kamera' }
const nurAbteilung = { created_by: 4, assignee_crew_id: null, assignee_user_id: null, department: 'Kamera' }

describe('Rechte an einer Aufgabe (AU2)', () => {
  it('Admin, Produktion und Regie sehen und ändern alles - auch ein globaler Admin ohne Person im Stab', () => {
    for (const rolle of ['admin', 'producer', 'director']) {
      expect([darfSehen(konto(rolle), fremd), darfAendern(konto(rolle), fremd)], rolle).toEqual([true, true])
    }
    const globalerAdmin = konto('admin', { kontoId: 1, personen: [], abteilungen: [] })
    expect([darfSehen(globalerAdmin, fremd), darfAendern(globalerAdmin, fremd)]).toEqual([true, true])
  })

  it('Abteilungsleitung sieht alles, ändert nur, was sie angelegt hat, was ihr zugewiesen ist oder ihrer Abteilung gehört', () => {
    const k = konto('dept_head')
    expect(darfSehen(k, fremd)).toBe(true)
    expect(darfAendern(k, fremd)).toBe(false)
    for (const t of [angelegt, meinePerson, meinKonto, meineAbteilung, nurAbteilung]) expect(darfAendern(k, t)).toBe(true)
    // Die Abteilung der Aufgabe zählt, nicht ein Name als Text
    expect(darfAendern(k, { ...fremd, assignee_crew_id: null })).toBe(false)
  })

  it('Abteilungsleitung, deren Person keine Abteilung hat (oder ohne Person im Stab): nur Angelegtes und Zugewiesenes', () => {
    const k = konto('dept_head', { abteilungen: [] })
    expect(darfAendern(k, meineAbteilung)).toBe(false)
    expect(darfAendern(k, nurAbteilung)).toBe(false)
    expect([darfAendern(k, angelegt), darfAendern(k, meinePerson)]).toEqual([true, true])
    const ohnePerson = konto('dept_head', { personen: [], abteilungen: [] })
    expect([darfAendern(ohnePerson, meinePerson), darfAendern(ohnePerson, meinKonto), darfAendern(ohnePerson, angelegt)]).toEqual([false, true, true])
    // Eine Aufgabe ohne Abteilung gehört keiner Abteilung
    expect(darfAendern(k, { ...nurAbteilung, department: '' })).toBe(false)
  })

  it('Nur lesen sieht nur, was der eigenen Person zugewiesen ist, und ändert nichts', () => {
    const k = konto('read_only')
    expect([darfSehen(k, meinePerson), darfSehen(k, meinKonto)]).toEqual([true, true])
    // Weder die eigene Abteilung noch Angelegtes noch Fremdes
    for (const t of [fremd, angelegt, meineAbteilung, nurAbteilung]) expect(darfSehen(k, t)).toBe(false)
    for (const t of [fremd, meinePerson, meinKonto]) expect(darfAendern(k, t)).toBe(false)
  })

  it('kein Mitglied: nichts', () => {
    expect([darfSehen(konto(null), meinePerson), darfAendern(konto(null), angelegt)]).toEqual([false, false])
  })
})
