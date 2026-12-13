/**
 * Auskunft nach Art. 15 DSGVO als lesbares Dokument (Plan Kino-Ausbau, AP D8).
 *
 * Je Bereich eine Tabelle mit deutschen Feldnamen - für den Bildschirm und
 * das PDF (`spalten`, `zeilen`). Die rohen Einträge (`eintraege`) bleiben für
 * die maschinenlesbare Datei (Art. 20), ohne Zugangsschlüssel.
 *
 * Gesucht wird, was strukturiert an der Person hängt. Was nicht gesucht wird,
 * sagt das Dokument selbst (`NICHT_ENTHALTEN`).
 */
import { db } from '../db'
import { gagenVerbergen } from './gagenschutz'
import { istGeheimnis } from './wiederherstellung'
import { renderDocument, section, table, definitions, hint, fmtMoney, fmtTime } from './documentLayout'
import { STAND_NAME, type Stand } from './zettelStand'
import { ARTEN as VERTRAGSARTEN } from './vertraege'
import { agenturSpalten, agenturVerbund } from './agentur'
import { effektiveUnit, drehtagNameSql } from './units'
import { fristVon, FRIST_DREHTAG_SQL } from './aufgabenFrist'

export type Personenart = 'crew' | 'cast' | 'extra'

/** Ein Bereich der Auskunft: woher, und was dort steht. */
export type Auskunftsposten = {
  bereich: string
  erklaerung: string
  eintraege: any[]
  spalten: string[]
  zeilen: string[][]
}
export type Auskunft = { name: string; funktion: string; person: any; posten: Auskunftsposten[] }

const ART_TABELLE: Record<Personenart, string> = { crew: 'crew', cast: '"cast"', extra: 'extras' }
export const ART_NAME: Record<Personenart, string> = { crew: 'Stab', cast: 'Besetzung', extra: 'Komparserie' }

// ─── Werte lesbar machen ─────────────────────────────────────────────────────

const leer = (w: unknown) => w === null || w === undefined || w === ''
const text = (w: unknown) => (leer(w) ? '' : String(w))
const jaNein = (w: unknown) => (leer(w) ? '' : w === true || w === 1 ? 'Ja' : 'Nein')
const euro = (w: unknown) => (leer(w) ? '' : fmtMoney(Number(w)))
const uhr = (w: unknown) => (leer(w) ? '' : fmtTime(Number(w)))
/** Datum oder Zeitstempel als Tag; DATE-Spalten kommen je nach Abfrage als eines von beiden. */
const tag = (w: unknown): string => {
  const t = text(w instanceof Date ? w.toISOString() : w).slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t.split('-').reverse().join('.') : t
}
const zeitpunkt = (w: unknown): string => {
  if (leer(w)) return ''
  const d = new Date(w as any)
  if (Number.isNaN(d.getTime())) return text(w)
  return d.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
const aus = (namen: Record<string, string>) => (w: unknown) => namen[text(w)] ?? text(w)

const VERTRAG_STAND = aus({ entwurf: 'Entwurf', versendet: 'versendet', bestaetigt: 'bestätigt', abgelehnt: 'abgelehnt', zurueckgezogen: 'zurückgezogen' })
const VERTRAG_ART = aus(Object.fromEntries(VERTRAGSARTEN.map((a) => [a.art, a.name])))
const MAIL_STAND = aus({ wartet: 'wartet auf Versand', gesendet: 'gesendet', fehlgeschlagen: 'fehlgeschlagen', ohne_versand: 'nicht verschickt (kein Mailserver)' })
const REISE_STAND = aus({ entwurf: 'Entwurf' })
const AUFGABE_STAND = aus({ offen: 'offen', in_arbeit: 'in Arbeit', abnahme: 'zur Prüfung', erledigt: 'erledigt' })
const ZETTEL_STAND = (w: unknown) => STAND_NAME[text(w) as Stand] ?? text(w)
const KSK = (w: unknown) => (w === true ? 'Ja' : w === false ? 'Nein' : '')

// ─── Stammdaten ──────────────────────────────────────────────────────────────

type Feld = { spalte: string; titel: string; wert?: (w: any, person: any) => string; bereich?: 'kontakt'; geld?: true }

/**
 * Die Spalten der drei Personentabellen mit ihrem deutschen Namen. Eine neue
 * Spalte ohne Eintrag hier oder in `OHNE_AUSKUNFT` lässt den Test scheitern
 * ("jede Spalte der drei Personentabellen …").
 */
export const STAMMFELDER: Record<Personenart, Feld[]> = {
  cast: [
    { spalte: 'actor_name', titel: 'Name' },
    { spalte: 'character_id', titel: 'Figur', wert: (_w, p) => text(p.figur) },
    { spalte: 'birthdate', titel: 'Geburtsdatum', wert: tag },
    { spalte: 'contract_type', titel: 'Vertragsart' },
    { spalte: 'fee_per_day', titel: 'Gage je Tag', wert: euro, geld: true },
    { spalte: 'hold_allowed', titel: 'Haltetage vereinbart', wert: jaNein },
    { spalte: 'hold_fee_per_day', titel: 'Haltegage je Tag', wert: (w, p) => (p.hold_allowed ? euro(w) : ''), geld: true },
    { spalte: 'drop_allowed', titel: 'Unterbrechung (Drop/Pickup) vereinbart', wert: jaNein },
    { spalte: 'drop_min_days', titel: 'Unterbrechung ab Kalendertagen', wert: (w, p) => (p.drop_allowed ? text(w) : '') },
    { spalte: 'ksk_relevant', titel: 'Künstlersozialabgabe', wert: KSK },
    { spalte: 'availability_notes', titel: 'Verfügbarkeit' },
    { spalte: 'notes', titel: 'Notizen' },
    { spalte: 'photo_url', titel: 'Foto hinterlegt', wert: (w) => (w ? 'Ja' : '') },
    { spalte: 'school_bound', titel: 'Vollzeitschulpflichtig', wert: KSK },
    { spalte: 'permit_granted', titel: 'Bewilligung der Aufsichtsbehörde', wert: (w, p) => (p.birthdate ? jaNein(w) : '') },
    { spalte: 'permit_reference', titel: 'Aktenzeichen der Bewilligung' },
    { spalte: 'permit_valid_until', titel: 'Bewilligung gültig bis', wert: tag },
    { spalte: 'email', titel: 'E-Mail', bereich: 'kontakt' },
    { spalte: 'phone', titel: 'Telefon', bereich: 'kontakt' },
    { spalte: 'agency', titel: 'Agentur', bereich: 'kontakt' },
    { spalte: 'agency_id', titel: 'Kontakt der Agentur', bereich: 'kontakt', wert: (_w, p) => [p.agency_contact, p.agency_email, p.agency_phone].filter(Boolean).join(' · ') },
    { spalte: 'agent', titel: 'Agentin oder Agent', bereich: 'kontakt' },
    { spalte: 'agent_email', titel: 'E-Mail der Agentur', bereich: 'kontakt' },
    { spalte: 'guardian_name', titel: 'Erziehungsberechtigt', bereich: 'kontakt' },
    { spalte: 'guardian_email', titel: 'E-Mail der Erziehungsberechtigten', bereich: 'kontakt' },
    { spalte: 'guardian_phone', titel: 'Telefon der Erziehungsberechtigten', bereich: 'kontakt' },
    { spalte: 'contact_id', titel: 'Im Adressbuch der Firma', bereich: 'kontakt', wert: (w) => (w ? 'Ja' : '') },
  ],
  crew: [
    { spalte: 'name', titel: 'Name' },
    { spalte: 'role', titel: 'Funktion' },
    { spalte: 'department', titel: 'Abteilung' },
    { spalte: 'unit_id', titel: 'Unit', wert: (_w, p) => (p.all_units ? 'alle Units' : text(p.unit_name)) },
    { spalte: 'birthdate', titel: 'Geburtsdatum', wert: tag },
    { spalte: 'contract_type', titel: 'Vertragsart' },
    { spalte: 'fee_per_day', titel: 'Gage je Tag', wert: euro, geld: true },
    { spalte: 'fee_per_week', titel: 'Gage je Woche', wert: euro, geld: true },
    { spalte: 'prep_days', titel: 'Vorbereitungstage', wert: (w) => (Number(w) ? text(w) : '') },
    { spalte: 'wrap_days', titel: 'Abwicklungstage', wert: (w) => (Number(w) ? text(w) : '') },
    { spalte: 'ksk_relevant', titel: 'Künstlersozialabgabe', wert: KSK },
    { spalte: 'availability_notes', titel: 'Verfügbarkeit' },
    { spalte: 'notes', titel: 'Notizen' },
    { spalte: 'fahrzeuge', titel: 'Fahrer von' },
    { spalte: 'email', titel: 'E-Mail', bereich: 'kontakt' },
    { spalte: 'phone', titel: 'Telefon', bereich: 'kontakt' },
    { spalte: 'contact_id', titel: 'Im Adressbuch der Firma', bereich: 'kontakt', wert: (w) => (w ? 'Ja' : '') },
  ],
  extra: [
    { spalte: 'name', titel: 'Name' },
    { spalte: 'is_group', titel: 'Gruppe', wert: (w) => (w ? 'Ja' : '') },
    { spalte: 'headcount', titel: 'Köpfe', wert: (w, p) => (p.is_group ? text(w) : '') },
    { spalte: 'minors_included', titel: 'Mit Minderjährigen', wert: (w, p) => (p.is_group ? jaNein(w) : '') },
    { spalte: 'tariff_group', titel: 'Tarifgruppe' },
    { spalte: 'birthdate', titel: 'Geburtsdatum', wert: tag },
    { spalte: 'fee_per_day', titel: 'Tagessatz', wert: euro, geld: true },
    { spalte: 'notes', titel: 'Notizen' },
    { spalte: 'school_bound', titel: 'Vollzeitschulpflichtig', wert: KSK },
    { spalte: 'permit_granted', titel: 'Bewilligung der Aufsichtsbehörde', wert: (w, p) => (p.birthdate ? jaNein(w) : '') },
    { spalte: 'email', titel: 'E-Mail', bereich: 'kontakt' },
    { spalte: 'phone', titel: 'Telefon', bereich: 'kontakt' },
    { spalte: 'agency', titel: 'Agentur', bereich: 'kontakt' },
    { spalte: 'agency_id', titel: 'Kontakt der Agentur', bereich: 'kontakt', wert: (_w, p) => [p.agency_contact, p.agency_email, p.agency_phone].filter(Boolean).join(' · ') },
    { spalte: 'guardian_name', titel: 'Erziehungsberechtigt', bereich: 'kontakt' },
    { spalte: 'guardian_email', titel: 'E-Mail der Erziehungsberechtigten', bereich: 'kontakt' },
  ],
}

/** Spalten, die der Person nichts sagen, mit Grund. */
export const OHNE_AUSKUNFT: Record<string, string> = {
  id: 'Kennung der Zeile',
  project_id: 'Das Projekt steht im Kopf',
  sort_order: 'Reihenfolge in der Liste',
  all_units: 'steht in "Unit"',
}

// ─── Bereiche ────────────────────────────────────────────────────────────────

type Spalte = [titel: string, wert: (z: any) => string]

/** Nur Spalten, in denen bei mindestens einem Eintrag etwas steht. */
function alsTabelle(eintraege: any[], felder: Spalte[]): { spalten: string[]; zeilen: string[][] } {
  if (eintraege.length === 0) return { spalten: [], zeilen: [] }
  const zeilen = eintraege.map((z) => felder.map(([, wert]) => wert(z)))
  const belegt = felder.map((_f, i) => zeilen.some((z) => z[i] !== ''))
  return { spalten: felder.filter((_f, i) => belegt[i]).map(([t]) => t), zeilen: zeilen.map((z) => z.filter((_w, i) => belegt[i])) }
}

/** Eine Zeile ohne Zugangsschlüssel - der Link zur Dispo ist ein Schlüssel, keine Angabe über die Person. */
const ohneSchluessel = (z: any) => Object.fromEntries(Object.entries(z).filter(([k]) => !istGeheimnis(k)))

const DREHTAG: Spalte[] = [['Drehtag', (z) => text(z.drehtag)], ['Datum', (z) => tag(z.date)]]

/**
 * Trägt alles zusammen, was zu einer Person im Projekt gespeichert ist.
 *
 * Die Reihenfolge folgt dem, was die Person wissen will: wer bin ich hier,
 * wann war ich da, was wurde vereinbart, was über mich notiert. Ohne
 * `mitGagen` fehlen Gagen und Verträge ganz - wie überall sonst für Rollen
 * unterhalb der Produktion (lib/gagenschutz.ts).
 */
export async function auskunft(
  projectId: number, art: Personenart, personId: number, optionen: { mitGagen?: boolean } = {}
): Promise<Auskunft | null> {
  const mitGagen = optionen.mitGagen !== false
  const person = (await db.get(
    art === 'cast'
      ? `SELECT c.*, ch.name AS figur, ${agenturSpalten('c')}
           FROM "cast" c LEFT JOIN characters ch ON ch.id = c.character_id ${agenturVerbund('c')} WHERE c.id = ? AND c.project_id = ?`
      : art === 'extra'
        ? `SELECT e.*, ${agenturSpalten('e')} FROM extras e ${agenturVerbund('e')} WHERE e.id = ? AND e.project_id = ?`
        : `SELECT c.*, u.name AS unit_name,
                  (SELECT string_agg(v.name, ', ' ORDER BY v.name) FROM vehicles v WHERE v.driver_crew_id = c.id) AS fahrzeuge
             FROM crew c LEFT JOIN units u ON u.id = ${effektiveUnit('c')} WHERE c.id = ? AND c.project_id = ?`,
    [personId, projectId]
  )) as any
  if (!person) return null

  const posten: Auskunftsposten[] = []
  const dazu = (bereich: string, erklaerung: string, eintraege: any[], felder: Spalte[]) => {
    const roh = eintraege.map(ohneSchluessel).map((z) => (mitGagen ? z : gagenVerbergen(z)))
    posten.push({ bereich, erklaerung, eintraege: roh, ...alsTabelle(roh, felder) })
  }
  const alle = (sql: string, werte: any[] = [art, personId, projectId]) => db.all(sql, werte) as Promise<any[]>

  // Stammdaten und Kontakt: zwei Spalten, nur was ausgefüllt ist
  for (const [bereich, erklaerung, kontakt] of [
    ['Stammdaten', 'Was beim Anlegen der Person und danach erfasst wurde.', false],
    ['Kontakt', 'Wie die Person erreichbar ist und wer sie vertritt.', true],
  ] as const) {
    const zeilen = STAMMFELDER[art]
      .filter((f) => (f.bereich === 'kontakt') === kontakt && (mitGagen || !f.geld))
      .map((f) => [f.titel, f.wert ? f.wert(person[f.spalte], person) : text(person[f.spalte])])
      .filter(([, wert]) => wert !== '')
    // Die rohe Zeile steht einmal, unter Stammdaten
    const roh = kontakt ? [] : [mitGagen ? ohneSchluessel(person) : gagenVerbergen(ohneSchluessel(person))]
    posten.push({ bereich, erklaerung, eintraege: roh, spalten: ['Angabe', 'Wert'], zeilen })
  }

  dazu('Einsätze', 'Für welche Drehtage die Person auf der Disposition stand, mit ihren Zeiten.', await alle(
    `SELECT e.*, d.date, ${drehtagNameSql('d', 'u')} AS drehtag
       FROM call_sheet_entries e
       JOIN call_sheets s ON s.id = e.call_sheet_id
       JOIN shoot_days d ON d.id = s.shoot_day_id
       LEFT JOIN units u ON u.id = ${effektiveUnit('d')}
      WHERE e.person_type = ? AND e.person_id = ? AND d.project_id = ?
      ORDER BY d.date ASC, d.day_number ASC`), [
    ...DREHTAG,
    ['Call', (z) => uhr(z.call_time)],
    ['Abholung', (z) => uhr(z.pickup_time)],
    ['Abholort', (z) => text(z.pickup_location)],
    ['Maske', (z) => uhr(z.makeup_time)],
    ['Kostüm', (z) => uhr(z.wardrobe_time)],
    ['Probe', (z) => uhr(z.blk_reh)],
    ['Am Set', (z) => uhr(z.on_set)],
    ['Frei ab', (z) => uhr(z.lose_at)],
    ['Ende', (z) => uhr(z.wrap_time)],
    ['Köpfe', (z) => (Number(z.headcount) > 1 ? text(z.headcount) : '')],
    ['Notiz', (z) => text(z.notes)],
    ['Verschickt', (z) => zeitpunkt(z.sent_at)],
    ['Gesehen', (z) => zeitpunkt(z.viewed_at)],
    ['Bestätigt', (z) => zeitpunkt(z.confirmed_at)],
    ['Eingecheckt', (z) => zeitpunkt(z.checked_in_at) || jaNein(z.checked_in)],
  ])

  dazu('Arbeitszeiten', 'Erfasste Anwesenheit, Pausen und Überstunden.', await alle(
    `SELECT t.*, d.date, ${drehtagNameSql('d', 'u')} AS drehtag
       FROM timesheets t
       LEFT JOIN shoot_days d ON d.id = t.shoot_day_id
       LEFT JOIN units u ON u.id = ${effektiveUnit('d')}
      WHERE t.person_type = ? AND t.person_id = ? AND t.project_id = ?
      ORDER BY d.date ASC`), [
    ...DREHTAG,
    ['Beginn', (z) => uhr(z.call_time)],
    ['Ende', (z) => uhr(z.wrap_time)],
    ['Pause', (z) => (leer(z.break_minutes) ? '' : `${z.break_minutes} Min.`)],
    ['Fahrzeit', (z) => (Number(z.travel_minutes) ? `${z.travel_minutes} Min.` : '')],
    ['Überstunden', (z) => (leer(z.overtime_hours) ? '' : `${Number(z.overtime_hours).toLocaleString('de-DE')} Std.`)],
    ['Mahlzeit verspätet', (z) => (z.meal_penalty === true ? 'Ja' : '')],
    ['Stand', (z) => ZETTEL_STAND(z.status)],
    ['Notiz', (z) => text(z.notes)],
  ])

  if (art === 'cast') {
    dazu('Tagesberichte', 'Zeiten der Person im Bericht des Drehtags.', await alle(
      `SELECT c.*, d.date, ${drehtagNameSql('d', 'u')} AS drehtag
         FROM daily_report_cast c
         JOIN daily_reports r ON r.id = c.daily_report_id
         JOIN shoot_days d ON d.id = r.shoot_day_id
         LEFT JOIN units u ON u.id = ${effektiveUnit('d')}
        WHERE c.cast_id = ? AND d.project_id = ? ORDER BY d.date ASC`, [personId, projectId]), [
      ...DREHTAG,
      ['Call', (z) => uhr(z.call_time)], ['Maske', (z) => uhr(z.makeup_in)], ['Am Set', (z) => uhr(z.on_set)], ['Ende', (z) => uhr(z.wrap)],
    ])
    dazu('Sperrtage', 'Tage, an denen die Person nicht verfügbar ist.', await alle(
      `SELECT b.*, COALESCE(t.title, b.reason) AS grund FROM cast_blackout_dates b LEFT JOIN project_events t ON t.id = b.event_id
        WHERE b.cast_id = ? AND b.project_id = ? ORDER BY b.start_date`, [personId, projectId]), [
      ['Von', (z) => tag(z.start_date)], ['Bis', (z) => tag(z.end_date)], ['Grund', (z) => text(z.grund)],
    ])
  }
  dazu('Termine', 'Kalendertermine, zu denen die Person eingetragen ist.', await alle(
    `SELECT e.title, e.type, e.start_date, e.end_date FROM event_people ep JOIN project_events e ON e.id = ep.event_id
      WHERE ep.person_type = ? AND ep.person_id = ? AND ep.project_id = ? ORDER BY e.start_date`), [
    ['Termin', (z) => text(z.title)], ['Art', (z) => text(z.type)], ['Von', (z) => tag(z.start_date)], ['Bis', (z) => tag(z.end_date)],
  ])

  if (mitGagen) {
    dazu('Verträge', 'Verträge mit der Person, ihr Stand und hinterlegte Exemplare. Der Wortlaut steht in der maschinenlesbaren Datei.', await alle(
      `SELECT v.*, (SELECT string_agg(f.filename, ', ' ORDER BY f.created_at) FROM project_files f
                     WHERE f.project_id = v.project_id AND f.entity_type = 'contract' AND f.entity_id = v.id AND f.deleted_at IS NULL) AS dateien
         FROM contracts v WHERE v.person_type = ? AND v.person_id = ? AND v.project_id = ? ORDER BY v.created_at`), [
      ['Vertrag', (z) => text(z.title)],
      // Die Art nur, wenn der Titel sie nicht schon nennt
      ['Art', (z) => (text(z.title).startsWith(VERTRAG_ART(z.kind)) ? '' : VERTRAG_ART(z.kind))],
      ['Stand', (z) => VERTRAG_STAND(z.status)],
      ['Gage', (z) => (Number(z.fee_cents) ? euro(z.fee_cents) : '')],
      // Der Link gilt ab hier; ob eine Mail hinausging, steht unter "E-Mails"
      ['Freigegeben', (z) => zeitpunkt(z.sent_at)],
      ['Bestätigt', (z) => zeitpunkt(z.confirmed_at)],
      ['Bestätigt als', (z) => text(z.confirmed_name)],
      // Name und Zeitpunkt in einer Spalte: Die Tabelle ist im PDF schon eng
      ['Abgelehnt', (z) => [zeitpunkt(z.declined_at), text(z.declined_name)].filter(Boolean).join(' von ')],
      ['Grund der Ablehnung', (z) => text(z.decline_reason)],
      ['Notizen', (z) => text(z.notes)],
      ['Dateien', (z) => text(z.dateien)],
    ])
  }

  dazu('Reisen', 'Reisen der Person mit Zeitraum, Strecke und Unterkunft.', await alle(
    `SELECT t.*, a.name AS unterkunft FROM trips t LEFT JOIN accommodations a ON a.id = t.accommodation_id
      WHERE t.person_type = ? AND t.person_id = ? AND t.project_id = ? ORDER BY t.from_date`), [
    ['Anlass', (z) => text(z.purpose)], ['Von', (z) => tag(z.from_date)], ['Bis', (z) => tag(z.to_date)],
    ['Strecke', (z) => (Number(z.kilometers) ? `${z.kilometers} km` : '')],
    ['Unterkunft', (z) => text(z.unterkunft)],
    ['Übernachtung', (z) => (Number(z.lodging_cents) ? euro(z.lodging_cents) : '')],
    ['Stand', (z) => REISE_STAND(z.status)], ['Notizen', (z) => text(z.notes)],
  ])
  dazu('Unterkunft', 'Zimmer, in denen die Person eingetragen ist.', await alle(
    `SELECT r.room_label, r.nights, a.name, a.city, a.check_in, a.check_out FROM accommodation_rooms r JOIN accommodations a ON a.id = r.accommodation_id
      WHERE r.person_type = ? AND r.person_id = ? AND a.project_id = ? ORDER BY a.check_in, r.sort_order`), [
    ['Haus', (z) => [z.name, z.city].filter(Boolean).join(', ')], ['Zimmer', (z) => text(z.room_label)],
    ['Anreise', (z) => tag(z.check_in)], ['Abreise', (z) => tag(z.check_out)], ['Nächte', (z) => (Number(z.nights) ? text(z.nights) : '')],
  ])
  dazu('Fahrten', 'Fahrten der Fahrdispo, als Mitfahrt oder am Steuer.', await alle(
    `SELECT r.depart_time, r.from_place, r.to_place, v.name AS fahrzeug, d.date, ${drehtagNameSql('d', 'u')} AS drehtag,
            CASE WHEN r.driver_crew_id = ? AND ? = 'crew' THEN 'Fahrer' ELSE 'Mitfahrt' END AS als
       FROM call_sheet_rides r
       JOIN call_sheets s ON s.id = r.call_sheet_id
       JOIN shoot_days d ON d.id = s.shoot_day_id
       LEFT JOIN units u ON u.id = ${effektiveUnit('d')}
       LEFT JOIN vehicles v ON v.id = r.vehicle_id
      WHERE d.project_id = ? AND ((r.driver_crew_id = ? AND ? = 'crew') OR EXISTS (
        SELECT 1 FROM call_sheet_ride_people rp JOIN call_sheet_entries e ON e.id = rp.entry_id
         WHERE rp.ride_id = r.id AND e.person_type = ? AND e.person_id = ?))
      ORDER BY d.date, r.depart_time`, [personId, art, projectId, personId, art, art, personId]), [
    ...DREHTAG, ['Als', (z) => text(z.als)], ['Abfahrt', (z) => uhr(z.depart_time)],
    ['Von', (z) => text(z.from_place)], ['Nach', (z) => text(z.to_place)], ['Fahrzeug', (z) => text(z.fahrzeug)],
  ])
  dazu('Verpflegung', 'Angaben zur Ernährung, etwa Unverträglichkeiten.', await alle(
    'SELECT * FROM catering_preferences WHERE person_type = ? AND person_id = ? AND project_id = ?'), [
    ['Ernährung', (z) => text(z.dietary)], ['Allergien', (z) => text(z.allergies)], ['Notiz', (z) => text(z.notes)],
  ])
  if (art === 'cast') {
    dazu('Anschlussnotizen', 'Notizen zu Kostüm, Maske und Requisite an der Person.', await alle(
      `SELECT c.category, c.description, c.photos, d.date, s.scene_number FROM continuity_notes c
         LEFT JOIN scenes s ON s.id = c.scene_id LEFT JOIN shoot_days d ON d.id = c.shoot_day_id
        WHERE c.cast_id = ? AND c.project_id = ? ORDER BY d.date, c.id`, [personId, projectId]), [
      ['Datum', (z) => tag(z.date)], ['Szene', (z) => text(z.scene_number)], ['Art', (z) => text(z.category)], ['Notiz', (z) => text(z.description)],
      ['Fotos', (z) => { try { const n = JSON.parse(z.photos || '[]').length; return n ? String(n) : '' } catch { return '' } }],
    ])
  }
  if (art === 'crew') {
    // Seit AU1 hängt eine Aufgabe an der Person im Stab (assignee_crew_id),
    // seit AU3 kann ihre Frist am Drehtag hängen (lib/aufgabenFrist.ts)
    dazu('Aufgaben', 'Aufgaben, für die die Person zuständig ist.', await alle(
      `SELECT t.title, t.department, t.due_date, t.due_offset_days, t.shoot_day_id, t.status, ${FRIST_DREHTAG_SQL} FROM project_tasks t
        WHERE t.assignee_crew_id = ? AND t.project_id = ? ORDER BY t.due_date NULLS LAST, t.id`, [personId, projectId]), [
      ['Aufgabe', (z) => text(z.title)], ['Abteilung', (z) => text(z.department)], ['Frist', (z) => tag(fristVon(z, z.frist_drehtag))],
      ['Stand', (z) => AUFGABE_STAND(z.status)],
    ])
  }
  dazu('Verteiler', 'Mailverteiler, in denen die Person von Hand eingetragen ist.', await alle(
    `SELECT g.name AS verteiler, m.name, m.email FROM email_group_members m JOIN email_groups g ON g.id = m.group_id
      WHERE m.project_id = ? AND ((m.kind = ? AND m.person_id = ?) OR (m.email <> '' AND LOWER(m.email) = LOWER(?))) ORDER BY g.name`,
    [projectId, art, personId, person.email || '']), [
    ['Verteiler', (z) => text(z.verteiler)], ['Name', (z) => text(z.name)], ['E-Mail', (z) => text(z.email)],
  ])
  if (art === 'cast') {
    dazu('Casting', 'Vorschlag einer Agentur, aus dem die Besetzung übernommen wurde.', await alle(
      `SELECT v.actor_name, v.available, v.fee_per_day_cents, v.showreel_url, v.note, v.created_at FROM casting_proposals v
        WHERE v.taken_cast_id = ? ORDER BY v.created_at`, [personId]), [
      ['Vorgeschlagen', (z) => zeitpunkt(z.created_at)], ['Name', (z) => text(z.actor_name)], ['Verfügbar', (z) => jaNein(z.available)],
      ...(mitGagen ? [['Gage je Tag', (z: any) => euro(z.fee_per_day_cents)] as Spalte] : []),
      ['Showreel', (z) => text(z.showreel_url)], ['Notiz', (z) => text(z.note)],
    ])
  }
  dazu('E-Mails', 'Welche Nachrichten aus diesem Projekt an die Person gingen - ohne Inhalt.', await alle(
    `SELECT subject, status, created_at, sent_at, read_at FROM email_outbox
      WHERE project_id = ? AND recipient_email <> '' AND LOWER(recipient_email) = LOWER(?)
      ORDER BY created_at DESC LIMIT 200`, [projectId, person.email || '']), [
    ['Betreff', (z) => text(z.subject)], ['Stand', (z) => MAIL_STAND(z.status)], ['Angelegt', (z) => zeitpunkt(z.created_at)],
    ['Verschickt', (z) => zeitpunkt(z.sent_at)], ['Gelesen', (z) => zeitpunkt(z.read_at)],
  ])

  const name = text(person[art === 'cast' ? 'actor_name' : 'name']) || 'Ohne Namen'
  const funktion = art === 'crew' ? [person.role, person.department].filter(Boolean).join(', ') : art === 'cast' ? text(person.figur) : text(person.tariff_group)
  return { name, funktion, person: posten[0].eintraege[0], posten }
}

// ─── Dokument ────────────────────────────────────────────────────────────────

/** Was diese Auskunft nicht durchsucht - gehört in das Dokument, sonst behauptet es zu viel. */
export const NICHT_ENTHALTEN =
  'Nicht durchsucht sind Freitexte, die sich nicht einer Person zuordnen lassen (Drehbuch, Kommentare, Notizen an Szenen und Drehtagen), '
  + 'das Änderungsprotokoll und Daten außerhalb dieses Projekts, etwa das Adressbuch und die Buchhaltung der Firma.'

export function auskunftHtml(a: Auskunft & { projekt: string; erstellt_am: string; erstellt_von: string; verantwortlich: string }): string {
  const belegt = a.posten.filter((x) => x.zeilen.length > 0)
  const ohne = a.posten.filter((x) => x.zeilen.length === 0)
  // Bis acht Spalten bleiben die Wörter ganz (".ganz"); darüber reicht die
  // Breite nicht, dort darf jede Stelle umbrechen. Lange Zeichenketten ohne
  // Leerzeichen bekommen Umbruchstellen - sonst sprengen sie die Spalte.
  const brechbar = (w: string) => String(w ?? '').replace(/\S{25}(?=\S)/g, '$&\u200b')
  const ganz = (x: { spalten: string[] }, html: string) => (x.spalten.length <= 8 ? `<div class="ganz">${html}</div>` : html)
  const abschnitte = belegt.map((x) => section(x.bereich, hint(x.erklaerung) + ganz(x, table({
    columns: x.spalten.map((titel, i) => ({
      header: titel, value: (z: string[]) => brechbar(z[i]),
      ...(x.spalten.length === 2 && x.spalten[0] === 'Angabe' && i === 0 ? { width: '34%', muted: true } : {}),
    })),
    rows: x.zeilen,
  })), x.spalten[0] === 'Angabe' ? undefined : `${x.zeilen.length} ${x.zeilen.length === 1 ? 'Eintrag' : 'Einträge'}`)).join('')
  return renderDocument({
    kind: 'Datenschutz',
    title: 'Auskunft nach Artikel 15 DSGVO',
    subtitle: [a.name, a.funktion].filter(Boolean).join(' · '),
    project: a.projekt,
    meta: [
      { label: 'Stand', value: tag(a.erstellt_am) },
      { label: 'Projekt', value: a.projekt },
      { label: 'Verantwortlich', value: a.verantwortlich },
      { label: 'Erstellt von', value: a.erstellt_von },
    ],
    footnote: 'Vertraulich - nur für die betroffene Person',
    extraCss: '.sect .hint { margin: -3pt 0 5pt; } .ganz th, .ganz td { overflow-wrap: break-word; word-break: normal; }',
    body: definitions([
      { label: 'Über wen', value: a.name },
      { label: 'Im Projekt als', value: a.funktion },
      { label: 'Gespeichert in', value: `${belegt.length} von ${a.posten.length} Bereichen` },
    ])
      + abschnitte
      + (ohne.length > 0 ? section('Ohne Eintrag', hint(`In diesen Bereichen ist zu dieser Person nichts gespeichert: ${ohne.map((x) => x.bereich).join(', ')}.`)) : '')
      + section('Umfang', hint(NICHT_ENTHALTEN)),
  })
}
