/**
 * Die Sätze der offenen Punkte im Client (client/src/lib/texte/OffenePunkte.ts)
 * gegen die Codes des Servers (lib/offenePunkte.ts), Dashboard-Plan AP DA4:
 * jeder Code hat seinen Satz in drei Sprachen, keiner fehlt, keiner ist
 * übrig, und jede Sprache kennt dieselben Platzhalter. Ob die Platzhalter zu
 * den Werten passen, prüft datenbank.test.ts an echten Punkten.
 */
import { describe, it, expect } from 'vitest'
import { offenePunkteT } from '../../../client/src/lib/texte/OffenePunkte'
import { PUNKT_CODES } from '../lib/offenePunkte'

const SPRACHEN = ['de', 'en', 'fr'] as const
const platzhalter = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('Offene Punkte: Codes und Texte', () => {
  it('jeder Code des Servers hat genau einen Eintrag im Client', () => {
    expect(Object.keys(offenePunkteT).sort()).toEqual([...PUNKT_CODES].sort())
  })

  it('jeder Satz steht in drei Sprachen, mit denselben Platzhaltern', () => {
    const luecken: string[] = []
    for (const [code, eintrag] of Object.entries(offenePunkteT) as Array<[string, Record<string, Record<string, string>>]>) {
      for (const [feld, text] of Object.entries(eintrag)) {
        for (const lang of SPRACHEN) {
          if (!String(text[lang] ?? '').trim()) luecken.push(`${code}.${feld}.${lang} leer`)
          if (platzhalter(text[lang]).join() !== platzhalter(text.de).join()) luecken.push(`${code}.${feld}.${lang} hat andere Platzhalter`)
          if (text[lang].includes('–') || text[lang].includes('—')) luecken.push(`${code}.${feld}.${lang} hat einen Gedankenstrich`)
        }
      }
    }
    expect(luecken).toEqual([])
  })
})
