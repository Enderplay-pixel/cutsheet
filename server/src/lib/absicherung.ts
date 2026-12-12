/**
 * Geld und Absicherung eines Projekts, lesend für die Stammdaten (Plan
 * "CutSheet Seitenaufbau - Stammdaten", E7, AP ST7, Rechenregeln R-10 und
 * R-11). Nichts davon wird auf den Stammdaten eingegeben: Kalkulation und
 * Finanzierung pflegt die Seite Budget, die Versicherungen ihre eigene Seite.
 *
 * Anlass, gemessen am 05.12.2026: SALZWIND dreht ab dem 01.03.2027 ohne
 * eingetragene Versicherung, und alle vier zugesagten oder ausgezahlten
 * Förderungen stehen ohne Kennzeichen im Finanzierungsplan. Beides sah man nur
 * auf zwei anderen Seiten und nur, wenn man danach suchte.
 *
 * Herstellungskosten und Finanzierungsstand rechnet diese Datei nicht neu: Sie
 * nimmt dieselben Bausteine wie der Kopf des Finanzierungsplans
 * (`GET /financing-versions/:id/stand` in `routes/budget.ts`):
 * `massgeblicheKalkulation`, `massgeblicherFinanzierungsplan`,
 * `zeilenAusKalkulation` und `finanzierungsstand` aus `lib/kalkulation.ts`.
 */

import { db } from '../db'
import { heuteISO } from './datum'
import { drehzeitraumLaden, type Drehzeitraum } from './drehzeitraum'
import {
  ausKalkulation, finanzierungsstand, istZugesagt, massgeblicheKalkulation, massgeblicherFinanzierungsplan, zeilenAusKalkulation,
} from './kalkulation'

/** DATE- und TEXT-Spalten auf zehn Zeichen (Falle 7). */
const tag10 = (wert: unknown) => (wert === null || wert === undefined ? '' : String(wert).slice(0, 10))
const istDatum = (wert: string) => /^\d{4}-\d{2}-\d{2}$/.test(wert)

/** Erster und letzter aktiver Drehtag über alle Units; null ohne aktiven Tag im Drehplan (R-1, R-2). */
export function drehspanne(dz: Drehzeitraum): { von: string; bis: string } | null {
  if (dz.quelle !== 'drehplan') return null
  const spannen = [...(dz.haupt ? [dz.haupt] : []), ...dz.weitere]
  if (!spannen.length) return null
  const von = spannen.map((s) => s.von).sort()[0]
  const bis = spannen.map((s) => s.bis).sort()[spannen.length - 1]
  return { von, bis }
}

export type Versicherungshinweis = { code: 'keine' | 'endet'; datum: string } | null

/**
 * R-10: Gibt es aktive Drehtage und keine Versicherung, heißt der Hinweis
 * "keine" mit dem ersten Drehtag. Endet jede Versicherung vor dem letzten
 * aktiven Tag aller Units, heißt er "endet" mit diesem Tag. Eine Versicherung
 * ohne Ende läuft weiter und deckt. Ohne Drehtage kein Hinweis.
 */
export function versicherungshinweis(dz: Drehzeitraum, versicherungen: { end_date?: unknown }[]): Versicherungshinweis {
  const spanne = drehspanne(dz)
  if (!spanne) return null
  if (!versicherungen.length) return { code: 'keine', datum: spanne.von }
  const deckt = versicherungen.some((v) => {
    const ende = tag10(v.end_date)
    return !istDatum(ende) || ende >= spanne.bis
  })
  return deckt ? null : { code: 'endet', datum: spanne.bis }
}

/**
 * Eine Förderung im Finanzierungsplan. Die Seite Budget bietet drei Arten an:
 * "Förderung", "Förderung regional" und "Förderung national"
 * (`FINANZIERUNGSART_TEXT` im Client); Demodaten und der Server legen
 * "Förderung" an. Alle drei brauchen ein Kennzeichen.
 */
export const istFoerderung = (typ: unknown) => typeof typ === 'string' && typ.startsWith('Förderung')

/** R-11: Förderungen, zugesagt oder ausgezahlt, ohne Kennzeichen. Geplant und beantragt zählen nicht. */
export function kennzeichenFehlen(eintraege: { type?: unknown; status?: unknown; reference?: unknown }[]): number {
  return eintraege.filter((e) => istFoerderung(e.type) && istZugesagt(e.status) && !String(e.reference ?? '').trim()).length
}

/**
 * Alles, was der Abschnitt zeigt. `herstellungskosten` und `finanzierung` sind
 * null, solange es nichts zu zeigen gibt - die Seite schreibt dann keine "0 €"
 * hin, sondern verweist auf die Seite, auf der es angelegt wird.
 */
export async function absicherungLaden(projectId: number) {
  const [kalkulation, plan, aus, drehzeitraum, versicherungen] = await Promise.all([
    massgeblicheKalkulation(projectId),
    massgeblicherFinanzierungsplan(projectId),
    ausKalkulation(projectId),
    drehzeitraumLaden(db, { id: projectId }),
    db.all('SELECT id, ins_type, provider, end_date FROM insurances WHERE project_id = ? ORDER BY sort_order ASC, id ASC', [projectId]) as Promise<any[]>,
  ])
  // In der Fassung, die die Seite Finanzierung zeigt (die neueste), in ihrer Reihenfolge
  const eintraege = plan
    ? await db.all('SELECT id, source, type, amount_cents, status, reference FROM financing_entries WHERE financing_version_id = ? ORDER BY sort_order ASC, id ASC', [plan.id]) as any[]
    : []
  const raten = eintraege.length
    ? await db.all('SELECT id, entry_id, amount_cents, due_on, received_on FROM financing_installments WHERE entry_id = ANY(?::int[])', [eintraege.map((e) => e.id)]) as any[]
    : []
  const geldgeber = [...eintraege, ...zeilenAusKalkulation(aus)]
  const stand = finanzierungsstand(geldgeber, raten, kalkulation?.total_cents ?? 0, heuteISO())
  // Die Seite Budget zeigt die Summe einer Fassung erst, wenn sie über 0 liegt
  const mitKosten = !!kalkulation && kalkulation.total_cents > 0

  return {
    herstellungskosten: mitKosten ? { cents: kalkulation!.total_cents, kalkulation: kalkulation!.name } : null,
    finanzierung: geldgeber.length
      ? { summe_cents: stand.summe_cents, zugesagt_cents: stand.zugesagt_cents, luecke_cents: mitKosten ? stand.luecke_cents : null }
      : null,
    foerderer: eintraege.filter((e) => istFoerderung(e.type))
      .map((e) => ({ id: Number(e.id), source: String(e.source ?? ''), type: String(e.type), status: String(e.status ?? ''), reference: String(e.reference ?? '').trim() })),
    kennzeichen_fehlen: kennzeichenFehlen(eintraege),
    versicherungen: versicherungen.map((v) => ({ id: Number(v.id), ins_type: String(v.ins_type ?? ''), provider: String(v.provider ?? ''), end_date: istDatum(tag10(v.end_date)) ? tag10(v.end_date) : null })),
    versicherungshinweis: versicherungshinweis(drehzeitraum, versicherungen),
  }
}

export type Absicherung = Awaited<ReturnType<typeof absicherungLaden>>
