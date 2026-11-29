/**
 * Eine Zeile der Kalkulation im Client. Ohne `@/`, damit der Server-Test die
 * Datei lesen kann.
 */

/** Trägt die Zeile das Kennzeichen "Abzug" (AP B0)? Der Preis kommt aus dem Formular, dort auch als Text. */
export const istAbzug = (preisCent: unknown): boolean => Number(preisCent) < 0
