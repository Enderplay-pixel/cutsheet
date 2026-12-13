/**
 * Offene Punkte aus einer Quelle (Dashboard-Plan, AP DA4).
 *
 * Vorher sammelte "Was anliegt" (routes/anliegen.ts) je Firma und der
 * Projektabschluss (routes/abschluss.ts) je Projekt mit eigenen Abfragen und
 * lieferte fertige deutsche Sätze. Hier entsteht jeder Punkt einmal, als
 * `code` mit `werte`; die Sätze baut, wer ihn zeigt (Anliegen und Abschluss
 * auf Deutsch wie bisher, der Client über texte/OffenePunkte.ts).
 *
 * Eine Abfrage je Quelle über alle Projekte, nie eine je Projekt: Die Firma
 * fragt für zwanzig Projekte auf einmal.
 *
 * Stufen: `sofort` sperrt etwas, ist heute dran oder überfällig; `bald` will
 * in den nächsten Tagen erledigt sein. Was noch nicht dran ist, ist kein
 * Punkt.
 *
 * Rechte: `rolle` ist die Projektrolle des Kontos. Wer was sieht, steht in
 * `SICHT`; Regie und Abteilung sehen nur eigene Aufgaben, die Abteilung nur
 * Zettel ihrer Abteilung. `rolle: null` filtert nicht - so fragt die Firma,
 * die ihre Rechte selbst prüft (erfordereFirma), und der Abschluss, der
 * jedem Mitglied seine Zahlen zeigt. Beträge nur ohne `ohneGagen`.
 *
 * Abgeschlossene Projekte filtert diese Datei nicht: Der Abschluss braucht
 * seine Raten auch danach. "Was anliegt" lässt sie für Nachweise, Raten und
 * Genehmigungen selbst weg, wie vorher.
 */
import { heuteISO } from './datum'
import { plusTage } from './board'
import { tageZwischen } from './mahnwesen'
import { alterAm, KIND_BIS_ALTER } from './jugendschutz'
import { fristStand } from './dateien'
import { genehmigungsMeldungen } from './genehmigungen'
import { drehstand, istAktiv, type DrehTag } from './drehstand'
import { effektiveUnit, unitKuerzelSql } from './units'
import { istEigeneAufgabe } from './konto'
import { fristVon, FRIST_DREHTAG_SQL } from './aufgabenFrist'
import { gleicheAbteilung } from './zettelStand'
import { coverSetsFuer, istAussen, offeneCoverSets, type CoverSet } from './coverSets'
import { wetterDerTage } from '../services/wetter'

type Lesen = { all: (sql: string, werte?: any[]) => Promise<any[]> }

export const PUNKT_CODES = [
  'dispo_fehlt', 'dispo_unbestaetigt', 'bericht_fehlt', 'tag_ungeklaert',
  'zettel_pruefen', 'zettel_freigeben', 'rolle_unbesetzt', 'liegen_geblieben', 'nicht_eingeplant',
  'aufgabe', 'vertrag_offen', 'bewilligung', 'casting', 'nachweis', 'genehmigung', 'rate', 'mail',
  'versicherung', 'abnahme', 'vfx', 'postphase', 'wetter_aussen',
] as const
export type PunktCode = (typeof PUNKT_CODES)[number]
export type Stufe = 'sofort' | 'bald'

export type OffenerPunkt = {
  code: PunktCode
  /** Was der Satz braucht; Namen und Titel aus den Daten, sonst Zahlen und Daten */
  werte: Record<string, unknown>
  stufe: Stufe
  /** Der Tag, an dem der Punkt hängt (JJJJ-MM-TT), sonst null */
  datum: string | null
  /** Wohin man klickt, ab der Wurzel der App */
  pfad: string
  projekt_id: number
}

export type Optionen = {
  projektIds: number[]
  heute: string
  ohneGagen: boolean
  /** Projektrolle des Kontos; null filtert nicht (Firma, Abschluss) */
  rolle: string | null
  /** Abteilungen des Kontos (lib/konto.ts), für Zettel und eigene Aufgaben */
  abteilungen?: string[]
  /**
   * Das Konto und seine Personen im Stab, für "eigene" Aufgaben. Der Plan
   * nannte hier den Namen; seit AU1 hängt eine Aufgabe an Person oder Konto.
   */
  konto?: { userId: number; crew: number[] }
  /** Nur diese Codes rechnen - Anliegen und Abschluss brauchen nicht alles */
  nur?: readonly PunktCode[]
}

type Gruppe = 'produktion' | 'regie' | 'abteilung' | 'nurlesen'

const gruppeDer = (rolle: string): Gruppe =>
  rolle === 'admin' || rolle === 'producer' ? 'produktion'
    : rolle === 'director' ? 'regie'
      : rolle === 'dept_head' ? 'abteilung'
        : 'nurlesen'

const PR: Gruppe[] = ['produktion', 'regie']

/** Wer welchen Code sieht (Tabelle "Codes und Stufen" im Plan). Geld und Verträge nur die Produktion. */
export const SICHT: Record<PunktCode, Gruppe[]> = {
  dispo_fehlt: PR, dispo_unbestaetigt: PR, bericht_fehlt: PR, tag_ungeklaert: PR,
  zettel_pruefen: ['produktion', 'abteilung'],
  zettel_freigeben: ['produktion'],
  rolle_unbesetzt: PR, liegen_geblieben: PR, nicht_eingeplant: PR,
  aufgabe: ['produktion', 'regie', 'abteilung'],
  vertrag_offen: ['produktion'],
  bewilligung: PR, casting: PR, nachweis: PR, genehmigung: PR,
  rate: ['produktion'],
  mail: PR,
  versicherung: ['produktion'],
  abnahme: PR, vfx: PR, postphase: PR,
  wetter_aussen: PR,
}

/** Ab so vielen Tagen fragt man bei einem versendeten Vertrag nach, ab so vielen ist es dringend (wie bisher in Anliegen). */
const VERTRAG_OFFEN_AB = 5
const VERTRAG_DRINGEND_AB = 14
/** Eine Anfrage an eine Agentur ohne abgelaufene Frist zählt nach so vielen Tagen */
const CASTING_OFFEN_AB = 7
/**
 * Regen an einem Außentag (AP DA10): ab dieser Wahrscheinlichkeit in einer
 * Stunde der Drehzeit, in den nächsten drei Tagen. 60 % ist eine Vorgabe des
 * Plans, keine Messung; deshalb steht die Zahl immer im Satz.
 */
const REGEN_AB = 60
const WETTER_TAGE = 3

const tag = (v: unknown) => String(v ?? '').slice(0, 10)
const istDatum = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)

export async function offenePunkte(z: Lesen, o: Optionen): Promise<OffenerPunkt[]> {
  const ids = [...new Set(o.projektIds.map(Number))].filter((n) => Number.isInteger(n) && n > 0)
  if (!ids.length) return []
  const heute = tag(o.heute)
  const gruppe = o.rolle === null ? null : gruppeDer(o.rolle)
  const will = (c: PunktCode) => (!o.nur || o.nur.includes(c)) && (gruppe === null || SICHT[c].includes(gruppe))
  const nurEigeneAufgaben = gruppe === 'regie' || gruppe === 'abteilung'
  const abteilungen = o.abteilungen ?? []
  const punkte: OffenerPunkt[] = []
  const neu = (projekt: unknown, code: PunktCode, stufe: Stufe, datum: string | null, pfad: string, werte: Record<string, unknown>) =>
    punkte.push({ code, werte, stufe, datum: datum && istDatum(datum) ? datum : null, pfad: `/projects/${Number(projekt)}/${pfad}`, projekt_id: Number(projekt) })

  // Die Drehtage brauchen mehrere Quellen; sie werden einmal geladen.
  let tageLaden: Promise<any[]> | null = null
  const drehtage = () => (tageLaden ??= z.all(
    `SELECT d.id, d.project_id, d.day_number, d.date, d.status, u.id AS unit_id,
            ${unitKuerzelSql('u')} AS unit_kuerzel, cs.id AS dispo_id,
            (SELECT COUNT(*) FROM call_sheet_entries e WHERE e.call_sheet_id = cs.id) AS eintraege,
            (SELECT COUNT(*) FROM call_sheet_entries e WHERE e.call_sheet_id = cs.id AND e.confirmed_at IS NOT NULL) AS bestaetigt,
            EXISTS (SELECT 1 FROM daily_reports r WHERE r.shoot_day_id = d.id) AS bericht
       FROM shoot_days d
       LEFT JOIN units u ON u.id = ${effektiveUnit('d')}
       LEFT JOIN call_sheets cs ON cs.shoot_day_id = d.id
      WHERE d.project_id = ANY(?::int[])
      ORDER BY d.date, d.day_number, d.id`, [ids]))
  const tagWert = (t: any) => ({ nr: Number(t.day_number), unit: t.unit_kuerzel ?? null })
  const aktiv = async () => (await drehtage()).filter((t) => istAktiv({ id: t.id, date: tag(t.date), status: t.status }))

  const quellen: Array<Promise<void>> = []
  const quelle = (codes: PunktCode[], rechnen: () => Promise<void>) => { if (codes.some(will)) quellen.push(rechnen()) }

  // Dispo des nächsten Tages je Unit, Berichte und Stand der vergangenen Tage
  quelle(['dispo_fehlt', 'dispo_unbestaetigt', 'bericht_fehlt', 'tag_ungeklaert'], async () => {
    const naechster = new Map<string, any>()
    for (const t of await aktiv()) {
      const d = tag(t.date)
      if (d < heute) {
        const seit = tageZwischen(d, heute)
        if (!t.bericht && will('bericht_fehlt')) {
          neu(t.project_id, 'bericht_fehlt', seit <= 2 ? 'sofort' : 'bald', d, `tagesbericht?tag=${Number(t.id)}`, { tag: tagWert(t), drehtag_id: Number(t.id), tage: seit })
        } else if (t.bericht && t.status !== 'Abgedreht' && will('tag_ungeklaert')) {
          neu(t.project_id, 'tag_ungeklaert', 'bald', d, 'drehplan', { tag: tagWert(t), drehtag_id: Number(t.id), status: t.status })
        }
        continue
      }
      // Ein heute schon abgedrehter Tag braucht keine Dispo mehr; der nächste zählt
      if (t.status === 'Abgedreht') continue
      const schluessel = `${t.project_id}:${t.unit_id ?? ''}`
      if (!naechster.has(schluessel)) naechster.set(schluessel, t)
    }
    for (const t of naechster.values()) {
      const d = tag(t.date)
      const bis = tageZwischen(heute, d)
      const eintraege = Number(t.eintraege) || 0
      const bestaetigt = Number(t.bestaetigt) || 0
      const werte = { tag: tagWert(t), drehtag_id: Number(t.id), tage: bis }
      if (bis <= 2 && (!t.dispo_id || eintraege === 0) && will('dispo_fehlt')) {
        neu(t.project_id, 'dispo_fehlt', 'sofort', d, `tagesdispo/${t.id}`, { ...werte, angelegt: !!t.dispo_id })
      } else if (bis <= 1 && t.dispo_id && eintraege > 0 && bestaetigt < eintraege && will('dispo_unbestaetigt')) {
        neu(t.project_id, 'dispo_unbestaetigt', 'sofort', d, `tagesdispo/${t.id}`, { ...werte, a: bestaetigt, b: eintraege })
      }
    }
  })

  // Regen an Außentagen (AP DA10). Nur aus dem Zwischenspeicher der
  // Vorhersage, nie nach außen: Die Punkte laufen bei jedem Laden des
  // Dashboards; gefüllt wird der Speicher von Dashboard, Dispo und Tagesblatt.
  quelle(['wetter_aussen'], async () => {
    const bis = plusTage(heute, WETTER_TAGE)
    const tage = (await aktiv()).filter((t) => t.status !== 'Abgedreht' && tag(t.date) >= heute && tag(t.date) <= bis)
    if (!tage.length) return
    const szenen = await z.all(
      `SELECT sds.shoot_day_id, s.id AS scene_id, s.int_ext, s.location_id
         FROM shoot_day_scenes sds JOIN scenes s ON s.id = sds.scene_id AND NOT s.omitted
        WHERE sds.shoot_day_id = ANY(?::int[])`, [tage.map((t) => Number(t.id))])
    const szenenDes = (id: number) => szenen.filter((s) => Number(s.shoot_day_id) === id)
    const aussen = tage.filter((t) => szenenDes(Number(t.id)).some((s) => istAussen(s.int_ext)))
    if (!aussen.length) return
    const wetter = await wetterDerTage(z, aussen.map((t) => Number(t.id)), heute, { nurSpeicher: true })
    // "sofort" nur für den nächsten Drehtag des Projekts
    const naechster = new Map<number, string>()
    for (const t of tage) if (!naechster.has(Number(t.project_id))) naechster.set(Number(t.project_id), tag(t.date))
    const cover = new Map<number, Promise<CoverSet[]>>()
    for (const t of aussen) {
      const regen = wetter.get(Number(t.id))?.werte?.regen
      if (regen === null || regen === undefined || regen < REGEN_AB) continue
      const pid = Number(t.project_id)
      if (!cover.has(pid)) cover.set(pid, offeneCoverSets(z, pid))
      const liste = szenenDes(Number(t.id)).map((s) => ({ scene_id: Number(s.scene_id), int_ext: s.int_ext, location_id: s.location_id }))
      neu(pid, 'wetter_aussen', tag(t.date) === naechster.get(pid) ? 'sofort' : 'bald', tag(t.date), `tagesdispo/${Number(t.id)}`, {
        tag: tagWert(t), drehtag_id: Number(t.id), regen,
        n: liste.filter((s) => istAussen(s.int_ext)).length,
        c: coverSetsFuer(liste, await cover.get(pid)!).length,
      })
    }
  })

  // Versicherung bis zum letzten aktiven Drehtag
  quelle(['versicherung'], async () => {
    const [tage, versicherungen] = await Promise.all([aktiv(), z.all(
      `SELECT id, project_id, ins_type, provider, end_date FROM insurances
        WHERE project_id = ANY(?::int[]) AND end_date IS NOT NULL AND end_date <> ''`, [ids])])
    const letzter = new Map<number, string>()
    for (const t of tage) {
      const pid = Number(t.project_id)
      if (tag(t.date) > (letzter.get(pid) ?? '')) letzter.set(pid, tag(t.date))
    }
    for (const v of versicherungen) {
      const bis = tag(v.end_date)
      const ende = letzter.get(Number(v.project_id))
      if (!ende || !istDatum(bis) || bis >= ende) continue
      neu(v.project_id, 'versicherung', 'bald', bis, 'versicherungen', { art: v.ins_type, anbieter: v.provider || null, bis, letzter_drehtag: ende })
    }
  })

  // Z7 und Z8 aus lib/drehstand.ts, je Projekt eine Zeile
  quelle(['liegen_geblieben', 'nicht_eingeplant'], async () => {
    const [tage, szenen, zuordnungen] = await Promise.all([
      drehtage(),
      z.all('SELECT id, project_id, scene_number, eighths, omitted, shot_status FROM scenes WHERE project_id = ANY(?::int[]) ORDER BY id', [ids]),
      z.all(`SELECT sds.shoot_day_id, sds.scene_id FROM shoot_day_scenes sds
               JOIN shoot_days sd ON sd.id = sds.shoot_day_id WHERE sd.project_id = ANY(?::int[])`, [ids]),
    ])
    for (const pid of ids) {
      const eigeneTage: DrehTag[] = tage.filter((t) => Number(t.project_id) === pid).map((t) => ({ id: Number(t.id), date: tag(t.date), status: t.status }))
      const tagIds = new Set(eigeneTage.map((t) => t.id))
      const eigeneSzenen = szenen.filter((s) => Number(s.project_id) === pid)
      if (!eigeneSzenen.length) continue
      const stand = drehstand({
        tage: eigeneTage, szenen: eigeneSzenen, berichte: [], heute,
        zuordnungen: zuordnungen.filter((x) => tagIds.has(Number(x.shoot_day_id))),
      })
      const nummer = new Map(eigeneSzenen.map((s) => [Number(s.id), String(s.scene_number ?? '')]))
      const zeile = (code: PunktCode, kennungen: number[], pfad: string) => {
        if (kennungen.length && will(code)) neu(pid, code, 'bald', null, pfad, { n: kennungen.length, szenen: kennungen.map((id) => nummer.get(Number(id)) ?? '') })
      }
      zeile('liegen_geblieben', stand.liegenGeblieben, 'drehplan')
      zeile('nicht_eingeplant', stand.nichtEingeplant, 'staebchenplan')
    }
  })

  // Rollen ohne Besetzung, die in den nächsten 21 Tagen gebraucht werden
  quelle(['rolle_unbesetzt'], async () => {
    const [tage, rollen] = await Promise.all([aktiv(), z.all(
      `SELECT DISTINCT ch.id, ch.project_id, ch.name, sds.shoot_day_id
         FROM characters ch
         JOIN scene_characters sc ON sc.character_id = ch.id
         JOIN scenes s ON s.id = sc.scene_id AND s.omitted = false
         JOIN shoot_day_scenes sds ON sds.scene_id = s.id
        WHERE ch.project_id = ANY(?::int[])
          AND NOT EXISTS (SELECT 1 FROM "cast" b WHERE b.character_id = ch.id)`, [ids])])
    const tagNachId = new Map(tage.map((t) => [Number(t.id), t]))
    const erster = new Map<number, { rolle: any; t: any; bis: number }>()
    for (const r of rollen) {
      const t = tagNachId.get(Number(r.shoot_day_id))
      if (!t) continue
      const bis = tageZwischen(heute, tag(t.date))
      if (bis < 0 || bis > 21) continue
      const bisher = erster.get(Number(r.id))
      if (!bisher || bis < bisher.bis) erster.set(Number(r.id), { rolle: r, t, bis })
    }
    for (const { rolle, t, bis } of erster.values()) {
      neu(rolle.project_id, 'rolle_unbesetzt', bis <= 7 ? 'sofort' : 'bald', tag(t.date), 'besetzung', { rolle: rolle.name, tag: tagWert(t), drehtag_id: Number(t.id), tage: bis })
    }
  })

  // Stundenzettel: zu prüfen nach dem Drehtag, freizugeben sobald geprüft - je Drehtag eine Zeile
  quelle(['zettel_pruefen', 'zettel_freigeben'], async () => {
    const zettel = await z.all(
      `SELECT t.project_id, t.shoot_day_id, t.status, c.department, d.day_number, d.date, ${unitKuerzelSql('u')} AS unit_kuerzel
         FROM timesheets t
         JOIN shoot_days d ON d.id = t.shoot_day_id
         LEFT JOIN units u ON u.id = ${effektiveUnit('d')}
         LEFT JOIN crew c ON t.person_type = 'crew' AND c.id = t.person_id
        WHERE t.project_id = ANY(?::int[]) AND t.status IN ('erfasst', 'geprueft')`, [ids])
    const jeTag = new Map<string, { code: PunktCode; t: any; n: number }>()
    for (const t of zettel) {
      const code: PunktCode = t.status === 'erfasst' ? 'zettel_pruefen' : 'zettel_freigeben'
      if (!will(code)) continue
      if (code === 'zettel_pruefen' && tag(t.date) >= heute) continue
      if (code === 'zettel_pruefen' && gruppe === 'abteilung' && !gleicheAbteilung(abteilungen, t.department)) continue
      const schluessel = `${code}:${t.shoot_day_id}`
      const eintrag = jeTag.get(schluessel) ?? { code, t, n: 0 }
      eintrag.n++
      jeTag.set(schluessel, eintrag)
    }
    for (const { code, t, n } of jeTag.values()) {
      // Mit dem Tag in der Adresse: die Seite öffnet genau ihn (AP DA9)
      neu(t.project_id, code, 'bald', tag(t.date), `timesheets?tag=${Number(t.shoot_day_id)}`, { tag: tagWert(t), drehtag_id: Number(t.shoot_day_id), n })
    }
  })

  // Aufgaben mit Frist bis in sieben Tagen
  quelle(['aufgabe'], async () => {
    // Frist nach Z2 (lib/aufgabenFrist.ts): auch "n Tage vor Drehtag", deren
    // due_date leer ist (Aufgaben-Plan AU3) - deshalb im Code gefiltert
    const bis = plusTage(heute, 7)
    const aufgaben = (await z.all(
      `SELECT t.id, t.project_id, t.title, t.due_date, t.due_offset_days, t.shoot_day_id, t.department, t.assignee, t.assignee_crew_id, t.assignee_user_id,
              c.name AS stab_name, k.name AS konto_name, ${FRIST_DREHTAG_SQL}
         FROM project_tasks t
         LEFT JOIN crew c ON c.id = t.assignee_crew_id
         LEFT JOIN users k ON k.id = t.assignee_user_id
        WHERE t.project_id = ANY(?::int[]) AND t.status <> 'erledigt'
          AND (t.due_date IS NOT NULL OR t.due_offset_days IS NOT NULL)`, [ids]))
      .map((a) => ({ ...a, frist: fristVon(a, a.frist_drehtag) }))
      .filter((a) => a.frist !== null && a.frist <= bis)
      .sort((a, b) => a.frist.localeCompare(b.frist) || Number(a.id) - Number(b.id))
    const konto = { userId: o.konto?.userId ?? null, crew: o.konto?.crew ?? [], abteilungen }
    for (const a of aufgaben) {
      if (nurEigeneAufgaben && !istEigeneAufgabe(a, konto)) continue
      const frist: string = a.frist
      const zustaendig = a.assignee_crew_id != null ? a.stab_name : a.assignee_user_id != null ? a.konto_name : a.assignee
      neu(a.project_id, 'aufgabe', frist < heute ? 'sofort' : 'bald', frist, 'aufgaben', { titel: a.title, zustaendig: zustaendig || null, tage: tageZwischen(heute, frist) })
    }
  })

  // Verträge, auf die seit fünf Tagen niemand geantwortet hat (Regel aus Anliegen)
  quelle(['vertrag_offen'], async () => {
    for (const v of await z.all(
      `SELECT id, project_id, title, sent_at FROM contracts
        WHERE project_id = ANY(?::int[]) AND status = 'versendet' ORDER BY sent_at ASC`, [ids])) {
      // sent_at ist ein Zeitstempel; pg liefert ihn als Date (Anliegen, 24.10.2026)
      const verschickt = v.sent_at ? heuteISO(new Date(v.sent_at)) : null
      const tage = verschickt ? tageZwischen(verschickt, heute) : 0
      if (tage < VERTRAG_OFFEN_AB) continue
      neu(v.project_id, 'vertrag_offen', tage >= VERTRAG_DRINGEND_AB ? 'sofort' : 'bald', verschickt, 'vertraege', { titel: v.title, tage })
    }
  })

  // Kinder ohne Bewilligung nach Paragraf 6 JArbSchG, aus Besetzung und
  // Komparserie - wie die Jugendschutz-Seite. Ohne Bewilligung darf nicht
  // gedreht werden, das ist nie nur "bald".
  quelle(['bewilligung'], async () => {
    for (const k of await z.all(
      `SELECT k.*,
              (SELECT MIN(sd.date) FROM call_sheet_entries cse
                 JOIN call_sheets cs ON cse.call_sheet_id = cs.id
                 JOIN shoot_days sd ON cs.shoot_day_id = sd.id
                WHERE cse.person_type = k.art AND cse.person_id = k.id
                  AND sd.project_id = k.project_id) AS erster_tag
         FROM (SELECT 'cast' AS art, id, actor_name AS name, birthdate, project_id
                 FROM "cast" WHERE birthdate IS NOT NULL AND permit_granted = false
               UNION ALL
               SELECT 'extra' AS art, id, name, birthdate, project_id
                 FROM extras WHERE birthdate IS NOT NULL AND permit_granted = false) k
        WHERE k.project_id = ANY(?::int[])
        ORDER BY k.project_id, k.art, k.id`, [ids])) {
      const alter = alterAm(tag(k.birthdate), heute)
      if (alter >= KIND_BIS_ALTER) continue
      const erster = k.erster_tag ? tag(k.erster_tag) : null
      neu(k.project_id, 'bewilligung', 'sofort', erster, 'vertraege', {
        name: k.name, komparserie: k.art === 'extra', alter, tage: erster ? tageZwischen(heute, erster) : null,
      })
    }
  })

  // Anfragen an Agenturen: Frist vorbei, oder seit sieben Tagen ohne Antwort
  quelle(['casting'], async () => {
    for (const a of await z.all(
      `SELECT r.id, r.project_id, r.deadline, r.sent_at, r.reminded_at, a.name AS agentur
         FROM casting_requests r LEFT JOIN agencies a ON r.agency_id = a.id
        WHERE r.project_id = ANY(?::int[]) AND r.status = 'versendet'
        ORDER BY r.sent_at ASC`, [ids])) {
      const verschickt = a.sent_at ? heuteISO(new Date(a.sent_at)) : null
      const tage = verschickt ? tageZwischen(verschickt, heute) : 0
      const frist = a.deadline ? tag(a.deadline) : null
      const fristVorbei = frist !== null && frist < heute
      if (!fristVorbei && tage < CASTING_OFFEN_AB) continue
      neu(a.project_id, 'casting', fristVorbei ? 'sofort' : 'bald', frist ?? verschickt, 'agenturen', {
        agentur: a.agentur || null, tage, frist, nachgefasst: !!a.reminded_at,
      })
    }
  })

  // Nachweise mit Ablaufdatum: abgelaufen sperrt, ablaufend will verlängert sein
  quelle(['nachweis'], async () => {
    for (const n of await z.all(
      `SELECT id, project_id, filename, title, valid_until FROM project_files
        WHERE project_id = ANY(?::int[]) AND valid_until IS NOT NULL AND deleted_at IS NULL
        ORDER BY valid_until ASC`, [ids])) {
      const stand = fristStand(n.valid_until, heute)
      if (stand !== 'abgelaufen' && stand !== 'laeuft_ab') continue
      const bis = tag(n.valid_until)
      neu(n.project_id, 'nachweis', stand === 'abgelaufen' ? 'sofort' : 'bald', bis, 'ablage', { titel: n.title || n.filename, tage: tageZwischen(heute, bis) })
    }
  })

  // Drehgenehmigungen (AP C3): ein Drehtag in den nächsten 14 Tagen ohne
  // vorliegende Genehmigung, oder eine vorliegende, die bald abläuft.
  // Vergangene Drehtage stehen im Konfliktradar und im Abschluss.
  quelle(['genehmigung'], async () => {
    const [meldungen, ablaufend] = await Promise.all([
      genehmigungsMeldungen(ids, heute),
      z.all(
        `SELECT g.title, g.valid_until, g.project_id, l.name AS motiv FROM permits g JOIN locations l ON l.id = g.location_id
          WHERE g.project_id = ANY(?::int[]) AND g.status = 'liegt vor' AND g.valid_until IS NOT NULL AND g.valid_until >= ?`,
        [ids, heute]),
    ])
    for (const [pid, liste] of meldungen) {
      for (const g of liste.filter((x) => x.tage_bis >= 0 && x.tage_bis <= 14)) {
        neu(pid, 'genehmigung', g.tage_bis === 0 ? 'sofort' : 'bald', g.datum, 'motive', {
          art: 'fehlt', motiv: g.motiv, tag_nr: g.day_number, drehtag_id: g.shoot_day_id, tage: g.tage_bis,
        })
      }
    }
    for (const g of ablaufend) {
      const bis = tag(g.valid_until)
      if (fristStand(bis, heute) !== 'laeuft_ab') continue
      neu(g.project_id, 'genehmigung', 'bald', bis, 'motive', { art: 'laeuft_ab', motiv: g.motiv, titel: g.title || null, tage: tageZwischen(heute, bis) })
    }
  })

  // Überfällige Raten der Finanzierung (AP B2) aus dem Plan, der gilt - dem
  // neuesten, wie massgeblicherFinanzierungsplan in lib/kalkulation.ts.
  quelle(['rate'], async () => {
    for (const r of await z.all(
      `SELECT fi.id, fi.label, fi.due_on, fi.amount_cents, fe.source, fv.project_id
         FROM financing_installments fi
         JOIN financing_entries fe ON fi.entry_id = fe.id
         JOIN financing_plan_versions fv ON fe.financing_version_id = fv.id
        WHERE fv.project_id = ANY(?::int[])
          AND fv.id = (SELECT v.id FROM financing_plan_versions v WHERE v.project_id = fv.project_id ORDER BY v.created_at DESC, v.id DESC LIMIT 1)
          AND fi.due_on IS NOT NULL AND fi.due_on < ? AND fi.received_on IS NULL
        ORDER BY fi.due_on ASC`, [ids, heute])) {
      const faellig = tag(r.due_on)
      neu(r.project_id, 'rate', 'sofort', faellig, 'budget', {
        geldgeber: r.source || null, label: r.label || null, tage: tageZwischen(faellig, heute),
        ...(o.ohneGagen ? {} : { betrag_cents: Number(r.amount_cents) || 0 }),
      })
    }
  })

  // Mails eines Projekts, deren Versand endgültig gescheitert ist
  quelle(['mail'], async () => {
    for (const m of await z.all(
      `SELECT project_id, COUNT(*) AS n FROM email_outbox
        WHERE project_id = ANY(?::int[]) AND status = 'fehlgeschlagen' GROUP BY project_id`, [ids])) {
      neu(m.project_id, 'mail', 'sofort', null, 'email', { n: Number(m.n) })
    }
  })

  // Nachbearbeitung: Frist vorbei und nicht fertig
  quelle(['abnahme'], async () => {
    for (const r of await z.all(
      `SELECT id, project_id, recipient_name, deadline FROM reviews
        WHERE project_id = ANY(?::int[]) AND status IN ('entwurf', 'versendet', 'nachbesserung')
          AND deadline IS NOT NULL AND deadline < ?
        ORDER BY deadline`, [ids, heute])) {
      neu(r.project_id, 'abnahme', 'sofort', tag(r.deadline), 'abnahme', { empfaenger: r.recipient_name || null, tage: tageZwischen(tag(r.deadline), heute) })
    }
  })
  quelle(['vfx'], async () => {
    // "Abgelehnt" heißt: zurück an die Arbeit, also nicht fertig
    for (const v of await z.all(
      `SELECT project_id, COUNT(*) AS n, MIN(deadline) AS frueheste FROM vfx_shots
        WHERE project_id = ANY(?::int[]) AND status <> 'Finalisiert'
          AND deadline IS NOT NULL AND deadline <> '' AND deadline < ?
        GROUP BY project_id`, [ids, heute])) {
      neu(v.project_id, 'vfx', 'sofort', tag(v.frueheste), 'vfx', { n: Number(v.n) })
    }
  })
  quelle(['postphase'], async () => {
    for (const p of await z.all(
      `SELECT id, project_id, phase, responsible, end_date FROM post_phases
        WHERE project_id = ANY(?::int[]) AND status <> 'Abgeschlossen'
          AND end_date IS NOT NULL AND end_date <> '' AND end_date < ?
        ORDER BY end_date, sort_order, id`, [ids, heute])) {
      const ende = tag(p.end_date)
      neu(p.project_id, 'postphase', 'sofort', ende, 'postplan', { phase: p.phase, verantwortlich: p.responsible || null, tage: tageZwischen(ende, heute) })
    }
  })

  await Promise.all(quellen)
  // Sofort vor bald, darin nach Datum; ohne Datum zuletzt
  return punkte.sort((a, b) =>
    (a.stufe === b.stufe ? 0 : a.stufe === 'sofort' ? -1 : 1)
    || (a.datum === b.datum ? 0 : a.datum === null ? 1 : b.datum === null ? -1 : a.datum.localeCompare(b.datum)))
}
