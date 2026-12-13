import { Pool, PoolClient, types as pgTypes } from 'pg'
import { hashPasswort, pruefePasswort } from '../lib/passwort'
import { heuteISO } from '../lib/datum'
import { ueberlastMelden } from '../lib/ueberlast'
import { legeCodeAb, istAbgelegt } from '../lib/zweiterFaktor'
import { GELDSPALTEN } from '../lib/geld'
import { zustaendigeVerknuepfen } from '../lib/zustaendige'

// DATE-Spalten als Text lesen, nicht als JS-Datum.
//
// Der Treiber macht aus einer DATE-Spalte sonst ein Date-Objekt mit lokaler
// Mitternacht. In JSON wird daraus die UTC-Zeit - aus dem 22.10. wird
// "2026-10-21T22:00:00.000Z", und wer das vorne abschneidet, zeigt den
// Vortag an. Ein Datum ohne Uhrzeit hat keine Zeitzone; als Text bleibt es,
// was es ist.
const PG_TYP_DATE = 1082
pgTypes.setTypeParser(PG_TYP_DATE, (wert: string) => wert)

// BIGINT und NUMERIC als Zahl lesen, nicht als Text.
//
// Der Treiber liefert beide als Text, weil sie groesser werden koennen, als
// eine JS-Zahl exakt traegt. Hier kommen sie aus Geldspalten (BIGINT, siehe
// lib/geld.ts), aus COUNT und aus Summen: SUM ueber INTEGER ist BIGINT, SUM
// ueber BIGINT ist NUMERIC. Gemessen am 12.11.2026 lieferte /budget-summary
// total_spent_cents als Text "4000000000" und budget_total_cents daneben als
// Zahl. Einzelbetraege sind durch GELD_MAX_CENT begrenzt, Summen bleiben
// damit weit unter Number.MAX_SAFE_INTEGER. Eine NUMERIC-Spalte gibt es im
// Schema nicht, der Parser trifft also nur Rechenergebnisse.
const PG_TYP_BIGINT = 20
const PG_TYP_NUMERIC = 1700
pgTypes.setTypeParser(PG_TYP_BIGINT, (wert: string) => Number(wert))
pgTypes.setTypeParser(PG_TYP_NUMERIC, (wert: string) => Number(wert))

// ─── Connection pool ──────────────────────────────────────────────────────────
// Groesse und Zeitgrenzen per Umgebung einstellbar. Die Vorgaben passen zu
// einer kleinen gehosteten Postgres-Instanz (meist 25-100 Verbindungen).
// Im Lasttest mit 150 gleichzeitigen Nutzern lief der Pool mit 20
// Verbindungen und fuenf Sekunden Wartezeit ueber: Anfragen scheiterten, statt
// kurz zu warten. Jetzt wird laenger gewartet, und wer trotzdem keine
// Verbindung bekommt, erhaelt 503 mit Retry-After statt eines 500ers.
const zahlAusEnv = (name: string, vorgabe: number) => {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? n : vorgabe
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://cutsheet:cutsheet@localhost:5432/cutsheet',
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  max: zahlAusEnv('DB_POOL_MAX', 20),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: zahlAusEnv('DB_CONNECT_TIMEOUT_MS', 15000),
  // Eine einzelne entgleiste Abfrage darf keine Verbindung ewig blockieren.
  statement_timeout: zahlAusEnv('DB_STATEMENT_TIMEOUT_MS', 30000),
})

// Ein Fehler auf einer ruhenden Verbindung (Neustart der Datenbank,
// Netzwerk) darf den Prozess nicht beenden. pg meldet ihn als 'error'-Ereignis.
pool.on('error', err => console.error('[DB] Verbindung verloren:', err.message))

export { istUeberlastet } from '../lib/ueberlast'

// ─── SQL helpers ──────────────────────────────────────────────────────────────
// Converts SQLite-style `?` placeholders to PostgreSQL-style `$1, $2, …`
// and replaces datetime('now') with NOW() for any stray occurrences.
export function toPg(sql: string): string {
  let i = 0
  return sql
    // Multi-arg datetime: datetime('now', '-7 days') → (NOW() + INTERVAL '-7 days').
    // Das Vorzeichen steht schon im Intervall, also Plus. Vorher stand hier
    // Minus - aus "vor sieben Tagen" wurde "in sieben Tagen" (19.10.2026).
    .replace(/datetime\('now'\s*,\s*'([+-]?\d+)\s+(\w+)'\)/gi, "(NOW() + INTERVAL '$1 $2')")
    .replace(/datetime\('now'\)/gi, 'NOW()')
    // Auch die doppelt gequotete Form abfangen: In Postgres waere "now" ein
    // Bezeichner und die Abfrage schluege fehl. Genau daran ist das Speichern
    // der Tagesdispo gescheitert.
    .replace(/datetime\("now"\)/gi, 'NOW()')
    .replace(/\bdate\('now'\)/gi, 'CURRENT_DATE')
    // Quote 'cast' table/column references - reserved word in PostgreSQL.
    // Negative lookbehind skips already-quoted "cast"; negative lookahead skips CAST( function calls.
    // Nur ausserhalb von Textliteralen: aus person_type = 'cast' wurde sonst
    // person_type = '"cast"' - der Lohnexport zaehlte fuer jeden Darsteller
    // null Drehtage, der Morning Brief fand keine Catering-Angaben des Casts.
    .split(/('(?:[^']|'')*')/)
    .map((teil, j) => (j % 2 === 1 ? teil : teil.replace(/(?<!")\bcast\b(?!\()/gi, '"cast"')))
    .join('')
    .replace(/\?/g, () => `$${++i}`)
}

// ─── Transaction client wrapper ───────────────────────────────────────────────
export class TxClient {
  constructor(private client: PoolClient) {}

  async all(sql: string, params: any[] = []): Promise<any[]> {
    const result = await this.client.query(toPg(sql), params)
    return result.rows
  }

  async get(sql: string, params: any[] = []): Promise<any | undefined> {
    const result = await this.client.query(toPg(sql), params)
    return result.rows[0]
  }

  async run(sql: string, params: any[] = []): Promise<{ id: number; changes: number }> {
    const trimmed = sql.trimStart()
    let pgSql = toPg(sql)
    if (/^INSERT\s/i.test(trimmed) && !/RETURNING/i.test(trimmed)) {
      pgSql += ' RETURNING id'
    }
    const result = await this.client.query(pgSql, params)
    return { id: result.rows[0]?.id ?? 0, changes: result.rowCount ?? 0 }
  }
}

// Jede Abfrage ueber den Pool laeuft hier durch: scheitert sie an Ueberlast,
// erfaehrt die laufende Anfrage davon (siehe lib/ueberlast.ts).
async function abfrage(sql: string, params?: any[]) {
  try {
    return await pool.query(sql, params)
  } catch (e) {
    ueberlastMelden(e)
    throw e
  }
}

// ─── Main DB wrapper ──────────────────────────────────────────────────────────
class Db {
  /** SELECT → array of rows */
  async all(sql: string, params: any[] = []): Promise<any[]> {
    const result = await abfrage(toPg(sql), params)
    return result.rows
  }

  /** SELECT → first row or undefined */
  async get(sql: string, params: any[] = []): Promise<any | undefined> {
    const result = await abfrage(toPg(sql), params)
    return result.rows[0]
  }

  /**
   * INSERT / UPDATE / DELETE.
   * For INSERT statements RETURNING id is appended automatically so that
   * `result.id` gives the new row's primary key.
   */
  async run(sql: string, params: any[] = []): Promise<{ id: number; changes: number }> {
    const trimmed = sql.trimStart()
    let pgSql = toPg(sql)
    if (/^INSERT\s/i.test(trimmed) && !/RETURNING/i.test(trimmed)) {
      pgSql += ' RETURNING id'
    }
    const result = await abfrage(pgSql, params)
    return { id: result.rows[0]?.id ?? 0, changes: result.rowCount ?? 0 }
  }

  /** DDL or parameterless statements (supports multi-statement strings via simple query protocol). */
  async exec(sql: string): Promise<void> {
    await abfrage(sql)
  }

  /** Wraps fn in BEGIN / COMMIT / ROLLBACK. Passes a TxClient so helpers stay available. */
  async transaction<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
    let client: PoolClient
    try {
      client = await pool.connect()
    } catch (e) {
      ueberlastMelden(e)
      throw e
    }
    const tx = new TxClient(client)
    let kaputt = false
    try {
      await client.query('BEGIN')
      const result = await fn(tx)
      await client.query('COMMIT')
      return result
    } catch (e) {
      ueberlastMelden(e)
      // Scheitert auch das ROLLBACK, ist die Verbindung kaputt: nicht in den
      // Pool zurueckgeben, sondern verwerfen.
      await client.query('ROLLBACK').catch(() => { kaputt = true })
      throw e
    } finally {
      client.release(kaputt)
    }
  }
}

export const db = new Db()

// ─── PostgreSQL Schema ────────────────────────────────────────────────────────
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS projects (
    id SERIAL PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'Neues Projekt',
    genre TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL DEFAULT 'Kurzfilm',
    length_minutes INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Vorproduktion',
    synopsis TEXT NOT NULL DEFAULT '',
    director TEXT NOT NULL DEFAULT '',
    producer TEXT NOT NULL DEFAULT '',
    dop TEXT NOT NULL DEFAULT '',
    production_company TEXT NOT NULL DEFAULT '',
    shoot_start TEXT,
    shoot_end TEXT,
    owner_id INTEGER,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS project_settings (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
    default_call_time INTEGER NOT NULL DEFAULT 480,
    default_wrap_time INTEGER NOT NULL DEFAULT 1200,
    turnaround_hours INTEGER NOT NULL DEFAULT 11,
    currency TEXT NOT NULL DEFAULT 'EUR',
    country TEXT NOT NULL DEFAULT 'Deutschland',
    logo_url TEXT,
    header_color TEXT NOT NULL DEFAULT '#0071E3',
    vat_mode TEXT NOT NULL DEFAULT 'netto'
  );

  CREATE TABLE IF NOT EXISTS locations (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    zip TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT 'Deutschland',
    lat REAL,
    lng REAL,
    contact_name TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    contact_email TEXT NOT NULL DEFAULT '',
    rental_fee INTEGER NOT NULL DEFAULT 0,
    parking_info TEXT NOT NULL DEFAULT '',
    power_available INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    photos TEXT NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS characters (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    age_range TEXT NOT NULL DEFAULT '',
    gender TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS "cast" (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
    actor_name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    agent TEXT NOT NULL DEFAULT '',
    agent_email TEXT NOT NULL DEFAULT '',
    agency TEXT NOT NULL DEFAULT '',
    fee_per_day INTEGER NOT NULL DEFAULT 0,
    contract_type TEXT NOT NULL DEFAULT 'Tagesgage',
    availability_notes TEXT NOT NULL DEFAULT '',
    photo_url TEXT,
    notes TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS crew (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    department TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    fee_per_day INTEGER NOT NULL DEFAULT 0,
    contract_type TEXT NOT NULL DEFAULT 'Tagesgage',
    availability_notes TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS scenes (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    scene_number TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
    int_ext TEXT NOT NULL DEFAULT 'INT',
    day_night TEXT NOT NULL DEFAULT 'TAG',
    eighths INTEGER NOT NULL DEFAULT 8,
    estimated_minutes INTEGER NOT NULL DEFAULT 60,
    notes TEXT NOT NULL DEFAULT '',
    shot_status TEXT NOT NULL DEFAULT 'offen',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS scene_characters (
    id SERIAL PRIMARY KEY,
    scene_id INTEGER NOT NULL REFERENCES scenes(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    role_in_scene TEXT NOT NULL DEFAULT '',
    UNIQUE(scene_id, character_id)
  );

  CREATE TABLE IF NOT EXISTS scene_inventory (
    id SERIAL PRIMARY KEY,
    scene_id INTEGER NOT NULL REFERENCES scenes(id) ON DELETE CASCADE,
    item TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Requisite',
    quantity INTEGER NOT NULL DEFAULT 1,
    notes TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS shoot_days (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    day_number INTEGER NOT NULL DEFAULT 1,
    date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Geplant',
    unit TEXT NOT NULL DEFAULT 'Haupteinheit',
    notes TEXT NOT NULL DEFAULT '',
    catering_count INTEGER NOT NULL DEFAULT 0,
    risk_notes TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS shoot_day_scenes (
    id SERIAL PRIMARY KEY,
    shoot_day_id INTEGER NOT NULL REFERENCES shoot_days(id) ON DELETE CASCADE,
    scene_id INTEGER NOT NULL REFERENCES scenes(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    estimated_minutes INTEGER,
    UNIQUE(shoot_day_id, scene_id)
  );

  CREATE TABLE IF NOT EXISTS call_sheets (
    id SERIAL PRIMARY KEY,
    shoot_day_id INTEGER NOT NULL UNIQUE REFERENCES shoot_days(id) ON DELETE CASCADE,
    general_call INTEGER NOT NULL DEFAULT 480,
    shooting_call INTEGER NOT NULL DEFAULT 510,
    location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
    weather_forecast TEXT NOT NULL DEFAULT '',
    sunrise TEXT NOT NULL DEFAULT '',
    sunset TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    safety_personnel INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS call_sheet_entries (
    id SERIAL PRIMARY KEY,
    call_sheet_id INTEGER NOT NULL REFERENCES call_sheets(id) ON DELETE CASCADE,
    person_type TEXT NOT NULL DEFAULT 'crew',
    person_id INTEGER NOT NULL,
    call_time INTEGER NOT NULL DEFAULT 480,
    pickup_location TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS daily_reports (
    id SERIAL PRIMARY KEY,
    shoot_day_id INTEGER NOT NULL UNIQUE REFERENCES shoot_days(id) ON DELETE CASCADE,
    date TEXT NOT NULL DEFAULT '',
    call_time INTEGER NOT NULL DEFAULT 480,
    first_shot INTEGER NOT NULL DEFAULT 510,
    lunch_in INTEGER,
    lunch_out INTEGER,
    wrap INTEGER NOT NULL DEFAULT 1200,
    scenes_completed TEXT NOT NULL DEFAULT '[]',
    scenes_partial TEXT NOT NULL DEFAULT '[]',
    pages_shot INTEGER NOT NULL DEFAULT 0,
    total_setups INTEGER NOT NULL DEFAULT 0,
    camera_rolls TEXT NOT NULL DEFAULT '',
    sound_rolls TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    production_notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS daily_report_cast (
    id SERIAL PRIMARY KEY,
    daily_report_id INTEGER NOT NULL REFERENCES daily_reports(id) ON DELETE CASCADE,
    cast_id INTEGER NOT NULL REFERENCES "cast"(id) ON DELETE CASCADE,
    call_time INTEGER NOT NULL DEFAULT 480,
    makeup_in INTEGER,
    on_set INTEGER,
    wrap INTEGER
  );

  CREATE TABLE IF NOT EXISTS shots (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL,
    shoot_day_id INTEGER REFERENCES shoot_days(id) ON DELETE SET NULL,
    shot_number TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    size TEXT NOT NULL DEFAULT 'HN',
    movement TEXT NOT NULL DEFAULT 'Statisch',
    lens_mm TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    storyboard_url TEXT,
    duration_seconds INTEGER,
    done INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS storyboard_frames (
    id SERIAL PRIMARY KEY,
    shot_id INTEGER NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
    frame_number INTEGER NOT NULL DEFAULT 1,
    image_url TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS budget_versions (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'Kalkulation',
    status TEXT NOT NULL DEFAULT 'Entwurf',
    total_cents INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS budget_lines (
    id SERIAL PRIMARY KEY,
    budget_version_id INTEGER NOT NULL REFERENCES budget_versions(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT '',
    account_code TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT 'Pauschal',
    quantity REAL NOT NULL DEFAULT 1,
    unit_price_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS financing_plan_versions (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'Finanzierungsplan',
    total_cents INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS financing_entries (
    id SERIAL PRIMARY KEY,
    financing_version_id INTEGER NOT NULL REFERENCES financing_plan_versions(id) ON DELETE CASCADE,
    source TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT 'Förderung',
    amount_cents INTEGER NOT NULL DEFAULT 0,
    confirmed INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS equipment_lists (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    department TEXT NOT NULL DEFAULT '',
    shoot_day_id INTEGER REFERENCES shoot_days(id) ON DELETE SET NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS equipment_items (
    id SERIAL PRIMARY KEY,
    equipment_list_id INTEGER NOT NULL REFERENCES equipment_lists(id) ON DELETE CASCADE,
    item TEXT NOT NULL DEFAULT '',
    quantity INTEGER NOT NULL DEFAULT 1,
    supplier TEXT NOT NULL DEFAULT '',
    rental_per_day_cents INTEGER NOT NULL DEFAULT 0,
    total_days INTEGER NOT NULL DEFAULT 1,
    total_cents INTEGER NOT NULL DEFAULT 0,
    checked INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS comments (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL DEFAULT '',
    entity_id INTEGER NOT NULL DEFAULT 0,
    author TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    resolved INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS project_events (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    start_date TEXT NOT NULL DEFAULT '',
    end_date TEXT,
    type TEXT NOT NULL DEFAULT 'Meeting',
    color TEXT NOT NULL DEFAULT '#f59e0b',
    notes TEXT NOT NULL DEFAULT '',
    all_day INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS drehplan_versions (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    snapshot_json TEXT NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS email_log (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    subject TEXT NOT NULL DEFAULT '',
    recipients TEXT NOT NULL DEFAULT '[]',
    body TEXT NOT NULL DEFAULT '',
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'read_only',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS project_members (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'read_only',
    UNIQUE(project_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id SERIAL PRIMARY KEY,
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    user_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL DEFAULT '',
    entity_type TEXT NOT NULL DEFAULT '',
    entity_id INTEGER,
    old_value TEXT,
    new_value TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS guest_tokens (
    id SERIAL PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    shoot_day_id INTEGER REFERENCES shoot_days(id) ON DELETE CASCADE,
    expires_at TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS sticky_notes (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    content TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#fef08a',
    position_x INTEGER NOT NULL DEFAULT 0,
    position_y INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS vehicles (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    license_plate TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT 'PKW',
    capacity INTEGER NOT NULL DEFAULT 4,
    driver_name TEXT NOT NULL DEFAULT '',
    driver_phone TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS extras (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    tariff_group TEXT NOT NULL DEFAULT 'Standard',
    notes TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS camera_presets (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    camera TEXT NOT NULL DEFAULT '',
    lenses TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS budget_alerts (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
    threshold_percent INTEGER NOT NULL DEFAULT 80,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS screenplay_blocks (
    id SERIAL PRIMARY KEY,
    scene_id INTEGER NOT NULL REFERENCES scenes(id) ON DELETE CASCADE,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    block_type TEXT NOT NULL DEFAULT 'action',
    content TEXT NOT NULL DEFAULT '',
    annotation_color TEXT NOT NULL DEFAULT '#f59e0b',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS fdx_imports (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    filename TEXT NOT NULL DEFAULT '',
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    scene_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS project_invites (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'read_only',
    label TEXT NOT NULL DEFAULT '',
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TEXT
  );

  CREATE TABLE IF NOT EXISTS vfx_shots (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL,
    shot_number TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    vfx_type TEXT NOT NULL DEFAULT 'Compositing',
    status TEXT NOT NULL DEFAULT 'Offen',
    artist TEXT NOT NULL DEFAULT '',
    deadline TEXT,
    complexity TEXT NOT NULL DEFAULT 'Mittel',
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS post_phases (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    phase TEXT NOT NULL DEFAULT 'Rohschnitt',
    start_date TEXT,
    end_date TEXT,
    status TEXT NOT NULL DEFAULT 'Ausstehend',
    responsible TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS music_cues (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT '',
    composer TEXT NOT NULL DEFAULT '',
    publisher TEXT NOT NULL DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    cue_type TEXT NOT NULL DEFAULT 'Original',
    usage_type TEXT NOT NULL DEFAULT 'Unterlegt',
    lyrics_author TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS insurances (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    ins_type TEXT NOT NULL DEFAULT 'Filmversicherung',
    provider TEXT NOT NULL DEFAULT '',
    policy_number TEXT NOT NULL DEFAULT '',
    coverage_amount_cents INTEGER NOT NULL DEFAULT 0,
    premium_cents INTEGER NOT NULL DEFAULT 0,
    start_date TEXT,
    end_date TEXT,
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  -- A1: Check-in columns added via ALTER below
  -- A2: Timesheets
  CREATE TABLE IF NOT EXISTS timesheets (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    shoot_day_id INTEGER NOT NULL REFERENCES shoot_days(id) ON DELETE CASCADE,
    person_type TEXT NOT NULL DEFAULT 'crew',
    person_id INTEGER NOT NULL,
    call_time INTEGER,
    wrap_time INTEGER,
    meal_penalty BOOLEAN NOT NULL DEFAULT false,
    overtime_hours REAL NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- A4: Catering preferences
  CREATE TABLE IF NOT EXISTS catering_preferences (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    person_type TEXT NOT NULL DEFAULT 'crew',
    person_id INTEGER NOT NULL,
    dietary TEXT NOT NULL DEFAULT 'keine',
    allergies TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    UNIQUE(project_id, person_type, person_id)
  );

  -- A5: Continuity notes
  CREATE TABLE IF NOT EXISTS continuity_notes (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    scene_id INTEGER REFERENCES scenes(id) ON DELETE CASCADE,
    cast_id INTEGER REFERENCES "cast"(id) ON DELETE SET NULL,
    category TEXT NOT NULL DEFAULT 'kostüm',
    description TEXT NOT NULL DEFAULT '',
    photos TEXT NOT NULL DEFAULT '[]',
    shoot_day_id INTEGER REFERENCES shoot_days(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- B3: Location releases
  CREATE TABLE IF NOT EXISTS location_releases (
    id SERIAL PRIMARY KEY,
    location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    owner_name TEXT NOT NULL DEFAULT '',
    owner_address TEXT NOT NULL DEFAULT '',
    shoot_dates TEXT NOT NULL DEFAULT '[]',
    fee_cents INTEGER NOT NULL DEFAULT 0,
    special_conditions TEXT NOT NULL DEFAULT '',
    signed_at TIMESTAMPTZ,
    signed_by TEXT NOT NULL DEFAULT '',
    signature_data TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Entwurf',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- C2: Push subscriptions
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL DEFAULT '',
    auth TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- D1: Camera reports
  CREATE TABLE IF NOT EXISTS camera_reports (
    id SERIAL PRIMARY KEY,
    shoot_day_id INTEGER NOT NULL REFERENCES shoot_days(id) ON DELETE CASCADE,
    camera TEXT NOT NULL DEFAULT 'A',
    magazine TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL DEFAULT '4K RAW',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS camera_takes (
    id SERIAL PRIMARY KEY,
    camera_report_id INTEGER NOT NULL REFERENCES camera_reports(id) ON DELETE CASCADE,
    shot_id INTEGER REFERENCES shots(id) ON DELETE SET NULL,
    scene_number TEXT NOT NULL DEFAULT '',
    take_number INTEGER NOT NULL DEFAULT 1,
    timecode_in TEXT NOT NULL DEFAULT '',
    timecode_out TEXT NOT NULL DEFAULT '',
    meters REAL,
    circle BOOLEAN NOT NULL DEFAULT false,
    false_start BOOLEAN NOT NULL DEFAULT false,
    mute BOOLEAN NOT NULL DEFAULT false,
    directors_cut BOOLEAN NOT NULL DEFAULT false,
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  -- E3: Equipment bookings (calendar)
  CREATE TABLE IF NOT EXISTS equipment_bookings (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    equipment_item_id INTEGER REFERENCES equipment_items(id) ON DELETE CASCADE,
    item_name TEXT NOT NULL DEFAULT '',
    start_date TEXT NOT NULL DEFAULT '',
    end_date TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT ''
  );

  -- E4: Moodboard
  CREATE TABLE IF NOT EXISTS moodboard_items (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    image_url TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Allgemein',
    position_x INTEGER NOT NULL DEFAULT 0,
    position_y INTEGER NOT NULL DEFAULT 0,
    width INTEGER NOT NULL DEFAULT 300,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- E6: Cast blackout dates (Sperrtage)
  CREATE TABLE IF NOT EXISTS cast_blackout_dates (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    cast_id INTEGER NOT NULL REFERENCES "cast"(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL DEFAULT '',
    end_date TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- E10: Scheduling suggestions
  CREATE TABLE IF NOT EXISTS scheduling_suggestions (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    suggestion_type TEXT NOT NULL DEFAULT 'location_cluster',
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    savings_days INTEGER NOT NULL DEFAULT 0,
    scene_ids TEXT NOT NULL DEFAULT '[]',
    dismissed BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
`

// ─── Test admin seeder ────────────────────────────────────────────────────────
/**
 * Test-Admin fuer die Entwicklung - und NUR dort.
 *
 * Bisher lief das bei jedem Start, auch in der Produktion: admin@cutsheet.dev
 * mit dem Passwort "admin1234" war dort ein globaler Admin, und das Passwort
 * steht im Quelltext. Fuer den Launch heisst das:
 *  - Entwicklung: wie bisher, admin@cutsheet.dev / admin1234.
 *  - Produktion/Testversion: nur, wenn TEST_ADMIN_EMAIL und
 *    TEST_ADMIN_PASSWORD gesetzt sind (Passwort mindestens 12 Zeichen).
 *  - Ein Alt-Konto aus frueheren Deploys, das noch "admin1234" hat, bekommt in
 *    der Produktion ein zufaelliges Passwort und verliert die Admin-Rolle.
 */
async function ensureTestAdmin() {
  const prod = process.env.NODE_ENV === 'production'
  const envEmail = process.env.TEST_ADMIN_EMAIL?.trim().toLowerCase()
  const envPassword = process.env.TEST_ADMIN_PASSWORD

  if (prod) {
    const alt = await db.get("SELECT id, password_hash FROM users WHERE email = 'admin@cutsheet.dev'") as any
    if (alt && envEmail !== 'admin@cutsheet.dev' && await pruefePasswort('admin1234', alt.password_hash)) {
      const { randomBytes } = await import('crypto')
      const hash = await hashPasswort(randomBytes(32).toString('hex'), 12)
      await db.run("UPDATE users SET password_hash = ?, role = 'user' WHERE id = ?", [hash, alt.id])
      console.warn('[DB] Sicherheit: Alt-Konto admin@cutsheet.dev mit bekanntem Passwort gesperrt.')
    }
    if (!envEmail || !envPassword) return
    if (envPassword.length < 12) {
      console.warn('[DB] TEST_ADMIN_PASSWORD ist kürzer als 12 Zeichen - Test-Admin wird nicht angelegt.')
      return
    }
  }

  const email = prod ? envEmail! : (envEmail || 'admin@cutsheet.dev')
  const password = prod ? envPassword! : (envPassword || 'admin1234')
  const existing = await db.get('SELECT id, password_hash FROM users WHERE email = ?', [email]) as any
  if (!existing) {
    const hash = await hashPasswort(password, 12)
    await db.run(
      "INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)",
      [email, hash, 'Test Admin', 'admin']
    )
    console.log(prod ? `[DB] Test-Admin erstellt: ${email}` : `[DB] Test-Admin erstellt: ${email} / ${password}`)
  } else {
    await db.run("UPDATE users SET role = 'admin' WHERE id = ?", [existing.id])
    // Ist das Passwort per Umgebung vorgegeben, gilt es auch fuer ein schon
    // vorhandenes Konto - sonst waere nach einem Wechsel das alte weiter gueltig.
    if (envPassword && !(await pruefePasswort(envPassword, existing.password_hash))) {
      await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPasswort(envPassword, 12), existing.id])
      console.log(`[DB] Test-Admin ${email}: Passwort aus TEST_ADMIN_PASSWORD übernommen`)
    }
  }
}

/**
 * Jeder Fremdschlüssel bekommt einen Index.
 *
 * Postgres legt Indizes nur für Primär- und Unique-Schlüssel an, nicht für
 * Fremdschlüssel. Von 102 Fremdschlüsseln hatten 83 keinen - jede Abfrage
 * "alle Dispo-Einträge dieses Drehtags" las die ganze Tabelle. Mit einem
 * Projekt fällt das nicht auf; mit 150 Produktionen (740.000 Dispo-Einträge)
 * brauchte das Dashboard unter Last 1,5 s und der Verbindungspool lief voll.
 *
 * Dynamisch statt als Liste: neue Tabellen sind automatisch abgedeckt.
 * CREATE INDEX IF NOT EXISTS ist beim zweiten Start ein No-op.
 */
/**
 * Geldspalten auf BIGINT stellen.
 *
 * Alle Betraege stehen in Cent. Als INTEGER endeten sie bei 21.474.836,47 EUR -
 * gemessen am 12.11.2026: Eine Kalkulation darueber meldete bei jeder Zeile
 * einen Fehler, speicherte sie trotzdem und zeigte eine falsche Summe.
 *
 * Laeuft bei jedem Start. Umgestellt wird nur, was noch INTEGER ist: ALTER
 * COLUMN TYPE sperrt die Tabelle, und das soll einmal geschehen, nicht bei
 * jedem Neustart. Welche Spalten gemeint sind, steht in lib/geld.ts.
 */
async function geldspaltenAufBigint() {
  const nochInteger = await db.all(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND data_type = 'integer'`
  ) as Array<{ table_name: string; column_name: string }>
  for (const { table_name, column_name } of nochInteger) {
    if (!GELDSPALTEN[table_name]?.includes(column_name)) continue
    await db.exec(`ALTER TABLE "${table_name}" ALTER COLUMN "${column_name}" TYPE BIGINT`)
  }
}

async function fremdschluesselIndizieren() {
  const fehlend = await db.all(`
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
      AND NOT EXISTS (
        SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1]
      )
  `) as Array<{ tbl: string; col: string }>
  for (const { tbl, col } of fehlend) {
    const name = `idx_fk_${tbl.replace(/"/g, '')}_${col}`.slice(0, 63)
    await db.exec(`CREATE INDEX IF NOT EXISTS "${name}" ON ${tbl} ("${col}")`)
  }
  if (fehlend.length) console.log(`[DB] ${fehlend.length} Fremdschlüssel-Indizes angelegt`)
}

/**
 * Formate außerhalb der Liste auf die Liste bringen (Plan Seitenaufbau
 * Stammdaten, E4, AP ST4). Gemessen am 05.12.2026: "Kinofilm" 10 Projekte
 * (auch die Vorlage der Großproduktion), "4K" 3, "YouTube" 1; das Auswahlfeld
 * blieb bei ihnen leer. "4K" ist kein Format des Werks, sondern das
 * Aufnahmeformat. Wiederholbar: Ein zweiter Lauf findet nichts mehr und gibt 0
 * zurück. `updated_at` bleibt, die Projektliste sortiert danach.
 */
export async function formateBereinigen(): Promise<number> {
  let geaendert = 0
  geaendert += (await db.run("UPDATE projects SET format = 'Spielfilm' WHERE format = 'Kinofilm'")).changes
  geaendert += (await db.run("UPDATE projects SET shooting_format = '4K' WHERE format = '4K' AND shooting_format = ''")).changes
  geaendert += (await db.run("UPDATE projects SET format = '' WHERE format = '4K'")).changes
  // Die Projektart folgt dem Format wie beim Speichern: YouTube-Video ist ein Creator-Format
  geaendert += (await db.run("UPDATE projects SET format = 'YouTube-Video', project_kind = 'creator' WHERE format = 'YouTube'")).changes
  return geaendert
}

// ─── Init ─────────────────────────────────────────────────────────────────────
export async function initDatabase() {
  // Verify connection
  await pool.query('SELECT 1')

  // Create all tables
  await db.exec(SCHEMA)

  // Add foreign key from projects.owner_id now that users table exists
  await db.exec(`
    DO $$ BEGIN
      ALTER TABLE projects ADD CONSTRAINT projects_owner_id_fkey
        FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `)

  // Add new columns - each in its own exec() call to avoid multi-statement issues
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS checked_in BOOLEAN DEFAULT false`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS viewed_at TIMESTAMPTZ`)
  // Circle Take: welcher Take gedruckt wird. Freitext, weil in der Praxis auch
  // "3, 5" oder "2 (Ton ab 4)" darin steht.
  await db.exec(`ALTER TABLE shots ADD COLUMN IF NOT EXISTS best_take TEXT NOT NULL DEFAULT ''`)
  // Geburtsdatum: ohne es laesst sich der Jugendarbeitsschutz nicht pruefen,
  // und bei einem Kind entscheidet ein Tag ueber zwei Stunden Drehzeit.
  // Kuenstlersozialabgabe: Ob die Honorare dieser Person in die Meldung
  // gehoeren. NULL heisst "noch nicht entschieden" - das ist etwas anderes als
  // "nein", und die Auswertung sagt es getrennt. Die Kasse sieht auf die
  // tatsaechliche Taetigkeit, nicht auf die Bezeichnung im Abspann.
  await db.exec(`ALTER TABLE crew ADD COLUMN IF NOT EXISTS ksk_relevant BOOLEAN`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS ksk_relevant BOOLEAN`)
  // Ein eigenes Drehende je Person in der Disposition. NULL heisst "bis zum
  // Drehschluss des Projekts" - fuer ein Kind muss dagegen die Uhrzeit
  // dastehen, die die Behoerde bewilligt hat.
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS wrap_time INTEGER`)
  // Verknuepfung zur Agentur. Die Freitextfelder `agent`, `agent_email` und
  // `agency` bleiben: Wer nur schnell etwas notiert, soll das weiter koennen.
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS agency_id INTEGER`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS birthdate DATE`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS guardian_name TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS guardian_email TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS guardian_phone TEXT NOT NULL DEFAULT ''`)
  // Die Bewilligung nach Paragraf 6 JArbSchG. Ohne sie darf ein Kind nicht
  // mitwirken, und sie braucht je nach Land ein bis zwei Wochen Vorlauf.
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS permit_granted BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS permit_reference TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS permit_valid_until DATE`)
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS birthdate DATE`)
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS guardian_name TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS guardian_email TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS permit_granted BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE crew ADD COLUMN IF NOT EXISTS birthdate DATE`)
  // Vollzeitschulpflichtig: Dann gelten auch ab 15 die Regeln für Kinder
  // (§ 2 Abs. 3 JArbSchG). NULL heißt "nicht erfasst" - die Prüfung erinnert.
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS school_bound BOOLEAN`)
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS school_bound BOOLEAN`)
  await db.exec(`ALTER TABLE screenplay_blocks ADD COLUMN IF NOT EXISTS annotation_color TEXT NOT NULL DEFAULT '#f59e0b'`)
  // Tatsaechlicher Drehaufwand je Szene und Drehtag. NULL heisst "nicht
  // gemessen" - nicht 0. Die Zeitanalyse faellt dann auf die Aufteilung der
  // Tagesdrehzeit zurueck und kennzeichnet den Wert als geschaetzt.
  await db.exec(`ALTER TABLE shoot_day_scenes ADD COLUMN IF NOT EXISTS actual_minutes INTEGER`)
  // Herkunft einer Kalkulationszeile. Leer heisst: von Hand angelegt und
  // wird von der Kostenuebernahme nie angefasst.
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS source_key TEXT NOT NULL DEFAULT ''`)

  // Bis zum 24.11.2026 gehoerte eine Szene zu genau einem Drehtag: ein
  // eindeutiger Index auf scene_id, und jeder Start loeschte doppelte Zeilen.
  // Seit AP E6 (Szene teilen) steht eine Szene in Teilen an mehreren Tagen -
  // der Index faellt, das Loeschen beim Start entfaellt (es haette jede
  // geteilte Szene beim naechsten Start wieder zusammengeloescht). Liegt eine
  // Szene durch gleichzeitiges Verschieben doppelt, meldet der Konfliktradar
  // "Teile ... ergeben nicht die ganze Szene".
  await db.exec(`DROP INDEX IF EXISTS shoot_day_scenes_scene_eindeutig`)

  // Verwaiste Verweise auf geloeschte Personen.
  //
  // person_type/person_id zeigen auf zwei Tabellen, deshalb gibt es keinen
  // Fremdschluessel - die Datenbank raeumt beim Loeschen eines Stabmitglieds
  // nicht mit auf. Seit dem 26.09.2026 tut die Anwendung es selbst
  // (lib/person.ts); was vorher liegen geblieben ist, kommt hier einmalig
  // weg. Sonst steht auf einem gedruckten Call Sheet eine namenlose Zeile.
  for (const tabelle of ['call_sheet_entries', 'timesheets', 'catering_preferences']) {
    await db.exec(`DELETE FROM ${tabelle}
                   WHERE (person_type = 'crew' AND NOT EXISTS (SELECT 1 FROM crew c WHERE c.id = person_id))
                      OR (person_type = 'cast' AND NOT EXISTS (SELECT 1 FROM "cast" ca WHERE ca.id = person_id))
                      OR (person_type = 'extra' AND NOT EXISTS (SELECT 1 FROM extras ex WHERE ex.id = person_id))`)
  }
  await db.exec(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false`)
  // Projekte gelöschter Konten: 30 Tage vorgemerkt (lib/kontoloeschung.ts)
  await db.exec(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS verwaist_seit TIMESTAMPTZ`)
  await db.exec(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS verwaist_email TEXT`)
  // Persönliche Einstellungen je Konto (routes/einstellungen.ts): Arbeitsplatz,
  // Anordnung einzelner Seiten, gesehene Einführungen
  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_einstellungen (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      schluessel TEXT NOT NULL,
      wert JSONB NOT NULL,
      aktualisiert TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, schluessel)
    )
  `)
  // Projektart: 'film' = klassische Produktion, 'creator' = Content-/YouTube-Kanal.
  // Steuert Navigation und Feature-Set im Client.
  await db.exec(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS project_kind TEXT NOT NULL DEFAULT 'film'`)
  // Nachziehen: Projekte, die vor Einfuehrung der Projektart angelegt wurden,
  // stehen auf dem Standardwert 'film', obwohl ihr Format eindeutig Content ist.
  // Ohne das bekommen sie die Filmproduktions-Navigation statt der Creator-Sicht.
  await db.exec(`
    UPDATE projects SET project_kind = 'creator'
    WHERE project_kind = 'film'
      AND format IN ('YouTube-Video', 'YouTube Shorts', 'Reel / TikTok', 'Podcast', 'Stream / Live')
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS creator_videos (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Idee',
      platform TEXT NOT NULL DEFAULT 'YouTube',
      hook TEXT NOT NULL DEFAULT '',
      target_seconds INTEGER NOT NULL DEFAULT 0,
      wpm INTEGER NOT NULL DEFAULT 150,
      publish_at TEXT,
      -- Upload-Paket: je Zeile ein Eintrag, Tags kommasepariert
      title_variants TEXT NOT NULL DEFAULT '',
      thumbnail_ideas TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS creator_script_sections (
      id SERIAL PRIMARY KEY,
      video_id INTEGER NOT NULL REFERENCES creator_videos(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'segment',
      heading TEXT NOT NULL DEFAULT '',
      spoken TEXT NOT NULL DEFAULT '',
      visuals TEXT NOT NULL DEFAULT '',
      target_seconds INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_creator_videos_project ON creator_videos(project_id, sort_order)`)
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_creator_sections_video ON creator_script_sections(video_id, sort_order)`)

  // ── Creator-Modus, Ausbaustufe 2 ──
  // Serie/Format und SEO-Keyword
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS series TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS keyword TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS video_url TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS published_at TEXT`)
  // Performance wird von Hand gepflegt - es gibt keine YouTube-API-Anbindung
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS views INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS impressions INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS avg_view_seconds INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS likes INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS comments INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS subs_gained INTEGER NOT NULL DEFAULT 0`)
  // Sponsoring am Video, weil Deals bei Creators pro Video verhandelt werden
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS sponsor_brand TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS sponsor_fee_cents INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS sponsor_deliverables TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS sponsor_deadline TEXT`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS sponsor_disclosed BOOLEAN NOT NULL DEFAULT false`)

  await db.exec(`
    CREATE TABLE IF NOT EXISTS creator_ideas (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      impact INTEGER NOT NULL DEFAULT 3,
      effort INTEGER NOT NULL DEFAULT 3,
      status TEXT NOT NULL DEFAULT 'offen',
      video_id INTEGER REFERENCES creator_videos(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS creator_assets (
      id SERIAL PRIMARY KEY,
      video_id INTEGER NOT NULL REFERENCES creator_videos(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'musik',
      name TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      license TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      claim_risk TEXT NOT NULL DEFAULT 'keins',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS creator_clips (
      id SERIAL PRIMARY KEY,
      video_id INTEGER NOT NULL REFERENCES creator_videos(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      start_seconds INTEGER NOT NULL DEFAULT 0,
      end_seconds INTEGER NOT NULL DEFAULT 0,
      platform TEXT NOT NULL DEFAULT 'YouTube Shorts',
      status TEXT NOT NULL DEFAULT 'offen',
      note TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS creator_checklist (
      id SERIAL PRIMARY KEY,
      video_id INTEGER NOT NULL REFERENCES creator_videos(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      done BOOLEAN NOT NULL DEFAULT false,
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)
  // YouTube-Anbindung je Projekt. Tokens liegen verschlüsselt (siehe
  // lib/youtubeOAuth), deshalb TEXT und keine Klartextspalten.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS creator_youtube_accounts (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
      channel_id TEXT NOT NULL DEFAULT '',
      channel_title TEXT NOT NULL DEFAULT '',
      subscribers BIGINT,
      total_views BIGINT,
      access_token TEXT NOT NULL DEFAULT '',
      refresh_token TEXT NOT NULL DEFAULT '',
      expires_at BIGINT NOT NULL DEFAULT 0,
      scope TEXT NOT NULL DEFAULT '',
      last_sync_at TIMESTAMPTZ,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS youtube_video_id TEXT NOT NULL DEFAULT ''`)
  // Retention-Kurve als JSON: sie wird immer als Ganzes geholt und gelesen
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS retention_curve TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ`)
  // Echte Videolaenge von YouTube. Die Schaetzung aus dem Sprechtext weicht ab,
  // sobald geschnitten wurde - fuer die Retention-Zuordnung zaehlt die echte.
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS duration_seconds INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE creator_videos ADD COLUMN IF NOT EXISTS imported_from_youtube BOOLEAN NOT NULL DEFAULT false`)
  // Beim Abgleich uebersprungene Videos: Wer ein importiertes Video loescht,
  // will es nicht beim naechsten Abgleich wiederhaben.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS creator_youtube_ignored (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      youtube_video_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (project_id, youtube_video_id)
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_creator_ideas_project ON creator_ideas(project_id)`)
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_creator_assets_video ON creator_assets(video_id)`)
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_creator_clips_video ON creator_clips(video_id, sort_order)`)
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_creator_checklist_video ON creator_checklist(video_id, sort_order)`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS public_token TEXT`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ`)

  // ── Felder fuer das Call Sheet im Branchenstandard ──
  // Sicherheitsangaben stehen dort ganz oben: im Notfall zaehlt, dass das
  // naechste Krankenhaus auf dem Blatt steht und nicht im Telefon.
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS hospital_name TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS hospital_address TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS crew_parking TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS basecamp TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS breakfast_call INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS lunch_call INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS weather_high TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS weather_low TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS walkie_channels TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS dept_notes TEXT NOT NULL DEFAULT ''`)
  // Cast-Zeilen: Status nach Branchenkuerzeln (W = work, SW = start work,
  // WF = work finish, SWF = start work finish, H = hold) und die Zeitspalten,
  // die am Set tatsaechlich gebraucht werden
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS cast_status TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS blk_reh INTEGER`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS on_set INTEGER`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS lose_at INTEGER`)

  // ── Set-Plan ──
  // Ein Grundriss je Szene oder Motiv, auf dem Kamera, Licht und Ton stehen.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS floorplans (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL,
      location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
      name TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  // Positionen relativ (0 bis 1) statt in Pixeln: So stimmt der Plan auf jedem
  // Bildschirm und im PDF, unabhaengig von der Groesse des Hintergrundbilds.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS floorplan_items (
      id SERIAL PRIMARY KEY,
      floorplan_id INTEGER NOT NULL REFERENCES floorplans(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'kamera',
      label TEXT NOT NULL DEFAULT '',
      x REAL NOT NULL DEFAULT 0.5,
      y REAL NOT NULL DEFAULT 0.5,
      rotation INTEGER NOT NULL DEFAULT 0,
      size INTEGER NOT NULL DEFAULT 100,
      notes TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_floorplans_project ON floorplans(project_id)`)
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_floorplan_items_plan ON floorplan_items(floorplan_id, sort_order)`)
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_cse_public_token ON call_sheet_entries(public_token)`)
  await db.exec(`ALTER TABLE project_invites ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE project_invites ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ`)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS project_tasks (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'offen',
      department TEXT NOT NULL DEFAULT '',
      assignee TEXT NOT NULL DEFAULT '',
      due_date DATE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ
    )
  `)
  // Zuständig ist eine Person aus dem Stab oder ein Projektmitglied ohne
  // Stabeintrag (Aufgaben-Plan AU1, 05.12.2026). Der Text in `assignee` bleibt
  // als Rückfall: wird die Person gelöscht, steht ihr Name weiter da.
  await db.exec(`ALTER TABLE project_tasks ADD COLUMN IF NOT EXISTS assignee_crew_id INTEGER REFERENCES crew(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE project_tasks ADD COLUMN IF NOT EXISTS assignee_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL`)
  // Bezug zu Szene, Drehtag, Motiv und Rolle, je höchstens einer, und eine
  // Frist "n Tage vor dem Drehtag", die mit ihm wandert (Aufgaben-Plan AU3,
  // 13.12.2026; Rechnung in lib/aufgabenFrist.ts)
  await db.exec(`ALTER TABLE project_tasks ADD COLUMN IF NOT EXISTS scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE project_tasks ADD COLUMN IF NOT EXISTS shoot_day_id INTEGER REFERENCES shoot_days(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE project_tasks ADD COLUMN IF NOT EXISTS location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE project_tasks ADD COLUMN IF NOT EXISTS character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE project_tasks ADD COLUMN IF NOT EXISTS due_offset_days INTEGER`)
  const verknuepft = await zustaendigeVerknuepfen(db)
  if (verknuepft) console.log(`[DB] ${verknuepft} Aufgaben mit ihrer Person im Stab verknüpft`)
  // Kalender-Abo mit geheimer Adresse, je Konto und Projekt (Aufgaben-Plan
  // AU4b, Florian 13.12.2026). Gespeichert ist nur der SHA-256 des
  // Schlüssels; die Adresse sieht die Person einmal beim Erzeugen. Die
  // Sicherung nimmt die Tabelle nicht mit (routes/backup.ts).
  await db.exec(`
    CREATE TABLE IF NOT EXISTS kalender_abos (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      schluessel_hash TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, project_id)
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS expenses (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      budget_line_id INTEGER REFERENCES budget_lines(id) ON DELETE SET NULL,
      category TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      receipt_no TEXT NOT NULL DEFAULT '',
      expense_date DATE,
      paid BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS feedback (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user_email TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'allgemein',
      message TEXT NOT NULL,
      page_path TEXT NOT NULL DEFAULT '',
      resolved BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  // ── Papierkorb ────────────────────────────────────────────────────────────
  // Die ganze Zeile als JSON, bevor sie geloescht wird. Wiederherstellen heisst
  // dann: dieselbe Zeile mit derselben Kennung wieder einfuegen, damit alles,
  // was auf sie zeigt, wieder passt.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS deleted_items (
      id SERIAL PRIMARY KEY,
      table_name TEXT NOT NULL,
      row_id INTEGER NOT NULL,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL,
      deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      restored_at TIMESTAMPTZ
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS deleted_items_projekt_idx ON deleted_items (project_id, restored_at, deleted_at DESC)`)
  // Was beim Löschen per CASCADE mitging oder per SET NULL gelöst wurde (lib/papierkorb.ts)
  await db.exec(`ALTER TABLE deleted_items ADD COLUMN IF NOT EXISTS dependents TEXT`)
  // Budgetpositionen lagen bis zum 01.11.2026 ohne Projekt im Papierkorb
  // (lib/papierkorb.ts, PROJEKT_UEBER) und waren deshalb nicht zurückzuholen.
  // Wiederholbar: betrifft nur Einträge ohne Projekt, deren Fassung noch da ist.
  await db.exec(`UPDATE deleted_items d SET project_id = bv.project_id
    FROM budget_versions bv
    WHERE d.project_id IS NULL AND d.table_name = 'budget_lines'
      AND bv.id = (d.payload::json->>'budget_version_id')::int`)

  // Der Checklistenpunkt stand bis zum 26.10.2026 mit "geprueft" in jeder neuen
  // Upload-Checkliste (lib/creatorInsights.ts). Wiederholbar.
  await db.exec(`UPDATE creator_checklist SET label = 'Untertitel geprüft (automatische korrigiert)'
    WHERE label = 'Untertitel geprueft (automatische korrigiert)'`)

  // Überstunden bei Drehschluss nach Mitternacht nachrechnen. Bis zum
  // 25.10.2026 ergab wrap < call immer 0 (routes/timesheets.ts). Wiederholbar:
  // trifft nur Zeilen, deren Wert noch nicht stimmt.
  await db.exec(`UPDATE timesheets
    SET overtime_hours = GREATEST(0, (wrap_time + 1440 - call_time) / 60.0 - 10)
    WHERE call_time IS NOT NULL AND wrap_time IS NOT NULL AND wrap_time < call_time
      AND overtime_hours <> GREATEST(0, (wrap_time + 1440 - call_time) / 60.0 - 10)`)

  // ── Zweiter Faktor und Sitzungen ──────────────────────────────────────────
  // Ein Passwort allein schuetzt Gagen, Telefonnummern und Drehorte einer
  // ganzen Produktion. Wer will, haengt ein Geraet davor.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_totp (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret TEXT NOT NULL,
      confirmed_at TIMESTAMPTZ,
      recovery_codes TEXT NOT NULL DEFAULT '[]',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  // Das zuletzt angenommene Zeitfenster: Ein Code gilt nur einmal (RFC 6238, 5.2)
  await db.exec(`ALTER TABLE user_totp ADD COLUMN IF NOT EXISTS last_step BIGINT`)

  // Jede Anmeldung bekommt eine Sitzung. Das Token traegt ihre Kennung, und
  // ein Widerruf wirkt sofort - ein JWT allein laesst sich nicht zurueckholen.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revoked_at TIMESTAMPTZ
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS user_sessions_konto_idx ON user_sessions (user_id, revoked_at)`)

  // Rücksetz-Token und Wiederherstellungscodes nicht im Klartext. Gemessen am
  // 24.10.2026: Beide standen lesbar in der Datenbank - wer sie las, konnte
  // ein Passwort zurücksetzen oder den zweiten Faktor umgehen. Ein Token
  // steht seither als SHA-256 darin (es hat 256 Bit, schneller Hash genügt),
  // ein Code als scrypt (lib/zweiterFaktor.ts). Alte Einträge werden hier
  // einmal umgestellt; offene Links gelten danach weiter.
  await db.exec(`ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS token_gehasht BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`
    UPDATE password_reset_tokens
       SET token = encode(sha256(convert_to(token, 'UTF8')), 'hex'), token_gehasht = true
     WHERE NOT token_gehasht
  `)
  await db.exec(`ALTER TABLE password_reset_tokens ALTER COLUMN token_gehasht SET DEFAULT true`)
  const klartextCodes = (await db.all(
    "SELECT user_id, recovery_codes FROM user_totp WHERE recovery_codes <> '[]'"
  )) as Array<{ user_id: number; recovery_codes: string }>
  for (const zeile of klartextCodes) {
    let codes: string[] = []
    try { codes = JSON.parse(zeile.recovery_codes || '[]') } catch { continue }
    if (!Array.isArray(codes) || codes.every((c) => istAbgelegt(String(c)))) continue
    const abgelegt = await Promise.all(codes.map((c) => (istAbgelegt(String(c)) ? String(c) : legeCodeAb(String(c)))))
    await db.run(
      'UPDATE user_totp SET recovery_codes = ? WHERE user_id = ? AND recovery_codes = ?',
      [JSON.stringify(abgelegt), zeile.user_id, zeile.recovery_codes]
    )
  }

  // Anmeldeversuche: wer sich wann angemeldet hat, und was schiefging.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS login_events (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      email TEXT NOT NULL DEFAULT '',
      result TEXT NOT NULL DEFAULT 'ok',
      ip TEXT NOT NULL DEFAULT '',
      device TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS login_events_konto_idx ON login_events (user_id, created_at DESC)`)

  // ── Die Firma ueber den Projekten ─────────────────────────────────────────
  // Eine Produktionsfirma dreht mit denselben Leuten immer wieder. Bisher fing
  // jedes Projekt bei null an: dieselbe Kamerafrau stand in zehn Projekten
  // zehnmal drin, mit zehn verschiedenen Telefonnummern.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      legal_name TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      zip TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'Deutschland',
      tax_number TEXT NOT NULL DEFAULT '',
      vat_id TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      logo_url TEXT NOT NULL DEFAULT '',
      default_currency TEXT NOT NULL DEFAULT 'EUR',
      owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  // Wer zur Firma gehoert. Das gibt Zugriff auf die Stammdaten der Firma -
  // Adressbuch, Vorlagen, Gagensaetze -, aber ausdruecklich NICHT auf die
  // Inhalte fremder Projekte. Projektzugriff bleibt bei project_members.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS company_members (
      id SERIAL PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'mitarbeiter',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(company_id, user_id)
    )
  `)

  // Das Adressbuch: eine Person, einmal gepflegt, in jedem Projekt nutzbar.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS company_contacts (
      id SERIAL PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      day_rate_cents INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'crew',
      archived BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS company_contacts_firma_idx ON company_contacts (company_id, archived)`)

  // Standardgagen je Gewerk - Vorbelegung fuer neue Projekte, damit niemand
  // den Tagessatz der Oberbeleuchterin jedes Mal neu nachschlaegt.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS company_rates (
      id SERIAL PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      day_rate_cents INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  // Projekte haengen an einer Firma. Alte Projekte bleiben ohne - sie
  // funktionieren weiter wie bisher.
  await db.exec(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL`)
  // Wer aus dem Adressbuch uebernommen wurde, traegt den Verweis zurueck:
  // so laesst sich eine Nummer an einer Stelle aendern und ueberall finden.
  await db.exec(`ALTER TABLE crew ADD COLUMN IF NOT EXISTS contact_id INTEGER REFERENCES company_contacts(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS contact_id INTEGER REFERENCES company_contacts(id) ON DELETE SET NULL`)

  // DOOD nach Branchenregel (Plan "CutSheet Kino-Ausbau", AP A1, 13.11.2026):
  // Haltetage zählen nur, wenn sie für die Person vereinbart sind, und
  // kosten, was als Haltegage dasteht (Vorgabe 0 - unbezahlt). Drop und
  // Pickup ab einer Mindestzahl Kalendertage.
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS hold_allowed BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS hold_fee_per_day BIGINT NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS drop_allowed BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE "cast" ADD COLUMN IF NOT EXISTS drop_min_days INTEGER NOT NULL DEFAULT 0`)
  // Wer an einem Termin teilnimmt. Proben und Kostümproben stehen so im
  // DOOD der Person. project_id steht mit drin, damit Sicherung und
  // Wiederherstellung die Zeilen von selbst mitnehmen (routes/backup.ts).
  await db.exec(`
    CREATE TABLE IF NOT EXISTS event_people (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      event_id INTEGER NOT NULL REFERENCES project_events(id) ON DELETE CASCADE,
      person_type TEXT NOT NULL DEFAULT 'cast',
      person_id INTEGER NOT NULL,
      UNIQUE(event_id, person_type, person_id)
    )
  `)

  // Stäbchenplan als Board (Plan "CutSheet Kino-Ausbau", AP A2, 14.11.2026).
  // Ein Banner ist eine Textzeile in einem Drehtag ("Umzug zum Hafen") mit
  // einer Dauer, die zur Drehzeit des Tages zählt. sort_order teilt sich den
  // Zahlenraum mit shoot_day_scenes desselben Tages. project_id steht mit
  // drin wie bei event_people: Sicherung, Papierkorb und Projektprüfung
  // finden die Zeile so ohne Umweg über den Drehtag.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS shoot_day_banners (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      shoot_day_id INTEGER NOT NULL REFERENCES shoot_days(id) ON DELETE CASCADE,
      text TEXT NOT NULL DEFAULT '',
      minutes INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)
  // Arbeitstage (ISO, Montag 1) und Bundesland für die Feiertage. Bis zum
  // 14.11.2026 stand im Projekt nur das Land - gespeichert, aber ohne
  // Wirkung (Fund 266). '' heißt: kein Bundesland, nur bundesweite Feiertage.
  await db.exec(`ALTER TABLE project_settings ADD COLUMN IF NOT EXISTS work_weekdays TEXT NOT NULL DEFAULT '1,2,3,4,5'`)
  await db.exec(`ALTER TABLE project_settings ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT ''`)

  // Drehbuch-Fassungen mit gesperrten Nummern (Plan "CutSheet Kino-Ausbau",
  // AP A3, 14.11.2026). Eine Fassung hat Nummer, Farbe und Datum; je Fassung
  // steht der Text jeder Szene, daraus entsteht der Vergleich. project_id auch
  // in den Szenenzeilen, damit die Sicherung sie von selbst mitnimmt.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS script_revisions (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      color TEXT NOT NULL DEFAULT 'weiss',
      note TEXT NOT NULL DEFAULT '',
      filename TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(project_id, number)
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS script_revision_scenes (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      revision_id INTEGER NOT NULL REFERENCES script_revisions(id) ON DELETE CASCADE,
      scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL,
      scene_number TEXT NOT NULL DEFAULT '',
      heading TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      change TEXT NOT NULL DEFAULT 'unveraendert'
    )
  `)
  // Eine entfallene Szene bleibt mit ihrer Nummer stehen ("ENTFÄLLT") und
  // fällt aus Plan, Ablage, Seitensumme und Prüfungen.
  await db.exec(`ALTER TABLE scenes ADD COLUMN IF NOT EXISTS omitted BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE screenplay_blocks ADD COLUMN IF NOT EXISTS revision_id INTEGER`)
  await db.exec(`ALTER TABLE project_settings ADD COLUMN IF NOT EXISTS script_locked_at TIMESTAMPTZ`)

  // Arbeitszeit-Prüfung (Plan "CutSheet Kino-Ausbau", AP B3, 14.11.2026):
  // Regel des Projekts, Stunden je Tagesgage, Zuschlagssätze in Prozent (JSON,
  // leer heißt 0 - die Sätze des Tarifvertrags liegen nicht im Wortlaut vor),
  // Nachtzeit in Minuten seit Mitternacht (Vorgabe 23 bis 6 Uhr, § 2 ArbZG).
  await db.exec(`ALTER TABLE project_settings ADD COLUMN IF NOT EXISTS worktime_rule TEXT NOT NULL DEFAULT 'gesetz'`)
  await db.exec(`ALTER TABLE project_settings ADD COLUMN IF NOT EXISTS hours_per_day_rate INTEGER NOT NULL DEFAULT 10`)
  await db.exec(`ALTER TABLE project_settings ADD COLUMN IF NOT EXISTS surcharges TEXT NOT NULL DEFAULT '{}'`)
  await db.exec(`ALTER TABLE project_settings ADD COLUMN IF NOT EXISTS night_from INTEGER NOT NULL DEFAULT 1380`)
  await db.exec(`ALTER TABLE project_settings ADD COLUMN IF NOT EXISTS night_to INTEGER NOT NULL DEFAULT 360`)
  // Geplanter Drehschluss je Dispo - vorher kannte die Dispo nur den Call
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS planned_wrap INTEGER`)
  await db.exec(`ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS break_minutes INTEGER NOT NULL DEFAULT 0`)

  // Freigabe der Stundenzettel in Stufen und Fahrzeit (Plan Kino-Ausbau, AP E8,
  // 15.11.2026). Bestehende Zettel stehen auf "erfasst" - eine Freigabe, die
  // niemand gegeben hat, wird nicht nachgetragen.
  await db.exec(`ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'erfasst'`)
  await db.exec(`ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ`)
  await db.exec(`ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS travel_minutes INTEGER NOT NULL DEFAULT 0`)
  // Zählt die Fahrzeit zur Arbeitszeit? Vorgabe nein
  await db.exec(`ALTER TABLE project_settings ADD COLUMN IF NOT EXISTS travel_counts BOOLEAN NOT NULL DEFAULT false`)

  // Kalkulation nach FFA-Schema (Plan Kino-Ausbau, AP B1, 15.11.2026):
  // Schema je Fassung, Sätze des Rechenwerks in Basispunkten (1000 = 10 %)
  // mit den Vorgaben der FFA-FAQ 07/2021, Kostenart je Zeile und Beleg,
  // Vor- und Nachbereitung und Wochengage im Stab, Einheit des Verleihs.
  await db.exec(`ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS schema TEXT NOT NULL DEFAULT 'frei'`)
  await db.exec(`ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS hu_percent_bp INTEGER NOT NULL DEFAULT 1000`)
  await db.exec(`ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS hu_percent_above_bp INTEGER NOT NULL DEFAULT 500`)
  await db.exec(`ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS hu_threshold_cents BIGINT NOT NULL DEFAULT 500000000`)
  await db.exec(`ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS hu_cap_cents BIGINT NOT NULL DEFAULT 65000000`)
  await db.exec(`ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS reserve_percent_bp INTEGER NOT NULL DEFAULT 800`)
  await db.exec(`ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS producer_fee_percent_bp INTEGER NOT NULL DEFAULT 500`)
  await db.exec(`ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS producer_fee_cap_cents BIGINT NOT NULL DEFAULT 25000000`)
  await db.exec(`ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS social_percent_bp INTEGER`)
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS cost_group INTEGER`)
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS social BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS cost_group INTEGER`)
  await db.exec(`ALTER TABLE crew ADD COLUMN IF NOT EXISTS prep_days INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE crew ADD COLUMN IF NOT EXISTS wrap_days INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE crew ADD COLUMN IF NOT EXISTS fee_per_week BIGINT NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE equipment_items ADD COLUMN IF NOT EXISTS rate_unit TEXT NOT NULL DEFAULT 'tag'`)

  // Finanzierungsplan mit Status, Lücke und Raten (Plan Kino-Ausbau, AP B2,
  // 15.11.2026). "bestätigt" wird "zugesagt"; `confirmed` bleibt und wird aus
  // dem Status mitgeschrieben, solange es noch gelesen wird.
  await db.exec(`ALTER TABLE financing_entries ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'geplant'`)
  await db.exec(`ALTER TABLE financing_entries ADD COLUMN IF NOT EXISTS applied_on DATE`)
  await db.exec(`ALTER TABLE financing_entries ADD COLUMN IF NOT EXISTS granted_on DATE`)
  await db.exec(`ALTER TABLE financing_entries ADD COLUMN IF NOT EXISTS reference TEXT NOT NULL DEFAULT ''`)
  await db.exec(`UPDATE financing_entries SET status = 'zugesagt' WHERE confirmed = 1 AND status = 'geplant'`)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS financing_installments (
      id SERIAL PRIMARY KEY,
      entry_id INTEGER NOT NULL REFERENCES financing_entries(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT '',
      due_on DATE,
      amount_cents BIGINT NOT NULL DEFAULT 0,
      received_on DATE,
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS financing_installments_eintrag_idx ON financing_installments (entry_id)`)

  // Kostenstand mit Endstand (Plan Kino-Ausbau, AP E1, 16.11.2026): "noch zu
  // erwarten" je Zeile, leer heißt Vorgabe (Kalkulation minus Ist); wer es
  // wann gesetzt hat; abgeschlossene Zeilen erwarten nichts mehr.
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS forecast_rest_cents BIGINT`)
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS closed BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS forecast_set_by INTEGER REFERENCES users(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS forecast_set_at TIMESTAMPTZ`)

  // Cashflowplan (Plan Kino-Ausbau, AP E2, 16.11.2026): Zeitraum, über den
  // sich der Betrag einer Zeile verteilt. Leer heißt "nicht terminiert".
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS spend_from DATE`)
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS spend_until DATE`)

  // Rückstellungen, Beistellungen, Rückflussrang (Plan Kino-Ausbau, AP E4,
  // 16.11.2026): der Teil einer Zeile, der erst aus Erlösen fließt oder als
  // Sachleistung kommt - Kosten und Finanzierung zugleich.
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS deferred_cents BIGINT NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS in_kind_cents BIGINT NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE financing_entries ADD COLUMN IF NOT EXISTS recoupment_rank INTEGER`)
  await db.exec(`ALTER TABLE financing_entries ADD COLUMN IF NOT EXISTS recoupment_terms TEXT NOT NULL DEFAULT ''`)

  // Regionaleffekt und deutsche Kosten (Plan Kino-Ausbau, AP E3,
  // 16.11.2026): Regionen je Projekt als freie Liste, Anteile je Budgetzeile
  // auf bis zu vier Regionen, geforderter Effekt je Geldgeber; Kennzeichen
  // "deutsche Herstellungskosten" und "interne Kosten" je Zeile.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS regions (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS budget_line_regions (
      id SERIAL PRIMARY KEY,
      budget_line_id INTEGER NOT NULL REFERENCES budget_lines(id) ON DELETE CASCADE,
      region_id INTEGER NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
      share_bp INTEGER NOT NULL DEFAULT 0,
      UNIQUE(budget_line_id, region_id)
    )
  `)
  await db.exec(`ALTER TABLE financing_entries ADD COLUMN IF NOT EXISTS region_id INTEGER REFERENCES regions(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE financing_entries ADD COLUMN IF NOT EXISTS regional_effect_bp INTEGER`)
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS german_spend BOOLEAN NOT NULL DEFAULT true`)
  await db.exec(`ALTER TABLE budget_lines ADD COLUMN IF NOT EXISTS internal BOOLEAN NOT NULL DEFAULT false`)

  // Motiv und Sets, Drehort-Angaben, Genehmigungen (Plan Kino-Ausbau, AP C3,
  // 16.11.2026): Ein Motiv ist der reale Ort mit Adresse, ein Set der Raum
  // darin - "WOHNUNG ANDI - KÜCHE" ist Motiv "Wohnung Andi", Set "Küche".
  await db.exec(`
    CREATE TABLE IF NOT EXISTS location_sets (
      id SERIAL PRIMARY KEY,
      location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)
  await db.exec(`ALTER TABLE scenes ADD COLUMN IF NOT EXISTS set_id INTEGER REFERENCES location_sets(id) ON DELETE SET NULL`)
  for (const spalte of ['hospital_name', 'hospital_address', 'hospital_phone', 'basecamp', 'directions']) {
    await db.exec(`ALTER TABLE locations ADD COLUMN IF NOT EXISTS ${spalte} TEXT NOT NULL DEFAULT ''`)
  }
  await db.exec(`ALTER TABLE locations ADD COLUMN IF NOT EXISTS permit_required BOOLEAN NOT NULL DEFAULT false`)

  // Komparserie als Gruppen mit Anzahl, Satz und Abruf (Plan Kino-Ausbau,
  // AP C1, 23.11.2026): Ein Eintrag ist eine Person oder eine Gruppe mit
  // Kopfzahl; der Abruf je Tag ist der Dispo-Eintrag mit Kopfzahl.
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS is_group BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS headcount INTEGER NOT NULL DEFAULT 1`)
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS fee_per_day BIGINT NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS agency TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS minors_included BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS headcount INTEGER NOT NULL DEFAULT 1`)
  await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS checked_in_count INTEGER`)
  await db.exec(`CREATE INDEX IF NOT EXISTS location_sets_motiv_idx ON location_sets (location_id)`)

  // Units und parallele Drehtage (Plan Kino-Ausbau, AP C2, 23.11.2026): Jeder
  // Drehtag und jedes Stabmitglied gehört einer Unit, leer heißt Haupteinheit
  // (lib/units.ts). Die Textspalte shoot_days.unit wird weiter mitgeschrieben.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS units (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Haupteinheit',
      short TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      is_main BOOLEAN NOT NULL DEFAULT false,
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS units_haupt_idx ON units (project_id) WHERE is_main`)
  await db.exec(`ALTER TABLE shoot_days ADD COLUMN IF NOT EXISTS unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE crew ADD COLUMN IF NOT EXISTS unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL`)
  await db.exec(`ALTER TABLE crew ADD COLUMN IF NOT EXISTS all_units BOOLEAN NOT NULL DEFAULT false`)
  // Cover-Sets und Tag-für-Nacht (Plan Kino-Ausbau, AP C5, 24.11.2026)
  await db.exec(`ALTER TABLE scenes ADD COLUMN IF NOT EXISTS cover_set BOOLEAN NOT NULL DEFAULT false`)
  await db.exec(`ALTER TABLE scenes ADD COLUMN IF NOT EXISTS day_for_night BOOLEAN NOT NULL DEFAULT false`)
  // Erzähltag und Vorstopp (Plan Kino-Ausbau, AP E5, 24.11.2026); die
  // Fassungen tragen beide mit, damit ein Vergleich sie sieht
  await db.exec(`ALTER TABLE scenes ADD COLUMN IF NOT EXISTS story_day TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE scenes ADD COLUMN IF NOT EXISTS pretimed_seconds INTEGER`)
  await db.exec(`ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS screen_seconds_shot INTEGER`)
  // Muster-Link je Drehtag (Plan Dashboard, AP DA9, E7): nur http und https
  // (lib/webadresse.ts), geprüft in routes/dailyreports.ts
  await db.exec(`ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS dailies_url TEXT`)
  // Szene teilen (Plan Kino-Ausbau, AP E6, 24.11.2026): der Anteil eines
  // Teils in Achteln, leer heißt die ganze Szene (lib/board.ts)
  await db.exec(`ALTER TABLE shoot_day_scenes ADD COLUMN IF NOT EXISTS eighths INTEGER`)
  // Dispo: Zeiten je Person, Fahrdispo, Zeitplan der Szenen (Plan
  // Kino-Ausbau, AP E7, 26.11.2026). Zeiten in Minuten seit Mitternacht.
  for (const spalte of ['pickup_time', 'makeup_time', 'wardrobe_time']) {
    await db.exec(`ALTER TABLE call_sheet_entries ADD COLUMN IF NOT EXISTS ${spalte} INTEGER`)
  }
  // Geplanter Beginn einer Szene, von Hand gesetzt; leer heißt gerechnet
  await db.exec(`ALTER TABLE shoot_day_scenes ADD COLUMN IF NOT EXISTS planned_start INTEGER`)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS call_sheet_rides (
      id SERIAL PRIMARY KEY,
      call_sheet_id INTEGER NOT NULL REFERENCES call_sheets(id) ON DELETE CASCADE,
      vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
      driver_crew_id INTEGER REFERENCES crew(id) ON DELETE SET NULL,
      driver_name TEXT NOT NULL DEFAULT '',
      depart_time INTEGER,
      from_place TEXT NOT NULL DEFAULT '',
      to_place TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS call_sheet_ride_people (
      -- Mit eigener id wie budget_line_regions: db.run und die Wiederherstellung
      -- hängen an jedes INSERT "RETURNING id" an
      id SERIAL PRIMARY KEY,
      ride_id INTEGER NOT NULL REFERENCES call_sheet_rides(id) ON DELETE CASCADE,
      entry_id INTEGER NOT NULL REFERENCES call_sheet_entries(id) ON DELETE CASCADE,
      UNIQUE (ride_id, entry_id)
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS call_sheet_rides_dispo_idx ON call_sheet_rides (call_sheet_id)`)
  await db.exec(`ALTER TABLE script_revision_scenes ADD COLUMN IF NOT EXISTS story_day TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE script_revision_scenes ADD COLUMN IF NOT EXISTS pretimed_seconds INTEGER`)
  // Der Plan eines Drehtags, wie er stand, bevor er wanderte (Seitenaufbau
  // Dashboard, AP DA2, lib/tagesplan.ts). Je Tag eine Zeile, nie
  // überschrieben. Mit eigener id: db.run, Papierkorb und Wiederherstellung
  // hängen an jedes INSERT "RETURNING id" an.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS shoot_day_plan (
      id SERIAL PRIMARY KEY,
      shoot_day_id INTEGER NOT NULL UNIQUE REFERENCES shoot_days(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      eighths INTEGER NOT NULL,
      scene_ids TEXT NOT NULL,
      frozen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  // Zwischenspeicher der Wettervorhersage (Seitenaufbau Dashboard, AP DA10,
  // services/wetter.ts): je auf zwei Stellen gerundetem Punkt und Datum die
  // Stunden von Bright Sky. Ohne project_id und ohne id: nicht in der
  // Sicherung, kein Papierkorb; das INSERT setzt sein eigenes RETURNING.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS wetter_vorhersagen (
      lat_r NUMERIC(5,2) NOT NULL,
      lng_r NUMERIC(6,2) NOT NULL,
      datum TEXT NOT NULL,
      daten JSONB NOT NULL,
      abgerufen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (lat_r, lng_r, datum)
    )
  `)
  // Wiederholbar beim Start: Jedes Projekt ohne Unit bekommt seine
  // Haupteinheit - benannt wie seine Tage, falls die nicht "Haupteinheit"
  // heißen (das Testprojekt "Nordlicht" führt "Hauptteam"); maßgeblich ist der
  // zuerst angelegte Tag.
  await db.exec(`
    INSERT INTO units (project_id, name, is_main, sort_order)
    SELECT p.id, COALESCE((
             SELECT sd.unit FROM shoot_days sd WHERE sd.project_id = p.id AND sd.unit <> ''
              GROUP BY sd.unit ORDER BY (sd.unit = 'Haupteinheit') DESC, MIN(sd.id) ASC LIMIT 1
           ), 'Haupteinheit'), true, 0
      FROM projects p
     WHERE NOT EXISTS (SELECT 1 FROM units u WHERE u.project_id = p.id)
  `)
  // Andere Namen, die Tage ohne Unit tragen ("2nd Unit"), werden eigene
  // Units, statt in der Haupteinheit aufzugehen.
  await db.exec(`
    INSERT INTO units (project_id, name, is_main, sort_order)
    SELECT n.project_id, n.unit, false,
           (SELECT COALESCE(MAX(u2.sort_order), 0) FROM units u2 WHERE u2.project_id = n.project_id)
             + ROW_NUMBER() OVER (PARTITION BY n.project_id ORDER BY n.erster)
      FROM (SELECT project_id, unit, MIN(id) AS erster FROM shoot_days
             WHERE unit_id IS NULL AND unit NOT IN ('', 'Haupteinheit') GROUP BY project_id, unit) n
     WHERE NOT EXISTS (SELECT 1 FROM units u WHERE u.project_id = n.project_id AND u.name = n.unit)
  `)
  const zugeordnet = await db.all(`
    UPDATE shoot_days sd SET unit_id = COALESCE(
        (SELECT u.id FROM units u WHERE u.project_id = sd.project_id AND u.name = sd.unit ORDER BY u.is_main DESC, u.id ASC LIMIT 1),
        (SELECT u.id FROM units u WHERE u.project_id = sd.project_id AND u.is_main LIMIT 1))
     WHERE sd.unit_id IS NULL
    RETURNING sd.project_id
  `) as any[]
  // Tagesnummern zählen je Unit: Projekte, deren Tage eben mehreren Units
  // zugeordnet wurden, einmal neu durchzählen
  const mehrereUnits = (await db.all(
    `SELECT project_id FROM units WHERE project_id = ANY(?::int[]) GROUP BY project_id HAVING COUNT(*) > 1`,
    [[...new Set(zugeordnet.map((z) => Number(z.project_id)))]]
  )) as any[]
  if (mehrereUnits.length > 0) {
    await db.run(`
      UPDATE shoot_days sd SET day_number = n.nr
        FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY project_id, unit_id ORDER BY (date = '') ASC, date ASC, id ASC) AS nr
                FROM shoot_days WHERE project_id = ANY(?::int[])) n
       WHERE n.id = sd.id AND sd.day_number IS DISTINCT FROM n.nr
    `, [mehrereUnits.map((z) => Number(z.project_id))])
  }

  // ── Rechnungen und Honorare ───────────────────────────────────────────────
  // Steuerart der Firma. Ein Einzelunternehmen nach Paragraf 19 UStG weist
  // keine Umsatzsteuer aus und muss das auf der Rechnung begruenden.
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS tax_mode TEXT NOT NULL DEFAULT 'regel'`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS iban TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS bic TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS payment_days INTEGER NOT NULL DEFAULT 14`)

  // Auftraggeber: wer die Rechnung bekommt.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS company_clients (
      id SERIAL PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      contact_name TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      zip TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'Deutschland',
      vat_id TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      archived BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  // Der Zaehler fuer die Rechnungsnummern. Eine Zeile je Firma und Jahr,
  // hochgezaehlt in einer Transaktion: Rechnungsnummern muessen lueckenlos
  // und einmalig sein, da hilft kein COUNT(*) + 1.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS invoice_counters (
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      year INTEGER NOT NULL,
      last_number INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (company_id, year)
    )
  `)

  // Eigener Zaehler fuer Angebotsnummern. Getrennt von den Rechnungen, weil
  // eine Rechnungsnummer fortlaufend und lueckenlos sein muss - ein Angebot,
  // das nie zur Rechnung wird, darf keine verbrauchen.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS quote_counters (
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      year INTEGER NOT NULL,
      last_number INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (company_id, year)
    )
  `)

  await db.exec(`
    CREATE TABLE IF NOT EXISTS invoices (
      id SERIAL PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      client_id INTEGER REFERENCES company_clients(id) ON DELETE SET NULL,
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      number TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'rechnung',
      status TEXT NOT NULL DEFAULT 'entwurf',
      issue_date DATE,
      due_date DATE,
      service_from DATE,
      service_to DATE,
      intro TEXT NOT NULL DEFAULT '',
      outro TEXT NOT NULL DEFAULT '',
      net_cents INTEGER NOT NULL DEFAULT 0,
      tax_cents INTEGER NOT NULL DEFAULT 0,
      gross_cents INTEGER NOT NULL DEFAULT 0,
      paid_cents INTEGER NOT NULL DEFAULT 0,
      paid_at DATE,
      tax_mode TEXT NOT NULL DEFAULT 'regel',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS invoices_firma_idx ON invoices (company_id, status, due_date)`)
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS invoices_nummer_idx ON invoices (company_id, number) WHERE number <> ''`)

  await db.exec(`
    CREATE TABLE IF NOT EXISTS invoice_items (
      id SERIAL PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      description TEXT NOT NULL DEFAULT '',
      quantity_milli INTEGER NOT NULL DEFAULT 1000,
      unit TEXT NOT NULL DEFAULT 'Tag',
      unit_price_cents INTEGER NOT NULL DEFAULT 0,
      tax_percent INTEGER NOT NULL DEFAULT 19,
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)

  // ── Abnahme und Lieferung ─────────────────────────────────────────────────
  // Das Ende der Kette: Eine Fassung geht an den Auftraggeber, er meldet sich
  // mit Anmerkungen, irgendwann nimmt er ab. Erst danach wird abgerechnet.
  // Bisher lief das ueber Mails, und wer gesagt hat "passt so", stand dann in
  // einem Postfach.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS cuts (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT '',
      stage TEXT NOT NULL DEFAULT 'rohschnitt',
      version INTEGER NOT NULL DEFAULT 1,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      -- Wo die Fassung liegt. Ein Link, kein Upload: Ein Schnitt ist
      -- Gigabytes gross und gehoert nicht in eine Datenbankspalte.
      watch_url TEXT NOT NULL DEFAULT '',
      format TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS cuts_projekt_idx ON cuts (project_id, version)`)

  // Eine Abnahmerunde: diese Fassung, dieser Auftraggeber, diese Frist.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS reviews (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      cut_id INTEGER REFERENCES cuts(id) ON DELETE SET NULL,
      client_id INTEGER REFERENCES company_clients(id) ON DELETE SET NULL,
      recipient_name TEXT NOT NULL DEFAULT '',
      recipient_email TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'entwurf',
      token TEXT,
      deadline DATE,
      sent_at TIMESTAMPTZ,
      decided_at TIMESTAMPTZ,
      decided_by TEXT NOT NULL DEFAULT '',
      decision TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS reviews_projekt_idx ON reviews (project_id, status)`)
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS reviews_token_idx ON reviews (token) WHERE token IS NOT NULL`)

  // Eine Anmerkung, moeglichst mit Zeitstelle. "Bei 2:14 ist der Ton zu laut"
  // ist brauchbar, "der Ton ist zu laut" nicht.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS review_notes (
      id SERIAL PRIMARY KEY,
      review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
      at_seconds INTEGER,
      body TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'offen',
      resolved_at TIMESTAMPTZ,
      resolved_note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS review_notes_runde_idx ON review_notes (review_id, status)`)

  // ── Benachrichtigungen ────────────────────────────────────────────────────
  // Die Anwendung erzeugt an einem Dutzend Stellen Ereignisse, die jemanden
  // betreffen - ein Vertrag wurde bestaetigt, eine Agentur hat geantwortet,
  // eine Fassung ist abgenommen. Bisher erfuhr das niemand, ausser er sah
  // zufaellig nach.
  //
  // Der Eintrag in dieser Tabelle ist die Wahrheit. Push kommt obendrauf und
  // darf scheitern, ohne dass etwas verlorengeht - ein schlafender Server auf
  // dem freien Plan kann nicht senden.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'sonstiges',
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL DEFAULT '',
      read_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS notifications_konto_idx ON notifications (user_id, read_at, created_at DESC)`)

  // Wer was bekommen will. Fehlt die Zeile, gilt die Voreinstellung aus
  // lib/benachrichtigungen.ts - niemand muss erst etwas einschalten.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS notification_settings (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      in_app BOOLEAN NOT NULL DEFAULT true,
      push BOOLEAN NOT NULL DEFAULT false,
      PRIMARY KEY (user_id, kind)
    )
  `)

  // ── Dateiablage ───────────────────────────────────────────────────────────
  // Der Inhalt liegt als BYTEA in der Datenbank, nicht auf der Platte: Beim
  // Hoster ist das Dateisystem fluechtig, und was zur Laufzeit geschrieben
  // wird, ist nach dem naechsten Deploy weg. Die Mailanhaenge machen es seit
  // Runde 1 genauso.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS project_files (
      id SERIAL PRIMARY KEY,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'sonstiges',
      filename TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT 'application/octet-stream',
      bytes INTEGER NOT NULL DEFAULT 0,
      content BYTEA NOT NULL,
      -- Woran die Datei haengt: 'location', 'shot', 'floorplan', 'cast', …
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id INTEGER,
      title TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      valid_until DATE,
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS project_files_projekt_idx ON project_files (project_id, kind)`)
  await db.exec(`CREATE INDEX IF NOT EXISTS project_files_bezug_idx ON project_files (entity_type, entity_id)`)
  await db.exec(`CREATE INDEX IF NOT EXISTS project_files_frist_idx ON project_files (valid_until) WHERE valid_until IS NOT NULL`)
  // Strom je Drehtag für die Umweltdaten (AP E9): Quelle, Menge und Einheit
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS power_source TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS power_amount REAL`)
  await db.exec(`ALTER TABLE call_sheets ADD COLUMN IF NOT EXISTS power_unit TEXT NOT NULL DEFAULT ''`)
  // Ein Termin der Art "Sperrtag" mit Personen sperrt sie (AP D6,
  // lib/sperrtage.ts). Mit dem Termin gehen und kommen seine Sperrtage;
  // NULL heißt: von Hand angelegt.
  await db.exec(`ALTER TABLE cast_blackout_dates ADD COLUMN IF NOT EXISTS event_id INTEGER REFERENCES project_events(id) ON DELETE CASCADE`)
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS cast_blackout_dates_termin_idx ON cast_blackout_dates (event_id, cast_id) WHERE event_id IS NOT NULL`)
  // Agentur der Komparsen aus dem Adressbuch der Firma (AP D6); die Besetzung hat die Spalte schon
  await db.exec(`ALTER TABLE extras ADD COLUMN IF NOT EXISTS agency_id INTEGER`)
  // Fahrer eines Fahrzeugs aus dem Stab (AP D6); der Text bleibt für Fremdfahrer
  await db.exec(`ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS driver_crew_id INTEGER REFERENCES crew(id) ON DELETE SET NULL`)
  // Kurzbeschreibung je Szene (AP D4): eine Zeile "worum geht es" für Strip, Dispo und Listen
  await db.exec(`ALTER TABLE scenes ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT ''`)
  // Papierkorb für Dateien (AP D2): gelöscht heißt erst markiert, nach 30 Tagen weg
  await db.exec(`ALTER TABLE project_files ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`)

  // Drehgenehmigungen am Motiv (AP C3, 16.11.2026) - nach der Ablage, weil
  // eine Genehmigung freiwillig eine Datei daraus anhängt
  await db.exec(`
    CREATE TABLE IF NOT EXISTS permits (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      authority TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'offen',
      valid_from DATE,
      valid_until DATE,
      conditions TEXT NOT NULL DEFAULT '',
      file_id INTEGER REFERENCES project_files(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS permits_motiv_idx ON permits (location_id)`)

  // ── Unterkunft und Reise ──────────────────────────────────────────────────
  // Eine Produktion, die auswaerts dreht, bucht Zimmer und schuldet
  // Verpflegungspauschalen. Beides stand bisher in Notizen oder gar nicht.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS accommodations (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      zip TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      check_in DATE,
      check_out DATE,
      price_per_night_cents INTEGER NOT NULL DEFAULT 0,
      booking_ref TEXT NOT NULL DEFAULT '',
      breakfast_included BOOLEAN NOT NULL DEFAULT false,
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS accommodations_projekt_idx ON accommodations (project_id)`)

  // Wer in welchem Zimmer schlaeft. Ohne das ist die Unterkunft eine Adresse
  // und keine Auskunft - und am Set fragt jemand genau danach.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS accommodation_rooms (
      id SERIAL PRIMARY KEY,
      accommodation_id INTEGER NOT NULL REFERENCES accommodations(id) ON DELETE CASCADE,
      room_label TEXT NOT NULL DEFAULT '',
      person_type TEXT NOT NULL DEFAULT 'crew',
      person_id INTEGER,
      person_name TEXT NOT NULL DEFAULT '',
      nights INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS accommodation_rooms_idx ON accommodation_rooms (accommodation_id)`)

  // Eine Reise je Person. Die Tage stehen einzeln, weil gestellte Mahlzeiten
  // sich je Tag unterscheiden und die Kuerzung daran haengt.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS trips (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      person_type TEXT NOT NULL DEFAULT 'crew',
      person_id INTEGER,
      person_name TEXT NOT NULL DEFAULT '',
      purpose TEXT NOT NULL DEFAULT '',
      from_date DATE NOT NULL,
      to_date DATE NOT NULL,
      kilometers INTEGER NOT NULL DEFAULT 0,
      vehicle_kind TEXT NOT NULL DEFAULT 'pkw',
      lodging_cents INTEGER NOT NULL DEFAULT 0,
      accommodation_id INTEGER REFERENCES accommodations(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'entwurf',
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS trips_projekt_idx ON trips (project_id, person_type, person_id)`)

  await db.exec(`
    CREATE TABLE IF NOT EXISTS trip_days (
      id SERIAL PRIMARY KEY,
      trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      day_date DATE NOT NULL,
      kind TEXT NOT NULL DEFAULT 'zwischentag',
      minutes_away INTEGER NOT NULL DEFAULT 0,
      breakfast BOOLEAN NOT NULL DEFAULT false,
      lunch BOOLEAN NOT NULL DEFAULT false,
      dinner BOOLEAN NOT NULL DEFAULT false
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS trip_days_reise_idx ON trip_days (trip_id, day_date)`)
  // "Mittag gestellt" kommt aus der Dispo, bis es von Hand geändert ist (AP
  // D6, lib/reisetage.ts). Tage von vor dem 29.11.2026 gelten als von Hand
  // gesetzt: Eine schon abgerechnete Reise ändert ihren Betrag nicht.
  await db.exec(`ALTER TABLE trip_days ADD COLUMN IF NOT EXISTS lunch_manual BOOLEAN NOT NULL DEFAULT true`)
  await db.exec(`ALTER TABLE trip_days ALTER COLUMN lunch_manual SET DEFAULT false`)

  // ── Agenturen ─────────────────────────────────────────────────────────────
  // Auf Firmenebene, nicht je Projekt: Eine Agentur bleibt dieselbe, auch wenn
  // das naechste Projekt anfaengt. Die Freitextfelder an `cast` bleiben
  // bestehen - sie tragen die Faelle, in denen jemand nur schnell etwas
  // notiert hat, und werden nicht angetastet.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS agencies (
      id SERIAL PRIMARY KEY,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      contact_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      archived BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS agencies_firma_idx ON agencies (company_id, archived)`)

  // Eine Anfrage an eine Agentur. Der Text wird beim Versand eingefroren,
  // damit spaeter nachvollziehbar ist, worauf geantwortet wurde.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS casting_requests (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      agency_id INTEGER REFERENCES agencies(id) ON DELETE SET NULL,
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'entwurf',
      token TEXT,
      deadline DATE,
      sent_at TIMESTAMPTZ,
      answered_at TIMESTAMPTZ,
      reminded_at TIMESTAMPTZ,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS casting_requests_projekt_idx ON casting_requests (project_id, status)`)
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS casting_requests_token_idx ON casting_requests (token) WHERE token IS NOT NULL`)

  // Die Rollen, nach denen gefragt wird. Eine Anfrage kann mehrere tragen -
  // eine Agentur bekommt lieber ein Schreiben mit vier Rollen als vier
  // Schreiben.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS casting_request_roles (
      id SERIAL PRIMARY KEY,
      request_id INTEGER NOT NULL REFERENCES casting_requests(id) ON DELETE CASCADE,
      character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
      role_name TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      shoot_from DATE,
      shoot_to DATE,
      shoot_days INTEGER NOT NULL DEFAULT 0,
      fee_per_day_cents INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    )
  `)

  // Was die Agentur zurueckmeldet: Vorschlaege je Rolle.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS casting_proposals (
      id SERIAL PRIMARY KEY,
      request_id INTEGER NOT NULL REFERENCES casting_requests(id) ON DELETE CASCADE,
      role_id INTEGER REFERENCES casting_request_roles(id) ON DELETE CASCADE,
      actor_name TEXT NOT NULL DEFAULT '',
      available BOOLEAN,
      fee_per_day_cents INTEGER NOT NULL DEFAULT 0,
      showreel_url TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      -- Wenn jemand uebernommen wird, steht hier die Kennung aus cast.
      taken_cast_id INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS casting_proposals_anfrage_idx ON casting_proposals (request_id, role_id)`)

  // ── Vertraege und Einverstaendnisse ───────────────────────────────────────
  // Das Papier, das vor dem ersten Drehtag da sein muss. Eine Produktion
  // scheitert selten an der Technik und oft daran, dass eine Unterschrift
  // fehlt - und niemand weiss, welche.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS contract_templates (
      id SERIAL PRIMARY KEY,
      company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'darsteller',
      name TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS contract_templates_firma_idx ON contract_templates (company_id, kind)`)

  // Der Text wird beim Versand eingefroren. Aendert jemand spaeter die
  // Vorlage, bleibt der Vertrag, der verschickt wurde, derselbe - sonst
  // koennte niemand belegen, was unterschrieben wurde.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS contracts (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      template_id INTEGER REFERENCES contract_templates(id) ON DELETE SET NULL,
      person_type TEXT NOT NULL DEFAULT 'cast',
      person_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'darsteller',
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'entwurf',
      token TEXT,
      fee_cents INTEGER NOT NULL DEFAULT 0,
      sent_at TIMESTAMPTZ,
      confirmed_at TIMESTAMPTZ,
      confirmed_name TEXT NOT NULL DEFAULT '',
      declined_at TIMESTAMPTZ,
      decline_reason TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  // Vertrag vor dem Versand prüfen (AP A4, 14.11.2026): Die Vorlage bleibt am
  // Vertrag, damit er sich mit neuen Daten noch einmal füllen lässt, und was
  // beim Füllen fehlte, steht als JSON-Liste der Platzhalter daneben.
  await db.exec(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS template_body TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS missing TEXT NOT NULL DEFAULT '[]'`)
  // Wer abgelehnt hat, wie `confirmed_name` bei der Zustimmung (AP A5, 29.11.2026)
  await db.exec(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS declined_name TEXT NOT NULL DEFAULT ''`)

  await db.exec(`CREATE INDEX IF NOT EXISTS contracts_projekt_idx ON contracts (project_id, person_type, person_id)`)
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS contracts_token_idx ON contracts (token) WHERE token IS NOT NULL`)

  // ── Zahlungseingaenge ─────────────────────────────────────────────────────
  // `invoices.paid_cents` sagt, wie viel bezahlt ist. Das reicht fuer die
  // Ampel in der Liste und fuer nichts sonst: Ein Tippfehler laesst sich nicht
  // zurueckdrehen, "welche Zahlungen kamen im September" ist nicht
  // beantwortbar, und ein Kontoauszug laesst sich nicht gegenpruefen.
  // Deshalb jede Zahlung als eigene Zeile; `paid_cents` bleibt die Summe
  // daraus.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS invoice_payments (
      id SERIAL PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      paid_on DATE NOT NULL,
      method TEXT NOT NULL DEFAULT 'ueberweisung',
      reference TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS invoice_payments_rechnung_idx ON invoice_payments (invoice_id, paid_on)`)

  // ── Mahnungen ─────────────────────────────────────────────────────────────
  // Eine Mahnung ist ein Vorgang mit Datum, Stufe und Frist, kein Vermerk.
  // Ohne diese Zeile laesst sich spaeter nicht belegen, dass und wann gemahnt
  // wurde - und genau darauf kommt es an, wenn es streitig wird.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS invoice_reminders (
      id SERIAL PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      level INTEGER NOT NULL DEFAULT 1,
      sent_on DATE NOT NULL,
      due_on DATE,
      open_cents INTEGER NOT NULL DEFAULT 0,
      interest_cents INTEGER NOT NULL DEFAULT 0,
      fee_cents INTEGER NOT NULL DEFAULT 0,
      lump_sum_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL DEFAULT 0,
      days_overdue INTEGER NOT NULL DEFAULT 0,
      rate_bp INTEGER NOT NULL DEFAULT 0,
      mail_id INTEGER,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS invoice_reminders_rechnung_idx ON invoice_reminders (invoice_id, level)`)

  // Mahnwesen je Firma. Der Basiszins steht hier, weil er sich halbjaehrlich
  // aendert und niemand ihn im Code nachfuehrt - 0 heisst "nicht eingetragen,
  // nimm den Rueckfallwert aus lib/mahnwesen.ts".
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS base_rate_bp INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS base_rate_date DATE`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS dunning_enabled BOOLEAN NOT NULL DEFAULT true`)
  // Wie die Firma bei der Kuenstlersozialkasse gefuehrt wird. Eine
  // Produktionsfirma ist Verwerter - fuer sie gibt es keine Bagatellgrenze.
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS ksk_art TEXT NOT NULL DEFAULT 'verwerter'`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS ksk_nummer TEXT NOT NULL DEFAULT ''`)
  // Ob der Auftraggeber Unternehmer ist, entscheidet ueber neun oder fuenf
  // Prozentpunkte Verzugszins (Paragraf 288 BGB) und ueber die
  // 40-Euro-Pauschale. Voreinstellung ist Unternehmer: Eine Produktionsfirma
  // rechnet selten gegen Verbraucher ab.
  await db.exec(`ALTER TABLE company_clients ADD COLUMN IF NOT EXISTS is_business BOOLEAN NOT NULL DEFAULT true`)
  await db.exec(`ALTER TABLE company_clients ADD COLUMN IF NOT EXISTS payment_days INTEGER`)
  // Die hoechste bisher gemahnte Stufe - damit die Liste nicht jede Rechnung
  // mit ihren Mahnungen verbinden muss, nur um eine Ampel zu zeichnen.
  await db.exec(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS reminder_level INTEGER NOT NULL DEFAULT 0`)
  await db.exec(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS reminded_on DATE`)
  await db.exec(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS reminder_due_on DATE`)
  // Wann storniert wurde: Der Storno bucht zu diesem Datum zurück, nicht zum
  // Rechnungsdatum. Leer bei Stornos von vor dem 19.10.2026 - dann gilt updated_at.
  await db.exec(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cancelled_on DATE`)
  // Ein Angebot wird zur Rechnung, und man will wissen, aus welchem.
  await db.exec(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS from_quote_id INTEGER`)
  await db.exec(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS accepted_on DATE`)
  await db.exec(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS valid_until DATE`)

  // Buchhaltung. Beraternummer, Mandantennummer und Sachkontenlaenge vergibt
  // die Kanzlei - ohne sie wird kein DATEV-Stapel erzeugt, weil ein geratener
  // Wert beim falschen Mandanten landet.
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS datev_berater INTEGER`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS datev_mandant INTEGER`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS datev_sachkontenlaenge INTEGER NOT NULL DEFAULT 4`)
  await db.exec(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS datev_kontenrahmen TEXT NOT NULL DEFAULT 'SKR03'`)
  // Debitorennummer je Auftraggeber. Leer heisst: die Kanzlei hat noch keine
  // vergeben, und der Export sagt das, statt sich eine auszudenken.
  await db.exec(`ALTER TABLE company_clients ADD COLUMN IF NOT EXISTS debitor_number TEXT NOT NULL DEFAULT ''`)

  // ── Mailbetrieb ───────────────────────────────────────────────────────────
  // Absender, Signatur und Farbe je Projekt. Eine Produktion schreibt unter
  // ihrem eigenen Namen, nicht unter dem der Software.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS email_identities (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
      sender_name TEXT NOT NULL DEFAULT '',
      reply_to TEXT NOT NULL DEFAULT '',
      signature TEXT NOT NULL DEFAULT '',
      logo_url TEXT NOT NULL DEFAULT '',
      accent_color TEXT NOT NULL DEFAULT '#0A84FF',
      footer_note TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  // Vorlagen: project_id NULL waere global - gebraucht wird bisher nur die
  // Fassung je Projekt, damit eine Produktion ihren Ton behalten kann.
  // Eine Vorlage gehoert entweder zu einem Projekt oder zur Firma. Die
  // Firmenfassung ist die Vorlage der Vorlage: Sie wird in neue Projekte
  // kopiert, und was dort geaendert wird, bleibt dort.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS email_templates (
      id SERIAL PRIMARY KEY,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      template_key TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`ALTER TABLE email_templates ALTER COLUMN project_id DROP NOT NULL`)
  await db.exec(`ALTER TABLE email_templates ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE`)

  // Verteiler. `rule` haelt fest, wie sich die Liste fuellt: 'manuell' sind
  // feste Mitglieder, alles andere wird beim Senden frisch aus den Stammdaten
  // gezogen - so faellt niemand heraus, der spaeter dazukommt.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS email_groups (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      rule TEXT NOT NULL DEFAULT 'manuell',
      parameter TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS email_group_members (
      id SERIAL PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES email_groups(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'extern',
      person_id INTEGER,
      name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT ''
    )
  `)

  // Anhaenge liegen einmal je Versand, nicht einmal je Empfaenger: dasselbe
  // Dispo-PDF an zwanzig Leute waere sonst zwanzigmal in der Datenbank.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS email_attachments (
      id SERIAL PRIMARY KEY,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      filename TEXT NOT NULL DEFAULT '',
      content BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  // Der Postausgang. Eine Zeile je Empfaenger, damit Status, Quittung und
  // persoenliche Call-Zeit an einer Person haengen und nicht an einem Stapel.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS email_outbox (
      id SERIAL PRIMARY KEY,
      -- ohne Projekt: Passwort-Mails gehoeren zu einem Konto, nicht zu einem Dreh
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      subject TEXT NOT NULL DEFAULT '',
      html TEXT NOT NULL DEFAULT '',
      recipient_email TEXT NOT NULL DEFAULT '',
      recipient_name TEXT NOT NULL DEFAULT '',
      purpose TEXT NOT NULL DEFAULT 'manuell',
      reference_id INTEGER,
      status TEXT NOT NULL DEFAULT 'wartet',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      scheduled_for TIMESTAMPTZ,
      sent_at TIMESTAMPTZ,
      receipt_token TEXT,
      read_at TIMESTAMPTZ,
      attachment_id INTEGER REFERENCES email_attachments(id) ON DELETE SET NULL,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await db.exec(`CREATE INDEX IF NOT EXISTS email_outbox_faellig_idx ON email_outbox (status, next_attempt_at)`)
  await db.exec(`CREATE INDEX IF NOT EXISTS email_outbox_projekt_idx ON email_outbox (project_id, created_at DESC)`)
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS email_outbox_quittung_idx ON email_outbox (receipt_token) WHERE receipt_token IS NOT NULL`)

  // Die ausgedachten Adressen früherer Demo-Projekte. Bis zum 24.10.2026
  // standen dort echte Anbieter (email.de, gmx.de, gmail.com ...). Gemessen:
  // Ein Klick auf "Dispo versenden" im Demo-Projekt schrieb sieben Fremde an.
  // Umgeschrieben werden nur diese Adressen und nur in Demo-Projekten - was
  // jemand selbst eingetragen hat, bleibt.
  const alteDemoAdressen = [
    'felix.wagner@email.de',
    'anna.schmidt@email.de',
    'sarah.mueller@bauerfilm.de',
    'thomas.bauer@bauerfilm.de',
    'lisa.schneider@bauerfilm.de',
    'markus.klein@email.de',
    'julia.braun@email.de',
    'peter.wolf@email.de',
    'nina.fischer@email.de',
    'lars.weber@email.de',
    'thomas.meier@gmail.com',
    'sabine.k@web.de',
    'r.schmid@gmx.de',
    'p.lange@mail.de',
  ]
  for (const tabelle of ['crew', '"cast"', 'extras']) {
    await db.run(
      `UPDATE ${tabelle} SET email = split_part(email, '@', 1) || '@demo.test'
        WHERE email = ANY(?) AND project_id IN (SELECT id FROM projects WHERE is_demo)`,
      [alteDemoAdressen]
    )
  }

  // Das Werk (Plan Seitenaufbau Stammdaten, E5, AP ST4): Sprachen für den
  // Förderantrag, Aufnahmeformat für Kameraberichte und Shotlist, Bildformat
  // für die Shotlist
  await db.exec(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS languages TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS shooting_format TEXT NOT NULL DEFAULT ''`)
  await db.exec(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS aspect_ratio TEXT NOT NULL DEFAULT ''`)
  await formateBereinigen()

  // Auftraggeber bei Werbe- und Imagefilm (Plan Seitenaufbau Stammdaten, E6,
  // AP ST6): ein Kunde der verknüpften Firma; eine neue Rechnung zum Projekt
  // schlägt ihn vor
  await db.exec(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES company_clients(id) ON DELETE SET NULL`)

  await geldspaltenAufBigint()

  // Check if empty - seed demo data on first run
  const count = await db.get('SELECT COUNT(*) as c FROM projects')
  if (!count || Number(count.c) === 0) {
    await seedDemoData()
  }

  // Kein Projekt bekommt beim Start einen Inhaber zugewiesen. Bis zum
  // 24.10.2026 bekam jedes Projekt ohne Inhaber das erste Konto - auch die
  // Projekte geloeschter Konten (owner_id ON DELETE SET NULL), nach jedem
  // Deploy und mit allen Daten. Danach nur noch das Demo-Projekt vom ersten
  // Start - und damit fand der Reseed (admin.ts, sucht owner_id IS NULL) es
  // nie wieder und legte bei jedem Aufruf ein weiteres an. Zuweisen ist nicht
  // noetig: Globale Admins sehen alle Projekte, und jedes neue Konto bekommt
  // sein eigenes Demo-Projekt.
  //
  // Projekte gelöschter Konten von vor dem 03.11.2026 - ohne Inhaber, nicht
  // vorgemerkt - einmal regeln wie bei einer Löschung: Übergabe an das Team,
  // sonst 30 Tage vorgemerkt (lib/kontoloeschung.ts). Die Adresse ist für sie
  // nicht mehr bekannt.
  const altVerwaist = await db.all(
    'SELECT id FROM projects WHERE owner_id IS NULL AND is_demo = false AND verwaist_seit IS NULL'
  ) as any[]
  if (altVerwaist.length > 0) {
    const { projekteRegeln } = await import('../lib/kontoloeschung')
    await projekteRegeln(db, altVerwaist.map(p => Number(p.id)), null)
  }

  // Global gibt es nur admin und user (Florian, 03.11.2026); Produktion,
  // Regie usw. gelten je Projekt. Ältere Konten trugen sie auch global.
  await db.run("UPDATE users SET role = 'user' WHERE role NOT IN ('admin', 'user')")

  // Fix roles: only first user keeps 'admin' - ausser dem Konto aus
  // ADMIN_EMAIL, das der Betreiber ausdruecklich als Admin festlegt
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase() || ''
  await db.run(`
    UPDATE users SET role = 'user'
    WHERE id != (SELECT MIN(id) FROM users) AND role = 'admin' AND LOWER(email) != ?
  `, [adminEmail])

  await ensureTestAdmin()

  await fremdschluesselIndizieren()

  if (adminEmail) {
    const r = await db.run("UPDATE users SET role = 'admin' WHERE LOWER(email) = ?", [adminEmail])
    if (!r.changes) console.warn(`[DB] ADMIN_EMAIL ${adminEmail} gehört zu keinem Konto - erst registrieren, dann neu starten.`)
  }

  console.log('[DB] PostgreSQL-Datenbank initialisiert')
}

// ─── Demo seed data ───────────────────────────────────────────────────────────
// Ohne ownerId: globales Seed beim ersten DB-Init (Bestandsverhalten).
// Mit ownerId: persönliches, löschbares Demo-Projekt für einen frischen Account.
export async function seedDemoData(ownerId?: number): Promise<number> {
  // Drehtage immer relativ zu heute, damit das Demo-Projekt "lebendig" wirkt:
  // Tag 1 gestern abgedreht, Tag 2/3 stehen bevor (Dashboard-Countdown greift).
  const d = (offset: number) => {
    const dt = new Date()
    dt.setDate(dt.getDate() + offset)
    // Deutsche Zeit, nicht UTC: sonst legt ein Seed um 01:00 nachts alle
    // Drehtage einen Tag zu frueh an.
    return heuteISO(dt)
  }
  // "30. Oktober" zu einem Datum aus d() - fuer Notizen, die einen Tag nennen.
  const tagMonat = (iso: string) => new Date(`${iso}T12:00:00Z`)
    .toLocaleDateString('de-DE', { day: 'numeric', month: 'long', timeZone: 'Europe/Berlin' })
  // Alles unten steht relativ zu den Drehtagen d(-1), d(6) und d(7). Bis zum
  // 24.10.2026 standen Postproduktion, VFX-Fristen und Versicherungen fest im
  // Juni und Juli 2026 - der Rohschnitt war vier Monate vor dem Dreh fertig,
  // und die Haftpflicht "fuer alle Drehtage" lief vor dem ersten ab.

  const projectResult = await db.run(`
    INSERT INTO projects (title, genre, format, length_minutes, status, director, producer, dop, production_company, shoot_start, shoot_end, owner_id, is_demo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, ['Sprachlos (Demo)', 'Drama', 'Kurzfilm', 15, 'Vorproduktion',
      'Sarah Müller', 'Thomas Bauer', 'Lisa Schneider', 'Bauer Film GmbH',
      d(-1), d(7), ownerId ?? null, true])
  const projectId = projectResult.id

  if (ownerId) {
    await db.run(
      'INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      [projectId, ownerId, 'admin']
    )
  }

  await db.run(
    'INSERT INTO project_settings (project_id, default_call_time, default_wrap_time) VALUES (?, ?, ?)',
    [projectId, 480, 1140]
  )

  // Locations
  const loc1 = await db.run(
    'INSERT INTO locations (project_id, name, address, city, zip, contact_name, contact_phone, power_available, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [projectId, 'Wohnküche Andi', 'Musterstraße 12', 'München', '80331', 'Andrea Huber', '089 1234567', 1, 'Ruhige Straße, gute Parkmöglichkeiten']
  )
  const loc2 = await db.run(
    'INSERT INTO locations (project_id, name, address, city, zip, contact_name, contact_phone, power_available, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [projectId, 'Stadtpark Englischer Garten', 'Englischer Garten 1', 'München', '80538', 'Stadtpark Verwaltung', '089 9876543', 0, 'Drehgenehmigung erforderlich']
  )
  const loc3 = await db.run(
    'INSERT INTO locations (project_id, name, address, city, zip, contact_name, contact_phone, power_available, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [projectId, 'Café Morgenrot', 'Leopoldstraße 45', 'München', '80802', 'Maria Vogel', '089 5556789', 1, 'Samstags geschlossen, Sonntags verfügbar']
  )
  const locId1 = loc1.id, locId2 = loc2.id, locId3 = loc3.id

  // Characters
  const char1 = await db.run(
    'INSERT INTO characters (project_id, name, description, age_range, gender, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
    [projectId, 'Andi', 'Introvertierter junger Mann, kämpft mit Kommunikation nach einem Trauma', '25-30', 'Männlich', 1]
  )
  const char2 = await db.run(
    'INSERT INTO characters (project_id, name, description, age_range, gender, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
    [projectId, 'Mia', 'Andis Nachbarin, einfühlsam und geduldig', '25-35', 'Weiblich', 2]
  )
  const charId1 = char1.id, charId2 = char2.id

  // Cast
  await db.run(
    'INSERT INTO "cast" (project_id, character_id, actor_name, email, phone, fee_per_day, contract_type) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [projectId, charId1, 'Felix Wagner', 'felix.wagner@demo.test', '0170 1234567', 50000, 'Tagesgage']
  )
  await db.run(
    'INSERT INTO "cast" (project_id, character_id, actor_name, email, phone, fee_per_day, contract_type) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [projectId, charId2, 'Anna Schmidt', 'anna.schmidt@demo.test', '0171 9876543', 50000, 'Tagesgage']
  )

  // Crew
  const crewData = [
    ['Sarah Müller', 'Regie', 'Regisseurin', 'sarah.mueller@demo.test', '0172 1111111', 0, 'Pauschal'],
    ['Thomas Bauer', 'Produktion', 'Produzent', 'thomas.bauer@demo.test', '0172 2222222', 0, 'Pauschal'],
    ['Lisa Schneider', 'Kamera', 'Director of Photography', 'lisa.schneider@demo.test', '0173 3333333', 80000, 'Tagesgage'],
    ['Markus Klein', 'Kamera', 'Kameraassistent', 'markus.klein@demo.test', '0174 4444444', 40000, 'Tagesgage'],
    ['Julia Braun', 'Ton', 'Tonmeisterin', 'julia.braun@demo.test', '0175 5555555', 50000, 'Tagesgage'],
    ['Peter Wolf', 'Maske', 'Maskenbild', 'peter.wolf@demo.test', '0176 6666666', 30000, 'Tagesgage'],
    ['Nina Fischer', 'Kostüm', 'Kostümbildnerin', 'nina.fischer@demo.test', '0177 7777777', 30000, 'Tagesgage'],
    ['Lars Weber', 'Aufnahmeleitung', 'Aufnahmeleiter', 'lars.weber@demo.test', '0178 8888888', 45000, 'Tagesgage'],
  ]
  for (let i = 0; i < crewData.length; i++) {
    const [name, dept, role, email, phone, fee, contract] = crewData[i]
    await db.run(
      'INSERT INTO crew (project_id, name, department, role, email, phone, fee_per_day, contract_type, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [projectId, name, dept, role, email, phone, fee, contract, i]
    )
  }

  // Scenes
  const scenesData: Array<[string, number, string, string, number, string, string, number, number]> = [
    ['1', 0, 'Andis Morgen', 'Andi sitzt allein am Frühstückstisch. Vor ihm liegt ein leeres Notizbuch.', locId1, 'INT', 'TAG', 12, 90],
    ['2', 1, 'Klingeln', 'Es klingelt. Andi erstarrt, rührt sich nicht. Das Klingeln wiederholt sich dreimal.', locId1, 'INT', 'TAG', 4, 30],
    ['3', 2, 'Mia vor der Tür', 'Mia steht im Flur, hält eine Pflanze. Sie lächelt, wartet.', locId1, 'INT', 'TAG', 8, 60],
    ['4', 3, 'Das erste Gespräch', 'Andi öffnet zögernd die Tür. Zwischen beiden liegt Schweigen.', locId1, 'INT', 'TAG', 16, 120],
    ['5', 4, 'Im Park', 'Andi und Mia sitzen auf einer Bank. Er schreibt, sie liest.', locId2, 'EXT', 'TAG', 20, 150],
    ['6', 5, 'Der Regen', 'Es beginnt zu regnen. Sie laufen Seite an Seite, ohne Worte.', locId2, 'EXT', 'TAG', 12, 90],
    ['7', 6, 'Café-Szene', 'Im Café. Mia bestellt für beide. Andi schreibt ihr einen Zettel.', locId3, 'INT', 'TAG', 16, 120],
    ['8', 7, 'Das Ende', 'Andi allein. Das Notizbuch. Er fängt an zu schreiben.', locId1, 'INT', 'NACHT', 8, 60],
  ]

  const sceneIds: number[] = []
  for (const [num, sort, title, desc, locId, intExt, dayNight, eighths, mins] of scenesData) {
    const res = await db.run(
      'INSERT INTO scenes (project_id, scene_number, sort_order, title, description, location_id, int_ext, day_night, eighths, estimated_minutes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [projectId, num, sort, title, desc, locId, intExt, dayNight, eighths, mins]
    )
    sceneIds.push(res.id)
  }

  // Scene characters
  const sceneCharAssignments: [number, number][] = [
    [sceneIds[0], charId1], [sceneIds[1], charId1], [sceneIds[2], charId2],
    [sceneIds[3], charId1], [sceneIds[3], charId2],
    [sceneIds[4], charId1], [sceneIds[4], charId2],
    [sceneIds[5], charId1], [sceneIds[5], charId2],
    [sceneIds[6], charId1], [sceneIds[6], charId2],
    [sceneIds[7], charId1],
  ]
  for (const [sceneId, charId] of sceneCharAssignments) {
    await db.run(
      'INSERT INTO scene_characters (scene_id, character_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
      [sceneId, charId]
    )
  }

  // Shoot days
  const day1 = await db.run(
    'INSERT INTO shoot_days (project_id, day_number, date, status, notes) VALUES (?, ?, ?, ?, ?)',
    [projectId, 1, d(-1), 'Geplant', 'Drehtag 1 - Innenaufnahmen Andis Wohnung']
  )
  const day2 = await db.run(
    'INSERT INTO shoot_days (project_id, day_number, date, status, notes) VALUES (?, ?, ?, ?, ?)',
    [projectId, 2, d(6), 'Geplant', 'Drehtag 2 - Außenaufnahmen Englischer Garten']
  )
  const day3 = await db.run(
    'INSERT INTO shoot_days (project_id, day_number, date, status, notes) VALUES (?, ?, ?, ?, ?)',
    [projectId, 3, d(7), 'Geplant', 'Drehtag 3 - Café und Schlussszene']
  )
  const dayId1 = day1.id, dayId2 = day2.id, dayId3 = day3.id

  const dayScenes: [number, number, number][] = [
    [dayId1, sceneIds[0], 0], [dayId1, sceneIds[1], 1], [dayId1, sceneIds[2], 2], [dayId1, sceneIds[3], 3],
    [dayId2, sceneIds[4], 0], [dayId2, sceneIds[5], 1],
    [dayId3, sceneIds[6], 0], [dayId3, sceneIds[7], 1],
  ]
  for (const [dayId, sceneId, sort] of dayScenes) {
    await db.run(
      'INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      [dayId, sceneId, sort]
    )
  }

  // Budget
  const budget = await db.run(
    'INSERT INTO budget_versions (project_id, name, status) VALUES (?, ?, ?)',
    [projectId, 'Kalkulation v1', 'Aktiv']
  )
  const budgetId = budget.id

  const budgetLines: Array<[string, string, string, string, number, number]> = [
    ['1000 - Stab', '1100', 'Regisseurin (Pauschal)', 'Pauschal', 1, 200000],
    ['1000 - Stab', '1200', 'Produzent (Pauschal)', 'Pauschal', 1, 150000],
    ['2000 - Kamera', '2100', 'Director of Photography', 'Tage', 3, 80000],
    ['2000 - Kamera', '2200', 'Kameraassistent', 'Tage', 3, 40000],
    ['2000 - Kamera', '2300', 'Kameramiete', 'Tage', 3, 50000],
    ['3000 - Ton', '3100', 'Tonmeisterin', 'Tage', 3, 50000],
    ['3000 - Ton', '3200', 'Tonequipment', 'Pauschal', 1, 30000],
    ['4000 - Maske/Kostüm', '4100', 'Maskenbild', 'Tage', 3, 30000],
    ['4000 - Maske/Kostüm', '4200', 'Kostümbild', 'Tage', 2, 30000],
    ['5000 - Darst.', '5100', 'Hauptdarsteller Andi', 'Tage', 3, 50000],
    ['5000 - Darst.', '5200', 'Hauptdarstellerin Mia', 'Tage', 3, 50000],
    ['6000 - Motiv', '6100', 'Location Café Morgenrot', 'Tage', 1, 50000],
    ['6000 - Motiv', '6200', 'Drehgenehmigung Englischer Garten', 'Pauschal', 1, 20000],
    ['7000 - Verwaltung', '7100', 'Aufnahmeleitung', 'Tage', 3, 45000],
    ['8000 - Sonst.', '8100', 'Catering (3 Drehtage)', 'Tage', 3, 20000],
    ['8000 - Sonst.', '8200', 'Transport/Fahrzeuge', 'Pauschal', 1, 30000],
    // 5 % von 17.850 EUR. Hier stand 373,75 EUR - das sind 2,09 % (24.10.2026).
    ['8000 - Sonst.', '8300', 'Reserve (5%)', 'Pauschal', 1, 89250],
  ]

  let totalBudget = 0
  for (let i = 0; i < budgetLines.length; i++) {
    const [category, code, description, unit, qty, unitPrice] = budgetLines[i]
    const total = qty * unitPrice
    totalBudget += total
    await db.run(
      'INSERT INTO budget_lines (budget_version_id, category, account_code, description, unit, quantity, unit_price_cents, total_cents, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [budgetId, category, code, description, unit, qty, unitPrice, total, i]
    )
  }
  await db.run('UPDATE budget_versions SET total_cents = ? WHERE id = ?', [totalBudget, budgetId])

  // Financing
  const financing = await db.run(
    'INSERT INTO financing_plan_versions (project_id, name) VALUES (?, ?)',
    [projectId, 'Finanzierungsplan v1']
  )
  const finId = financing.id

  const finEntries: Array<[string, string, number, number]> = [
    ['FilmFernsehFonds Bayern', 'Förderung', 800000, 1],
    ['Eigenmittel Bauer Film', 'Eigenmittel', 400000, 1],
    ['ZDF Kleines Fernsehspiel', 'Sender', 200000, 0],
    ['DFFF (Bundesförderung)', 'Förderung', 100000, 0],
  ]
  let totalFin = 0
  for (let i = 0; i < finEntries.length; i++) {
    const [source, type, amount, confirmed] = finEntries[i]
    totalFin += amount
    await db.run(
      'INSERT INTO financing_entries (financing_version_id, source, type, amount_cents, confirmed, sort_order, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [finId, source, type, amount, confirmed, i, confirmed ? 'zugesagt' : 'geplant']
    )
  }
  await db.run('UPDATE financing_plan_versions SET total_cents = ? WHERE id = ?', [totalFin, finId])

  // Equipment
  const equip = await db.run(
    'INSERT INTO equipment_lists (project_id, name, department, notes) VALUES (?, ?, ?, ?)',
    [projectId, 'Kamera-Equipment Drehtage', 'Kamera', 'Mietanfrage an Movietech München']
  )
  const equipId = equip.id

  const equipItems: Array<[string, number, string, number, number]> = [
    ['Sony FX3 Kamera-Body', 1, 'Movietech München', 15000, 3],
    ['Zeiss CP.3 Objektiv-Set 25/50/85mm', 1, 'Movietech München', 20000, 3],
    ['Sachtler Flowtech 75 Stativ', 1, 'Movietech München', 5000, 3],
    ['SmallRig Shoulder Rig', 1, 'Movietech München', 2000, 3],
    ['V-Mount Akkus (4x)', 4, 'Movietech München', 1500, 3],
    ['Atomos Shogun Recorder', 1, 'Movietech München', 3000, 3],
  ]
  for (let i = 0; i < equipItems.length; i++) {
    const [item, qty, supplier, rentPerDay, days] = equipItems[i]
    const total = rentPerDay * days
    await db.run(
      'INSERT INTO equipment_items (equipment_list_id, item, quantity, supplier, rental_per_day_cents, total_days, total_cents, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [equipId, item, qty, supplier, rentPerDay, days, total, i]
    )
  }

  // Calendar events
  const events = [
    ['Drehtag 1 - Wohnküche', d(-1), 'Drehtag', '#f59e0b', 'Innenaufnahmen Andis Wohnung'],
    ['Drehtag 2 - Englischer Garten', d(6), 'Drehtag', '#f59e0b', 'Außenaufnahmen im Park'],
    ['Drehtag 3 - Café & Schluss', d(7), 'Drehtag', '#f59e0b', 'Café-Szene und Schlussszene'],
    ['Casting-Termin', d(-22), 'Casting', '#3b82f6', 'Casting für Nebenrollen'],
    ['Locationscout Englischer Garten', d(-15), 'Locationscout', '#10b981', 'Mit Lisa und Lars'],
    ['Produktionsbesprechung', d(-8), 'Meeting', '#8b5cf6', 'Finales Meeting vor Produktion'],
  ]
  for (const [title, date, type, color, notes] of events) {
    await db.run(
      'INSERT INTO project_events (project_id, title, start_date, type, color, notes) VALUES (?, ?, ?, ?, ?, ?)',
      [projectId, title, date, type, color, notes]
    )
  }

  // Shots (Shotlist)
  const shotsData: Array<[number, string, string, string, string, number, string, number]> = [
    [sceneIds[0], 'E1', 'Totale', 'Statisch', '35mm', 0, 'Andi allein am Tisch, Fenster im Hintergrund', 8],
    [sceneIds[0], 'E2', 'Nahe', 'Statisch', '85mm', 1, 'Close auf leeres Notizbuch', 4],
    [sceneIds[0], 'E3', 'Groß', 'Statisch', '85mm', 2, 'Andis Gesicht - leerer Blick', 5],
    [sceneIds[3], 'E1', 'Halbnahe', 'Statisch', '50mm', 0, 'Andi öffnet die Tür', 6],
    [sceneIds[3], 'E2', 'Schuss-Gegenschuss', 'Statisch', '85mm', 1, 'Blick von Mia auf Andi', 5],
    [sceneIds[3], 'E3', 'Schuss-Gegenschuss', 'Statisch', '85mm', 2, 'Blick von Andi auf Mia', 5],
    [sceneIds[4], 'E1', 'Totale', 'Dolly', '35mm', 0, 'Weite Parklandschaft, Bank in Mitte', 10],
    [sceneIds[4], 'E2', 'Halbnahe', 'Statisch', '50mm', 1, 'Beide auf der Bank', 8],
    [sceneIds[6], 'E1', 'Totale', 'Statisch', '35mm', 0, 'Café-Überblick', 6],
    [sceneIds[6], 'E2', 'Nahe', 'Statisch', '85mm', 1, 'Mia bestellt', 5],
    [sceneIds[6], 'E3', 'Insert', 'Statisch', '85mm', 2, 'Andis Zettel in Großaufnahme', 4],
  ]
  for (const [sceneId, shotNum, size, movement, lens, sort, desc, dur] of shotsData) {
    await db.run(
      'INSERT INTO shots (project_id, scene_id, shot_number, size, movement, lens_mm, sort_order, description, duration_seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [projectId, sceneId, shotNum, size, movement, parseInt(lens), sort, desc, dur]
    )
  }

  // Call sheet for Day 1
  const cs1 = await db.run(
    'INSERT INTO call_sheets (shoot_day_id, general_call, shooting_call, location_id, weather_forecast, sunrise, sunset, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [dayId1, 420, 480, locId1, 'Sonnig, 18°C', '05:30', '21:00', 'Bitte pünktlich erscheinen. Parkplätze in der Nebenstraße.']
  )
  const castRows = await db.all('SELECT id FROM "cast" WHERE project_id = ? ORDER BY id ASC', [projectId])
  const crewRows = await db.all('SELECT id FROM crew WHERE project_id = ? ORDER BY id ASC', [projectId])
  const csEntries: Array<[string, number, number, string]> = [
    ['cast',  castRows[0]?.id, 420, 'Maske um 07:00'],
    ['cast',  castRows[1]?.id, 450, 'Maske um 07:30'],
    ['crew',  crewRows[0]?.id, 420, ''],
    ['crew',  crewRows[1]?.id, 420, ''],
    // Die Call-Zeit ist die Zeit der Notiz: Wer ab 06:00 aufbaut, steht um
    // 06:00 auf der Dispo, nicht um 07:00. Die Aufnahmeleitung kommt zuerst.
    ['crew',  crewRows[2]?.id, 360, 'Equipment-Aufbau ab 06:00'],
    ['crew',  crewRows[4]?.id, 390, 'Ton-Setup ab 06:30'],
    ['crew',  crewRows[7]?.id, 345, 'Einlass koordinieren'],
  ]
  for (let i = 0; i < csEntries.length; i++) {
    const [type, personId, callTime, notes] = csEntries[i]
    if (!personId) continue
    await db.run(
      'INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time, notes, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
      [cs1.id, type, personId, callTime, notes, i]
    )
  }

  // Daily report for Day 1 (completed)
  await db.run('UPDATE shoot_days SET status = ? WHERE id = ?', ['Abgedreht', dayId1])
  await db.run(
    `INSERT INTO daily_reports (shoot_day_id, call_time, first_shot, lunch_in, lunch_out, wrap, pages_shot, total_setups, camera_rolls, sound_rolls, production_notes, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [dayId1, 420, 495, 750, 810, 1110,
     2, 12, 2, 2,
     'Sehr produktiver Drehtag. Szenen 1-4 komplett abgedreht. Felix Wagner hat hervorragende Arbeit geleistet.',
     'Parkplätze waren knapp - für Tag 2 Alternativparkplatz organisieren.']
  )

  // Screenplay blocks (Drehbuch-Editor)
  const blocksByScene: Array<[number, string, string]>[] = [
    [ // Szene 1
      [sceneIds[0], 'scene_heading', 'INNEN. ANDIS WOHNKÜCHE - TAG'],
      [sceneIds[0], 'action', 'Die Küche ist klein und ordentlich. Morgenlicht fällt durchs Fenster. ANDI (28) sitzt reglos am Tisch. Vor ihm: eine Tasse Kaffee, die längst kalt ist. Ein leeres Notizbuch.'],
      [sceneIds[0], 'action', 'Er starrt auf das Notizbuch. Seine Hand liegt daneben, rührt sich nicht.'],
    ],
    [ // Szene 4
      [sceneIds[3], 'scene_heading', 'INNEN. ANDIS WOHNUNGSTÜR - TAG'],
      [sceneIds[3], 'action', 'Die Tür öffnet sich einen Spalt. Andi schaut durch den Spalt. MIA (30) steht im Treppenhaus, hält eine kleine Pflanze.'],
      [sceneIds[3], 'character', 'MIA'],
      [sceneIds[3], 'dialogue', 'Ich dachte, vielleicht... wäre das etwas für dich. Eine Pflanze. Die braucht nicht viel.'],
      [sceneIds[3], 'action', 'Andi sagt nichts. Schaut auf die Pflanze.'],
    ],
    [ // Szene 5
      [sceneIds[4], 'scene_heading', 'AUSSEN. ENGLISCHER GARTEN, BANK - TAG'],
      [sceneIds[4], 'action', 'Eine Bank am Teich. Andi schreibt in sein Notizbuch. Mia sitzt daneben, liest ein Buch. Keine Worte nötig.'],
      [sceneIds[4], 'action', 'Er dreht das Notizbuch, zeigt ihr eine Zeichnung. Sie lächelt.'],
    ],
  ]
  let blockSort = 0
  for (const sceneBlocks of blocksByScene) {
    blockSort = 0
    for (const [sceneId, blockType, content] of sceneBlocks) {
      await db.run(
        'INSERT INTO screenplay_blocks (project_id, scene_id, block_type, content, sort_order) VALUES (?, ?, ?, ?, ?)',
        [projectId, sceneId, blockType, content, blockSort++]
      )
    }
  }

  // Sticky notes (Pinboard) - schema: content, color, position_x, position_y (no title)
  const stickyData = [
    ['Englischer Garten Genehmigung noch ausstehend! Lars kümmert sich darum.', '#f59e0b', 0, 0],
    ['Vegane Option für Anna Schmidt (Hauptdarstellerin) nicht vergessen!', '#3b82f6', 220, 0],
    ['Sony FX3 Reservierung bestätigt von Movietech München.', '#10b981', 0, 220],
    ['Café Morgenrot: Sonntag 9-17 Uhr verfügbar. Kontakt: Maria Vogel 089 5556789', '#8b5cf6', 220, 220],
  ]
  for (const [content, color, posX, posY] of stickyData) {
    await db.run(
      'INSERT INTO sticky_notes (project_id, content, color, position_x, position_y) VALUES (?, ?, ?, ?, ?)',
      [projectId, content, color, posX, posY]
    )
  }

  // VFX shots - schema columns: shot_number, description, vfx_type, status, artist, deadline, complexity, notes
  const vfxShots = [
    ['VFX-001', sceneIds[5], 'Regen wird digital hinzugefügt', 'Compositing', 'Offen', '', d(30), 'Mittel', ''],
    ['VFX-002', sceneIds[0], 'Außenblick durchs Fenster - digitale Erweiterung', 'Matte Painting', 'Offen', '', d(44), 'Niedrig', ''],
  ]
  for (const [shotNum, sceneId, desc, vfxType, status, artist, deadline, complexity, notesTxt] of vfxShots) {
    await db.run(
      'INSERT INTO vfx_shots (project_id, scene_id, shot_number, description, vfx_type, status, artist, deadline, complexity, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [projectId, sceneId, shotNum, desc, vfxType, status, artist, deadline, complexity, notesTxt]
    )
  }

  // Post-production phases - schema column is "phase" not "name"
  const postPhases = [
    ['Rohschnitt', d(8), d(28), 'Maria Sommer', 'Ausstehend', 'Offline-Schnitt mit DaVinci Resolve'],
    ['Feinschnitt', d(29), d(36), 'Ben Richter', 'Ausstehend', 'Online-Grading nach Schnittabnahme'],
    ['Tonmischung', d(29), d(38), 'Julia Braun', 'Ausstehend', 'Atmos-Mix im Tonstudio München'],
    ['Farbkorrektur', d(19), d(40), 'VFX-Studio Berlin', 'Ausstehend', 'Regen und Matte Painting'],
    ['Abnahme', d(43), d(46), 'Thomas Bauer', 'Ausstehend', 'DCP + Web-Versionen'],
  ]
  for (let i = 0; i < postPhases.length; i++) {
    const [phase, start, end, responsible, status, notesTxt] = postPhases[i]
    await db.run(
      'INSERT INTO post_phases (project_id, phase, start_date, end_date, responsible, status, notes, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [projectId, phase, start, end, responsible, status, notesTxt, i]
    )
  }

  // Music cues - duration_seconds is INTEGER, no sort_order column
  const musicCues = [
    ['Andis Morgen', 'Erik Satie', 'Satie Estate', 'Original', 'Unterlegt', 135, 'GEMA-pflichtig - Lizenz klären'],
    ['Parkszene', '', '', 'Original', 'Atmo', 220, 'Nur Umgebungsgeräusche, keine Musik'],
    ['Abspann', 'Ben Richter', 'Eigenkomposition', 'Original', 'Unterlegt', 90, 'Auftragskomposition'],
  ]
  for (const [title, composer, publisher, cueType, usageType, durSec, notesTxt] of musicCues) {
    await db.run(
      'INSERT INTO music_cues (project_id, title, composer, publisher, cue_type, usage_type, duration_seconds, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [projectId, title, composer, publisher, cueType, usageType, durSec, notesTxt]
    )
  }

  // Insurances
  const insurances = [
    ['Filmversicherung', 'Allianz Film & Entertainment', 'FV-2026-48291', 500000000, 180000, d(-30), d(60), 'All-Risk Deckung inkl. Produktionsabbruch'],
    ['Haftpflicht', 'HDI Gerling', 'HP-2026-77412', 1000000000, 90000, d(-3), d(10), 'Für alle Drehtage. Kopie beim AL.'],
    ['Equipmentversicherung', 'Ergo', 'EQ-2026-33901', 200000000, 45000, d(-2), d(8), 'Mietequipment Movietech abgedeckt'],
  ]
  for (let i = 0; i < insurances.length; i++) {
    const [type, provider, policy, coverage, premium, start, end, notesTxt] = insurances[i]
    await db.run(
      'INSERT INTO insurances (project_id, ins_type, provider, policy_number, coverage_amount_cents, premium_cents, start_date, end_date, notes, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [projectId, type, provider, policy, coverage, premium, start, end, notesTxt, i]
    )
  }

  // Vehicles - schema: name, license_plate, type, capacity, driver_name, driver_phone, notes
  const vehicles = [
    ['Produktionsbus', 'M-BP-2026', 'Transporter', 9, 'Lars Weber', '0178 8888888', 'Equipment-Transport, Mietwagen Sixt'],
    ['Regiefahrzeug', 'M-RG-445', 'PKW', 5, 'Sarah Müller', '0172 1111111', 'Privatwagen Regie'],
    ['Catering-Fahrzeug', 'M-CT-889', 'Transporter', 3, 'Catering Service', '', 'Kommt mit eigenem Fahrzeug'],
  ]
  for (const [name, plate, type, capacity, driverName, driverPhone, notesTxt] of vehicles) {
    await db.run(
      'INSERT INTO vehicles (project_id, name, license_plate, type, capacity, driver_name, driver_phone, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [projectId, name, plate, type, capacity, driverName, driverPhone, notesTxt]
    )
  }

  // Extras - schema: name, phone, email, tariff_group, notes
  const extras = [
    ['Thomas Meier', '0160 1112233', 'thomas.meier@demo.test', 'Standard', `Café-Gast, ${tagMonat(d(7))}`],
    ['Sabine Koch', '0161 4445566', 'sabine.k@demo.test', 'Standard', `Café-Gast, ${tagMonat(d(7))}`],
    ['Rainer Schmid', '0162 7778899', 'r.schmid@demo.test', 'Standard', `Parkbesucher, ${tagMonat(d(6))}`],
    ['Petra Lange', '0163 0001122', 'p.lange@demo.test', 'Standard', `Parkbesucherin, ${tagMonat(d(6))}`],
  ]
  // Jeder Komparse steht in der Dispo seines Drehtags (Café Tag 3, Park
  // Tag 2) - dort lesen Vertrag, Verpflegung, Check-in und das Dispo-PDF.
  // Später geladen: lib/dispo braucht diese Datei selbst.
  const { dispoFuerDrehtag } = await import('../lib/dispo')
  const komparsenTag = [dayId3, dayId3, dayId2, dayId2]
  for (const [i, [name, phone, email, tariff, notesTxt]] of extras.entries()) {
    const extra = await db.run(
      'INSERT INTO extras (project_id, name, phone, email, tariff_group, notes) VALUES (?, ?, ?, ?, ?, ?)',
      [projectId, name, phone, email, tariff, notesTxt]
    )
    const dispo = await dispoFuerDrehtag(komparsenTag[i])
    if (!dispo) continue
    await db.run(
      "INSERT INTO call_sheet_entries (call_sheet_id, person_type, person_id, call_time, sort_order) VALUES (?, 'extra', ?, ?, 1000 + ?)",
      [dispo.id, extra.id, dispo.general_call, i]
    )
  }

  // Camera presets - schema: name, camera, lenses, notes
  const presets = [
    ['Standard Dialog', 'Sony FX3', '50mm T2.8', 'A-Kamera Dialog-Einstellungen, ISO 800'],
    ['Totale Außen', 'Sony FX3', '35mm T4', 'Standard für Außentotalen, ISO 400'],
    ['Close-Up Emotion', 'Sony FX3', '85mm T2', 'Intensive Nahaufnahmen, flache Schärfe, ISO 1600'],
  ]
  for (const [name, camera, lenses, notesTxt] of presets) {
    await db.run(
      'INSERT INTO camera_presets (project_id, name, camera, lenses, notes) VALUES (?, ?, ?, ?, ?)',
      [projectId, name, camera, lenses, notesTxt]
    )
  }

  console.log(`[DB] Demo-Daten "Sprachlos" eingefügt${ownerId ? ` (Owner ${ownerId})` : ''}.`)
  return projectId
}
