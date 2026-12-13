/**
 * Reine Rechnungen der Aufgabenseite (Aufgaben-Plan, ab AU3). Ohne React,
 * damit der Servertest sie prüfen kann.
 */

/**
 * Datum einer Frist nach Z7: mit Wochentag, mit Jahr nur, wenn es nicht das
 * laufende ist ("Mo., 30.11.", "Fr., 08.01.2027"). Vorher stand "20/11" ohne
 * Jahr da - im Dezember war eine Frist im Januar nicht vom vergangenen Januar
 * zu unterscheiden (Befund A9).
 */
export function fristDatum(iso: string, heute: string, gebietsschema: string): string {
  const [j, m, t] = iso.slice(0, 10).split('-').map(Number)
  const mitJahr = String(j) !== heute.slice(0, 4)
  return new Date(j, m - 1, t).toLocaleDateString(gebietsschema, {
    weekday: 'short', day: '2-digit', month: '2-digit', ...(mitJahr ? { year: 'numeric' } : {}),
  })
}
