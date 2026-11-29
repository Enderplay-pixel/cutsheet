/**
 * Wer an einem Drehtag isst, und wie - eine Zählung für die Tagesliste
 * (routes/catering.ts) und die Umweltdaten (lib/umweltdaten.ts, AP E9).
 *
 * Mit Dispo alle, die auf ihr stehen; eine Komparsengruppe mit ihrer Kopfzahl
 * des Tages (AP C1). Ohne Dispo vorläufig die Besetzung der Szenen und der
 * Stab der Unit, wie Kalkulation und DOOD zählen (lib/drehtage.ts, AP D6).
 * Komparsen stehen immer in einer Dispo - wer einen Tag hat, hat auch seine
 * Dispo.
 */
import { drehtageBesetzung, drehtageStab } from './drehtage'

type Lesen = { all: (sql: string, werte?: any[]) => Promise<any[]> }

export type Esser = { person_type: string; person_id: number; anzahl: number; gruppe: boolean; dietary: string; allergies: string; notes: string; catering_preference_id: number | null }
export type Tagesliste = { esser: Esser[]; vorlaeufig: boolean }

/** Die Esser je Drehtag, in einem Durchgang für alle genannten Tage. */
export async function esserJeTag(z: Lesen, projectId: number, tagIds: number[]): Promise<Map<number, Tagesliste>> {
  const [dispos, eintraege, vorlieben] = await Promise.all([
    z.all('SELECT shoot_day_id FROM call_sheets WHERE shoot_day_id = ANY(?::int[])', [tagIds]),
    z.all(
      `SELECT cs.shoot_day_id AS tag, e.person_type, e.person_id, MAX(e.headcount) AS headcount, BOOL_OR(x.is_group) AS gruppe
         FROM call_sheet_entries e
         JOIN call_sheets cs ON cs.id = e.call_sheet_id
         LEFT JOIN extras x ON e.person_type = 'extra' AND x.id = e.person_id
        WHERE cs.shoot_day_id = ANY(?::int[])
        GROUP BY cs.shoot_day_id, e.person_type, e.person_id`, [tagIds]),
    z.all('SELECT * FROM catering_preferences WHERE project_id = ?', [projectId]),
  ])
  const mitDispo = new Set(dispos.map((d) => Number(d.shoot_day_id)))
  const vorliebe = new Map(vorlieben.map((v) => [`${v.person_type}:${v.person_id}`, v]))
  const esser = (art: string, id: number, anzahl: number, gruppe: boolean): Esser => {
    const v = vorliebe.get(`${art}:${id}`)
    return {
      person_type: art, person_id: id, anzahl, gruppe,
      dietary: v?.dietary || 'keine', allergies: v?.allergies || '', notes: v?.notes || '', catering_preference_id: v?.id || null,
    }
  }

  const ergebnis = new Map<number, Tagesliste>(tagIds.map((t) => [t, { esser: [], vorlaeufig: !mitDispo.has(t) }]))
  for (const e of eintraege) {
    const gruppe = e.gruppe === true
    ergebnis.get(Number(e.tag))!.esser.push(esser(e.person_type, Number(e.person_id), gruppe ? Number(e.headcount) || 1 : 1, gruppe))
  }
  if (tagIds.some((t) => !mitDispo.has(t))) {
    const [besetzung, stab] = await Promise.all([drehtageBesetzung(z, projectId), drehtageStab(z, projectId)])
    for (const [art, tage] of [['cast', besetzung], ['crew', stab]] as const) {
      for (const [id, s] of tage) for (const t of s) {
        const liste = ergebnis.get(t)
        if (liste?.vorlaeufig) liste.esser.push(esser(art, id, 1, false))
      }
    }
  }
  return ergebnis
}
