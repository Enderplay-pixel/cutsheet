/**
 * Einführung des Dashboards (Plan "CutSheet Seitenaufbau - Dashboard", AP DA7).
 *
 * Jeder Schritt trägt `nurMitZiel`: Fehlt sein Ziel auf der Seite, fällt er
 * stillschweigend weg; bis DA7 las kein Test die Anker (gemessen am 30.11.2026). Dieser Test
 * hält die Ziele des Schlüssels '' gegen die Anker in components/dashboard,
 * ohne CreatorDashboard.tsx (das hat seine eigene Einführung 'creator:' mit
 * eigenen Ankern). "hilfe" und "anordnen" sind Knöpfe der Kopfleiste und stehen
 * dort für jede Seite (components/layout/TopBar.tsx).
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { uebersicht } from '../../../client/src/lib/texte/einfuehrungen/uebersicht'

const client = path.join(__dirname, '../../../client/src')

/** Alle Anker einer Datei: `data-einfuehrung="x"` und `<Kachel id="x"` (Kachel setzt ihn selbst) */
function anker(datei: string): Set<string> {
  const text = fs.readFileSync(datei, 'utf-8')
  const gefunden = new Set<string>()
  for (const m of text.matchAll(/data-einfuehrung="([^"]+)"/g)) gefunden.add(m[1])
  for (const m of text.matchAll(/<Kachel\s+id="([^"]+)"/g)) gefunden.add(m[1])
  return gefunden
}

const ordner = path.join(client, 'components/dashboard')
const dashboard = new Set(fs.readdirSync(ordner).filter(f => f.endsWith('.tsx') && f !== 'CreatorDashboard.tsx').flatMap(f => [...anker(path.join(ordner, f))]))
const kopfleiste = anker(path.join(client, 'components/layout/TopBar.tsx'))
const KOPFLEISTE = ['hilfe', 'anordnen']

const ziele = (uebersicht[''] ?? []).map(s => s.ziel).filter((z): z is string => !!z)

describe('Einführung des Dashboards', () => {
  it('hat Schritte, und jeder zeigt auf ein Ziel', () => {
    expect(ziele.length).toBeGreaterThan(10)
    expect(ziele.length).toBe((uebersicht[''] ?? []).length)
  })

  it('jeder Schritt fällt ohne Ziel weg (nurMitZiel), die anderen Seiten nicht', () => {
    expect((uebersicht[''] ?? []).filter(s => !s.nurMitZiel)).toEqual([])
    const andere = Object.entries(uebersicht).filter(([k]) => k !== '').flatMap(([, s]) => s)
    expect(andere.filter(s => s.nurMitZiel)).toEqual([])
  })

  it('jedes Ziel einer Kachel gibt es als Anker in components/dashboard', () => {
    const fehlen = ziele.filter(z => !KOPFLEISTE.includes(z)).filter(z => !z.split('|').some(x => dashboard.has(x)))
    expect(fehlen).toEqual([])
  })

  it('"hilfe" und "anordnen" stehen in der Kopfleiste', () => {
    for (const z of KOPFLEISTE.filter(x => ziele.includes(x))) expect(kopfleiste.has(z)).toBe(true)
  })

  it('jede Kachel der Tabelle hat einen Schritt', () => {
    const kacheln = ['tag', 'zutun', 'drehstand', 'vorbereitung', 'vorschau', 'post', 'abteilung', 'geld', 'termine', 'neues', 'arbeitsplatz']
    expect(kacheln.filter(k => !ziele.includes(k))).toEqual([])
  })
})
