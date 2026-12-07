/**
 * Der Punkt eines Motivs (Dashboard-Plan, AP DA10): Koordinaten gewinnen,
 * sonst der Mittelpunkt der Postleitzahl aus data/plz.json (GeoNames).
 */
import { describe, it, expect } from 'vitest'
import { punktDesMotivs, plzPunkt } from '../lib/ortPunkt'

describe('Punkt eines Motivs', () => {
  it('Koordinaten gewinnen vor der Postleitzahl', () => {
    expect(punktDesMotivs({ lat: 53.54, lng: 9.98, zip: '25881', country: 'Deutschland' })).toEqual({ lat: 53.54, lng: 9.98, quelle: 'motiv' })
  })

  it('ohne Koordinaten der Mittelpunkt der Postleitzahl', () => {
    const p = punktDesMotivs({ lat: null, lng: null, zip: '25881', country: 'Deutschland' })
    expect(p?.quelle).toBe('plz')
    // Westerhever liegt an der Nordsee: gut 54 Grad Nord, knapp 9 Grad Ost
    expect(p!.lat).toBeGreaterThan(54.2); expect(p!.lat).toBeLessThan(54.5)
    expect(p!.lng).toBeGreaterThan(8.5); expect(p!.lng).toBeLessThan(8.9)
    // 0 als Koordinate gilt als leer, wie vorher in lib/sonne.ts
    expect(punktDesMotivs({ lat: 0, lng: 0, zip: '25881', country: 'Deutschland' })?.quelle).toBe('plz')
  })

  it('die führende Null bleibt: 01067 ist Dresden, nicht 1067', () => {
    const dresden = plzPunkt('01067', 'Deutschland')
    expect(dresden!.lat).toBeGreaterThan(50.9); expect(dresden!.lat).toBeLessThan(51.2)
    expect(dresden!.lng).toBeGreaterThan(13.5); expect(dresden!.lng).toBeLessThan(13.9)
    expect(plzPunkt(' D-01067 ', 'deutschland')).toEqual(dresden)
    expect(plzPunkt('1067', 'Deutschland')).toBeNull()
  })

  it('das Land entscheidet: 1010 ist Wien in Österreich und Lausanne in der Schweiz', () => {
    const wien = plzPunkt('1010', 'Österreich')
    const lausanne = plzPunkt('1010', 'Schweiz')
    expect(wien!.lng).toBeGreaterThan(16); expect(lausanne!.lng).toBeLessThan(7)
    expect(plzPunkt('1010', 'AT')).toEqual(wien)
  })

  it('fremdes Land, Unsinn und Leeres ergeben keinen Punkt', () => {
    expect(punktDesMotivs({ zip: '25881', country: 'Dänemark' })).toBeNull()
    expect(punktDesMotivs({ zip: 'Hafen', country: 'Deutschland' })).toBeNull()
    expect(punktDesMotivs({ zip: '99999', country: 'Deutschland' })).toBeNull()
    expect(punktDesMotivs({ zip: '', country: 'Deutschland' })).toBeNull()
    expect(punktDesMotivs({ zip: '25881', country: '' })).toBeNull()
    expect(punktDesMotivs(null)).toBeNull()
  })
})
