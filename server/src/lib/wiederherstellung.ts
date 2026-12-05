import { db } from '../db'
import { zustaendigeVerknuepfen } from './zustaendige'

/**
 * Eine Sicherung zurückspielen.
 *
 * Die Sicherung nimmt seit dem 23.09.2026 ALLE Tabellen mit, die ein
 * `project_id` tragen - der Import kannte aber weiterhin nur 25 Tabellen von
 * Hand. Gemessen am 26.09.2026 an einem Langfilm: 300 Drehbuchblöcke in der
 * Datei, 0 nach dem Zurückspielen. Der gesamte Drehbuchtext war weg, dazu
 * Tagesberichte, Arbeitszeiten, Ausgaben, Versicherungen, Musikliste, VFX,
 * Anschlussnotizen, Moodboard, Grundrisse und die komplette Creator-Seite.
 *
 * Eine Sicherung, die sich nicht vollständig zurückspielen lässt, ist keine
 * Sicherung. Deshalb läuft der Import jetzt über das Schema statt über eine
 * Liste: was in der Datei steht und in der Datenbank eine Tabelle hat, kommt
 * zurück.
 */

/**
 * Spalten, die auf eine andere Tabelle zeigen.
 *
 * Bewusst eine Liste und keine Regel "alles auf _id": `youtube_video_id` und
 * `channel_id` sind Kennungen von YouTube, keine Fremdschlüssel. Eine Regel
 * hätte sie umgeschrieben und die Videos vom Kanal getrennt.
 */
const FREMDSCHLUESSEL: Record<string, string> = {
  location_id: 'locations',
  character_id: 'characters',
  cast_id: 'cast',
  crew_id: 'crew',
  scene_id: 'scenes',
  shoot_day_id: 'shoot_days',
  call_sheet_id: 'call_sheets',
  daily_report_id: 'daily_reports',
  budget_version_id: 'budget_versions',
  budget_line_id: 'budget_lines',
  financing_version_id: 'financing_plan_versions',
  equipment_list_id: 'equipment_lists',
  equipment_item_id: 'equipment_items',
  shot_id: 'shots',
  // Drehbuch-Fassungen (AP A3): Blöcke und Szenenstände zeigen auf ihre Fassung
  revision_id: 'script_revisions',
  camera_report_id: 'camera_reports',
  video_id: 'creator_videos',
  floorplan_id: 'floorplans',
  // Am 25.10.2026 ergänzt - vorher kamen diese Verweise unverändert mit und
  // zeigten in der Kopie auf Zeilen des alten Projekts.
  template_id: 'contract_templates',
  group_id: 'email_groups',
  cut_id: 'cuts',
  accommodation_id: 'accommodations',
  // Regionaleffekt (AP E3): Anteile der Budgetzeilen und Geldgeber zeigen auf ihre Region
  region_id: 'regions',
  // Motiv und Sets (AP C3): Szene zeigt auf ihr Set, Genehmigung auf ihre Datei
  set_id: 'location_sets',
  file_id: 'project_files',
  // Units (AP C2): Drehtag und Stabmitglied zeigen auf ihre Unit
  unit_id: 'units',
  // Fahrdispo (AP E7): Fahrt mit Fahrzeug und Fahrer, Mitfahrende als Dispo-Einträge
  ride_id: 'call_sheet_rides',
  entry_id: 'call_sheet_entries',
  vehicle_id: 'vehicles',
  driver_crew_id: 'crew',
  // Teilnehmer eines Termins und Sperrtage aus einem Termin (AP D6). Gemessen
  // am 29.11.2026: Ohne diese Zeile standen die Teilnehmer einer Probe in der
  // Kopie ohne Termin.
  event_id: 'project_events',
  // Casting, Reise und Abnahme (Fund 361): Kindtabellen, die bis zum 30.11.2026
  // gar nicht in der Sicherung standen
  request_id: 'casting_requests',
  role_id: 'casting_request_roles',
  taken_cast_id: 'cast',
  trip_id: 'trips',
  review_id: 'reviews',
  // Zuständige einer Aufgabe (Aufgaben-Plan AU1): die Person der Kopie
  assignee_crew_id: 'crew',
}

/**
 * Dieselbe Spalte, anderes Ziel: `entry_id` ist in der Fahrdispo ein Eintrag
 * der Dispo, an einer Rate ein Geldgeber (AP B2). Ohne diese Ausnahme ließe
 * der Import jede Rate als "nicht auflösbar" aus - oder hängte sie an den
 * Geldgeber mit der Nummer eines Dispo-Eintrags.
 */
const ABWEICHEND: Record<string, Record<string, string>> = {
  financing_installments: { entry_id: 'financing_entries' },
}

/** Worauf eine Spalte dieser Tabelle zeigt. */
export function zielVon(tabelle: string, spalte: string): string | undefined {
  return ABWEICHEND[tabelle]?.[spalte] ?? FREMDSCHLUESSEL[spalte]
}

/**
 * Spalten, die Adressen auf Dateien der Ablage tragen (lib/dateien.ts):
 * eine Adresse oder eine JSON-Liste davon. Beim Zurückspielen zeigen sie auf
 * die mitkopierten Dateien, sonst auf die des alten Projekts.
 */
const DATEI_ADRESSEN: Record<string, Record<string, 'eine' | 'liste'>> = {
  floorplans: { image_url: 'eine' },
  shots: { storyboard_url: 'eine' },
  locations: { photos: 'liste' },
}

/**
 * `person_type` entscheidet, worauf `person_id` zeigt. Komparsen stehen seit
 * dem 26.10.2026 in Dispo, Zeiten und Verpflegung (lib/person.ts) - ohne
 * diesen Eintrag zeigte ihr Dispo-Eintrag in der Kopie auf die alte Kennung.
 */
const PERSONEN: Record<string, string> = { cast: 'cast', crew: 'crew', extra: 'extras' }

/** `entity_type` entscheidet, worauf `entity_id` zeigt. */
const ENTITAETEN: Record<string, string> = {
  scene: 'scenes', shoot_day: 'shoot_days', location: 'locations',
  shot: 'shots', cast: 'cast', crew: 'crew',
}

/**
 * Tabellen, die bewusst NICHT mitkommen.
 *
 * Zugangsdaten und Verläufe gehören dem alten Projekt, nicht der Kopie: wer
 * eine Sicherung zurückspielt, soll keine fremden Einladungen, Gastlinks
 * oder YouTube-Zugänge erben. Das Protokoll beschreibt Ereignisse, die in der
 * Kopie nie stattgefunden haben.
 */
const NICHT_IMPORTIEREN = new Set([
  'projects',                  // wird vom Aufrufer selbst angelegt
  'project_members',           // Mitglieder sind Sache des neuen Eigentümers
  'project_invites', 'guest_tokens', 'push_subscriptions',
  'password_reset_tokens', 'feedback',
  'audit_log', 'email_log',
  // Der Schnappschuss ist ein JSON-Abzug des alten Drehplans mit dessen
  // Kennungen. Zurueckgespielt würde er auf Szenen zeigen, die es in der
  // Kopie nicht gibt - eine Wiederherstellung, die den Plan zerstoert, wäre
  // schlimmer als eine fehlende Fassung.
  'drehplan_versions',
  'creator_youtube_accounts', 'creator_youtube_ignored',
  // Postausgang und Papierkorb gehören dem alten Projekt wie das Mail-Protokoll.
  // Eine wartende Mail aus der Sicherung ginge aus der Kopie ein zweites Mal raus.
  'email_outbox', 'email_attachments', 'deleted_items',
  // Rechnungen gehören der Firma, nicht dem Projekt, und tragen eine
  // fortlaufende Nummer. Zurückgespielt wären es Doppel derselben Rechnung -
  // gemessen am 25.10.2026 brach das Zurückspielen des Demo-Projekts daran
  // mit 500 ab.
  'invoices',
])

/**
 * Verweise in eine Firma: Adressbuch, Auftraggeber, Agenturen, die Firma
 * selbst. Das neue Projekt gehört keiner Firma, also zeigen sie ins Leere -
 * oder, aus einer bearbeiteten Datei, in eine fremde Firma. Sie werden leer.
 */
const FIRMENBEZUG = new Set(['company_id', 'client_id', 'contact_id', 'agency_id'])

/**
 * Spalten, die Kennungen als JSON-Liste tragen statt als Fremdschlüssel.
 *
 * `daily_reports.scenes_completed` ist Text: ["12","13"]. Ohne Umschreiben
 * zeigt die Kopie auf Szenen des Originals - die Zeitanalyse rechnete dann
 * mit fremden Nummern. Gemessen am 26.09.2026 an der Kopie von Projekt 1.
 */
const JSON_KENNUNGEN: Record<string, Record<string, string>> = {
  daily_reports: { scenes_completed: 'scenes', scenes_partial: 'scenes' },
  scheduling_suggestions: { scene_ids: 'scenes' },
  // Der festgehaltene Plan eines Tages (AP DA2)
  shoot_day_plan: { scene_ids: 'scenes' },
}

/** Spalten, die nie übernommen werden. */
const NICHT_UEBERNEHMEN = new Set(['id', 'created_at', 'updated_at'])

/** Alles, was nach einem Geheimnis aussieht, bleibt draußen - auch aus der Sicherung (routes/backup.ts). */
export function istGeheimnis(spalte: string): boolean {
  return /token|password|secret/i.test(spalte)
}

type Spalte = { name: string; pflicht: boolean }

async function schemaLesen(): Promise<Map<string, Spalte[]>> {
  const zeilen = await db.all(
    `SELECT table_name, column_name, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public'
     ORDER BY table_name, ordinal_position`
  ) as Array<{ table_name: string; column_name: string; is_nullable: string; column_default: string | null }>

  const schema = new Map<string, Spalte[]>()
  for (const z of zeilen) {
    const liste = schema.get(z.table_name) ?? []
    liste.push({
      name: z.column_name,
      // Eine Spalte mit Vorgabewert ist nicht wirklich Pflicht - sie füllt
      // sich selbst.
      pflicht: z.is_nullable === 'NO' && z.column_default === null,
    })
    schema.set(z.table_name, liste)
  }
  return schema
}

/**
 * Eltern vor Kindern. Die Reihenfolge ergibt sich aus den Fremdschlüsseln
 * selbst, damit eine neue Tabelle nicht von Hand einsortiert werden muss.
 */
function reihenfolge(tabellen: string[], schema: Map<string, Spalte[]>): string[] {
  const offen = new Set(tabellen)
  const fertig: string[] = []
  const erledigt = new Set<string>()

  const haengtAn = (tabelle: string): string[] => {
    const spalten = schema.get(tabelle) ?? []
    const ziele = new Set<string>()
    for (const s of spalten) {
      const ziel = zielVon(tabelle, s.name)
      if (ziel && ziel !== tabelle && offen.has(ziel)) ziele.add(ziel)
      if (s.name === 'person_id') for (const t of Object.values(PERSONEN)) if (offen.has(t)) ziele.add(t)
      if (s.name === 'entity_id') for (const t of Object.values(ENTITAETEN)) if (offen.has(t)) ziele.add(t)
      // Drehtag-Verteiler: die Kennung steht als Text in parameter
      if (tabelle === 'email_groups' && s.name === 'parameter' && offen.has('shoot_days')) ziele.add('shoot_days')
    }
    return [...ziele]
  }

  // Einfache Tiefensuche. Ein Kreis (zwei Tabellen, die sich gegenseitig
  // brauchen) wird abgebrochen statt zu hängen - dann fehlt eine Zuordnung,
  // aber der Import läuft durch.
  const besuche = (tabelle: string, pfad: Set<string>) => {
    if (erledigt.has(tabelle) || pfad.has(tabelle)) return
    pfad.add(tabelle)
    for (const eltern of haengtAn(tabelle)) besuche(eltern, pfad)
    pfad.delete(tabelle)
    if (!erledigt.has(tabelle)) { erledigt.add(tabelle); fertig.push(tabelle) }
  }

  for (const t of tabellen) besuche(t, new Set())
  return fertig
}

/**
 * Eine JSON-Liste von Kennungen auf die neuen Kennungen umschreiben. Was sich
 * nicht auflösen lässt, fällt heraus: eine Nummer, die auf nichts zeigt, ist
 * schlimmer als eine fehlende.
 */
function kennungslisteUmschreiben(
  wert: unknown, ziel: string, abbilden: (tabelle: string, alt: unknown) => number | null,
): string {
  let liste: unknown[]
  try {
    liste = JSON.parse(String(wert ?? '[]'))
  } catch {
    return '[]'
  }
  if (!Array.isArray(liste)) return '[]'
  const neu = liste.map(x => abbilden(ziel, x)).filter((x): x is number => x !== null)
  return JSON.stringify(neu)
}

export type Bericht = {
  /** Wie viele Zeilen je Tabelle angelegt wurden. */
  uebernommen: Record<string, number>
  /** Zeilen, deren Bezug nicht aufzulösen war - mit Grund. */
  ausgelassen: Array<{ tabelle: string; grund: string; anzahl: number }>
}

/**
 * Spielt den Inhalt einer Sicherung in ein bereits angelegtes Projekt.
 *
 * @param daten      Tabellenname -> Zeilen, so wie die Sicherung sie enthält
 * @param projektId  das neue, leere Projekt
 * @param nutzerId   wer importiert - ersetzt Verweise auf nicht mehr
 *                   vorhandene Konten
 */
export async function importiereInhalt(
  daten: Record<string, unknown[]>, projektId: number, nutzerId: number,
): Promise<Bericht> {
  const schema = await schemaLesen()

  const vorhandeneNutzer = new Set(
    ((await db.all('SELECT id FROM users')) as Array<{ id: number }>).map(u => Number(u.id))
  )

  const tabellen = Object.keys(daten).filter(t =>
    Array.isArray(daten[t]) && (daten[t] as unknown[]).length > 0
    && schema.has(t) && !NICHT_IMPORTIEREN.has(t)
  )

  const karten = new Map<string, Map<number, number>>()
  const nachtrag: Array<{ tabelle: string; id: number; name: string; art: 'eine' | 'liste'; wert: unknown }> = []
  const uebernommen: Record<string, number> = {}
  const ausgelassenZaehler = new Map<string, number>()

  const abbilden = (tabelle: string, alteId: unknown): number | null => {
    if (alteId === null || alteId === undefined) return null
    return karten.get(tabelle)?.get(Number(alteId)) ?? null
  }

  for (const tabelle of reihenfolge(tabellen, schema)) {
    const spalten = schema.get(tabelle)!
    const namen = spalten.map(s => s.name)
    const karte = new Map<number, number>()
    let anzahl = 0

    for (const roh of daten[tabelle] as Record<string, unknown>[]) {
      if (!roh || typeof roh !== 'object') continue

      const einfuegen: Record<string, unknown> = {}
      let ueberspringen: string | null = null
      const spaeter: Array<{ name: string; art: 'eine' | 'liste'; wert: unknown }> = []

      for (const spalte of spalten) {
        const name = spalte.name
        if (NICHT_UEBERNEHMEN.has(name) || istGeheimnis(name)) continue

        if (name === 'project_id') { einfuegen[name] = projektId; continue }

        if (FIRMENBEZUG.has(name)) {
          if (spalte.pflicht && roh[name] !== null && roh[name] !== undefined) {
            ueberspringen = `${name} gehört zu einer Firma`
            break
          }
          einfuegen[name] = null
          continue
        }

        // Verweise auf Konten: das ursprüngliche behalten, solange es das
        // Konto noch gibt - sonst gehört die Zeile dem Importierenden.
        if (name === 'user_id' || name === 'created_by' || name === 'owner_id') {
          const alt = Number(roh[name])
          einfuegen[name] = vorhandeneNutzer.has(alt) ? alt : (spalte.pflicht ? nutzerId : null)
          continue
        }

        // Ein Konto als Zuständige einer Aufgabe (AU1) muss Mitglied sein. In
        // der Kopie ist das nur, wer importiert - jedes andere Konto wird leer,
        // der Name bleibt als Text in `assignee`.
        if (name === 'assignee_user_id') {
          einfuegen[name] = Number(roh[name]) === nutzerId ? nutzerId : null
          continue
        }

        // Ein Drehtag-Verteiler trägt die Drehtag-Kennung als Text.
        if (tabelle === 'email_groups' && name === 'parameter' && roh['rule'] === 'drehtag') {
          einfuegen[name] = String(abbilden('shoot_days', roh[name]) ?? '')
          continue
        }

        // Adressen auf Dateien: erst leer einfügen, am Ende umschreiben (siehe
        // unten) - die Dateien hängen ihrerseits an Einstellungen und Motiven,
        // eine feste Reihenfolge gibt es also nicht.
        const adressArt = DATEI_ADRESSEN[tabelle]?.[name]
        if (adressArt) {
          einfuegen[name] = adressArt === 'eine' ? '' : '[]'
          if (roh[name] !== null && roh[name] !== undefined && roh[name] !== '') {
            spaeter.push({ name, art: adressArt, wert: roh[name] })
          }
          continue
        }

        let ziel = zielVon(tabelle, name)
        if (name === 'person_id') ziel = PERSONEN[String(roh['person_type'] ?? '')]
        if (name === 'entity_id') ziel = ENTITAETEN[String(roh['entity_type'] ?? '')]

        if (ziel) {
          const neu = abbilden(ziel, roh[name])
          if (neu === null && roh[name] !== null && roh[name] !== undefined && spalte.pflicht) {
            // Ein Pflichtbezug, den es nicht mehr gibt: die Zeile hätte keinen
            // Sinn und würde an der Datenbank scheitern.
            ueberspringen = `${name} nicht auflösbar`
            break
          }
          einfuegen[name] = neu
          continue
        }

        const jsonZiel = JSON_KENNUNGEN[tabelle]?.[name]
        if (jsonZiel) {
          einfuegen[name] = kennungslisteUmschreiben(roh[name], jsonZiel, abbilden)
          continue
        }

        // Binärinhalt (Dateien der Ablage) steht in der Sicherung als JSON-Form
        // eines Buffers. Gemessen am 25.10.2026: Zurückgespielt wurde genau
        // dieser Text - aus einem PDF wurde '{"type":"Buffer","data":[...]}'.
        const wert = roh[name] as any
        if (wert && typeof wert === 'object' && wert.type === 'Buffer' && Array.isArray(wert.data)) {
          einfuegen[name] = Buffer.from(wert.data)
          continue
        }

        if (name in roh) einfuegen[name] = roh[name]
      }

      if (ueberspringen) {
        const schluessel = `${tabelle}|${ueberspringen}`
        ausgelassenZaehler.set(schluessel, (ausgelassenZaehler.get(schluessel) ?? 0) + 1)
        continue
      }

      const felder = Object.keys(einfuegen)
      if (felder.length === 0) continue

      const platzhalter = felder.map(() => '?').join(', ')
      const ergebnis = await db.run(
        `INSERT INTO ${tabelle} (${felder.join(', ')}) VALUES (${platzhalter})`,
        felder.map(f => einfuegen[f])
      )
      anzahl++
      if (namen.includes('id') && roh['id'] !== undefined && ergebnis.id) {
        karte.set(Number(roh['id']), Number(ergebnis.id))
      }
      for (const a of spaeter) if (ergebnis.id) nachtrag.push({ tabelle, id: Number(ergebnis.id), ...a })
    }

    karten.set(tabelle, karte)
    if (anzahl > 0) uebernommen[tabelle] = anzahl
  }

  // Adressen auf Dateien der Ablage auf die mitkopierten Dateien umschreiben.
  // Gemessen am 25.10.2026 zeigten Set-Plan-Bild, Storyboard und Motivfotos
  // der Kopie auf die Dateien des alten Projekts. Was sich nicht abbilden
  // lässt, fällt weg - eine Adresse ins alte Projekt soll nicht bleiben.
  const umschreiben = (adresse: unknown): string | null => {
    const alt = /\/api\/projects\/\d+\/dateien\/(\d+)\/inhalt/.exec(String(adresse ?? ''))
    if (!alt) return String(adresse ?? '')
    const neu = abbilden('project_files', alt[1])
    return neu ? `/api/projects/${projektId}/dateien/${neu}/inhalt` : null
  }
  for (const n of nachtrag) {
    let wert: string
    if (n.art === 'eine') {
      wert = umschreiben(n.wert) ?? ''
    } else {
      let liste: unknown = []
      try { liste = typeof n.wert === 'string' ? JSON.parse(String(n.wert)) : n.wert } catch { liste = [] }
      wert = JSON.stringify((Array.isArray(liste) ? liste : []).map(umschreiben).filter((x): x is string => !!x))
    }
    await db.run(`UPDATE ${n.tabelle} SET ${n.name} = ? WHERE id = ?`, [wert, n.id])
  }

  // Sicherungen von vor AU1 kennen nur den Namen: verknüpfen wie beim Start
  await zustaendigeVerknuepfen(db, projektId)

  return {
    uebernommen,
    ausgelassen: [...ausgelassenZaehler.entries()].map(([k, anzahl]) => {
      const [tabelle, grund] = k.split('|')
      return { tabelle, grund, anzahl }
    }),
  }
}
