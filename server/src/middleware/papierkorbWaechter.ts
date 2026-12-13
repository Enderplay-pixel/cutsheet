/**
 * Legt gelöschte Einträge in den Papierkorb, ohne dass eine Route etwas davon
 * weiss.
 *
 * Der Weg über eine Middleware ist Absicht: Es gibt über zwanzig
 * Löschrouten, verteilt über ebenso viele Dateien. Jede einzeln umzubauen
 * hiesse, bei der nächsten neuen Route daran denken zu müssen - und genau das
 * geht schief. Hier steht an einer Stelle, welche Pfade gesichert werden.
 *
 * Gesichert wird **vor** dem Löschen, nicht danach: Hinterher ist die Zeile
 * weg, und was die Datenbank per CASCADE mitgenommen hat, lässt sich ohnehin
 * nicht mehr lesen.
 */
import { Request, Response, NextFunction } from 'express'
import { inDenPapierkorb, BEOBACHTET } from '../lib/papierkorb'
import { db } from '../db'

/** Kennung, Projekt und Name des Papierkorb-Eintrags als Antwortkopf. */
export function papierkorbKoepfe(res: Response, eintrag: { id: number; projectId: number | null; titel: string; bezeichnung: string }) {
  res.setHeader('X-Papierkorb-Id', String(eintrag.id))
  if (eintrag.projectId != null) res.setHeader('X-Papierkorb-Projekt', String(eintrag.projectId))
  // Kopfzeilen tragen nur ASCII
  res.setHeader('X-Papierkorb-Titel', encodeURIComponent(eintrag.titel.slice(0, 80)))
  res.setHeader('X-Papierkorb-Art', encodeURIComponent(eintrag.bezeichnung))
}

/**
 * Welches Pfadsegment zu welcher Tabelle gehört.
 *
 * Alles, was im Projekt gelöscht wird (AP D2). Was nicht hier steht, steht
 * mit Grund in `OHNE_PAPIERKORB` - `papierkorb.test.ts` prüft jede
 * Löschroute gegen beide Listen.
 */
const PFAD_ZU_TABELLE: Record<string, string> = {
  scenes: 'scenes',
  crew: 'crew',
  cast: 'cast',
  characters: 'characters',
  locations: 'locations',
  'shoot-days': 'shoot_days',
  shots: 'shots',
  // Gelöscht wird über /equipment-items/:id. Vorher stand hier `equipment` -
  // kein Pfad heißt so, Equipment-Posten waren nie im Papierkorb.
  'equipment-items': 'equipment_items',
  tasks: 'project_tasks',
  vehicles: 'vehicles',
  extras: 'extras',
  'budget-lines': 'budget_lines',
  'shoot-day-banners': 'shoot_day_banners',
  // Motiv: Sets und Genehmigungen (AP C3)
  'location-sets': 'location_sets',
  genehmigungen: 'permits',
  // AP D2: was vorher am Papierkorb vorbei gelöscht wurde
  events: 'project_events',
  'blackout-dates': 'cast_blackout_dates',
  moodboard: 'moodboard_items',
  comments: 'comments',
  continuity: 'continuity_notes',
  'camera-reports': 'camera_reports',
  'camera-takes': 'camera_takes',
  timesheets: 'timesheets',
  expenses: 'expenses',
  'financing-entries': 'financing_entries',
  'financing-raten': 'financing_installments',
  floorplans: 'floorplans',
  'floorplan-items': 'floorplan_items',
  'music-cues': 'music_cues',
  'post-phases': 'post_phases',
  insurances: 'insurances',
  'sticky-notes': 'sticky_notes',
  reisen: 'trips',
  unterkuenfte: 'accommodations',
  vfx: 'vfx_shots',
  'camera-presets': 'camera_presets',
  'casting-anfragen': 'casting_requests',
  'call-sheet-rides': 'call_sheet_rides',
  blocks: 'screenplay_blocks',
  'equipment-bookings': 'equipment_bookings',
  'catering-preferences': 'catering_preferences',
  vertraege: 'contracts',
  vertragsvorlagen: 'contract_templates',
  units: 'units',
  fassungen: 'cuts',
  regionen: 'regions',
  'creator/videos': 'creator_videos',
  'creator/sections': 'creator_script_sections',
  'creator/ideas': 'creator_ideas',
  'creator/assets': 'creator_assets',
  'creator/clips': 'creator_clips',
  'creator/checklist': 'creator_checklist',
  'email/templates': 'email_templates',
  'email/groups': 'email_groups',
}

/**
 * Löschrouten, die bewusst nicht über den Papierkorb gehen, mit Grund
 * (AP D2). Pfade wie Express sie schreibt.
 */
export const OHNE_PAPIERKORB: Record<string, string> = {
  '/projects/:projectId/dateien/:id': 'eigener Weg: die Datei wird nur als gelöscht markiert (BYTEA passt nicht in den Papierkorb)',
  '/projects/:id': 'Projekt löschen in der Verwaltung (routes/admin.ts) - mit getipptem Titel',
  '/:id': 'Projekt löschen (routes/projects.ts) - mit getipptem Titel',
  '/:id/members/:userId': 'Zugang zum Projekt, kein Inhalt',
  '/projects/:id/invites/:iid': 'Einladung',
  '/sessions/:sid': 'Sitzung',
  '/2fa': 'Anmeldung, kein Projektinhalt',
  '/me': 'Konto, kein Projektinhalt',
  '/users/:id': 'Konto (Verwaltung), kein Projektinhalt',
  '/einstellungen/:schluessel': 'persönliche Einstellung',
  '/drehplan-versions/:id': 'Version des Drehplans - eine Sicherung, kein Inhalt',
  '/projects/:projectId/drehplan/tagesgrenze/:dayId': 'Board: Tagesgrenze entfernen verschiebt, löscht nichts',
  '/shoot-days/:dayId/scenes/:sceneId': 'Verknüpfung: Szene vom Drehtag nehmen',
  '/scenes/:id/characters/:characterId': 'Verknüpfung: Figur aus der Szene nehmen',
  '/scenes/:id/inventory/:itemId': 'Verknüpfung: Breakdown-Eintrag aus der Szene nehmen',
  '/call-sheets/:id/entries/:entryId': 'Verknüpfung: Person von der Dispo nehmen',
  '/projects/:pid/email/outbox/:id': 'verschickte und geplante Mails sind Belege',
  '/projects/:projectId/creator/youtube': 'Verbindung zu YouTube trennen, kein Inhalt',
  '/projects/:projectId/kalender-abo': 'eigenes Kalender-Abo beenden: ein Zugang, kein Inhalt; zurückgeholt gälte eine Adresse wieder, die beendet sein soll (AU4b)',
  '/companies/:companyId/invoices/:invoiceId': 'Buchhaltung der Firma: Rechnungen werden storniert',
  '/companies/:companyId/invoices/:invoiceId/payments/:paymentId': 'Buchhaltung der Firma: Erfassungsfehler einer Zahlung',
  '/companies/:companyId/quotes/:quoteId': 'Buchhaltung der Firma: Angebotsentwurf',
  '/companies/:companyId/clients/:clientId': 'Firma: Auftraggeber werden archiviert',
  '/companies/:companyId/contacts/:contactId': 'Firma: Adressbuch wird archiviert',
  '/companies/:companyId/rates/:rateId': 'Firma, nicht Projekt',
  '/companies/:companyId/templates/:templateId': 'Firma, nicht Projekt',
  '/companies/:companyId/members/:memberId': 'Zugang zur Firma, kein Inhalt',
}

/**
 * `/api/scenes/42` → `{ tabelle: 'scenes', id: 42 }`, sonst null.
 *
 * Auch unter dem Projekt: `/projects/3/extras/7`. So löschen Komparsen und
 * Fahrzeuge - bis zum 09.11.2026 erkannte der Wächter nur zwei Teile, und ein
 * gelöschter Komparse war weg, obwohl die Tabelle beobachtet wurde
 * (Testbericht SALZWIND).
 */
export function erkenneZiel(pfad: string): { tabelle: string; id: number } | null {
  let teile = pfad.replace(/^\/+/, '').split('/')
  if (teile.length >= 4 && teile[0] === 'projects' && /^\d+$/.test(teile[1])) teile = teile.slice(2)
  // Zweiteilige Namen: `/creator/videos/7`, `/projects/3/email/templates/7`
  if (teile.length === 3 && PFAD_ZU_TABELLE[`${teile[0]}/${teile[1]}`]) teile = [`${teile[0]}/${teile[1]}`, teile[2]]
  // Genau zwei Teile: Entität und Kennung. `/scenes/4/characters/7` ist eine
  // Verknüpfung und gehört nicht in den Papierkorb.
  if (teile.length !== 2) return null
  const tabelle = PFAD_ZU_TABELLE[teile[0]]
  if (!tabelle || !BEOBACHTET[tabelle]) return null
  const id = Number(teile[1])
  if (!Number.isInteger(id) || id <= 0) return null
  return { tabelle, id }
}

export async function papierkorbWaechter(req: Request, res: Response, next: NextFunction) {
  if (req.method !== 'DELETE') return next()
  const ziel = erkenneZiel(req.path)
  if (!ziel) return next()
  // Im gesperrten Drehbuch wird eine Szene nicht gelöscht, sie entfällt
  // (AP A3) - sie gehört dann nicht in den Papierkorb.
  if (ziel.tabelle === 'scenes') {
    const gesperrt = await db.get(
      'SELECT 1 FROM scenes s JOIN project_settings ps ON ps.project_id = s.project_id WHERE s.id = ? AND ps.script_locked_at IS NOT NULL',
      [ziel.id]).catch(() => null)
    if (gesperrt) return next()
  }

  try {
    const pfadProjekt = /^\/projects\/(\d+)\//.exec(req.path)
    const eintrag = await inDenPapierkorb(ziel.tabelle, ziel.id, {
      userId: (req as any).user?.id ?? null,
      projectId: pfadProjekt ? Number(pfadProjekt[1]) : null,
    })
    if (eintrag) {
      // Die App bietet damit "Rückgängig" an (AP D2, client/src/lib/loeschen.tsx)
      papierkorbKoepfe(res, eintrag)
      // Lehnt die Route ab (keine Rechte, 409 mit Rückfrage), ist nichts
      // gelöscht - dann gehört auch nichts in den Papierkorb. Vorher lag dort
      // eine Kopie von etwas, das es noch gab.
      res.on('finish', () => {
        if (res.statusCode >= 300) db.run('DELETE FROM deleted_items WHERE id = ?', [eintrag.id]).catch(() => {})
      })
    }
  } catch (fehler: any) {
    // Der Papierkorb darf kein Löschen verhindern. Wer löschen will, soll
    // löschen können - auch wenn die Sicherung scheitert.
    console.warn('[Papierkorb] konnte nicht sichern:', fehler?.message || fehler)
  }
  return next()
}
