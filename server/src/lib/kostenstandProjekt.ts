/**
 * Kostenstand eines Projekts: Kalkulation, Ist, noch zu erwarten, Endstand
 * und Abweichung je Kostenart. Eine Rechnung für die Seite Kostenstand
 * (routes/expenses.ts) und die Kachel Geld des Dashboards (routes/dashboard.ts,
 * AP DA5). Vorher stand sie nur in der Route.
 */
import { db } from '../db'
import { massgeblicheKalkulation, kostenstand, vierZahlen } from './kalkulation'
import { auswertung, istKostenart, KOSTENARTEN, kostenartName } from './ffaSchema'

export async function kostenstandLaden(projectId: number | string) {
  // Die aktive Fassung, sonst die neueste (lib/kalkulation.ts)
  const activeVersion = await massgeblicheKalkulation(String(projectId))
  const ffa = activeVersion?.schema === 'ffa'
  const version = activeVersion ? await db.get('SELECT * FROM budget_versions WHERE id = ?', [activeVersion.id]) as any : null
  const zeilenRoh = activeVersion ? await db.all(
    `SELECT bl.id, bl.cost_group, bl.social, bl.total_cents, bl.description, bl.category, bl.forecast_rest_cents, bl.closed, bl.deferred_cents, bl.in_kind_cents,
            bl.forecast_set_at, u.name AS forecast_set_by_name
       FROM budget_lines bl LEFT JOIN users u ON u.id = bl.forecast_set_by
      WHERE bl.budget_version_id = ? ORDER BY bl.sort_order, bl.id`,
    [activeVersion.id]) as any[] : []
  const belegeRoh = await db.all('SELECT cost_group, category, budget_line_id, amount_cents FROM expenses WHERE project_id = ?', [projectId]) as any[]

  // Gruppe: im FFA-Schema die Kostenart ("ohne" ohne), sonst die Kategorie
  const gruppeFfa = (nr: unknown) => (istKostenart(Number(nr)) ? String(Number(nr)) : 'ohne')
  const gruppeFrei = (k: unknown) => String(k || '').trim() || 'Ohne Kategorie'
  const zeilen = zeilenRoh.map((z) => ({ ...z, gruppe: ffa ? gruppeFfa(z.cost_group) : gruppeFrei(z.category) }))
  const belege = belegeRoh.map((b) => ({ ...b, gruppe: ffa ? gruppeFfa(b.cost_group) : gruppeFrei(b.category) }))
  const a = ffa ? auswertung(zeilenRoh, version) : null
  const gruppen = ffa
    ? KOSTENARTEN.map((k) => ({
      gruppe: String(k.nr),
      ...(k.nr === 3 && a!.zusatzkosten_gagen_cent !== null ? { zusatz: { description: 'Zusatzkosten Gagen', cents: a!.zusatzkosten_gagen_cent } } : {}),
    }))
    : [...new Set(zeilen.map((z) => z.gruppe))].sort().map((g) => ({ gruppe: g }))
  const stand = kostenstand(zeilen, belege, gruppen)
  const rows = stand.map((g) => ffa
    ? { ...g, cost_group: g.gruppe === 'ohne' ? null : Number(g.gruppe), category: g.gruppe === 'ohne' ? 'Ohne Kostenart' : `${g.gruppe} ${kostenartName(Number(g.gruppe))}` }
    : { ...g, category: g.gruppe })
  // Die Erträge (Kostenart 11) mindern - in der Summe wird abgezogen
  const vorzeichen = (r: any) => (ffa && r.cost_group === 11 ? -1 : 1)
  const summe = (k: 'soll_cents' | 'ist_cents' | 'rest_cents' | 'ohne_zahlung_cents') => rows.reduce((s, r: any) => s + vorzeichen(r) * r[k], 0)
  const totals = vierZahlen(summe('soll_cents'), summe('ist_cents'), summe('rest_cents'), summe('ohne_zahlung_cents'))
  const hinweise = [...(a?.hinweise ?? [])]
  if (stand.some((g) => g.zeilen.some((z) => z.description === 'Belege ohne Zeile'))) {
    hinweise.push('Belege ohne Zeile mindern keinen Rest - der Endstand kann zu hoch sein')
  }

  return {
    budget_version: activeVersion ? { id: activeVersion.id, name: activeVersion.name, status: activeVersion.status, schema: activeVersion.schema } : null,
    // Ohne Fassung keine Zeilen; ohne Soll und Ist bleibt eine leere Kostenart weg
    rows: ffa ? rows : rows.filter((r) => r.soll_cents !== 0 || r.ist_cents !== 0),
    totals,
    ...(a ? { rechenwerk: a.rechenwerk } : {}),
    hinweise,
  }
}
