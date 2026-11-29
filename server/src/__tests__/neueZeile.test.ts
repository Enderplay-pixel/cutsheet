/**
 * Nach dem Anlegen steht der Cursor im ersten Feld der neuen Zeile (Plan
 * Kino-Ausbau, AP D10, Soll 2). Bis zum 29.11.2026 nur in Budget und Stab:
 * Figur, Darsteller, Motiv, Szene und Equipment-Posten legten eine Zeile mit
 * Platzhalter an und ließen den Cursor, wo er war. In drei der vier Seiten
 * ist die neue Zeile zugeklappt - dort gibt es das Feld erst nach dem
 * Aufklappen.
 *
 * Die Entscheidung liegt in `client/src/lib/neueZeile.ts` ohne Abhängigkeiten
 * vom Browser und wird hier geprüft; dass die Seiten sie benutzen, steht in
 * ihrem Quelltext, wie in `beschriftungen.test.ts`.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { naechsterSchritt } from '../../../client/src/lib/neueZeile'

/** Eine Zeile mit dem, was sie auf eine Suche hin findet. */
const zeile = (inhalt: { feld?: string; eingabe?: string; griff?: string }) => ({
  querySelector: (suche: string) =>
    suche.includes('data-aufklappen') ? inhalt.griff ?? null
      : suche.includes('data-erstes-feld') ? inhalt.feld ?? null
        : inhalt.eingabe ?? null,
}) as any

describe('naechsterSchritt', () => {
  it('wartet, solange die Zeile noch nicht in der Liste steht', () => {
    expect(naechsterSchritt(null, false)).toEqual({ art: 'warten' })
  })

  it('nimmt das ausgezeichnete Feld, sonst die erste Eingabe', () => {
    expect(naechsterSchritt(zeile({ feld: 'Schauplatz', eingabe: 'Nummer' }), false)).toEqual({ art: 'fokus', feld: 'Schauplatz' })
    expect(naechsterSchritt(zeile({ eingabe: 'Name' }), false)).toEqual({ art: 'fokus', feld: 'Name' })
  })

  it('klappt eine zugeklappte Zeile auf - einmal, sonst klappte der zweite Klick sie wieder zu', () => {
    expect(naechsterSchritt(zeile({ griff: 'Kopf' }), false)).toEqual({ art: 'aufklappen', griff: 'Kopf' })
    expect(naechsterSchritt(zeile({ griff: 'Kopf' }), true)).toEqual({ art: 'warten' })
    expect(naechsterSchritt(zeile({ griff: 'Kopf', feld: 'Name' }), true)).toEqual({ art: 'fokus', feld: 'Name' })
  })

  it('wartet, wenn es weder Feld noch Griff gibt', () => {
    expect(naechsterSchritt(zeile({}), false)).toEqual({ art: 'warten' })
  })
})

describe('die Seiten setzen den Cursor in die neue Zeile', () => {
  const SEITEN = path.join(__dirname, '../../../client/src/pages')
  const lies = (name: string) => fs.readFileSync(path.join(SEITEN, name), 'utf-8').replace(/\r\n/g, '\n')
  /** Der Text einer Mutation, von ihrem Namen bis zur schließenden Klammer. */
  const mutation = (text: string, name: string) => {
    const ab = text.indexOf(`const ${name} = useMutation({`)
    expect(ab, name).toBeGreaterThan(-1)
    return text.slice(ab, text.indexOf('\n  })', ab))
  }

  for (const [datei, mutationen, zeilen, zugeklappt] of [
    ['Budget.tsx', ['createLine'], ['line.id'], 0],
    ['Stabliste.tsx', ['createMutation'], ['member.id'], 0],
    ['Besetzung.tsx', ['createChar', 'createCast'], ['char.id', 'castMember.id'], 1], // beide Karten über aufklappbar()
    ['Motive.tsx', ['createMutation'], ['loc.id'], 1],
    ['Drehbuch.tsx', ['createMutation'], ['scene.id'], 1],
    ['Equipment.tsx', ['createItem'], ['item.id'], 0],
  ] as const) {
    it(`${datei}: ${mutationen.join(', ')}`, () => {
      const text = lies(datei)
      for (const m of mutationen) expect(mutation(text, m), m).toMatch(/neueZeile\(/)
      for (const z of zeilen) expect(text, z).toContain(`data-zeile={${z}}`)
      expect(text.match(/\bdata-erstes-feld\b/g) ?? []).toHaveLength(zeilen.length)
      expect(text.match(/\bdata-aufklappen\b/g) ?? []).toHaveLength(zugeklappt)
    })
  }

  it('Drehbuch: ein Filter, der die neue Szene versteckt, fällt weg', () => {
    expect(mutation(lies('Drehbuch.tsx'), 'createMutation')).toMatch(/setFilterType\('all'\)[\s\S]*setSearch\(''\)|setSearch\(''\)[\s\S]*setFilterType\('all'\)/)
  })
})
