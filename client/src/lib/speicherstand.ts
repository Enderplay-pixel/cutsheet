/**
 * Ein Speichermodell für alle Seiten (Plan Kino-Ausbau, AP D1).
 *
 * Vorher baute jede Seite ihr eigenes: verzögertes Speichern beim Tippen,
 * Speichern-Knopf, Haken, Feld verlassen. Der Testbericht SALZWIND nannte
 * das "vier Speichermodelle" und fand Dispo-Einträge, die ohne Warnung
 * verloren gingen. `debounce` aus `lib/utils.ts` sendet erst nach der
 * Pause: Wer in Besetzung, Stabliste, Motive, Shotlist, Equipment oder
 * Budget tippte und binnen einer halben Sekunde den Tab schloss oder neu
 * lud, verlor die Eingabe (aus dem Code gelesen, 26.11.2026), und keine
 * Anzeige sagte, ob gespeichert war.
 *
 * Die Regel:
 * - Listen und Stammdaten speichern von selbst (`useAutosave`). Beim
 *   Verlassen der Seite, beim Schließen des Tabs und beim Neuladen wird das
 *   Offene sofort zu Ende gesendet.
 * - Seiten mit Speichern-Knopf melden offene Änderungen
 *   (`useUngespeichert`); wer dann weggeht, wird gefragt.
 * - Ein Zeichen in der Kopfleiste sagt den Stand (`Speicheranzeige`).
 */
import { useEffect, useMemo, useRef } from 'react'
import { create } from 'zustand'

type Stand = {
  /** Autosaves, deren Wert noch auf die Pause wartet */
  offen: number
  /** gesendet, Antwort steht aus */
  unterwegs: number
  /** Grund des letzten gescheiterten Speicherns; `netz` heißt: Server nicht erreicht */
  fehler: { text: string; netz: boolean } | null
  /** Zeitpunkt des letzten gelungenen Speicherns */
  gespeichertUm: number | null
  /** Seiten mit Speichern-Knopf, auf denen gerade etwas geändert ist */
  ungesichert: number
}

export const useSpeicherstand = create<Stand>(() => ({
  offen: 0, unterwegs: 0, fehler: null, gespeichertUm: null, ungesichert: 0,
}))

const setze = (f: (s: Stand) => Partial<Stand>) => useSpeicherstand.setState(f)

/** Was beim Verlassen sofort gesendet werden muss: das Offene aller Autosaves. */
const nachreichen = new Set<() => void>()

/**
 * Beim Verlassen des Tabs gesendete Anfragen müssen das Entladen überleben:
 * `req` in `lib/api.ts` setzt dann `keepalive`. Ohne das bricht der Browser
 * eine Anfrage ab, die beim Schließen erst losgeht.
 */
let amVerlassen = false
export const beimVerlassen = () => amVerlassen

/**
 * Alles Offene jetzt senden. Beim Schließen verliert ein Feld, das gerade
 * den Fokus hat, ihn zuerst - so speichern auch die Felder, die beim
 * Verlassen speichern (Uhrzeiten, Geburtsdatum, Angebote), bevor der Tab
 * zugeht. Beim bloßen Ausblenden nicht: Wer kurz in ein anderes Fenster
 * wechselt, findet den Cursor sonst nicht mehr im Feld.
 */
export function allesSofortSenden(fokusLoesen: boolean) {
  amVerlassen = true
  const fokus = document.activeElement as HTMLElement | null
  if (fokusLoesen && fokus && fokus !== document.body && typeof fokus.blur === 'function') {
    fokus.blur()
    // Datumsfeld nach Tab: Der Fokus steht auf dem Kalendersymbol im Feld, und
    // blur() tut nichts. Erst ein anderes Element mit Fokus löst das Feld.
    if (document.activeElement === fokus) {
      const anderes = document.createElement('button')
      document.body.append(anderes)
      anderes.focus()
      anderes.remove()
    }
  }
  for (const senden of [...nachreichen]) senden()
  // Die Anfragen starten in Mikroaufgaben; danach gilt wieder der Normalfall
  setTimeout(() => { amVerlassen = false }, 1000)
}

/**
 * Alles Offene senden und warten, bis nichts mehr unterwegs ist - vor einem
 * PDF, das den gespeicherten Stand druckt. Ein Fehler hält nicht auf; er
 * steht in der Kopfleiste.
 */
export function erstAllesSpeichern(): Promise<void> {
  for (const senden of [...nachreichen]) senden()
  const fertig = (s: Stand) => s.offen === 0 && s.unterwegs === 0
  return new Promise((resolve) => {
    if (fertig(useSpeicherstand.getState())) return resolve()
    const ab = useSpeicherstand.subscribe((s) => { if (fertig(s)) { ab(); resolve() } })
  })
}

function grund(e: any): { text: string; netz: boolean } {
  // fetch wirft TypeError, wenn der Server nicht antwortet ("Failed to fetch")
  if (e instanceof TypeError) return { text: '', netz: true }
  return { text: String(e?.message ?? e ?? ''), netz: false }
}

/**
 * Ein Speichern verfolgen, das nicht über `useAutosave` läuft (Felder, die
 * beim Verlassen speichern): Die Kopfleiste zeigt es, ein Fehler mit Grund.
 */
export function verfolge<T>(laeuft: Promise<T>): Promise<T> {
  setze(s => ({ unterwegs: s.unterwegs + 1 }))
  laeuft.then(
    () => setze(s => ({ unterwegs: s.unterwegs - 1, fehler: null, gespeichertUm: Date.now() })),
    (e) => setze(s => ({ unterwegs: s.unterwegs - 1, fehler: grund(e) })),
  )
  return laeuft
}

/**
 * Verzögert speichern, beim Verlassen nachreichen.
 *
 * `spaeter(wert)` merkt sich den neuesten Wert und sendet ihn nach der
 * Pause; `jetzt()` sendet sofort. Verschwindet die Komponente (Seite
 * gewechselt, anderer Tag gewählt), wird das Offene gesendet, nicht
 * verworfen. Die Antwort geht nie ins Formular zurück - wer weitertippt,
 * behält seinen Text (siehe Coding Vault: "Formularkopie folgt dem Server
 * nicht").
 */
export function useAutosave<T>(speichern: (wert: T) => Promise<unknown> | undefined, verzoegerung = 600) {
  const ref = useRef(speichern)
  ref.current = speichern
  const auto = useMemo(() => {
    let zeitgeber: ReturnType<typeof setTimeout> | undefined
    let offen: { wert: T } | null = null
    const jetzt = () => {
      if (zeitgeber) { clearTimeout(zeitgeber); zeitgeber = undefined }
      if (!offen) return
      const { wert } = offen
      offen = null
      nachreichen.delete(jetzt)
      setze(s => ({ offen: s.offen - 1 }))
      // Gibt `speichern` nichts zurück, ging nichts los (etwa eine Zeile mit
      // leerem Pflichtfeld) - dann behauptet die Kopfleiste auch nichts
      let laeuft: unknown
      try { laeuft = ref.current(wert) } catch (e) { laeuft = Promise.reject(e) }
      if (laeuft === undefined) return
      verfolge(Promise.resolve(laeuft)).catch(() => {})
    }
    const spaeter = (wert: T) => {
      if (!offen) { nachreichen.add(jetzt); setze(s => ({ offen: s.offen + 1 })) }
      offen = { wert }
      if (zeitgeber) clearTimeout(zeitgeber)
      zeitgeber = setTimeout(jetzt, verzoegerung)
    }
    return { spaeter, jetzt }
  }, [verzoegerung])
  useEffect(() => () => auto.jetzt(), [auto])
  return auto
}

/**
 * Für Seiten mit Speichern-Knopf: Solange `offen` wahr ist, fragt die App
 * beim Verlassen nach (Navigation in der App über `VerlassenWaechter`,
 * Tab schließen und Neuladen über den Browser).
 */
export function useUngespeichert(offen: boolean) {
  useEffect(() => {
    if (!offen) return
    setze(s => ({ ungesichert: s.ungesichert + 1 }))
    return () => setze(s => ({ ungesichert: s.ungesichert - 1 }))
  }, [offen])
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (e) => {
    // Was vorher schon unterwegs war, ging ohne keepalive los - dafür, und
    // für ungesicherte Knopf-Seiten, fragt der Browser nach
    const { unterwegs, ungesichert } = useSpeicherstand.getState()
    allesSofortSenden(true)
    if (unterwegs > 0 || ungesichert > 0) {
      e.preventDefault()
      e.returnValue = ''
    }
  })
  // Mobil kommt beforeunload oft nicht: dort ist das Ausblenden der letzte
  // sichere Zeitpunkt
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') allesSofortSenden(false)
  })
}
