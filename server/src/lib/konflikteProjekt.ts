/**
 * Die Prüfungen des Konfliktradars für ein Projekt (Dashboard-Plan, AP DA3).
 * Vorher standen sie in routes/conflicts.ts; jetzt lesen der Radar und
 * später das Dashboard von hier. Die reinen Rechnungen stehen in
 * lib/konflikte.ts.
 *
 * Jede Meldung trägt Code, Werte, Datum und Drehtag. Vergangen ist, was vor
 * `heute` liegt (Entscheidung E6): Seitenleiste und Dashboard zählen es
 * nicht, der Radar zeigt es zugeklappt.
 */
import { genehmigungsMeldungen } from './genehmigungen'
import { fahrtenDerDispo } from '../routes/fahrdispo'
import { fahrtBefundText } from './fahrdispo'
import { teileGanz, plusTage, TEIL_SPALTEN } from './board'
import { offeneCoverSets } from './coverSets'
import { arbeitszeitEinstellung } from './arbeitszeitProjekt'
import { pruefeTag, pruefeRuhezeit } from './arbeitszeit'
import type { db as Datenbank } from '../db'
import { ruhezeit } from './drehzeit'
import { sperrtagKonflikte } from './sperrtage'
import { massgeblicheKalkulation, massgeblicherFinanzierungsplan, finanzierungsstand, ausKalkulation } from './kalkulation'
import { KEIN_DREHTAG_SQL } from './drehtage'
import { effektiveUnit, drehtagNameSql, unitKuerzelSql } from './units'
import {
  datumText, tagDatum, tagWert, naechstesDatum, mitVergangen, jugendschutzMeldungen, daemmerungsMeldungen,
  entfalleneMeldungen, vertragMeldungen, kalkulationsMeldungen, ruhezeitMeldung,
  VERTRAG_TAGE, type Gruppe, type DaemmerungsTag, type Meldung, type RuhezeitVerletzung,
} from './konflikte'
import { jugendschutzPersonen } from './jugendschutzProjekt'
import { sonnenzeiten } from './sonne'
import { punktDesMotivs } from './ortPunkt'
import { auswertung } from './ffaSchema'

/** Seiten in Achteln als "1 7/8". */
function achtelText(achtel: number): string {
  const ganze = Math.floor(achtel / 8), rest = achtel % 8
  return ganze === 0 ? `${rest}/8` : rest === 0 ? String(ganze) : `${ganze} ${rest}/8`
}

/** Der Drehtag eines Datums, wenn es unter den Tagen genau einer ist. */
function tagAmDatum(tage: Array<{ id: unknown; date: unknown }>, datum: string | null): number | null {
  const am = datum === null ? [] : tage.filter((t) => tagDatum(t.date) === datum)
  return am.length === 1 ? Number(am[0].id) : null
}

const euro = (cent: number) => (cent / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })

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
async function pruefung(name: string, ziel: Meldung[], fn: () => Promise<void>, gruppe: Gruppe = 'weitere') {
  const vorher = ziel.length
  try {
    await fn()
  } catch (e: any) {
    console.error(`[Konfliktradar] Prüfung "${name}" fehlgeschlagen:`, e?.message || e)
    const fehler = String(e?.message || e).slice(0, 200)
    ziel.push({
      severity: 'warning', category: 'Prüfung', code: 'pruefung_ausgefallen',
      message: `Prüfung „${name}" konnte nicht ausgeführt werden`,
      detail: fehler,
      link: '',
      werte: { pruefung: name, fehler }, datum: null, drehtag_id: null,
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
    SELECT t.*, u.name AS unit_name, COALESCE(u.is_main, true) AS unit_is_main, ${drehtagNameSql('t', 'u')} AS name,
           ${unitKuerzelSql('u')} AS unit_kuerzel
      FROM tage t LEFT JOIN units u ON u.id = t.unit_id
  )`

/** Die Tage einer Meldung zwischen Units als Werte, für "Drehtag 4, 2U Tag 1" in der Sprache des Clients. */
const TAG_WERTE = `jsonb_agg(DISTINCT jsonb_build_object('nr', b.day_number, 'unit', b.unit_kuerzel)) AS tag_werte`

export async function ladeKonflikte(
  z: typeof Datenbank, projektId: number, { ohneGagen, heute }: { ohneGagen: boolean; heute: string },
): Promise<Meldung[]> {
  const pid = projektId
  const conflicts: Meldung[] = []

  // 1. Eine Szene an mehreren Tagen ist geteilt (AP E6): Ihre Teile müssen
  // zusammen die ganze Szene ergeben. Vorher war jede zweite Zeile ein Fehler.
  await pruefung('Teile einer Szene', conflicts, async () => {
    const geteilt = await z.all(`
      SELECT s.scene_number, s.title, s.eighths AS ganz, json_agg(sds.eighths) AS teile,
             json_agg(json_build_object('id', sd.id, 'date', sd.date)) AS tage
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
      const tage = (s.tage ?? []) as Array<{ id: number; date: string }>
      const datum = naechstesDatum(tage.map((t) => t.date), heute)
      conflicts.push({
        severity: 'warning', category: 'Drehplan', code: 'teile_unvollstaendig',
        message: `Teile von Szene ${s.scene_number} „${s.title}" ergeben nicht die ganze Szene`,
        detail: `${(s.teile ?? []).length} Teile mit zusammen ${achtelText(summe)} von ${achtelText(ganz)} Seiten.`,
        link: 'drehplan',
        werte: { nummer: s.scene_number, titel: s.title, teile: (s.teile ?? []).length, summe, ganz },
        datum, drehtag_id: tagAmDatum(tage, datum),
      })
    }
  })

  // 2. Unscheduled scenes
  await pruefung('Nicht eingeplante Szenen', conflicts, async () => {
    const unscheduled = await z.all(`
      SELECT s.scene_number, s.title FROM scenes s
      WHERE s.project_id = ? AND NOT s.omitted
      AND s.id NOT IN (
        SELECT sds.scene_id FROM shoot_day_scenes sds
        JOIN shoot_days sd ON sds.shoot_day_id = sd.id WHERE sd.project_id = ?
      )
    `, [pid, pid]) as any[]

    if (unscheduled.length > 0) {
      conflicts.push({
        severity: 'warning', category: 'Drehplan', code: 'szenen_nicht_eingeplant',
        message: `${unscheduled.length} Szene(n) noch nicht im Drehplan`,
        detail: unscheduled.map(s => `Sz. ${s.scene_number}: ${s.title}`).join(', '),
        link: 'drehplan',
        werte: { n: unscheduled.length, szenen: unscheduled.map((s) => ({ nummer: s.scene_number, titel: s.title })) },
        datum: null, drehtag_id: null,
      })
    }
  })

  // 3. Empty shoot days
  await pruefung('Leere Drehtage', conflicts, async () => {
    const emptyDays = await z.all(`
      SELECT sd.id, sd.day_number, ${unitKuerzelSql('u')} AS unit, ${drehtagNameSql('sd', 'u')} AS name, sd.date FROM shoot_days sd
      LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
      WHERE sd.project_id = ?
      AND sd.id NOT IN (SELECT DISTINCT shoot_day_id FROM shoot_day_scenes)
      AND sd.status NOT IN ${KEIN_DREHTAG_SQL}
      ORDER BY sd.date, sd.day_number
    `, [pid]) as any[]

    emptyDays.forEach(d => {
      conflicts.push({
        severity: 'warning', category: 'Drehplan', code: 'drehtag_leer',
        message: `${d.name} (${datumText(d.date)}) enthält keine Szenen`,
        link: 'drehplan',
        werte: { tag: tagWert(d.day_number, d.unit), datum: tagDatum(d.date) },
        datum: tagDatum(d.date), drehtag_id: Number(d.id),
      })
    })
  })

  // 4. Cast without character
  await pruefung('Besetzung ohne Rolle', conflicts, async () => {
    const castNoChar = await z.all(`SELECT actor_name FROM cast WHERE project_id = ? AND character_id IS NULL`, [pid]) as any[]
    castNoChar.forEach(c => {
      conflicts.push({
        severity: 'info', category: 'Besetzung', code: 'besetzung_ohne_rolle',
        message: `${c.actor_name} ist keiner Rolle zugewiesen`,
        link: 'besetzung',
        werte: { name: c.actor_name }, datum: null, drehtag_id: null,
      })
    })
  })

  // 5. Scenes without location
  await pruefung('Szenen ohne Motiv', conflicts, async () => {
    const scenesNoLoc = await z.all('SELECT scene_number, title FROM scenes WHERE project_id = ? AND location_id IS NULL AND NOT omitted', [pid]) as any[]
    if (scenesNoLoc.length > 0) {
      conflicts.push({
        severity: 'info', category: 'Motive', code: 'szenen_ohne_motiv',
        message: `${scenesNoLoc.length} Szene(n) ohne Motivzuweisung`,
        detail: scenesNoLoc.map(s => `Sz. ${s.scene_number}`).join(', '),
        link: 'motive',
        werte: { n: scenesNoLoc.length, nummern: scenesNoLoc.map((s) => s.scene_number) }, datum: null, drehtag_id: null,
      })
    }
  })

  // 6. Locations without address
  await pruefung('Motive ohne Adresse', conflicts, async () => {
    const locNoAddr = await z.all(`SELECT name FROM locations WHERE project_id = ? AND (address = '' OR address IS NULL)`, [pid]) as any[]
    locNoAddr.forEach(l => {
      conflicts.push({
        severity: 'info', category: 'Motive', code: 'motiv_ohne_adresse',
        message: `Motiv „${l.name}" hat keine Adresse`,
        link: 'motive',
        werte: { motiv: l.name }, datum: null, drehtag_id: null,
      })
    })
  })

  // 7. Budget vs financing - nur für wer die Kalkulation sieht (lib/gagenschutz.ts)
  if (!ohneGagen) await pruefung('Budget gegen Finanzierung', conflicts, async () => {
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
        severity: 'warning', category: 'Budget', code: 'finanzierungsluecke',
        message: `Finanzierungslücke von ${euro(gap)}`,
        // Ohne Finanzierungsplan ist die Finanzierung 0 - vorher stand dort "NaN €".
        detail: `Budget (${euro(budget?.t || 0)}) übersteigt Finanzierung (${euro(financing?.t || 0)})`,
        link: 'budget',
        werte: { luecke_cents: gap, budget_cents: budget?.t || 0, finanzierung_cents: financing?.t || 0 },
        datum: null, drehtag_id: null,
      })
    }
  })

  // 8. No budget versions at all
  if (!ohneGagen) await pruefung('Fehlende Budgetfassung', conflicts, async () => {
    const budgetCount = await z.get(`SELECT COUNT(*) as c FROM budget_versions WHERE project_id = ?`, [pid]) as any
    if (!budgetCount || budgetCount.c === 0) {
      conflicts.push({
        severity: 'info', category: 'Budget', code: 'keine_kalkulation',
        message: 'Noch keine Kalkulation erstellt',
        link: 'budget',
        werte: {}, datum: null, drehtag_id: null,
      })
    }
  })

  // 9. Scenes without any characters
  await pruefung('Szenen ohne Figuren', conflicts, async () => {
    const scenesNoChars = await z.all(`
      SELECT s.scene_number, s.title FROM scenes s
      WHERE s.project_id = ? AND NOT s.omitted
      AND s.id NOT IN (SELECT DISTINCT scene_id FROM scene_characters)
    `, [pid]) as any[]
    if (scenesNoChars.length > 0) {
      conflicts.push({
        severity: 'info', category: 'Szenen', code: 'szenen_ohne_figuren',
        message: `${scenesNoChars.length} Szene(n) ohne Figuren`,
        detail: scenesNoChars.map(s => `Sz. ${s.scene_number}`).join(', '),
        link: 'drehbuch',
        werte: { n: scenesNoChars.length, nummern: scenesNoChars.map((s) => s.scene_number) }, datum: null, drehtag_id: null,
      })
    }
  })

  // Arbeitszeit nach eingestellter Regel (AP B3): aus den Dispos, Call der
  // Person bis geplanter Drehschluss. Eine Meldung je Drehtag, nicht je Person.
  await pruefung('Arbeitszeit', conflicts, async () => {
    const e = await arbeitszeitEinstellung(z, pid)
    const zeilen = await z.all(`
      SELECT cse.person_type, cse.person_id, cse.call_time, cs.general_call, cs.planned_wrap, sd.id AS tag_id, sd.date, sd.day_number,
             ${unitKuerzelSql('u')} AS unit, ${drehtagNameSql('sd', 'u')} AS tag
        FROM call_sheet_entries cse
        JOIN call_sheets cs ON cse.call_sheet_id = cs.id
        JOIN shoot_days sd ON cs.shoot_day_id = sd.id
        LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
       WHERE sd.project_id = ? AND sd.status NOT IN ${KEIN_DREHTAG_SQL}
       ORDER BY sd.date, sd.day_number`, [pid]) as any[]
    const namen = new Map<string, string>([
      ...((await z.all('SELECT id, actor_name AS name FROM "cast" WHERE project_id = ?', [pid])) as any[]).map((c): [string, string] => [`cast:${c.id}`, c.name]),
      ...((await z.all('SELECT id, name FROM crew WHERE project_id = ?', [pid])) as any[]).map((c): [string, string] => [`crew:${c.id}`, c.name]),
    ])
    type Befund = { quelle: string; art: 'verstoss' | 'zuschlag'; leute: string[] }
    const jeTag = new Map<number, { tag: string; nr: number; unit: string | null; datum: string; befunde: Map<string, Befund> }>()
    for (const r of zeilen) {
      const call = r.call_time ?? r.general_call
      const wrap = r.planned_wrap ?? e.defaultWrap
      for (const b of pruefeTag({ call, wrap }, e.regel)) {
        if (b.art === 'hinweis') continue
        const eintrag = jeTag.get(r.tag_id) ?? { tag: r.tag, nr: r.day_number, unit: r.unit, datum: r.date, befunde: new Map<string, Befund>() }
        const schluessel = `${b.quelle}: ${b.art}`
        const name = namen.get(`${r.person_type}:${r.person_id}`)
        const befund = eintrag.befunde.get(schluessel) ?? { quelle: b.quelle, art: b.art, leute: [] }
        if (name) eintrag.befunde.set(schluessel, { ...befund, leute: [...befund.leute, name] })
        jeTag.set(r.tag_id, eintrag)
      }
    }
    const regel = e.regel === 'tarif' ? 'tarif' : 'gesetz'
    for (const [tagId, { tag, nr, unit, datum, befunde }] of jeTag) {
      for (const { quelle, art, leute } of befunde.values()) {
        conflicts.push({
          severity: art === 'verstoss' ? 'warning' : 'info', category: 'Arbeitszeit', code: 'arbeitszeit',
          message: `${tag} (${datumText(datum)}): ${leute.length} ${leute.length === 1 ? 'Person' : 'Personen'} über der Tagesarbeitszeit - ${quelle}: ${art === 'verstoss' ? 'Verstoß' : 'zuschlagspflichtig'}`,
          detail: `Nach eingestellter Regel (${regel === 'tarif' ? 'Tarifvertrag' : 'Gesetz'}), geplant bis zum Drehschluss der Dispo, abzüglich der Mindestpause: ${leute.slice(0, 5).join(', ')}${leute.length > 5 ? ` und ${leute.length - 5} weitere` : ''}`,
          link: `tagesdispo/${tagId}`,
          werte: { tag: tagWert(nr, unit), datum: tagDatum(datum), n: leute.length, quelle, art, regel, namen: leute.slice(0, 5), weitere: Math.max(0, leute.length - 5) },
          datum: tagDatum(datum), drehtag_id: Number(tagId),
        })
      }
    }
    if (zeilen.length > 0 && !e.land) {
      conflicts.push({
        severity: 'info', category: 'Arbeitszeit', code: 'bundesland_fehlt',
        message: 'Bundesland nicht gesetzt',
        detail: 'Ohne Bundesland prüft CutSheet nur die bundesweiten Feiertage. Einstellen in den Stammdaten.',
        link: 'stammdaten',
        werte: {}, datum: null, drehtag_id: null,
      })
    }
  })

  // 10. Turnaround violations - cast called back before minimum rest
  await pruefung('Ruhezeit', conflicts, async () => {
    const einstellung = await arbeitszeitEinstellung(z, pid)
    const turnaroundMins = einstellung.ruhezeit

    // Get all call sheet entries for this project, joined to shoot day date
    const entries = await z.all(`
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
    const reports = await z.all(`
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
      z.all('SELECT id, actor_name AS name FROM cast WHERE project_id = ?', [pid]),
      z.all('SELECT id, name FROM crew WHERE project_id = ?', [pid]),
      z.all('SELECT id, name FROM extras WHERE project_id = ?', [pid]),
    ]) as [any[], any[], any[]]
    const namen = new Map<string, string>([
      ...castNamen.map((c): [string, string] => [`cast:${c.id}`, c.name]),
      ...crewNamen.map((c): [string, string] => [`crew:${c.id}`, c.name]),
      ...komparsenNamen.map((c): [string, string] => [`extra:${c.id}`, c.name]),
    ])

    // Eine Meldung je Person, nicht je Nacht (lib/konflikte.ts, ruhezeitMeldung)
    for (const [key, days] of Object.entries(byPerson)) {
      const verletzungen: RuhezeitVerletzung[] = []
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
      conflicts.push(ruhezeitMeldung(namen.get(key) || 'Unbekannt', verletzungen, turnaroundMins, heute))
    }
  })

  // 11. Zwei Tage derselben Unit am selben Datum. Parallele Tage
  // verschiedener Units sind erlaubt (AP C2). Tage ohne Datum sind noch nicht
  // terminiert, kein Konflikt - vorher meldete der Radar für zwei davon
  // "Mehrere Drehtage am ".
  await pruefung('Mehrere Drehtage am selben Datum', conflicts, async () => {
    const sameDateDays = await z.all(`${AKTIVE_TAGE}
      SELECT date, MAX(unit_name) AS unit_name, BOOL_AND(unit_is_main) AS haupt, COUNT(*) AS c
        FROM benannt GROUP BY date, unit_id HAVING COUNT(*) > 1 ORDER BY date
    `, [pid]) as any[]
    sameDateDays.forEach(d => {
      conflicts.push({
        severity: 'warning', category: 'Drehplan', code: 'mehrere_tage',
        message: `Mehrere Drehtage am ${datumText(d.date)}${d.haupt ? '' : ` (${d.unit_name})`}`,
        detail: `${d.c} aktive Drehtage derselben Unit am selben Datum - Terminkonflikt prüfen.`,
        link: 'drehplan',
        werte: { datum: tagDatum(d.date), unit: d.haupt ? null : d.unit_name, anzahl: Number(d.c) },
        datum: tagDatum(d.date), drehtag_id: null,
      })
    })
  }, 'ueberschneidung')

  // 11a. Dieselbe Figur am selben Datum in zwei Units (AP C2, R3): Niemand
  // steht an zwei Sets zugleich.
  await pruefung('Figur in zwei Units', conflicts, async () => {
    const doppelt = await z.all(`${AKTIVE_TAGE}
      SELECT ch.name AS figur, b.date, string_agg(DISTINCT b.name, ', ') AS tage, ${TAG_WERTE}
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
        severity: 'error', category: 'Drehplan', code: 'figur_zwei_units',
        message: `${d.figur} dreht am ${datumText(d.date)} in zwei Units`,
        detail: `${d.tage} - dieselbe Figur kann nicht an zwei Sets zugleich spielen.`,
        link: 'drehplan',
        werte: { figur: d.figur, datum: tagDatum(d.date), tage: d.tag_werte }, datum: tagDatum(d.date), drehtag_id: null,
      })
    }
  }, 'ueberschneidung')

  // 11b. Dasselbe Motiv am selben Datum in zwei Units: oft gewollt (Second
  // Unit dreht Totalen am selben Ort), deshalb nur ein Hinweis.
  await pruefung('Motiv in zwei Units', conflicts, async () => {
    const doppelt = await z.all(`${AKTIVE_TAGE}
      SELECT l.name AS motiv, b.date, string_agg(DISTINCT b.name, ', ') AS tage, ${TAG_WERTE}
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
        severity: 'info', category: 'Motive', code: 'motiv_zwei_units',
        message: `Motiv „${d.motiv}" am ${datumText(d.date)} in zwei Units`,
        detail: `${d.tage} - beide Units am selben Ort: Platz, Parken und Ton absprechen.`,
        link: 'drehplan',
        werte: { motiv: d.motiv, datum: tagDatum(d.date), tage: d.tag_werte }, datum: tagDatum(d.date), drehtag_id: null,
      })
    }
  }, 'ueberschneidung')

  // 11c. Dieselbe Person des Stabs auf zwei Dispos am selben Datum
  await pruefung('Stab auf zwei Dispos', conflicts, async () => {
    const doppelt = await z.all(`${AKTIVE_TAGE}
      SELECT c.name, b.date, string_agg(DISTINCT b.name, ', ') AS tage, MIN(b.id) AS tag_id, ${TAG_WERTE}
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
        severity: 'error', category: 'Stab', code: 'stab_zwei_dispos',
        message: `${d.name} steht am ${datumText(d.date)} auf zwei Dispos`,
        detail: `${d.tage} - aus einer der Dispos nehmen oder die Unit der Person prüfen.`,
        link: `tagesdispo/${d.tag_id}`,
        werte: { name: d.name, datum: tagDatum(d.date), tage: d.tag_werte }, datum: tagDatum(d.date), drehtag_id: null,
      })
    }
  }, 'ueberschneidung')

  // 11d. Ein Tag nur mit Außenszenen, und das Projekt kennt kein offenes
  // Cover-Set (AP C5): bei Regen gibt es nichts zum Ausweichen
  await pruefung('Cover-Sets', conflicts, async () => {
    if ((await offeneCoverSets(z, pid)).length > 0) return
    const nurAussen = await z.all(`
      SELECT sd.id, sd.day_number, ${unitKuerzelSql('u')} AS unit, ${drehtagNameSql('sd', 'u')} AS name, sd.date FROM shoot_days sd
      LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
      WHERE sd.project_id = ? AND sd.status NOT IN ${KEIN_DREHTAG_SQL} AND sd.status <> 'Abgedreht'
        AND EXISTS (SELECT 1 FROM shoot_day_scenes sds WHERE sds.shoot_day_id = sd.id)
        AND NOT EXISTS (SELECT 1 FROM shoot_day_scenes sds JOIN scenes s ON s.id = sds.scene_id
                         WHERE sds.shoot_day_id = sd.id AND s.int_ext NOT ILIKE '%EXT%')
      ORDER BY sd.date, sd.day_number
    `, [pid]) as any[]
    for (const d of nurAussen) {
      conflicts.push({
        severity: 'info', category: 'Drehplan', code: 'nur_aussen_ohne_cover',
        message: `${d.name} (${datumText(d.date)}) hat nur Außenszenen und kein Cover-Set`,
        detail: 'Bei Schlechtwetter gibt es nichts zum Ausweichen. Eine Innenszene im Drehbuch als Cover-Set markieren.',
        link: 'drehbuch',
        werte: { tag: tagWert(d.day_number, d.unit), datum: tagDatum(d.date) }, datum: tagDatum(d.date), drehtag_id: Number(d.id),
      })
    }
  })

  // 11e. Fahrdispo (AP E7): dasselbe Fahrzeug zweimal zur selben Abfahrt,
  // mehr Mitfahrende als Plätze
  await pruefung('Fahrdispo', conflicts, async () => {
    const dispos = await z.all(
      `SELECT cs.id, sd.id AS tag_id, sd.day_number, ${unitKuerzelSql('u')} AS unit, ${drehtagNameSql('sd', 'u')} AS name, sd.date
         FROM call_sheets cs JOIN shoot_days sd ON sd.id = cs.shoot_day_id
        LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
       WHERE sd.project_id = ? AND EXISTS (SELECT 1 FROM call_sheet_rides r WHERE r.call_sheet_id = cs.id)
       ORDER BY sd.date, sd.day_number`, [pid]) as any[]
    for (const d of dispos) {
      for (const f of await fahrtenDerDispo(z, Number(d.id))) {
        const fahrt = [f.vehicle_name, f.from_place].filter(Boolean).join(' · ')
        for (const b of f.befunde) {
          const tag = tagWert(d.day_number, d.unit)
          conflicts.push({
            severity: 'warning', category: 'Fahrdispo',
            message: `${d.name} (${datumText(d.date)}): ${fahrtBefundText(b)}`, detail: fahrt, link: `tagesdispo/${d.tag_id}`,
            datum: tagDatum(d.date), drehtag_id: Number(d.tag_id),
            // Dasselbe Fahrzeug zweimal ist eine Überschneidung, zu wenige Plätze nicht
            ...(b.art === 'doppelt'
              ? { code: 'fahrzeug_doppelt' as const, gruppe: 'ueberschneidung' as const, werte: { tag, datum: tagDatum(d.date), abfahrt: b.abfahrt, fahrt } }
              : { code: 'zu_wenig_plaetze' as const, werte: { tag, datum: tagDatum(d.date), mitfahrende: b.mitfahrende, plaetze: b.plaetze, fahrt } }),
          })
        }
      }
    }
  })

  // 12. Besetzung an einem Drehtag, an dem sie gesperrt ist. Vorher sah das
  // nur die Sperrtage-Seite; Seitenleiste und Hauptseite zählten es nicht.
  await pruefung('Sperrtage', conflicts, async () => {
    for (const k of await sperrtagKonflikte(z, Number(pid))) {
      conflicts.push({
        severity: 'error', category: 'Besetzung', code: 'gesperrt',
        message: `${k.cast_name} ist am ${datumText(k.shoot_day.date)} gesperrt`,
        detail: `Drehtag ${k.shoot_day.day_number}${k.blackout.reason ? ` - ${k.blackout.reason}` : ''}`,
        link: 'sperrtage',
        werte: { name: k.cast_name, datum: tagDatum(k.shoot_day.date), nr: Number(k.shoot_day.day_number), grund: k.blackout.reason || '' },
        datum: tagDatum(k.shoot_day.date), drehtag_id: Number(k.shoot_day.id),
      })
    }
  }, 'nicht_verfuegbar')

  // 13. Drehgenehmigungen (AP C3): Drehtag an einem Motiv mit "Genehmigung
  // nötig" ohne vorliegende Genehmigung, die das Datum abdeckt
  await pruefung('Genehmigungen', conflicts, async () => {
    const meldungen = (await genehmigungsMeldungen([Number(pid)], heute)).get(Number(pid)) ?? []
    for (const m of meldungen) {
      conflicts.push({
        severity: m.schwere === 'fehler' ? 'error' : m.schwere === 'warnung' ? 'warning' : 'info', category: 'Motive', code: 'genehmigung_fehlt',
        message: `Keine Genehmigung für „${m.motiv}" am ${datumText(m.datum)}`,
        detail: `Drehtag ${m.day_number}${m.tage_bis > 0 ? ` in ${m.tage_bis} ${m.tage_bis === 1 ? 'Tag' : 'Tagen'}` : m.tage_bis === 0 ? ', heute' : ''} - am Motiv ist eine Genehmigung nötig, keine mit Status „liegt vor" deckt das Datum.`,
        link: 'motive',
        werte: { motiv: m.motiv, datum: m.datum, nr: m.day_number, tage_bis: m.tage_bis },
        datum: tagDatum(m.datum), drehtag_id: m.shoot_day_id,
      })
    }
  }, 'nicht_verfuegbar')

  // 14. Jugendschutz - dieselbe Aufbereitung wie die Jugendschutz-Seite (AP D7)
  await pruefung('Jugendschutz', conflicts, async () => {
    conflicts.push(...jugendschutzMeldungen(await jugendschutzPersonen(z, Number(pid), heute), heute))
  }, 'nicht_verfuegbar')

  // 15. Dämmerung: Drehzeit der Dämmerungsszenen gegen das Licht am Motiv
  await pruefung('Dämmerung', conflicts, async () => {
    const zeilen = await z.all(`
      SELECT sd.id AS tag_id, sd.day_number, ${unitKuerzelSql('u')} AS unit, ${drehtagNameSql('sd', 'u')} AS tag, sd.date,
             s.scene_number, s.day_night, s.day_for_night,
             ${TEIL_SPALTEN},
             l.name AS motiv, l.lat, l.lng, l.zip, l.country,
             dl.name AS dispo_motiv, dl.lat AS dispo_lat, dl.lng AS dispo_lng, dl.zip AS dispo_zip, dl.country AS dispo_country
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
    for (const r of zeilen) tage.set(r.tag_id, [...(tage.get(r.tag_id) ?? []), r])
    const geprueft: DaemmerungsTag[] = [...tage.values()].map((eigene) => {
      // Das Motiv des Tages: das der Dispo, sonst das erste seiner Szenen mit
      // einem Punkt (Koordinaten oder Postleitzahl, lib/ortPunkt.ts, AP DA10)
      const ort = [
        { name: eigene[0].dispo_motiv, lat: eigene[0].dispo_lat, lng: eigene[0].dispo_lng, zip: eigene[0].dispo_zip, country: eigene[0].dispo_country },
        ...eigene.map((r) => ({ name: r.motiv, lat: r.lat, lng: r.lng, zip: r.zip, country: r.country })),
      ].find((o) => punktDesMotivs(o))
      const { aufgang, untergang } = sonnenzeiten(String(eigene[0].date).slice(0, 10), ort)
      return {
        id: Number(eigene[0].tag_id), name: eigene[0].tag, tag: tagWert(eigene[0].day_number, eigene[0].unit),
        datum: String(eigene[0].date).slice(0, 10), sonne: { aufgang, untergang, ort: ort?.name ?? null },
        szenen: eigene.map((r) => ({ nummer: r.scene_number, day_night: r.day_night, minuten: Number(r.estimated_minutes) || 0, day_for_night: r.day_for_night === true })),
      }
    })
    conflicts.push(...daemmerungsMeldungen(geprueft))
  })

  // 16. Entfallene Szene (AP A3) noch im Drehplan - etwa aus einer alten Version
  await pruefung('Entfallene Szenen', conflicts, async () => {
    conflicts.push(...entfalleneMeldungen(await z.all(`
      SELECT s.scene_number, s.title, sd.date, sd.id AS tag_id, sd.day_number AS tag_nr, ${unitKuerzelSql('u')} AS tag_unit,
             ${drehtagNameSql('sd', 'u')} AS tag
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
  if (!ohneGagen) await pruefung('Verträge', conflicts, async () => {
    const ohne = await z.all(`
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
  if (!ohneGagen) await pruefung('Kalkulation', conflicts, async () => {
    const k = await massgeblicheKalkulation(pid)
    if (!k || k.schema !== 'ffa') return
    const version = await z.get('SELECT * FROM budget_versions WHERE id = ?', [k.id]) as any
    const zeilen = await z.all('SELECT cost_group, social, total_cents FROM budget_lines WHERE budget_version_id = ?', [k.id]) as any[]
    conflicts.push(...kalkulationsMeldungen({ name: k.name, hinweise: auswertung(zeilen, version).hinweise }))
  })

  return mitVergangen(conflicts, heute)
}
