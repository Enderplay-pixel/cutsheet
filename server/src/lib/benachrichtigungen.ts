/**
 * Benachrichtigungen.
 *
 * Die Anwendung erzeugt an einem Dutzend Stellen Ereignisse, die jemanden
 * betreffen: ein Vertrag wurde bestätigt, eine Agentur hat geantwortet, eine
 * Fassung ist abgenommen, eine Aufgabe wurde zugewiesen. Bisher erfuhr das
 * niemand - außer er sah zufällig nach.
 *
 * Die Push-Benachrichtigungen waren halb gebaut: Der Server nahm Anmeldungen
 * entgegen und gab einen Schlüssel heraus, der Service Worker konnte eine
 * Meldung anzeigen - aber nichts dazwischen hat je eine verschickt.
 *
 * ## Zwei Wege, einer davon zuverlässig
 *
 * Der **Eintrag in der Datenbank** ist die Wahrheit. Er geht nicht verloren,
 * er wartet, bis jemand hinsieht, und er lässt sich später nachlesen.
 *
 * **Push** kommt obendrauf und darf scheitern. Auf dem freien Plan schläft
 * der Server ein; ein schlafender Server verschickt nichts. Deshalb bricht
 * ein fehlgeschlagener Push nie die Handlung ab, die ihn ausgelöst hat - wer
 * einen Vertrag bestätigt, soll das tun können, auch wenn die Meldung
 * niemanden erreicht.
 *
 * ## Was nicht gemeldet wird
 *
 * Niemand bekommt eine Meldung über das, was er selbst getan hat. Das ist die
 * häufigste Art, eine Benachrichtigungsfunktion unbenutzbar zu machen.
 */
import { db } from '../db'

/** Die Arten, über die gemeldet wird. */
export const ARTEN = [
  {
    art: 'vertrag_bestaetigt',
    name: 'Vertrag bestätigt oder abgelehnt',
    beschreibung: 'Wenn jemand auf einen Vertrag antwortet, den ich verschickt habe.',
    voreinstellung: true,
  },
  {
    art: 'dispo_bestaetigt',
    name: 'Tagesdisposition bestätigt',
    beschreibung: 'Wenn jemand seine Dispo bestätigt.',
    // Bei dreißig Personen am Set wären das dreißig Meldungen. Wer das will,
    // schaltet es ein.
    voreinstellung: false,
  },
  {
    art: 'casting_antwort',
    name: 'Agentur hat geantwortet',
    beschreibung: 'Wenn eine Agentur Vorschläge zu einer Anfrage schickt.',
    voreinstellung: true,
  },
  {
    art: 'abnahme_entschieden',
    name: 'Fassung abgenommen oder zurückgewiesen',
    beschreibung: 'Wenn der Auftraggeber über eine Fassung entschieden hat.',
    voreinstellung: true,
  },
  {
    art: 'aufgabe_zugewiesen',
    name: 'Aufgabe zugewiesen',
    beschreibung: 'Wenn mir jemand eine Aufgabe zuweist.',
    voreinstellung: true,
  },
  {
    // Aufgaben-Plan AU7 (E8): eine eigene Art, damit "Aufgabe zugewiesen"
    // nur das meint und sich die Erinnerung für sich abschalten lässt.
    art: 'aufgabe_frist',
    name: 'Frist einer Aufgabe morgen',
    beschreibung: 'Am Tag vor der Frist einer Aufgabe, die mir zugewiesen ist.',
    voreinstellung: true,
  },
  {
    art: 'zahlung_eingegangen',
    name: 'Zahlung eingegangen',
    beschreibung: 'Wenn eine Rechnung vollständig bezahlt wurde.',
    voreinstellung: true,
  },
  {
    art: 'mail_gescheitert',
    name: 'Mail konnte nicht zugestellt werden',
    beschreibung: 'Wenn der Versand endgültig fehlschlägt.',
    voreinstellung: true,
  },
] as const

export type Art = typeof ARTEN[number]['art']

export function istArt(wert: string): wert is Art {
  return ARTEN.some((a) => a.art === wert)
}

/** Die Voreinstellung einer Art - gilt, solange niemand etwas anderes gewählt hat. */
export function voreinstellung(art: string): boolean {
  return ARTEN.find((a) => a.art === art)?.voreinstellung === true
}

export type Meldung = {
  /** Wer sie bekommt. */
  empfaenger: number[]
  art: Art
  titel: string
  text: string
  /** Wohin der Klick führt. */
  pfad: string
  projectId?: number | null
  /** Wer sie ausgelöst hat - bekommt selbst keine. */
  ausgeloestVon?: number | null
}

/**
 * Eine Meldung zustellen.
 *
 * Gibt zurück, wie viele Einträge entstanden sind. Wirft nicht: Eine
 * Benachrichtigung ist nie wichtiger als die Handlung, die sie auslöst.
 */
export async function melde(m: Meldung): Promise<number> {
  try {
    const empfaenger = [...new Set(m.empfaenger)]
      .filter((id) => Number.isFinite(id) && id > 0)
      // Niemand bekommt eine Meldung über das, was er selbst getan hat.
      .filter((id) => id !== m.ausgeloestVon)
    if (empfaenger.length === 0) return 0

    // Wer die Art abgeschaltet hat, bekommt nichts. Fehlt die Zeile, gilt die
    // Voreinstellung - niemand muss erst etwas einschalten.
    const einstellungen = (await db.all(
      `SELECT user_id, in_app, push FROM notification_settings
        WHERE kind = ? AND user_id = ANY(?)`,
      [m.art, empfaenger]
    )) as any[]
    const jeKonto = new Map(einstellungen.map((e) => [Number(e.user_id), e]))
    const standard = voreinstellung(m.art)

    const gewollt = empfaenger.filter((id) => {
      const e = jeKonto.get(id)
      return e ? e.in_app === true : standard
    })
    if (gewollt.length === 0) return 0

    for (const id of gewollt) {
      await db.run(
        `INSERT INTO notifications (user_id, project_id, kind, title, body, path)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, m.projectId ?? null, m.art, m.titel.slice(0, 200), m.text.slice(0, 1000), m.pfad.slice(0, 400)]
      )
    }

    // Push ist der zweite Weg und darf scheitern.
    void schiebe(gewollt, m, jeKonto).catch((fehler: any) =>
      console.warn('[Push] nicht zugestellt:', fehler?.message || fehler))

    return gewollt.length
  } catch (fehler: any) {
    console.warn('[Benachrichtigung] nicht gespeichert:', fehler?.message || fehler)
    return 0
  }
}

/**
 * Push an die angemeldeten Geräte.
 *
 * Nur an Konten, die Push für diese Art ausdrücklich eingeschaltet haben -
 * die Voreinstellung ist aus. Eine Meldung auf dem Sperrbildschirm ist etwas
 * anderes als ein Punkt in einer Liste, und das entscheidet niemand für
 * jemand anderen.
 *
 * Abgelaufene Anmeldungen werden entfernt: Antwortet der Dienst mit 404 oder
 * 410, gibt es das Gerät nicht mehr, und die Zeile würde sonst bei jedem
 * weiteren Versuch erneut scheitern.
 */
async function schiebe(empfaenger: number[], m: Meldung, jeKonto: Map<number, any>): Promise<void> {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return

  const wollenPush = empfaenger.filter((id) => jeKonto.get(id)?.push === true)
  if (wollenPush.length === 0) return

  const anmeldungen = (await db.all(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ANY(?)',
    [wollenPush]
  )) as any[]
  if (anmeldungen.length === 0) return

  const webpush = require('web-push')
  const inhalt = JSON.stringify({ title: m.titel, body: m.text, url: m.pfad })

  for (const a of anmeldungen) {
    try {
      await webpush.sendNotification(
        { endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } },
        inhalt
      )
    } catch (fehler: any) {
      const code = Number(fehler?.statusCode ?? 0)
      if (code === 404 || code === 410) {
        await db.run('DELETE FROM push_subscriptions WHERE id = ?', [a.id])
      }
    }
  }
}

/**
 * Wer in einem Projekt etwas erfahren soll.
 *
 * Produzenten und Administratoren - nicht der ganze Stab. Eine Meldung, die
 * dreißig Leute bekommen, lesen am Ende null.
 */
export async function verantwortliche(projectId: number): Promise<number[]> {
  const zeilen = (await db.all(
    `SELECT user_id FROM project_members
      WHERE project_id = ? AND role IN ('admin', 'producer')`,
    [projectId]
  )) as any[]
  return zeilen.map((z) => Number(z.user_id))
}
