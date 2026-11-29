/**
 * Was getippt, aber noch nicht gespeichert ist, übersteht die Antwort des
 * Servers (Plan Kino-Ausbau, AP D1).
 *
 * Anlass: Abnahme am 29.11.2026. Im Kopf der Dispo ging "Mittag ab" verloren,
 * wenn man die Felder zügig nacheinander füllte - 3 von 3 Mal bei 350 ms
 * zwischen den Feldern. Das Speichern von "Frühstück ab" kam zurück, und das
 * Formular wurde durch den Serverstand ersetzt; das nächste Feld schickte den
 * Verlust dann mit.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { mitOffenen, ohneGesendete } from '../../../client/src/lib/offeneFelder'

describe('offene Felder', () => {
  it('legt das Offene über den Serverstand', () => {
    expect(mitOffenen({ breakfast_call: 420, lunch_call: 0, basecamp: 'Schulhof' }, { lunch_call: 780 }))
      .toEqual({ breakfast_call: 420, lunch_call: 780, basecamp: 'Schulhof' })
    expect(mitOffenen({ lunch_call: 780 }, {})).toEqual({ lunch_call: 780 })
  })

  it('nach dem Speichern fällt weg, was gesendet wurde - nicht, was seitdem weitergetippt ist', () => {
    const gesendet = { breakfast_call: 420, basecamp: 'Schul' }
    expect(ohneGesendete({ breakfast_call: 420, basecamp: 'Schulhof', lunch_call: 780 }, gesendet))
      .toEqual({ basecamp: 'Schulhof', lunch_call: 780 })
    expect(ohneGesendete({ breakfast_call: 420 }, gesendet)).toEqual({})
    // Geleert ist auch ein Wert
    expect(ohneGesendete({ notes: '' }, { notes: 'alt' })).toEqual({ notes: '' })
    expect(ohneGesendete({ notes: '' }, { notes: '' })).toEqual({})
  })

  it('der Kopf der Dispo übernimmt den Serverstand nur mit dem Offenen darüber', () => {
    const seite = fs.readFileSync(path.join(__dirname, '../../../client/src/pages/Tagesdispo.tsx'), 'utf-8')
    expect(seite).toMatch(/setHeaderForm\(mitOffenen\(/)
    expect(seite).toMatch(/kopfOffen\.current = ohneGesendete\(kopfOffen\.current,/)
  })
})
