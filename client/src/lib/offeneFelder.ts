/**
 * Formulare, die beim Tippen von selbst speichern (AP D1): Was getippt, aber
 * noch nicht bestätigt ist, liegt als "offen" daneben. Kommt der Serverstand
 * neu herein, gilt das Offene weiter - sonst löscht die Antwort auf das eine
 * Feld das nächste (gemessen am 29.11.2026 im Kopf der Dispo: "Mittag ab").
 *
 * Ohne `@/`, damit der Server-Test die Datei lesen kann.
 */

type Felder = Record<string, unknown>

export function mitOffenen<T extends object>(server: T, offen: Felder): T {
  return { ...server, ...offen }
}

/** Nach einem gelungenen Speichern: Gesendetes fällt weg, seitdem Geändertes bleibt. */
export function ohneGesendete(offen: Felder, gesendet: Felder): Felder {
  return Object.fromEntries(Object.entries(offen).filter(([k, v]) => !(k in gesendet) || gesendet[k] !== v))
}
