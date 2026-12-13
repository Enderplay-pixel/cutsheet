/**
 * Meldung an Zuständige (Aufgaben-Plan AU7, Entscheidung E8).
 *
 * Wird eine Aufgabe einer Person mit Konto zugewiesen, bekommt das Konto eine
 * Meldung der Art `aufgabe_zugewiesen`; am Tag vor der Frist eine der Art
 * `aufgabe_frist`. Zugestellt über `melde` (lib/benachrichtigungen.ts): der
 * Eintrag in `notifications` ist die Wahrheit, niemand bekommt eine Meldung
 * über das, was er selbst getan hat, wer die Art abschaltet, bekommt nichts.
 * Die Anzeige (Glocke, Einstellungen) gehört nicht hierher (Zentrale F8).
 *
 * Ein Konto hat die zuständige Person, wenn die Aufgabe am Konto selbst hängt
 * (`assignee_user_id`) oder ein Konto die E-Mail der Person im Stab trägt -
 * und dieses Konto Mitglied oder Inhaber des Projekts ist. Sonst könnte es die
 * Aufgabe nicht öffnen (wie `hat_konto` in `tasks/auswahl`, AU1).
 *
 * Die Texte sind deutsch wie die Arten in lib/benachrichtigungen.ts und das
 * Kalender-Abo; die Sprache des Empfängers kennt der Server nicht.
 */
import { db } from '../db'
import { melde } from './benachrichtigungen'
import { fristVon, FRIST_DREHTAG_SQL } from './aufgabenFrist'
import { heuteISO } from './datum'

export type Zuweisung = { assignee_crew_id?: unknown; assignee_user_id?: unknown }

const MITGLIED = `(u.id = (SELECT owner_id FROM projects WHERE id = ?)
                   OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = ? AND m.user_id = u.id))`

/** Die Konten der zuständigen Person, die das Projekt öffnen können. */
export async function kontenDerZustaendigen(projektId: number, t: Zuweisung): Promise<number[]> {
  let zeilen: any[] = []
  if (t.assignee_user_id != null) {
    zeilen = await db.all(`SELECT u.id FROM users u WHERE u.id = ? AND ${MITGLIED}`,
      [Number(t.assignee_user_id), projektId, projektId])
  } else if (t.assignee_crew_id != null) {
    zeilen = await db.all(
      `SELECT u.id FROM crew c JOIN users u ON LOWER(u.email) = LOWER(c.email)
        WHERE c.id = ? AND c.project_id = ? AND c.email <> '' AND ${MITGLIED}`,
      [Number(t.assignee_crew_id), projektId, projektId, projektId])
  }
  return zeilen.map((z) => Number(z.id))
}

/** Wohin der Klick führt: die Aufgabenseite mit offenem Detail (AU5). */
export const aufgabenPfad = (projektId: number, aufgabeId: number) => `/projects/${projektId}/aufgaben?aufgabe=${aufgabeId}`

/** JJJJ-MM-TT als TT.MM.JJJJ */
const datum = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`

type AufgabeFuerMeldung = Zuweisung & { id: number; project_id: number; title: string; frist?: string | null }

/**
 * Meldung bei Zuweisung. Mit `vorher` (die Zuständigkeit vor dem Speichern)
 * bekommen nur Konten eine Meldung, die vorher nicht zuständig waren: eine
 * Zuweisung, eine Meldung, auch wenn das Detail mehrfach speichert. Wirft
 * nicht - die Aufgabe ist schon gespeichert, wenn die Meldung scheitert.
 */
export async function meldeZuweisung(a: AufgabeFuerMeldung, ausgeloestVon: number, vorher?: Zuweisung): Promise<number> {
  try {
    const projektId = Number(a.project_id)
    const bisher = new Set(vorher ? await kontenDerZustaendigen(projektId, vorher) : [])
    const empfaenger = (await kontenDerZustaendigen(projektId, a)).filter((id) => !bisher.has(id))
    if (empfaenger.length === 0) return 0
    const [wer, projekt] = await Promise.all([
      db.get('SELECT name FROM users WHERE id = ?', [ausgeloestVon]) as Promise<any>,
      db.get('SELECT title FROM projects WHERE id = ?', [projektId]) as Promise<any>,
    ])
    return await melde({
      empfaenger,
      art: 'aufgabe_zugewiesen',
      titel: `Aufgabe zugewiesen: ${a.title}`,
      text: `${wer?.name || 'Jemand'} hat dir „${a.title}“ in ${projekt?.title ?? 'einem Projekt'} zugewiesen.`
        + (a.frist ? ` Frist: ${datum(a.frist)}.` : ''),
      pfad: aufgabenPfad(projektId, Number(a.id)),
      projectId: projektId,
      ausgeloestVon,
    })
  } catch (fehler: any) {
    console.warn('[Aufgaben] Meldung bei Zuweisung nicht gespeichert:', fehler?.message || fehler)
    return 0
  }
}

/** Der Tag nach einem Datum JJJJ-MM-TT, ohne Zeitzone (UTC-Mittag). */
export function tagDanach(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/**
 * Erinnerung am Tag vor der Frist (Z2, mit "n Tage vor Drehtag"): offene
 * Aufgaben einer Person mit Konto, deren Frist morgen ist. Läuft im täglichen
 * Lauf des Servers (index.ts: beim Start und danach alle 24 Stunden). Ein
 * schlafender Server erinnert nicht; wacht er am Tag vor der Frist auf, holt
 * der Start das nach. Doppelt wird nicht erinnert: hat das Konto heute schon
 * eine Erinnerung zu dieser Aufgabe, kommt keine zweite - auch wenn der
 * Server an einem Tag mehrmals startet. "Heute" ist der Tag in Berlin.
 */
export async function erinnereAnFristen(): Promise<number> {
  const heute = heuteISO()
  const morgen = tagDanach(heute)
  const zeilen = await db.all(
    `SELECT t.id, t.project_id, t.title, t.due_date, t.due_offset_days, t.shoot_day_id,
            t.assignee_crew_id, t.assignee_user_id, ${FRIST_DREHTAG_SQL}, p.title AS projekt
       FROM project_tasks t JOIN projects p ON p.id = t.project_id
      WHERE t.status <> 'erledigt'
        AND (t.assignee_crew_id IS NOT NULL OR t.assignee_user_id IS NOT NULL)
        AND (t.due_date = ?::date OR (t.shoot_day_id IS NOT NULL AND t.due_offset_days IS NOT NULL))`,
    [morgen]) as any[]
  let gemeldet = 0
  for (const t of zeilen) {
    if (fristVon(t, t.frist_drehtag) !== morgen) continue
    const projektId = Number(t.project_id)
    const pfad = aufgabenPfad(projektId, Number(t.id))
    const konten = await kontenDerZustaendigen(projektId, t)
    if (konten.length === 0) continue
    const schon = new Set(((await db.all(
      `SELECT user_id FROM notifications
        WHERE kind = 'aufgabe_frist' AND path = ? AND user_id = ANY(?)
          AND (created_at AT TIME ZONE 'Europe/Berlin')::date = ?::date`,
      [pfad, konten, heute])) as any[]).map((z) => Number(z.user_id)))
    const empfaenger = konten.filter((id) => !schon.has(id))
    if (empfaenger.length === 0) continue
    gemeldet += await melde({
      empfaenger,
      art: 'aufgabe_frist',
      titel: `Frist morgen: ${t.title}`,
      text: `„${t.title}“ in ${t.projekt} ist morgen fällig (${datum(morgen)}).`,
      pfad,
      projectId: projektId,
    })
  }
  return gemeldet
}
