/**
 * Löschung nach DSGVO; die Auskunft steht in lib/auskunft.ts (AP D8).
 *
 * Eine Produktion sammelt Personendaten: Namen, Telefonnummern, Adressen,
 * Gagen, Anwesenheitszeiten. Art. 15 gibt jeder betroffenen Person das Recht
 * zu erfahren, was gespeichert ist; Art. 17 das Recht auf Löschung.
 *
 * Gelöscht wird hier **nicht** ersatzlos, sondern anonymisiert: Eine Dispo
 * von vorletztem Jahr muss nachvollziehbar bleiben, und eine Honorarzeile
 * gehört zehn Jahre in die Buchhaltung. Was verschwindet, ist der Bezug zur
 * Person - Name, Kontakt, Adresse. Was bleibt, ist die Tatsache, dass an dem
 * Tag jemand in dieser Funktion gearbeitet hat.
 */
import { db } from '../db'

import type { Personenart } from './auskunft'

const ART_TABELLE: Record<Personenart, string> = {
  crew: 'crew',
  cast: '"cast"',
  extra: 'extras',
}

const ART_NAMENSFELD: Record<Personenart, string> = {
  crew: 'name',
  cast: 'actor_name',
  extra: 'name',
}

/**
 * Entfernt den Personenbezug, lässt die Produktionsdaten stehen.
 *
 * Gibt zurück, was angefasst wurde - das gehört ins Protokoll, damit die
 * Löschung später belegbar ist.
 */
export async function anonymisiere(
  projectId: number,
  art: Personenart,
  personId: number,
  grund = ''
): Promise<{ ersatzname: string; betroffen: Record<string, number> } | null> {
  const tabelle = ART_TABELLE[art]
  const namensfeld = ART_NAMENSFELD[art]
  const person = (await db.get(
    `SELECT * FROM ${tabelle} WHERE id = ? AND project_id = ?`,
    [personId, projectId]
  )) as any
  if (!person) return null

  // Der Ersatzname nennt die Funktion, nicht die Person: Auf einer alten
  // Dispo soll stehen, dass dort jemand in dieser Rolle gearbeitet hat - im
  // Stab die Funktion, in der Besetzung die gespielte Figur, sonst die
  // Komparserie. Vorher stand bei Besetzung und Komparserie "Person".
  const figur = art === 'cast' && person.character_id
    ? ((await db.get('SELECT name FROM characters WHERE id = ?', [person.character_id])) as any)?.name
    : ''
  const funktion = String(
    art === 'crew' ? person.role || person.department : art === 'cast' ? figur || 'Darsteller' : 'Komparse'
  ).trim() || 'Person'
  const ersatzname = `${funktion} (entfernt)`
  const betroffen: Record<string, number> = {}

  // Alles, was die Person wiedererkennbar macht. Geburtsdatum und
  // Erziehungsberechtigte gehören dazu: Gemessen am 26.10.2026 standen nach
  // der Anonymisierung eines minderjährigen Komparsen noch Name und Mail der
  // Mutter und sein Geburtstag in der Datenbank. Gage, Vertragsart und
  // Bewilligungsaktenzeichen bleiben - Buchhaltung und Nachweis des Drehs.
  const leeren: Record<Personenart, string[]> = {
    crew: ['email', 'phone', 'notes', 'availability_notes'],
    cast: ['email', 'phone', 'notes', 'agency', 'agent', 'agent_email', 'availability_notes',
      'guardian_name', 'guardian_email', 'guardian_phone'],
    extra: ['email', 'phone', 'notes', 'agency', 'guardian_name', 'guardian_email'],
  }
  const aufNull: Record<Personenart, string[]> = {
    crew: ['birthdate', 'contact_id'],
    cast: ['birthdate', 'contact_id', 'photo_url', 'agency_id'],
    extra: ['birthdate', 'agency_id'],
  }
  const spalten = new Set(((await db.all(
    'SELECT column_name FROM information_schema.columns WHERE table_name = ?',
    [tabelle.replace(/"/g, '')]
  )) as any[]).map((z) => z.column_name))

  const zuweisungen = [
    `${namensfeld} = ?`,
    ...leeren[art].filter((f) => spalten.has(f)).map((f) => `${f} = ''`),
    ...aufNull[art].filter((f) => spalten.has(f)).map((f) => `${f} = NULL`),
  ]
  const zeile = await db.run(
    `UPDATE ${tabelle} SET ${zuweisungen.join(', ')} WHERE id = ? AND project_id = ?`,
    [ersatzname, personId, projectId]
  )
  betroffen[art] = zeile.changes

  // Freitexte, in denen der Name stehen könnte, werden geleert - nicht
  // durchsucht. Eine Teilsuche in Fließtext würde entweder zu viel oder zu
  // wenig treffen.
  const notizen = await db.run(
    `UPDATE call_sheet_entries SET notes = '' WHERE person_type = ? AND person_id = ?`,
    [art, personId]
  )
  betroffen.dispo_notizen = notizen.changes

  const zeitnotizen = await db.run(
    `UPDATE timesheets SET notes = '' WHERE person_type = ? AND person_id = ? AND project_id = ? AND notes <> ''`,
    [art, personId, projectId]
  )
  betroffen.zeiten_notizen = zeitnotizen.changes

  const verpflegung = await db.run(
    'DELETE FROM catering_preferences WHERE person_type = ? AND person_id = ? AND project_id = ?',
    [art, personId, projectId]
  )
  betroffen.verpflegung = verpflegung.changes

  // Abschriften des Namens an anderen Stellen. Gemessen am 29.11.2026: Nach dem
  // Entfernen trug die Reise weiter den Namen, der Verteiler Name und
  // Mailadresse. Zeitraum, Nächte und Sperrtag bleiben - ohne Namen und ohne
  // Freitext. Verträge bleiben unverändert: Sie sind der Beleg der Produktion.
  betroffen.reisen = (await db.run(
    `UPDATE trips SET person_name = ?, notes = '' WHERE project_id = ? AND person_type = ? AND person_id = ?`,
    [ersatzname, projectId, art, personId]
  )).changes
  betroffen.zimmer = (await db.run(
    `UPDATE accommodation_rooms SET person_name = ? WHERE person_type = ? AND person_id = ?
        AND accommodation_id IN (SELECT id FROM accommodations WHERE project_id = ?)`,
    [ersatzname, art, personId, projectId]
  )).changes
  // Ein Verteiler braucht nur Name und Adresse - ohne beides bleibt nichts übrig
  betroffen.verteiler = (await db.run(
    `DELETE FROM email_group_members WHERE project_id = ?
        AND ((kind = ? AND person_id = ?) OR (email <> '' AND LOWER(email) = LOWER(?)))`,
    [projectId, art, personId, person.email || '']
  )).changes
  if (art === 'cast') {
    betroffen.casting = (await db.run(
      `UPDATE casting_proposals SET actor_name = ?, showreel_url = '', note = '' WHERE taken_cast_id = ?`, [ersatzname, personId]
    )).changes
    // Der Grund eines Sperrtags ist Freitext; kommt er aus einem Termin, steht dort nichts Eigenes
    betroffen.sperrtage = (await db.run(
      `UPDATE cast_blackout_dates SET reason = '' WHERE cast_id = ? AND project_id = ? AND reason <> ''`, [personId, projectId]
    )).changes
  }

  // Verschickte Mails: Adresse unkenntlich, der Beleg bleibt.
  if (person.email) {
    const mails = await db.run(
      `UPDATE email_outbox SET recipient_email = '', recipient_name = ?, html = ''
        WHERE project_id = ? AND LOWER(recipient_email) = LOWER(?)`,
      [ersatzname, projectId, person.email]
    )
    betroffen.mails = mails.changes
  }

  await db.run(
    `INSERT INTO audit_log (project_id, user_id, user_name, action, entity_type, entity_id, old_value, new_value)
     VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`,
    [
      projectId,
      'Datenschutz',
      'anonymisiert',
      art,
      personId,
      JSON.stringify({ grund }),
      JSON.stringify({ ersatzname, betroffen, zeitpunkt: new Date().toISOString() }),
    ]
  ).catch(() => undefined)

  return { ersatzname, betroffen }
}
