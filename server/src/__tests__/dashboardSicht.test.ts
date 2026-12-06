/**
 * Ordnen, ein- und ausblenden auf dem Dashboard (Plan "CutSheet Seitenaufbau
 * - Dashboard", AP DA6). Die Tabelle "Kacheln und Standard" des Plans steht
 * hier wörtlich als Erwartung; client/src/lib/dashboardSicht.ts muss sie
 * treffen, und die Route (lib/dashboard.ts) muss genau dieselben Blöcke
 * rechnen.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { standardSicht, reihenfolge, KACHELN, type Phase } from '../../../client/src/lib/dashboardSicht'
import {
  ordnen, sichtLesen, istSichtbar, sichtSetzen, sichtAbweichend, inSpalteVerschieben, type BlockSicht,
} from '../../../client/src/lib/bloeckeOrdnen'
import { BLOECKE, gibtEs } from '../lib/dashboard'

const client = (name: string) => fs.readFileSync(path.join(__dirname, '../../../client/src', name), 'utf-8')

const PHASEN: Phase[] = ['vorbereitung', 'dreh', 'post', 'abschluss']
const ROLLEN = ['producer', 'director', 'dept_head', 'read_only'] as const

/** "an" vor dem Strich, "wählbar" dahinter, aus der Tabelle des Plans abgeschrieben. */
const PLAN: Record<Phase, Record<(typeof ROLLEN)[number], string>> = {
  vorbereitung: {
    producer: 'tag zutun vorbereitung vorschau geld termine neues arbeitsplatz | abteilung',
    director: 'tag zutun vorbereitung vorschau termine neues arbeitsplatz | abteilung',
    dept_head: 'tag zutun vorbereitung vorschau abteilung termine neues arbeitsplatz |',
    read_only: 'tag vorbereitung vorschau termine neues arbeitsplatz | zutun',
  },
  dreh: {
    producer: 'tag zutun drehstand vorschau geld termine neues arbeitsplatz | vorbereitung post abteilung',
    director: 'tag zutun drehstand vorschau termine neues arbeitsplatz | vorbereitung post abteilung',
    dept_head: 'tag zutun drehstand vorschau abteilung termine neues arbeitsplatz | vorbereitung post',
    read_only: 'tag drehstand vorschau termine neues arbeitsplatz | zutun vorbereitung post',
  },
  post: {
    producer: 'tag zutun drehstand post geld termine neues arbeitsplatz |',
    director: 'tag zutun drehstand post termine neues arbeitsplatz |',
    dept_head: 'tag zutun drehstand post termine neues arbeitsplatz |',
    read_only: 'tag drehstand post termine neues arbeitsplatz | zutun',
  },
  abschluss: {
    producer: 'zutun post geld arbeitsplatz | drehstand',
    director: 'zutun post arbeitsplatz | drehstand',
    dept_head: 'zutun post arbeitsplatz | drehstand',
    read_only: 'post arbeitsplatz | zutun drehstand',
  },
}

const lesen = (zeile: string) => {
  const [an, waehlbar] = zeile.split('|').map(t => t.trim().split(/\s+/).filter(Boolean))
  return { an: [...an].sort(), waehlbar: [...waehlbar].sort() }
}

/** Die Blöcke, wie die Seite sie SeitenBloecke reicht. */
const bloeckeFuer = (phase: Phase, rolle: string): BlockSicht[] => {
  const standard = standardSicht(phase, rolle)
  return reihenfolge(phase).filter(id => id in standard).map(id => ({
    id, spalte: KACHELN[id].spalte, sichtbar: standard[id], ausblendbar: KACHELN[id].ausblendbar,
  }))
}

describe('Standard je Phase und Rolle', () => {
  for (const phase of PHASEN) for (const rolle of ROLLEN) {
    it(`${phase}, ${rolle}`, () => {
      const sicht = standardSicht(phase, rolle)
      const ist = {
        an: Object.keys(sicht).filter(id => sicht[id as keyof typeof sicht]).sort(),
        waehlbar: Object.keys(sicht).filter(id => !sicht[id as keyof typeof sicht]).sort(),
      }
      expect(ist).toEqual(lesen(PLAN[phase][rolle]))
    })
  }

  it('admin ist Produktion, unbekannte Rollen lesen nur', () => {
    expect(standardSicht('dreh', 'admin')).toEqual(standardSicht('dreh', 'producer'))
    expect(standardSicht('dreh', 'gast')).toEqual(standardSicht('dreh', 'read_only'))
  })

  it('die Route rechnet genau die Blöcke, die es hier gibt', () => {
    for (const phase of PHASEN) for (const rolle of ROLLEN) for (const block of BLOECKE) {
      expect(`${phase} ${rolle} ${block} ${block in standardSicht(phase, rolle)}`)
        .toBe(`${phase} ${rolle} ${block} ${gibtEs(block, phase, rolle)}`)
    }
  })

  it('Spalten wie im Plan, nur "Alle Bereiche" lässt sich nicht ausblenden', () => {
    expect(Object.fromEntries(Object.entries(KACHELN).map(([id, k]) => [id, k.spalte]))).toEqual({
      tag: 'breit', zutun: 'schmal', drehstand: 'breit', vorbereitung: 'breit', vorschau: 'breit', post: 'breit',
      abteilung: 'schmal', geld: 'schmal', termine: 'schmal', neues: 'schmal', arbeitsplatz: 'voll',
    })
    expect(Object.entries(KACHELN).filter(([, k]) => !k.ausblendbar).map(([id]) => id)).toEqual(['arbeitsplatz'])
  })
})

describe('Reihenfolge je Phase', () => {
  it('die der Tabelle; in Post und Abschluss steht post vor dem Stand des Drehs', () => {
    expect(reihenfolge('vorbereitung')).toEqual(['tag', 'zutun', 'vorbereitung', 'vorschau', 'abteilung', 'geld', 'termine', 'neues', 'arbeitsplatz'])
    expect(reihenfolge('dreh')).toEqual(['tag', 'zutun', 'drehstand', 'vorbereitung', 'vorschau', 'post', 'abteilung', 'geld', 'termine', 'neues', 'arbeitsplatz'])
    expect(reihenfolge('post')).toEqual(['tag', 'zutun', 'post', 'drehstand', 'geld', 'termine', 'neues', 'arbeitsplatz'])
    expect(reihenfolge('abschluss')).toEqual(['zutun', 'post', 'drehstand', 'geld', 'arbeitsplatz'])
  })
})

describe('Sicht', () => {
  const sichtbare = (bloecke: BlockSicht[], sicht: Record<string, boolean>) =>
    bloecke.filter(b => istSichtbar(b, sicht)).map(b => b.id)

  it('gespeichert wird nur die Abweichung vom Standard', () => {
    const dreh = bloeckeFuer('dreh', 'producer')
    const neues = dreh.find(b => b.id === 'neues')!
    const vorbereitung = dreh.find(b => b.id === 'vorbereitung')!
    let sicht = sichtSetzen({}, neues, false)
    expect(sicht).toEqual({ neues: false })
    sicht = sichtSetzen(sicht, vorbereitung, true)
    expect(sicht).toEqual({ neues: false, vorbereitung: true })
    // Wieder wie der Standard: der Eintrag verschwindet
    expect(sichtSetzen(sicht, neues, true)).toEqual({ vorbereitung: true })
    expect(sichtAbweichend(dreh, sicht)).toBe(true)
    expect(sichtAbweichend(dreh, {})).toBe(false)
  })

  it('ausgeblendet bleibt ausgeblendet über einen Phasenwechsel', () => {
    const dreh = bloeckeFuer('dreh', 'dept_head')
    let sicht = sichtSetzen({}, dreh.find(b => b.id === 'neues')!, false)
    sicht = sichtSetzen(sicht, dreh.find(b => b.id === 'abteilung')!, false)
    // In der Post gibt es keine Abteilung; ein Schalter dort lässt ihren Eintrag stehen
    const post = bloeckeFuer('post', 'dept_head')
    expect(sichtbare(post, sicht)).not.toContain('neues')
    sicht = sichtSetzen(sicht, post.find(b => b.id === 'termine')!, false)
    expect(sicht).toEqual({ neues: false, abteilung: false, termine: false })
    // Zurück im Dreh (etwa ein Nachdreh): beide weiterhin aus
    expect(sichtbare(dreh, sicht)).not.toContain('abteilung')
    expect(sichtbare(dreh, sicht)).not.toContain('neues')
  })

  it('eine Kachel ohne Recht lässt sich nicht einblenden', () => {
    const sicht = { geld: true, abteilung: true }
    expect(sichtbare(bloeckeFuer('dreh', 'director'), sicht)).not.toContain('geld')
    expect(sichtbare(bloeckeFuer('dreh', 'read_only'), sicht)).not.toContain('abteilung')
    expect(sichtbare(bloeckeFuer('dreh', 'read_only'), sicht)).not.toContain('geld')
    // Einblendbares schon: Zu tun für Nur-lesen (E8)
    expect(sichtbare(bloeckeFuer('dreh', 'read_only'), {})).not.toContain('zutun')
    expect(sichtbare(bloeckeFuer('dreh', 'read_only'), { zutun: true })).toContain('zutun')
  })

  it('"Alle Bereiche" bleibt stehen, auch wenn die Einstellung anderes sagt', () => {
    expect(sichtbare(bloeckeFuer('dreh', 'producer'), { arbeitsplatz: false })).toContain('arbeitsplatz')
  })

  it('ohne Angaben ändert sich nichts (Tagesdispo)', () => {
    const tagesdispo: BlockSicht[] = [{ id: 'szenen' }, { id: 'personen' }]
    expect(sichtbare(tagesdispo, { szenen: false })).toEqual(['szenen', 'personen'])
    expect(sichtAbweichend(tagesdispo, { szenen: false })).toBe(false)
  })
})

describe('Unbekannte Kennungen fallen weg', () => {
  it('in der Reihenfolge: kennzahlen und lage vom alten Dashboard', () => {
    const ids = reihenfolge('dreh')
    expect(ordnen(ids, ['kennzahlen', 'neues', 'lage', 'tag', 'neues', 7])).toEqual(['neues', 'tag', ...ids.filter(id => id !== 'neues' && id !== 'tag')])
    expect(ordnen(ids, { kein: 'feld' })).toEqual(ids)
  })

  it('in der Sicht: nur Wahrheitswerte, Fremdes wird nicht gelesen', () => {
    expect(sichtLesen({ neues: false, tag: 'nein', lage: 1, zutun: true })).toEqual({ neues: false, zutun: true })
    expect(sichtLesen(['neues'])).toEqual({})
    expect(sichtLesen(null)).toEqual({})
    const sicht = sichtLesen({ kennzahlen: false, lage: false })
    expect(bloeckeFuer('dreh', 'producer').filter(b => istSichtbar(b, sicht)).map(b => b.id))
      .toEqual(bloeckeFuer('dreh', 'producer').filter(b => b.sichtbar).map(b => b.id))
  })
})

describe('Verschieben in einer Spalte', () => {
  const liste = ['tag', 'zutun', 'drehstand', 'geld', 'vorschau', 'neues']
  const breit = ['tag', 'drehstand', 'vorschau']

  it('die anderen Spalten behalten ihre Plätze', () => {
    expect(inSpalteVerschieben(liste, breit, 2, 0)).toEqual(['vorschau', 'zutun', 'tag', 'geld', 'drehstand', 'neues'])
  })

  it('zurückgeschoben ist die Liste wieder genau der Standard', () => {
    const einmal = inSpalteVerschieben(liste, breit, 0, 1)
    expect(einmal).toEqual(['drehstand', 'zutun', 'tag', 'geld', 'vorschau', 'neues'])
    expect(inSpalteVerschieben(einmal, ['drehstand', 'tag', 'vorschau'], 1, 0)).toEqual(liste)
  })

  it('ohne Spalten wie bisher eine Liste', () => {
    expect(inSpalteVerschieben(['a', 'b', 'c'], ['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
  })
})

describe('SeitenBloecke', () => {
  it('liest die Sicht unter "seite:<name>:sicht" und blendet nur Sichtbares ein', () => {
    const t = client('components/arbeitsplatz/SeitenBloecke.tsx')
    expect(t).toContain('useEinstellung<Sicht>(`seite:${seite}:sicht`)')
    expect(t).toMatch(/block\.inhalt && istSichtbar\(block, sicht\)/)
  })

  it('der Schalter nimmt die Leiste nicht auf (Tastatur und Zeiger bleiben beim Schalter)', () => {
    const t = client('components/arbeitsplatz/SeitenBloecke.tsx')
    expect(t).toMatch(/<label[^>]*\{\.\.\.nichtZiehen\}>/)
  })
})
