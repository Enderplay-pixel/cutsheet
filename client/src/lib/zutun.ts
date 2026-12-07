/**
 * Die Kachel "Zu tun" des Dashboards (Plan "CutSheet Seitenaufbau -
 * Dashboard", Kachel 2, AP DA7): offene Punkte (server/src/lib/offenePunkte.ts)
 * und Radarmeldungen ohne Vergangenes, zusammengeführt zu einer Liste.
 *
 * Rein, ohne Laufzeit-Import aus React oder der Oberfläche: Der Servertest
 * (zutun.test.ts) prüft Zusammenfassen, Reihenfolge, Doppelte und die Grenze
 * zwischen heute und morgen. Sätze baut die Kachel, hier entstehen nur Zeilen
 * mit Code, Stufe, Datum und Pfad.
 */
import type { Gruppe } from './dashboardSicht'

export type Stufe = 'sofort' | 'bald' | 'fern'

/** Ein Punkt aus `offenePunkte`, wie ihn die Route liefert. */
export type Punkt = {
  code: string
  werte: Record<string, any>
  stufe: 'sofort' | 'bald'
  datum: string | null
  /** "/projects/767/aufgaben" */
  pfad: string
}

/** Eine Radarmeldung, wie sie `ladeKonflikte` liefert. */
export type Meldung = {
  code?: string
  severity: 'error' | 'warning' | 'info'
  category: string
  message: string
  detail?: string
  werte?: Record<string, any>
  datum?: string | null
  drehtag_id?: number | null
  /** relativ zum Projekt: "tagesdispo/1235" */
  link: string
  vergangen?: boolean
}

type Gemeinsam = { stufe: Stufe; datum: string | null; /** relativ zum Projekt */ pfad: string }

export type Zeile =
  | Gemeinsam & { art: 'punkt'; punkt: Punkt }
  | Gemeinsam & { art: 'radar'; meldung: Meldung }
  /** Arbeitszeit und Ruhezeit: eine Zeile je Drehtag mit der Zahl der Personen */
  | Gemeinsam & { art: 'tag'; code: 'ruhezeit' | 'arbeitszeit'; n: number }
  /** Ab vier Zeilen mit demselben Code in derselben Stufe: eine Zeile mit Anzahl */
  | Gemeinsam & { art: 'sammel'; quelle: 'punkt' | 'radar'; code: string; n: number; erste: Punkt | Meldung }

/** Ab hier gilt ein Datum als "fern" (Plan: gelb bis 14 Tage, grau danach). */
export const FERN_NACH_TAGEN = 14
/** Ab so vielen gleichen Zeilen wird zusammengefasst. */
export const SAMMELN_AB = 4

/**
 * Was die Radar-Codes schon melden, lassen wir aus den Punkten weg (Plan, AP
 * DA4: "Nichts doppelt"). Eine Genehmigung, die nur bald abläuft, kennt der
 * Radar nicht - die bleibt.
 */
function doppeltImRadar(p: Punkt): boolean {
  if (p.code === 'bewilligung') return true
  if (p.code === 'genehmigung') return p.werte?.art !== 'laeuft_ab'
  return false
}

/** "2026-12-06" plus n Tage, ohne Zeitzone */
function plusTage(iso: string, n: number): string {
  const [j, m, t] = iso.split('-').map(Number)
  const d = new Date(Date.UTC(j, m - 1, t + n))
  return d.toISOString().slice(0, 10)
}

const relativ = (pfad: string) => pfad.replace(/^\/projects\/\d+\//, '').replace(/^\//, '')

/** Stufe einer Radarmeldung nach ihrem Datum; ohne Datum "bald" (steht dort zuletzt). */
export function radarStufe(datum: string | null | undefined, heute: string): Stufe {
  if (!datum) return 'bald'
  const d = datum.slice(0, 10)
  if (d <= heute) return 'sofort'
  return d <= plusTage(heute, FERN_NACH_TAGEN) ? 'bald' : 'fern'
}

/**
 * Nennt die Meldung eine der eigenen Personen? Die Meldungen tragen Namen,
 * keine Kennungen: `name` (Ruhezeit, Jugendschutz), `namen` (Arbeitszeit, nur
 * die ersten fünf), `personen[].name` (Vertrag fehlt).
 */
export function nenntPerson(m: Meldung, namen: string[]): boolean {
  if (!namen.length) return false
  const w = m.werte ?? {}
  const genannt = [
    typeof w.name === 'string' ? w.name : null,
    ...(Array.isArray(w.namen) ? w.namen : []),
    ...(Array.isArray(w.personen) ? w.personen.map((p: any) => p?.name) : []),
  ].filter((x): x is string => typeof x === 'string')
  return genannt.some(n => namen.includes(n))
}

const STUFEN: Stufe[] = ['sofort', 'bald', 'fern']
const nachStufeUndDatum = (a: Gemeinsam, b: Gemeinsam) =>
  STUFEN.indexOf(a.stufe) - STUFEN.indexOf(b.stufe)
  || (a.datum === b.datum ? 0 : a.datum === null ? 1 : b.datum === null ? -1 : a.datum.localeCompare(b.datum))

/**
 * Die Zeilen der Kachel: `zeilen` sind die Stufen "sofort" und "bald" in
 * ihrer Reihenfolge, `fern` die Zahl der Zeilen danach (eine Zeile "{n}
 * weitere bis zum Drehende").
 *
 * Rollen: Die Punkte filtert schon der Server (Geld, Verträge und Raten nur die
 * Produktion; Abteilung nur eigene Aufgaben und Zettel; Nur-lesen ohne
 * Aufgaben), die Gagen im Radar auch. Hier bleibt: Die Abteilungsleitung sieht
 * nur Meldungen, die eine ihrer Personen nennen.
 */
export function zutunZeilen({ punkte, radar, heute, gruppe, eigeneNamen = [] }: {
  punkte: Punkt[]
  radar: Meldung[]
  heute: string
  gruppe: Gruppe
  eigeneNamen?: string[]
}): { zeilen: Zeile[]; fern: number } {
  const p = punkte.filter(x => !doppeltImRadar(x))
  // Z7 aus den Punkten gilt; der Radar zählt "nicht im Drehplan" anders (M3)
  const mitNichtEingeplant = p.some(x => x.code === 'nicht_eingeplant')
  const r = radar.filter(m =>
    !m.vergangen
    // Hinweise sind keine Aufgabe; sie stehen im Konfliktradar
    && m.severity !== 'info'
    && !(mitNichtEingeplant && m.code === 'szenen_nicht_eingeplant')
    && (gruppe !== 'abteilung' || nenntPerson(m, eigeneNamen)))

  const einzeln: Zeile[] = [
    ...p.map((punkt): Zeile => ({ art: 'punkt', punkt, stufe: punkt.stufe, datum: punkt.datum, pfad: relativ(punkt.pfad) })),
  ]

  // Arbeitszeit und Ruhezeit je Tag eine Zeile
  const jeTag = new Map<string, { code: 'ruhezeit' | 'arbeitszeit'; datum: string | null; n: number; tagId: number | null }>()
  for (const m of r) {
    if (m.code !== 'ruhezeit' && m.code !== 'arbeitszeit') {
      einzeln.push({ art: 'radar', meldung: m, stufe: radarStufe(m.datum, heute), datum: m.datum?.slice(0, 10) ?? null, pfad: relativ(m.link) })
      continue
    }
    const datum = m.datum?.slice(0, 10) ?? null
    const schluessel = `${m.code}|${datum}`
    const bisher = jeTag.get(schluessel) ?? { code: m.code, datum, n: 0, tagId: null }
    // Ruhezeit kommt je Person; Arbeitszeit je Tag und Regel mit der Zahl der
    // Personen - die größte Zahl zählt keine Person doppelt
    bisher.n = m.code === 'ruhezeit' ? bisher.n + 1 : Math.max(bisher.n, Number(m.werte?.n) || 0)
    bisher.tagId = bisher.tagId ?? (m.drehtag_id ?? null)
    jeTag.set(schluessel, bisher)
  }
  for (const t of jeTag.values()) {
    einzeln.push({
      art: 'tag', code: t.code, n: t.n, datum: t.datum, stufe: radarStufe(t.datum, heute),
      pfad: t.tagId != null ? `tagesdispo/${t.tagId}` : 'konfliktradar',
    })
  }

  // Gleiche Codes in derselben Stufe ab vier zu einer Zeile
  const gruppen = new Map<string, Zeile[]>()
  for (const z of einzeln) {
    if (z.art !== 'punkt' && z.art !== 'radar') continue
    const code = z.art === 'punkt' ? z.punkt.code : z.meldung.code ?? z.meldung.category
    const k = `${z.art}|${code}|${z.stufe}`
    gruppen.set(k, [...(gruppen.get(k) ?? []), z])
  }
  const zusammen: Zeile[] = einzeln.filter(z => z.art === 'tag')
  for (const liste of gruppen.values()) {
    if (liste.length < SAMMELN_AB) { zusammen.push(...liste); continue }
    const sortiert = [...liste].sort(nachStufeUndDatum)
    const erste = sortiert[0] as Extract<Zeile, { art: 'punkt' | 'radar' }>
    const pfade = new Set(liste.map(z => z.pfad))
    // "tagesbericht?tag=12" gehört zum Bereich "tagesbericht" (AP DA9)
    const bereich = erste.pfad.split(/[/?]/)[0]
    zusammen.push({
      art: 'sammel', quelle: erste.art, code: erste.art === 'punkt' ? erste.punkt.code : erste.meldung.code ?? erste.meldung.category,
      n: liste.length, stufe: erste.stufe, datum: erste.datum,
      erste: erste.art === 'punkt' ? erste.punkt : erste.meldung,
      pfad: pfade.size === 1 ? erste.pfad : erste.art === 'radar' ? 'konfliktradar' : bereich,
    })
  }

  const alle = zusammen.sort(nachStufeUndDatum)
  return { zeilen: alle.filter(z => z.stufe !== 'fern'), fern: alle.filter(z => z.stufe === 'fern').length }
}
