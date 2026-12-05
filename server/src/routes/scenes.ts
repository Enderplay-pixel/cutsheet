import { Router } from 'express'
import { drehbuchGesperrt, naechsteNummer as buchstabenNummer } from '../lib/fassungen'
import { sekundenAus } from '../lib/vorstopp'
import { logAudit } from './audit'
import { db } from '../db'
import { planFesthalten } from '../lib/tagesplan'
import { heuteISO } from '../lib/datum'
import { besetzungNachziehen } from '../lib/dispo'
import { requireMember } from '../middleware/projectAuth'
import { baueUeberschrift, leseUeberschrift } from '../lib/szenenUeberschrift'
import { motivVerknuepfen, verwaistesMotivEntfernen, verwaistesSetEntfernen } from '../lib/motive'
import { eigeneKennungen } from '../lib/massenaktion'
import { inDenPapierkorb } from '../lib/papierkorb'

const router = Router()

/** Erzähltag höchstens 12 Zeichen, Vorstopp 0 bis zehn Stunden in Sekunden. null heißt: in Ordnung. */
/** Kurzbeschreibung (AP D4): eine Zeile, höchstens 120 Zeichen. */
export const KURZ_MAX = 120
function kurzFehler(body: any): string | null {
  if (body?.summary === undefined || body.summary === null) return null
  return String(body.summary).trim().length > KURZ_MAX ? 'Die Kurzbeschreibung hat höchstens 120 Zeichen' : null
}

function erzaehltagVorstoppFehler(body: any): string | null {
  if (body?.story_day !== undefined && body.story_day !== null && String(body.story_day).trim().length > 12) {
    return 'Ein Erzähltag hat höchstens 12 Zeichen'
  }
  if (body?.pretimed_seconds !== undefined && sekundenAus(body.pretimed_seconds) === undefined) {
    return 'Der Vorstopp liegt zwischen 0:00 und 10:00:00'
  }
  return null
}

// All /projects/:projectId/* routes require membership
router.use('/projects/:projectId', requireMember)

// GET /api/projects/:projectId/scenes
router.get('/projects/:projectId/scenes', async (req, res) => {
  const scenes = await db.all(`
    SELECT s.*, l.name as location_name, st.name as set_name
    FROM scenes s
    LEFT JOIN locations l ON s.location_id = l.id
    LEFT JOIN location_sets st ON st.id = s.set_id
    WHERE s.project_id = ?
    ORDER BY s.sort_order ASC, s.scene_number ASC
  `, [req.params.projectId])

  // Zwei Abfragen fuer alle Szenen statt zwei je Szene.
  //
  // Gemessen am 26.09.2026 an einem Langfilm mit 300 Szenen: der alte Weg
  // stellte 601 Abfragen. Lokal faellt das kaum auf (Datenbank im selben
  // Prozessraum), auf Render liegt die Datenbank auf einem anderen Rechner -
  // dort kostet jede Abfrage eine Netzrunde, und aus Millisekunden wird eine
  // Sekunde Wartezeit auf der meistgenutzten Seite.
  const ids = (scenes as any[]).map(s => s.id)
  const figuren = ids.length ? await db.all(`
    SELECT sc.*, c.name as character_name
    FROM scene_characters sc
    JOIN characters c ON sc.character_id = c.id
    WHERE sc.scene_id = ANY(?)
  `, [ids]) : []
  const inventar = ids.length
    ? await db.all('SELECT * FROM scene_inventory WHERE scene_id = ANY(?)', [ids])
    : []

  const figurenJeSzene = new Map<number, any[]>()
  for (const f of figuren as any[]) {
    const liste = figurenJeSzene.get(Number(f.scene_id)) ?? []
    liste.push(f)
    figurenJeSzene.set(Number(f.scene_id), liste)
  }
  const inventarJeSzene = new Map<number, any[]>()
  for (const i of inventar as any[]) {
    const liste = inventarJeSzene.get(Number(i.scene_id)) ?? []
    liste.push(i)
    inventarJeSzene.set(Number(i.scene_id), liste)
  }

  const scenesWithDetails = (scenes as any[]).map(scene => ({
    ...scene,
    characters: figurenJeSzene.get(Number(scene.id)) ?? [],
    inventory: inventarJeSzene.get(Number(scene.id)) ?? [],
  }))

  res.json({ data: scenesWithDetails, error: null })
})

// POST /api/projects/:projectId/scenes
router.post('/projects/:projectId/scenes', async (req, res) => {
  const { scene_number = '', title = '', description = '', location_id = null, int_ext = 'INT', day_night = 'TAG', eighths = 8, estimated_minutes = 60, notes = '' } = req.body
  // Die Szenenliste holt den Motivnamen per JOIN - ein Motiv aus einem
  // fremden Projekt stünde sonst mit Namen in diesem Drehbuch.
  if (location_id) {
    const motiv = await db.get('SELECT id FROM locations WHERE id = ? AND project_id = ?', [location_id, req.params.projectId])
    if (!motiv) return res.status(404).json({ data: null, error: 'Motiv nicht gefunden' })
  }
  const maxSortRow = await db.get('SELECT COALESCE(MAX(sort_order), -1) as m FROM scenes WHERE project_id = ?', [req.params.projectId])
  const maxSort = (maxSortRow as any).m

  // Ohne Nummer vergibt der Server die nächste freie. Beide Oberflächen
  // zählten bisher die Szenen und addierten eins. Gemessen am 24.10.2026:
  // Nach dem Löschen einer Szene bekam die neue die Nummer einer
  // bestehenden - zweimal Szene 9 im Drehbuch, im Drehplan, auf der Dispo.
  let nummer = String(scene_number ?? '').trim()
  // Im gesperrten Drehbuch (AP A3) bekommt eine neue Szene die Nummer der
  // letzten plus Buchstaben - 20A -, nie eine neue Zahl oder eine vergebene.
  if (await drehbuchGesperrt(db, req.params.projectId)) {
    const vorhandene = await db.all(
      'SELECT scene_number FROM scenes WHERE project_id = ? ORDER BY sort_order ASC, scene_number ASC', [req.params.projectId]
    ) as any[]
    const vergeben = vorhandene.map((z) => String(z.scene_number ?? ''))
    if (!nummer || vergeben.some((v) => v.trim().toUpperCase() === nummer.toUpperCase())) {
      nummer = buchstabenNummer(vergeben.length ? vergeben[vergeben.length - 1] : null, vergeben, '1')
    }
  }
  if (!nummer) {
    const vorhandene = await db.all(
      'SELECT scene_number FROM scenes WHERE project_id = ?', [req.params.projectId]
    ) as any[]
    // "12A" zählt als 12: Die nächste ganze Szene kommt nach den Einschüben.
    const hoechste = vorhandene.reduce(
      (m, z) => Math.max(m, parseInt(String(z.scene_number ?? ''), 10) || 0), 0
    )
    nummer = String(hoechste + 1)
  }

  const result = await db.run(`
    INSERT INTO scenes (project_id, scene_number, sort_order, title, description, location_id, int_ext, day_night, eighths, estimated_minutes, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [req.params.projectId, nummer, maxSort + 1, title, description, location_id, int_ext, day_night, eighths, estimated_minutes, notes])

  const scene = await db.get('SELECT *, null as location_name FROM scenes WHERE id = ?', [result.id]) as any

  // Der erste Block ist die Überschrift, nicht ein leerer Aktionsblock.
  // Vorher galt eine frische Szene als "hat Blöcke" und fiel damit aus der
  // Ergänzung im Export heraus: Sie stand ohne INT/EXT, ohne Titel und ohne
  // Tageszeit im Drehbuch. Gemessen am 24.10.2026.
  const kopf = await db.run(
    `INSERT INTO screenplay_blocks (scene_id, project_id, sort_order, block_type, content)
     VALUES (?, ?, 0, 'scene_heading', ?)`,
    [result.id, req.params.projectId, baueUeberschrift(scene)]
  )
  const kopfBlock = await db.get('SELECT * FROM screenplay_blocks WHERE id = ?', [kopf.id])

  // Der Drehbuch-Editor setzt den Block sofort, ohne zweite Runde zum Server.
  res.status(201).json({
    data: { ...scene as object, characters: [], inventory: [], blocks: [kopfBlock] },
    error: null,
  })
})

/**
 * Wer Innen/Außen, Titel, Tageszeit oder Motiv ändert, ändert damit die
 * Szenenüberschrift - sonst steht im exportierten Drehbuch weiter die alte
 * Zeile. Angefasst wird nur eine Überschrift im Standardformat; eine von
 * Hand geschriebene Zeile, die sich nicht lesen lässt, bleibt stehen.
 * `szene` braucht `location_name` (JOIN auf locations).
 */
async function ueberschriftNachfuehren(szene: any) {
  const kopfBlock = await db.get(
    `SELECT id, content FROM screenplay_blocks
      WHERE scene_id = ? AND block_type = 'scene_heading'
      ORDER BY sort_order ASC LIMIT 1`,
    [szene.id]
  ) as any
  if (!kopfBlock) return
  const neu = baueUeberschrift(szene)
  const lesbar = String(kopfBlock.content ?? '').trim() === ''
    || leseUeberschrift(kopfBlock.content || '') !== null
  if (lesbar && kopfBlock.content !== neu) {
    await db.run(
      'UPDATE screenplay_blocks SET content = ?, updated_at = NOW() WHERE id = ?',
      [neu, kopfBlock.id]
    ).catch((e: any) => console.warn('[scenes] Ueberschrift nicht nachgefuehrt:', e?.message))
  }
}

// PUT /api/scenes/:id
router.put('/scenes/:id', async (req, res) => {
  const { scene_number, title, description, location_id, int_ext, day_night, eighths, estimated_minutes, notes, sort_order, shot_status, updated_at } = req.body

  // Gemessen am 25.10.2026: Eine Szene, die es nicht gibt, ergab 200 ohne Daten.
  const vorher = await db.get('SELECT project_id, scene_number FROM scenes WHERE id = ?', [req.params.id]) as any
  if (!vorher) {
    return res.status(404).json({ data: null, error: 'Szene nicht gefunden' })
  }

  // Eine entfallene Szene zurückholen (AP A3). Entfallen lassen heißt löschen.
  if (req.body?.omitted !== undefined) {
    if (req.body.omitted !== false) return res.status(400).json({ data: null, error: 'Eine Szene entfällt über Löschen; hier geht nur das Zurückholen' })
    // Nur eine entfallene Szene zurückholen. Vorher setzte jedes Speichern mit
    // `omitted: false` im Körper - das Drehbuch schickt die ganze Szene -
    // den Zeitstempel neu, und die Prüfung unten meldete danach einen
    // Konflikt, der keiner war (gemessen am 24.11.2026: 409 bei jeder
    // Änderung, die mehr als eine Sekunde nach dem Laden kam).
    await db.run('UPDATE scenes SET omitted = false, updated_at = NOW() WHERE id = ? AND omitted', [req.params.id])
    if (Object.keys(req.body).every((k) => k === 'omitted' || k === 'updated_at')) {
      const zurueck = await db.get('SELECT s.*, l.name as location_name FROM scenes s LEFT JOIN locations l ON s.location_id = l.id WHERE s.id = ?', [req.params.id])
      return res.json({ data: zurueck, error: null })
    }
  }

  // Im gesperrten Drehbuch bleiben die Nummern - Dispo, Shotlist und
  // Kontinuität am Set arbeiten danach (AP A3)
  if (scene_number !== undefined && String(scene_number ?? '').trim() !== String(vorher.scene_number ?? '').trim()
      && await drehbuchGesperrt(db, vorher.project_id)) {
    return res.status(400).json({ data: null, error: 'Das Drehbuch ist gesperrt: Szenennummern bleiben, wie sie sind. Eine neue Szene bekommt eine Buchstabennummer wie 13A.' })
  }

  // Erzähltag und Vorstopp (AP E5), Kurzbeschreibung (AP D4) prüfen, bevor etwas geschrieben wird
  const angabenFehler = erzaehltagVorstoppFehler(req.body) ?? kurzFehler(req.body)
  if (angabenFehler) return res.status(400).json({ data: null, error: angabenFehler })

  // Nur ein Motiv aus dem Projekt der Szene
  if (location_id) {
    const motiv = await db.get(
      'SELECT l.id FROM locations l JOIN scenes s ON s.project_id = l.project_id WHERE l.id = ? AND s.id = ?',
      [location_id, req.params.id]
    )
    if (!motiv) return res.status(404).json({ data: null, error: 'Motiv nicht gefunden' })
  }

  // Optimistisches Sperren. Ohne das ueberschreibt der zweite Speichervorgang
  // den ersten stillschweigend: nachgemessen am 23.09.2026 - A aenderte den
  // Titel, B die Notizen auf altem Stand, danach war A's Titel weg und niemand
  // hat es gemerkt. Wer kein updated_at mitschickt, wird nicht geprueft, damit
  // Aufrufe ohne Vorlesen weiter funktionieren.
  if (updated_at) {
    const stand = await db.get('SELECT updated_at FROM scenes WHERE id = ?', [req.params.id]) as any
    if (!stand) return res.status(404).json({ data: null, error: 'Szene nicht gefunden' })
    const gespeichert = new Date(stand.updated_at).getTime()
    const mitgebracht = new Date(updated_at).getTime()
    // Eine Sekunde Spielraum: manche Treiber runden Zeitstempel.
    if (Number.isFinite(gespeichert) && Number.isFinite(mitgebracht)
        && gespeichert - mitgebracht > 1000) {
      return res.status(409).json({
        data: null,
        error: 'Diese Szene wurde inzwischen von jemand anderem geändert. Bitte neu laden.',
      })
    }
  }

  await db.run(`
    UPDATE scenes SET scene_number=?, title=?, description=?, location_id=?, int_ext=?, day_night=?, eighths=?, estimated_minutes=?, notes=?, sort_order=COALESCE(?,sort_order), shot_status=COALESCE(?,shot_status), updated_at=datetime('now')
    WHERE id=?
  `, [scene_number, title, description, location_id, int_ext, day_night, eighths, estimated_minutes, notes, sort_order ?? null, shot_status ?? null, req.params.id])

  // Set (AP C3): mitgeschickt gewählt, sonst bleibt es - es gehört aber
  // immer zum Motiv der Szene; ein Set eines anderen Motivs fällt weg
  if (req.body?.set_id !== undefined) {
    const setId = req.body.set_id === null || req.body.set_id === '' ? null : Number(req.body.set_id)
    if (setId !== null && !(await db.get('SELECT st.id FROM location_sets st JOIN scenes s ON s.location_id = st.location_id WHERE st.id = ? AND s.id = ?', [setId, req.params.id]))) {
      return res.status(404).json({ data: null, error: 'Set nicht gefunden' })
    }
    await db.run('UPDATE scenes SET set_id = ? WHERE id = ?', [setId, req.params.id])
  }
  // Cover-Set und Tag-für-Nacht (AP C5): mitgeschickt gesetzt, sonst bleibt es
  for (const feld of ['cover_set', 'day_for_night'] as const) {
    if (req.body?.[feld] !== undefined) await db.run(`UPDATE scenes SET ${feld} = ? WHERE id = ?`, [req.body[feld] === true, req.params.id])
  }
  // Kurzbeschreibung (AP D4): mitgeschickt gesetzt, sonst bleibt es
  if (req.body?.summary !== undefined) {
    await db.run('UPDATE scenes SET summary = ? WHERE id = ?', [String(req.body.summary ?? '').trim(), req.params.id])
  }
  // Erzähltag und Vorstopp (AP E5): mitgeschickt gesetzt, sonst bleibt es
  if (req.body?.story_day !== undefined) {
    await db.run('UPDATE scenes SET story_day = ? WHERE id = ?', [String(req.body.story_day ?? '').trim(), req.params.id])
  }
  if (req.body?.pretimed_seconds !== undefined) {
    await db.run('UPDATE scenes SET pretimed_seconds = ? WHERE id = ?', [sekundenAus(req.body.pretimed_seconds) ?? null, req.params.id])
  }
  await db.run(
    `UPDATE scenes SET set_id = NULL WHERE id = ? AND set_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM location_sets st WHERE st.id = scenes.set_id AND st.location_id = scenes.location_id)`,
    [req.params.id])

  const scene = await db.get(`
    SELECT s.*, l.name as location_name, st.name as set_name FROM scenes s LEFT JOIN locations l ON s.location_id = l.id
      LEFT JOIN location_sets st ON st.id = s.set_id WHERE s.id = ?
  `, [req.params.id]) as any

  await ueberschriftNachfuehren(scene)
  const characters = await db.all(`SELECT sc.*, c.name as character_name FROM scene_characters sc JOIN characters c ON sc.character_id = c.id WHERE sc.scene_id = ?`, [req.params.id])
  const inventory = await db.all('SELECT * FROM scene_inventory WHERE scene_id = ?', [req.params.id])
  res.json({ data: { ...scene as object, characters, inventory }, error: null })
})

// DELETE /api/scenes/:id
router.delete('/scenes/:id', async (req, res) => {
  // Die Tagesberichte fuehren abgedrehte Szenen als JSON-Liste von Kennungen,
  // nicht als Fremdschluessel - die Datenbank raeumt sie also nicht mit weg.
  // Gemessen am 26.09.2026: eine geloeschte Szene blieb in der Liste stehen,
  // bekam in der Zeitanalyse weiter einen Anteil der Tagesdrehzeit zugeteilt,
  // und dieser Anteil verschwand aus der Summe - der Tag wirkte kuerzer, als
  // er war.
  // Im gesperrten Drehbuch heißt Löschen "entfällt" (AP A3): Die Szene bleibt
  // mit ihrer Nummer stehen, grau, und kommt aus dem Drehplan. Ihre Nummer
  // wird nie neu vergeben.
  const eigene = await db.get('SELECT project_id FROM scenes WHERE id = ?', [req.params.id]) as any
  if (eigene && await drehbuchGesperrt(db, eigene.project_id)) {
    await szeneEntfaellt(Number(req.params.id))
    // Ein eigener Eintrag: Das Protokoll schrieb sonst "Szene gelöscht"
    // (gemessen am 14.11.2026), dabei steht sie noch da.
    logAudit(Number(eigene.project_id), (req as any).user, 'entfällt', 'Szene', Number(req.params.id))
    return res.json({ data: { ok: true, entfaellt: true }, error: null })
  }
  await szeneEntfernen(Number(req.params.id))
  res.json({ data: { ok: true }, error: null })
})

/** Im gesperrten Drehbuch: Die Szene bleibt mit ihrer Nummer, grau, und kommt aus dem Drehplan (AP A3). */
async function szeneEntfaellt(id: number) {
  await db.transaction(async (tx) => {
    // Der Plan der Tage, bevor die Szene sie verlässt (AP DA2)
    const tage = (await tx.all('SELECT shoot_day_id FROM shoot_day_scenes WHERE scene_id = ?', [id])) as any[]
    await planFesthalten(tx, tage.map((t) => Number(t.shoot_day_id)), heuteISO())
    await tx.run('UPDATE scenes SET omitted = true, updated_at = NOW() WHERE id = ?', [id])
    await tx.run('DELETE FROM shoot_day_scenes WHERE scene_id = ?', [id])
  })
}

/** Eine Szene löschen, mit allem, was die Datenbank nicht selbst wegräumt. Der Papierkorb kommt vorher. */
async function szeneEntfernen(id: number) {
  const szene = await db.get('SELECT shoot_day_id FROM shoot_day_scenes WHERE scene_id = ?', [id]) as any
  // Ein Motiv, das nur als Hülle für diese Szene entstand, geht mit (lib/motive.ts)
  const verwaist = await verwaistesMotivEntfernen(db, id)
  const setWeg = await verwaistesSetEntfernen(db, id)
  await db.run('DELETE FROM scenes WHERE id = ?', [id])
  if (verwaist) await db.run('DELETE FROM locations WHERE id = ?', [verwaist])
  else if (setWeg) await db.run('DELETE FROM location_sets WHERE id = ?', [setWeg])
  if (szene?.shoot_day_id) {
    const bericht = await db.get(
      'SELECT id, scenes_completed, scenes_partial FROM daily_reports WHERE shoot_day_id = ?',
      [szene.shoot_day_id]
    ) as any
    if (bericht) {
      const ohne = (roh: unknown) => {
        try {
          const liste = JSON.parse(String(roh ?? '[]'))
          return JSON.stringify(Array.isArray(liste)
            ? liste.filter((x: unknown) => Number(x) !== id)
            : [])
        } catch { return '[]' }
      }
      await db.run(
        'UPDATE daily_reports SET scenes_completed = ?, scenes_partial = ? WHERE id = ?',
        [ohne(bericht.scenes_completed), ohne(bericht.scenes_partial), bericht.id]
      )
    }
  }
}

const SZENEN_AKTIONEN = ['loeschen', 'int_ext', 'day_night', 'location_id', 'shot_status', 'drehtag', 'cover_set', 'story_day', 'figur_dazu', 'figur_weg'] as const
const INT_EXT = ['INT', 'EXT', 'INT/EXT']
const TAGESZEITEN = ['TAG', 'NACHT', 'DÄMMERUNG', 'MORGEN']

/**
 * POST /api/projects/:projectId/scenes/massenaktion - `{ ids, aktion, wert }`
 * (AP D3). Bericht SALZWIND: "20 Duplikate einzeln löschen, 32 Szenen
 * einzeln ziehen". Erst wird alles geprüft, dann geändert: eine fremde
 * Kennung oder ein falscher Wert ändert gar nichts.
 */
router.post('/projects/:projectId/scenes/massenaktion', async (req, res) => {
  const projectId = Number(req.params.projectId)
  const { aktion, wert } = req.body ?? {}
  if (!SZENEN_AKTIONEN.includes(aktion)) return res.status(400).json({ data: null, error: 'Unbekannte Aktion' })
  const ids = await eigeneKennungen('scenes', projectId, req.body?.ids)
  if (ids === 'falsch') return res.status(400).json({ data: null, error: 'ids muss eine Liste von Kennungen sein' })
  if (!ids) return res.status(404).json({ data: null, error: 'Szene nicht gefunden' })
  const user = (req as any).user
  const userId = user?.id ?? null

  if (aktion === 'loeschen') {
    if (await drehbuchGesperrt(db, projectId)) {
      for (const id of ids) await szeneEntfaellt(id)
      logAudit(projectId, user, 'entfällt', 'Szene', undefined, undefined, { anzahl: ids.length })
      return res.json({ data: { entfaellt: ids.length }, error: null })
    }
    const papierkorb: number[] = []
    for (const id of ids) {
      const eintrag = await inDenPapierkorb('scenes', id, { userId, projectId })
      if (eintrag) papierkorb.push(eintrag.id)
      await szeneEntfernen(id)
    }
    logAudit(projectId, user, 'gelöscht', 'Szene', undefined, undefined, { anzahl: ids.length })
    return res.json({ data: { geloescht: ids.length, papierkorb }, error: null })
  }

  // Werte prüfen, bevor etwas geschrieben wird
  if (aktion === 'int_ext' && !INT_EXT.includes(wert)) return res.status(400).json({ data: null, error: 'Innen/Außen ist INT, EXT oder INT/EXT' })
  if (aktion === 'day_night' && !TAGESZEITEN.includes(wert)) return res.status(400).json({ data: null, error: 'Unbekannte Tageszeit' })
  if (aktion === 'shot_status' && !['offen', 'abgedreht'].includes(wert)) return res.status(400).json({ data: null, error: 'Status ist offen oder abgedreht' })
  if (aktion === 'cover_set' && typeof wert !== 'boolean') return res.status(400).json({ data: null, error: 'Cover-Set ist ja oder nein' })
  if (aktion === 'story_day') {
    const fehler = erzaehltagVorstoppFehler({ story_day: wert })
    if (fehler) return res.status(400).json({ data: null, error: fehler })
  }
  if (aktion === 'location_id' && wert !== null
      && !(await db.get('SELECT id FROM locations WHERE id = ? AND project_id = ?', [Number(wert), projectId]))) {
    return res.status(404).json({ data: null, error: 'Motiv nicht gefunden' })
  }
  if (aktion === 'drehtag' && wert !== null
      && !(await db.get('SELECT id FROM shoot_days WHERE id = ? AND project_id = ?', [Number(wert), projectId]))) {
    return res.status(404).json({ data: null, error: 'Drehtag nicht gefunden' })
  }
  if ((aktion === 'figur_dazu' || aktion === 'figur_weg')
      && !(await db.get('SELECT id FROM characters WHERE id = ? AND project_id = ?', [Number(wert), projectId]))) {
    return res.status(404).json({ data: null, error: 'Figur nicht gefunden' })
  }

  let ergebnis: Record<string, number> = { geaendert: ids.length }
  const vorherTage = ((await db.all('SELECT DISTINCT shoot_day_id FROM shoot_day_scenes WHERE scene_id = ANY(?::int[])', [ids])) as any[]).map((z) => Number(z.shoot_day_id))
  await db.transaction(async (tx) => {
    if (aktion === 'figur_dazu') {
      let dazu = 0
      for (const id of ids) {
        const r = await tx.run("INSERT INTO scene_characters (scene_id, character_id, role_in_scene) VALUES (?, ?, '') ON CONFLICT DO NOTHING", [id, Number(wert)])
        dazu += r.changes
      }
      // Beide Zahlen: wo sie neu steht, wo sie schon stand
      ergebnis = { dazu, schon: ids.length - dazu }
    } else if (aktion === 'figur_weg') {
      const r = await tx.run('DELETE FROM scene_characters WHERE character_id = ? AND scene_id = ANY(?::int[])', [Number(wert), ids])
      ergebnis = { weg: r.changes, ohne: ids.length - r.changes }
    } else if (aktion === 'drehtag') {
      // Die ganze Szene an diesen Tag; Teile (AP E6) werden dabei wieder eine.
      // Vorher der Plan der Tage, die sie verlässt (AP DA2)
      await planFesthalten(tx, vorherTage.filter((t) => wert === null || t !== Number(wert)), heuteISO())
      await tx.run('DELETE FROM shoot_day_scenes WHERE scene_id = ANY(?::int[])', [ids])
      if (wert !== null) {
        const ende = await tx.get('SELECT COALESCE(MAX(sort_order), -1) AS m FROM shoot_day_scenes WHERE shoot_day_id = ?', [Number(wert)]) as any
        let reihe = Number(ende.m) + 1
        const geordnet = (await tx.all('SELECT id FROM scenes WHERE id = ANY(?::int[]) ORDER BY sort_order, id', [ids])) as any[]
        for (const z of geordnet) await tx.run('INSERT INTO shoot_day_scenes (shoot_day_id, scene_id, sort_order) VALUES (?, ?, ?)', [Number(wert), z.id, reihe++])
      }
    } else if (aktion === 'location_id') {
      await tx.run('UPDATE scenes SET location_id = ?, updated_at = NOW() WHERE id = ANY(?::int[])', [wert === null ? null : Number(wert), ids])
      // Ein Set gehört zum Motiv (AP C3): Wer das Motiv wechselt, lässt das Set los
      await tx.run(`UPDATE scenes SET set_id = NULL WHERE id = ANY(?::int[]) AND set_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM location_sets st WHERE st.id = scenes.set_id AND st.location_id = scenes.location_id)`, [ids])
    } else {
      // int_ext, day_night, shot_status, cover_set, story_day - der Spaltenname kommt aus der festen Liste
      const w = aktion === 'story_day' ? String(wert ?? '').trim() : wert
      await tx.run(`UPDATE scenes SET ${aktion} = ?, updated_at = NOW() WHERE id = ANY(?::int[])`, [w, ids])
    }
    if (aktion !== 'location_id' && !['int_ext', 'day_night', 'shot_status', 'cover_set', 'story_day'].includes(aktion)) {
      await tx.run('UPDATE scenes SET updated_at = NOW() WHERE id = ANY(?::int[])', [ids])
    }
  })

  // Folgen wie beim einzelnen Ändern
  if (['int_ext', 'day_night', 'location_id'].includes(aktion)) {
    const szenen = (await db.all(
      'SELECT s.*, l.name AS location_name FROM scenes s LEFT JOIN locations l ON s.location_id = l.id WHERE s.id = ANY(?::int[])', [ids])) as any[]
    for (const sz of szenen) await ueberschriftNachfuehren(sz)
  }
  if (aktion === 'figur_dazu' || aktion === 'drehtag') {
    // Wer die Rolle spielt, kommt in die Dispos der Tage dieser Szenen (lib/dispo.ts)
    const tage = ((await db.all('SELECT DISTINCT shoot_day_id FROM shoot_day_scenes WHERE scene_id = ANY(?::int[])', [ids])) as any[]).map((z) => Number(z.shoot_day_id))
    await besetzungNachziehen(db, { tage: [...new Set([...tage, ...(aktion === 'drehtag' ? vorherTage : [])])] })
  }
  logAudit(projectId, user, 'geändert', 'Szene', undefined, undefined, { aktion, anzahl: ids.length })
  return res.json({ data: ergebnis, error: null })
})

// POST /api/scenes/:id/characters
router.post('/scenes/:id/characters', async (req, res) => {
  const { character_id, role_in_scene = '' } = req.body
  // Die Antwort und die Szenenliste holen den Figurennamen per JOIN dazu
  const figur = await db.get(
    'SELECT ch.id FROM characters ch JOIN scenes s ON s.project_id = ch.project_id WHERE ch.id = ? AND s.id = ?',
    [character_id, req.params.id]
  )
  if (!figur) return res.status(404).json({ data: null, error: 'Figur nicht gefunden' })
  await db.run('INSERT INTO scene_characters (scene_id, character_id, role_in_scene) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [req.params.id, character_id, role_in_scene])
  // Wer die Rolle spielt, kommt in die Dispos der Tage dieser Szene (lib/dispo.ts)
  await besetzungNachziehen(db, { szene: Number(req.params.id) })
  const chars = await db.all(`SELECT sc.*, c.name as character_name FROM scene_characters sc JOIN characters c ON sc.character_id = c.id WHERE sc.scene_id = ?`, [req.params.id])
  res.json({ data: chars, error: null })
})

// DELETE /api/scenes/:id/characters/:characterId
router.delete('/scenes/:id/characters/:characterId', async (req, res) => {
  await db.run('DELETE FROM scene_characters WHERE scene_id = ? AND character_id = ?', [req.params.id, req.params.characterId])
  res.json({ data: { ok: true }, error: null })
})

// POST /api/scenes/:id/inventory
router.post('/scenes/:id/inventory', async (req, res) => {
  const { item, category = 'Requisite', quantity = 1, notes = '' } = req.body
  const result = await db.run('INSERT INTO scene_inventory (scene_id, item, category, quantity, notes) VALUES (?, ?, ?, ?, ?)', [req.params.id, item, category, quantity, notes])
  const row = await db.get('SELECT * FROM scene_inventory WHERE id = ?', [result.id])
  res.status(201).json({ data: row, error: null })
})

// DELETE /api/scenes/:id/inventory/:itemId
router.delete('/scenes/:id/inventory/:itemId', async (req, res) => {
  await db.run('DELETE FROM scene_inventory WHERE id = ? AND scene_id = ?', [req.params.itemId, req.params.id])
  res.json({ data: { ok: true }, error: null })
})

// POST /api/projects/:projectId/scenes/import
router.post('/projects/:projectId/scenes/import', async (req, res) => {
  const { text } = req.body
  if (!text) return res.status(400).json({ data: null, error: 'Kein Text angegeben' })

  // Zeilennummern bleiben die des eingefügten Texts - so findet man eine
  // übersprungene Zeile wieder
  const lines = (text as string).split('\n').map((l: string, i: number) => ({ text: l.trim(), nr: i + 1 })).filter((l) => l.text)
  // INT./EXT., EXT./INT., I/E und die deutschen Formen wie beim Drehbuch-Import
  const sceneRegex = /^(\d+[A-Z]?)\s+(INT\.?\s*\/\s*EXT|EXT\.?\s*\/\s*INT|I\s*\/\s*E|INNEN\s*\/\s*AU(?:SS|ß)EN|INT|EXT|INNEN|AU(?:SS|ß)EN)[\s.]+(.+?)\s+(TAG|NACHT|DÄMMERUNG|MORGEN|DAY|NIGHT)\b/i

  const created: any[] = []
  // Zeilen, die keine Szene ergaben - vorher fielen sie still weg
  // (Testbericht SALZWIND, 09.11.2026)
  const uebersprungen: Array<{ zeile: number; text: string }> = []
  const maxSortRow = await db.get('SELECT COALESCE(MAX(sort_order), -1) as m FROM scenes WHERE project_id = ?', [req.params.projectId])
  const maxSort = (maxSortRow as any).m

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].text
    const match = line.match(sceneRegex)
    if (!match) {
      uebersprungen.push({ zeile: lines[i].nr, text: line.slice(0, 80) })
      continue
    }
    {
      const [, num, kopf, titelRoh, tageszeit] = match
      const k = kopf.toUpperCase()
      const intExt = k.includes('/') ? 'INT/EXT' : /^(EXT|AU)/.test(k) ? 'EXT' : 'INT'
      const t = tageszeit.toUpperCase()
      const dayNight = t === 'DAY' ? 'TAG' : t === 'NIGHT' ? 'NACHT' : t
      // Ohne den Trenner vor der Tageszeit: Aus "41 INT. HAFEN - NACHT"
      // wurde vorher der Titel "HAFEN -" (gemessen am 26.10.2026).
      const title = titelRoh.replace(/[\s\-–—]+$/, '').trim()
      const result = await db.run(`
        INSERT INTO scenes (project_id, scene_number, sort_order, title, int_ext, day_night)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [req.params.projectId, num, maxSort + 1 + i, title, intExt, dayNight])
      // Der Spielort wird Motiv des Projekts (lib/motive.ts)
      await motivVerknuepfen(db, Number(req.params.projectId), result.id, title)
      created.push(await db.get('SELECT * FROM scenes WHERE id = ?', [result.id]))
    }
  }

  res.json({ data: { szenen: created, uebersprungen }, error: null })
})

export default router
