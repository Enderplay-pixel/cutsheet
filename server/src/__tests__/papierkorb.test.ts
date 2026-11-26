import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { erkenneZiel, OHNE_PAPIERKORB } from '../middleware/papierkorbWaechter'
import { BEOBACHTET, AUFBEWAHRUNG_TAGE } from '../lib/papierkorb'

/**
 * Der Wächter entscheidet allein am Pfad, ob er sichert. Diese Entscheidung
 * muss stimmen: Zu wenig heisst, dass ein gelöschter Eintrag weg ist. Zu viel
 * heisst, dass eine Verknüpfung als eigener Eintrag im Papierkorb landet und
 * beim Zurückholen Unsinn anrichtet.
 */
describe('Was in den Papierkorb gehört', () => {
  it('erkennt die beobachteten Entitäten', () => {
    expect(erkenneZiel('/scenes/42')).toEqual({ tabelle: 'scenes', id: 42 })
    expect(erkenneZiel('/crew/7')).toEqual({ tabelle: 'crew', id: 7 })
    expect(erkenneZiel('/cast/3')).toEqual({ tabelle: 'cast', id: 3 })
    expect(erkenneZiel('/shoot-days/1')).toEqual({ tabelle: 'shoot_days', id: 1 })
    expect(erkenneZiel('/budget-lines/99')).toEqual({ tabelle: 'budget_lines', id: 99 })
    expect(erkenneZiel('/equipment-items/5')).toEqual({ tabelle: 'equipment_items', id: 5 })
    // Banner im Stäbchenplan (AP A2)
    expect(erkenneZiel('/shoot-day-banners/4')).toEqual({ tabelle: 'shoot_day_banners', id: 4 })
  })

  it('erkennt auch Löschpfade unter dem Projekt (Komparsen, Fahrzeuge)', () => {
    // Testbericht SALZWIND: gelöschte Kinderkomparsin nicht im Papierkorb
    expect(erkenneZiel('/projects/3/extras/7')).toEqual({ tabelle: 'extras', id: 7 })
    expect(erkenneZiel('/projects/3/vehicles/2')).toEqual({ tabelle: 'vehicles', id: 2 })
    // Seit AP D2 auch Casting-Anfragen
    expect(erkenneZiel('/projects/3/casting-anfragen/2')).toEqual({ tabelle: 'casting_requests', id: 2 })
    expect(erkenneZiel('/projects/abc/extras/7')).toBeNull()
  })

  it('lässt Verknüpfungen in Ruhe', () => {
    // Eine Rolle aus einer Szene nehmen ist eine Änderung, kein Verlust.
    expect(erkenneZiel('/scenes/4/characters/7')).toBeNull()
    expect(erkenneZiel('/scenes/4/inventory/7')).toBeNull()
    expect(erkenneZiel('/shoot-days/4/scenes/7')).toBeNull()
    expect(erkenneZiel('/call-sheets/4/entries/7')).toBeNull()
  })

  it('erkennt, was bis AP D2 am Papierkorb vorbei gelöscht wurde', () => {
    expect(erkenneZiel('/events/3')).toEqual({ tabelle: 'project_events', id: 3 })
    expect(erkenneZiel('/expenses/3')).toEqual({ tabelle: 'expenses', id: 3 })
    expect(erkenneZiel('/blackout-dates/3')).toEqual({ tabelle: 'cast_blackout_dates', id: 3 })
    expect(erkenneZiel('/moodboard/3')).toEqual({ tabelle: 'moodboard_items', id: 3 })
    expect(erkenneZiel('/timesheets/3')).toEqual({ tabelle: 'timesheets', id: 3 })
    expect(erkenneZiel('/camera-takes/3')).toEqual({ tabelle: 'camera_takes', id: 3 })
    expect(erkenneZiel('/projects/1/music-cues/3')).toEqual({ tabelle: 'music_cues', id: 3 })
    expect(erkenneZiel('/projects/1/reisen/3')).toEqual({ tabelle: 'trips', id: 3 })
    // Zweiteilige Namen
    expect(erkenneZiel('/creator/videos/3')).toEqual({ tabelle: 'creator_videos', id: 3 })
    expect(erkenneZiel('/projects/1/email/groups/2')).toEqual({ tabelle: 'email_groups', id: 2 })
    expect(erkenneZiel('/projects/1/email/outbox/2')).toBeNull()
    expect(erkenneZiel('/creator/unbekannt/3')).toBeNull()
  })

  /**
   * Keine Löschroute wird vergessen (AP D2): Jede `router.delete` in
   * `routes/` geht über den Papierkorb oder steht mit Grund in
   * `OHNE_PAPIERKORB`. Vorher fand der Testbericht SALZWIND über zwanzig
   * Arten von Einträgen, die nach einem Klick weg waren.
   */
  it('kennt zu jeder Löschroute den Papierkorb oder einen Grund dagegen', () => {
    const ordner = path.join(__dirname, '..', 'routes')
    const routen: string[] = []
    for (const datei of fs.readdirSync(ordner).filter((d) => d.endsWith('.ts'))) {
      const text = fs.readFileSync(path.join(ordner, datei), 'utf8')
      for (const m of text.matchAll(/router\.delete\(\s*'([^']+)'/g)) routen.push(m[1])
    }
    expect(routen.length).toBeGreaterThan(70)
    const offen = routen.filter((r) => !OHNE_PAPIERKORB[r] && !erkenneZiel(r.replace(/:[A-Za-z]+/g, '7')))
    expect(offen).toEqual([])
    // Und keine Ausnahme für eine Route, die es nicht mehr gibt
    expect(Object.keys(OHNE_PAPIERKORB).filter((r) => !routen.includes(r))).toEqual([])
  })

  it('lässt alles in Ruhe, was nicht in der Liste steht', () => {
    for (const pfad of ['/invoices/3', '/email/outbox/5', '/companies/1', '/sessions/abc']) {
      expect(erkenneZiel(pfad), pfad).toBeNull()
    }
  })

  it('verlangt eine echte Kennung', () => {
    expect(erkenneZiel('/scenes/abc')).toBeNull()
    expect(erkenneZiel('/scenes/0')).toBeNull()
    expect(erkenneZiel('/scenes/-1')).toBeNull()
    expect(erkenneZiel('/scenes/')).toBeNull()
    expect(erkenneZiel('/scenes')).toBeNull()
  })

  it('verträgt einen führenden Schrägstrich oder keinen', () => {
    expect(erkenneZiel('scenes/42')).toEqual({ tabelle: 'scenes', id: 42 })
    expect(erkenneZiel('//scenes/42')).toEqual({ tabelle: 'scenes', id: 42 })
  })

  it('kennt zu jeder gesicherten Tabelle einen lesbaren Namen und ein Titelfeld', () => {
    for (const [tabelle, muster] of Object.entries(BEOBACHTET)) {
      expect(muster.bezeichnung, tabelle).toBeTruthy()
      expect(muster.titelfeld, tabelle).toBeTruthy()
      expect(muster.bezeichnung, tabelle).not.toMatch(/[–—]/)
    }
  })

  it('bewahrt lange genug auf, um einen Fehler zu bemerken', () => {
    expect(AUFBEWAHRUNG_TAGE).toBeGreaterThanOrEqual(14)
  })
})
