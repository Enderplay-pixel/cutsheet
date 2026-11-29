/**
 * Jugendschutz eines Projekts: wer ist minderjährig, und passt der Einsatz?
 *
 * Eine Aufbereitung für die Jugendschutz-Seite (routes/vertraege.ts) und den
 * Konfliktradar (AP D7). Geprüft wird gegen die Zeiten der Tagesdisposition;
 * steht dort nichts, sagt die Prüfung das - sie erfindet keine Zeiten.
 */
import { pruefeEinsatz, grenzeFuer, alterAm } from './jugendschutz'
import { KEIN_DREHTAG_SQL } from './drehtage'
import { effektiveUnit, drehtagNameSql } from './units'
import { datumText } from './vertraege'

type Lesen = {
  all: (sql: string, werte?: any[]) => Promise<any[]>
  get: (sql: string, werte?: any[]) => Promise<any>
}

/**
 * Minuten seit Mitternacht als Uhrzeit.
 *
 * Die Dispositionen speichern Zeiten als Ganzzahl - 480 heißt 8 Uhr. Der
 * Jugendarbeitsschutz rechnet mit Uhrzeiten, weil die Grenzen im Gesetz als
 * Uhrzeiten stehen und in jeder Meldung so auftauchen sollen.
 */
export function alsUhrzeit(minuten: number): string {
  const m = Math.max(0, Math.round(Number(minuten) || 0))
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export async function jugendschutzPersonen(z: Lesen, projectId: number, heute: string) {
  const personen = (await z.all(
    `SELECT 'cast' AS art, id, actor_name AS name, birthdate, guardian_name, guardian_email, permit_granted,
            permit_reference, permit_valid_until, school_bound
       FROM "cast" WHERE project_id = ? AND birthdate IS NOT NULL
     UNION ALL
     SELECT 'extra' AS art, id, name, birthdate, guardian_name, guardian_email, permit_granted,
            '' AS permit_reference, NULL AS permit_valid_until, school_bound
       FROM extras WHERE project_id = ? AND birthdate IS NOT NULL
     UNION ALL
     SELECT 'crew' AS art, id, name, birthdate, '' AS guardian_name, '' AS guardian_email, false AS permit_granted,
            '' AS permit_reference, NULL AS permit_valid_until, NULL AS school_bound
       FROM crew WHERE project_id = ? AND birthdate IS NOT NULL`,
    [projectId, projectId, projectId]
  )) as any[]

  const minderjaehrige = personen.filter(
    (p) => alterAm(String(p.birthdate).slice(0, 10), heute) < 18
  )

  // Das Standard-Drehende des Projekts. Es gilt, solange weder die Person
  // noch die Dispo ein Ende trägt - für ein Kind sollte dort eines stehen.
  const einstellungen = (await z.get(
    'SELECT default_wrap_time FROM project_settings WHERE project_id = ?', [projectId]
  )) as any
  const standardEnde = Number(einstellungen?.default_wrap_time ?? 1200)

  // Die Dispositionen aller Minderjährigen - eine Abfrage, nicht eine je
  // Person. Ohne Datum kein Alter: undatierte Drehtage bleiben draußen. An
  // ausgefallenen, Sperr- und Reservetagen dreht niemand (AP D7).
  const einsaetze = minderjaehrige.length === 0 ? [] : (await z.all(
    `SELECT cse.person_type, cse.person_id, sd.id AS shoot_day_id, sd.date, sd.status, ${drehtagNameSql('sd', 'u')} AS tag,
            cse.call_time, cse.wrap_time, cs.general_call, cs.planned_wrap
       FROM call_sheet_entries cse
       JOIN call_sheets cs ON cse.call_sheet_id = cs.id
       JOIN shoot_days sd ON cs.shoot_day_id = sd.id
       LEFT JOIN units u ON u.id = ${effektiveUnit('sd')}
      WHERE sd.project_id = ? AND sd.date <> '' AND sd.status NOT IN ${KEIN_DREHTAG_SQL}
      ORDER BY sd.date ASC`,
    [projectId]
  )) as any[]

  return minderjaehrige.map((p) => {
    const eigene = einsaetze.filter(
      (e) => e.person_type === p.art && Number(e.person_id) === Number(p.id)
    )
    const tage = eigene.map((e) => {
      const datum = String(e.date).slice(0, 10)
      const beginn = Number(e.call_time ?? e.general_call ?? 480)
      // Steht kein eigenes Ende in der Disposition, wird gegen ihren geplanten
      // Drehschluss gerechnet (AP D7; vorher immer gegen den des Projekts).
      // Das meldet dann oft einen Verstoß - und zwar zu Recht: Niemand hat
      // aufgeschrieben, wann das Kind geht.
      const eigenesEnde = e.wrap_time !== null && e.wrap_time !== undefined
      const dispoEnde = e.planned_wrap !== null && e.planned_wrap !== undefined
      const ende = eigenesEnde ? Number(e.wrap_time) : dispoEnde ? Number(e.planned_wrap) : standardEnde
      // Eine Bewilligung gilt bis zu ihrem Datum. Gemessen am 25.10.2026: gültig
      // bis 31.10., Drehtag 02.11. - die Prüfung meldete nichts.
      const bewilligtBis = p.permit_valid_until ? String(p.permit_valid_until).slice(0, 10) : null
      const abgelaufen = p.permit_granted === true && bewilligtBis !== null && datum > bewilligtBis
      const pruefung = pruefeEinsatz({
        name: p.name,
        geburtstag: String(p.birthdate).slice(0, 10),
        datum,
        von: alsUhrzeit(beginn),
        bis: alsUhrzeit(ende),
        bewilligung: p.permit_granted === true && !abgelaufen,
        einverstaendnis: !!String(p.guardian_name || '').trim(),
        schulpflichtig: p.school_bound ?? null,
      })
      if (abgelaufen) {
        pruefung.befunde = pruefung.befunde.map((b) => b.thema === 'bewilligung'
          ? { ...b, text: `Die Bewilligung gilt nur bis ${datumText(bewilligtBis)} - dieser Drehtag liegt danach.` }
          : b)
      }
      if (!eigenesEnde && pruefung.istKind) {
        pruefung.befunde.push({
          art: 'hinweis',
          text: 'In der Disposition steht kein eigenes Drehende für diese Person. '
            + `Gerechnet wurde mit dem Drehschluss ${dispoEnde ? 'der Dispo' : 'des Projekts'} (${alsUhrzeit(ende)} Uhr).`,
        })
      }
      return {
        shoot_day_id: Number(e.shoot_day_id), tag: String(e.tag), status: String(e.status),
        datum, eigenes_ende: eigenesEnde, ...pruefung,
      }
    })
    const alter = alterAm(String(p.birthdate).slice(0, 10), heute)
    return {
      person_type: p.art,
      person_id: p.id,
      name: p.name,
      alter,
      grenze: grenzeFuer(alter, 'film', p.school_bound ?? null),
      school_bound: p.school_bound ?? null,
      permit_granted: p.permit_granted === true,
      permit_reference: p.permit_reference || '',
      permit_valid_until: p.permit_valid_until,
      guardian_name: p.guardian_name || '',
      // Der Angaben-Dialog füllt sein Feld damit. Fehlte bis zum 03.11.2026 -
      // jedes Speichern im Dialog überschrieb die Adresse, an die die
      // Verträge des Kindes gehen, mit leer.
      guardian_email: p.guardian_email || '',
      tage,
      verstoesse: tage.reduce((s, t) => s + t.befunde.filter((b) => b.art === 'verstoss').length, 0),
    }
  })
}
