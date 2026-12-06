/**
 * Blöcke des Dashboards je Phase und Rolle, und ein Block, der scheitert
 * (Dashboard-Plan, AP DA5). Die Route selbst prüft datenbank.test.ts.
 */
import { describe, it, expect, vi } from 'vitest'
import { BLOECKE, gibtEs, bloeckeRechnen, type Block } from '../lib/dashboard'
import type { Phase } from '../lib/phase'

describe('Blöcke je Phase und Rolle (Tabelle "Kacheln und Standard")', () => {
  // "an" oder "wählbar" heißt: wird gerechnet; "-" heißt: null
  const erwartet: Record<Phase, Record<string, Block[]>> = {
    vorbereitung: {
      produktion: ['tag', 'vorschau', 'zutun', 'vorbereitung', 'termine', 'abteilung', 'neues'],
      nurlesen: ['tag', 'vorschau', 'zutun', 'vorbereitung', 'termine', 'neues'],
    },
    dreh: {
      produktion: ['tag', 'vorschau', 'drehstand', 'zutun', 'vorbereitung', 'post', 'termine', 'abteilung', 'neues'],
      nurlesen: ['tag', 'vorschau', 'drehstand', 'zutun', 'vorbereitung', 'post', 'termine', 'neues'],
    },
    post: {
      produktion: ['tag', 'drehstand', 'zutun', 'post', 'termine', 'neues'],
      nurlesen: ['tag', 'drehstand', 'zutun', 'post', 'termine', 'neues'],
    },
    abschluss: {
      produktion: ['drehstand', 'zutun', 'post'],
      nurlesen: ['drehstand', 'zutun', 'post'],
    },
  }
  const rollen: Array<[string, 'produktion' | 'nurlesen']> = [
    ['admin', 'produktion'], ['producer', 'produktion'], ['director', 'produktion'], ['dept_head', 'produktion'], ['read_only', 'nurlesen'],
  ]
  for (const phase of Object.keys(erwartet) as Phase[]) {
    for (const [rolle, wie] of rollen) {
      it(`${phase}, ${rolle}`, () => {
        // Regie und Abteilung haben dieselben Blöcke wie die Produktion; was sie darin sehen, entscheidet die Route
        expect(BLOECKE.filter((b) => gibtEs(b, phase, rolle))).toEqual(erwartet[phase][wie])
      })
    }
  }
})

describe('Ein Block scheitert für sich', () => {
  it('der Block wird { fehler: true } und steht im Log, die anderen kommen, null bleibt null', async () => {
    const log = vi.fn()
    const ergebnis = await bloeckeRechnen({
      tag: async () => ({ datum: '2026-12-07' }),
      zutun: async () => { throw new Error('Abfrage kaputt') },
      post: null,
    }, log)
    expect(ergebnis).toEqual({ tag: { datum: '2026-12-07' }, zutun: { fehler: true }, post: null })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]).toEqual(['[Dashboard] Block "zutun" fehlgeschlagen:', 'Abfrage kaputt'])
  })
})
