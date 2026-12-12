import { Router, Request, Response } from 'express'
import { resolveAccent } from '../lib/pdfFonts'
import { db } from '../db'
import { personAngaben } from '../lib/person'
import { generatePdf } from './pdf'
import { requireMemberVia, projectIdFromTable } from '../middleware/projectAuth'
import {
  renderDocument, table, stats, section, definitions, paragraph, hint, fmtTime, fmtEighths,
} from '../lib/documentLayout'
import { heuteISO } from '../lib/datum'
import { plusTage, TEIL_SPALTEN } from '../lib/board'
import { effektiveUnit, drehtagName } from '../lib/units'
import { drehstand, istAktiv, istHaupt, type Drehstand } from '../lib/drehstand'
import { zeitText } from '../lib/vorstopp'
import { wetterDerTage } from '../services/wetter'
import { LAGE_DE, type Tageswetter } from '../lib/wetter'
import { koepfeLaden, kopfNamen } from '../lib/koepfe'

const router = Router()

// Der Brief nennt Namen, Call-Zeiten und Motivadressen - nur für Projektbeteiligte
router.use('/shoot-days/:dayId', requireMemberVia(projectIdFromTable('shoot_days', 'dayId')))


// GET /api/shoot-days/:dayId/morning-brief
// Returns JSON data for the briefing
router.get('/shoot-days/:dayId/morning-brief', async (req: Request, res: Response) => {
  const { dayId } = req.params
  const shootDay = await db.get('SELECT * FROM shoot_days WHERE id = ?', [dayId]) as any
  if (!shootDay) return res.status(404).json({ data: null, error: 'Drehtag nicht gefunden' })

  const project = await db.get('SELECT * FROM projects WHERE id = ?', [shootDay.project_id]) as any

  // Scenes for the day
  const scenes = await db.all(`
    SELECT s.*, COALESCE(sds.eighths, s.eighths) AS eighths, l.name as location_name, l.address, l.city, l.zip, l.lat, l.lng
    FROM shoot_day_scenes sds
    JOIN scenes s ON s.id = sds.scene_id
    LEFT JOIN locations l ON s.location_id = l.id
    WHERE sds.shoot_day_id = ?
    ORDER BY sds.sort_order ASC
  `, [dayId]) as any[]

  // Call sheet
  const callSheet = await db.get('SELECT * FROM call_sheets WHERE shoot_day_id = ?', [dayId]) as any
  const entries = callSheet
    ? await db.all('SELECT * FROM call_sheet_entries WHERE call_sheet_id = ? ORDER BY sort_order ASC', [callSheet.id]) as any[]
    : []

  // Enrich entries with names
  const enrichedEntries = await Promise.all(entries.map(async (e: any) => {
    const p = await personAngaben(e.person_type, e.person_id)
    return { ...e, name: p?.name || '', role: p?.rolle || '' }
  }))

  // First / last call times
  const callTimes = enrichedEntries.map((e: any) => e.call_time).filter(Boolean)
  const firstCall = callTimes.length > 0 ? Math.min(...callTimes) : null
  const generalCall = callSheet?.general_call ?? firstCall

  // Sun data (use first scene's location)
  let sunData: any = null
  const firstLocation = scenes.find((s: any) => s.lat && s.lng)
  if (firstLocation) {
    try {
      const SunCalc = require('suncalc')
      const date = new Date(shootDay.date)
      const times = SunCalc.getTimes(date, firstLocation.lat, firstLocation.lng)
      sunData = {
        sunrise: times.sunrise,
        sunset: times.sunset,
        golden_hour_morning: times.goldenHourEnd,
        golden_hour_evening: times.goldenHour,
      }
    } catch { /* suncalc optional */ }
  }

  // Catering
  const cateringPrefs = await db.all(`
    SELECT cp.*, c.actor_name as cast_name, cr.name as crew_name
    FROM catering_preferences cp
    LEFT JOIN "cast" c ON cp.person_type = 'cast' AND cp.person_id = c.id
    LEFT JOIN crew cr ON cp.person_type = 'crew' AND cp.person_id = cr.id
    WHERE cp.project_id = ?
  `, [shootDay.project_id]) as any[]

  const cateringSummary: Record<string, number> = {}
  for (const pref of cateringPrefs) {
    if (pref.dietary && pref.dietary !== 'keine') {
      cateringSummary[pref.dietary] = (cateringSummary[pref.dietary] || 0) + 1
    }
  }

  // Unique locations today
  const uniqueLocations = scenes.reduce((acc: any[], s: any) => {
    if (s.location_name && !acc.find(l => l.name === s.location_name)) {
      acc.push({ name: s.location_name, address: s.address, city: s.city, zip: s.zip })
    }
    return acc
  }, [])

  res.json({
    data: {
      // Regie aus dem Stab, sonst die alte Spalte (AP ST3)
      project: { title: project.title, director: kopfNamen(await koepfeLaden(db, shootDay.project_id)).regie },
      shoot_day: { id: shootDay.id, day_number: shootDay.day_number, date: shootDay.date, status: shootDay.status, notes: shootDay.notes },
      general_call: generalCall,
      first_scene: scenes[0] || null,
      last_scene: scenes[scenes.length - 1] || null,
      total_scenes: scenes.length,
      total_pages: scenes.reduce((sum: number, s: any) => sum + (s.eighths || 0), 0) / 8,
      locations: uniqueLocations,
      crew_count: enrichedEntries.filter((e: any) => e.person_type === 'crew').length,
      cast_count: enrichedEntries.filter((e: any) => e.person_type === 'cast').length,
      weather: callSheet?.weather_forecast || '',
      sunrise: callSheet?.sunrise || (sunData ? new Date(sunData.sunrise).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }) : ''),
      sunset: callSheet?.sunset || (sunData ? new Date(sunData.sunset).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }) : ''),
      golden_hour_morning: sunData ? new Date(sunData.golden_hour_morning).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }) : '',
      golden_hour_evening: sunData ? new Date(sunData.golden_hour_evening).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }) : '',
      catering_summary: cateringSummary,
      call_sheet: callSheet,
      top_entries: enrichedEntries.slice(0, 8),
    },
    error: null,
  })
})

/** DATE-Spalten kommen als Datum oder als Text: auf zehn Zeichen kürzen */
const isoTag = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 10)
/** Achtel als Seitenangabe; null Seiten heißen "0", nicht "-" */
const seiten = (achtel: number) => (achtel > 0 ? fmtEighths(achtel) : '0')
const mitZahl = (n: number, eins: string, mehr: string) => `${n} ${n === 1 ? eins : mehr}`
/** "Mi., 09.12.2026" - ein Kalendertag: Mittag UTC ist in Berlin derselbe Tag */
const kurzMitTag = (iso: string) => new Date(`${iso}T12:00:00Z`)
  .toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
/** Eckdaten als Zeilen: Beschriftung links, Wert rechts daneben */
const zeilen = (items: Array<{ label: string; value: any; wide?: boolean }>) => {
  const html = definitions(items)
  return html ? `<div class="zeilen">${html}</div>` : ''
}

/**
 * Ziel des Plans: eine Seite A4 bei bis zu neun Szenen. Gemessen am 07.12.2026
 * mit scripts/pdfprobe.ts: mit dem allgemeinen Satz 2 Seiten bei 3 Szenen und
 * 3 bei 9. Deshalb enger als die anderen Dokumente, Motive neben den
 * Call-Zeiten, und T/N so breit, dass "DÄMMERUNG" nicht in drei Teile bricht.
 */
const TAGESBLATT_CSS = `
  .doc-brand { margin-bottom: 6pt; }
  .doc-head { padding-bottom: 6pt; margin-bottom: 8pt; }
  .doc-title { font-size: 17pt; }
  .stats { margin-bottom: 8pt; }
  .stat { padding: 4pt 9pt 5pt; }
  .stat .v { font-size: 12pt; }
  .defs { margin-bottom: 6pt; }
  .sect { margin-bottom: 8pt; }
  .sect h2 { font-size: 10pt; margin-bottom: 2pt; }
  th { padding: 3pt 6pt; }
  td { padding: 2.5pt 6pt; font-size: 8.5pt; line-height: 1.3; }
  .text { line-height: 1.4; }
  .zwei { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14pt; }
  .zeilen .defs { gap: 2pt 0; }
  .zeilen .def.wide { display: flex; gap: 8pt; align-items: baseline; }
  .zeilen .def .k { flex: 0 0 120pt; font-size: 8pt; }
  .zeilen .def .v { margin-top: 0; font-size: 9pt; }
`

/**
 * Abschnitt "Stand des Drehs" im Tagesblatt (Plan "CutSheet Seitenaufbau -
 * Dashboard", AP DA8): Seiten, Tempo, der letzte gedrehte Tag gegen seinen
 * festgehaltenen Plan, ob die Tage reichen, Filmlänge. Dieselben Zahlen und
 * Rundungen wie die Kachel "Stand des Drehs" (nötig aufs Achtel aufgerundet,
 * Tempo gerundet). Ohne Tagesbericht gibt es kein Tempo, also keinen Abschnitt.
 */
export function standAbschnitt(s: Drehstand, e: { offeneSzenen: number; letzterTag: string | null; letzterGedreht: number | null }): string {
  if (s.tempo.berichte === 0) return ''
  const abweichung = (d: number) => (d > 0 ? `${seiten(d)} voraus` : d < 0 ? `${seiten(-d)} hinten` : 'im Plan')

  const tempo = [`bisher ${seiten(Math.round(s.tempo.jeTag ?? 0))} je Tag aus ${mitZahl(s.tempo.berichte, 'Tagesbericht', 'Tagesberichten')}`]
  if (s.noetig.jeTag !== null) tempo.push(`nötig ${seiten(Math.ceil(s.noetig.jeTag))} je Tag`)
  else if (e.offeneSzenen > 0) tempo.push(`kein Drehtag mehr, ${mitZahl(e.offeneSzenen, 'Szene', 'Szenen')} nicht abgedreht`)

  const g = s.planGegenIst.gestern
  const letzter = [
    g ? `geplant ${seiten(g.geplant)}, gedreht ${seiten(g.gedreht)}, ${abweichung(g.differenz)}`
      : e.letzterGedreht !== null ? `gedreht ${seiten(e.letzterGedreht)}` : null,
    s.setups.gestern ? mitZahl(s.setups.gestern, 'Setup', 'Setups') : null,
  ].filter(Boolean).join(', ')

  // Z6, erst ab drei Berichten
  const r = s.reichen
  const tage = r
    ? `${r.differenz === 0 ? 'Die Tage reichen' : r.differenz > 0 ? `${mitZahl(r.differenz, 'Tag', 'Tage')} Luft`
      : r.differenz === -1 ? 'Es fehlt 1 Tag' : `Es fehlen ${-r.differenz} Tage`}: ${r.noetig} nötig im bisherigen Tempo, ${r.da} übrig`
    : null

  // Z10: gedrehte Filmzeit plus Vorstopp des Rests
  const f = s.filmlaenge
  const laenge = f.sekunden > 0
    ? [zeitText(f.sekunden), f.ziel ? `Ziel ${zeitText(f.ziel)}` : null,
      f.mitFilmzeit > 0 ? `aus ${f.mitFilmzeit} von ${f.tage} Tagen` : f.geschaetzt ? 'geschätzt aus den Seiten' : null].filter(Boolean).join(', ')
    : null

  const a = s.planGegenIst.aufgelaufen
  return section('Stand des Drehs', zeilen([
    { label: 'Seiten', value: `${seiten(s.seiten.gedreht)} von ${seiten(s.seiten.gesamt)} gedreht, Rest ${seiten(s.seiten.rest)}`, wide: true },
    { label: 'Tempo', value: tempo.join(', '), wide: true },
    { label: e.letzterTag ? `Zuletzt: ${e.letzterTag}` : 'Zuletzt', value: letzter, wide: true },
    // Bei einem Tag mit Plan sagt "Zuletzt" dasselbe (wie die Kachel)
    { label: 'Aufgelaufen', value: a.tage > 1 ? `${abweichung(a.differenz)} aus ${a.tage} Tagen mit Plan` : null, wide: true },
    { label: 'Drehtage', value: tage, wide: true },
    { label: 'Filmlänge', value: laenge, wide: true },
  ]))
}

/** "Regen, 4 bis 9 °C, Regen 80 %" - deutsch wie alle Dokumente */
export function vorhersageText(w: Tageswetter): string {
  return [
    w.lage ? LAGE_DE[w.lage] : null,
    w.min !== null && w.max !== null ? `${w.min} bis ${w.max} °C` : null,
    w.regen !== null ? `Regen ${w.regen} %` : null,
  ].filter(Boolean).join(', ')
}
const standText = (iso: string | null) => iso
  ? new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  : '-'

/** Ein folgender Drehtag im Abschnitt "Morgen" */
export type MorgenTag = { name: string; datum: string; call: number | null; szenen: { nummer: string; achtel: number }[]; motive: string[] }

/**
 * Abschnitt "Morgen" (AP DA8): die aktiven Tage mit dem nächsten Datum nach
 * diesem, je Unit einer. "Morgen" heißt er nur, wenn das Datum der folgende
 * Kalendertag ist - sonst behauptete die Überschrift etwas Falsches.
 */
export function morgenAbschnitt(tagDatum: string, morgen: MorgenTag[]): string {
  if (!tagDatum) return ''
  if (!morgen.length) return section('Nächster Drehtag', hint('Kein weiterer Drehtag geplant.'))
  const titel = morgen[0].datum === plusTage(tagDatum, 1) ? 'Morgen' : 'Nächster Drehtag'
  return section(titel, zeilen(morgen.map((t) => ({
    label: `${t.name} · ${kurzMitTag(t.datum)}`,
    value: [
      t.call !== null ? `Call ${fmtTime(t.call)}` : 'noch keine Dispo',
      t.szenen.length
        ? `${mitZahl(t.szenen.length, 'Szene', 'Szenen')} (${t.szenen.map((s) => s.nummer).join(', ')}), ${seiten(t.szenen.reduce((n, s) => n + s.achtel, 0))} Seiten`
        : 'noch keine Szenen',
      t.motive.join(', '),
    ].filter(Boolean).join(' · '),
    wide: true,
  }))))
}

// GET /api/shoot-days/:dayId/morning-brief/pdf
// Heißt in der Oberfläche "Tagesblatt" (AP DA8), der Pfad bleibt.
router.get('/shoot-days/:dayId/morning-brief/pdf', async (req: Request, res: Response) => {
  const { dayId } = req.params
  const shootDay = await db.get('SELECT * FROM shoot_days WHERE id = ?', [dayId]) as any
  if (!shootDay) return res.status(404).json({ data: null, error: 'Drehtag nicht gefunden' })

  const project = await db.get('SELECT * FROM projects WHERE id = ?', [shootDay.project_id]) as any
  const scenes = await db.all(`
    SELECT s.*, COALESCE(sds.eighths, s.eighths) AS eighths, l.name as location_name, l.address, l.city, l.zip
    FROM shoot_day_scenes sds
    JOIN scenes s ON s.id = sds.scene_id
    LEFT JOIN locations l ON s.location_id = l.id
    WHERE sds.shoot_day_id = ?
    ORDER BY sds.sort_order ASC
  `, [dayId]) as any[]

  const settings = await db.get('SELECT header_color FROM project_settings WHERE project_id = ?', [shootDay.project_id]) as any
  const accentColor = resolveAccent(settings?.header_color)

  const callSheet = await db.get('SELECT * FROM call_sheets WHERE shoot_day_id = ?', [dayId]) as any
  // Alle Einträge für die Zählung, die Tabelle zeigt einen Auszug. Gemessen am
  // 25.10.2026: Mit LIMIT 8 stand bei 12 Crew und 3 Cast "8 / 0" im Brief.
  const entries = callSheet
    ? await db.all('SELECT * FROM call_sheet_entries WHERE call_sheet_id = ? ORDER BY sort_order ASC', [callSheet.id]) as any[]
    : []
  const AUSZUG = 8

  const enriched = await Promise.all(entries.slice(0, AUSZUG).map(async (e: any) => {
    const p = await personAngaben(e.person_type, e.person_id)
    return { ...e, name: p?.name || '-', role: p?.rolle || '' }
  }))

  const dateStr = shootDay.date
    ? new Date(shootDay.date).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })
    : ''

  // Nach location_name vergleichen, nicht nach name: abgelegt wird die Szene,
  // die kein Feld "name" hat - die Prüfung lief immer ins Leere und jedes
  // Motiv stand so oft da, wie Szenen darin spielen.
  const uniqueLocations = scenes.reduce((acc: any[], s: any) => {
    if (s.location_name && !acc.some((l: any) => l.location_name === s.location_name)) acc.push(s)
    return acc
  }, [])

  const seitenAchtel = scenes.reduce((sum: number, s: any) => sum + (Number(s.eighths) || 0), 0)
  const crewZahl = entries.filter((e: any) => e.person_type === 'crew').length
  const castZahl = entries.filter((e: any) => e.person_type === 'cast').length
  const komparsenZahl = entries.filter((e: any) => e.person_type === 'extra').length

  // Wetter (AP DA10): Was in der Dispo steht, gewinnt; sonst die Vorhersage
  // für die Drehzeit mit Ort, Stand und Quelle. In die Dispo schreibt das
  // Blatt nichts - sie ist ein bestätigtes Dokument.
  const dispoWetter = callSheet?.weather_forecast || callSheet?.weather_high || callSheet?.weather_low
  const vorhersage = dispoWetter ? null : (await wetterDerTage(db, [Number(dayId)], heuteISO())).get(Number(dayId)) ?? null
  const wetterZeile = dispoWetter
    ? [callSheet.weather_forecast, [callSheet.weather_low, callSheet.weather_high].filter(Boolean).join(' bis ')].filter(Boolean).join(', ')
    : vorhersage?.werte ? `${vorhersageText(vorhersage.werte)} (Vorhersage ${vorhersage.ort ?? ''}, Stand ${standText(vorhersage.stand)} · Wetter: Deutscher Wetterdienst über Bright Sky · Orte: GeoNames, CC BY 4.0)` : ''

  // Stand und Morgen (AP DA8): dieselbe Rechnung wie das Dashboard
  // (lib/drehstand.ts), je Quelle eine Abfrage
  const pid = shootDay.project_id
  const [tage, alleSzenen, zuordnungen, berichte, plaene] = await Promise.all([
    db.all(
      `SELECT d.id, d.day_number, d.date, d.status, u.id AS unit_id, u.name AS unit_name, u.short AS unit_short,
              COALESCE(u.is_main, true) AS unit_is_main, u.sort_order AS unit_sort
         FROM shoot_days d LEFT JOIN units u ON u.id = ${effektiveUnit('d')} WHERE d.project_id = ?`, [pid]),
    db.all(
      `SELECT s.id, s.scene_number, s.eighths, s.omitted, s.shot_status, s.pretimed_seconds, l.name AS location_name
         FROM scenes s LEFT JOIN locations l ON l.id = s.location_id WHERE s.project_id = ?`, [pid]),
    db.all(
      `SELECT sds.shoot_day_id, sds.scene_id, ${TEIL_SPALTEN}
         FROM shoot_day_scenes sds JOIN scenes s ON s.id = sds.scene_id WHERE s.project_id = ? ORDER BY sds.sort_order, sds.id`, [pid]),
    db.all(
      `SELECT dr.shoot_day_id, dr.pages_shot, dr.total_setups, dr.screen_seconds_shot, dr.scenes_completed
         FROM daily_reports dr JOIN shoot_days sd ON sd.id = dr.shoot_day_id WHERE sd.project_id = ?`, [pid]),
    db.all('SELECT shoot_day_id, eighths FROM shoot_day_plan WHERE project_id = ?', [pid]),
  ]) as any[][]
  const stand = drehstand({ tage, szenen: alleSzenen, zuordnungen, berichte, plaene, heute: heuteISO(), zielMinuten: project.length_minutes })
  const tagNach = new Map(tage.map((t) => [Number(t.id), t]))
  const szeneNach = new Map(alleSzenen.map((s) => [Number(s.id), s]))
  const name = (t: any) => drehtagName(t)
  const kurz = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`
  const letzter = stand.gestern !== null ? tagNach.get(stand.gestern) : undefined
  const letzterBericht = berichte.find((b) => Number(b.shoot_day_id) === stand.gestern)

  // Die aktiven Tage mit dem nächsten Datum nach diesem, Haupteinheit zuerst
  const tagDatum = isoTag(shootDay.date)
  const folgende = tagDatum ? tage.filter((t) => istAktiv(t) && isoTag(t.date) > tagDatum) : []
  const naechstesDatum = folgende.map((t) => isoTag(t.date)).sort()[0]
  const morgenTage = folgende
    .filter((t) => isoTag(t.date) === naechstesDatum)
    .sort((a, b) => Number(istHaupt(b)) - Number(istHaupt(a)) || (Number(a.unit_sort) || 0) - (Number(b.unit_sort) || 0) || Number(a.day_number) - Number(b.day_number))
  const morgenDispos = morgenTage.length
    ? await db.all('SELECT shoot_day_id, general_call FROM call_sheets WHERE shoot_day_id = ANY(?::int[])', [morgenTage.map((t) => Number(t.id))]) as any[]
    : []
  const morgen: MorgenTag[] = morgenTage.map((t) => {
    const liste = zuordnungen
      .filter((z) => Number(z.shoot_day_id) === Number(t.id))
      .map((z) => ({ z, s: szeneNach.get(Number(z.scene_id)) }))
      .filter((x) => x.s && !x.s.omitted)
    const call = morgenDispos.find((d) => Number(d.shoot_day_id) === Number(t.id))?.general_call
    return {
      name: name(t),
      datum: isoTag(t.date),
      call: call === null || call === undefined ? null : Number(call),
      szenen: liste.map(({ z, s }) => ({ nummer: String(s.scene_number ?? ''), achtel: Number(z.eighths) || 0 })),
      motive: [...new Set(liste.map(({ s }) => s.location_name).filter(Boolean))] as string[],
    }
  })

  const html = renderDocument({
    kind: 'Tagesblatt',
    title: name(tagNach.get(Number(shootDay.id)) ?? shootDay),
    project: project.title,
    subtitle: dateStr,
    accent: accentColor,
    extraCss: TAGESBLATT_CSS,
    meta: [
      { label: 'Projekt', value: project.title },
      { label: 'Regie', value: kopfNamen(await koepfeLaden(db, shootDay.project_id)).regie },
    ],
    body:
      stats([
        { label: 'General Call', value: callSheet ? fmtTime(callSheet.general_call) : '-' },
        { label: 'Szenen', value: scenes.length, hint: scenes.map((s: any) => s.scene_number).filter(Boolean).join(', ') || undefined },
        { label: 'Seiten', value: fmtEighths(seitenAchtel) },
        { label: komparsenZahl ? 'Crew / Cast / Komparsen' : 'Crew / Cast', value: [crewZahl, castZahl, ...(komparsenZahl ? [komparsenZahl] : [])].join(' / ') },
      ]) +
      (definitions([
        { label: 'Sonnenaufgang', value: callSheet?.sunrise },
        { label: 'Sonnenuntergang', value: callSheet?.sunset },
        { label: 'Wetter', value: wetterZeile },
      ]) || '') +
      section('Szenenplan', table({
        columns: [
          { header: 'Szene', value: (r: any) => r.scene_number, width: '9%' },
          { header: 'I/E', value: (r: any) => r.int_ext, align: 'center', width: '7%' },
          { header: 'T/N', value: (r: any) => r.day_night, align: 'center', width: '13%' },
          { header: 'Inhalt', value: (r: any) => r.title },
          { header: 'Motiv', value: (r: any) => r.location_name, width: '26%' },
          { header: 'Seiten', value: (r: any) => fmtEighths(r.eighths), align: 'right', width: '9%' },
        ],
        rows: scenes,
        empty: 'Für diesen Tag ist noch nichts disponiert.',
      }), `${scenes.length} Szenen · ${fmtEighths(seitenAchtel)} Seiten`) +
      `<div class="zwei">` +
      section('Motive', table({
        columns: [
          { header: 'Motiv', value: (r: any) => r.location_name, width: '42%' },
          // Adressteile einzeln - fehlende dürfen nicht als "null" erscheinen
          { header: 'Adresse', value: (r: any) => [r.address, [r.zip, r.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') },
        ],
        rows: uniqueLocations,
        empty: 'Keine Motive erfasst.',
      })) +
      section('Call-Zeiten', table({
        columns: [
          { header: 'Name', value: (r: any) => r.name, width: '34%' },
          { header: 'Funktion', value: (r: any) => r.role, muted: true },
          { header: 'Call', value: (r: any) => fmtTime(r.call_time), align: 'right', width: '14%' },
        ],
        rows: enriched,
        empty: 'Noch keine Call-Zeiten gesetzt.',
      }), entries.length > AUSZUG ? 'Auszug - vollständig auf der Tagesdispo' : undefined) +
      `</div>` +
      // Beide Hinweise nebeneinander, wenn es beide gibt
      ((h) => (h.length > 1 ? `<div class="zwei">${h.join('')}</div>` : h.join('')))([
        paragraph(shootDay.notes) ? section('Hinweise zum Drehtag', paragraph(shootDay.notes)) : '',
        paragraph(callSheet?.notes) ? section('Hinweise zur Disposition', paragraph(callSheet.notes)) : '',
      ].filter(Boolean)) +
      standAbschnitt(stand, {
        offeneSzenen: alleSzenen.filter((s) => !s.omitted).length - stand.gedrehteSzenen,
        letzterTag: letzter ? `${name(letzter)}, ${kurz(isoTag(letzter.date))}` : null,
        letzterGedreht: letzterBericht ? Number(letzterBericht.pages_shot) || 0 : null,
      }) +
      morgenAbschnitt(tagDatum, morgen),
  })

  try {
    const pdf = await generatePdf(html, {
      footer: false,
      margin: { top: '14mm', bottom: '16mm', left: '12mm', right: '12mm' },
    })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="tagesblatt-drehtag-${shootDay.day_number}.pdf"`)
    res.send(pdf)
  } catch (e: any) {
    res.status(500).json({ data: null, error: `PDF-Fehler: ${e.message}` })
  }
})

export default router
