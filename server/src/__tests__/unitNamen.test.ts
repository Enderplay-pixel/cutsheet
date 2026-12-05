/**
 * Ein Tag einer anderen Unit trägt überall ihr Kürzel (Plan Kino-Ausbau, AP C2).
 *
 * Anlass: Abnahme am 29.11.2026. Am 04.03. drehten Haupteinheit und 2. Unit;
 * Komparsen, Catering, Check-in, Stundenzettel, Tagesbericht und
 * Kameraberichte boten "DT 4 - Do., 04.03." und "DT 1 - Do., 04.03." an -
 * ohne zu sagen, welcher Tag der 2. Unit gehört.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const seite = (name: string) => fs.readFileSync(path.join(__dirname, '../../../client/src/pages', name), 'utf-8')

describe('Tage in Auswahllisten', () => {
  for (const name of ['CateringListe', 'CheckinBoard', 'Komparsen', 'Tagesbericht', 'Terminkalender', 'Drehbuch', 'DisposUebersicht', 'Timesheets']) {
    it(`${name} nennt die Unit`, () => {
      const t = seite(`${name}.tsx`)
      expect(t).toMatch(/tagNummer\(/)
      // Die nackte Nummer steht nirgends mehr in einem Text
      expect(t).not.toMatch(/replace\('\{n\}', String\((d|tag|selectedDay|shootDay|selectedShootDay)\.day_number\)\)/)
      expect(t).not.toMatch(/DT (\$)?\{(d|selectedDay)\.day_number\}/)
      expect(t).not.toMatch(/\} \{t\.day_number\}/)
    })
  }

  it('Kameraberichte listen Daten und setzen das Kürzel davor', () => {
    expect(seite('Kameraberichte.tsx')).toMatch(/unitKuerzel\(d\)/)
  })

  it('die Übersicht der Dispos bekommt die Unit vom Server', () => {
    const route = fs.readFileSync(path.join(__dirname, '../routes/fahrdispo.ts'), 'utf-8')
    const teil = route.slice(route.indexOf("'/projects/:projectId/dispos'"), route.indexOf("'/projects/:projectId/dispos'") + 900)
    expect(teil).toMatch(/unit_short/)
    expect(teil).toMatch(/unit_is_main/)
  })

  // Seitenaufbau Dashboard, M8 und AP DA1: Die Kopfleiste nannte einen Tag
  // der 2. Unit "Drehtag 1", ohne Kürzel
  it('die Kopfleiste nennt den nächsten Tag mit seiner Unit', () => {
    const kopf = fs.readFileSync(path.join(__dirname, '../../../client/src/components/layout/TopBar.tsx'), 'utf-8')
    expect(kopf).toMatch(/unitKuerzel\(naechster\)/)
    expect(kopf).toMatch(/mitUnit\(/)
    expect(kopf).not.toMatch(/String\(stats\.next_shoot_day\.day_number\)/)
  })
})
