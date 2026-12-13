import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireAuth } from '../middleware/auth'
import { requireMember } from '../middleware/projectAuth'
import { importiereInhalt, istGeheimnis, type Bericht } from '../lib/wiederherstellung'
import { gehoertZurFirma, isCreatorFormat } from './projects'

const router = Router()

/**
 * Tabellen ohne `project_id`: Kind, Spalte, Eltern - Eltern vor Kindern.
 *
 * Gemessen am 30.11.2026 fehlten acht in der Datei, als hier jede ihre eigene
 * Abfrage hatte: Motivvertrag, Kameraberichte und Takes, Rollen und Vorschläge
 * einer Besetzungsanfrage, Zimmer, Reisetage, Anmerkungen einer Abnahme. Ein
 * Test hält die Liste gegen die Fremdschlüssel der Datenbank (datenbank.test.ts).
 * Die Kinder der Rechnungen fehlen mit Absicht: Rechnungen gehören der Firma
 * (lib/wiederherstellung.ts).
 */
const KINDER: Array<[kind: string, spalte: string, eltern: string]> = [
  ['scene_characters', 'scene_id', 'scenes'],
  ['scene_inventory', 'scene_id', 'scenes'],
  ['shoot_day_scenes', 'shoot_day_id', 'shoot_days'],
  ['call_sheets', 'shoot_day_id', 'shoot_days'],
  ['call_sheet_entries', 'call_sheet_id', 'call_sheets'],
  ['call_sheet_rides', 'call_sheet_id', 'call_sheets'],
  ['call_sheet_ride_people', 'ride_id', 'call_sheet_rides'],
  ['daily_reports', 'shoot_day_id', 'shoot_days'],
  ['daily_report_cast', 'daily_report_id', 'daily_reports'],
  ['camera_reports', 'shoot_day_id', 'shoot_days'],
  ['camera_takes', 'camera_report_id', 'camera_reports'],
  ['storyboard_frames', 'shot_id', 'shots'],
  ['location_sets', 'location_id', 'locations'],
  ['location_releases', 'location_id', 'locations'],
  ['budget_lines', 'budget_version_id', 'budget_versions'],
  ['budget_line_regions', 'budget_line_id', 'budget_lines'],
  ['financing_entries', 'financing_version_id', 'financing_plan_versions'],
  ['financing_installments', 'entry_id', 'financing_entries'],
  ['equipment_items', 'equipment_list_id', 'equipment_lists'],
  ['casting_request_roles', 'request_id', 'casting_requests'],
  ['casting_proposals', 'request_id', 'casting_requests'],
  ['accommodation_rooms', 'accommodation_id', 'accommodations'],
  ['trip_days', 'trip_id', 'trips'],
  ['review_notes', 'review_id', 'reviews'],
]

// GET /api/projects/:projectId/backup - export full project as JSON
router.get('/projects/:projectId/backup', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)

  const project = await db.get('SELECT * FROM projects WHERE id = ?', [projectId])
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const backup: Record<string, unknown[]> = {}

  // Project itself
  backup['projects'] = [project]

  // Direkte Projekttabellen - aus dem SCHEMA abgeleitet, nicht aus einer
  // gepflegten Liste.
  //
  // Vorher stand hier eine handgepflegte Liste, und sie war abgedriftet: gemessen am
  // 23.09.2026 fehlten 29 von 48 Tabellen, darunter screenplay_blocks (der
  // gesamte Drehbuchtext), expenses, timesheets, insurances, music_cues,
  // vfx_shots, floorplans und die komplette Creator-Seite. Eine Sicherung,
  // die stillschweigend Daten verliert, ist schlimmer als keine - man
  // verlaesst sich darauf.
  //
  // Was ein project_id traegt, gehoert zum Projekt. Neue Tabellen kommen so
  // von selbst mit.
  const mitProjektspalte = await db.all(
    `SELECT table_name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'project_id'
     ORDER BY table_name`
  ) as Array<{ table_name: string }>

  // Versandte Mails bleiben draussen: Ihr Text enthaelt persoenliche Links
  // (Einladung, Dispo), und zurueckgespielt werden sie ohnehin nicht
  // (lib/wiederherstellung.ts). Gemessen am 25.10.2026: 14 von 19 Mails des
  // Demo-Projekts trugen einen solchen Link.
  // Der Papierkorb ebenso: Zurückgespielt wird er nicht, und seit er
  // mitgelöschte Zeilen sichert, stehen darin auch Gastlinks gelöschter
  // Drehtage - als Text, an dem istGeheimnis() nicht greift.
  // Kalender-Abos ebenso: sie gehören einem Konto, nicht dem Projekt, und eine
  // Kopie soll keine Adresse erben (Aufgaben-Plan AU4b).
  const OHNE_MAILS = new Set(['email_outbox', 'email_attachments', 'email_log', 'deleted_items', 'kalender_abos'])

  for (const { table_name } of mitProjektspalte) {
    // Nur echte Bezeichner, damit nichts Fremdes in die Abfrage geraet
    if (!/^[a-z_][a-z0-9_]*$/.test(table_name)) continue
    if (OHNE_MAILS.has(table_name)) continue
    backup[table_name] = await db.all(
      `SELECT * FROM ${table_name} WHERE project_id = ?`, [projectId]) as Record<string, unknown>[]
  }

  // Kindtabellen ohne project_id hängen an ihren Eltern. Reihenfolge: Eltern vor Kindern.
  for (const [kind, spalte, eltern] of KINDER) {
    const ids = ((backup[eltern] ?? []) as Array<{ id: number }>).map((r) => r.id)
    backup[kind] = ids.length > 0 ? await db.all(`SELECT * FROM ${kind} WHERE ${spalte} = ANY(?::int[])`, [ids]) as Record<string, unknown>[] : []
  }

  // Geheimnisse gehoeren nicht in eine Datei, die heruntergeladen und
  // weitergereicht wird - aus keiner Tabelle. Dieselbe Regel wie beim
  // Zurueckspielen, das solche Spalten ohnehin verwirft. Vorher fielen nur
  // die YouTube-Zugaenge heraus. Gemessen am 25.10.2026: Ein Mitglied mit
  // Lesezugriff fand in der Sicherung den Einladungslink einer Produzentin,
  // nahm ihn an und war danach selbst Produzent - die Einladungsliste
  // selbst sehen nur Projekt-Admins.
  for (const tabelle of Object.keys(backup)) {
    backup[tabelle] = (backup[tabelle] as Record<string, unknown>[]).map((zeile) => {
      const sauber: Record<string, unknown> = {}
      for (const [spalte, wert] of Object.entries(zeile)) {
        if (!istGeheimnis(spalte)) sauber[spalte] = wert
      }
      return sauber
    })
  }

  const exportData = {
    version: 1,
    exported_at: new Date().toISOString(),
    data: backup,
  }

  res.setHeader('Content-Disposition', `attachment; filename="cutsheet-backup-project-${projectId}.json"`)
  res.setHeader('Content-Type', 'application/json')
  return res.json({ data: exportData, error: null })
})

// POST /api/projects/import - import a previously exported JSON backup as new project
/**
 * Eine Sicherung zurückspielen.
 *
 * Das Projekt wird hier angelegt, alles Weitere übernimmt importiereInhalt
 * über das Schema. Vorher stand hier eine Liste von 25 Tabellen von Hand -
 * die Sicherung enthält 61. Gemessen am 26.09.2026: 300 Drehbuchblöcke in
 * der Datei, 0 nach dem Zurückspielen.
 */
router.post('/projects/import', requireAuth, async (req: Request, res: Response) => {
  let newProjectId: number | null = null
  try {
    const body = req.body as { data?: { version?: number; data?: Record<string, unknown[]> } }
    if (!body.data || !body.data.data) {
      return res.status(400).json({ data: null, error: 'Ungültiges Backup-Format' })
    }

    const importData = body.data.data
    const originalProject = importData['projects']?.[0] as Record<string, unknown> | undefined
    if (!originalProject) {
      return res.status(400).json({ data: null, error: 'Projekt-Daten fehlen im Backup' })
    }

    const nutzerId = (req as any).user.id

    // Projektart, Firma, Auftraggeber, Sprachen, Aufnahme- und Bildformat
    // gingen hier verloren (in ST4 gelesen, Seitenaufbau Stammdaten AP ST9).
    // Die Projektart wie beim Duplizieren: die gesicherte, sonst aus dem
    // Format. Die Firma nur, wenn die importierende Person dazugehört (wie
    // beim Anlegen), der Auftraggeber nur als Kunde dieser Firma (wie
    // PATCH /:id/client). Was nicht passt, steht im Bericht.
    const format = String(originalProject['format'] || 'Kurzfilm')
    const art = originalProject['project_kind']
    const projectKind = art === 'film' || art === 'creator' ? art : (isCreatorFormat(format) ? 'creator' : 'film')
    const firmaAlt = Number(originalProject['company_id']) || null
    const firmaId = firmaAlt && await gehoertZurFirma(Number(nutzerId), firmaAlt) ? firmaAlt : null
    const kundeAlt = Number(originalProject['client_id']) || null
    const kundeId = firmaId && kundeAlt && await db.get('SELECT id FROM company_clients WHERE id = ? AND company_id = ?', [kundeAlt, firmaId])
      ? kundeAlt : null
    const nichtUebernommen: Bericht['ausgelassen'] = []
    if (firmaAlt && !firmaId) nichtUebernommen.push({ tabelle: 'projects', grund: 'company_id gehört zu einer fremden Firma', anzahl: 1 })
    if (kundeAlt && !kundeId) nichtUebernommen.push({ tabelle: 'projects', grund: 'client_id nicht auflösbar', anzahl: 1 })

    const newProjectResult = await db.run(`
      INSERT INTO projects (title, genre, format, length_minutes, status, synopsis, director, producer, dop, production_company, shoot_start, shoot_end, owner_id,
        project_kind, company_id, client_id, languages, shooting_format, aspect_ratio)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      `${originalProject['title']} (Import)`,
      originalProject['genre'] || '',
      format,
      originalProject['length_minutes'] || 0,
      originalProject['status'] || 'Vorproduktion',
      originalProject['synopsis'] || '',
      originalProject['director'] || '',
      originalProject['producer'] || '',
      originalProject['dop'] || '',
      originalProject['production_company'] || '',
      originalProject['shoot_start'] || null,
      originalProject['shoot_end'] || null,
      nutzerId,
      projectKind,
      firmaId,
      kundeId,
      originalProject['languages'] || '',
      originalProject['shooting_format'] || '',
      originalProject['aspect_ratio'] || '',
    ])
    newProjectId = Number(newProjectResult.id)

    await db.run(
      'INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (project_id, user_id) DO NOTHING',
      [newProjectId, nutzerId, 'admin']
    )

    const bericht = await importiereInhalt(importData, Number(newProjectId), Number(nutzerId))
    bericht.ausgelassen.push(...nichtUebernommen)

    const newProject = await db.get('SELECT * FROM projects WHERE id = ?', [newProjectId])
    return res.status(201).json({
      data: { project: newProject, projectId: newProjectId, bericht },
      error: null,
    })
  } catch (err) {
    console.error('[backup import POST]', err)
    // Halb zurückgespielt ist schlimmer als gar nicht: Gemessen am 25.10.2026
    // stand nach jedem Abbruch ein Projekt "(Import)" mit einem Teil der Daten
    // in der Liste. Die Fremdschlüssel räumen den Rest mit ab.
    if (newProjectId) {
      await db.run('DELETE FROM projects WHERE id = ?', [newProjectId]).catch((e) =>
        console.error('[backup import POST] Aufräumen fehlgeschlagen', e))
    }
    return res.status(500).json({ data: null, error: 'Interner Serverfehler beim Import' })
  }
})

export default router
