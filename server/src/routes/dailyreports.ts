import { Router, Request, Response } from 'express'
import { db } from '../db'
import { vorstoppSumme, sekundenAus } from '../lib/vorstopp'
import { abgedrehtAbgleichen } from '../lib/szenenstand'
import { requireMember, getUserProjectRole, requireMemberVia, projectIdFromTable } from '../middleware/projectAuth'
import { nettoDrehzeit } from '../lib/drehzeit'
import { planFesthalten } from '../lib/tagesplan'
import { heuteISO } from '../lib/datum'
import { istWebadresse } from '../lib/webadresse'

const router = Router()

// Szenenlisten liegen als JSON-Text in der Datenbank. Ein kaputter oder
// importierter Wert ("12, 13") darf nicht den ganzen Tagesbericht und die
// Zeitanalyse mit 500 lahmlegen - dann gilt die Liste als leer.
function idListe(roh: unknown): number[] {
  try {
    const liste = JSON.parse(String(roh || '[]'))
    return Array.isArray(liste) ? liste.map(Number).filter(Number.isFinite) : []
  } catch {
    return []
  }
}

// All /projects/:projectId/* routes require membership
router.use('/projects/:projectId', requireMember)

async function getReport(id: number) {
  const report = await db.get('SELECT * FROM daily_reports WHERE id = ?', [id]) as any
  if (!report) return null
  const cast = await db.all(`
    SELECT drc.*, c.actor_name, ch.name as character_name
    FROM daily_report_cast drc
    JOIN cast c ON drc.cast_id = c.id
    LEFT JOIN characters ch ON c.character_id = ch.id
    WHERE drc.daily_report_id = ?
  `, [id])
  // Vorstopp (AP E5): der abgedrehten Szenen dieses Berichts gegen die
  // gedrehte Filmzeit, dazu aufgelaufen über alle Drehtage des Projekts
  const abgedreht = idListe(report.scenes_completed)
  const tag = await db.get('SELECT project_id FROM shoot_days WHERE id = ?', [report.shoot_day_id]) as any
  const szenen = tag
    ? await db.all('SELECT id, eighths, pretimed_seconds, shot_status FROM scenes WHERE project_id = ? AND NOT omitted', [tag.project_id]) as any[]
    : []
  const gedrehtGesamt = tag
    ? Number(((await db.get(
        `SELECT COALESCE(SUM(dr.screen_seconds_shot), 0) AS s FROM daily_reports dr JOIN shoot_days sd ON sd.id = dr.shoot_day_id
          WHERE sd.project_id = ?`, [tag.project_id])) as any).s) || 0
    : 0
  const gesamt = vorstoppSumme(szenen)
  const fertig = vorstoppSumme(szenen.filter((s) => s.shot_status === 'abgedreht'))
  return {
    ...report,
    scenes_completed: abgedreht,
    scenes_partial: idListe(report.scenes_partial),
    cast,
    vorstopp: {
      tag: vorstoppSumme(szenen.filter((s) => abgedreht.includes(Number(s.id)))),
      gesamt,
      abgedreht: fertig,
      rest_sekunden: Math.max(0, gesamt.sekunden - fertig.sekunden),
      gedreht_gesamt_sekunden: gedrehtGesamt,
    },
  }
}

/** Gedrehte Filmzeit aus der Anfrage; `undefined` heißt ungültig. */
function filmzeitFehler(body: any): string | null {
  if (body?.screen_seconds_shot !== undefined && sekundenAus(body.screen_seconds_shot) === undefined) {
    return 'Die gedrehte Filmzeit liegt zwischen 0:00 und 10:00:00'
  }
  return null
}

/**
 * Muster-Link (AP DA9, E7): mitgeschickt gesetzt, leer löscht ihn, sonst
 * bleibt er. Nur http und https: Der Link steht als Knopf auf dem Dashboard
 * aller Mitglieder, "javascript:" darf dort nie ankommen (dieselbe Lücke war
 * am 24.10.2026 an zwei anderen Links gemessen, siehe lib/webadresse.ts).
 */
function musterAus(body: any): { wert?: string | null; fehler?: string } {
  if (body?.dailies_url === undefined) return {}
  const roh = String(body.dailies_url ?? '').trim()
  if (!roh) return { wert: null }
  return istWebadresse(roh) ? { wert: roh } : { fehler: 'Der Muster-Link braucht http:// oder https://' }
}

// GET /api/projects/:projectId/time-analysis
router.get('/projects/:projectId/time-analysis', async (req, res) => {
  const pid = req.params.projectId

  // Get all scenes for the project with their estimated minutes
  const scenes = await db.all(`
    SELECT s.id as scene_id, s.scene_number, s.title, s.estimated_minutes
    FROM scenes s
    WHERE s.project_id = ? AND NOT s.omitted
    ORDER BY s.sort_order ASC, s.scene_number ASC
  `, [pid]) as any[]
  // Wie die Szenenliste (routes/scenes.ts). Nach scene_number allein - Text -
  // stand gemessen am 25.10.2026 "1 10 100 101 101A ... 11" in der Analyse.

  // Get actual minutes per scene accumulated across all shoot days
  // We look at shoot_day_scenes to find what was shot, and daily_reports to get timing data
  // Since actual time per scene isn't stored granularly, we estimate from daily report wrap/call times
  // divided by number of scenes shot that day (scenes_completed + scenes_partial)
  const shootDays = await db.all(`
    SELECT sd.id as shoot_day_id, dr.id as report_id, dr.call_time, dr.first_shot, dr.wrap,
           dr.scenes_completed, dr.scenes_partial
    FROM shoot_days sd
    LEFT JOIN daily_reports dr ON dr.shoot_day_id = sd.id
    WHERE sd.project_id = ? AND dr.id IS NOT NULL
  `, [pid]) as any[]

  // Build a map of scene_id -> actual_minutes
  const actualMinutesMap: Record<number, number> = {}
  // Welche Szenen tragen nur einen rechnerischen Anteil statt einer Messung
  const geschaetzt = new Set<number>()
  // Welche Szenen in einem Tagesbericht als abgedreht stehen. Eine nur
  // angefangene Szene hat Ist-Minuten, ist aber nicht fertig - im Vergleich
  // Plan gegen Ist zählte sie vorher als gedreht (Testbericht SALZWIND).
  const abgedreht = new Set<number>()

  for (const day of shootDays) {
    const completedIds = idListe(day.scenes_completed)
    const partialIds = idListe(day.scenes_partial)
    const allSceneIds = [...completedIds, ...partialIds]
    for (const id of completedIds) abgedreht.add(Number(id))

    if (allSceneIds.length === 0) continue

    // Drehzeit des Tages: erste Klappe bis Drehschluss, ohne Mittagspause.
    // nettoDrehzeit trägt den Tageswechsel - ein Nachtdreh von 18:00 bis
    // 02:00 sind acht Stunden, nicht minus sechzehn.
    const firstShot = day.first_shot ?? day.call_time ?? 480
    const wrap = day.wrap ?? 1200
    const row = await db.get('SELECT lunch_in, lunch_out FROM daily_reports WHERE id = ?', [day.report_id]) as any
    const totalDayMinutes = nettoDrehzeit(firstShot, wrap, row?.lunch_in, row?.lunch_out) ?? 0

    // Gemessene Zeiten haben Vorrang. Was gemessen wurde, zaehlt genau so;
    // nur der Rest des Tages wird auf die uebrigen Szenen aufgeteilt.
    const gemessen = await db.all(
      'SELECT scene_id, actual_minutes FROM shoot_day_scenes WHERE shoot_day_id = ? AND actual_minutes IS NOT NULL',
      [day.shoot_day_id]
    ) as any[]

    const gemessenJeSzene = new Map<number, number>()
    for (const g of gemessen) gemessenJeSzene.set(Number(g.scene_id), Number(g.actual_minutes))

    let restMinuten = totalDayMinutes
    for (const sceneId of allSceneIds) {
      const m = gemessenJeSzene.get(Number(sceneId))
      if (m !== undefined) {
        actualMinutesMap[sceneId] = (actualMinutesMap[sceneId] || 0) + m
        geschaetzt.delete(Number(sceneId))
        restMinuten -= m
      }
    }
    if (restMinuten < 0) restMinuten = 0

    const offene = allSceneIds.filter(id => gemessenJeSzene.get(Number(id)) === undefined)
    if (offene.length > 0) {
      // Aufteilung nach geplanter Dauer, nicht zu gleichen Teilen: sonst steht
      // eine 30-Minuten-Szene mit demselben Wert da wie eine Zweistuendige und
      // erscheint dramatisch ueberzogen, obwohl niemand sie gemessen hat.
      const plan = new Map<number, number>()
      for (const id of offene) {
        const s = scenes.find((x: any) => Number(x.scene_id) === Number(id))
        plan.set(Number(id), Math.max(1, Number(s?.estimated_minutes) || 1))
      }
      const planSumme = [...plan.values()].reduce((a, b) => a + b, 0)
      for (const id of offene) {
        const anteil = Math.round(restMinuten * (plan.get(Number(id))! / planSumme))
        actualMinutesMap[id] = (actualMinutesMap[id] || 0) + anteil
        geschaetzt.add(Number(id))
      }
    }
  }

  // Build result
  const result = scenes.map((s: any) => {
    const estimated = s.estimated_minutes ?? 0
    const actual = actualMinutesMap[s.scene_id] ?? 0
    return {
      scene_id: s.scene_id,
      scene_number: s.scene_number,
      title: s.title,
      estimated_minutes: estimated,
      actual_minutes: actual,
      difference_minutes: actual - estimated,
      // true heisst: nicht gemessen, sondern aus der Tagesdrehzeit abgeleitet
      geschaetzt: geschaetzt.has(Number(s.scene_id)),
      abgedreht: abgedreht.has(Number(s.scene_id)),
    }
  })

  res.json({ data: result, error: null })
})

// GET /api/shoot-days/:dayId/daily-report
router.get('/shoot-days/:dayId/daily-report', requireMemberVia(projectIdFromTable('shoot_days', 'dayId')), async (req: Request, res: Response) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ data: null, error: 'Nicht authentifiziert' })
  if (user.role !== 'admin') {
    const day = await db.get('SELECT project_id FROM shoot_days WHERE id = ?', [req.params.dayId]) as any
    if (day && (await getUserProjectRole(user.id, day.project_id)) === null)
      return res.status(403).json({ data: null, error: 'Kein Zugriff auf dieses Projekt' })
  }
  const report = await db.get('SELECT * FROM daily_reports WHERE shoot_day_id = ?', [req.params.dayId]) as any
  if (!report) return res.json({ data: null, error: null })
  res.json({ data: await getReport(report.id), error: null })
})

// POST /api/shoot-days/:dayId/daily-report
router.post('/shoot-days/:dayId/daily-report', async (req, res) => {
  // Pull project settings for default times when creating a new report
  const shootDay = await db.get('SELECT project_id, date FROM shoot_days WHERE id = ?', [req.params.dayId]) as any
  const settings = shootDay
    ? await db.get('SELECT default_call_time, default_wrap_time FROM project_settings WHERE project_id = ?', [shootDay.project_id]) as any
    : null
  const defCall = settings?.default_call_time ?? 480
  const defWrap = settings?.default_wrap_time ?? 1200

  const {
    date = shootDay?.date || '',
    call_time = defCall,
    first_shot = defCall + 30,
    lunch_in = null,
    lunch_out = null,
    wrap = defWrap,
    scenes_completed = [],
    scenes_partial = [],
    // { sceneId: Minuten | null }. null loescht eine Messung wieder.
    scene_actuals = null,
    pages_shot = 0,
    total_setups = 0,
    camera_rolls = '',
    sound_rolls = '',
    notes = '',
    production_notes = '',
  } = req.body

  const zeitFehler = filmzeitFehler(req.body)
  if (zeitFehler) return res.status(400).json({ data: null, error: zeitFehler })
  const muster = musterAus(req.body)
  if (muster.fehler) return res.status(400).json({ data: null, error: muster.fehler })

  const existing = await db.get('SELECT id, scenes_completed FROM daily_reports WHERE shoot_day_id = ?', [req.params.dayId]) as any

  let reportId: number
  if (existing) {
    await db.run(`UPDATE daily_reports SET date=?, call_time=?, first_shot=?, lunch_in=?, lunch_out=?, wrap=?, scenes_completed=?, scenes_partial=?, pages_shot=?, total_setups=?, camera_rolls=?, sound_rolls=?, notes=?, production_notes=?, updated_at=datetime('now') WHERE id=?`, [date, call_time, first_shot, lunch_in, lunch_out, wrap, JSON.stringify(scenes_completed), JSON.stringify(scenes_partial), pages_shot, total_setups, camera_rolls, sound_rolls, notes, production_notes, existing.id])
    reportId = existing.id
  } else {
    reportId = await db.transaction(async (tx) => {
      // Der erste Bericht hält den Plan des Tages fest (AP DA2)
      await planFesthalten(tx, [Number(req.params.dayId)], heuteISO())
      const result = await tx.run(`INSERT INTO daily_reports (shoot_day_id, date, call_time, first_shot, lunch_in, lunch_out, wrap, scenes_completed, scenes_partial, pages_shot, total_setups, camera_rolls, sound_rolls, notes, production_notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [req.params.dayId, date, call_time, first_shot, lunch_in, lunch_out, wrap, JSON.stringify(scenes_completed), JSON.stringify(scenes_partial), pages_shot, total_setups, camera_rolls, sound_rolls, notes, production_notes])
      return result.id
    })
  }

  // Gedrehte Filmzeit (AP E5): mitgeschickt gesetzt, sonst bleibt sie
  if (req.body?.screen_seconds_shot !== undefined) {
    await db.run('UPDATE daily_reports SET screen_seconds_shot = ? WHERE id = ?', [sekundenAus(req.body.screen_seconds_shot) ?? null, reportId])
  }
  if (muster.wert !== undefined) await db.run('UPDATE daily_reports SET dailies_url = ? WHERE id = ?', [muster.wert, reportId])

  // Gemessene Minuten je Szene liegen an der Verbindung Drehtag-Szene, nicht
  // am Bericht: eine Szene kann ueber mehrere Tage gedreht werden.
  if (scene_actuals && typeof scene_actuals === 'object') {
    for (const [sceneId, wert] of Object.entries(scene_actuals)) {
      const minuten = wert === null || wert === '' ? null : Number(wert)
      if (minuten !== null && (!Number.isFinite(minuten) || minuten < 0)) continue
      await db.run(
        'UPDATE shoot_day_scenes SET actual_minutes = ? WHERE shoot_day_id = ? AND scene_id = ?',
        [minuten, req.params.dayId, sceneId]
      )
    }
  }

  // Abgedreht im Bericht heißt abgedreht an der Szene (Fund 264)
  if (shootDay) {
    await abgedrehtAbgleichen(db, Number(shootDay.project_id), reportId, existing?.scenes_completed ?? '[]', scenes_completed)
  }

  res.json({ data: await getReport(reportId), error: null })
})

// PUT /api/daily-reports/:id
router.put('/daily-reports/:id', async (req, res) => {
  // Gemessen am 25.10.2026: Ein Bericht, den es nicht gibt, ergab 200 ohne Daten.
  const bisher = await db.get(
    `SELECT dr.id, dr.scenes_completed, sd.project_id FROM daily_reports dr
       JOIN shoot_days sd ON sd.id = dr.shoot_day_id WHERE dr.id = ?`,
    [req.params.id]
  ) as any
  if (!bisher) {
    return res.status(404).json({ data: null, error: 'Eintrag nicht gefunden' })
  }
  const { date, call_time, first_shot, lunch_in, lunch_out, wrap, scenes_completed, scenes_partial, pages_shot, total_setups, camera_rolls, sound_rolls, notes, production_notes } = req.body
  const zeitFehler = filmzeitFehler(req.body)
  if (zeitFehler) return res.status(400).json({ data: null, error: zeitFehler })
  const muster = musterAus(req.body)
  if (muster.fehler) return res.status(400).json({ data: null, error: muster.fehler })
  await db.run(`UPDATE daily_reports SET date=?, call_time=?, first_shot=?, lunch_in=?, lunch_out=?, wrap=?, scenes_completed=?, scenes_partial=?, pages_shot=?, total_setups=?, camera_rolls=?, sound_rolls=?, notes=?, production_notes=?, updated_at=datetime('now') WHERE id=?`, [date, call_time, first_shot, lunch_in, lunch_out, wrap, JSON.stringify(scenes_completed || []), JSON.stringify(scenes_partial || []), pages_shot, total_setups, camera_rolls, sound_rolls, notes, production_notes, req.params.id])
  if (req.body?.screen_seconds_shot !== undefined) {
    await db.run('UPDATE daily_reports SET screen_seconds_shot = ? WHERE id = ?', [sekundenAus(req.body.screen_seconds_shot) ?? null, req.params.id])
  }
  if (muster.wert !== undefined) await db.run('UPDATE daily_reports SET dailies_url = ? WHERE id = ?', [muster.wert, req.params.id])
  await abgedrehtAbgleichen(db, Number(bisher.project_id), Number(bisher.id), bisher.scenes_completed, scenes_completed || [])
  res.json({ data: await getReport(parseInt(req.params.id)), error: null })
})

export default router
