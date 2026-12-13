/**
 * Papierkorb für gelöschte Einträge.
 *
 * Ein Klick auf das falsche Mülleimersymbol ist der häufigste Betriebsschaden
 * in einer Produktionssoftware - und bisher war der Eintrag dann weg. Statt
 * jede Route umzubauen, wird vor dem Löschen die ganze Zeile als JSON
 * abgelegt. Wiederherstellen heisst: dieselbe Zeile mit derselben Kennung
 * wieder einfügen, damit alles, was auf sie zeigt, wieder passt.
 *
 * Nicht alles gehört hierher: Buchhaltungsdaten werden storniert, nicht
 * gelöscht, und Mails aus dem Postausgang sind Belege. Aufgenommen sind die
 * Dinge, die im Alltag versehentlich verschwinden.
 */
import { db, TxClient } from '../db'
import { dateiIdAus } from './dateien'
import { terminSperrtageNachRueckkehr } from './sperrtage'
import { fristVon } from './aufgabenFrist'

/** Wie lange ein Eintrag im Papierkorb liegt. */
export const AUFBEWAHRUNG_TAGE = 30

/**
 * Tabellen, die über den Papierkorb gehen, mit lesbarem Namen und dem Feld,
 * aus dem die Beschriftung kommt.
 */
export const BEOBACHTET: Record<string, { bezeichnung: string; titelfeld: string }> = {
  scenes:         { bezeichnung: 'Szene',        titelfeld: 'title' },
  crew:           { bezeichnung: 'Stab',         titelfeld: 'name' },
  cast:           { bezeichnung: 'Besetzung',    titelfeld: 'actor_name' },
  characters:     { bezeichnung: 'Rolle',        titelfeld: 'name' },
  locations:      { bezeichnung: 'Motiv',        titelfeld: 'name' },
  shoot_days:     { bezeichnung: 'Drehtag',      titelfeld: 'date' },
  shots:          { bezeichnung: 'Einstellung',  titelfeld: 'shot_number' },
  equipment_items:{ bezeichnung: 'Equipment',    titelfeld: 'item' },
  project_tasks:  { bezeichnung: 'Aufgabe',      titelfeld: 'title' },
  vehicles:       { bezeichnung: 'Fahrzeug',     titelfeld: 'name' },
  extras:         { bezeichnung: 'Komparserie',  titelfeld: 'name' },
  budget_lines:   { bezeichnung: 'Budgetposten', titelfeld: 'description' },
  shoot_day_banners: { bezeichnung: 'Banner im Drehplan', titelfeld: 'text' },
  location_sets:  { bezeichnung: 'Set',          titelfeld: 'name' },
  permits:        { bezeichnung: 'Genehmigung',  titelfeld: 'title' },
  // Alles Weitere, was im Projekt gelöscht wird (AP D2). Vorher gingen diese
  // Einträge am Papierkorb vorbei und waren nach einem Klick weg
  // (Testbericht SALZWIND: "Papierkorb nur Szenen und Rollen").
  project_events:        { bezeichnung: 'Termin',            titelfeld: 'title' },
  cast_blackout_dates:   { bezeichnung: 'Sperrtag',          titelfeld: 'start_date' },
  moodboard_items:       { bezeichnung: 'Moodboard-Karte',   titelfeld: 'title' },
  comments:              { bezeichnung: 'Kommentar',         titelfeld: 'content' },
  continuity_notes:      { bezeichnung: 'Kontinuität',       titelfeld: 'description' },
  camera_reports:        { bezeichnung: 'Kamerabericht',     titelfeld: 'camera' },
  camera_takes:          { bezeichnung: 'Take',              titelfeld: 'take_number' },
  timesheets:            { bezeichnung: 'Stundenzettel',     titelfeld: 'notes' },
  expenses:              { bezeichnung: 'Beleg',             titelfeld: 'description' },
  financing_entries:     { bezeichnung: 'Finanzierungsposten', titelfeld: 'source' },
  financing_installments:{ bezeichnung: 'Rate',              titelfeld: 'label' },
  floorplans:            { bezeichnung: 'Set-Plan',          titelfeld: 'name' },
  floorplan_items:       { bezeichnung: 'Element im Set-Plan', titelfeld: 'label' },
  music_cues:            { bezeichnung: 'Musik-Cue',         titelfeld: 'title' },
  post_phases:           { bezeichnung: 'Postphase',         titelfeld: 'phase' },
  insurances:            { bezeichnung: 'Versicherung',      titelfeld: 'provider' },
  sticky_notes:          { bezeichnung: 'Notiz',             titelfeld: 'content' },
  trips:                 { bezeichnung: 'Reise',             titelfeld: 'person_name' },
  accommodations:        { bezeichnung: 'Unterkunft',        titelfeld: 'name' },
  vfx_shots:             { bezeichnung: 'VFX-Shot',          titelfeld: 'description' },
  camera_presets:        { bezeichnung: 'Kamera-Voreinstellung', titelfeld: 'name' },
  casting_requests:      { bezeichnung: 'Casting-Anfrage',   titelfeld: 'subject' },
  call_sheet_rides:      { bezeichnung: 'Fahrt',             titelfeld: 'from_place' },
  screenplay_blocks:     { bezeichnung: 'Drehbuchblock',     titelfeld: 'content' },
  equipment_bookings:    { bezeichnung: 'Equipment-Buchung', titelfeld: 'item_name' },
  catering_preferences:  { bezeichnung: 'Verpflegungswunsch', titelfeld: 'dietary' },
  contracts:             { bezeichnung: 'Vertrag',           titelfeld: 'title' },
  contract_templates:    { bezeichnung: 'Vertragsvorlage',   titelfeld: 'name' },
  units:                 { bezeichnung: 'Unit',              titelfeld: 'name' },
  cuts:                  { bezeichnung: 'Fassung',           titelfeld: 'label' },
  creator_videos:        { bezeichnung: 'Video',             titelfeld: 'title' },
  creator_script_sections: { bezeichnung: 'Skriptabschnitt', titelfeld: 'kind' },
  creator_ideas:         { bezeichnung: 'Idee',              titelfeld: 'title' },
  creator_assets:        { bezeichnung: 'Material',          titelfeld: 'name' },
  creator_clips:         { bezeichnung: 'Clip',              titelfeld: 'title' },
  creator_checklist:     { bezeichnung: 'Checkpunkt',        titelfeld: 'label' },
  regions:               { bezeichnung: 'Region',            titelfeld: 'name' },
  email_templates:       { bezeichnung: 'Mailvorlage',       titelfeld: 'name' },
  email_groups:          { bezeichnung: 'Verteiler',         titelfeld: 'name' },
  // Dateien tragen ihren Inhalt als BYTEA, den der JSON-Text des Papierkorbs
  // nicht trägt: Sie werden nur als gelöscht markiert (`deleted_at`), siehe
  // `dateiInDenPapierkorb`.
  project_files:         { bezeichnung: 'Datei',             titelfeld: 'filename' },
}

/**
 * Tabellen ohne eigene project_id: das Projekt hängt an der Elternzeile.
 * Gemessen am 01.11.2026: eine gelöschte Budgetposition lag mit project_id
 * NULL im Papierkorb, die Liste des Projekts zeigte sie nie - zurückholen
 * ging nicht.
 */
const PROJEKT_UEBER: Record<string, { spalte: string; sql: string }> = {
  budget_lines:    { spalte: 'budget_version_id', sql: 'SELECT project_id FROM budget_versions WHERE id = ?' },
  equipment_items: { spalte: 'equipment_list_id', sql: 'SELECT project_id FROM equipment_lists WHERE id = ?' },
  location_sets:   { spalte: 'location_id', sql: 'SELECT project_id FROM locations WHERE id = ?' },
  camera_reports:  { spalte: 'shoot_day_id', sql: 'SELECT project_id FROM shoot_days WHERE id = ?' },
  camera_takes:    { spalte: 'camera_report_id', sql: 'SELECT sd.project_id FROM camera_reports cr JOIN shoot_days sd ON sd.id = cr.shoot_day_id WHERE cr.id = ?' },
  financing_entries: { spalte: 'financing_version_id', sql: 'SELECT project_id FROM financing_plan_versions WHERE id = ?' },
  financing_installments: { spalte: 'entry_id', sql: 'SELECT v.project_id FROM financing_entries e JOIN financing_plan_versions v ON v.id = e.financing_version_id WHERE e.id = ?' },
  call_sheet_rides: { spalte: 'call_sheet_id', sql: 'SELECT sd.project_id FROM call_sheets cs JOIN shoot_days sd ON sd.id = cs.shoot_day_id WHERE cs.id = ?' },
}

/** Name, wie er in der Tabelle steht - `cast` ist in Postgres reserviert. */
function tabellenname(tabelle: string): string {
  return tabelle === 'cast' ? '"cast"' : tabelle
}

/** Was beim Löschen einer Zeile mitgeht - abgelegt neben der Zeile selbst. */
interface Abhaengiges {
  /** Zeilen, die per ON DELETE CASCADE mitgelöscht werden - Eltern vor Kindern */
  zeilen: Array<{ tabelle: string; zeilen: any[] }>
  /** Verweise, die per ON DELETE SET NULL gelöst werden */
  verweise: Array<{ tabelle: string; spalte: string; wert: number; ids: number[] }>
}

/** Fremdschlüssel, die auf eine Tabelle zeigen - je Tabelle einmal gelesen. */
const verweiseCache = new Map<string, Array<{ tabelle: string; spalte: string; regel: string }>>()

async function verweiseAuf(tabelle: string) {
  let liste = verweiseCache.get(tabelle)
  if (!liste) {
    liste = (await db.all(
      `SELECT cl.relname AS tabelle, a.attname AS spalte, c.confdeltype AS regel
         FROM pg_constraint c
         JOIN pg_class cl ON cl.oid = c.conrelid
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f' AND c.confrelid = ?::regclass AND cardinality(c.conkey) = 1
        ORDER BY cl.relname, a.attname`,
      [tabellenname(tabelle)]
    )) as Array<{ tabelle: string; spalte: string; regel: string }>
    verweiseCache.set(tabelle, liste)
  }
  return liste
}

/** Fremdschlüssel einer Tabelle, die beim Löschen ihres Ziels leer werden (ON DELETE SET NULL). */
const leerendeCache = new Map<string, Array<{ spalte: string; ziel: string; zielspalte: string }>>()

async function leerendeVerweiseVon(tabelle: string) {
  let liste = leerendeCache.get(tabelle)
  if (!liste) {
    liste = (await db.all(
      `SELECT a.attname AS spalte, ct.relname AS ziel, af.attname AS zielspalte
         FROM pg_constraint c
         JOIN pg_class ct ON ct.oid = c.confrelid
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         JOIN pg_attribute af ON af.attrelid = c.confrelid AND af.attnum = c.confkey[1]
        WHERE c.contype = 'f' AND c.conrelid = ?::regclass AND c.confdeltype = 'n' AND cardinality(c.conkey) = 1
        ORDER BY a.attname`,
      [tabellenname(tabelle)]
    )) as Array<{ spalte: string; ziel: string; zielspalte: string }>
    leerendeCache.set(tabelle, liste)
  }
  return liste
}

/**
 * Verweise einer zurückgeholten Zeile, deren Ziel inzwischen gelöscht ist,
 * werden leer - so, wie es die Datenbank getan hätte, wäre die Zeile nie im
 * Papierkorb gewesen. Vorher scheiterte das Zurückholen am Fremdschlüssel
 * (Aufgaben-Plan AU3: eine Aufgabe, deren Szene, Drehtag, Motiv, Rolle oder
 * Person seitdem gelöscht wurde). Hing die Frist am gelöschten Drehtag, bleibt
 * sie als Datum stehen wie bei `fristFesthalten` - mit dem Datum, das der
 * Drehtag im Papierkorb hat.
 */
async function geloesteVerweiseLeeren(tabelle: string, daten: any) {
  for (const { spalte, ziel, zielspalte } of await leerendeVerweiseVon(tabelle)) {
    if (daten[spalte] == null) continue
    if (await db.get(`SELECT 1 FROM ${tabellenname(ziel)} WHERE "${zielspalte}" = ?`, [daten[spalte]])) continue
    if (tabelle === 'project_tasks' && spalte === 'shoot_day_id' && daten.due_offset_days != null) {
      const abgelegt = (await db.get(
        `SELECT payload FROM deleted_items WHERE table_name = 'shoot_days' AND row_id = ? ORDER BY id DESC LIMIT 1`,
        [daten.shoot_day_id])) as any
      let datum: unknown = null
      try { datum = abgelegt ? JSON.parse(abgelegt.payload).date : null } catch { /* kein lesbarer Eintrag */ }
      daten.due_date = fristVon(daten, datum) ?? daten.due_date
    }
    daten[spalte] = null
  }
}

/**
 * Sammelt, was die Datenbank beim Löschen mitnimmt oder löst.
 *
 * Gemessen am 25.10.2026: Eine zurückgeholte Szene stand ohne Drehplaneintrag,
 * ohne Rollen und ohne ihren Drehbuchtext da, ein zurückgeholtes Motiv ohne
 * Vertrag und ohne die Szenen, die dort spielen - all das hatten CASCADE und
 * SET NULL beim Löschen erledigt.
 */
async function sammleAbhaengiges(tabelle: string, id: number, ergebnis: Abhaengiges, tiefe = 0): Promise<Abhaengiges> {
  for (const v of await verweiseAuf(tabelle)) {
    if (v.regel === 'c') {
      const zeilen = (await db.all(`SELECT * FROM ${tabellenname(v.tabelle)} WHERE "${v.spalte}" = ?`, [id])) as any[]
      if (zeilen.length === 0) continue
      ergebnis.zeilen.push({ tabelle: v.tabelle, zeilen })
      // Kinder der Kinder (Dispo → Einträge). Tiefer reicht im Schema nichts.
      if (tiefe < 2) {
        for (const z of zeilen) if (z.id != null) await sammleAbhaengiges(v.tabelle, z.id, ergebnis, tiefe + 1)
      }
    } else if (v.regel === 'n') {
      const zeilen = (await db.all(`SELECT id FROM ${tabellenname(v.tabelle)} WHERE "${v.spalte}" = ?`, [id])) as any[]
      if (zeilen.length > 0) ergebnis.verweise.push({ tabelle: v.tabelle, spalte: v.spalte, wert: id, ids: zeilen.map((z) => z.id) })
    }
  }
  return ergebnis
}

/** Eine Zeile so einfügen, wie sie abgelegt wurde - mit ihrer Kennung. */
async function fuegeEin(tx: TxClient, tabelle: string, daten: any, konfliktOk = false) {
  const spalten = Object.keys(daten)
  await tx.run(
    `INSERT INTO ${tabellenname(tabelle)} (${spalten.map((s) => `"${s}"`).join(', ')})
     VALUES (${spalten.map(() => '?').join(', ')})${konfliktOk ? ' ON CONFLICT DO NOTHING' : ''}`,
    spalten.map((s) => daten[s])
  )
}

/**
 * Legt eine Zeile in den Papierkorb, bevor sie gelöscht wird.
 *
 * Gibt die Kennung des Papierkorb-Eintrags zurück, damit die App "Rückgängig"
 * anbieten kann (AP D2); null, wenn nichts abgelegt wurde - eine nicht
 * gefundene Zeile ist kein Fehler, sondern heisst, dass nichts zu löschen war.
 */
export async function inDenPapierkorb(
  tabelle: string,
  id: number | string,
  angaben: { projectId?: number | null; userId?: number | null } = {}
): Promise<{ id: number; projectId: number | null; titel: string; bezeichnung: string } | null> {
  const muster = BEOBACHTET[tabelle]
  if (!muster || tabelle === 'project_files') return null

  const zeile = (await db.get(`SELECT * FROM ${tabellenname(tabelle)} WHERE id = ?`, [id])) as any
  if (!zeile) return null

  // Die eigene Spalte zuerst: Eine Vorlage der Firma trägt keine project_id,
  // dann gilt das Projekt aus dem Pfad
  let projektId = zeile.project_id ?? angaben.projectId ?? null
  const ueber = PROJEKT_UEBER[tabelle]
  if (projektId == null && ueber && zeile[ueber.spalte] != null) {
    projektId = ((await db.get(ueber.sql, [zeile[ueber.spalte]])) as any)?.project_id ?? null
  }
  const titel = String(zeile[muster.titelfeld] ?? '').slice(0, 200)
  const abhaengig = await sammleAbhaengiges(tabelle, Number(id), { zeilen: [], verweise: [] })

  const eintrag = await db.run(
    `INSERT INTO deleted_items (table_name, row_id, project_id, label, payload, dependents, deleted_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [tabelle, Number(id), projektId, titel, JSON.stringify(zeile), JSON.stringify(abhaengig), angaben.userId ?? null]
  )
  return { id: Number(eintrag.id), projectId: projektId, titel, bezeichnung: muster.bezeichnung }
}

/**
 * Eine Datei der Ablage in den Papierkorb: nur als gelöscht markieren. Der
 * Inhalt ist BYTEA und passt nicht in den JSON-Text des Papierkorbs (gelesen
 * am 12.11.2026); jeder Leser der Ablage blendet gelöschte Dateien aus.
 */
export async function dateiInDenPapierkorb(
  id: number, projectId: number, userId: number | null
): Promise<{ id: number; projectId: number; titel: string; bezeichnung: string } | null> {
  const datei = (await db.get(
    'SELECT id, filename, kind FROM project_files WHERE id = ? AND project_id = ? AND deleted_at IS NULL', [id, projectId])) as any
  if (!datei) return null
  await db.run('UPDATE project_files SET deleted_at = NOW() WHERE id = ?', [id])
  const titel = String(datei.filename ?? '').slice(0, 200)
  const eintrag = await db.run(
    `INSERT INTO deleted_items (table_name, row_id, project_id, label, payload, dependents, deleted_by)
     VALUES ('project_files', ?, ?, ?, ?, NULL, ?)`,
    [id, projectId, titel, JSON.stringify({ id, filename: datei.filename, kind: datei.kind }), userId]
  )
  return { id: Number(eintrag.id), projectId, titel, bezeichnung: BEOBACHTET.project_files.bezeichnung }
}

/**
 * Holt einen Eintrag zurück.
 *
 * Die ursprüngliche Kennung wird mitgeschrieben: Was ohne Fremdschlüssel auf
 * die Zeile zeigt (Dispo-Einträge über person_id), findet sie dadurch wieder.
 * Was die Datenbank beim Löschen mitgenommen oder gelöst hat, steht in
 * `dependents` und kommt mit zurück - soweit das, worauf es sonst noch zeigt,
 * noch da ist. Existiert die Kennung schon wieder, wird nichts überschrieben.
 */
export async function ausDemPapierkorb(
  eintragId: number,
  projectId: number
): Promise<{ wiederhergestellt: boolean; grund?: string; tabelle?: string; titel?: string; mit?: number; ohne?: number }> {
  const eintrag = (await db.get(
    'SELECT * FROM deleted_items WHERE id = ? AND project_id = ? AND restored_at IS NULL',
    [eintragId, projectId]
  )) as any
  if (!eintrag) return { wiederhergestellt: false, grund: 'Dieser Eintrag liegt nicht mehr im Papierkorb' }

  const muster = BEOBACHTET[eintrag.table_name]
  if (!muster) return { wiederhergestellt: false, grund: 'Diese Art von Eintrag lässt sich nicht zurückholen' }

  // Dateien lagen nur markiert in der Ablage (AP D2)
  if (eintrag.table_name === 'project_files') {
    const r = await db.run('UPDATE project_files SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL', [eintrag.row_id])
    if (r.changes === 0) return { wiederhergestellt: false, grund: 'Diese Datei ist nicht mehr da' }
    await db.run('UPDATE deleted_items SET restored_at = NOW() WHERE id = ?', [eintragId])
    return { wiederhergestellt: true, tabelle: muster.bezeichnung, titel: eintrag.label, mit: 0, ohne: 0 }
  }

  const schon = (await db.get(
    `SELECT id FROM ${tabellenname(eintrag.table_name)} WHERE id = ?`,
    [eintrag.row_id]
  )) as any
  if (schon) {
    return { wiederhergestellt: false, grund: 'Unter dieser Kennung steht schon wieder ein Eintrag' }
  }

  const daten = JSON.parse(eintrag.payload)
  await geloesteVerweiseLeeren(eintrag.table_name, daten)
  // Einträge von vor dem 25.10.2026 haben nichts dazu abgelegt
  const abhaengig: Abhaengiges = eintrag.dependents ? JSON.parse(eintrag.dependents) : { zeilen: [], verweise: [] }
  let mit = 0
  let ohne = 0
  await db.transaction(async (tx) => {
    await fuegeEin(tx, eintrag.table_name, daten)
    for (const gruppe of abhaengig.zeilen) {
      for (const zeile of gruppe.zeilen) {
        // Je Zeile für sich: Zeigt sie auch auf etwas, das inzwischen fehlt
        // (die Rolle einer Szene ist selbst gelöscht), bleibt nur sie weg.
        await tx.run('SAVEPOINT zeile')
        try {
          await fuegeEin(tx, gruppe.tabelle, zeile, true)
          await tx.run('RELEASE SAVEPOINT zeile')
          mit++
        } catch {
          await tx.run('ROLLBACK TO SAVEPOINT zeile')
          ohne++
        }
      }
    }
    // Nur, was seitdem niemand anders verknüpft hat
    for (const v of abhaengig.verweise) {
      const r = await tx.run(
        `UPDATE ${tabellenname(v.tabelle)} SET "${v.spalte}" = ? WHERE id = ANY(?) AND "${v.spalte}" IS NULL`,
        [v.wert, v.ids]
      )
      mit += r.changes
    }
    // Die Summe der Fassung steht in der Fassung selbst - ohne das fehlte
    // die zurückgeholte Position in "Gesamtbudget", bis die nächste sich änderte.
    if (eintrag.table_name === 'budget_lines' && daten.budget_version_id) {
      await tx.run(
        `UPDATE budget_versions SET total_cents =
           (SELECT COALESCE(SUM(total_cents), 0) FROM budget_lines WHERE budget_version_id = ?)
         WHERE id = ?`,
        [daten.budget_version_id, daten.budget_version_id]
      )
    }
    // Platz im Termin der Art "Sperrtag" (AP D6)
    if (eintrag.table_name === 'cast') await terminSperrtageNachRueckkehr(tx, Number(eintrag.row_id))
    // Ein Set-Plan nimmt beim Löschen sein Hintergrundbild aus der Ablage
    // (als gelöscht markiert, routes/floorplans.ts) - es kommt mit zurück
    if (eintrag.table_name === 'floorplans') {
      const bild = dateiIdAus(String(daten.image_url ?? ''))
      if (bild) await tx.run('UPDATE project_files SET deleted_at = NULL WHERE id = ? AND project_id = ?', [bild, daten.project_id])
    }
    await tx.run('UPDATE deleted_items SET restored_at = NOW() WHERE id = ?', [eintragId])
  })

  return { wiederhergestellt: true, tabelle: muster.bezeichnung, titel: eintrag.label, mit, ohne }
}

/** Was im Papierkorb eines Projekts liegt. */
export async function inhalt(projectId: number): Promise<any[]> {
  const zeilen = (await db.all(
    `SELECT d.id, d.table_name, d.row_id, d.label, d.deleted_at, u.name AS geloescht_von
       FROM deleted_items d
       LEFT JOIN users u ON u.id = d.deleted_by
      WHERE d.project_id = ? AND d.restored_at IS NULL
        AND d.deleted_at > NOW() - (? || ' days')::interval
      ORDER BY d.deleted_at DESC
      LIMIT 300`,
    [projectId, String(AUFBEWAHRUNG_TAGE)]
  )) as any[]
  return zeilen.map((z) => ({
    ...z,
    bezeichnung: BEOBACHTET[z.table_name]?.bezeichnung || z.table_name,
  }))
}

/** Räumt ab, was länger als die Frist liegt. */
export async function raeumeAuf(): Promise<number> {
  // Als gelöscht markierte Dateien erst jetzt wirklich (AP D2)
  await db.run(
    `DELETE FROM project_files WHERE deleted_at < NOW() - (? || ' days')::interval`,
    [String(AUFBEWAHRUNG_TAGE)]
  )
  const zeile = await db.run(
    `DELETE FROM deleted_items WHERE deleted_at < NOW() - (? || ' days')::interval`,
    [String(AUFBEWAHRUNG_TAGE)]
  )
  if (zeile.changes > 0) {
    console.log(`[Papierkorb] ${zeile.changes} Einträge endgültig entfernt`)
  }
  return zeile.changes
}
