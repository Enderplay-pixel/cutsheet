/**
 * Call Sheet im Branchenstandard - zwei Seiten.
 *
 * Seite 1 ist das Blatt, das am Set in der Hand liegt: Zeiten, Sicherheit,
 * Szenen, Cast, Departmentnotizen, Vorschau auf die nächsten Tage.
 * Seite 2 ist die Crewliste nach Departments in drei Spalten.
 *
 * Die Anordnung folgt der üblichen Vorlage, weil jeder am Set weiß, wo er
 * schauen muss - die Position einer Angabe ist hier Teil der Information.
 * Maßstab für den Inhalt sind die Pflichtangaben einer Tagesdisposition:
 * Drehort mit Adresse, Zeitplan bis Drehschluss, Pensum, Datum, Projekt,
 * Anschrift und Kontakt der Produktion, Produktionsvertretung am Set.
 */
import { pdfFontFaces, PDF_SANS, resolveAccent } from './pdfFonts'
import { mitErzaehltag, vorstoppSumme, zeitText } from './vorstopp'
import { drehtagName } from './units'

// ─── Formatierung ─────────────────────────────────────────────────────────────

/**
 * Minuten seit Mitternacht als Uhrzeit im 24-Stunden-Format, wie in
 * Deutschland üblich (DIN 5008) und wie überall sonst in CutSheet. Vorher
 * "7:00 AM" nach US-Vorlage - auf einer deutschen Dispo fremd. Werte über
 * 24 Stunden (Drehschluss 01:30 als 1530) laufen in den nächsten Tag.
 */
export function fmtCallTime(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes))) return ''
  const total = Math.max(0, Math.floor(Number(minutes)))
  const h24 = Math.floor(total / 60) % 24
  const m = total % 60
  return `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/**
 * Achtel als Seitenangabe: 8 Achtel sind eine Seite.
 * Die Branche schreibt "2 3/8", nicht "19/8" - so laesst sich der Tag im Kopf
 * ueberschlagen.
 */
export function fmtEighths(eighths: number | null | undefined): string {
  const total = Math.max(0, Math.round(Number(eighths) || 0))
  if (total === 0) return ''
  const pages = Math.floor(total / 8)
  const rest = total % 8
  if (pages === 0) return `${rest}/8`
  if (rest === 0) return String(pages)
  return `${pages} ${rest}/8`
}

/** Summe mehrerer Achtel-Angaben als Seitenzahl. */
export function sumEighths(values: Array<number | null | undefined>): string {
  return fmtEighths(values.reduce((n: number, v) => n + (Number(v) || 0), 0))
}

/**
 * Tageszeit als Kürzel der Spalte T/N: T Tag, N Nacht, D Dämmerung, M Morgen.
 *
 * Ohne Zahl dahinter. Im Standard steht dort der Erzähltag (N3 = dritte Nacht
 * der Geschichte); seit AP E5 hängt ihn `mitErzaehltag` an, wo die Szene
 * einen hat. Vorher zählte die Zahl einfach die Szenen des Drehtags hoch -
 * vier Tagesszenen standen als D1 bis D4 da, als spielten sie an vier Tagen
 * (gemessen am 26.10.2026).
 */
export function dayNightCode(dayNight: string | null | undefined): string {
  const wert = String(dayNight ?? '')
  if (/nacht|night|nite/i.test(wert)) return 'N'
  if (/dämmer|daemmer|dusk|dawn/i.test(wert)) return 'D'
  if (/morgen|morning/i.test(wert)) return 'M'
  return 'T'
}

/**
 * Eine der vier Stripboard-Arten - dieselbe Einteilung wie in der App
 * (client/src/lib/utils.ts, `szenenArt`): MORGEN zählt als Tag, DÄMMERUNG als
 * Nacht, alles außer INT als Außen. Vorher kannte das Blatt nur INT und EXT.
 */
export function szenenArt(intExt: string | null | undefined, dayNight: string | null | undefined): string {
  const innen = String(intExt ?? '').toUpperCase() === 'INT'
  const dn = String(dayNight ?? '').toUpperCase()
  const nacht = dn === 'NACHT' || dn === 'DÄMMERUNG'
  return `${innen ? 'int' : 'ext'}-${nacht ? 'nacht' : 'tag'}`
}

/** Deutsches Datum mit Wochentag, wie es oben rechts auf dem Blatt steht. */
export function fmtSheetDate(date: string | null | undefined): string {
  const d = new Date(String(date ?? ''))
  if (Number.isNaN(d.getTime())) return String(date ?? '')
  return d.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

/** Anschrift aus Straße, PLZ und Ort - fehlende Teile fallen weg. */
function anschrift(strasse: any, plz: any, ort: any): string {
  return [strasse, [plz, ort].filter(Boolean).join(' ')].filter(Boolean).join(', ')
}

/**
 * Motiv mit der realen Adresse. Die Adresse gehört zu den Pflichtangaben einer
 * Dispo; vorher stand nur der Name des Motivs da.
 */
function motivZelle(sc: any): string {
  const adresse = anschrift(sc.location_address, sc.location_zip, sc.location_city)
  return `${esc(sc.location_name || '')}${adresse ? `<div class="desc">${esc(adresse)}</div>` : ''}`
}

function esc(s: any): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// ─── Crew nach Departments ────────────────────────────────────────────────────

/**
 * Reihenfolge der Departments auf Seite 2. Bewusst fest verdrahtet: Am Set
 * sucht man an der gewohnten Stelle, eine alphabetische Sortierung waere zwar
 * ordentlich, aber unbrauchbar.
 */
export const DEPARTMENT_ORDER = [
  'Produktion', 'Regie', 'Aufnahmeleitung', 'Script', 'Kamera', 'Ton', 'Licht', 'Bühne',
  'Szenenbild', 'Ausstattung', 'Kostüm', 'Maske', 'SFX', 'VFX', 'Stunt',
  'Postproduktion', 'Catering', 'Fahrdienst', 'Sicherheit', 'Sonstige',
]

export interface CrewMember {
  name?: string
  role?: string
  department?: string
  call_time?: number | null
}

/**
 * Gruppiert die Crew nach Department in der Reihenfolge oben; unbekannte
 * Departments hängen hinten dran, statt still zu verschwinden.
 */
export function groupByDepartment(crew: CrewMember[]): Array<{ department: string; members: CrewMember[] }> {
  const buckets = new Map<string, CrewMember[]>()
  for (const c of crew) {
    const dept = String(c.department ?? '').trim() || 'Sonstige'
    const list = buckets.get(dept)
    if (list) list.push(c)
    else buckets.set(dept, [c])
  }

  const known = DEPARTMENT_ORDER.filter(d => buckets.has(d)).map(d => ({ department: d, members: buckets.get(d)! }))
  const rest = [...buckets.keys()]
    .filter(d => !DEPARTMENT_ORDER.includes(d))
    .sort()
    .map(d => ({ department: d, members: buckets.get(d)! }))

  return [...known, ...rest]
}

/**
 * Verteilt die Departments auf drei Spalten, ohne eines zu zerreissen.
 * Es wird nach Zeilenzahl ausgeglichen, nicht nach Anzahl der Departments -
 * sonst steht eine Spalte voll und zwei sind leer.
 */
export function balanceColumns(
  groups: Array<{ department: string; members: CrewMember[] }>,
  columns = 3
): Array<Array<{ department: string; members: CrewMember[] }>> {
  const result: Array<Array<{ department: string; members: CrewMember[] }>> = Array.from({ length: columns }, () => [])
  const heights = new Array(columns).fill(0)

  for (const g of groups) {
    // Ueberschrift plus Zeilen
    const cost = g.members.length + 2
    let target = 0
    for (let i = 1; i < columns; i++) if (heights[i] < heights[target]) target = i
    result[target].push(g)
    heights[target] += cost
  }
  return result
}

// ─── HTML ─────────────────────────────────────────────────────────────────────

export interface CallSheetData {
  project: any
  /** Regie und Produktion aus dem Stab, sonst die alte Spalte (`lib/koepfe.ts`, AP ST3). */
  koepfe?: { regie: string; produktion: string }
  day: any
  sheet: any
  /** Szenen des Tages inklusive Motiv und Figuren. */
  scenes: Array<any>
  /** Cast-Zeilen mit Rollen-ID, Status und Zeiten. */
  cast: Array<any>
  /** Komparsen und Stand-Ins. */
  background: Array<any>
  crew: CrewMember[]
  /** Die naechsten Drehtage fuer die Vorschau. */
  advance: Array<{ day: any; scenes: any[] }>
  totalDays: number
  /** Name der Unit, wenn das Projekt mehr als eine hat (AP C2). */
  unit?: string | null
  /** Fahrdispo (AP E7): Abfahrt, von, nach, Fahrzeug, Fahrer, Mitfahrende. */
  fahrten?: Array<{ depart_time: number | null; from_place: string; to_place: string; fahrzeug: string; fahrer: string; mitfahrende: string[] }>
  /** Ausweichszenen bei Schlechtwetter (AP C5). */
  schlechtwetter?: Array<{ scene_number: string; title: string; int_ext: string; location_name?: string | null; eighths: number }>
  /** Kopffarbe des Projekts; ohne Angabe der Standard. */
  accent?: string
  /** Die Produktionsfirma, wenn das Projekt einer zugeordnet ist. */
  firma?: { name?: string; address?: string; zip?: string; city?: string; phone?: string; email?: string } | null
  /** Geplanter Drehschluss in Minuten seit Mitternacht. */
  drehschluss?: number | null
  /** Produktionsvertretung am Set. */
  aufnahmeleitung?: { name?: string; rolle?: string; telefon?: string } | null
}

/** Ein Abschnitt der Departmentnotizen auf Seite 1. */
const DEPT_NOTE_ROWS = [
  'PROPS', 'MASKE/HAARE', 'KOSTÜM', 'SET DRESS', 'SFX', 'WAFFEN',
  'KAMERA', 'TON', 'BÜHNE/LICHT', 'STUNTS', 'MOTIV', 'FAHRDIENST',
]

export function renderCallSheetHtml(data: CallSheetData): string {
  const accent = resolveAccent(data.accent)
  const { project, day, sheet, scenes, cast, background, crew, advance, totalDays, firma, drehschluss, aufnahmeleitung, koepfe } = data
  const unitZeile = data.unit ? `<div class="n">${esc(data.unit)}</div>` : ''
  // Fahrdispo als eigener Block (AP E7)
  const fahrtenBlock = (data.fahrten ?? []).length === 0 ? '' : `
<table style="margin-top:4pt">
  <thead><tr><th style="width:8%">Abfahrt</th><th style="width:18%">Von</th><th style="width:18%">Nach</th>
    <th style="width:16%">Fahrzeug</th><th style="width:12%">Fahrer</th><th>Mitfahrende</th></tr></thead>
  <tbody>${(data.fahrten ?? []).map((f) => `<tr>
    <td class="c b">${esc(fmtCallTime(f.depart_time))}</td><td>${esc(f.from_place)}</td><td>${esc(f.to_place)}</td>
    <td>${esc(f.fahrzeug)}</td><td>${esc(f.fahrer)}</td><td>${esc(f.mitfahrende.join(', '))}</td>
  </tr>`).join('')}</tbody>
</table>`
  // Vorstopp des Tages neben den Seiten, mit dem geschätzten Anteil (AP E5)
  const vs = vorstoppSumme(scenes)
  const vorstoppZeile = scenes.length === 0 ? '' : ` · Vorstopp ${esc(zeitText(vs.sekunden))}${vs.geschaetzt_sekunden > 0 ? ` (davon geschätzt ${esc(zeitText(vs.geschaetzt_sekunden))})` : ''}`
  // Bei Schlechtwetter: die Cover-Sets für diesen Tag (AP C5)
  const schlechtwetterBlock = (data.schlechtwetter ?? []).length === 0 ? '' : `
<table style="margin-top:4pt">
  <thead><tr><th colspan="3">Bei Schlechtwetter - Ausweichszenen</th></tr></thead>
  <tbody>
    ${(data.schlechtwetter ?? []).map((k) => `<tr>
      <td class="c b" style="width:6%">${esc(k.scene_number)}</td>
      <td><b>${esc(String(k.int_ext || 'INT').toUpperCase())}. ${esc(String(k.title || '').toUpperCase())}</b> · ${esc(fmtEighths(k.eighths))}</td>
      <td style="width:22%">${esc(k.location_name || '')}</td>
    </tr>`).join('')}
  </tbody>
</table>`
  const s = sheet ?? {}

  const sceneRows = scenes.map((sc) => `<tr>
    <td class="c b">${esc(sc.scene_number)}</td>
    <td class="c">${esc(fmtEighths(sc.eighths))}</td>
    <td class="set ${szenenArt(sc.int_ext, sc.day_night)}">
      <b>${esc(String(sc.int_ext || 'INT').toUpperCase())}. ${esc(String(sc.title || '').toUpperCase())}</b>${sc.summary ? ` · ${esc(sc.summary)}` : ''}
      ${sc.description ? `<div class="desc">${esc(sc.description)}</div>` : ''}
    </td>
    <td class="c">${esc(mitErzaehltag(sc.day_for_night ? 'T/N' : dayNightCode(sc.day_night), sc.story_day))}</td>
    <td class="c">${esc(sc.cast_ids || '')}</td>
    <td>${esc(sc.notes || '')}</td>
    <td>${motivZelle(sc)}</td>
  </tr>`).join('')

  const castRows = cast.map(c => `<tr>
    <td class="c">${esc(c.cast_no ?? '')}</td>
    <td>${esc(c.role || '')}</td>
    <td>${esc(c.name || '')}</td>
    <td class="c b">${esc(c.cast_status || '')}</td>
    <td class="c">${esc([fmtCallTime(c.pickup_time), c.pickup_location || ''].filter(Boolean).join(' '))}</td>
    <td class="c b">${esc(fmtCallTime(c.call_time))}</td>
    <td class="c">${esc(fmtCallTime(c.makeup_time))}</td>
    <td class="c">${esc(fmtCallTime(c.wardrobe_time))}</td>
    <td class="c">${esc(fmtCallTime(c.blk_reh))}</td>
    <td class="c">${esc(fmtCallTime(c.on_set))}</td>
    <td class="c">${esc(fmtCallTime(c.lose_at))}</td>
    <td>${esc(c.notes || '')}</td>
  </tr>`).join('')

  const bgRows = background.map(b => `<tr>
    <td class="c">${esc(b.qty ?? 1)}</td>
    <td>${esc(b.name || b.role || '')}</td>
    <td class="c b">${esc(fmtCallTime(b.call_time))}</td>
  </tr>`).join('')

  const deptNotes = parseDeptNotes(s.dept_notes)
  // Abteilungen außerhalb der festen Zeilen (etwa FAHRZEUGE aus dem
  // Breakdown, AP C4) hängen hinten an, statt still zu fehlen
  const deptLabels = [...DEPT_NOTE_ROWS, ...Object.keys(deptNotes).filter((k) => !DEPT_NOTE_ROWS.includes(k) && deptNotes[k])]
  const deptRows = deptLabels.map(label => `<tr>
    <td class="dept">${esc(label)}</td>
    <td>${esc(deptNotes[label] || '')}</td>
  </tr>`).join('')

  const advanceBlocks = advance.map(a => `
    <tr class="advhead"><td colspan="7">
      ${esc(drehtagName(a.day))} - ${esc(fmtSheetDate(a.day.date))}
    </td></tr>
    ${a.scenes.map((sc) => `<tr>
      <td class="c b">${esc(sc.scene_number)}</td>
      <td class="c">${esc(fmtEighths(sc.eighths))}</td>
      <td class="set ${szenenArt(sc.int_ext, sc.day_night)}">
        <b>${esc(String(sc.int_ext || 'INT').toUpperCase())}. ${esc(String(sc.title || '').toUpperCase())}</b>${sc.summary ? ` · ${esc(sc.summary)}` : ''}
        ${sc.description ? `<div class="desc">${esc(sc.description)}</div>` : ''}
      </td>
      <td class="c">${esc(dayNightCode(sc.day_night))}</td>
      <td class="c">${esc(sc.cast_ids || '')}</td>
      <td>${esc(sc.notes || '')}</td>
      <td>${motivZelle(sc)}</td>
    </tr>`).join('')}
    <tr class="sum"><td colspan="2" class="r">Seiten gesamt</td><td colspan="5">${esc(sumEighths(a.scenes.map(x => x.eighths)))}</td></tr>
  `).join('')

  const columns = balanceColumns(groupByDepartment(crew))
  const crewColumns = columns.map(col => `<td class="crewcol">
    ${col.map(g => `
      <table class="crewtab">
        <tr class="dept2"><td colspan="4">${esc(g.department.toUpperCase())}</td></tr>
        ${g.members.map((m, i) => `<tr>
          <td class="c num">${i + 1}</td>
          <td class="ttl">${esc(m.role || '')}</td>
          <td>${esc(m.name || '')}</td>
          <td class="c b">${esc(fmtCallTime(m.call_time))}</td>
        </tr>`).join('')}
      </table>`).join('')}
  </td>`).join('')

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8">
<title>Call Sheet - ${esc(project?.title)} - ${esc(drehtagName(day ?? {}))}</title>
<style>
  ${pdfFontFaces()}
  @page { size: A4 portrait; margin: 8mm; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  :root { --accent: ${accent}; --ink: #1d1d1f; --gray: #6e6e73; --line: #c7c7cc; --hair: #e5e5ea; --fill: #f5f5f7; }
  body { font-family: ${PDF_SANS}; font-size: 7.4pt; color: var(--ink); line-height: 1.3;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }

  table { width: 100%; border-collapse: collapse; }
  td, th { border: 0.5pt solid var(--line); padding: 1.8pt 3.5pt; vertical-align: top;
           overflow-wrap: anywhere; word-break: break-word; }
  th { overflow-wrap: normal; word-break: normal; }
  .c { text-align: center; }
  .r { text-align: right; }
  .b { font-weight: 600; }
  .nb td { border: none; }

  /* Kopf */
  .top td { border: 0.5pt solid var(--line); }
  .prod { width: 22%; font-size: 7pt; line-height: 1.4; color: var(--gray); }
  .prod b { color: var(--ink); font-weight: 600; }
  .titlebox { text-align: center; vertical-align: middle; padding: 5pt 4pt; }
  .titlebox .name { font-size: 18pt; font-weight: 700; letter-spacing: -0.03em; }
  .titlebox .sub { font-size: 7pt; margin-top: 1pt; color: var(--gray); font-weight: 600; letter-spacing: 0.04em; }
  .titlebox .call { font-size: 20pt; font-weight: 700; letter-spacing: -0.02em; background: var(--accent); color: #fff;
                    display: inline-block; padding: 2pt 16pt; margin-top: 4pt; border-radius: 12pt; }
  .datebox { width: 24%; text-align: center; }
  .datebox .d { font-weight: 600; font-size: 8.5pt; }
  .datebox .n { font-weight: 600; margin-top: 2pt; color: var(--accent); }
  .times td { font-size: 7.2pt; }
  .times .lbl { background: var(--fill); color: var(--gray); }

  .safety { background: var(--ink); color: #fff; text-align: center; font-weight: 600;
            font-size: 7pt; letter-spacing: 0.03em; padding: 3pt; margin: 3pt 0; border-radius: 3pt; }

  /* Szenen */
  thead th { background: var(--fill); color: var(--gray); font-size: 6.6pt; font-weight: 600;
             text-transform: uppercase; letter-spacing: 0.03em; }
  .set { font-size: 7.2pt; font-weight: 600; }
  /* Stripboard-Farben wie in der App (client/src/index.css, .szene-*) */
  .set.int-tag   { border-left: 3pt solid #c7c4bf; }
  .set.ext-tag   { border-left: 3pt solid #f2c200; }
  .set.int-nacht { border-left: 3pt solid #3b82f6; }
  .set.ext-nacht { border-left: 3pt solid #22a04b; }
  .desc { font-weight: normal; color: #48484a; font-size: 6.9pt; }
  .sum td { background: var(--fill); font-weight: 600; }
  .advhead td { background: var(--hair); font-weight: 600; font-size: 7.2pt; }

  .section { background: var(--ink); color: #fff; font-weight: 600; font-size: 6.8pt;
             text-transform: uppercase; letter-spacing: 0.05em; padding: 2.5pt 4pt; }
  .dept { width: 88pt; background: var(--fill); font-weight: 600; font-size: 6.9pt; color: var(--gray); }

  .sign td { border: none; padding-top: 16pt; text-align: center; font-size: 7pt; color: var(--gray); }
  .sign .line { border-top: 0.5pt solid var(--ink); padding-top: 2.5pt; font-weight: 600; }

  /* Seite 2 */
  .page2 { page-break-before: always; }
  .crewcol { width: 33.33%; vertical-align: top; border: none; padding: 0 2pt; }
  .crewtab { margin-bottom: 5pt; }
  .crewtab td { font-size: 6.8pt; padding: 1.2pt 3pt; overflow-wrap: break-word; word-break: normal; }
  .dept2 td, td.dept2 { background: var(--ink); color: #fff; font-weight: 600; text-align: center;
                        font-size: 6.8pt; letter-spacing: 0.04em; }
  .num { width: 12pt; color: var(--gray); }
  .ttl { width: 38%; color: #48484a; }
  .walkie { background: var(--fill); color: var(--ink); font-size: 6.8pt; padding: 4pt 6pt; margin-top: 4pt; border-radius: 4pt; }
</style>
</head>
<body>

<!-- ── Kopf ── -->
<table class="top">
  <tr>
    <td class="prod">
      <b>${esc(firma?.name || project?.production_company || project?.title)}</b><br>
      ${firma && anschrift(firma.address, firma.zip, firma.city) ? `${esc(anschrift(firma.address, firma.zip, firma.city))}<br>` : ''}
      ${firma && (firma.phone || firma.email) ? `${esc([firma.phone, firma.email].filter(Boolean).join(' · '))}<br>` : ''}
      ${koepfe?.produktion ? `${esc(koepfe.produktion)}<br>` : ''}
      ${aufnahmeleitung ? `<b>${esc(aufnahmeleitung.rolle || 'Aufnahmeleitung')}:</b> ${esc([aufnahmeleitung.name, aufnahmeleitung.telefon].filter(Boolean).join(', '))}<br>` : ''}
      ${s.basecamp ? `<b>Basecamp:</b> ${esc(s.basecamp)}<br>` : ''}
    </td>
    <td class="titlebox">
      <div class="name">${esc(project?.title)}</div>
      <div class="sub">CALL SHEET · ALLGEMEINER CREW-CALL</div>
      <div class="call">${esc(fmtCallTime(s.general_call) || '-')}</div>
    </td>
    <td class="datebox">
      <div class="d">${esc(fmtSheetDate(day?.date))}</div>
      ${unitZeile}<div class="n">${esc(drehtagName(day ?? {}))} von ${esc(totalDays)}</div>
      <table class="times" style="margin-top:3pt">
        ${s.breakfast_call ? `<tr><td class="lbl">Frühstück</td><td class="c b">${esc(fmtCallTime(s.breakfast_call))}</td></tr>` : ''}
        <tr><td class="lbl">Drehbeginn</td><td class="c b">${esc(fmtCallTime(s.shooting_call))}</td></tr>
        ${s.lunch_call ? `<tr><td class="lbl">Mittag</td><td class="c b">${esc(fmtCallTime(s.lunch_call))}</td></tr>` : ''}
        ${drehschluss !== null && drehschluss !== undefined ? `<tr><td class="lbl">Drehschluss (geplant)</td><td class="c b">${esc(fmtCallTime(drehschluss))}</td></tr>` : ''}
      </table>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td style="width:16%"><b>Regie</b><br>${esc(koepfe?.regie || '')}</td>
    <td style="width:24%"><b>Drehort</b><br>${esc(s.location_name || '')}
      ${anschrift(s.location_address, s.location_zip, s.location_city) ? `<br>${esc(anschrift(s.location_address, s.location_zip, s.location_city))}` : ''}</td>
    <td style="width:22%"><b>Nächstes Krankenhaus</b><br>${esc(s.hospital_name || '')}<br>${esc(s.hospital_address || '')}</td>
    <td style="width:18%"><b>Crew-Parken</b><br>${esc(s.crew_parking || '')}</td>
    <td><b>Wetter</b><br>${esc(s.weather_forecast || '')}
      ${(s.weather_high || s.weather_low) ? `<br>Max ${esc(s.weather_high || '-')} · Min ${esc(s.weather_low || '-')}` : ''}
      ${(s.sunrise || s.sunset) ? `<br>SA ${esc(s.sunrise || '-')} · SU ${esc(s.sunset || '-')}` : ''}
    </td>
  </tr>
</table>

<div class="safety">SICHERHEIT ZUERST · KEINE ÜBERSTUNDEN OHNE FREIGABE DER PRODUKTION · KEINE BESUCHER OHNE ANMELDUNG</div>

<!-- ── Szenen ── -->
<table>
  <thead><tr>
    <th style="width:6%">Szene</th><th style="width:6%">Seiten</th><th>Set &amp; Beschreibung</th>
    <th style="width:5%">T/N</th><th style="width:9%">Cast</th><th style="width:16%">Notizen</th><th style="width:16%">Motiv</th>
  </tr></thead>
  <tbody>
    ${sceneRows || '<tr><td colspan="7" class="c">Für diesen Tag sind noch keine Szenen eingeplant.</td></tr>'}
    <tr class="sum"><td colspan="2" class="r">Seiten gesamt</td><td colspan="5">${esc(sumEighths(scenes.map(x => x.eighths)))}${vorstoppZeile}</td></tr>
  </tbody>
</table>
${schlechtwetterBlock}
<!-- ── Cast ── -->
<table style="margin-top:4pt">
  <thead><tr>
    <th style="width:4%">ID</th><th style="width:16%">Rolle</th><th style="width:16%">Darsteller</th>
    <th style="width:6%">Status</th><th style="width:11%">Abholung</th><th style="width:6%">Call</th>
    <th style="width:6%">Maske</th><th style="width:6%">Kostüm</th>
    <th style="width:6%">Probe</th><th style="width:6%">Set</th><th style="width:6%">Ende</th><th>Hinweise</th>
  </tr></thead>
  <tbody>${castRows || '<tr><td colspan="12" class="c">Keine Darsteller disponiert.</td></tr>'}</tbody>
</table>
${fahrtenBlock}
${bgRows ? `<table style="margin-top:4pt">
  <thead><tr><th style="width:6%">Anz.</th><th>Komparserie / Stand-Ins</th><th style="width:10%">Call</th></tr></thead>
  <tbody>${bgRows}</tbody>
</table>` : ''}

<!-- ── Departmentnotizen ── -->
<table style="margin-top:4pt">
  <tr><td colspan="2" class="section">Anweisungen der Departments</td></tr>
  ${deptRows}
</table>

<!-- ── Vorschau ── -->
${advanceBlocks ? `<table style="margin-top:4pt">
  <tr><td colspan="7" class="section">Vorschau</td></tr>
  ${advanceBlocks}
</table>` : ''}

<!-- ── Seite 2: Crew ── -->
<div class="page2">
  <table class="top">
    <tr>
      <td class="prod"><b>${esc(project?.title)}</b></td>
      <td class="c b">${esc(fmtSheetDate(day?.date))}</td>
      <td class="datebox">${unitZeile}<div class="n">${esc(drehtagName(day ?? {}))} von ${esc(totalDays)}</div></td>
    </tr>
  </table>

  <table style="margin-top:4pt"><tr class="nb">${crewColumns}</tr></table>

  ${s.walkie_channels ? `<div class="walkie"><b>Funkkanäle:</b> ${esc(s.walkie_channels)}</div>` : ''}

  ${/* Am Ende: Vor der Crew rutschten die Unterschriften allein auf eine eigene Seite */ ''}
  <table class="sign">
    <tr>
      <td><div class="line">1. Aufnahmeleitung</div></td>
      <td><div class="line">Produktionsleitung</div></td>
      <td><div class="line">Herstellungsleitung</div></td>
    </tr>
  </table>
</div>

</body>
</html>`
}

/**
 * Departmentnotizen aus einem Textfeld lesen.
 * Format je Zeile: "PROPS: Sc 12 Whiskyflasche". Alles ohne Doppelpunkt landet
 * unter der zuletzt genannten Ueberschrift, damit mehrzeilige Notizen gehen.
 */
export function parseDeptNotes(raw: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  let current = ''
  for (const line of String(raw ?? '').split('\n')) {
    const m = /^\s*([A-Za-zÄÖÜäöü/ .-]{2,20}?)\s*:\s*(.*)$/.exec(line)
    if (m) {
      current = m[1].trim().toUpperCase()
      out[current] = (out[current] ? out[current] + ' ' : '') + m[2].trim()
    } else if (current && line.trim()) {
      out[current] += ' ' + line.trim()
    }
  }
  return out
}

// ─── Abteilungen aus dem Breakdown (AP C4) ──────────────────────────────────

/**
 * Welche Abteilungszeile der Dispo eine Kategorie des Breakdowns füllt. Die
 * Namen sind die Zeilen des PDFs (`DEPT_NOTE_ROWS`); was dort keine Zeile hat,
 * hängt das PDF hinten an.
 */
export const BREAKDOWN_ABTEILUNG: Record<string, string> = {
  Requisite: 'PROPS',
  Kostüm: 'KOSTÜM',
  Maske: 'MASKE/HAARE',
  SFX: 'SFX',
  VFX: 'VFX',
  Waffen: 'WAFFEN',
  Stunts: 'STUNTS',
  Fahrzeuge: 'FAHRZEUGE',
  Tiere: 'TIERE',
  Sonstiges: 'SONSTIGES',
}

/**
 * Welche Abteilungszeilen der Dispo eine Abteilung des Stabs angehen
 * (Dashboard-Plan, Kachel "Deine Abteilung", AP DA5). Eine Abteilung ohne
 * Eintrag liest die Zeile mit ihrem Namen in Großbuchstaben (`zeilenDerAbteilung`).
 */
export const ABTEILUNG_ZEILEN: Record<string, string[]> = {
  Kamera: ['KAMERA'],
  Licht: ['BÜHNE/LICHT'],
  Ton: ['TON'],
  Kostüm: ['KOSTÜM'],
  Maske: ['MASKE/HAARE'],
  Requisite: ['PROPS'],
  Ausstattung: ['SET DRESS', 'PROPS'],
  Szenenbild: ['SET DRESS', 'PROPS'],
  Aufnahmeleitung: ['MOTIV', 'FAHRDIENST'],
  Fahrer: ['FAHRDIENST', 'FAHRZEUGE'],
  VFX: ['VFX'],
}

export const zeilenDerAbteilung = (abteilung: string): string[] =>
  ABTEILUNG_ZEILEN[abteilung] ?? [abteilung.trim().toLocaleUpperCase('de-DE')]

/**
 * Je Abteilung, was die Szenen des Tages brauchen: "Sturmlaterne (Sz. 12),
 * Sandsäcke ×40 (Sz. 13, 13A)". Dasselbe Ding in mehreren Szenen steht
 * einmal, mit allen Szenen und der größten Menge. Abteilungen ohne Eintrag
 * fehlen.
 */
export function abteilungszeilen(
  szenen: Array<{ id: number; scene_number: string | null }>,
  inventar: Array<{ scene_id: number; item: string | null; category: string | null; quantity?: number | null }>,
): Record<string, string> {
  const nummer = new Map(szenen.map((s) => [Number(s.id), String(s.scene_number ?? '').trim()]))
  const je = new Map<string, Map<string, { name: string; menge: number; szenen: string[] }>>()
  for (const szene of szenen) {
    for (const e of inventar.filter((x) => Number(x.scene_id) === Number(szene.id))) {
      const name = String(e.item ?? '').trim()
      if (!name) continue
      const abteilung = BREAKDOWN_ABTEILUNG[String(e.category ?? '')] ?? 'SONSTIGES'
      const dinge = je.get(abteilung) ?? new Map()
      const schluessel = name.toLocaleLowerCase('de-DE')
      const ding = dinge.get(schluessel) ?? { name, menge: 0, szenen: [] }
      ding.menge = Math.max(ding.menge, Number(e.quantity) || 1)
      const nr = nummer.get(Number(szene.id)) ?? ''
      if (nr && !ding.szenen.includes(nr)) ding.szenen.push(nr)
      dinge.set(schluessel, ding)
      je.set(abteilung, dinge)
    }
  }
  const zeilen: Record<string, string> = {}
  for (const [abteilung, dinge] of je) {
    zeilen[abteilung] = [...dinge.values()]
      .map((d) => `${d.name}${d.menge > 1 ? ` ×${d.menge}` : ''}${d.szenen.length ? ` (Sz. ${d.szenen.join(', ')})` : ''}`)
      .join(', ')
  }
  return zeilen
}
