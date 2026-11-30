import { Router } from 'express'
import { genehmigungsMeldungen } from '../lib/genehmigungen'
import { fahrtenDerDispo } from './fahrdispo'
import { teileGanz, plusTage, TEIL_SPALTEN } from '../lib/board'
import { offeneCoverSets } from '../lib/coverSets'
import { arbeitszeitEinstellung } from '../lib/arbeitszeitProjekt'
import { pruefeTag, pruefeRuhezeit } from '../lib/arbeitszeit'
import { db } from '../db'
import { requireMember } from '../middleware/projectAuth'
import { ruhezeit } from '../lib/drehzeit'
import { heuteISO } from '../lib/datum'
import { sperrtagKonflikte } from '../lib/sperrtage'
import { ohneGagen } from '../lib/gagenschutz'
import { massgeblicheKalkulation, massgeblicherFinanzierungsplan, finanzierungsstand, ausKalkulation } from '../lib/kalkulation'
import { KEIN_DREHTAG_SQL } from '../lib/drehtage'
import { effektiveUnit, drehtagNameSql } from '../lib/units'
import {
  datumText, jugendschutzMeldungen, daemmerungsMeldungen, entfalleneMeldungen, vertragMeldungen, kalkulationsMeldungen,
  VERTRAG_TAGE, type Gruppe, type DaemmerungsTag,
} from '../lib/konflikte'
import { jugendschutzPersonen } from '../lib/jugendschutzProjekt'
import { sonnenzeiten, hatKoordinaten } from '../lib/sonne'
import { auswertung } from '../lib/ffaSchema'

const router = Router()

// All /projects/:projectId/* routes require membership
router.use('/projects/:projectId', requireMember)

/**
 * Eine Prüfung des Konfliktradars.
 *
 * Bisher verschluckte ein leeres catch um jede Prüfung jeden Fehler. Gemessen am
 * 26.09.2026: zwei Prüfungen scheiterten bei JEDEM Aufruf an Postgres-SQL
 * ("column c does not exist" - ein Alias in HAVING, erlaubt in SQLite, nicht
 * in Postgres). Der Radar meldete trotzdem seelenruhig "keine Konflikte".
 *
 * Eine Prüfung, die still ausfällt, ist schlimmer als keine: sie erzeugt
 * Vertrauen, das sie nicht deckt. Deshalb steht ein Ausfall jetzt im Log UND
 * im Ergebnis - der Radar sagt, was er nicht prüfen konnte.
 */
/** Seiten in Achteln als "1 7/8". */
function achtelText(achtel: number): string {
  const ganze = Math.floor(achtel / 8), rest = achtel % 8
  return ganze === 0 ? `${rest}/8` : rest === 0 ? String(ganze) : `${ganze} ${rest}/8`
}

async function pruefung(name: string, ziel: any[], fn: () => Promise<void>, gruppe: Gruppe = 'weitere') {
  const vorher = ziel.length
  try {
    await fn()
  } catch (e: any) {
    console.error(`[Konfliktradar] Prüfung "${name}" fehlgeschlagen:`, e?.message || e)
    ziel.push({
      severity: 'warning', category: 'Prüfung',
      message: `Prüfung „${name}" konnte nicht ausgeführt werden`,
      detail: String(e?.message || e).slice(0, 200),
      link: '',
    })
  }
  for (const k of ziel.slice(vorher)) k.gruppe ??= gruppe
}

/**
 * Die aktiven Drehtage mit Datum, je mit ihrer Unit und ihrem Namen ("Drehtag
 * 4", "2U Tag 3") - Grundlage der Prüfungen zwischen Units (AP C2). Erwartet
 * die Projektkennung als ersten Wert.
 */
const AKTIVE_TAGE = `
  WITH tage AS (
    SELECT sd.id, sd.date, sd.day_number, ${effektiveUnit('sd')} AS unit_id
      FROM shoot_days sd
     WHERE sd.project_id = ? AND sd.date <> '' AND sd.status NOT IN ${KEIN_DREHTAG_SQL}
  ), benannt AS (
    SELECT t.*, u.name AS unit_name, COALESCE(u.is_main, true) AS unit_is_main, ${drehtagNameSql('t', 'u')} AS name
      FROM tage t LEFT JOIN units u ON u.id = t.unit_id
  )`

router.get('/projects/:projectId/conflicts', async (req, res) => {
  const pid = req.params.projectId
  const conflicts: any[] = []

  // 1. Eine Szene an mehreren Tagen ist geteilt (AP E6): Ihre Teile müssen
  // zusammen die ganze Szene ergeben. Vorher war jede zweite Zeile ein Fehler.
  await pruefung('Teile einer Szene', conflicts, async () => {
    const geteilt = await db.all(`
      SELECT s.scene_number, s.title, s.eighths AS ganz, json_agg(sds.eighths) AS teile
      FROM shoot_day_scenes sds
      JOIN scenes s ON sds.scene_id = s.id
      JOIN shoot_days sd ON sds.shoot_day_id = sd.id
      WHERE sd.project_id = ?
      GROUP BY sds.scene_id, s.scene_number, s.title, s.eighths
      HAVING COUNT(sds.shoot_day_id) > 1
    `, [pid]) as any[]

    for (const s of geteilt) {
      const ganz = Number(s.ganz) || 0
      const { summe, ganz: vollstaendig } = teileGanz(s.teile ?? [], ganz)
      if (vollstaendig) continue
      conflicts.push({
        severity: 'warning', category: 'Drehplan',
        message: `Teile von Szene ${s.scene_number} „${s.title}" ergeben nicht die ganze Szene`,
        detail: `${(s.teile ?? []).length} Teile mit zusammen ${achtelText(summe)} von ${achtelText(ganz)} Seiten.`,
        link: 'drehplan'
      })
    }
  })

  // 2. Unscheduled scenes
  await pruefung('Nicht eingeplante Szenen', conflicts, async () => {
    const unscheduled = await db.all(`
      SELECT s.scene_number, s.title FROM scenes s
      WHERE s.project_id = ? AND NOT s.omitted
      AND s.id NOT IN (
        SELECT sds.scene_id FROM shoot_day_scenes sds
        JOIN shoot_days sd ON sds.shoot_day_id = sd.id WHERE sd.project_id = ?
      )
    `, [pid, pid]) as any[]

    if (unscheduled.length > 0) {
      conflicts.push({
        severity: 'warning', category: 'Drehplan',
        message: `${unscheduled.length} Szene(n) noch nicht im Drehplan`,
        detail: unscheduled.map(s => `Sz. ${s.scene_number}: ${s.title}`).join(', '),
        link: 'drehplan'
      })
    }
  })

  // 3. Empty shoot days
  await pruefung('Leere Drehtage', conflicts, async () => {
    const emptyDays = await db.all(`
      SELECT ${drehtagNameSql('sd', 'u')} AS name, sd.date FROM shoot_days sd
      LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
      WHERE sd.project_id = ?
      AND sd.id NOT IN (SELECT DISTINCT shoot_day_id FROM shoot_day_scenes)
      AND sd.status NOT IN ${KEIN_DREHTAG_SQL}
      ORDER BY sd.date, sd.day_number
    `, [pid]) as any[]

    emptyDays.forEach(d => {
      conflicts.push({
        severity: 'warning', category: 'Drehplan',
        message: `${d.name} (${datumText(d.date)}) enthält keine Szenen`,
        link: 'drehplan'
      })
    })
  })

  // 4. Cast without character
  await pruefung('Besetzung ohne Rolle', conflicts, async () => {
    const castNoChar = await db.all(`SELECT actor_name FROM cast WHERE project_id = ? AND character_id IS NULL`, [pid]) as any[]
    castNoChar.forEach(c => {
      conflicts.push({
        severity: 'info', category: 'Besetzung',
        message: `${c.actor_name} ist keiner Rolle zugewiesen`,
        link: 'besetzung'
      })
    })
  })

  // 5. Scenes without location
  await pruefung('Szenen ohne Motiv', conflicts, async () => {
    const scenesNoLoc = await db.all('SELECT scene_number, title FROM scenes WHERE project_id = ? AND location_id IS NULL AND NOT omitted', [pid]) as any[]
    if (scenesNoLoc.length > 0) {
      conflicts.push({
        severity: 'info', category: 'Motive',
        message: `${scenesNoLoc.length} Szene(n) ohne Motivzuweisung`,
        detail: scenesNoLoc.map(s => `Sz. ${s.scene_number}`).join(', '),
        link: 'motive'
      })
    }
  })

  // 6. Locations without address
  await pruefung('Motive ohne Adresse', conflicts, async () => {
    const locNoAddr = await db.all(`SELECT name FROM locations WHERE project_id = ? AND (address = '' OR address IS NULL)`, [pid]) as any[]
    locNoAddr.forEach(l => {
      conflicts.push({
        severity: 'info', category: 'Motive',
        message: `Motiv „${l.name}" hat keine Adresse`,
        link: 'motive'
      })
    })
  })

  // 7. Budget vs financing - nur für wer die Kalkulation sieht (lib/gagenschutz.ts)
  if (!ohneGagen(req)) await pruefung('Budget gegen Finanzierung', conflicts, async () => {
    // Lücke wie im Kopf des Finanzierungsplans (lib/kalkulation.ts, AP B2)
    const kalkulation = await massgeblicheKalkulation(pid)
    const budget = kalkulation ? { t: kalkulation.total_cents } : null
    const plan = await massgeblicherFinanzierungsplan(pid)
    // Rückstellungen und Beistellungen der Kalkulation finanzieren mit (AP E4)
    const aus = await ausKalkulation(pid)
    const financing = { t: (plan?.total_cents ?? 0) + aus.rueckstellungen_cents + aus.beistellungen_cents }
    const gap = finanzierungsstand([{ id: plan?.id ?? 0, amount_cents: financing.t, status: 'geplant' }], [], budget?.t || 0, '').luecke_cents
    if (gap > 5000) { // >50€ gap
      conflicts.push({
        severity: 'warning', category: 'Budget',
        message: `Finanzierungslücke von ${(gap / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}`,
        // Ohne Finanzierungsplan ist die Finanzierung 0 - vorher stand dort "NaN €".
        detail: `Budget (${((budget?.t || 0) / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}) übersteigt Finanzierung (${((financing?.t || 0) / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })})`,
        link: 'budget'
      })
    }
  })

  // 8. No budget versions at all
  if (!ohneGagen(req)) await pruefung('Fehlende Budgetfassung', conflicts, async () => {
    const budgetCount = await db.get(`SELECT COUNT(*) as c FROM budget_versions WHERE project_id = ?`, [pid]) as any
    if (!budgetCount || budgetCount.c === 0) {
      conflicts.push({
        severity: 'info', category: 'Budget',
        message: 'Noch keine Kalkulation erstellt',
        link: 'budget'
      })
    }
  })

  // 9. Scenes without any characters
  await pruefung('Szenen ohne Figuren', conflicts, async () => {
    const scenesNoChars = await db.all(`
      SELECT s.scene_number, s.title FROM scenes s
      WHERE s.project_id = ? AND NOT s.omitted
      AND s.id NOT IN (SELECT DISTINCT scene_id FROM scene_characters)
    `, [pid]) as any[]
    if (scenesNoChars.length > 0) {
      conflicts.push({
        severity: 'info', category: 'Szenen',
        message: `${scenesNoChars.length} Szene(n) ohne Figuren`,
        detail: scenesNoChars.map(s => `Sz. ${s.scene_number}`).join(', '),
        link: 'drehbuch'
      })
    }
  })

  // Arbeitszeit nach eingestellter Regel (AP B3): aus den Dispos, Call der
  // Person bis geplanter Drehschluss. Eine Meldung je Drehtag, nicht je Person.
  await pruefung('Arbeitszeit', conflicts, async () => {
    const e = await arbeitszeitEinstellung(db, pid)
    const zeilen = await db.all(`
      SELECT cse.person_type, cse.person_id, cse.call_time, cs.general_call, cs.planned_wrap, sd.id AS tag_id, sd.date, ${drehtagNameSql('sd', 'u')} AS tag
        FROM call_sheet_entries cse
        JOIN call_sheets cs ON cse.call_sheet_id = cs.id
        JOIN shoot_days sd ON cs.shoot_day_id = sd.id
        LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
       WHERE sd.project_id = ? AND sd.status NOT IN ${KEIN_DREHTAG_SQL}
       ORDER BY sd.date, sd.day_number`, [pid]) as any[]
    const namen = new Map<string, string>([
      ...((await db.all('SELECT id, actor_name AS name FROM "cast" WHERE project_id = ?', [pid])) as any[]).map((c): [string, string] => [`cast:${c.id}`, c.name]),
      ...((await db.all('SELECT id, name FROM crew WHERE project_id = ?', [pid])) as any[]).map((c): [string, string] => [`crew:${c.id}`, c.name]),
    ])
    const jeTag = new Map<number, { tag: string; datum: string; befunde: Map<string, string[]> }>()
    for (const z of zeilen) {
      const call = z.call_time ?? z.general_call
      const wrap = z.planned_wrap ?? e.defaultWrap
      for (const b of pruefeTag({ call, wrap }, e.regel)) {
        if (b.art === 'hinweis') continue
        const eintrag = jeTag.get(z.tag_id) ?? { tag: z.tag, datum: z.date, befunde: new Map<string, string[]>() }
        const schluessel = `${b.quelle}: ${b.art === 'verstoss' ? 'Verstoß' : 'zuschlagspflichtig'}`
        const name = namen.get(`${z.person_type}:${z.person_id}`)
        if (name) eintrag.befunde.set(schluessel, [...(eintrag.befunde.get(schluessel) ?? []), name])
        jeTag.set(z.tag_id, eintrag)
      }
    }
    for (const [tagId, { tag, datum, befunde }] of jeTag) {
      for (const [art, leute] of befunde) {
        conflicts.push({
          severity: art.includes('Verstoß') ? 'warning' : 'info', category: 'Arbeitszeit',
          message: `${tag} (${datumText(datum)}): ${leute.length} ${leute.length === 1 ? 'Person' : 'Personen'} über der Tagesarbeitszeit - ${art}`,
          detail: `Nach eingestellter Regel (${e.regel === 'tarif' ? 'Tarifvertrag' : 'Gesetz'}), geplant bis zum Drehschluss der Dispo, abzüglich der Mindestpause: ${leute.slice(0, 5).join(', ')}${leute.length > 5 ? ` und ${leute.length - 5} weitere` : ''}`,
          link: `tagesdispo/${tagId}`,
        })
      }
    }
    if (zeilen.length > 0 && !e.land) {
      conflicts.push({
        severity: 'info', category: 'Arbeitszeit',
        message: 'Bundesland nicht gesetzt',
        detail: 'Ohne Bundesland prüft CutSheet nur die bundesweiten Feiertage. Einstellen in den Stammdaten.',
        link: 'stammdaten',
      })
    }
  })

  // 10. Turnaround violations - cast called back before minimum rest
  await pruefung('Ruhezeit', conflicts, async () => {
    const einstellung = await arbeitszeitEinstellung(db, pid)
    const turnaroundMins = einstellung.ruhezeit

    // Get all call sheet entries for this project, joined to shoot day date
    const entries = await db.all(`
      SELECT cse.person_type, cse.person_id, cse.call_time, sd.id AS tag_id, sd.date, sd.day_number,
             cs.general_call, cs.planned_wrap
      FROM call_sheet_entries cse
      JOIN call_sheets cs ON cse.call_sheet_id = cs.id
      JOIN shoot_days sd ON cs.shoot_day_id = sd.id
      WHERE sd.project_id = ?
      ORDER BY cse.person_type, cse.person_id, sd.date ASC
    `, [pid]) as any[]

    // Group by person
    const byPerson: Record<string, any[]> = {}
    entries.forEach((e: any) => {
      const key = `${e.person_type}:${e.person_id}`
      if (!byPerson[key]) byPerson[key] = []
      byPerson[key].push(e)
    })

    // Also get daily reports for wrap times
    const reports = await db.all(`
      SELECT dr.wrap, dr.call_time, sd.date FROM daily_reports dr
      JOIN shoot_days sd ON dr.shoot_day_id = sd.id
      WHERE sd.project_id = ?
    `, [pid]) as any[]
    const wrapByDate: Record<string, number> = {}
    const callByDate: Record<string, number> = {}
    reports.forEach((r: any) => { wrapByDate[r.date] = r.wrap; callByDate[r.date] = r.call_time })

    // Namen einmal vorab laden statt je Verletzung eine Abfrage (N+1): bei
    // einer Großproduktion waren das über 2.000 Abfragen je Aufruf, und die
    // Seitenleiste fragt den Radar jede Minute ab.
    const [castNamen, crewNamen, komparsenNamen] = await Promise.all([
      db.all('SELECT id, actor_name AS name FROM cast WHERE project_id = ?', [pid]),
      db.all('SELECT id, name FROM crew WHERE project_id = ?', [pid]),
      db.all('SELECT id, name FROM extras WHERE project_id = ?', [pid]),
    ]) as [any[], any[], any[]]
    const namen = new Map<string, string>([
      ...castNamen.map((c): [string, string] => [`cast:${c.id}`, c.name]),
      ...crewNamen.map((c): [string, string] => [`crew:${c.id}`, c.name]),
      ...komparsenNamen.map((c): [string, string] => [`extra:${c.id}`, c.name]),
    ])

    // Eine Meldung je Person, nicht je Nacht: 45 Drehtage × 100 Leute hätten
    // sonst tausende Einzelwarnungen erzeugt, in denen die wichtigen untergehen.
    for (const [key, days] of Object.entries(byPerson)) {
      const verletzungen: Array<{ von: string; bis: string; stunden: number; tag: number; quelle: string }> = []
      for (let i = 0; i < days.length - 1; i++) {
        const today = days[i]
        const tomorrow = days[i + 1]
        // Only check consecutive calendar days
        const d1 = new Date(today.date), d2 = new Date(tomorrow.date)
        const diffDays = Math.round((d2.getTime() - d1.getTime()) / 86400000)
        if (diffDays !== 1) continue

        // Drehschluss: gemessen aus dem Tagesbericht, sonst der geplante der
        // Dispo, sonst der aus den Stammdaten (AP B3). Vorher Call plus acht
        // Stunden - eine Annahme, die keiner Einstellung folgte.
        const wrapToday = wrapByDate[today.date] ?? today.planned_wrap ?? einstellung.defaultWrap
        // Die Ruhezeit rechnet lib/arbeitszeit.ts (pruefeRuhezeit) - sie
        // braucht den Call des Drehtags, um einen Wrap nach Mitternacht zu
        // erkennen: ein Drehschluss um 02:00 steht als 120 in der Datenbank.
        const callToday = callByDate[today.date] ?? today.general_call
        const befund = pruefeRuhezeit(wrapToday, callToday, tomorrow.call_time, einstellung.regel, turnaroundMins)
        const restMins = ruhezeit(wrapToday, callToday, tomorrow.call_time)
        if (befund.length > 0 && restMins !== null) {
          verletzungen.push({ von: today.date, bis: tomorrow.date, stunden: Math.round(restMins / 60 * 10) / 10, tag: tomorrow.tag_id, quelle: befund[0].quelle })
        }
      }
      if (verletzungen.length === 0) continue
      const kuerzeste = verletzungen.reduce((a, v) => (v.stunden < a.stunden ? v : a))
      const liste = verletzungen.slice(0, 3).map(v => `${datumText(v.von)} → ${datumText(v.bis)}: ${v.stunden}h`).join('; ')
      conflicts.push({
        severity: 'warning', category: 'Ruhezeit',
        message: verletzungen.length === 1
          ? `Ruhezeit unterschritten: ${namen.get(key) || 'Unbekannt'}`
          : `Ruhezeit unterschritten: ${namen.get(key) || 'Unbekannt'} (${verletzungen.length}×)`,
        detail: `${liste}${verletzungen.length > 3 ? ` und ${verletzungen.length - 3} weitere` : ''}. Kürzeste Ruhezeit ${kuerzeste.stunden}h (Minimum: ${turnaroundMins / 60}h, ${kuerzeste.quelle})`,
        link: `tagesdispo/${kuerzeste.tag}`
      })
    }
  })

  // 11. Zwei Tage derselben Unit am selben Datum. Parallele Tage
  // verschiedener Units sind erlaubt (AP C2). Tage ohne Datum sind noch nicht
  // terminiert, kein Konflikt - vorher meldete der Radar für zwei davon
  // "Mehrere Drehtage am ".
  await pruefung('Mehrere Drehtage am selben Datum', conflicts, async () => {
    const sameDateDays = await db.all(`${AKTIVE_TAGE}
      SELECT date, MAX(unit_name) AS unit_name, BOOL_AND(unit_is_main) AS haupt, COUNT(*) AS c
        FROM benannt GROUP BY date, unit_id HAVING COUNT(*) > 1 ORDER BY date
    `, [pid]) as any[]
    sameDateDays.forEach(d => {
      conflicts.push({
        severity: 'warning', category: 'Drehplan',
        message: `Mehrere Drehtage am ${datumText(d.date)}${d.haupt ? '' : ` (${d.unit_name})`}`,
        detail: `${d.c} aktive Drehtage derselben Unit am selben Datum - Terminkonflikt prüfen.`,
        link: 'drehplan'
      })
    })
  }, 'ueberschneidung')

  // 11a. Dieselbe Figur am selben Datum in zwei Units (AP C2, R3): Niemand
  // steht an zwei Sets zugleich.
  await pruefung('Figur in zwei Units', conflicts, async () => {
    const doppelt = await db.all(`${AKTIVE_TAGE}
      SELECT ch.name AS figur, b.date, string_agg(DISTINCT b.name, ', ') AS tage
        FROM benannt b
        JOIN shoot_day_scenes sds ON sds.shoot_day_id = b.id
        JOIN scene_characters sc ON sc.scene_id = sds.scene_id
        JOIN characters ch ON ch.id = sc.character_id
       GROUP BY ch.id, ch.name, b.date
      HAVING COUNT(DISTINCT b.unit_id) > 1
       ORDER BY b.date, ch.name
    `, [pid]) as any[]
    for (const d of doppelt) {
      conflicts.push({
        severity: 'error', category: 'Drehplan',
        message: `${d.figur} dreht am ${datumText(d.date)} in zwei Units`,
        detail: `${d.tage} - dieselbe Figur kann nicht an zwei Sets zugleich spielen.`,
        link: 'drehplan',
      })
    }
  }, 'ueberschneidung')

  // 11b. Dasselbe Motiv am selben Datum in zwei Units: oft gewollt (Second
  // Unit dreht Totalen am selben Ort), deshalb nur ein Hinweis.
  await pruefung('Motiv in zwei Units', conflicts, async () => {
    const doppelt = await db.all(`${AKTIVE_TAGE}
      SELECT l.name AS motiv, b.date, string_agg(DISTINCT b.name, ', ') AS tage
        FROM benannt b
        JOIN shoot_day_scenes sds ON sds.shoot_day_id = b.id
        JOIN scenes s ON s.id = sds.scene_id
        JOIN locations l ON l.id = s.location_id
       GROUP BY l.id, l.name, b.date
      HAVING COUNT(DISTINCT b.unit_id) > 1
       ORDER BY b.date, l.name
    `, [pid]) as any[]
    for (const d of doppelt) {
      conflicts.push({
        severity: 'info', category: 'Motive',
        message: `Motiv „${d.motiv}" am ${datumText(d.date)} in zwei Units`,
        detail: `${d.tage} - beide Units am selben Ort: Platz, Parken und Ton absprechen.`,
        link: 'drehplan',
      })
    }
  }, 'ueberschneidung')

  // 11c. Dieselbe Person des Stabs auf zwei Dispos am selben Datum
  await pruefung('Stab auf zwei Dispos', conflicts, async () => {
    const doppelt = await db.all(`${AKTIVE_TAGE}
      SELECT c.name, b.date, string_agg(DISTINCT b.name, ', ') AS tage, MIN(b.id) AS tag_id
        FROM benannt b
        JOIN call_sheets cs ON cs.shoot_day_id = b.id
        JOIN call_sheet_entries e ON e.call_sheet_id = cs.id AND e.person_type = 'crew'
        JOIN crew c ON c.id = e.person_id
       GROUP BY c.id, c.name, b.date
      HAVING COUNT(DISTINCT b.id) > 1
       ORDER BY b.date, c.name
    `, [pid]) as any[]
    for (const d of doppelt) {
      conflicts.push({
        severity: 'error', category: 'Stab',
        message: `${d.name} steht am ${datumText(d.date)} auf zwei Dispos`,
        detail: `${d.tage} - aus einer der Dispos nehmen oder die Unit der Person prüfen.`,
        link: `tagesdispo/${d.tag_id}`,
      })
    }
  }, 'ueberschneidung')

  // 11d. Ein Tag nur mit Außenszenen, und das Projekt kennt kein offenes
  // Cover-Set (AP C5): bei Regen gibt es nichts zum Ausweichen
  await pruefung('Cover-Sets', conflicts, async () => {
    if ((await offeneCoverSets(db, pid)).length > 0) return
    const nurAussen = await db.all(`
      SELECT ${drehtagNameSql('sd', 'u')} AS name, sd.date FROM shoot_days sd
      LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
      WHERE sd.project_id = ? AND sd.status NOT IN ${KEIN_DREHTAG_SQL} AND sd.status <> 'Abgedreht'
        AND EXISTS (SELECT 1 FROM shoot_day_scenes sds WHERE sds.shoot_day_id = sd.id)
        AND NOT EXISTS (SELECT 1 FROM shoot_day_scenes sds JOIN scenes s ON s.id = sds.scene_id
                         WHERE sds.shoot_day_id = sd.id AND s.int_ext NOT ILIKE '%EXT%')
      ORDER BY sd.date, sd.day_number
    `, [pid]) as any[]
    for (const d of nurAussen) {
      conflicts.push({
        severity: 'info', category: 'Drehplan',
        message: `${d.name} (${datumText(d.date)}) hat nur Außenszenen und kein Cover-Set`,
        detail: 'Bei Schlechtwetter gibt es nichts zum Ausweichen. Eine Innenszene im Drehbuch als Cover-Set markieren.',
        link: 'drehbuch',
      })
    }
  })

  // 11e. Fahrdispo (AP E7): dasselbe Fahrzeug zweimal zur selben Abfahrt,
  // mehr Mitfahrende als Plätze
  await pruefung('Fahrdispo', conflicts, async () => {
    const dispos = await db.all(
      `SELECT cs.id, sd.id AS tag_id, ${drehtagNameSql('sd', 'u')} AS name, sd.date FROM call_sheets cs JOIN shoot_days sd ON sd.id = cs.shoot_day_id
        LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
       WHERE sd.project_id = ? AND EXISTS (SELECT 1 FROM call_sheet_rides r WHERE r.call_sheet_id = cs.id)
       ORDER BY sd.date, sd.day_number`, [pid]) as any[]
    for (const d of dispos) {
      for (const f of await fahrtenDerDispo(db, Number(d.id))) {
        for (const h of f.hinweise) {
          conflicts.push({ severity: 'warning', category: 'Fahrdispo', message: `${d.name} (${datumText(d.date)}): ${h}`, detail: [f.vehicle_name, f.from_place].filter(Boolean).join(' · '), link: `tagesdispo/${d.tag_id}`,
            // Dasselbe Fahrzeug zweimal ist eine Überschneidung, zu wenige Plätze nicht
            ...(/andere Fahrt/.test(h) ? { gruppe: 'ueberschneidung' } : {}) })
        }
      }
    }
  })

  // 12. Besetzung an einem Drehtag, an dem sie gesperrt ist. Vorher sah das
  // nur die Sperrtage-Seite; Seitenleiste und Hauptseite zählten es nicht.
  await pruefung('Sperrtage', conflicts, async () => {
    for (const k of await sperrtagKonflikte(db, Number(pid))) {
      conflicts.push({
        severity: 'error', category: 'Besetzung',
        message: `${k.cast_name} ist am ${datumText(k.shoot_day.date)} gesperrt`,
        detail: `Drehtag ${k.shoot_day.day_number}${k.blackout.reason ? ` - ${k.blackout.reason}` : ''}`,
        link: 'sperrtage',
      })
    }
  }, 'nicht_verfuegbar')

  // 13. Drehgenehmigungen (AP C3): Drehtag an einem Motiv mit "Genehmigung
  // nötig" ohne vorliegende Genehmigung, die das Datum abdeckt
  await pruefung('Genehmigungen', conflicts, async () => {
    const meldungen = (await genehmigungsMeldungen([Number(pid)], heuteISO())).get(Number(pid)) ?? []
    for (const m of meldungen) {
      conflicts.push({
        severity: m.schwere === 'fehler' ? 'error' : m.schwere === 'warnung' ? 'warning' : 'info', category: 'Motive',
        message: `Keine Genehmigung für „${m.motiv}" am ${datumText(m.datum)}`,
        detail: `Drehtag ${m.day_number}${m.tage_bis > 0 ? ` in ${m.tage_bis} ${m.tage_bis === 1 ? 'Tag' : 'Tagen'}` : m.tage_bis === 0 ? ', heute' : ''} - am Motiv ist eine Genehmigung nötig, keine mit Status „liegt vor" deckt das Datum.`,
        link: 'motive',
      })
    }
  }, 'nicht_verfuegbar')

  // 14. Jugendschutz - dieselbe Aufbereitung wie die Jugendschutz-Seite (AP D7)
  await pruefung('Jugendschutz', conflicts, async () => {
    conflicts.push(...jugendschutzMeldungen(await jugendschutzPersonen(db, Number(pid), heuteISO())))
  }, 'nicht_verfuegbar')

  // 15. Dämmerung: Drehzeit der Dämmerungsszenen gegen das Licht am Motiv
  await pruefung('Dämmerung', conflicts, async () => {
    const zeilen = await db.all(`
      SELECT sd.id AS tag_id, ${drehtagNameSql('sd', 'u')} AS tag, sd.date, s.scene_number, s.day_night, s.day_for_night,
             ${TEIL_SPALTEN},
             l.name AS motiv, l.lat, l.lng, dl.name AS dispo_motiv, dl.lat AS dispo_lat, dl.lng AS dispo_lng
        FROM shoot_days sd
        JOIN shoot_day_scenes sds ON sds.shoot_day_id = sd.id
        JOIN scenes s ON s.id = sds.scene_id AND NOT s.omitted
        LEFT JOIN locations l ON l.id = s.location_id
        LEFT JOIN call_sheets cs ON cs.shoot_day_id = sd.id
        LEFT JOIN locations dl ON dl.id = cs.location_id
        LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
       WHERE sd.project_id = ? AND sd.date <> '' AND sd.status NOT IN ${KEIN_DREHTAG_SQL} AND sd.status <> 'Abgedreht'
       ORDER BY sd.date, sd.day_number, sds.sort_order`, [pid]) as any[]
    const tage = new Map<number, any[]>()
    for (const z of zeilen) tage.set(z.tag_id, [...(tage.get(z.tag_id) ?? []), z])
    const geprueft: DaemmerungsTag[] = [...tage.values()].map((eigene) => {
      // Das Motiv des Tages: das der Dispo, sonst das erste seiner Szenen mit Koordinaten
      const ort = [{ name: eigene[0].dispo_motiv, lat: eigene[0].dispo_lat, lng: eigene[0].dispo_lng }, ...eigene.map((z) => ({ name: z.motiv, lat: z.lat, lng: z.lng }))]
        .find((o) => hatKoordinaten(o.lat, o.lng))
      const { aufgang, untergang } = sonnenzeiten(String(eigene[0].date).slice(0, 10), ort?.lat, ort?.lng)
      return {
        name: eigene[0].tag, datum: String(eigene[0].date).slice(0, 10), sonne: { aufgang, untergang, ort: ort?.name ?? null },
        szenen: eigene.map((z) => ({ nummer: z.scene_number, day_night: z.day_night, minuten: Number(z.estimated_minutes) || 0, day_for_night: z.day_for_night === true })),
      }
    })
    conflicts.push(...daemmerungsMeldungen(geprueft))
  })

  // 16. Entfallene Szene (AP A3) noch im Drehplan - etwa aus einer alten Version
  await pruefung('Entfallene Szenen', conflicts, async () => {
    conflicts.push(...entfalleneMeldungen(await db.all(`
      SELECT s.scene_number, s.title, sd.date, ${drehtagNameSql('sd', 'u')} AS tag
        FROM shoot_day_scenes sds
        JOIN scenes s ON s.id = sds.scene_id AND s.omitted
        JOIN shoot_days sd ON sd.id = sds.shoot_day_id
        LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
       WHERE sd.project_id = ? AND sd.status NOT IN ${KEIN_DREHTAG_SQL} AND sd.status <> 'Abgedreht'
       ORDER BY sd.date, sd.day_number`, [pid]) as any[]))
  })

  // 17. Auf einer Dispo der nächsten 14 Tage ohne bestätigten Vertrag - nur
  // für die Produktion (lib/gagenschutz.ts). Bestätigt ist auch, wessen
  // unterschriebenes Exemplar am Vertrag liegt (AP A5). Gruppen der
  // Komparserie schließen keinen Vertrag (AP C1).
  if (!ohneGagen(req)) await pruefung('Verträge', conflicts, async () => {
    const heute = heuteISO()
    const ohne = await db.all(`
      SELECT p.name, MIN(sd.date) AS datum
        FROM call_sheet_entries e
        JOIN call_sheets cs ON cs.id = e.call_sheet_id
        JOIN shoot_days sd ON sd.id = cs.shoot_day_id
        JOIN (SELECT 'cast' AS art, id, actor_name AS name FROM "cast" WHERE project_id = ?
              UNION ALL SELECT 'crew', id, name FROM crew WHERE project_id = ?
              UNION ALL SELECT 'extra', id, name FROM extras WHERE project_id = ? AND NOT is_group) p
          ON p.art = e.person_type AND p.id = e.person_id
       WHERE sd.project_id = ? AND sd.status NOT IN ${KEIN_DREHTAG_SQL} AND sd.status <> 'Abgedreht'
         AND sd.date >= ? AND sd.date <= ?
         AND NOT EXISTS (
           SELECT 1 FROM contracts v
            WHERE v.project_id = sd.project_id AND v.person_type = e.person_type AND v.person_id = e.person_id
              AND (v.status = 'bestaetigt' OR EXISTS (
                SELECT 1 FROM project_files f WHERE f.project_id = v.project_id AND f.entity_type = 'contract'
                   AND f.entity_id = v.id AND f.kind = 'vertrag' AND f.deleted_at IS NULL)))
       GROUP BY p.art, p.id, p.name
       ORDER BY MIN(sd.date), p.name`,
      [pid, pid, pid, pid, heute, plusTage(heute, VERTRAG_TAGE)]) as any[]
    conflicts.push(...vertragMeldungen(ohne.map((o) => ({ name: o.name || 'Ohne Namen', datum: o.datum }))))
  })

  // 18. Unvollständige Kalkulation im FFA-Schema (AP B1), nur Produktion
  if (!ohneGagen(req)) await pruefung('Kalkulation', conflicts, async () => {
    const k = await massgeblicheKalkulation(pid)
    if (!k || k.schema !== 'ffa') return
    const version = await db.get('SELECT * FROM budget_versions WHERE id = ?', [k.id]) as any
    const zeilen = await db.all('SELECT cost_group, social, total_cents FROM budget_lines WHERE budget_version_id = ?', [k.id]) as any[]
    conflicts.push(...kalkulationsMeldungen({ name: k.name, hinweise: auswertung(zeilen, version).hinweise }))
  })

  res.json({ data: conflicts, error: null })
})

export default router
