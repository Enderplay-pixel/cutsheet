/**
 * Umweltdaten einer Produktion (Plan Kino-Ausbau, AP E9).
 *
 * Die ökologischen Standards der Förderer verlangen eine CO2-Bilanz mit einem
 * der im Nachweisverfahren genannten Rechner. CutSheet rechnet deshalb keinen
 * Ausstoß, sondern stellt die Tätigkeitsdaten zusammen, die man dort einträgt:
 * Personenkilometer, Nächte, Fahrzeuge, Essen, Strom. Jede Zahl nennt ihre
 * Quelle und die Seite, auf der man sie nachprüft.
 *
 * Was in CutSheet nicht steht, bekommt keine Zeile - eine Null wäre eine
 * Behauptung.
 */
import { KEIN_DREHTAG_SQL } from './drehtage'
import { VERKEHRSMITTEL, verkehrsmittel } from './spesen'
import { esserJeTag } from './verpflegung'
import { renderDocument, section, table, hint } from './documentLayout'
import { heuteISO } from './datum'

type Lesen = { all: (sql: string, werte?: any[]) => Promise<any[]>; get: (sql: string, werte?: any[]) => Promise<any> }

export const STROMQUELLEN = { netz: 'Netzstrom', oekostrom: 'Ökostrom', aggregat: 'Aggregat' } as const
export const STROMEINHEITEN = ['kWh', 'Liter'] as const
export const istStromquelle = (w: unknown): boolean => w === '' || (typeof w === 'string' && Object.keys(STROMQUELLEN).includes(w))

export type Bereich = 'produktion' | 'reisen' | 'naechte' | 'fahrzeuge' | 'verpflegung' | 'strom'
export type Umweltzeile = {
  schluessel: string
  /** Verkehrsmittel, Haus, Fahrzeugart, Stromquelle - je nach Schlüssel */
  zusatz: string | null
  wert: number
  einheit: string
  /** Deutsch, für CSV und PDF; die Oberfläche übersetzt über den Schlüssel */
  angabe: string
  quelle: string
  /** Seite, auf der man die Zahl nachprüft */
  seite: string
}
export type Umweltdaten = { stand: string; abschnitte: Array<{ bereich: Bereich; titel: string; zeilen: Umweltzeile[] }> }

export const BEREICH_TITEL: Record<Bereich, string> = {
  produktion: 'Produktion', reisen: 'Reisen', naechte: 'Übernachtungen', fahrzeuge: 'Fahrzeuge', verpflegung: 'Verpflegung', strom: 'Strom',
}

const iso = (w: unknown) => String(w instanceof Date ? w.toISOString() : w ?? '').slice(0, 10)
const naechteZwischen = (von: unknown, bis: unknown) => {
  const n = Math.round((Date.parse(`${iso(bis)}T00:00:00Z`) - Date.parse(`${iso(von)}T00:00:00Z`)) / 86_400_000)
  return Number.isFinite(n) && n > 0 ? n : 0
}

export async function umweltdaten(z: Lesen, projectId: number): Promise<Umweltdaten> {
  const [tage, personen, reisen, haeuser, fahrzeuge, fahrten] = await Promise.all([
    z.all(
      `SELECT sd.id, sd.catering_count, cs.id AS dispo_id, cs.power_source, cs.power_amount, cs.power_unit
         FROM shoot_days sd LEFT JOIN call_sheets cs ON cs.shoot_day_id = sd.id
        WHERE sd.project_id = ? AND sd.status NOT IN ${KEIN_DREHTAG_SQL}`, [projectId]),
    z.get(
      `SELECT (SELECT COUNT(*) FROM crew WHERE project_id = ?) AS stab, (SELECT COUNT(*) FROM "cast" WHERE project_id = ?) AS besetzung,
              (SELECT COALESCE(SUM(CASE WHEN is_group THEN headcount ELSE 1 END), 0) FROM extras WHERE project_id = ?) AS komparserie`,
      [projectId, projectId, projectId]),
    z.all('SELECT * FROM trips WHERE project_id = ?', [projectId]),
    z.all(
      `SELECT a.id, a.name, COUNT(r.id) AS zimmer, COALESCE(SUM(r.nights), 0) AS naechte
         FROM accommodations a LEFT JOIN accommodation_rooms r ON r.accommodation_id = a.id
        WHERE a.project_id = ? GROUP BY a.id, a.name ORDER BY a.name`, [projectId]),
    z.all("SELECT COALESCE(NULLIF(type, ''), 'ohne Art') AS art, COUNT(*) AS n FROM vehicles WHERE project_id = ? GROUP BY 1 ORDER BY 1", [projectId]),
    z.get(
      `SELECT COUNT(*) AS n FROM call_sheet_rides r JOIN call_sheets cs ON cs.id = r.call_sheet_id JOIN shoot_days sd ON sd.id = cs.shoot_day_id
        WHERE sd.project_id = ? AND sd.status NOT IN ${KEIN_DREHTAG_SQL}`, [projectId]),
  ])

  const produktion: Umweltzeile[] = [
    { schluessel: 'drehtage', zusatz: null, wert: tage.length, einheit: 'Tage', angabe: 'Drehtage', quelle: 'Drehplan, ohne Sperr-, Reserve-, Reise- und ausgefallene Tage', seite: 'drehplan' },
    { schluessel: 'stab', zusatz: null, wert: Number(personen.stab), einheit: 'Personen', angabe: 'Stab', quelle: 'Stabliste, alle Einträge', seite: 'stabliste' },
    { schluessel: 'besetzung', zusatz: null, wert: Number(personen.besetzung), einheit: 'Personen', angabe: 'Besetzung', quelle: 'Besetzung, alle Darstellenden', seite: 'besetzung' },
    { schluessel: 'komparserie', zusatz: null, wert: Number(personen.komparserie), einheit: 'Personen', angabe: 'Komparserie', quelle: 'Komparsen, Gruppen mit ihren Köpfen', seite: 'komparsen' },
  ]

  // Eine Reise gehört einer Person: Ihre Kilometer sind Personenkilometer
  const km = new Map<string, number>()
  let ohneKm = 0
  for (const r of reisen) {
    if (Number(r.kilometers) > 0) km.set(verkehrsmittel(r.vehicle_kind), (km.get(verkehrsmittel(r.vehicle_kind)) ?? 0) + Number(r.kilometers))
    else ohneKm++
  }
  const reisezeilen: Umweltzeile[] = [...km].sort(([a], [b]) => a.localeCompare(b)).map(([art, n]) => ({
    schluessel: 'pkm', zusatz: art, wert: n, einheit: 'km', angabe: VERKEHRSMITTEL[art as keyof typeof VERKEHRSMITTEL],
    quelle: 'Reise und Unterkunft, Kilometer der Reisen mit diesem Verkehrsmittel (je Reise eine Person)', seite: 'reise',
  }))
  if (ohneKm > 0) reisezeilen.push({ schluessel: 'ohne_km', zusatz: null, wert: ohneKm, einheit: 'Reisen', angabe: 'Reisen ohne Kilometer', quelle: 'Reise und Unterkunft, Reisen ohne Kilometerangabe - sie fehlen oben', seite: 'reise' })

  // Nächte: je Haus die Belegung; ein Haus ohne Zimmer über die Reisen, die es
  // nennen. Wer in einem Haus belegt ist, zählt mit seiner Reise nicht noch einmal.
  const belegt = new Set((await z.all(
    'SELECT r.person_type, r.person_id FROM accommodation_rooms r JOIN accommodations a ON a.id = r.accommodation_id WHERE a.project_id = ? AND r.person_id IS NOT NULL', [projectId]
  )).map((r) => `${r.person_type}:${r.person_id}`))
  const naechte: Umweltzeile[] = []
  let ohneHaus = 0
  for (const h of haeuser) {
    const ausZimmern = Number(h.zimmer) > 0
    const n = ausZimmern ? Number(h.naechte)
      : reisen.filter((r) => Number(r.accommodation_id) === Number(h.id)).reduce((s, r) => s + naechteZwischen(r.from_date, r.to_date), 0)
    if (n === 0) continue
    naechte.push({
      schluessel: ausZimmern ? 'haus' : 'haus_reise', zusatz: h.name, wert: n, einheit: 'Nächte', angabe: h.name,
      quelle: ausZimmern ? 'Reise und Unterkunft, Reiter Unterkünfte, Belegung' : 'Reise und Unterkunft, Zeitraum der Reisen mit dieser Unterkunft (keine Zimmer eingetragen)', seite: 'reise',
    })
  }
  for (const r of reisen) if (!r.accommodation_id && !belegt.has(`${r.person_type}:${r.person_id}`)) ohneHaus += naechteZwischen(r.from_date, r.to_date)
  if (ohneHaus > 0) naechte.push({ schluessel: 'ohne_haus', zusatz: null, wert: ohneHaus, einheit: 'Nächte', angabe: 'Ohne eingetragene Unterkunft', quelle: 'Reise und Unterkunft, Zeitraum der Reisen ohne Unterkunft', seite: 'reise' })
  if (naechte.length > 1) naechte.push({ schluessel: 'summe', zusatz: null, wert: naechte.reduce((s, n) => s + n.wert, 0), einheit: 'Nächte', angabe: 'Summe', quelle: 'Summe der Zeilen darüber', seite: 'reise' })

  const fahrzeugzeilen: Umweltzeile[] = fahrzeuge.map((f) => ({
    schluessel: 'art', zusatz: f.art, wert: Number(f.n), einheit: 'Fahrzeuge', angabe: f.art, quelle: 'Fahrzeuge, je Art', seite: 'fahrzeuge',
  }))
  if (Number(fahrten?.n) > 0) fahrzeugzeilen.push({ schluessel: 'fahrten', zusatz: null, wert: Number(fahrten.n), einheit: 'Fahrten', angabe: 'Fahrten der Fahrdispo', quelle: 'Tagesdispo, Fahrdispo aller Drehtage - ohne Kilometer', seite: 'tagesdispo' })

  const verpflegung: Umweltzeile[] = []
  const listen = [...(await esserJeTag(z, projectId, tage.map((t) => Number(t.id)))).values()]
  const esser = listen.flatMap((l) => l.esser)
  const zahl = (welche: (d: string) => boolean) => esser.filter((e) => welche(e.dietary)).reduce((s, e) => s + e.anzahl, 0)
  const vorlaeufig = listen.filter((l) => l.vorlaeufig && l.esser.length > 0).length
  const tagesliste = `Catering, Tageslisten aller Drehtage${vorlaeufig > 0 ? `, davon ${vorlaeufig} vorläufig ohne Dispo` : ''}`
  if (esser.length > 0) {
    verpflegung.push(
      { schluessel: 'essen', zusatz: null, wert: zahl(() => true), einheit: 'Essen', angabe: 'Essen', quelle: `${tagesliste}, je Person und Tag eines`, seite: 'catering' },
      { schluessel: 'vegetarisch', zusatz: null, wert: zahl((d) => d === 'vegetarisch'), einheit: 'Essen', angabe: 'davon vegetarisch', quelle: `${tagesliste}, Präferenz vegetarisch`, seite: 'catering' },
      { schluessel: 'vegan', zusatz: null, wert: zahl((d) => d === 'vegan'), einheit: 'Essen', angabe: 'davon vegan', quelle: `${tagesliste}, Präferenz vegan`, seite: 'catering' },
    )
  }
  const vonHand = tage.reduce((s, t) => s + (Number(t.catering_count) || 0), 0)
  if (vonHand > 0) verpflegung.push({ schluessel: 'essen_dispo', zusatz: null, wert: vonHand, einheit: 'Essen', angabe: 'Essen laut Dispo', quelle: 'Tagesdispo, Zahl der Essen von Hand', seite: 'tagesdispo' })

  // Strom: je Quelle und Einheit die Summe; Tage ohne Angabe stehen dabei
  const strom: Umweltzeile[] = []
  const mengen = new Map<string, number>()
  let mitAngabe = 0
  for (const t of tage) {
    if (t.power_amount === null || t.power_amount === undefined) continue
    mitAngabe++
    const schluessel = `${t.power_source || ''}|${t.power_unit || 'kWh'}`
    mengen.set(schluessel, (mengen.get(schluessel) ?? 0) + Number(t.power_amount))
  }
  const reihe = Object.keys(STROMQUELLEN)
  for (const [s, menge] of [...mengen].sort(([a], [b]) => reihe.indexOf(a.split('|')[0]) - reihe.indexOf(b.split('|')[0]))) {
    const [quelle, einheit] = s.split('|')
    strom.push({
      schluessel: 'menge', zusatz: quelle || null, wert: Math.round(menge * 100) / 100, einheit,
      angabe: STROMQUELLEN[quelle as keyof typeof STROMQUELLEN] ?? 'Quelle nicht angegeben', quelle: 'Tagesdispo, Strom des Drehtags', seite: 'tagesdispo',
    })
  }
  if (mitAngabe > 0) strom.push({ schluessel: 'ohne_angabe', zusatz: null, wert: tage.length - mitAngabe, einheit: 'Tage', angabe: 'Drehtage ohne Angabe', quelle: 'Tagesdispo, Drehtage ohne Strommenge - sie fehlen oben', seite: 'tagesdispo' })

  const abschnitte = ([['produktion', produktion], ['reisen', reisezeilen], ['naechte', naechte], ['fahrzeuge', fahrzeugzeilen], ['verpflegung', verpflegung], ['strom', strom]] as const)
    .map(([bereich, zeilen]) => ({ bereich: bereich as Bereich, titel: BEREICH_TITEL[bereich], zeilen: [...zeilen] }))
  return { stand: heuteISO(), abschnitte }
}

export const zahlText = (w: number) => w.toLocaleString('de-DE', { maximumFractionDigits: 2 })

const HINWEIS = 'Tätigkeitsdaten zum Übertragen in einen Rechner des Nachweisverfahrens. CutSheet ist kein CO2-Rechner und bewertet die Zahlen nicht.'

export function umweltHtml(d: Umweltdaten & { projekt: string; akzent?: string }): string {
  return renderDocument({
    kind: 'Umweltdaten',
    title: 'Umweltdaten der Produktion',
    subtitle: d.projekt,
    project: d.projekt,
    meta: [{ label: 'Stand', value: d.stand.split('-').reverse().join('.') }],
    accent: d.akzent,
    extraCss: '.doc-head + .hint { margin-bottom: 14pt; }',
    body: hint(HINWEIS) + d.abschnitte.map((a) => section(
      a.bereich === 'reisen' ? 'Reisen (Personenkilometer)' : a.titel,
      table({
        columns: [
          { header: 'Angabe', value: (z: Umweltzeile) => z.angabe, width: '26%' },
          { header: 'Wert', value: (z) => zahlText(z.wert), align: 'right', width: '12%' },
          { header: 'Einheit', value: (z) => z.einheit, width: '12%' },
          { header: 'Quelle in CutSheet', value: (z) => z.quelle, muted: true },
        ],
        rows: a.zeilen,
        empty: 'Dazu steht nichts in CutSheet.',
      }))).join(''),
  })
}
