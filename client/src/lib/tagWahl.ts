/**
 * Welcher Drehtag ist gemeint (AP DA9)?
 *
 * Tagesbericht, Check-in, Stundenzettel und Kameraberichte nehmen den Tag aus
 * `?tag={id}`. Vorher öffnete der Tagesbericht immer Drehtag 1 (gemessen am
 * 30.11.2026, 767: "Tag 1 - 06.11.2026" statt Tag 20 oder 21), die anderen
 * drei gar keinen, und kein Sprung vom Dashboard kam am gemeinten Tag an.
 *
 * Rein, ohne React: der Servertest prüft es (wie `auswahl.test.ts`).
 */

export type TagFuerWahl = { id: number; date?: string | null }

/**
 * Die Kennung aus der Adresse, wenn es den Tag im Projekt gibt. Sonst - auch
 * bei Unsinn oder einer fremden Kennung - der letzte Tag bis heute, und gibt
 * es keinen, der erste.
 */
export function tagWahl(tage: TagFuerWahl[] | null | undefined, roh: string | null, heute: string): number | null {
  if (!tage?.length) return null
  if (roh && /^\d+$/.test(roh.trim())) {
    const id = Number(roh.trim())
    if (tage.some(t => Number(t.id) === id)) return id
  }
  // DATE-Spalten kommen je nach Abfrage als Zeitstempel: auf zehn Zeichen
  const datum = (t: TagFuerWahl) => String(t.date ?? '').slice(0, 10)
  let bester: TagFuerWahl | null = null
  for (const t of tage) {
    const d = datum(t)
    if (!d || d > heute) continue
    if (!bester || d > datum(bester)) bester = t
  }
  return Number((bester ?? tage[0]).id)
}
