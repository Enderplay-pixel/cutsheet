/**
 * Die Aufgabenseite (Aufgaben-Plan AU5): Gruppen nach Frist an den Grenzen
 * (Z4), Zählerzeile (Z5), Ansichten und Filter, Adresse hin und zurück,
 * Vorbelegung der Schnelleingabe, Frist als Text (Z2, Z7). Die Rechnungen
 * liegen rein in client/src/lib/aufgaben.ts.
 *
 * Anlass: gemessen am 05.12.2026 auf 767 standen 17 überfällige Aufgaben
 * zwischen 53 anderen, ohne Zahl im Kopf, ohne "Meine" (Befund A7).
 */
import { describe, it, expect } from 'vitest'
import {
  fristGruppe, gruppieren, zaehlen, filtern, adresseLesen, adresseSchreiben, nurAnsicht, vorbelegung,
  fristText, plusTage, standardAnsicht, type AufgabeZeile, type Zustand,
  objektAdresse, bezugAdresse, bezugVorbelegung, amObjekt,
} from '../../../client/src/lib/aufgaben'

const HEUTE = '2026-12-13'
let n = 0
const a = (x: Partial<AufgabeZeile>): AufgabeZeile => ({ id: ++n, title: `A${n}`, status: 'offen', frist: null, ...x })
const zustand = (x: Partial<Zustand> = {}): Zustand => ({
  ansicht: 'alle', ordnen: 'frist', abteilung: '', person: '', bezug: '', suche: '', nur: '', ...x,
})
const SAETZE = {
  vor: '{n} Tage vor Drehtag {nr}', tagVor: '1 Tag vor Drehtag {nr}', am: 'am Drehtag {nr}',
  ohneDatum: 'Drehtag {nr}, noch ohne Datum', tageDrueber: '{n} Tage drüber', tagDrueber: '1 Tag drüber',
}

describe('Z4: Gruppen nach Frist an den Grenzen', () => {
  it('gestern, heute, plus 1, plus 7, plus 8, ohne Frist', () => {
    expect(fristGruppe({ frist: '2026-12-12', status: 'offen' }, HEUTE)).toBe('ueberfaellig')
    expect(fristGruppe({ frist: HEUTE, status: 'offen' }, HEUTE)).toBe('heute')
    expect(fristGruppe({ frist: '2026-12-14', status: 'offen' }, HEUTE)).toBe('sieben')
    expect(fristGruppe({ frist: '2026-12-20', status: 'offen' }, HEUTE)).toBe('sieben')
    expect(fristGruppe({ frist: '2026-12-21', status: 'offen' }, HEUTE)).toBe('spaeter')
    expect(fristGruppe({ frist: null, status: 'offen' }, HEUTE)).toBe('ohne')
  })

  it('erledigt ist nie überfällig; über den Jahreswechsel ohne Zeitzone', () => {
    expect(fristGruppe({ frist: '2026-12-01', status: 'erledigt' }, HEUTE)).not.toBe('ueberfaellig')
    expect(plusTage('2026-12-28', 7)).toBe('2027-01-04')
    expect(plusTage('2026-03-28', 1)).toBe('2026-03-29')
  })

  it('Reihenfolge der Gruppen, leere fehlen, in der Gruppe nach Frist und Titel', () => {
    const liste = [
      a({ title: 'Zett', frist: '2026-12-15' }), a({ title: 'Alpha', frist: '2026-12-15' }),
      a({ title: 'Früh', frist: '2026-12-14' }), a({ title: 'Alt', frist: '2026-11-30' }), a({ title: 'Ohne' }),
    ]
    const g = gruppieren(liste, 'frist', HEUTE, 'alle')
    expect(g.map((x) => x.schluessel)).toEqual(['ueberfaellig', 'sieben', 'ohne'])
    expect(g[1].aufgaben.map((x) => x.title)).toEqual(['Früh', 'Alpha', 'Zett'])
  })

  it('Erledigt: eine Gruppe, zuletzt Erledigtes oben', () => {
    const g = gruppieren([
      a({ title: 'früher', status: 'erledigt', completed_at: '2026-12-01T10:00:00Z' }),
      a({ title: 'gestern', status: 'erledigt', completed_at: '2026-12-12T10:00:00Z' }),
    ], 'frist', HEUTE, 'erledigt')
    expect(g).toHaveLength(1)
    expect(g[0].aufgaben.map((x) => x.title)).toEqual(['gestern', 'früher'])
  })

  it('nach Abteilung, Person, Bezug: "ohne" zuletzt, je Aufgabe eine Gruppe', () => {
    const kamera = a({ zustaendig: { crew_id: 2, user_id: null, name: 'Nele', abteilung: 'Kamera' } })
    const ton = a({ department: 'Ton' })
    const leer = a({})
    expect(gruppieren([leer, ton, kamera], 'abteilung', HEUTE, 'alle').map((x) => x.schluessel)).toEqual(['Kamera', 'Ton', ''])
    expect(gruppieren([leer, kamera], 'person', HEUTE, 'alle').map((x) => x.schluessel)).toEqual(['c2', ''])
    const beides = a({ bezug: [{ art: 'motiv', id: 4, text: 'Hafen' }, { art: 'drehtag', id: 9, text: '10', nr: 10 }] })
    const tag2 = a({ bezug: [{ art: 'drehtag', id: 8, text: '2', nr: 2 }] })
    expect(gruppieren([leer, beides, tag2], 'bezug', HEUTE, 'alle').map((x) => x.schluessel)).toEqual(['drehtag:8', 'drehtag:9', ''])
  })
})

describe('Z5: Zählerzeile', () => {
  it('überfällig, heute, bis heute plus 7, zur Prüfung beim eigenen Konto; Erledigtes zählt nicht', () => {
    const liste = [
      a({ frist: '2026-12-01' }), a({ frist: '2026-12-12' }), a({ frist: '2026-12-01', status: 'erledigt' }),
      a({ frist: HEUTE }), a({ frist: '2026-12-20' }), a({ frist: '2026-12-21' }),
      a({ status: 'abnahme', created_by: 6 }), a({ status: 'abnahme', created_by: 4 }),
    ]
    expect(zaehlen(liste, 6, HEUTE)).toEqual({ ueberfaellig: 2, heute: 1, sieben: 1, pruefung: 1, bis: '2026-12-20' })
    expect(zaehlen([], 6, HEUTE)).toMatchObject({ ueberfaellig: 0, heute: 0, sieben: 0, pruefung: 0 })
  })

  it('ein Klick auf "überfällig" zeigt genau die gezählten', () => {
    const liste = [a({ frist: '2026-12-01' }), a({ frist: '2026-12-12', eigene: true }), a({ frist: HEUTE }), a({ frist: '2026-12-02', status: 'erledigt' })]
    const z = zustand({ nur: 'ueberfaellig' })
    expect(filtern(liste, z, 6, HEUTE)).toHaveLength(zaehlen(filtern(liste, nurAnsicht(z), 6, HEUTE), 6, HEUTE).ueberfaellig)
  })
})

describe('Ansichten und Filter', () => {
  const liste = [
    a({ title: 'Meins', eigene: true, created_by: 4 }),
    a({ title: 'Von mir', created_by: 6, department: 'Kamera', bezug: [{ art: 'motiv', id: 12, text: 'Hafen' }] }),
    a({ title: 'Fertig', status: 'erledigt', eigene: true }),
    a({ title: 'Drehgenehmigung Köhlbrandbrücke', zustaendig: { crew_id: 7, user_id: null, name: 'Kai', abteilung: 'Aufnahmeleitung' } }),
  ]
  const titel = (z: Partial<Zustand>) => filtern(liste, zustand(z), 6, HEUTE).map((t) => t.title)

  it('Meine, Von mir, Alle zeigen Offenes, Erledigt das Erledigte', () => {
    expect(titel({ ansicht: 'meine' })).toEqual(['Meins'])
    expect(titel({ ansicht: 'vonmir' })).toEqual(['Von mir'])
    expect(titel({ ansicht: 'alle' })).toEqual(['Meins', 'Von mir', 'Drehgenehmigung Köhlbrandbrücke'])
    expect(titel({ ansicht: 'erledigt' })).toEqual(['Fertig'])
    expect(filtern(liste, zustand({ ansicht: 'vonmir' }), null, HEUTE)).toEqual([])
  })

  it('Abteilung, Person, Bezug und Suche ohne Groß- und Kleinschreibung', () => {
    expect(titel({ abteilung: 'Kamera' })).toEqual(['Von mir'])
    expect(titel({ abteilung: 'Aufnahmeleitung' })).toEqual(['Drehgenehmigung Köhlbrandbrücke'])
    expect(titel({ person: 'c7' })).toEqual(['Drehgenehmigung Köhlbrandbrücke'])
    expect(titel({ bezug: 'motiv:12' })).toEqual(['Von mir'])
    expect(titel({ suche: 'köhlbrand' })).toEqual(['Drehgenehmigung Köhlbrandbrücke'])
  })
})

describe('Adresse', () => {
  const vorgabe = { ansicht: 'alle' as const, ordnen: 'frist' as const }

  it('hin und zurück; andere Parameter bleiben, die Suche steht nicht drin', () => {
    const z = zustand({ ansicht: 'meine', ordnen: 'abteilung', abteilung: 'Kamera', bezug: 'motiv:12', nur: 'heute', suche: 'x' })
    const adresse = adresseSchreiben(z, new URLSearchParams('aufgabe=351'))
    expect(adresse.toString()).toBe('aufgabe=351&ansicht=meine&ordnen=abteilung&abteilung=Kamera&bezug=motiv%3A12&nur=heute')
    expect(adresseLesen(adresse, vorgabe)).toEqual({ ...z, suche: '' })
    expect(adresseSchreiben(zustand(), adresse).toString()).toBe('aufgabe=351&ansicht=alle&ordnen=frist')
  })

  it('ohne Adresse die Vorgabe, Unsinn fällt zurück, Nur lesen nur "Meine"', () => {
    expect(adresseLesen(new URLSearchParams(''), vorgabe)).toEqual(zustand())
    expect(adresseLesen(new URLSearchParams('ansicht=xyz&ordnen=1&bezug=motiv:abc&nur=bald'), vorgabe)).toEqual(zustand())
    expect(adresseLesen(new URLSearchParams('ansicht=alle'), vorgabe, true).ansicht).toBe('meine')
    expect(standardAnsicht('producer')).toBe('alle')
    expect(standardAnsicht('director')).toBe('alle')
    expect(standardAnsicht('dept_head')).toBe('meine')
    expect(standardAnsicht('read_only')).toBe('meine')
  })
})

describe('Vorbelegung der Schnelleingabe', () => {
  it('Meine: die eigene Person, sonst das Konto; Filter Abteilung, Person und Bezug', () => {
    expect(vorbelegung(zustand({ ansicht: 'meine' }), { crew_id: 2064, user_id: 6 })).toEqual({ assignee_crew_id: 2064 })
    expect(vorbelegung(zustand({ ansicht: 'meine' }), { crew_id: null, user_id: 6 })).toEqual({ assignee_user_id: 6 })
    expect(vorbelegung(zustand({ ansicht: 'alle' }), { crew_id: 2064, user_id: 6 })).toEqual({})
    expect(vorbelegung(zustand({ ansicht: 'meine', person: 'c7', abteilung: 'Kamera', bezug: 'drehtag:1212' }), { crew_id: 2064, user_id: 6 }))
      .toEqual({ assignee_crew_id: 7, department: 'Kamera', shoot_day_id: 1212 })
    // Ein Name als bloßer Text gehört keiner Person
    expect(vorbelegung(zustand({ person: 'n:Kai' }), { crew_id: null, user_id: 6 })).toEqual({})
  })
})

describe('Frist als Text (Z2, Z7)', () => {
  it('Abstand zum Drehtag, Wochentag, Tage drüber, Einzahl', () => {
    const tag = { art: 'drehtag', id: 1212, text: '2', nr: 2, datum: '2026-11-07' }
    const r = fristText(a({ frist: '2026-11-04', due_offset_days: 3, bezug: [tag] }), HEUTE, 'de-DE', SAETZE)
    expect(r).toEqual({ text: '3 Tage vor Drehtag 2 · Mi., 04.11. · 39 Tage drüber', ueberfaellig: true })
    expect(fristText(a({ frist: '2026-12-12' }), HEUTE, 'de-DE', SAETZE)?.text).toBe('Sa., 12.12. · 1 Tag drüber')
    expect(fristText(a({ frist: '2027-01-08' }), HEUTE, 'de-DE', SAETZE)?.text).toBe('Fr., 08.01.2027')
    expect(fristText(a({ frist: '2026-11-07', due_offset_days: 1, bezug: [{ ...tag, unit: '2U' }], status: 'erledigt' }), HEUTE, 'de-DE', SAETZE)?.text)
      .toBe('1 Tag vor Drehtag 2 (2U) · Sa., 07.11.')
  })

  it('Drehtag ohne Datum, ohne Frist nichts', () => {
    expect(fristText(a({ due_offset_days: 0, bezug: [{ art: 'drehtag', id: 1, text: '5', nr: 5, datum: null }] }), HEUTE, 'de-DE', SAETZE))
      .toEqual({ text: 'Drehtag 5, noch ohne Datum', ueberfaellig: false })
    expect(fristText(a({}), HEUTE, 'de-DE', SAETZE)).toBeNull()
  })
})

/*
 * AU6: der Block "Aufgaben" am Objekt. Bis AU3 sprang ein Bezug nur auf die
 * Seite (`pfad`), keine der vier Seiten las einen Adressparameter.
 */
describe('AU6: Aufgaben am Objekt', () => {
  const am = (art: string, id: number, x: Partial<AufgabeZeile> = {}) =>
    a({ bezug: [{ art, id, text: String(id) }], ...x })

  it('der Bezug springt auf das Objekt selbst, "Alle" auf genau diesen Bezug', () => {
    expect(objektAdresse(767, { art: 'motiv', id: 12, pfad: 'motive' })).toBe('/projects/767/motive?motiv=12')
    expect(objektAdresse(767, { art: 'drehtag', id: 1212, pfad: 'drehplan' })).toBe('/projects/767/drehplan?drehtag=1212')
    const adresse = bezugAdresse(767, 'motiv', 12)
    expect(adresse).toBe('/projects/767/aufgaben?ansicht=alle&bezug=motiv:12')
    // Die Aufgabenseite liest daraus genau diesen Filter, auch gegen eine gemerkte Ansicht
    const z = adresseLesen(new URLSearchParams(adresse.split('?')[1]), { ansicht: 'meine', ordnen: 'frist' })
    expect(z.ansicht).toBe('alle')
    expect(z.bezug).toBe('motiv:12')
    // Nur lesen bleibt in "Meine"
    expect(adresseLesen(new URLSearchParams(adresse.split('?')[1]), { ansicht: 'meine', ordnen: 'frist' }, true).ansicht).toBe('meine')
  })

  it('"+ Aufgabe" belegt nur den Bezug vor, je Art die eigene Spalte', () => {
    expect(bezugVorbelegung('motiv', 12)).toEqual({ location_id: 12 })
    expect(bezugVorbelegung('drehtag', 1212)).toEqual({ shoot_day_id: 1212 })
    expect(bezugVorbelegung('szene', 3)).toEqual({ scene_id: 3 })
    expect(bezugVorbelegung('rolle', 4)).toEqual({ character_id: 4 })
    // Dieselbe Spalte wie die Vorbelegung der Seite mit Filter Bezug
    expect(vorbelegung(zustand({ bezug: 'motiv:12' }), { crew_id: null, user_id: 4 })).toEqual(bezugVorbelegung('motiv', 12))
  })

  it('zeigt die offenen Aufgaben genau dieses Bezugs, nach Frist, ohne Frist hinten', () => {
    const spaet = am('motiv', 12, { title: 'B', frist: '2026-12-20' })
    const frueh = am('motiv', 12, { title: 'C', frist: '2026-11-04' })
    const ohne = am('motiv', 12, { title: 'A' })
    const liste = [
      ohne, spaet, frueh,
      am('motiv', 12, { status: 'erledigt', frist: '2026-11-01' }),
      am('motiv', 13), am('szene', 12),
      a({ bezug: [{ art: 'drehtag', id: 5, text: '5' }, { art: 'motiv', id: 12, text: 'x' }], title: 'D', frist: '2026-12-01' }),
    ]
    expect(amObjekt(liste, 'motiv', 12).map((t) => t.title)).toEqual(['C', 'D', 'B', 'A'])
    expect(amObjekt(liste, 'motiv', 99)).toEqual([])
  })
})
