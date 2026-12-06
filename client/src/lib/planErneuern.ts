import type { QueryClient } from '@tanstack/react-query'

/**
 * Was sich ändert, wenn sich eine Szene oder der Drehplan ändert: Drehplan,
 * Szenen, Editor, DOOD, Drehtage, Tagesarten, Kennzahlen, Konflikte, Dashboard - und jede
 * Dispo (Besetzung, Vorschlag der Abteilungszeilen).
 *
 * Abfragen gelten 30 Sekunden als frisch. Gemessen am 29.11.2026 (Abnahme):
 * Breakdown-Eintrag angelegt, zur Dispo gewechselt - der Vorschlag kannte ihn
 * nicht, weil nur die Szenenliste erneuert wurde.
 */
const SCHLUESSEL = ['shoot-days', 'scenes', 'screenplay', 'stats', 'conflicts', 'dood-report', 'drehtage', 'tagesarten', 'dashboard']

export function planErneuern(queryClient: QueryClient, projektId: number) {
  for (const k of SCHLUESSEL) queryClient.invalidateQueries({ queryKey: [k, projektId] })
  queryClient.invalidateQueries({ queryKey: ['call-sheet'] })
}
