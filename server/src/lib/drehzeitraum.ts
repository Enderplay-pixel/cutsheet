/**
 * Drehzeitraum und Fertigstellung eines Projekts: eine Rechnung für
 * Stammdaten, Projektliste, AdminStats und Förderantrag (Plan "CutSheet
 * Seitenaufbau - Stammdaten", AP ST1, Rechenregeln R-1 bis R-4).
 *
 * Anlass, gemessen am 05.12.2026: Die Stammdaten zeigten bei SALZWIND "26
 * Drehtage" - die Kalendertage zwischen Drehbeginn und Drehschluss. Der
 * Drehplan hat 20 aktive Tage der Haupteinheit bis zum 30.03.2027 und 1 der
 * 2. Unit; in 7 von 120 Projekten wich der Zeitraum der Spalten vom Drehplan
 * ab, und nichts glich an.
 *
 * Die Spalten `shoot_start` und `shoot_end` bleiben gespeichert. Sie gelten
 * nur, solange der Drehplan keinen aktiven datierten Tag hat, und heißen dann
 * "geplant" - mit Kalendertagen, nie mit Drehtagen (R-3).
 */

import { istAktiv, istHaupt, type DrehTag } from './drehstand'
import { effektiveUnit } from './units'

/** Erster und letzter aktiver Tag und ihre Zahl. */
export type Zeitraum = { von: string; bis: string; tage: number }
/** Dasselbe für eine Unit neben der Haupteinheit. */
export type UnitZeitraum = Zeitraum & { unit_id: number | null; name: string; kurz: string }
/** Aus den Spalten, solange der Drehplan keinen aktiven datierten Tag hat. */
export type Geplant = { von: string | null; bis: string | null; kalendertage: number | null }

export type Drehzeitraum = {
  quelle: 'drehplan' | 'geplant' | 'leer'
  /** Haupteinheit; null, wenn nur andere Units aktive Tage haben */
  haupt: Zeitraum | null
  /** Die anderen Units, nach `sort_order`. Nie mit der Haupteinheit zusammengezählt (R-2) */
  weitere: UnitZeitraum[]
  geplant: Geplant | null
}

/** Ein Drehtag, wie ihn `drehzeitraeume` lädt: mit Unit und ihrer Reihenfolge. */
export type ZeitraumTag = DrehTag & { unit_sort?: number | null }

/** DATE-Spalten kommen je nach Abfrage als Datum oder Zeitstempel: auf zehn Zeichen. */
const tag10 = (wert: unknown) => (wert === null || wert === undefined ? '' : String(wert).slice(0, 10))

/** Kalendertage von bis bis, beide mitgezählt; null bei Unsinn oder Ende vor Beginn. */
export function kalendertage(von: string, bis: string): number | null {
  const a = Date.parse(`${von}T00:00:00Z`)
  const b = Date.parse(`${bis}T00:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null
  return Math.round((b - a) / 86_400_000) + 1
}

function spanne(tage: ZeitraumTag[]): Zeitraum {
  const daten = tage.map((t) => tag10(t.date)).sort()
  return { von: daten[0], bis: daten[daten.length - 1], tage: tage.length }
}

/** R-1 bis R-3, rein: Tage des Projekts und seine zwei Spalten. */
export function drehzeitraum(e: { tage: ZeitraumTag[]; shoot_start?: unknown; shoot_end?: unknown }): Drehzeitraum {
  const aktiv = e.tage.filter(istAktiv)
  if (aktiv.length) {
    const haupt = aktiv.filter(istHaupt)
    const gruppen = new Map<number | null, ZeitraumTag[]>()
    for (const t of aktiv) {
      if (istHaupt(t)) continue
      const schluessel = t.unit_id ?? null
      gruppen.set(schluessel, [...(gruppen.get(schluessel) ?? []), t])
    }
    const weitere = [...gruppen.values()]
      .sort((a, b) => (Number(a[0].unit_sort) || 0) - (Number(b[0].unit_sort) || 0) || (Number(a[0].unit_id) || 0) - (Number(b[0].unit_id) || 0))
      .map((liste): UnitZeitraum => ({
        unit_id: liste[0].unit_id ?? null,
        name: liste[0].unit_name || liste[0].unit_short || '',
        kurz: liste[0].unit_short || '',
        ...spanne(liste),
      }))
    return { quelle: 'drehplan', haupt: haupt.length ? spanne(haupt) : null, weitere, geplant: null }
  }

  const von = tag10(e.shoot_start)
  const bis = tag10(e.shoot_end)
  if (!von && !bis) return { quelle: 'leer', haupt: null, weitere: [], geplant: null }
  return {
    quelle: 'geplant',
    haupt: null,
    weitere: [],
    geplant: { von: von || null, bis: bis || null, kalendertage: von && bis ? kalendertage(von, bis) : null },
  }
}

/** R-4: spätestes Enddatum der Postplan-Phasen; ohne Datum null. */
export function fertigstellung(phasen: { end_date?: unknown }[]): string | null {
  const daten = phasen.map((p) => tag10(p.end_date)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
  return daten.length ? daten[daten.length - 1] : null
}

type Lesen = { all: (sql: string, werte?: any[]) => Promise<any[]> }
type Projekt = { id: number | string; shoot_start?: unknown; shoot_end?: unknown }

/**
 * Drehzeiträume mehrerer Projekte mit einer Abfrage (Projektliste,
 * AdminStats). Die Haupteinheit wie in `lib/units.ts`: Ein Tag ohne Unit
 * gehört zu ihr.
 */
export async function drehzeitraeume(z: Lesen, projekte: Projekt[]): Promise<Map<number, Drehzeitraum>> {
  const ids = projekte.map((p) => Number(p.id))
  const tage = ids.length
    ? await z.all(
      `SELECT d.id, d.project_id, d.date, d.status, d.unit_id,
              u.name AS unit_name, u.short AS unit_short, COALESCE(u.is_main, true) AS unit_is_main, u.sort_order AS unit_sort
         FROM shoot_days d LEFT JOIN units u ON u.id = ${effektiveUnit('d')}
        WHERE d.project_id = ANY(?::int[])`, [ids])
    : []
  const jeProjekt = new Map<number, ZeitraumTag[]>()
  for (const t of tage) {
    const pid = Number(t.project_id)
    jeProjekt.set(pid, [...(jeProjekt.get(pid) ?? []), t])
  }
  return new Map(projekte.map((p) => [Number(p.id), drehzeitraum({ tage: jeProjekt.get(Number(p.id)) ?? [], shoot_start: p.shoot_start, shoot_end: p.shoot_end })]))
}

/** Drehzeitraum eines Projekts (Stammdaten, Förderantrag). */
export async function drehzeitraumLaden(z: Lesen, projekt: Projekt): Promise<Drehzeitraum> {
  return (await drehzeitraeume(z, [projekt])).get(Number(projekt.id))!
}

/** Fertigstellung eines Projekts aus seinem Postplan (R-4). */
export async function fertigstellungLaden(z: Lesen, projectId: number | string): Promise<string | null> {
  return fertigstellung(await z.all('SELECT end_date FROM post_phases WHERE project_id = ?', [projectId]))
}
