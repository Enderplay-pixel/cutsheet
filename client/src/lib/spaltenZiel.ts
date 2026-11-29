/**
 * Spaltenansicht (Drehplan): vor welche Szene des Zieltags eine gezogene
 * Szene kommt. `null` heißt ans Ende - unter der letzten Karte, oder der Tag
 * ist leer. `y` ist die Mitte der gezogenen Karte, wie im Board.
 */
export function vorInSpalte(karten: Array<{ id: number; mitte: number }>, gezogen: number, y: number): number | null {
  return karten.find((k) => k.id !== gezogen && y < k.mitte)?.id ?? null
}
