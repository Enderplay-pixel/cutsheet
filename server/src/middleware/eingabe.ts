import { Request, Response, NextFunction } from 'express'
import { istUeberlastet, UEBERLAST_TEXT } from '../lib/ueberlast'
import { GELD_MAX_CENT, GELD_MAX_TEXT, istGeldfeld } from '../lib/geld'

/**
 * Eingabepruefung an der Grenze.
 *
 * Ohne sie erreicht Unsinn die Datenbank, und Postgres antwortet mit seiner
 * eigenen Fehlermeldung. Gemessen am 23.09.2026 endeten fuenf Faelle in einem
 * HTTP 500:
 *
 *   /projects/abc                    invalid input syntax for type integer
 *   /projects/99999999999999999999   out of range for type integer
 *   /shoot-days/xyz/call-sheet       invalid input syntax for type integer
 *   eighths: 10^15                   out of range for type integer
 *   Titel mit \u0000                 invalid byte sequence for encoding UTF8
 *
 * 500 heisst "unbehandelt". Hier wird daraus ein 400 mit einem Satz, den ein
 * Mensch versteht - und die Postgres-Meldung bleibt drinnen.
 */

/**
 * Adressen mit einem freien Teil: der Schlüssel eines Links, die Kennung einer
 * Sitzung, der Name einer eigenen Einstellung. Dazu "2fa", der einzige feste
 * Teil, der mit einer Ziffer beginnt. Der Test (pfadform.test.ts)
 * hält die Liste gegen alle Routen.
 */
const FREIER_TEIL = /^(\/(?:abnahme|casting|cse\/t|vertrag|guest|invites|email\/receipt|kalender-abo|auth\/sessions|einstellungen)\/)[^/]+|^(\/auth\/)2fa(?=\/|$)/

/** Feste Teile klein geschrieben, Kennungen als blanke Zahl. */
const PFADTEIL = /^(?:[a-z][a-z0-9._-]*|\d+)?$/

/** Steht dieser Pfad (unterhalb von /api) genau so da, wie die Wächter ihn lesen? */
export function istPfadform(pfad: string): boolean {
  return pfad.replace(FREIER_TEIL, '$1$2x').split('/').every((teil) => PFADTEIL.test(teil))
}

/**
 * Jede andere Schreibweise eines Pfads abweisen, vor allen Wächtern.
 *
 * Express vergleicht Routen ohne Groß- und Kleinschreibung und entschlüsselt
 * Kennungen. projectWriteGuard, Gagenschutz und Papierkorb lesen dagegen den
 * rohen Pfad - und wer kein Projekt erkennt, lässt durch. Gemessen am
 * 23.12.2026: Ein Konto ohne Zugang zum Projekt änderte mit PUT /api/Cast/:id
 * einen Darsteller, die Regie las mit /api/Projects/:id/budget-versions die
 * Kalkulation. Ebenso gingen /api/cast/%35, und "0x5" oder "50e-1" sind für
 * Number() eine 5.
 *
 * Hier an einer Stelle statt in jedem Wächter: Der nächste Wächter liest den
 * Pfad wieder roh. Keine Route hat Großbuchstaben in ihren festen Teilen.
 */
export function pruefePfadform(req: Request, res: Response, next: NextFunction) {
  if (istPfadform(req.path)) return next()
  return res.status(400).json({ data: null, error: 'Diese Adresse ist nicht gültig' })
}

/** Grenzen von Postgres' INTEGER. Alles darueber sprengt die Spalte. */
export const PG_INT_MAX = 2147483647
export const PG_INT_MIN = -2147483648

/** Eine Id ist eine ganze Zahl in Postgres-Reichweite, nichts anderes. */
export function istGueltigeId(wert: unknown): boolean {
  const s = String(wert ?? '').trim()
  if (!/^\d{1,10}$/.test(s)) return false
  const n = Number(s)
  return Number.isSafeInteger(n) && n >= 1 && n <= PG_INT_MAX
}

/** Parameter, die eine Id tragen - alles auf "id" endend, ohne Token-Pfade. */
export function istIdParameter(name: string): boolean {
  return name === 'id' || /Id$/.test(name)
}

/**
 * Pfadstücke an der Stelle einer Id, die keine Id sind.
 *
 * `/api/projects/import` trifft dasselbe Muster wie `/api/projects/7`, und
 * die Prüfung wies "import" als ungültige Kennung ab - der Import einer
 * Sicherung war damit unerreichbar. Gemessen am 26.09.2026 beim Versuch,
 * eine Sicherung zurückzuspielen.
 *
 * Bewusst eine kurze Liste statt einer allgemeinen Ausnahme: jede weitere
 * Route dieser Art soll hier auffallen, nicht stillschweigend durchrutschen.
 */
export const KEINE_ID = new Set(['import'])

export function pruefeIdParameter(req: Request, res: Response, next: NextFunction) {
  for (const [name, wert] of Object.entries(req.params ?? {})) {
    if (KEINE_ID.has(String(wert))) continue
    if (!istIdParameter(name)) continue
    if (!istGueltigeId(wert)) {
      return res.status(400).json({
        data: null,
        error: `Ungültige Kennung "${String(wert).slice(0, 40)}" für ${name}.`,
      })
    }
  }
  next()
}

/**
 * Nullbytes entfernen und Zahlen begrenzen.
 *
 * Ein \u0000 im Text ist in Postgres nicht speicherbar. Er kommt selten
 * absichtlich und fast immer aus einem kaputten Import - deshalb wird er
 * entfernt statt die ganze Anfrage abzulehnen.
 *
 * Eine Zahl außerhalb der Spaltenreichweite ist dagegen eine echte
 * Falschangabe und wird zurückgewiesen: stillschweigend zu kappen hieße,
 * einen anderen Wert zu speichern als angegeben.
 */
export function saeubereKoerper(req: Request, res: Response, next: NextFunction) {
  const ausreisser: string[] = []
  const zuGross: string[] = []

  function gehe(wert: any, pfad: string, tiefe: number): any {
    if (tiefe > 12) return wert
    if (typeof wert === 'string') {
      return wert.includes('\u0000') ? wert.replace(/\u0000/g, '') : wert
    }
    if (typeof wert === 'number') {
      if (!Number.isFinite(wert)) { ausreisser.push(pfad); return wert }
      // Geldfelder sind BIGINT (lib/geld.ts) und haben ihre eigene Grenze.
      // Bis zum 12.11.2026 galt für sie die von INTEGER: Ein Einzelpreis über
      // 21.474.836,47 € ließ sich nicht eingeben.
      const feld = pfad.split('.').pop()!.replace(/\[\d+\]$/, '')
      if (istGeldfeld(feld)) {
        if (Math.abs(wert) > GELD_MAX_CENT) zuGross.push(pfad)
        return wert
      }
      // Nur ganze Zahlen betreffen INTEGER-Spalten. Kommazahlen wie eine
      // Menge von 1,5 sind zulässig und bleiben unberührt.
      if (Number.isInteger(wert) && (wert > PG_INT_MAX || wert < PG_INT_MIN)) {
        ausreisser.push(pfad)
      }
      return wert
    }
    if (Array.isArray(wert)) return wert.map((x, i) => gehe(x, `${pfad}[${i}]`, tiefe + 1))
    if (wert && typeof wert === 'object') {
      const out: Record<string, any> = {}
      for (const [k, v] of Object.entries(wert)) out[k] = gehe(v, pfad ? `${pfad}.${k}` : k, tiefe + 1)
      return out
    }
    return wert
  }

  if (req.body && typeof req.body === 'object') {
    req.body = gehe(req.body, '', 0)
  }

  if (zuGross.length) {
    return res.status(400).json({
      data: null,
      error: `Betrag zu groß (höchstens ${GELD_MAX_TEXT}): ${zuGross.slice(0, 3).join(', ')}.`,
    })
  }
  if (ausreisser.length) {
    return res.status(400).json({
      data: null,
      // Die Grenze mit nennen: wer sich um drei Nullen vertippt, sieht sonst
      // nur einen internen Feldnamen und weiß nicht, was zu klein wäre.
      error: `Zahl außerhalb des zulässigen Bereichs (höchstens ${PG_INT_MAX.toLocaleString('de-DE')}): `
        + `${ausreisser.slice(0, 3).join(', ')}.`,
    })
  }
  next()
}

/**
 * Letzte Instanz: was trotzdem aus der Datenbank kommt, wird uebersetzt.
 *
 * Die Rohmeldung von Postgres nennt Spaltentypen und Kodierungen. Das gehoert
 * nicht in eine Antwort nach aussen, und ein Mensch kann damit nichts anfangen.
 */
export function uebersetzeDatenbankfehler(
  fehler: any, _req: Request, res: Response, next: NextFunction,
) {
  if (res.headersSent) return next(fehler)
  const text = String(fehler?.message ?? '')

  if (istUeberlastet(fehler)) {
    console.warn('[Ueberlast]', _req.method, _req.path, text)
    res.setHeader('Retry-After', '2')
    return res.status(503).json({ data: null, error: UEBERLAST_TEXT })
  }

  const bekannt: Array<[RegExp, number, string]> = [
    [/invalid input syntax for type (integer|bigint|numeric)/i, 400,
     'Eine Zahl wurde als Text übergeben.'],
    [/out of range for type/i, 400,
     'Eine Zahl liegt außerhalb des zulässigen Bereichs.'],
    [/invalid byte sequence for encoding/i, 400,
     'Der Text enthält ein Zeichen, das nicht gespeichert werden kann.'],
    [/violates foreign key constraint/i, 409,
     'Der Eintrag hängt an einem anderen, der nicht existiert oder noch gebraucht wird.'],
    [/violates unique constraint/i, 409, 'Diesen Eintrag gibt es bereits.'],
    [/violates not-null constraint/i, 400, 'Ein Pflichtfeld fehlt.'],
    // Gemessen am 24.10.2026: "?von=abc" an Buchhaltung, USt-Auswertung,
    // Auswertungen und Protokoll ergab 500 "Unerwarteter Serverfehler".
    [/invalid input syntax for type (date|time|timestamp)|date\/time field value out of range/i, 400,
     'Ein Datum ist ungültig.'],
  ]

  for (const [muster, code, satz] of bekannt) {
    if (muster.test(text)) {
      return res.status(code).json({ data: null, error: satz })
    }
  }

  // Unbekannt: der Text bleibt drinnen, im Log steht er vollstaendig.
  console.error('[Unbehandelt]', text)
  res.status(500).json({ data: null, error: 'Unerwarteter Serverfehler.' })
}
