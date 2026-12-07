/**
 * Route des Dashboards (Plan "CutSheet Seitenaufbau - Dashboard", AP DA5).
 *
 * Vorher holte die Seite zwei Abfragen (`stats`, `conflicts`) und wusste
 * nichts über die Person. Jetzt liefert eine Antwort alles, was die Kacheln
 * brauchen, je Phase und Rolle: Blöcke, die es für beide nicht gibt
 * (lib/dashboard.ts), sind `null` und werden nicht gerechnet. Jeder Block
 * scheitert für sich (`{ fehler: true }`, Eintrag im Serverlog).
 *
 * Nur Codes, Zahlen und Werte, keine deutschen Sätze: Namen und Titel kommen
 * aus den Daten, den Satz baut der Client in seiner Sprache. Beträge nur in
 * der eigenen Route `dashboard/geld`, die nur die Produktion sieht.
 *
 * Alles parallel und je Quelle eine Abfrage, nie eine je Drehtag oder Zeile:
 * Was mehrere Blöcke brauchen, wird einmal geladen (`einmal`).
 */
import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireMember } from '../middleware/projectAuth'
import { heuteISO } from '../lib/datum'
import { plusTage, tagesart, TEIL_SPALTEN } from '../lib/board'
import { siehtGagen, GESPERRT } from '../lib/gagenschutz'
import { drehstand, istAktiv, istHaupt, type DrehTag } from '../lib/drehstand'
import { phase as phaseDes } from '../lib/phase'
import { effektiveUnit, unitKuerzelSql } from '../lib/units'
import { personenDesKontos, eigeneAbteilungen } from '../lib/konto'
import { offenePunkte } from '../lib/offenePunkte'
import { ladeKonflikte } from '../lib/konflikteProjekt'
import { ladeDood } from '../lib/dood'
import { coverSetsFuer, offeneCoverSets, istAussen } from '../lib/coverSets'
import { sonnenzeiten } from '../lib/sonne'
import { punktDesMotivs } from '../lib/ortPunkt'
import { genehmigungsMeldungen } from '../lib/genehmigungen'
import { abteilungszeilen, parseDeptNotes, zeilenDerAbteilung } from '../lib/callSheetLayout'
import {
  massgeblicheKalkulation, massgeblicherFinanzierungsplan, ausKalkulation, zeilenAusKalkulation, finanzierungsstand,
} from '../lib/kalkulation'
import { kostenstandLaden } from '../lib/kostenstandProjekt'
import { ladeCashflow } from '../lib/cashflowProjekt'
import { zettelDesProjekts } from '../lib/arbeitszeitProjekt'
import { abschlussPunkte } from './abschluss'
import { bloeckeRechnen, gibtEs } from '../lib/dashboard'
import { istWebadresse } from '../lib/webadresse'

const router = Router()
router.use('/projects/:projectId/dashboard', requireMember)

const tag = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 10)
const zahl = (v: unknown) => Number(v) || 0

/** Einmal laden, von mehreren Blöcken gelesen. */
function einmal<T>(laden: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null
  return () => (p ??= laden())
}

/** Die Tage einer Kachel in derselben Reihenfolge wie `stats`: Datum, Haupteinheit zuerst, Unit, Nummer. */
const reihenfolge = (a: any, b: any) => tag(a.date).localeCompare(tag(b.date))
  || Number(b.unit_is_main) - Number(a.unit_is_main) || zahl(a.unit_sort) - zahl(b.unit_sort) || zahl(a.day_number) - zahl(b.day_number)

const unitWerte = (t: any) => ({ id: t.unit_id ?? null, kuerzel: t.unit_kuerzel ?? null, name: t.unit_name ?? null, farbe: t.unit_color ?? null, haupt: t.unit_is_main !== false })

// GET /api/projects/:projectId/dashboard
router.get('/projects/:projectId/dashboard', async (req: Request, res: Response) => {
  const pid = Number(req.params.projectId)
  const user = (req as any).user
  // Ein globaler Admin hat keine Projektrolle (requireMember lässt ihn durch)
  const rolle: string = (req as any).projectRole ?? 'admin'
  const ohne = !siehtGagen(rolle)
  const heute = heuteISO()

  const [projekt, tage, szenen, zuordnungen, berichte, plaene, personen, abteilungen] = await Promise.all([
    db.get(
      `SELECT p.id, p.title, p.format, p.length_minutes, p.status, p.archived, p.company_id,
              ps.default_call_time, ps.default_wrap_time,
              (SELECT COUNT(*)::int FROM "cast" c WHERE c.project_id = p.id) AS darsteller,
              (SELECT COUNT(*)::int FROM crew c WHERE c.project_id = p.id) AS stab
         FROM projects p LEFT JOIN project_settings ps ON ps.project_id = p.id WHERE p.id = ?`, [pid]),
    db.all(
      `SELECT d.id, d.day_number, d.date, d.status, u.id AS unit_id, u.name AS unit_name, u.short AS unit_short,
              u.color AS unit_color, COALESCE(u.is_main, true) AS unit_is_main, u.sort_order AS unit_sort,
              ${unitKuerzelSql('u')} AS unit_kuerzel
         FROM shoot_days d LEFT JOIN units u ON u.id = ${effektiveUnit('d')} WHERE d.project_id = ?`, [pid]),
    db.all(
      `SELECT id, scene_number, title, int_ext, day_night, day_for_night, eighths, omitted, shot_status, pretimed_seconds, location_id
         FROM scenes WHERE project_id = ? ORDER BY sort_order, id`, [pid]),
    db.all(
      `SELECT sds.shoot_day_id, sds.scene_id, ${TEIL_SPALTEN}
         FROM shoot_day_scenes sds JOIN scenes s ON s.id = sds.scene_id WHERE s.project_id = ? ORDER BY sds.sort_order, sds.id`, [pid]),
    db.all(
      `SELECT dr.shoot_day_id, dr.pages_shot, dr.total_setups, dr.screen_seconds_shot, dr.scenes_completed, dr.dailies_url
         FROM daily_reports dr JOIN shoot_days sd ON sd.id = dr.shoot_day_id WHERE sd.project_id = ?`, [pid]),
    db.all('SELECT shoot_day_id, eighths FROM shoot_day_plan WHERE project_id = ?', [pid]),
    personenDesKontos(db, pid, user?.id),
    eigeneAbteilungen(db, pid, user?.id),
  ]) as [any, any[], any[], any[], any[], any[], { crew: number[]; cast: number[] }, string[]]
  if (!projekt) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  // Die Namen der eigenen Personen: Die Abteilungsleitung sieht in "Zu tun"
  // nur Radarmeldungen, die einen davon nennen (Florian, 06.12.2026: über
  // Namen). Haken: Trägt jemand anders denselben Namen, zählt er mit.
  const fragen = (ids: number[]) => ids.map(() => '?').join(', ')
  const namen = [...new Set([
    ...(personen.crew.length ? await db.all(`SELECT name FROM crew WHERE id IN (${fragen(personen.crew)})`, personen.crew) : []),
    ...(personen.cast.length ? await db.all(`SELECT actor_name AS name FROM "cast" WHERE id IN (${fragen(personen.cast)})`, personen.cast) : []),
  ].map((z: any) => String(z.name ?? '').trim()).filter(Boolean))]

  const { phase, hinweis } = phaseDes(projekt, tage as DrehTag[], heute)
  const stand = drehstand({ tage, szenen, zuordnungen, berichte, plaene, heute, zielMinuten: projekt.length_minutes })
  const szeneNach = new Map(szenen.map((s) => [Number(s.id), s]))
  const nummer = (id: number) => String(szeneNach.get(Number(id))?.scene_number ?? '')

  // Der Tag: alle aktiven Tage mit dem frühesten Datum ab heute, je Unit
  // einer; danach die drei nächsten für die Vorschau
  const kommend = tage.filter((t) => istAktiv(t) && tag(t.date) >= heute).sort(reihenfolge)
  const tagDatum = kommend.length ? tag(kommend[0].date) : null
  const tagesTage = kommend.filter((t) => tag(t.date) === tagDatum)
  const vorschauTage = kommend.filter((t) => tag(t.date) !== tagDatum).slice(0, 3)
  const ersterTag = tage.filter((t) => istAktiv(t) && istHaupt(t)).sort(reihenfolge)[0] ?? null
  const dispoTage = [...new Set([...tagesTage, ...vorschauTage, ...(ersterTag ? [ersterTag] : [])].map((t) => Number(t.id)))]

  const dispos = einmal(async () => {
    const zeilen = dispoTage.length ? await db.all(
      `SELECT cs.id, cs.shoot_day_id, cs.general_call, cs.shooting_call, cs.planned_wrap, cs.location_id, cs.weather_forecast,
              cs.weather_high, cs.weather_low, cs.sunrise, cs.sunset, cs.hospital_name, cs.hospital_address, cs.crew_parking, cs.dept_notes,
              COUNT(e.id)::int AS personen,
              COUNT(e.id) FILTER (WHERE e.confirmed_at IS NOT NULL)::int AS bestaetigt,
              COUNT(e.id) FILTER (WHERE e.checked_in)::int AS da,
              COUNT(e.id) FILTER (WHERE e.person_type = 'cast')::int AS darsteller
         FROM call_sheets cs LEFT JOIN call_sheet_entries e ON e.call_sheet_id = cs.id
        WHERE cs.shoot_day_id = ANY(?::int[]) GROUP BY cs.id`, [dispoTage]) as any[] : []
    return new Map(zeilen.map((d) => [Number(d.shoot_day_id), d]))
  })
  const motive = einmal(async () => new Map(((await db.all(
    'SELECT id, name, address, city, zip, country, lat, lng, permit_required FROM locations WHERE project_id = ? ORDER BY id', [pid])) as any[])
    .map((m) => [Number(m.id), m])))
  const konflikte = einmal(() => ladeKonflikte(db, pid, { ohneGagen: ohne, heute }))
  const radarJeTag = async (tagId: number) => {
    const zaehler = { error: 0, warning: 0, info: 0 }
    for (const k of await konflikte()) if (!k.vergangen && k.drehtag_id === tagId) zaehler[k.severity]++
    return zaehler
  }

  // Szenen eines Tages, in der Reihenfolge des Drehplans, mit den Seiten des Teils
  const szenenDes = (tagId: number) => zuordnungen
    .filter((z) => Number(z.shoot_day_id) === tagId)
    .map((z) => ({ z, s: szeneNach.get(Number(z.scene_id)) }))
    .filter((x) => x.s && !x.s.omitted)
  const motivDes = async (tagId: number, dispo: any) => {
    const m = await motive()
    const id = dispo?.location_id ?? szenenDes(tagId).find((x) => x.s.location_id != null)?.s.location_id
    return id != null ? m.get(Number(id)) ?? null : null
  }

  const rechner = {
    tag: gibtEs('tag', phase, rolle) && (phase !== 'post' || tagesTage.length > 0) ? async () => {
      // Muster (AP DA9, E7): der jüngste Link eines Tages bis heute - die
      // Muster eines Tages sieht man an seinem Abend oder am Morgen danach.
      // Nochmals geprüft, weil eine eingespielte Sicherung alles bringen kann
      const tagNach = new Map(tage.map((t) => [Number(t.id), t]))
      const mitMuster = berichte
        .map((b) => ({ url: String(b.dailies_url ?? '').trim(), t: tagNach.get(Number(b.shoot_day_id)) }))
        .filter(({ url, t }) => istWebadresse(url) && t && tag(t.date) && tag(t.date) <= heute)
        .sort((x, y) => tag(y.t.date).localeCompare(tag(x.t.date)))[0]
      const muster = mitMuster
        ? { url: mitMuster.url, tag: { id: Number(mitMuster.t.id), nr: mitMuster.t.day_number, datum: tag(mitMuster.t.date), unit: unitWerte(mitMuster.t) } }
        : null
      if (!tagesTage.length) return { datum: null, tage: [], neu: [], letzter: [], muster }
      const ids = tagesTage.map((t) => Number(t.id))
      const meine = [...personen.crew, ...personen.cast].length
      const [d, dood, cover, eintraege] = await Promise.all([
        dispos(),
        ladeDood(db, pid),
        offeneCoverSets(db, pid),
        // Nur Einträge der eigenen Personen: ein Konto ohne Treffer bekommt keine fremden Zeiten
        meine ? db.all(
          `SELECT cs.shoot_day_id, e.person_type, e.call_time, e.pickup_time, e.makeup_time, e.wardrobe_time, e.on_set, e.wrap_time,
                  e.confirmed_at IS NOT NULL AS bestaetigt
             FROM call_sheet_entries e JOIN call_sheets cs ON cs.id = e.call_sheet_id
            WHERE cs.shoot_day_id = ANY(?::int[])
              AND ((e.person_type = 'crew' AND e.person_id = ANY(?::int[])) OR (e.person_type = 'cast' AND e.person_id = ANY(?::int[])))
            ORDER BY e.sort_order, e.id`, [ids, personen.crew, personen.cast]) as Promise<any[]> : Promise.resolve([] as any[]),
      ])
      const codeAm = (codes: string[]) => dood.cast
        .filter((c) => c.days.some((x) => x.date === tagDatum && codes.includes(String(x.code))))
        .map((c) => ({ id: c.id, name: c.actor_name, rolle: c.character_name }))
      const ergebnis = await Promise.all(tagesTage.map(async (t) => {
        const id = Number(t.id)
        const dispo = d.get(id) ?? null
        const motiv = await motivDes(id, dispo)
        const liste = szenenDes(id)
        // Ohne Punkt des Motivs (Koordinaten, sonst Postleitzahl, AP DA10)
        // keine Sonne: sonst rechnete lib/sonne.ts München
        const punkt = punktDesMotivs(motiv)
        const sonne = dispo?.sunrise || dispo?.sunset
          ? { auf: dispo.sunrise || null, unter: dispo.sunset || null, quelle: 'dispo' }
          : punkt
            ? (({ aufgang, untergang }) => ({ auf: aufgang, unter: untergang, quelle: punkt.quelle }))(sonnenzeiten(tagDatum!, motiv))
            : null
        return {
          id, nr: t.day_number, datum: tagDatum, status: t.status, abgedreht: t.status === 'Abgedreht', unit: unitWerte(t),
          dispo: dispo ? {
            id: dispo.id, call: dispo.general_call, klappe: dispo.shooting_call,
            schluss: dispo.planned_wrap ?? projekt.default_wrap_time ?? null,
            wetter: dispo.weather_forecast || dispo.weather_high || dispo.weather_low
              ? { lage: dispo.weather_forecast || null, max: dispo.weather_high || null, min: dispo.weather_low || null } : null,
            krankenhaus: dispo.hospital_name || dispo.hospital_address ? { name: dispo.hospital_name || null, adresse: dispo.hospital_address || null } : null,
            parken: dispo.crew_parking || null,
            personen: dispo.personen, bestaetigt: dispo.bestaetigt, darsteller: dispo.darsteller,
            da: tagDatum === heute ? dispo.da : null,
          } : null,
          motiv: motiv ? { id: motiv.id, name: motiv.name, adresse: motiv.address || null, ort: motiv.city || null, plz: motiv.zip || null } : null,
          sonne,
          szenen: liste.map(({ z, s }) => ({
            id: s.id, nummer: s.scene_number, int_ext: s.int_ext, tageszeit: s.day_night, titel: s.title, achtel: zahl(z.eighths), stand: s.shot_status,
          })),
          achtel: liste.reduce((n, { z }) => n + zahl(z.eighths), 0),
          cover_sets: coverSetsFuer(liste.map(({ s }) => ({ scene_id: Number(s.id), int_ext: s.int_ext, location_id: s.location_id })), cover)
            .map((c) => ({ id: c.id, nummer: c.scene_number })),
          meine: eintraege.filter((e) => Number(e.shoot_day_id) === id).map((e) => ({
            art: e.person_type, call: e.call_time, abholung: e.pickup_time, maske: e.makeup_time, kostuem: e.wardrobe_time,
            am_set: e.on_set, schluss: e.wrap_time, bestaetigt: e.bestaetigt === true,
          })),
          radar: await radarJeTag(id),
        }
      }))
      return { datum: tagDatum, tage: ergebnis, neu: codeAm(['SW', 'SWF', 'SWD']), letzter: codeAm(['WF', 'SWF', 'PWF']), muster }
    } : null,

    vorschau: gibtEs('vorschau', phase, rolle) ? async () => {
      const [d, m] = await Promise.all([dispos(), motive()])
      return Promise.all(vorschauTage.map(async (t) => {
        const id = Number(t.id)
        const liste = szenenDes(id)
        const dispo = d.get(id) ?? null
        const orte = [...new Set(liste.map(({ s }) => s.location_id).filter((x) => x != null).map(Number))]
        return {
          id, nr: t.day_number, datum: tag(t.date), unit: unitWerte(t),
          szenen: liste.length, achtel: liste.reduce((n, { z }) => n + zahl(z.eighths), 0),
          motive: orte.map((o) => m.get(o)?.name).filter(Boolean),
          innen: liste.filter(({ s }) => /INT/i.test(String(s.int_ext ?? ''))).length,
          aussen: liste.filter(({ s }) => istAussen(s.int_ext)).length,
          nacht: tagesart(tag(t.date), [], liste.map(({ z, s }) => ({ day_night: s.day_night, day_for_night: s.day_for_night, estimated_minutes: z.estimated_minutes }))).nacht,
          // Das Wetter der Dispo gewinnt; ohne es holt der Client die Vorhersage (AP DA10)
          dispo: dispo ? {
            id: dispo.id, personen: dispo.personen, bestaetigt: dispo.bestaetigt,
            wetter: dispo.weather_forecast || dispo.weather_high || dispo.weather_low
              ? { lage: dispo.weather_forecast || null, max: dispo.weather_high || null, min: dispo.weather_low || null } : null,
          } : null,
          radar: await radarJeTag(id),
        }
      }))
    } : null,

    drehstand: gibtEs('drehstand', phase, rolle) ? async () => {
      const letzter = tage.find((t) => Number(t.id) === stand.gestern) ?? null
      return {
        ...stand,
        szenen: szenen.filter((s) => !s.omitted).length,
        liegen_nummern: stand.liegenGeblieben.map(nummer),
        gestern_tag: letzter ? { id: Number(letzter.id), nr: letzter.day_number, datum: tag(letzter.date), unit: unitWerte(letzter) } : null,
      }
    } : null,

    zutun: gibtEs('zutun', phase, rolle) ? async () => {
      const [punkte, radar] = await Promise.all([
        offenePunkte(db, {
          projektIds: [pid], heute, ohneGagen: ohne, rolle, abteilungen,
          konto: user?.id ? { userId: user.id, crew: personen.crew } : undefined,
        }),
        konflikte(),
      ])
      return { punkte, radar: radar.filter((k) => !k.vergangen) }
    } : null,

    vorbereitung: gibtEs('vorbereitung', phase, rolle) ? async () => {
      const [rollen, m, genehmigung, d, geld] = await Promise.all([
        db.all(
          `SELECT ch.id, EXISTS (SELECT 1 FROM "cast" b WHERE b.character_id = ch.id) AS besetzt
             FROM characters ch WHERE ch.project_id = ?
              AND EXISTS (SELECT 1 FROM scene_characters sc JOIN scenes s ON s.id = sc.scene_id AND NOT s.omitted WHERE sc.character_id = ch.id)`, [pid]) as Promise<any[]>,
        motive(),
        genehmigungsMeldungen([pid], heute),
        dispos(),
        ohne ? Promise.resolve(null) : vorbereitungGeld(pid, tage, heute),
      ])
      const offeneSzenen = szenen.filter((s) => !s.omitted)
      const mitGenehmigung = [...m.values()].filter((x) => x.permit_required === true)
      const ohneDeckung = new Set((genehmigung.get(pid) ?? []).map((x) => x.location_id))
      const vorstopp = offeneSzenen.filter((s) => s.pretimed_seconds != null).length
      const zeilen = [
        { code: 'szenen_im_plan', a: stand.eingeplant, b: offeneSzenen.length, pfad: 'staebchenplan' },
        { code: 'rollen_besetzt', a: rollen.filter((r) => r.besetzt === true).length, b: rollen.length, pfad: 'besetzung' },
        { code: 'motive_adresse', a: [...m.values()].filter((x) => String(x.address ?? '').trim() !== '').length, b: m.size, pfad: 'motive' },
        { code: 'genehmigungen', a: mitGenehmigung.filter((x) => !ohneDeckung.has(Number(x.id))).length, b: mitGenehmigung.length, pfad: 'motive' },
        // Nur, wenn mindestens einer eingetragen ist: kein Mahnen, was niemand benutzen muss (N1)
        ...(vorstopp ? [{ code: 'vorstopp', a: vorstopp, b: offeneSzenen.length, pfad: 'drehbuch' }] : []),
        ...(ersterTag ? [{ code: 'dispo_tag1', a: d.has(Number(ersterTag.id)) ? 1 : 0, b: 1, pfad: `tagesdispo/${ersterTag.id}` }] : []),
        ...(geld ?? []),
      ]
      // Ohne Grundmenge keine Zeile ("0 von 0" sagt nichts)
      return { zeilen: zeilen.filter((z) => z.b > 0) }
    } : null,

    post: gibtEs('post', phase, rolle) ? async () => {
      const [phasen, schnitt, abnahmen, vfx, abschluss] = await Promise.all([
        db.all('SELECT id, phase, start_date, end_date, status, responsible FROM post_phases WHERE project_id = ? ORDER BY sort_order, id', [pid]) as Promise<any[]>,
        db.get('SELECT id, label, stage, version, duration_seconds, watch_url FROM cuts WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', [pid]) as Promise<any>,
        db.all(
          `SELECT r.id, r.cut_id, r.recipient_name, r.deadline, r.status,
                  (SELECT COUNT(*)::int FROM review_notes n WHERE n.review_id = r.id AND n.resolved_at IS NULL) AS offene_anmerkungen
             FROM reviews r WHERE r.project_id = ? AND r.decided_at IS NULL AND r.status <> 'entwurf'
            ORDER BY r.deadline NULLS LAST, r.id`, [pid]) as Promise<any[]>,
        db.all(
          `SELECT status, COUNT(*)::int AS n,
                  COUNT(*) FILTER (WHERE status <> 'Finalisiert' AND deadline ~ '^\\d{4}-\\d{2}-\\d{2}' AND LEFT(deadline, 10) < ?)::int AS ueberfaellig
             FROM vfx_shots WHERE project_id = ? GROUP BY status`, [heute, pid]) as Promise<any[]>,
        phase === 'abschluss' ? abschlussPunkte(projekt, heute, ohne) : Promise.resolve(null),
      ])
      return {
        phasen: phasen.map((p) => ({
          id: p.id, name: p.phase, von: tag(p.start_date) || null, bis: tag(p.end_date) || null, status: p.status, zustaendig: p.responsible || null,
        })),
        schnitt: schnitt ? {
          id: schnitt.id, name: schnitt.label, stufe: schnitt.stage, version: schnitt.version, sekunden: schnitt.duration_seconds,
          ziel_sekunden: zahl(projekt.length_minutes) > 0 ? zahl(projekt.length_minutes) * 60 : null, ansehen: schnitt.watch_url || null,
        } : null,
        abnahmen: abnahmen.map((r) => ({ id: r.id, fassung_id: r.cut_id, name: r.recipient_name || null, frist: tag(r.deadline) || null, status: r.status, offene_anmerkungen: r.offene_anmerkungen })),
        vfx: vfx.length ? { je_status: Object.fromEntries(vfx.map((v) => [v.status, v.n])), ueberfaellig: vfx.reduce((n, v) => n + v.ueberfaellig, 0) } : null,
        abschluss: abschluss ? abschluss.filter((p) => p.blockiert && p.anzahl > 0).map((p) => ({ schluessel: p.schluessel, anzahl: p.anzahl, pfad: p.pfad })) : null,
      }
    } : null,

    termine: gibtEs('termine', phase, rolle) ? async () => {
      const bis = plusTage(heute, 14)
      const zeilen = await db.all(
        `SELECT e.id, e.title, e.type, e.start_date, e.end_date, e.all_day,
                COALESCE((SELECT json_agg(COALESCE(c.actor_name, cr.name, x.name) ORDER BY ep.id)
                            FROM event_people ep
                            LEFT JOIN "cast" c ON ep.person_type = 'cast' AND c.id = ep.person_id
                            LEFT JOIN crew cr ON ep.person_type = 'crew' AND cr.id = ep.person_id
                            LEFT JOIN extras x ON ep.person_type = 'extra' AND x.id = ep.person_id
                           WHERE ep.event_id = e.id), '[]'::json) AS personen
           FROM project_events e
          WHERE e.project_id = ? AND e.type NOT IN ('Drehtag', 'Sperrtag')
            AND LEFT(e.start_date, 10) <= ? AND LEFT(COALESCE(NULLIF(e.end_date, ''), e.start_date), 10) >= ?
          ORDER BY e.start_date, e.id LIMIT 5`, [pid, bis, heute]) as any[]
      return {
        bis,
        termine: zeilen.map((e) => ({
          id: e.id, titel: e.title, typ: e.type, von: e.start_date, bis: e.end_date || null, ganztags: Boolean(e.all_day),
          personen: (e.personen ?? []).filter(Boolean),
        })),
      }
    } : null,

    abteilung: gibtEs('abteilung', phase, rolle) ? async () => {
      // Der Tag und der nächste: Was das Breakdown heute und morgen braucht
      const zweiTage = [...tagesTage, ...vorschauTage.filter((t) => tag(t.date) === tag(vorschauTage[0]?.date))]
      const ids = zweiTage.map((t) => Number(t.id))
      const szenenIds = [...new Set(ids.flatMap((id) => szenenDes(id).map(({ s }) => Number(s.id))))]
      const [d, inventar, einstellungen, leute, zettel, alle] = await Promise.all([
        dispos(),
        szenenIds.length ? db.all('SELECT scene_id, item, category, quantity FROM scene_inventory WHERE scene_id = ANY(?::int[]) ORDER BY id', [szenenIds]) as Promise<any[]> : Promise.resolve([] as any[]),
        ids.length ? db.all(
          `SELECT shoot_day_id, COUNT(*)::int AS gesamt, COUNT(*) FILTER (WHERE done = 1)::int AS fertig
             FROM shots WHERE shoot_day_id = ANY(?::int[]) GROUP BY shoot_day_id`, [ids]) as Promise<any[]> : Promise.resolve([] as any[]),
        ids.length ? db.all(
          `SELECT cs.shoot_day_id, cr.id, cr.name, cr.department, COALESCE(e.call_time, cs.general_call) AS call
             FROM call_sheet_entries e JOIN call_sheets cs ON cs.id = e.call_sheet_id
             JOIN crew cr ON e.person_type = 'crew' AND cr.id = e.person_id
            WHERE cs.shoot_day_id = ANY(?::int[]) AND cr.department <> ''
            ORDER BY e.sort_order, e.id`, [ids]) as Promise<any[]> : Promise.resolve([] as any[]),
        db.all(
          `SELECT cr.department, COUNT(*)::int AS n FROM timesheets t
             JOIN crew cr ON t.person_type = 'crew' AND cr.id = t.person_id
            WHERE t.project_id = ? AND t.status = 'erfasst' AND cr.department <> '' GROUP BY cr.department`, [pid]) as Promise<any[]>,
        db.all("SELECT DISTINCT department FROM crew WHERE project_id = ? AND department <> '' ORDER BY department", [pid]) as Promise<any[]>,
      ])
      const liste = alle.map((x) => String(x.department))
      return {
        eigene: abteilungen,
        abteilungen: liste,
        // Welche Zeilen der Dispo eine Abteilung angehen
        zuordnung: Object.fromEntries(liste.map((a) => [a, zeilenDerAbteilung(a)])),
        tage: zweiTage.map((t) => {
          const id = Number(t.id)
          const dispo = d.get(id)
          const s = szenenDes(id).map(({ s }) => ({ id: Number(s.id), scene_number: s.scene_number }))
          // Was die Dispo von Hand nennt, gewinnt gegen den Vorschlag aus dem Breakdown
          const zeilen = { ...abteilungszeilen(s, inventar.filter((x) => s.some((y) => y.id === Number(x.scene_id)))), ...parseDeptNotes(dispo?.dept_notes) }
          const e = einstellungen.find((x) => Number(x.shoot_day_id) === id)
          return {
            id, nr: t.day_number, datum: tag(t.date), unit: unitWerte(t), dispo_id: dispo?.id ?? null, zeilen,
            einstellungen: e ? { fertig: e.fertig, gesamt: e.gesamt } : null,
            leute: leute.filter((x) => Number(x.shoot_day_id) === id).map((x) => ({ id: x.id, name: x.name, abteilung: x.department, call: x.call })),
          }
        }),
        zettel: Object.fromEntries(zettel.map((z) => [z.department, z.n])),
      }
    } : null,

    neues: gibtEs('neues', phase, rolle) ? async () => {
      const seit = plusTage(heute, -7)
      const ich = user?.id ?? null
      const autor = user ? String(user.name || user.email || '') : ''
      const [fassungen, plaeneNeu, agenturen, abnahmen, vertraege, kommentare, schnitte] = await Promise.all([
        db.all(
          `SELECT r.id, r.color, r.created_at AS zeit,
                  (SELECT COUNT(*)::int FROM script_revision_scenes x WHERE x.revision_id = r.id) AS szenen
             FROM script_revisions r WHERE r.project_id = ? AND r.created_at >= ?::date AND r.created_by IS DISTINCT FROM ?`, [pid, seit, ich]),
        db.all('SELECT id, name, created_at AS zeit FROM drehplan_versions WHERE project_id = ? AND created_at >= ?::date', [pid, seit]),
        db.all(
          `SELECT c.id, a.name, c.answered_at AS zeit FROM casting_requests c LEFT JOIN agencies a ON a.id = c.agency_id
            WHERE c.project_id = ? AND c.answered_at >= ?::date`, [pid, seit]),
        db.all(
          `SELECT r.id, r.decision, r.status, k.label, r.decided_at AS zeit FROM reviews r LEFT JOIN cuts k ON k.id = r.cut_id
            WHERE r.project_id = ? AND r.decided_at >= ?::date`, [pid, seit]),
        // Verträge nur für die Produktion
        ohne ? Promise.resolve([]) : db.all(
          `SELECT v.id, COALESCE(c.actor_name, cr.name, v.title) AS name,
                  CASE WHEN v.declined_at IS NOT NULL THEN 'abgelehnt' ELSE 'bestaetigt' END AS stand,
                  GREATEST(v.confirmed_at, v.declined_at) AS zeit
             FROM contracts v
             LEFT JOIN "cast" c ON v.person_type = 'cast' AND c.id = v.person_id
             LEFT JOIN crew cr ON v.person_type = 'crew' AND cr.id = v.person_id
            WHERE v.project_id = ? AND (v.confirmed_at >= ?::date OR v.declined_at >= ?::date)`, [pid, seit, seit]),
        db.all(
          `SELECT s.id, s.scene_number, COUNT(*)::int AS n, MAX(k.created_at) AS zeit
             FROM comments k JOIN scenes s ON s.id = k.entity_id
            WHERE k.project_id = ? AND k.entity_type = 'scene' AND k.created_at >= ?::date AND k.author IS DISTINCT FROM ?
            GROUP BY s.id, s.scene_number`, [pid, seit, autor]),
        db.all(
          `SELECT id, label, version, created_at AS zeit FROM cuts
            WHERE project_id = ? AND created_at >= ?::date AND created_by IS DISTINCT FROM ?`, [pid, seit, ich]),
      ]) as any[][]
      const zeile = (art: string, pfad: string, zeit: unknown, werte: Record<string, unknown>) => ({ art, pfad, zeit, werte })
      return [
        ...fassungen.map((x) => zeile('fassung', 'drehbuch', x.zeit, { farbe: x.color, szenen: x.szenen })),
        ...plaeneNeu.map((x) => zeile('plan', 'drehplan', x.zeit, { name: x.name })),
        ...agenturen.map((x) => zeile('agentur', 'agenturen', x.zeit, { name: x.name })),
        ...abnahmen.map((x) => zeile('abnahme', 'abnahme', x.zeit, { fassung: x.label, stand: x.decision || x.status })),
        ...vertraege.map((x) => zeile('vertrag', 'vertraege', x.zeit, { name: x.name, stand: x.stand })),
        ...kommentare.map((x) => zeile('kommentare', 'kommentare', x.zeit, { n: x.n, nr: x.scene_number, szene_id: x.id })),
        ...schnitte.map((x) => zeile('schnitt', 'abnahme', x.zeit, { name: x.label, version: x.version })),
      ].sort((a, b) => new Date(String(b.zeit)).getTime() - new Date(String(a.zeit)).getTime()).slice(0, 6)
    } : null,
  }

  const bloecke = await bloeckeRechnen(rechner)
  res.json({
    data: {
      stand: new Date().toISOString(),
      heute,
      phase,
      hinweis,
      rolle,
      ich: { crew: personen.crew, cast: personen.cast, abteilungen, namen },
      projekt: {
        id: projekt.id, titel: projekt.title, format: projekt.format || null, laufzeit: projekt.length_minutes || null, status: projekt.status,
        szenen: szenen.filter((s) => !s.omitted).length, achtel: stand.seiten.gesamt, drehtage: stand.drehtage,
        darsteller: projekt.darsteller, stab: projekt.stab,
      },
      ...bloecke,
    },
    error: null,
  })
})

/**
 * Die Geldzeilen der Vorbereitung, nur für die Produktion: Verträge,
 * Versicherung bis zum letzten Drehtag, Finanzierung zugesagt.
 */
async function vorbereitungGeld(pid: number, tage: any[], heute: string) {
  const [vertraege, versicherungen, kalkulation, plan, aus] = await Promise.all([
    db.all(
      `SELECT v.id, v.status, v.confirmed_at IS NOT NULL OR EXISTS (
                SELECT 1 FROM project_files f WHERE f.entity_type = 'contract' AND f.entity_id = v.id AND f.kind = 'vertrag' AND f.deleted_at IS NULL) AS fertig
         FROM contracts v WHERE v.project_id = ? AND v.declined_at IS NULL AND v.status <> 'abgelehnt'`, [pid]) as Promise<any[]>,
    db.all('SELECT id, end_date FROM insurances WHERE project_id = ?', [pid]) as Promise<any[]>,
    massgeblicheKalkulation(pid),
    massgeblicherFinanzierungsplan(pid),
    ausKalkulation(pid),
  ])
  const letzter = tage.filter(istAktiv).map((t) => tag(t.date)).sort().pop() ?? null
  const eintraege = plan ? await db.all('SELECT id, amount_cents, status FROM financing_entries WHERE financing_version_id = ?', [plan.id]) as any[] : []
  const f = finanzierungsstand([...eintraege, ...zeilenAusKalkulation(aus)], [], kalkulation?.total_cents ?? 0, heute)
  // Abgerundet, und nie 100 neben einer Lücke (Mangel M4)
  const prozent = f.herstellungskosten_cents > 0
    ? Math.min(f.zugesagt_cents < f.herstellungskosten_cents ? 99 : 100, Math.floor((f.zugesagt_cents / f.herstellungskosten_cents) * 100))
    : null
  return [
    { code: 'vertraege', a: vertraege.filter((v) => v.fertig === true).length, b: vertraege.length, pfad: 'vertraege' },
    { code: 'versicherung', a: versicherungen.filter((v) => !letzter || !tag(v.end_date) || tag(v.end_date) >= letzter).length, b: versicherungen.length, pfad: 'versicherungen' },
    { code: 'finanzierung', a: f.zugesagt_cents, b: f.herstellungskosten_cents, prozent, pfad: 'budget' },
  ]
}

/**
 * GET /api/projects/:projectId/dashboard/geld - die Kachel Geld, nur für die
 * Produktion (lib/gagenschutz.ts sperrt den Pfad; hier noch einmal, weil die
 * Rolle schon bekannt ist).
 */
router.get('/projects/:projectId/dashboard/geld', async (req: Request, res: Response) => {
  const pid = Number(req.params.projectId)
  const rolle: string = (req as any).projectRole ?? 'admin'
  if (!siehtGagen(rolle)) return res.status(403).json({ data: null, error: GESPERRT })
  const heute = heuteISO()

  const [kosten, kalkulation, plan, aus, cashflow, zettel, tage] = await Promise.all([
    kostenstandLaden(pid),
    massgeblicheKalkulation(pid),
    massgeblicherFinanzierungsplan(pid),
    ausKalkulation(pid),
    ladeCashflow(pid, 'woche'),
    zettelDesProjekts(db, pid),
    db.all(
      `SELECT d.id, d.day_number, d.date, d.status, COALESCE(u.is_main, true) AS unit_is_main, ${unitKuerzelSql('u')} AS unit_kuerzel,
              EXISTS (SELECT 1 FROM daily_reports r WHERE r.shoot_day_id = d.id) AS bericht
         FROM shoot_days d LEFT JOIN units u ON u.id = ${effektiveUnit('d')} WHERE d.project_id = ?`, [pid]) as Promise<any[]>,
  ])
  if (!kosten.budget_version) return res.json({ data: { kalkulation: false }, error: null })

  const eintraege = plan ? await db.all('SELECT id, amount_cents, status FROM financing_entries WHERE financing_version_id = ?', [plan.id]) as any[] : []
  const raten = eintraege.length
    ? await db.all('SELECT id, entry_id, amount_cents, due_on, received_on FROM financing_installments WHERE entry_id = ANY(?::int[])', [eintraege.map((e) => e.id)]) as any[]
    : []
  const f = finanzierungsstand([...eintraege, ...zeilenAusKalkulation(aus)], raten, kalkulation?.total_cents ?? 0, heute)
  const naechste = raten.filter((r) => !tag(r.received_on) && tag(r.due_on) >= heute).sort((a, b) => tag(a.due_on).localeCompare(tag(b.due_on)))[0]

  // Dreh in Prozent: gedrehte gegen aktive Tage der Haupteinheit (Z2 wie lib/drehstand.ts)
  const haupt = tage.filter((t) => istAktiv(t) && istHaupt(t))
  const gedreht = haupt.filter((t) => t.status === 'Abgedreht' || (tag(t.date) < heute && t.bericht === true))
  const abgerundet = (a: number, b: number) => (b > 0 ? Math.min(a < b ? 99 : 100, Math.floor((a / b) * 100)) : null)

  // Gestern: der letzte gedrehte Tag mit Stundenzetteln
  const zettelTage = new Set(zettel.zeilen.map((z) => Number(z.shoot_day_id)))
  const gestern = tage.filter((t) => istAktiv(t) && tag(t.date) < heute && zettelTage.has(Number(t.id))).sort((a, b) => tag(b.date).localeCompare(tag(a.date)))[0]
  const ausGestern = gestern ? zettel.zeilen.filter((z) => Number(z.shoot_day_id) === Number(gestern.id)) : []
  const zuschlag = (z: any) => zettel.ergebnis.get(Number(z.id))?.surcharge_cents ?? 0

  const t = kosten.totals
  res.json({
    data: {
      kalkulation: true,
      soll_cents: t.soll_cents, ist_cents: t.ist_cents, endstand_cents: t.endstand_cents, abweichung_cents: t.abweichung_cents,
      ueberschreitungen: (kosten.rows as any[])
        .filter((r) => zahl(r.abweichung_cents) > 0)
        .sort((a, b) => zahl(b.abweichung_cents) - zahl(a.abweichung_cents)).slice(0, 3)
        .map((r) => ({ gruppe: r.gruppe, name: r.category, abweichung_cents: zahl(r.abweichung_cents) })),
      // Überschreitungsreserve nur im FFA-Schema
      reserve_cents: (kosten as any).rechenwerk?.reserve ?? null,
      ist_prozent: abgerundet(t.ist_cents, t.soll_cents),
      dreh_prozent: abgerundet(gedreht.length, haupt.length),
      finanzierung: {
        zugesagt_cents: f.zugesagt_cents, herstellungskosten_cents: f.herstellungskosten_cents, luecke_cents: f.luecke_cents,
        ueberfaellig: f.ueberfaellig, naechste_rate: naechste ? { amount_cents: zahl(naechste.amount_cents), due_on: tag(naechste.due_on) } : null,
      },
      unterdeckung_ab: cashflow.erste_unterdeckung,
      gestern: gestern ? {
        tag: { id: Number(gestern.id), nr: gestern.day_number, datum: tag(gestern.date), unit: gestern.unit_kuerzel ?? null },
        ueberstunden: ausGestern.filter((z) => zahl(z.overtime_hours) > 0).length,
        zuschlaege_cents: ausGestern.reduce((n, z) => n + zuschlag(z), 0),
        aufgelaufen_cents: zettel.zeilen.reduce((n, z) => n + zuschlag(z), 0),
      } : null,
    },
    error: null,
  })
})

export default router
