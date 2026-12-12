/**
 * Köpfe aus dem Stab (Plan "CutSheet Seitenaufbau - Stammdaten", AP ST3,
 * Rechenregeln R-8 und R-9).
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { koepfe, kopfNamen, gruppeDerRolle, ROLLEN, type StabZeile, type Gruppe } from '../lib/koepfe'

let naechsteId = 1
const z = (role: string, name: string, mehr: Partial<StabZeile> = {}): StabZeile =>
  ({ id: naechsteId++, role, name, unit_id: null, all_units: false, sort_order: 0, ...mehr })

describe('R-8: Rollen je Gruppe', () => {
  const tabelle: [string, Gruppe | null][] = [
    ['Regie', 'regie'], ['Regisseur', 'regie'], ['Regisseurin', 'regie'], ['Director', 'regie'],
    ['Drehbuch', 'drehbuch'], ['Drehbuchautor', 'drehbuch'], ['Drehbuchautorin', 'drehbuch'], ['Autor', 'drehbuch'],
    ['Autorin', 'drehbuch'], ['Screenwriter', 'drehbuch'], ['Writer', 'drehbuch'],
    ['Produzent', 'produktion'], ['Produzentin', 'produktion'], ['Producer', 'produktion'],
    ['Bildgestaltung', 'bildgestaltung'], ['Director of Photography', 'bildgestaltung'], ['DoP', 'bildgestaltung'],
    ['Kamera', 'bildgestaltung'], ['Kameramann', 'bildgestaltung'], ['Kamerafrau', 'bildgestaltung'], ['Cinematographer', 'bildgestaltung'],
    // Groß- und Kleinschreibung egal
    ['REGISSEURIN', 'regie'], ['dop', 'bildgestaltung'],
    // Nicht dazu
    ['Regie 2. Unit', null], ['Kamera 2. Unit', null], ['Kamera 2U', null], ['Art Director', null],
    ['Regieassistenz', null], ['1. Kameraassistenz', null], ['Herstellungsleitung', null], ['', null],
  ]
  it.each(tabelle)('%s -> %s', (rolle, gruppe) => {
    expect(gruppeDerRolle(rolle)).toBe(gruppe)
  })

  it('jede Rolle der Liste landet in genau ihrer Gruppe', () => {
    for (const [g, rollen] of Object.entries(ROLLEN)) {
      for (const r of rollen) expect(koepfe([z(r, 'X')], {})[g as Gruppe].personen).toHaveLength(1)
    }
  })
})

describe('R-8: Units', () => {
  it('ein Eintrag nur an einer Nebeneinheit zählt nicht, mit all_units schon', () => {
    const k = koepfe([
      z('Regie', 'Nur 2. Unit', { unit_id: 9, unit_is_main: false }),
      z('Kamera', 'Alle Units', { unit_id: null, all_units: true }),
      z('Produzent', 'Haupteinheit ausdrücklich', { unit_id: 3, unit_is_main: true }),
    ], {})
    expect(k.regie.personen).toEqual([])
    expect(k.bildgestaltung.personen.map((p) => p.name)).toEqual(['Alle Units'])
    expect(k.produktion.personen.map((p) => p.name)).toEqual(['Haupteinheit ausdrücklich'])
  })
})

describe('R-8: Personen', () => {
  it('zwei Personen in einer Gruppe nach sort_order', () => {
    const k = koepfe([z('Produzentin', 'Zweite', { sort_order: 2 }), z('Produzent', 'Erster', { sort_order: 1 })], {})
    expect(k.produktion.personen.map((p) => p.name)).toEqual(['Erster', 'Zweite'])
    expect(kopfNamen(k).produktion).toBe('Erster, Zweite')
  })

  it('eine Person in zwei Gruppen (Gerwig, Little Women: Regie und Drehbuch)', () => {
    const regie = z('Regie', 'Greta Gerwig')
    const buch = z('Drehbuch', 'Greta Gerwig')
    const k = koepfe([regie, buch], {})
    expect(k.regie.personen).toEqual([{ crew_id: Number(regie.id), name: 'Greta Gerwig' }])
    expect(k.drehbuch.personen).toEqual([{ crew_id: Number(buch.id), name: 'Greta Gerwig' }])
  })

  it('ein Eintrag ohne Namen ist keine Person', () => {
    expect(koepfe([z('Regie', '  ')], { director: 'Alt' }).regie).toEqual({ personen: [], rueckfall: 'Alt' })
  })
})

describe('R-9: Rückfall', () => {
  const spalten = { director: 'Regie Alt', producer: 'Produktion Alt', dop: 'Kamera Alt' }

  it('nur bei leerer Gruppe', () => {
    const k = koepfe([z('Regisseurin', 'Nele Brandt')], spalten)
    expect(k.regie).toEqual({ personen: [{ crew_id: expect.any(Number), name: 'Nele Brandt' }], rueckfall: null })
    expect(k.produktion).toEqual({ personen: [], rueckfall: 'Produktion Alt' })
    expect(k.bildgestaltung).toEqual({ personen: [], rueckfall: 'Kamera Alt' })
    expect(kopfNamen(k)).toEqual({ regie: 'Nele Brandt', drehbuch: '', produktion: 'Produktion Alt', bildgestaltung: 'Kamera Alt' })
  })

  it('das Drehbuch hat keinen Rückfall', () => {
    expect(koepfe([], spalten).drehbuch).toEqual({ personen: [], rueckfall: null })
  })

  it('leere Spalte ist kein Rückfall', () => {
    expect(koepfe([], { director: '  ' }).regie).toEqual({ personen: [], rueckfall: null })
  })
})

/**
 * Wie Fund 358: Kein Leser außer lib/koepfe.ts greift auf die alten Spalten
 * zu. Ausgenommen sind Kopien der ganzen Zeile (Duplizieren `original.…`,
 * Sicherung `originalProject[…]`) - sie schreiben die Spalte unverändert mit.
 */
describe('Quelltext: Leser der Köpfe', () => {
  const wurzel = path.join(__dirname, '..')
  const dateien = (ordner: string): string[] => fs.readdirSync(ordner, { withFileTypes: true }).flatMap((e) => {
    const voll = path.join(ordner, e.name)
    if (e.isDirectory()) return e.name === '__tests__' ? [] : dateien(voll)
    return e.name.endsWith('.ts') ? [voll] : []
  })
  const zugriff = /\b(project|projekt|day|p|invite)\??\.(director|producer|dop)\b|\b(project|projekt|day|p)\[['"](director|producer|dop)['"]\]/

  it('kein Zugriff auf project.director, .producer, .dop außerhalb von koepfe.ts', () => {
    const funde = dateien(wurzel)
      .filter((d) => path.basename(d) !== 'koepfe.ts')
      .flatMap((d) => fs.readFileSync(d, 'utf-8').split('\n')
        .map((zeile, i) => (zugriff.test(zeile) ? `${path.relative(wurzel, d)}:${i + 1}` : null))
        .filter(Boolean))
    expect(funde).toEqual([])
  })
})
