/**
 * Ein Datumsfeld meldet beim Tippen schon halbe Jahre: Wer "2026" tippt,
 * schickt nacheinander 0002, 0020, 0202 und 2026. Fertig ist ein Datum erst
 * mit einem Jahr aus diesem oder dem letzten Jahrhundert.
 */
export function fertigesDatum(wert: string): boolean {
  return /^(19|20)\d{2}-\d{2}-\d{2}$/.test(wert)
}
