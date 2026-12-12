import { dateiname } from '../lib/dateiname'
import { Router, Request, Response } from 'express'
import { db } from '../db'
import { generatePdf } from './pdf'
import { kalkulationsAufbau } from '../lib/kalkulationsAufbau'
import { ausKalkulation, zeilenAusKalkulation } from '../lib/kalkulation'
import { drehzeitraumLaden } from '../lib/drehzeitraum'
import { koepfeLaden, kopfNamen } from '../lib/koepfe'
import {
  renderDocument, table, stats, section, definitions, badge, fmtMoney, fmtDate,
} from '../lib/documentLayout'

/** Dateinamen von Zeichen befreien, die den Download-Header zerlegen. */
const slugify = (value: string) => dateiname(value)

const router = Router()

// GET /api/projects/:pid/foerderantrag/export
// Returns structured data for Förderantrag
router.get('/projects/:pid/foerderantrag/export', async (req: Request, res: Response) => {
  const pid = Number(req.params.pid)
  const format = req.query.format as string || 'json'

  const project = await db.get('SELECT * FROM projects WHERE id = ?', [pid]) as any
  if (!project) return res.status(404).json({ data: null, error: 'Projekt nicht gefunden' })

  const crew = await db.all('SELECT * FROM crew WHERE project_id = ? ORDER BY sort_order ASC', [pid]) as any[]
  const cast = await db.all('SELECT c.*, ch.name as character_name FROM "cast" c LEFT JOIN characters ch ON c.character_id = ch.id WHERE c.project_id = ? ORDER BY c.id ASC', [pid]) as any[]
  const locations = await db.all('SELECT * FROM locations WHERE project_id = ?', [pid]) as any[]
  // Drehtage und Drehzeitraum aus dem Drehplan, sonst der geplante Zeitraum
  // der Spalten (Plan Seitenaufbau Stammdaten, AP ST1). Vorher zählte hier
  // jeder Drehtag, auch Reserve, ausgefallene Tage und die 2. Unit, und der
  // Zeitraum kam aus den Spalten (SALZWIND: bis 26.03.2027 statt 30.03.2027).
  const zeitraum = await drehzeitraumLaden(db, project)
  // Regie und Produktion aus dem Stab, sonst die alte Spalte (AP ST3)
  const koepfe = kopfNamen(await koepfeLaden(db, pid))
  const drehtage = zeitraum.haupt?.tage ?? 0
  const von = zeitraum.haupt?.von ?? zeitraum.geplant?.von ?? null
  const bis = zeitraum.haupt?.bis ?? zeitraum.geplant?.bis ?? null

  // Budget
  const budgetVersions = await db.all("SELECT * FROM budget_versions WHERE project_id = ? ORDER BY (status = 'Aktiv') DESC, created_at DESC LIMIT 1", [pid]) as any[]
  const budgetVersion = budgetVersions[0]
  const budgetLines = budgetVersion ? await db.all('SELECT * FROM budget_lines WHERE budget_version_id = ? ORDER BY sort_order ASC', [budgetVersion.id]) as any[] : []

  // Financing
  const finVersions = await db.all('SELECT * FROM financing_plan_versions WHERE project_id = ? ORDER BY created_at DESC LIMIT 1', [pid]) as any[]
  const finVersion = finVersions[0]
  const eigene = finVersion ? await db.all('SELECT * FROM financing_entries WHERE financing_version_id = ? ORDER BY sort_order ASC', [finVersion.id]) as any[] : []
  // Rückstellungen und Beistellungen der Kalkulation stehen im Plan und gelten als zugesagt (AP E4)
  const finEntries = [
    ...eigene,
    ...zeilenAusKalkulation(await ausKalkulation(pid)).map((z) => ({ source: z.source, type: 'aus der Kalkulation', amount_cents: z.amount_cents, confirmed: true, recoupment_rank: null, recoupment_terms: '' })),
  ]
  const finSumme = finEntries.reduce((s: number, e: any) => s + (Number(e.amount_cents) || 0), 0)

  // Schlüsselpositionen: die Leitung der Gewerke, keine Assistenzen.
  // Gemessen am 25.10.2026: Vorher zählte jede Rolle aus Regie und
  // Produktion und jede mit "Ton" im Namen - im Antrag der Großproduktion
  // standen Regiepraktikum, Produktionssekretariat und Tonangel als
  // Schlüsselposition, Szenenbild und Kostümbild fehlten.
  const leitung = [
    /regisseur|^regie$/i, /produzent/i, /herstellungsleitung/i, /produktionsleitung/i,
    /drehbuch|autor/i, /director of photography|bildgestaltung|^kamera$|kameramann|kamerafrau|^dop$/i,
    /^schnitt$|editor|cutter/i, /tonmeister|^ton$|originalton/i,
    /szenenbild/i, /kostümbild/i, /maskenbild/i, /komponist|filmmusik|^musik$/i,
  ]
  const keineLeitung = /assist|praktik|sekretariat|koordination|angel|volont/i
  const keyCrew = crew.filter((c: any) => {
    const rolle = String(c.role || '').trim()
    return !keineLeitung.test(rolle) && leitung.some((muster) => muster.test(rolle))
  })

  // Budget im Aufbau der Fassung (AP B1): im FFA-Schema die Kostenarten in
  // ihrer Reihenfolge und das Rechenwerk, sonst je Kategorie
  const aufbau = budgetVersion ? kalkulationsAufbau(budgetVersion, budgetLines) : null
  const budgetByCategory: Record<string, number> = {}
  for (const b of aufbau?.bloecke ?? []) {
    if (aufbau?.schema === 'ffa' && b.zeilen.length === 0) continue
    budgetByCategory[b.titel] = b.mindernd ? -b.summe_cent : b.summe_cent
  }
  for (const r of aufbau?.rechenwerk ?? []) budgetByCategory[r.bezeichnung] = r.betrag_cent

  // Regional effect: count locations per city/state
  const locationsByCity: Record<string, number> = {}
  for (const loc of locations) {
    locationsByCity[loc.city || 'Unbekannt'] = (locationsByCity[loc.city || 'Unbekannt'] || 0) + 1
  }

  const data = {
    project: {
      title: project.title,
      genre: project.genre,
      format: project.format,
      length_minutes: project.length_minutes,
      // Sprache des Werks, FFG § 41 (AP ST4)
      languages: project.languages,
      status: project.status,
      director: koepfe.regie,
      producer: koepfe.produktion,
      production_company: project.production_company,
      shoot_start: von,
      shoot_end: bis,
      total_shoot_days: drehtage,
      drehzeitraum: zeitraum,
    },
    crew_key_positions: keyCrew.map((c: any) => ({ name: c.name, role: c.role, department: c.department })),
    cast_main: cast.slice(0, 5).map((c: any) => ({ actor: c.actor_name, character: c.character_name, fee_per_day_eur: c.fee_per_day / 100 })),
    locations: locations.map((l: any) => ({ name: l.name, city: l.city, country: l.country })),
    budget: {
      total_eur: budgetVersion ? (budgetVersion.total_cents / 100).toFixed(2) : '0.00',
      by_category: Object.entries(budgetByCategory)
        // Im FFA-Schema steht die Reihenfolge schon fest (Kostenarten, dann Rechenwerk)
        .sort(([a], [b]) => aufbau?.schema === 'ffa' ? 0 : (parseInt(a) || 1e9) - (parseInt(b) || 1e9) || a.localeCompare(b, 'de'))
        .map(([cat, cents]) => ({ category: cat, amount_eur: (cents / 100).toFixed(2) })),
      schema: aufbau?.schema ?? null,
    },
    financing: {
      total_eur: (finSumme / 100).toFixed(2),
      entries: finEntries.map((e: any) => ({
        source: e.source, type: e.type, amount_eur: (e.amount_cents / 100).toFixed(2), confirmed: !!e.confirmed,
        recoupment_rank: e.recoupment_rank ?? null, recoupment_terms: e.recoupment_terms ?? '',
      })),
    },
    regional_impact: {
      cities: locationsByCity,
      shoot_days_local: drehtage,
    },
    generated_at: new Date().toISOString(),
  }

  if (format === 'pdf') {
    const budgetTotal = budgetVersion?.total_cents ?? null
    const finTotal = finVersion || finEntries.length ? finSumme : null
    // Finanzierungsluecke: die erste Frage jeder Foerderjury
    const gap = budgetTotal !== null && finTotal !== null ? budgetTotal - finTotal : null
    const confirmed = finEntries
      .filter((e: any) => e.confirmed)
      .reduce((sum: number, e: any) => sum + (Number(e.amount_cents) || 0), 0)

    const html = renderDocument({
      kind: 'Förderantrag',
      title: project.title,
      project: project.title,
      subtitle: [project.genre, project.format, project.length_minutes ? `${project.length_minutes} Min.` : '']
        .filter(Boolean).join(' · '),
      meta: [
        { label: 'Produktionsfirma', value: project.production_company },
        { label: 'Regie', value: koepfe.regie },
        { label: 'Stand', value: fmtDate(new Date().toISOString()) },
      ],
      body:
        stats([
          { label: 'Gesamtkosten', value: fmtMoney(budgetTotal) },
          { label: 'Finanzierung', value: fmtMoney(finTotal), hint: `davon ${fmtMoney(confirmed)} bestätigt` },
          {
            label: gap !== null && gap > 0 ? 'Finanzierungslücke' : 'Deckung',
            value: gap === null ? '-' : fmtMoney(Math.abs(gap)),
            hint: gap === null ? undefined : gap > 0 ? 'noch offen' : 'vollständig finanziert',
          },
          { label: 'Drehtage', value: drehtage },
        ]) +
        section('Eckdaten', definitions([
          { label: 'Titel', value: project.title },
          { label: 'Genre', value: project.genre },
          { label: 'Format', value: project.format },
          { label: 'Laufzeit', value: project.length_minutes ? `${project.length_minutes} Min.` : null },
          { label: 'Sprachen', value: project.languages },
          { label: 'Regie', value: koepfe.regie },
          { label: 'Produktion', value: koepfe.produktion },
          { label: 'Produktionsfirma', value: project.production_company },
          // Geplant heißt: Der Drehplan hat noch keinen Tag (R-3)
          { label: 'Drehzeitraum', value: von && bis
              ? `${fmtDate(von)} - ${fmtDate(bis)}${zeitraum.quelle === 'geplant' ? ' (geplant)' : ''}` : null },
          // Die anderen Units getrennt, nie mit der Haupteinheit zusammengezählt (R-2)
          ...zeitraum.weitere.map((u) => ({
            label: u.name,
            value: `${u.tage} ${u.tage === 1 ? 'Drehtag' : 'Drehtage'}, ${u.von === u.bis ? fmtDate(u.von) : `${fmtDate(u.von)} - ${fmtDate(u.bis)}`}`,
          })),
          { label: 'Synopsis', value: project.synopsis, wide: true },
        ])) +
        section('Schlüsselpositionen', table({
          columns: [
            { header: 'Name', value: (r: any) => r.name, width: '34%' },
            { header: 'Funktion', value: (r: any) => r.role },
            { header: 'Abteilung', value: (r: any) => r.department, width: '28%' },
          ],
          rows: keyCrew,
          empty: 'Noch keine Schlüsselpositionen besetzt.',
        })) +
        section('Hauptbesetzung', table({
          columns: [
            { header: 'Darsteller*in', value: (r: any) => r.actor_name, width: '34%' },
            { header: 'Rolle', value: (r: any) => r.character_name },
            { header: 'Tagesgage', value: (r: any) => fmtMoney(r.fee_per_day), align: 'right', width: '22%' },
          ],
          rows: cast.slice(0, 5),
          empty: 'Noch keine Besetzung erfasst.',
        })) +
        section('Drehorte', table({
          columns: [
            { header: 'Motiv', value: (r: any) => r.name },
            { header: 'Stadt', value: (r: any) => r.city, width: '30%' },
            { header: 'Land', value: (r: any) => r.country, width: '22%' },
          ],
          rows: locations,
          empty: 'Noch keine Drehorte erfasst.',
        }), 'Regionaleffekt') +
        section('Kostenübersicht', table({
          columns: [
            { header: 'Kategorie', value: (r: any) => r[0] },
            { header: 'Betrag', value: (r: any) => fmtMoney(r[1]), align: 'right', width: '26%' },
          ],
          rows: Object.entries(budgetByCategory),
          empty: 'Noch keine Kalkulation hinterlegt.',
          footer: [{ label: 'Gesamtkosten', value: fmtMoney(budgetTotal) }],
        })) +
        section('Finanzierungsplan', table({
          columns: [
            { header: 'Geldgeber', value: (r: any) => r.source },
            { header: 'Art', value: (r: any) => r.type, width: '18%' },
            // Rückflussrang (AP E4): Rang und Bedingungen, nur als Angabe
            { header: 'Rückfluss', value: (r: any) => (r.recoupment_rank ? `Rang ${r.recoupment_rank}${r.recoupment_terms ? `: ${r.recoupment_terms}` : ''}` : (r.recoupment_terms || '-')), width: '18%' },
            { header: 'Status', value: (r: any) => (r.confirmed ? badge('Bestätigt', 'ok') : badge('Offen', 'warn')), html: true, align: 'center', width: '16%' },
            { header: 'Betrag', value: (r: any) => fmtMoney(r.amount_cents), align: 'right', width: '22%' },
          ],
          rows: finEntries,
          empty: 'Noch keine Finanzierung hinterlegt.',
          footer: [{ label: 'Finanzierung gesamt', value: fmtMoney(finTotal) }],
        })),
    })

    try {
      const pdf = await generatePdf(html, {
        margin: { top: '14mm', bottom: '16mm', left: '12mm', right: '12mm' },
        footer: false,
      })
      res.setHeader('Content-Type', 'application/pdf')
      res.setHeader('Content-Disposition', `attachment; filename="foerderantrag-${slugify(project.title)}.pdf"`)
      return res.send(pdf)
    } catch (e: any) {
      return res.status(500).json({ data: null, error: `PDF-Fehler: ${e.message}` })
    }
  }

  res.json({ data, error: null })
})

export default router
