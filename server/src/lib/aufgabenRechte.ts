/**
 * Wer eine Aufgabe sieht und ändert (Aufgaben-Plan AU2, Entscheidung E2).
 *
 * Gemessen am 05.12.2026 auf 767 (Befund A6): Jede Abteilungsleitung änderte
 * und löschte jede Aufgabe jeder Abteilung, auch die der Produktion - der
 * Schreibschutz (`projectWriteGuard`) kennt nur die Stufe, nicht die Aufgabe.
 * Hier steht, was die Rolle an der einzelnen Aufgabe darf:
 *
 * - Admin, Produktion, Regie: alles sehen, alles ändern.
 * - Abteilungsleitung: alles sehen; ändern, was sie angelegt hat, was ihrer
 *   Person zugewiesen ist oder ihrer Abteilung gehört.
 * - Nur lesen: nur sehen, was der eigenen Person zugewiesen ist.
 *
 * Rein, ohne Datenbank: die Route liest Rolle, Personen und Abteilungen des
 * Kontos (`lib/konto.ts`) und fragt hier.
 */

export type AufgabenKonto = {
  /** Rolle im Projekt; ein globaler Admin kommt als `admin`, kein Mitglied als null */
  rolle: string | null
  kontoId: number | null | undefined
  /** Personen des Kontos im Stab (`personenDesKontos(...).crew`) */
  personen: number[]
  /** Abteilungen des Kontos im Stab (`eigeneAbteilungen`) */
  abteilungen: string[]
}

export type AufgabeFuerRechte = {
  created_by?: unknown
  assignee_crew_id?: unknown
  assignee_user_id?: unknown
  department?: unknown
}

/** Sehen und ändern jede Aufgabe des Projekts. */
const ALLE_AUFGABEN = new Set(['admin', 'producer', 'director'])

/**
 * Der eigenen Person zugewiesen: die verknüpfte Person im Stab gehört zum
 * Konto, oder die Aufgabe hängt am Konto selbst. Ein Name als bloßer Text
 * zählt nicht, er lässt sich keinem Konto zuordnen.
 */
export function istZugewiesen(konto: AufgabenKonto, t: AufgabeFuerRechte): boolean {
  if (t.assignee_crew_id != null && konto.personen.includes(Number(t.assignee_crew_id))) return true
  return t.assignee_user_id != null && konto.kontoId != null && Number(t.assignee_user_id) === Number(konto.kontoId)
}

export function darfSehen(konto: AufgabenKonto, t: AufgabeFuerRechte): boolean {
  if (!konto.rolle) return false
  if (konto.rolle === 'read_only') return istZugewiesen(konto, t)
  return true
}

export function darfAendern(konto: AufgabenKonto, t: AufgabeFuerRechte): boolean {
  if (konto.rolle && ALLE_AUFGABEN.has(konto.rolle)) return true
  if (konto.rolle !== 'dept_head') return false
  if (konto.kontoId != null && t.created_by != null && Number(t.created_by) === Number(konto.kontoId)) return true
  if (istZugewiesen(konto, t)) return true
  // Die Abteilung der Aufgabe, nicht die der zuständigen Person - wie bei
  // "eigene" (Z3, lib/konto.ts). Ohne Person im Stab hat das Konto keine.
  const abteilung = String(t.department ?? '')
  return abteilung !== '' && konto.abteilungen.includes(abteilung)
}
