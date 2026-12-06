/**
 * Stand des Drehs: eine Rechnung für Dashboard, `stats` und Tagesblatt
 * (Plan "CutSheet Seitenaufbau - Dashboard", Rechenregeln Z1 bis Z11; Z1 bis
 * Z8 und Z11 aus AP DA1, Z9 und Z10 aus AP DA2).
 *
 * Rein, ohne Datenbank: Die Route lädt Tage, Szenen, Zuordnungen und
 * Berichte, diese Datei rechnet.
 *
 * Anlass, gemessen am 30.11.2026: `stats` zählte Reserve- und ausgefallene
 * Tage und beide Units in einer Zahl (SALZWIND 22 statt 20 und 1 der 2.
 * Unit, Messkopie 767 45 statt 38 und 6) und Szenen auf ausgefallenen Tagen
 * als eingeplant (767: 154 statt 150).
 *
 * Alle Seitenangaben in Achteln, wie `scenes.eighths` und
 * `daily_reports.pages_shot`; Filmlängen in Sekunden.
 */

import { KEIN_DREHTAG } from './drehtage'
import { vorstopp, vorstoppSumme } from './vorstopp'

/** Ein Drehtag mit seiner Unit, wie ihn die Routen mit `UNIT_SPALTEN` laden. */
export type DrehTag = {
  id: number
  date: string
  status: string
  unit_id?: number | null
  unit_is_main?: boolean | null
  unit_short?: string | null
  unit_name?: string | null
}
export type DrehSzene = { id: number; scene_number?: string; eighths: number; omitted: boolean; shot_status: string; pretimed_seconds?: number | null }
export type Zuordnung = { shoot_day_id: number; scene_id: number }
/** `scenes_completed` wie in der Tabelle: JSON-Text einer Liste von Kennungen */
export type DrehBericht = { shoot_day_id: number; pages_shot: number; total_setups: number; screen_seconds_shot?: number | null; scenes_completed?: unknown }
/** Der festgehaltene Plan eines Tages (`shoot_day_plan`, lib/tagesplan.ts) */
export type TagesPlan = { shoot_day_id: number; eighths: number }

export type Drehstand = {
  /** Z1: aktive Tage der Haupteinheit, die anderen Units getrennt */
  drehtage: { haupt: number; weitere: { unit_id: number | null; unit: string; anzahl: number }[] }
  /** Z2: gedrehte Tage der Haupteinheit und aller Units */
  gedrehteTage: { haupt: number; alle: number }
  /** Z2: vergangene aktive Tage ohne Status "Abgedreht" und ohne Bericht (Kennungen) */
  ungeklaert: number[]
  /** Z3, in Achteln, ohne entfallene Szenen */
  seiten: { gesamt: number; gedreht: number; rest: number }
  gedrehteSzenen: number
  /** Szenen (nicht entfallen) an mindestens einem aktiven Tag */
  eingeplant: number
  /** Z4: Achtel je Bericht eines aktiven Tages; ohne Bericht null */
  tempo: { jeTag: number | null; berichte: number }
  /** Z5: Rest durch aktive, nicht gedrehte Tage ab heute; ohne solche Tage null */
  noetig: { rest: number; tage: number; jeTag: number | null }
  /** Z6: erst ab drei Berichten; `differenz` < 0 heißt, es fehlen Tage */
  reichen: { noetig: number; da: number; differenz: number } | null
  /** Z7: Kennungen der Szenen, nicht abgedreht, nicht entfallen, an keinem aktiven Tag */
  nichtEingeplant: number[]
  /** Z8: Kennungen der Szenen, deren aktive Tage alle vor heute liegen */
  liegenGeblieben: number[]
  /** Z9: gedreht minus geplant, je Tag mit Bericht und festgehaltenem Plan; < 0 heißt hinten */
  planGegenIst: {
    gestern: { shoot_day_id: number; geplant: number; gedreht: number; differenz: number } | null
    aufgelaufen: { differenz: number; tage: number }
  }
  /**
   * Z10, in Sekunden: gedrehte Filmzeit plus Vorstopp des Rests. `mitFilmzeit`
   * von `tage` Berichten tragen eine Filmzeit. `geschaetzt`: keine Filmzeit und
   * kein Vorstopp, alles aus den Seiten
   */
  filmlaenge: { sekunden: number; geschaetzt: boolean; ziel: number | null; mitFilmzeit: number; tage: number }
  /** Z9, Z11: "gestern" ist der letzte gedrehte Tag (Kennung), bei zwei Units am selben Datum die Haupteinheit */
  gestern: number | null
  /** Z11 */
  setups: { schnitt: number | null; berichte: number; gestern: number | null }
}

/** Ab so vielen Berichten sagt Z6, ob die Tage reichen. */
const BERICHTE_FUER_PROGNOSE = 3

const datum = (t: DrehTag) => String(t.date ?? '').slice(0, 10)

/** Aktiv: ein Status, an dem gedreht wird, und ein Datum. */
export function istAktiv(t: DrehTag): boolean {
  return datum(t) !== '' && !(KEIN_DREHTAG as readonly string[]).includes(t.status)
}

/** Leer heißt Haupteinheit (lib/units.ts). */
export const istHaupt = (t: DrehTag) => t.unit_is_main !== false

/** Z2: aktiv und abgedreht, oder vergangen mit Tagesbericht. */
function istGedreht(t: DrehTag, heute: string, mitBericht: Set<number>): boolean {
  if (!istAktiv(t)) return false
  return t.status === 'Abgedreht' || (datum(t) < heute && mitBericht.has(t.id))
}

/** Kennungen aus einer JSON-Liste; Unlesbares gilt als leer. */
function idListe(roh: unknown): number[] {
  if (Array.isArray(roh)) return roh.map(Number).filter(Number.isFinite)
  try {
    const liste = JSON.parse(String(roh || '[]'))
    return Array.isArray(liste) ? liste.map(Number).filter(Number.isFinite) : []
  } catch {
    return []
  }
}

export function drehstand(e: {
  tage: DrehTag[]; szenen: DrehSzene[]; zuordnungen: Zuordnung[]; berichte: DrehBericht[]; heute: string
  plaene?: TagesPlan[]; zielMinuten?: number
}): Drehstand {
  const heute = e.heute.slice(0, 10)
  const aktiv = e.tage.filter(istAktiv)
  const aktivNachId = new Map(aktiv.map((t) => [Number(t.id), t]))
  const berichte = e.berichte.filter((b) => aktivNachId.has(Number(b.shoot_day_id)))
  const mitBericht = new Set(berichte.map((b) => Number(b.shoot_day_id)))
  const gedreht = aktiv.filter((t) => istGedreht(t, heute, mitBericht))

  // Z1
  const weitere = new Map<number | null, { unit_id: number | null; unit: string; anzahl: number }>()
  for (const t of aktiv) {
    if (istHaupt(t)) continue
    const schluessel = t.unit_id ?? null
    const eintrag = weitere.get(schluessel) ?? { unit_id: schluessel, unit: t.unit_short || t.unit_name || '', anzahl: 0 }
    eintrag.anzahl++
    weitere.set(schluessel, eintrag)
  }

  // Z3
  const szenen = e.szenen.filter((s) => !s.omitted)
  const istAbgedreht = (s: DrehSzene) => s.shot_status === 'abgedreht'
  const achtel = (s: DrehSzene) => Number(s.eighths) || 0
  const gesamt = szenen.reduce((n, s) => n + achtel(s), 0)
  const gedrehtAchtel = szenen.filter(istAbgedreht).reduce((n, s) => n + achtel(s), 0)
  const rest = gesamt - gedrehtAchtel

  // Aktive Tage je Szene: Grundlage für eingeplant, Z7 und Z8
  const tageDerSzene = new Map<number, DrehTag[]>()
  for (const z of e.zuordnungen) {
    const t = aktivNachId.get(Number(z.shoot_day_id))
    if (!t) continue
    const liste = tageDerSzene.get(Number(z.scene_id)) ?? []
    liste.push(t)
    tageDerSzene.set(Number(z.scene_id), liste)
  }
  const offen = szenen.filter((s) => !istAbgedreht(s))

  // Z4
  const summeBerichte = berichte.reduce((n, b) => n + (Number(b.pages_shot) || 0), 0)
  const tempo = { jeTag: berichte.length ? summeBerichte / berichte.length : null, berichte: berichte.length }

  // Z5
  const gedrehtIds = new Set(gedreht.map((t) => t.id))
  const verbleibend = aktiv.filter((t) => datum(t) >= heute && !gedrehtIds.has(t.id)).length
  const noetig = { rest, tage: verbleibend, jeTag: verbleibend ? rest / verbleibend : null }

  // Z6: Bei Tempo null lässt sich nicht sagen, wie viele Tage nötig sind
  let reichen: Drehstand['reichen'] = null
  if (tempo.berichte >= BERICHTE_FUER_PROGNOSE && tempo.jeTag !== null && tempo.jeTag > 0) {
    const noetigeTage = Math.ceil(rest / tempo.jeTag)
    reichen = { noetig: noetigeTage, da: verbleibend, differenz: verbleibend - noetigeTage }
  }

  // Z11: "gestern" ist der letzte gedrehte Tag, bei zwei Units am selben
  // Datum die Haupteinheit
  const mitSetups = berichte.filter((b) => (Number(b.total_setups) || 0) > 0)
  const letzter = gedreht.slice().sort((a, b) => datum(b).localeCompare(datum(a)) || Number(istHaupt(b)) - Number(istHaupt(a)))[0]
  const berichtGestern = letzter ? berichte.find((b) => Number(b.shoot_day_id) === Number(letzter.id)) : undefined

  // Z9: nur aktive Tage mit Bericht und festgehaltenem Plan
  const planNachTag = new Map((e.plaene ?? []).map((p) => [Number(p.shoot_day_id), Number(p.eighths) || 0]))
  const vergleiche = berichte
    .filter((b) => planNachTag.has(Number(b.shoot_day_id)))
    .map((b) => {
      const geplant = planNachTag.get(Number(b.shoot_day_id))!
      const gedrehtAchtel = Number(b.pages_shot) || 0
      return { shoot_day_id: Number(b.shoot_day_id), geplant, gedreht: gedrehtAchtel, differenz: gedrehtAchtel - geplant }
    })
  const planGestern = letzter ? vergleiche.find((v) => v.shoot_day_id === Number(letzter.id)) ?? null : null

  // Z10: Filmzeit der Berichte mit Wert, dazu der Vorstopp aller Szenen, die
  // dort nicht als abgedreht stehen
  const mitFilmzeit = berichte.filter((b) => b.screen_seconds_shot !== null && b.screen_seconds_shot !== undefined)
  const gestoppt = new Set(mitFilmzeit.flatMap((b) => idListe(b.scenes_completed)))
  const filmzeit = mitFilmzeit.reduce((n, b) => n + (Number(b.screen_seconds_shot) || 0), 0)
  const ziel = Number(e.zielMinuten) > 0 ? Number(e.zielMinuten) * 60 : null

  return {
    drehtage: { haupt: aktiv.filter(istHaupt).length, weitere: [...weitere.values()] },
    gedrehteTage: { haupt: gedreht.filter(istHaupt).length, alle: gedreht.length },
    ungeklaert: aktiv.filter((t) => datum(t) < heute && !gedrehtIds.has(t.id)).map((t) => t.id),
    seiten: { gesamt, gedreht: gedrehtAchtel, rest },
    gedrehteSzenen: szenen.filter(istAbgedreht).length,
    eingeplant: szenen.filter((s) => tageDerSzene.has(Number(s.id))).length,
    tempo,
    noetig,
    reichen,
    nichtEingeplant: offen.filter((s) => !tageDerSzene.has(Number(s.id))).map((s) => s.id),
    liegenGeblieben: offen
      .filter((s) => (tageDerSzene.get(Number(s.id)) ?? []).length > 0 && tageDerSzene.get(Number(s.id))!.every((t) => datum(t) < heute))
      .map((s) => s.id),
    planGegenIst: {
      gestern: planGestern,
      aufgelaufen: { differenz: vergleiche.reduce((n, v) => n + v.differenz, 0), tage: vergleiche.length },
    },
    filmlaenge: {
      sekunden: filmzeit + vorstoppSumme(szenen.filter((s) => !gestoppt.has(Number(s.id)))).sekunden,
      geschaetzt: mitFilmzeit.length === 0 && szenen.every((s) => vorstopp(s).geschaetzt),
      ziel,
      mitFilmzeit: mitFilmzeit.length,
      tage: berichte.length,
    },
    gestern: letzter ? Number(letzter.id) : null,
    setups: {
      schnitt: mitSetups.length ? mitSetups.reduce((n, b) => n + Number(b.total_setups), 0) / mitSetups.length : null,
      berichte: mitSetups.length,
      gestern: berichtGestern ? Number(berichtGestern.total_setups) || 0 : null,
    },
  }
}
