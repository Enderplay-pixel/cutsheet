/**
 * Auftraggeber eines Projekts (Plan "CutSheet Seitenaufbau - Stammdaten", E6,
 * AP ST6). Werbung arbeitet mit Kunde und Agentur; einen Leser in CutSheet hat
 * nur der Kunde: Rechnungen tragen ihn und das Projekt.
 */

/** Formate, bei denen die Stammdaten den Auftraggeber zeigen. */
export const FORMATE_MIT_AUFTRAGGEBER = ['Werbefilm', 'Imagefilm']

export function mitAuftraggeber(format: unknown): boolean {
  return FORMATE_MIT_AUFTRAGGEBER.includes(String(format ?? '').trim())
}

/**
 * Der Auftraggeber einer Rechnung, nachdem ihr Projekt gewählt ist: Hat die
 * Rechnung noch keinen, schlägt das Projekt seinen vor - nur wenn er in der
 * Auswahl der Firma steht, also nicht archiviert ist. Eine getroffene Wahl
 * bleibt.
 */
export function auftraggeberNachProjekt(
  bisher: number | null | undefined,
  projekt: { client_id?: number | null } | undefined,
  kunden: Array<{ id: number }>,
): number | null {
  if (bisher) return Number(bisher)
  const vorschlag = projekt?.client_id ? Number(projekt.client_id) : null
  return vorschlag !== null && kunden.some((k) => Number(k.id) === vorschlag) ? vorschlag : null
}
