/**
 * Verträge, Einverständnisse und der Jugendarbeitsschutz.
 *
 * Der Ablauf ist derselbe wie bei einer Tagesdisposition: Entwurf aus einer
 * Vorlage, Blatt ansehen, verschicken, Bestätigung einsammeln. Der Unterschied
 * ist, was danach passiert - eine Dispo darf fehlen, ein Vertrag nicht.
 *
 * Bestätigt wird über einen Link, nicht über eine eingescannte Unterschrift.
 * Das ist bewusst: Eine Zustimmung in Textform ist nachweisbar, wenn
 * festgehalten wird, wer wann welchem Text zugestimmt hat - und der Text wird
 * dafür beim Versand eingefroren.
 */
import { Router, Request, Response } from 'express'
import { jugendschutzFelder, type Personenart } from '../lib/jugendschutzFelder'
import crypto from 'crypto'
import { db } from '../db'
import { requireAuth, AuthUser } from '../middleware/auth'
import { requireMember } from '../middleware/projectAuth'
import { logAudit } from './audit'
import { generatePdf } from './pdf'
import { reiheEin, appBasisUrl, versandMoeglich } from '../lib/mailversand'
import { maskiere } from '../lib/mailvorlagen'
import { pdfFontFaces, PDF_SANS } from '../lib/pdfFonts'
import {
  ARTEN, STANDARDVORLAGEN, VERTRAGS_PLATZHALTER,
  platzhalterIn, fehlendeWerte, fuelleVorlage, lesbareLuecken, vermerkText, vertragAlsText, euroText, datumText,
} from '../lib/vertraege'
import {
  pruefeEinsatz, grenzeFuer, alterAm, ANTRAGSUNTERLAGEN, KIND_BIS_ALTER,
} from '../lib/jugendschutz'
import { heuteISO } from '../lib/datum'
import { drehtageBesetzung, drehtageStab } from '../lib/drehtage'
import { ladeDood } from '../lib/dood'
import { personAngaben } from '../lib/person'

const router = Router()

/**
 * Minuten seit Mitternacht als Uhrzeit.
 *
 * Die Dispositionen speichern Zeiten als Ganzzahl - 480 heisst 8 Uhr. Der
 * Jugendarbeitsschutz rechnet mit Uhrzeiten, weil die Grenzen im Gesetz als
 * Uhrzeiten stehen und in jeder Meldung so auftauchen sollen.
 */
function alsUhrzeit(minuten: number): string {
  const m = Math.max(0, Math.round(Number(minuten) || 0))
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

// ─── Vorlagen ────────────────────────────────────────────────────────────────

/**
 * Die Vorlagen eines Projekts: eigene, die der Firma, und die mitgelieferten.
 *
 * Die mitgelieferten stehen nicht in der Datenbank. Sie haben keine Kennung
 * und lassen sich nicht ändern - wer sie anpassen will, legt eine eigene an.
 * So bleibt der Ausgangspunkt erhalten, auch wenn jemand eine Vorlage
 * verunstaltet hat.
 */
router.get('/projects/:projectId/vertragsvorlagen', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const projekt = (await db.get('SELECT company_id FROM projects WHERE id = ?', [projectId])) as any
  const eigene = (await db.all(
    `SELECT * FROM contract_templates
      WHERE project_id = ? OR (company_id IS NOT NULL AND company_id = ?)
      ORDER BY kind ASC, name ASC`,
    [projectId, projekt?.company_id ?? -1]
  )) as any[]

  return res.json({
    data: {
      eigene,
      mitgeliefert: STANDARDVORLAGEN.map((v) => ({ ...v, platzhalter: platzhalterIn(v.body) })),
      arten: ARTEN,
      platzhalter: VERTRAGS_PLATZHALTER,
    },
    error: null,
  })
})

router.post('/projects/:projectId/vertragsvorlagen', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const name = String(req.body?.name || '').trim()
  if (!name) return res.status(400).json({ data: null, error: 'Die Vorlage braucht einen Namen' })
  const art = String(req.body?.kind || 'darsteller')
  if (!ARTEN.some((a) => a.art === art)) {
    return res.status(400).json({ data: null, error: 'Unbekannte Vertragsart' })
  }
  // `fuer_firma` legt die Vorlage auf Firmenebene ab - dann steht sie allen
  // Projekten der Firma zur Verfuegung. Das ist der Normalfall: Wer einmal
  // einen Vertrag hat pruefen lassen, will ihn nicht je Projekt neu anlegen.
  const projekt = (await db.get('SELECT company_id FROM projects WHERE id = ?', [projectId])) as any
  const fuerFirma = req.body?.fuer_firma === true && projekt?.company_id

  const zeile = await db.run(
    `INSERT INTO contract_templates (company_id, project_id, kind, name, body, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      fuerFirma ? projekt.company_id : null,
      fuerFirma ? null : projectId,
      art, name, String(req.body?.body || ''),
      (req as any).user?.id ?? null,
    ]
  )
  return res.json({ data: await db.get('SELECT * FROM contract_templates WHERE id = ?', [zeile.id]), error: null })
})

router.put('/projects/:projectId/vertragsvorlagen/:id', requireAuth, requireMember, async (req: Request, res: Response) => {
  // Das UPDATE geht über die Kennung der Vorlage. Ohne diese Prüfung ließ sich
  // die Vorlage eines fremden Projekts oder einer fremden Firma umschreiben.
  const projektId = Number(req.params.projectId)
  const vorlage = await db.get(
    `SELECT id FROM contract_templates
      WHERE id = ? AND (project_id = ? OR company_id = (SELECT company_id FROM projects WHERE id = ?))`,
    [Number(req.params.id), projektId, projektId]
  )
  if (!vorlage) return res.status(404).json({ data: null, error: 'Vorlage nicht gefunden' })

  const felder: string[] = []
  const werte: any[] = []
  if ('name' in req.body) { felder.push('name = ?'); werte.push(String(req.body.name || '')) }
  if ('body' in req.body) { felder.push('body = ?'); werte.push(String(req.body.body || '')) }
  if ('kind' in req.body) {
    const art = String(req.body.kind || 'darsteller')
    if (!ARTEN.some((a) => a.art === art)) {
      return res.status(400).json({ data: null, error: 'Unbekannte Vertragsart' })
    }
    felder.push('kind = ?'); werte.push(art)
  }
  if (felder.length === 0) return res.status(400).json({ data: null, error: 'Keine Angabe zum Ändern' })

  const zeile = await db.run(
    `UPDATE contract_templates SET ${felder.join(', ')}, updated_at = NOW() WHERE id = ?`,
    [...werte, Number(req.params.id)]
  )
  if (zeile.changes === 0) return res.status(404).json({ data: null, error: 'Vorlage nicht gefunden' })
  return res.json({ data: await db.get('SELECT * FROM contract_templates WHERE id = ?', [Number(req.params.id)]), error: null })
})

router.delete('/projects/:projectId/vertragsvorlagen/:id', requireAuth, requireMember, async (req: Request, res: Response) => {
  // Nur Vorlagen dieses Projekts oder seiner Firma: sonst löschte eine fremde
  // Kennung die Vorlage eines fremden Projekts oder einer fremden Firma
  const projektId = Number(req.params.projectId)
  const zeile = await db.run(
    `DELETE FROM contract_templates
      WHERE id = ? AND (project_id = ? OR company_id = (SELECT company_id FROM projects WHERE id = ?))`,
    [Number(req.params.id), projektId, projektId]
  )
  if (zeile.changes === 0) return res.status(404).json({ data: null, error: 'Vorlage nicht gefunden' })
  return res.json({ data: { geloescht: true }, error: null })
})

// ─── Werte einer Person ──────────────────────────────────────────────────────

/** Was über eine Person im Projekt bekannt ist - für die Platzhalter. */
async function werteFuer(projectId: number, art: string, personId: number) {
  const projekt = (await db.get(
    `SELECT p.*, c.name AS firma_name, c.legal_name AS firma_firmierung FROM projects p
       LEFT JOIN companies c ON p.company_id = c.id WHERE p.id = ?`,
    [projectId]
  )) as any

  let person: any = null
  if (art === 'cast') {
    person = (await db.get(
      `SELECT c.*, c.actor_name AS name, ch.name AS rolle
         FROM "cast" c LEFT JOIN characters ch ON c.character_id = ch.id
        WHERE c.id = ? AND c.project_id = ?`,
      [personId, projectId]
    )) as any
  } else if (art === 'crew') {
    person = (await db.get(
      "SELECT *, role AS rolle FROM crew WHERE id = ? AND project_id = ?", [personId, projectId]
    )) as any
  } else if (art === 'extra') {
    person = (await db.get(
      "SELECT *, tariff_group AS rolle FROM extras WHERE id = ? AND project_id = ?", [personId, projectId]
    )) as any
  }
  if (!person) return null

  // Drehtage und Zeitraum dieser Person, nicht des Projekts: Wer an drei von
  // zwanzig Tagen dabei ist, soll drei im Vertrag stehen haben. Gezählt wie
  // in Kalkulation und DOOD (lib/drehtage.ts) - Drehplan und Dispo. Vorher
  // nur aus Dispositionen: Gemessen im Testbericht SALZWIND (09.11.2026)
  // stand die Hauptdarstellerin an 14 Tagen im Drehplan, aber in keiner
  // Dispo - im Vertrag "im Zeitraum ." und "insgesamt .".
  const tagIds = art === 'cast'
    ? [...((await drehtageBesetzung(db, projectId)).get(personId) ?? [])]
    : art === 'crew'
      ? [...((await drehtageStab(db, projectId)).get(personId) ?? [])]
      : ((await db.all(
          `SELECT DISTINCT cs.shoot_day_id AS id FROM call_sheet_entries cse
             JOIN call_sheets cs ON cse.call_sheet_id = cs.id
            WHERE cse.person_type = ? AND cse.person_id = ?`,
          [art, personId]
        )) as any[]).map((z) => Number(z.id))
  const tage = tagIds.length === 0 ? [] : (await db.all(
    `SELECT DISTINCT date FROM shoot_days
      WHERE project_id = ? AND id = ANY(?::int[]) AND date <> ''
      ORDER BY date ASC`,
    [projectId, tagIds]
  )) as any[]

  // Drehorte wie die Drehtage: aus den Dispositionen dieser Person - die
  // Motive ihrer Szenen und der Drehort ihrer Tage. Vorher standen die ersten
  // acht Motive des Projekts im Vertrag, auch die, an denen sie nie dreht.
  // Ohne Dispo noch das ganze Projekt, wie bisher: Ein Vertrag entsteht oft
  // vor dem Drehplan.
  const eigeneMotive = (await db.all(
    `SELECT l.name FROM call_sheet_entries cse
       JOIN call_sheets cs ON cse.call_sheet_id = cs.id
       JOIN shoot_day_scenes sds ON sds.shoot_day_id = cs.shoot_day_id
       JOIN scenes s ON s.id = sds.scene_id
       JOIN locations l ON l.id = s.location_id
      WHERE cse.person_type = ? AND cse.person_id = ? AND l.project_id = ?
     UNION
     SELECT l.name FROM call_sheet_entries cse
       JOIN call_sheets cs ON cse.call_sheet_id = cs.id
       JOIN locations l ON l.id = cs.location_id
      WHERE cse.person_type = ? AND cse.person_id = ? AND l.project_id = ?
     ORDER BY name ASC LIMIT 8`,
    [art, personId, projectId, art, personId, projectId]
  )) as any[]
  const motive = eigeneMotive.length > 0 ? eigeneMotive : (await db.all(
    'SELECT name FROM locations WHERE project_id = ? ORDER BY name ASC LIMIT 8', [projectId]
  )) as any[]

  // Haltetage wie im DOOD (lib/dood.ts). Nur die Besetzung hält; für Stab
  // und Komparserie steht 0 da, nicht eine Lücke.
  const haltetage = art === 'cast'
    ? (await ladeDood(db, projectId)).cast.find((c) => c.id === personId)?.total_hold_days ?? 0
    : 0
  const agentur = (await personAngaben(art, personId))?.agentur
  const gageCents = Number(person.fee_per_day ?? 0)
  const anzahl = tage.length
  const zeitraum = anzahl === 0
    ? ''
    : anzahl === 1
      ? datumText(tage[0].date)
      : `${datumText(tage[0].date)} bis ${datumText(tage[anzahl - 1].date)}`

  return {
    person,
    werte: {
      name: String(person.name || ''),
      rolle: String(person.rolle || ''),
      projekt: String(projekt?.title || ''),
      // Im Vertrag steht die Firmierung ("Nordlicht Filmproduktion GmbH"),
      // nicht der Kurzname der Firma - der ist kein Vertragspartner.
      produktion: String(projekt?.firma_firmierung || projekt?.production_company || projekt?.firma_name || ''),
      drehzeitraum: zeitraum,
      drehtage: anzahl > 0 ? String(anzahl) : '',
      gage: gageCents > 0 ? euroText(gageCents) : '',
      gage_gesamt: gageCents > 0 && anzahl > 0 ? euroText(gageCents * anzahl) : '',
      haltetage: String(haltetage),
      agentur: agentur?.name ?? '',
      agentur_kontakt: agentur ? [agentur.kontakt, agentur.email, agentur.telefon].filter(Boolean).join(', ') : '',
      drehorte: motive.map((m) => m.name).filter(Boolean).join(', '),
      geburtsdatum: person.birthdate ? datumText(person.birthdate) : '',
      erziehungsberechtigt: String(person.guardian_name || ''),
      datum: datumText(heuteISO()),
    } as Record<string, string>,
  }
}

/** Vorschau: der gefüllte Text und was darin noch fehlt. */
router.post('/projects/:projectId/vertraege/vorschau', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const daten = await werteFuer(projectId, String(req.body?.person_type || 'cast'), Number(req.body?.person_id))
  if (!daten) return res.status(404).json({ data: null, error: 'Person nicht gefunden' })

  const body = String(req.body?.body || '')
  return res.json({
    data: {
      text: fuelleVorlage(body, daten.werte),
      werte: daten.werte,
      fehlt: fehlendeWerte(body, daten.werte),
    },
    error: null,
  })
})

// ─── Verträge ────────────────────────────────────────────────────────────────

/** Die beim Füllen gemerkten Lücken; alte Verträge haben keine Liste. */
function fehltAus(vertrag: { missing?: unknown }): string[] {
  try {
    const liste = JSON.parse(String(vertrag.missing ?? '[]'))
    return Array.isArray(liste) ? liste.map(String) : []
  } catch {
    return []
  }
}

/**
 * Die Übersicht: wer hat was, und wem fehlt noch etwas.
 *
 * Nach Person sortiert, nicht nach Vertrag - die Frage am Set lautet "wer
 * fehlt noch", nicht "welche Verträge gibt es".
 */
router.get('/projects/:projectId/vertraege', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const [vertraege, besetzung, stab, komparsen, scans] = await Promise.all([
    db.all('SELECT * FROM contracts WHERE project_id = ? ORDER BY created_at DESC', [projectId]) as Promise<any[]>,
    db.all('SELECT id, actor_name AS name, birthdate FROM "cast" WHERE project_id = ? ORDER BY actor_name', [projectId]) as Promise<any[]>,
    db.all('SELECT id, name, birthdate FROM crew WHERE project_id = ? ORDER BY name', [projectId]) as Promise<any[]>,
    // Für eine Gruppe gibt es keinen Vertrag (AP C1)
    db.all('SELECT id, name, birthdate FROM extras WHERE project_id = ? AND NOT is_group ORDER BY name', [projectId]) as Promise<any[]>,
    // Unterschriebene Exemplare aus der Ablage (AP A5): das neueste je Vertrag
    db.all(
      `SELECT DISTINCT ON (entity_id) entity_id, id, filename, created_at FROM project_files
        WHERE project_id = ? AND entity_type = 'contract' AND kind = 'vertrag' AND deleted_at IS NULL
        ORDER BY entity_id, created_at DESC`, [projectId]) as Promise<any[]>,
  ])
  const scanJeVertrag = new Map(scans.map((d) => [Number(d.entity_id), d]))
  // Der Link zur Bestätigung - jederzeit kopierbar, nicht nur in der Meldung
  // nach dem Senden (AP A5). Die Route liegt in NUR_PRODUKTION, Regie und
  // Nur-lesen sehen die Liste gar nicht.
  const basis = appBasisUrl()

  const jePerson = new Map<string, any[]>()
  for (const v of vertraege) {
    const schluessel = `${v.person_type}:${v.person_id}`
    const liste = jePerson.get(schluessel)
    if (liste) liste.push(v)
    else jePerson.set(schluessel, [v])
  }

  const heute = heuteISO()
  const zeilen = [
    ...besetzung.map((p) => ({ art: 'cast', ...p })),
    ...stab.map((p) => ({ art: 'crew', ...p })),
    ...komparsen.map((p) => ({ art: 'extra', ...p })),
  ].map((p) => {
    const eigene = jePerson.get(`${p.art}:${p.id}`) ?? []
    const alter = p.birthdate ? alterAm(String(p.birthdate).slice(0, 10), heute) : null
    return {
      person_type: p.art,
      person_id: p.id,
      name: p.name,
      birthdate: p.birthdate,
      alter,
      minderjaehrig: alter !== null && alter < 18,
      kind: alter !== null && alter < KIND_BIS_ALTER,
      vertraege: eigene.map((v) => ({
        id: v.id, kind: v.kind, title: v.title, status: v.status,
        sent_at: v.sent_at, confirmed_at: v.confirmed_at, confirmed_name: v.confirmed_name,
        fehlt: lesbareLuecken(fehltAus(v)),
        neu_fuellbar: v.status === 'entwurf' && !!v.template_body,
        link: v.token ? `${basis}/vertrag/${v.token}` : null,
        unterschrieben: scanJeVertrag.has(Number(v.id))
          ? { datei_id: scanJeVertrag.get(Number(v.id)).id, dateiname: scanJeVertrag.get(Number(v.id)).filename, am: scanJeVertrag.get(Number(v.id)).created_at }
          : null,
      })),
      bestaetigt: eigene.filter((v) => v.status === 'bestaetigt').length,
      offen: eigene.filter((v) => v.status === 'versendet').length,
    }
  })

  return res.json({
    data: {
      personen: zeilen,
      summe: {
        personen: zeilen.length,
        ohne_vertrag: zeilen.filter((z) => z.vertraege.length === 0).length,
        offen: zeilen.reduce((s, z) => s + z.offen, 0),
        bestaetigt: zeilen.reduce((s, z) => s + z.bestaetigt, 0),
        minderjaehrig: zeilen.filter((z) => z.minderjaehrig).length,
      },
    },
    error: null,
  })
})

router.post('/projects/:projectId/vertraege', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const art = String(req.body?.person_type || 'cast')
  const personId = Number(req.body?.person_id)
  const daten = await werteFuer(projectId, art, personId)
  if (!daten) return res.status(404).json({ data: null, error: 'Person nicht gefunden' })
  if (art === 'extra' && daten.person.is_group === true) return res.status(400).json({ data: null, error: 'Für eine Gruppe gibt es keinen Vertrag - Verträge schließt jede Person einzeln' })

  const text = String(req.body?.body || '')
  if (!text.trim()) return res.status(400).json({ data: null, error: 'Ohne Text kein Vertrag' })
  // Die Seite schickt den schon gefüllten Text (body) und dazu die Vorlage mit
  // ihren Platzhaltern (vorlage). Im gefüllten Text ist eine Lücke nur noch
  // eine leere Stelle - erkennen lässt sie sich nur an der Vorlage. Gemessen
  // am 14.11.2026: Ohne die Vorlage blieb die Liste der Lücken in der echten
  // Oberfläche immer leer.
  const vorlage = String(req.body?.vorlage ?? text)

  // Nur eine Vorlage dieses Projekts oder seiner Firma
  if (req.body?.template_id) {
    const eigeneVorlage = await db.get(
      `SELECT id FROM contract_templates
        WHERE id = ? AND (project_id = ? OR company_id = (SELECT company_id FROM projects WHERE id = ?))`,
      [Number(req.body.template_id), projectId, projectId]
    )
    if (!eigeneVorlage) return res.status(404).json({ data: null, error: 'Vorlage nicht gefunden' })
  }

  // Was beim Füllen fehlt, bleibt am Vertrag stehen (AP A4). Vorher war eine
  // Lücke ab hier nur noch ein halber Satz, den niemand mehr als Platzhalter
  // erkannte - und Senden prüfte nichts.
  const fehlt = fehlendeWerte(vorlage, daten.werte)
  const zeile = await db.run(
    `INSERT INTO contracts
       (project_id, template_id, person_type, person_id, kind, title, body, status, fee_cents, created_by,
        template_body, missing)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'entwurf', ?, ?, ?, ?)`,
    [
      projectId,
      req.body?.template_id ? Number(req.body.template_id) : null,
      art, personId,
      String(req.body?.kind || 'darsteller'),
      String(req.body?.title || '').slice(0, 200) || `Vertrag ${daten.werte.name}`,
      fuelleVorlage(text, daten.werte),
      Number(daten.person.fee_per_day ?? 0),
      (req as any).user?.id ?? null,
      // Neu füllen geht nur mit einer Vorlage, die noch Platzhalter hat
      platzhalterIn(vorlage).length > 0 ? vorlage : '',
      JSON.stringify(fehlt),
    ]
  )
  const neu = await db.get('SELECT * FROM contracts WHERE id = ?', [zeile.id]) as any
  return res.json({ data: { ...neu, fehlt, fehlt_namen: lesbareLuecken(fehlt) }, error: null })
})

/**
 * Einen Entwurf mit den heutigen Daten neu füllen (AP A4) - nach dem
 * Nachtragen einer Gage oder eines Drehtags. Nur, solange er nicht verschickt
 * ist, und nur, wenn die Vorlage am Vertrag steht (Verträge von vor dem
 * 14.11.2026 haben keine).
 */
router.post('/projects/:projectId/vertraege/:id/neu-fuellen', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const vertrag = (await db.get('SELECT * FROM contracts WHERE id = ? AND project_id = ?', [Number(req.params.id), projectId])) as any
  if (!vertrag) return res.status(404).json({ data: null, error: 'Vertrag nicht gefunden' })
  if (vertrag.status !== 'entwurf') return res.status(400).json({ data: null, error: 'Nur ein Entwurf lässt sich neu füllen' })
  if (!vertrag.template_body) {
    return res.status(400).json({ data: null, error: 'Dieser Vertrag wurde ohne gespeicherte Vorlage angelegt und lässt sich nicht neu füllen' })
  }
  const daten = await werteFuer(projectId, vertrag.person_type, Number(vertrag.person_id))
  if (!daten) return res.status(404).json({ data: null, error: 'Person nicht gefunden' })
  const fehlt = fehlendeWerte(vertrag.template_body, daten.werte)
  await db.run(
    'UPDATE contracts SET body = ?, missing = ?, fee_cents = ?, updated_at = NOW() WHERE id = ?',
    [fuelleVorlage(vertrag.template_body, daten.werte), JSON.stringify(fehlt), Number(daten.person.fee_per_day ?? 0), vertrag.id]
  )
  const neu = await db.get('SELECT * FROM contracts WHERE id = ?', [vertrag.id]) as any
  return res.json({ data: { ...neu, fehlt, fehlt_namen: lesbareLuecken(fehlt) }, error: null })
})

/** Der gefüllte Text ohne Auszeichnung, zum Kopieren (AP A5). */
router.get('/projects/:projectId/vertraege/:id/text', requireAuth, requireMember, async (req: Request, res: Response) => {
  const vertrag = (await db.get('SELECT title, body FROM contracts WHERE id = ? AND project_id = ?', [
    Number(req.params.id), Number(req.params.projectId),
  ])) as any
  if (!vertrag) return res.status(404).json({ data: null, error: 'Vertrag nicht gefunden' })
  return res.json({ data: { titel: vertrag.title, text: vertragAlsText(vertrag.body) }, error: null })
})

router.get('/projects/:projectId/vertraege/:id', requireAuth, requireMember, async (req: Request, res: Response) => {
  const vertrag = await db.get('SELECT * FROM contracts WHERE id = ? AND project_id = ?', [
    Number(req.params.id), Number(req.params.projectId),
  ])
  if (!vertrag) return res.status(404).json({ data: null, error: 'Vertrag nicht gefunden' })
  return res.json({ data: vertrag, error: null })
})

router.put('/projects/:projectId/vertraege/:id', requireAuth, requireMember, async (req: Request, res: Response) => {
  const vertrag = (await db.get('SELECT status FROM contracts WHERE id = ? AND project_id = ?', [
    Number(req.params.id), Number(req.params.projectId),
  ])) as any
  if (!vertrag) return res.status(404).json({ data: null, error: 'Vertrag nicht gefunden' })
  // Ein verschickter Vertrag wird nicht mehr geaendert. Sonst stuende in der
  // Datenbank ein anderer Text als der, dem zugestimmt wurde.
  if (vertrag.status !== 'entwurf') {
    return res.status(400).json({
      data: null,
      error: 'Ein verschickter Vertrag wird nicht geändert. Für eine neue Fassung einen neuen anlegen.',
    })
  }
  const felder: string[] = []
  const werte: any[] = []
  if ('title' in req.body) { felder.push('title = ?'); werte.push(String(req.body.title || '')) }
  if ('body' in req.body) { felder.push('body = ?'); werte.push(String(req.body.body || '')) }
  if ('notes' in req.body) { felder.push('notes = ?'); werte.push(String(req.body.notes || '')) }
  if (felder.length === 0) return res.status(400).json({ data: null, error: 'Keine Angabe zum Ändern' })

  await db.run(
    `UPDATE contracts SET ${felder.join(', ')}, updated_at = NOW() WHERE id = ?`,
    [...werte, Number(req.params.id)]
  )
  return res.json({ data: await db.get('SELECT * FROM contracts WHERE id = ?', [Number(req.params.id)]), error: null })
})

router.delete('/projects/:projectId/vertraege/:id', requireAuth, requireMember, async (req: Request, res: Response) => {
  const zeile = await db.run(
    "DELETE FROM contracts WHERE id = ? AND project_id = ? AND status = 'entwurf'",
    [Number(req.params.id), Number(req.params.projectId)]
  )
  if (zeile.changes === 0) {
    return res.status(400).json({ data: null, error: 'Nur Entwürfe lassen sich löschen' })
  }
  return res.json({ data: { geloescht: true }, error: null })
})

/** Das Blatt - das, was unterschrieben wird. */
/** Die Punkte einer Liste: Folgezeilen gehören zum Punkt davor. */
export function listenpunkte(block: string): string[] {
  const punkte: string[] = []
  for (const zeile of block.split('\n')) {
    const t = zeile.trim()
    if (!t) continue
    if (/^(\d+\.|-)\s/.test(t) || punkte.length === 0) punkte.push(t.replace(/^(\d+\.|-)\s*/, ''))
    else punkte[punkte.length - 1] += ' ' + t
  }
  return punkte
}

export function renderVertrag(titel: string, text: string, projekt: string, vermerk = ''): string {
  const esc = (w: any) => String(w ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

  // Der Text kommt in einer sehr einfachen Auszeichnung: # Ueberschrift,
  // ## Zwischenueberschrift, **fett**, Leerzeile trennt Absaetze. Mehr braucht
  // ein Vertrag nicht, und mehr liesse sich nicht sicher darstellen.
  const html = esc(text)
    .split(/\n{2,}/)
    .map((absatz) => {
      const z = absatz.trim()
      // Eine Ueberschrift ist die erste Zeile, nicht der ganze Block: In den
      // Vorlagen folgt der Absatz direkt darunter, ohne Leerzeile.
      if (z.startsWith('## ') || z.startsWith('# ')) {
        const umbruch = z.indexOf('\n')
        const kopf = (umbruch === -1 ? z : z.slice(0, umbruch)).trim()
        const rest = umbruch === -1 ? '' : z.slice(umbruch + 1).trim()
        const stufe = kopf.startsWith('## ') ? 2 : 1
        const titel = kopf.slice(stufe === 2 ? 3 : 2)
        return `<h${stufe}>${titel}</h${stufe}>` + (rest ? `<p>${rest.replace(/\n/g, '<br>')}</p>` : '')
      }
      if (/^\d+\.\s/.test(z) || z.startsWith('- ')) {
        // Ein Punkt geht über mehrere Zeilen; nur eine Zeile mit "1." oder "-"
        // beginnt einen neuen. Vorher wurde jede Zeile ein Punkt - im
        // Kindervertrag stand "1. 2. 3." mitten im Satz (Testbericht SALZWIND).
        // Steht jeder Punkt in einem eigenen Absatz, zählt `start` weiter.
        const li = listenpunkte(z).map((p) => `<li>${p}</li>`).join('')
        if (z.startsWith('- ')) return `<ul>${li}</ul>`
        const start = parseInt(z, 10)
        return `<ol${start > 1 ? ` start="${start}"` : ''}>${li}</ol>`
      }
      return `<p>${z.replace(/\n/g, '<br>')}</p>`
    })
    .join('\n')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')

  return `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><title>${esc(titel)}</title>
<style>
${pdfFontFaces()}
  @page { size: A4; margin: 0; }
  body { margin: 0; font-family: ${PDF_SANS}; font-size: 10.5pt; color: #111; line-height: 1.55; }
  .blatt { width: 210mm; min-height: 297mm; padding: 20mm 22mm 24mm 25mm; position: relative; }
  h1 { font-size: 16pt; margin: 0 0 6mm; letter-spacing: -0.01em; }
  h2 { font-size: 11.5pt; margin: 6mm 0 2mm; }
  p { margin: 0 0 3mm; }
  ol, ul { margin: 0 0 3mm; padding-left: 6mm; }
  li { margin-bottom: 1.5mm; }
  .unterschrift { margin-top: 14mm; display: flex; gap: 14mm; }
  .unterschrift div { flex: 1; border-top: 0.4pt solid #333; padding-top: 1.5mm;
    font-size: 8.5pt; color: #555; }
  .vermerk { margin-top: 10mm; padding: 2.5mm 3.5mm; border: 0.4pt solid #999; font-size: 9pt; }
  .fuss { position: absolute; bottom: 12mm; left: 25mm; right: 22mm; font-size: 7.5pt;
    color: #777; border-top: 0.3pt solid #ddd; padding-top: 2mm; }
</style></head>
<body><div class="blatt">
${html}
${vermerk ? `<p class="vermerk">${esc(vermerk)}</p>` : ''}
<div class="unterschrift">
  <div>Ort, Datum und Unterschrift Produktion</div>
  <div>Ort, Datum und Unterschrift</div>
</div>
<div class="fuss">${esc(titel)} · ${esc(projekt)}</div>
</div></body></html>`
}

/**
 * Das Blatt eines Vertrags samt Vermerk, wer wann über den Link bestätigt
 * oder abgelehnt hat (AP A5). Für das PDF der Produktion und das über den Link.
 */
export async function vertragsBlatt(id: number): Promise<string | null> {
  const vertrag = (await db.get('SELECT * FROM contracts WHERE id = ?', [id])) as any
  if (!vertrag) return null
  const projekt = (await db.get('SELECT title FROM projects WHERE id = ?', [vertrag.project_id])) as any
  return renderVertrag(vertrag.title, vertrag.body, projekt?.title || '', vermerkText(vertrag))
}

router.get('/projects/:projectId/vertraege/:id/pdf', requireAuth, requireMember, async (req: Request, res: Response) => {
  const vertrag = (await db.get('SELECT id FROM contracts WHERE id = ? AND project_id = ?', [
    Number(req.params.id), Number(req.params.projectId),
  ])) as any
  if (!vertrag) return res.status(404).json({ data: null, error: 'Vertrag nicht gefunden' })
  const pdf = await generatePdf((await vertragsBlatt(Number(vertrag.id)))!)
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `inline; filename="vertrag-${vertrag.id}.pdf"`)
  return res.send(pdf)
})

/**
 * Den Vertrag verschicken.
 *
 * Ab hier ist der Text eingefroren. Die Mail geht über dieselbe Warteschlange
 * wie jede andere, mit dem Blatt im Anhang und einem Link zum Bestätigen.
 */
router.post('/projects/:projectId/vertraege/:id/senden', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const vertrag = (await db.get('SELECT * FROM contracts WHERE id = ? AND project_id = ?', [
    Number(req.params.id), projectId,
  ])) as any
  if (!vertrag) return res.status(404).json({ data: null, error: 'Vertrag nicht gefunden' })
  if (vertrag.status === 'bestaetigt') {
    return res.status(400).json({ data: null, error: 'Dieser Vertrag ist bereits bestätigt' })
  }
  if (vertrag.status === 'zurueckgezogen') {
    return res.status(400).json({ data: null, error: 'Dieser Vertrag ist zurückgezogen. Für einen neuen Versand einen neuen anlegen.' })
  }

  // Ein Vertrag mit Lücken geht nicht still hinaus (AP A4). Wer trotzdem
  // senden will, sagt es ausdrücklich, und das Protokoll hält es fest.
  const luecken = fehltAus(vertrag)
  const trotzdem = req.body?.trotzdem === true
  if (luecken.length > 0 && !trotzdem) {
    return res.status(409).json({
      data: { fehlt: luecken, fehlt_namen: lesbareLuecken(luecken) },
      error: `Im Vertrag fehlen noch Angaben: ${lesbareLuecken(luecken).join(', ')}. Ergänzen und "Neu füllen" oder ausdrücklich trotzdem senden.`,
    })
  }

  const daten = await werteFuer(projectId, vertrag.person_type, vertrag.person_id)
  if (!daten) return res.status(404).json({ data: null, error: 'Person nicht gefunden' })

  // Bei einem Kind geht der Vertrag an die erziehungsberechtigte Person, nicht
  // an das Kind. Das ist keine Feinheit: Ein Siebenjähriger kann nicht
  // zustimmen.
  const alter = daten.person.birthdate
    ? alterAm(String(daten.person.birthdate).slice(0, 10), heuteISO())
    : null
  const anKind = alter !== null && alter < 18
  const empfaengerAdresse = anKind
    ? String(daten.person.guardian_email || '').trim()
    : String(daten.person.email || '').trim()
  const empfaengerName = anKind
    ? String(daten.person.guardian_name || '') || 'Erziehungsberechtigte'
    : String(daten.person.name || '')

  if (!empfaengerAdresse) {
    return res.status(400).json({
      data: null,
      error: anKind
        ? 'Für dieses Kind ist keine Mailadresse der Erziehungsberechtigten hinterlegt'
        : 'Für diese Person ist keine Mailadresse hinterlegt',
    })
  }

  const token = vertrag.token || crypto.randomBytes(24).toString('hex')
  const link = `${appBasisUrl()}/vertrag/${token}`
  const projekt = (await db.get('SELECT title FROM projects WHERE id = ?', [projectId])) as any
  const pdf = await generatePdf(renderVertrag(vertrag.title, vertrag.body, projekt?.title || ''))

  const eingereiht = await reiheEin({
    projectId,
    betreff: `${vertrag.title} - ${projekt?.title || 'Produktion'}`,
    // Namen und Titel entschaerft - siehe abnahme.ts und agenturen.ts.
    html: `<p>Guten Tag ${maskiere(String(empfaengerName ?? ''))},</p>
<p>anbei ${anKind ? `der Vertrag für ${maskiere(String(daten.werte.name ?? ''))}` : 'Ihr Vertrag'} zur Produktion
"${maskiere(String(projekt?.title || ''))}". Das Blatt liegt dieser Mail bei.</p>
<p>Über den folgenden Link können Sie den Text lesen und Ihre Zustimmung erklären:<br>
<a href="${link}">${link}</a></p>
<p>Bei Fragen antworten Sie einfach auf diese Mail.</p>`,
    empfaenger: [{ email: empfaengerAdresse, name: empfaengerName }],
    anlass: 'vertrag',
    bezugId: vertrag.id,
    erstelltVon: (req as any).user?.id ?? null,
    anhang: { dateiname: `${vertrag.title.replace(/[^\wäöüÄÖÜß -]/g, '')}.pdf`, inhalt: pdf },
  })

  // Der Postausgang verwirft ungültige Adressen. Gemessen am 25.10.2026: An
  // "kaputt" stand der Vertrag danach auf "versendet", im Postausgang lag nichts.
  if (!eingereiht[0]) {
    return res.status(400).json({ data: null, error: 'Die E-Mail-Adresse ist nicht gültig' })
  }

  await db.run(
    "UPDATE contracts SET status = 'versendet', token = ?, sent_at = NOW(), updated_at = NOW() WHERE id = ?",
    [token, vertrag.id]
  )
  logAudit(projectId, (req as any).user as AuthUser, 'vertrag versendet', 'contracts', vertrag.id,
    null, { titel: vertrag.title, an: empfaengerAdresse, ...(luecken.length > 0 ? { trotz_luecken: luecken } : {}) })

  return res.json({
    data: { status: 'versendet', an: empfaengerAdresse, mail_id: eingereiht[0].id, link, mailserver: versandMoeglich() },
    error: null,
  })
})

/**
 * Einen verschickten Vertrag zurückziehen - falsche Adresse, oder eine neue
 * Fassung ersetzt ihn. Ohne das bliebe der alte Text für immer bestätigbar.
 *
 * Endgültig: Der Token wird gelöscht. Ein bestätigter Vertrag bleibt, wie er
 * ist - die Zustimmung ist der Nachweis.
 */
router.post('/projects/:projectId/vertraege/:id/zurueckziehen', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const id = Number(req.params.id)
  const zeile = await db.run(
    `UPDATE contracts SET status = 'zurueckgezogen', token = NULL, updated_at = NOW()
      WHERE id = ? AND project_id = ? AND status IN ('versendet', 'abgelehnt')`,
    [id, projectId]
  )
  if (zeile.changes === 0) {
    return res.status(400).json({ data: null, error: 'Zurückziehen geht nur bei verschickten, noch nicht bestätigten Verträgen' })
  }
  logAudit(projectId, (req as any).user as AuthUser, 'vertrag zurückgezogen', 'contracts', id, null, null)
  return res.json({ data: { status: 'zurueckgezogen' }, error: null })
})

// ─── Der öffentliche Teil ────────────────────────────────────────────────────

/**
 * Den Vertrag über den Link ansehen - ohne Anmeldung.
 *
 * Gibt nur heraus, was die Person ohnehin kennt: ihren eigenen Vertrag. Kein
 * Hinweis darauf, wer sonst noch mitwirkt.
 */
router.get('/vertrag/:token', async (req: Request, res: Response) => {
  const vertrag = (await db.get('SELECT * FROM contracts WHERE token = ?', [String(req.params.token)])) as any
  if (!vertrag) return res.status(404).json({ data: null, error: 'Dieser Link gilt nicht mehr' })
  const projekt = (await db.get('SELECT title FROM projects WHERE id = ?', [vertrag.project_id])) as any
  return res.json({
    data: {
      titel: vertrag.title,
      text: vertrag.body,
      projekt: projekt?.title || '',
      status: vertrag.status,
      bestaetigt_am: vertrag.confirmed_at,
      bestaetigt_von: vertrag.confirmed_name,
      abgelehnt_am: vertrag.declined_at,
    },
    error: null,
  })
})

/** Das Blatt über den Link - ebenfalls ohne Anmeldung. */
router.get('/vertrag/:token/pdf', async (req: Request, res: Response) => {
  const vertrag = (await db.get('SELECT id FROM contracts WHERE token = ?', [String(req.params.token)])) as any
  if (!vertrag) return res.status(404).json({ data: null, error: 'Dieser Link gilt nicht mehr' })
  const pdf = await generatePdf((await vertragsBlatt(Number(vertrag.id)))!)
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `inline; filename="vertrag.pdf"`)
  return res.send(pdf)
})

/**
 * Zustimmen.
 *
 * Festgehalten wird, wer wann zugestimmt hat. Der Text liegt daneben und wird
 * nicht mehr angefasst - zusammen ergibt das den Nachweis.
 */
router.post('/vertrag/:token/bestaetigen', async (req: Request, res: Response) => {
  const vertrag = (await db.get('SELECT * FROM contracts WHERE token = ?', [String(req.params.token)])) as any
  if (!vertrag) return res.status(404).json({ data: null, error: 'Dieser Link gilt nicht mehr' })
  if (vertrag.status === 'bestaetigt') {
    return res.json({ data: { status: 'bestaetigt', am: vertrag.confirmed_at }, error: null })
  }
  const name = String(req.body?.name || '').trim()
  if (!name) {
    return res.status(400).json({ data: null, error: 'Bitte den Namen eintragen, der zustimmt' })
  }
  await db.run(
    "UPDATE contracts SET status = 'bestaetigt', confirmed_at = NOW(), confirmed_name = ?, updated_at = NOW() WHERE id = ?",
    [name.slice(0, 200), vertrag.id]
  )
  logAudit(vertrag.project_id, undefined, 'vertrag bestätigt', 'contracts', vertrag.id,
    null, { titel: vertrag.title, von: name.slice(0, 200) })
  return res.json({ data: { status: 'bestaetigt' }, error: null })
})

router.post('/vertrag/:token/ablehnen', async (req: Request, res: Response) => {
  const vertrag = (await db.get('SELECT * FROM contracts WHERE token = ?', [String(req.params.token)])) as any
  if (!vertrag) return res.status(404).json({ data: null, error: 'Dieser Link gilt nicht mehr' })
  if (vertrag.status === 'bestaetigt') {
    return res.status(400).json({ data: null, error: 'Dieser Vertrag wurde bereits bestätigt' })
  }
  await db.run(
    "UPDATE contracts SET status = 'abgelehnt', declined_at = NOW(), decline_reason = ?, updated_at = NOW() WHERE id = ?",
    [String(req.body?.reason || '').slice(0, 500), vertrag.id]
  )
  logAudit(vertrag.project_id, undefined, 'vertrag abgelehnt', 'contracts', vertrag.id, null,
    { titel: vertrag.title, grund: String(req.body?.reason || '').slice(0, 200) })
  return res.json({ data: { status: 'abgelehnt' }, error: null })
})

// ─── Jugendarbeitsschutz ─────────────────────────────────────────────────────

/**
 * Die Prüfung über alle Drehtage: Wer ist minderjährig, und passt der Einsatz?
 *
 * Geprüft wird gegen die Zeiten der Tagesdisposition. Steht dort nichts, sagt
 * die Prüfung das - sie erfindet keine Zeiten.
 */
router.get('/projects/:projectId/jugendschutz', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const heute = heuteISO()

  const personen = (await db.all(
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

  // Das Standard-Drehende des Projekts. Es gilt, solange in der Disposition
  // kein eigenes Ende steht - fuer ein Kind sollte dort eines stehen.
  const einstellungen = (await db.get(
    'SELECT default_wrap_time FROM project_settings WHERE project_id = ?', [projectId]
  )) as any
  const standardEnde = Number(einstellungen?.default_wrap_time ?? 1200)

  // Die Dispositionen aller Minderjährigen - eine Abfrage, nicht eine je Person.
  const einsaetze = minderjaehrige.length === 0 ? [] : (await db.all(
    `SELECT cse.person_type, cse.person_id, sd.date, cse.call_time, cse.wrap_time,
            cs.general_call
       FROM call_sheet_entries cse
       JOIN call_sheets cs ON cse.call_sheet_id = cs.id
       JOIN shoot_days sd ON cs.shoot_day_id = sd.id
      WHERE sd.project_id = ? AND sd.date <> ''
      ORDER BY sd.date ASC`,
    [projectId]
  )) as any[]
  // Undatierte Drehtage bleiben draußen: Ohne Datum kein Alter - vorher kam
  // dort "Ohne Geburtsdatum lässt sich nichts entscheiden", obwohl es da war.

  const ergebnisse = minderjaehrige.map((p) => {
    const eigene = einsaetze.filter(
      (e) => e.person_type === p.art && Number(e.person_id) === Number(p.id)
    )
    const tage = eigene.map((e) => {
      const datum = String(e.date).slice(0, 10)
      const beginn = Number(e.call_time ?? e.general_call ?? 480)
      // Steht kein eigenes Ende in der Disposition, wird gegen den Drehschluss
      // des Projekts gerechnet. Das meldet dann fast sicher einen Verstoss -
      // und zwar zu Recht: Niemand hat aufgeschrieben, wann das Kind geht.
      const eigenesEnde = e.wrap_time !== null && e.wrap_time !== undefined
      const ende = eigenesEnde ? Number(e.wrap_time) : standardEnde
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
        pruefung.befunde = pruefung.befunde.map((b) => b.text.startsWith('Die Bewilligung der Aufsichtsbehörde fehlt')
          ? { art: 'verstoss' as const, text: `Die Bewilligung gilt nur bis ${datumText(bewilligtBis)} - dieser Drehtag liegt danach.` }
          : b)
      }
      if (!eigenesEnde && pruefung.istKind) {
        pruefung.befunde.push({
          art: 'hinweis',
          text: 'In der Disposition steht kein eigenes Drehende für diese Person. '
            + `Gerechnet wurde mit dem Drehschluss des Projekts (${alsUhrzeit(standardEnde)} Uhr).`,
        })
      }
      return { datum, eigenes_ende: eigenesEnde, ...pruefung }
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
      verstoesse: tage.reduce((s, t) => s + t.befunde.filter((b: any) => b.art === 'verstoss').length, 0),
    }
  })

  // Wer kein Geburtsdatum hat, mit Namen: Die Seite fragt es dort ab. Vorher
  // nur die Anzahl - und keine Seite hatte ein Feld dafür (Fund 263).
  const ohneGeburtsdatum = await db.all(
    `SELECT 'cast' AS person_type, id AS person_id, actor_name AS name FROM "cast" WHERE project_id = ? AND birthdate IS NULL
     UNION ALL
     SELECT 'extra', id, name FROM extras WHERE project_id = ? AND birthdate IS NULL AND NOT is_group
     ORDER BY name`,
    [projectId, projectId]
  ) as Array<{ person_type: string; person_id: number; name: string }>
  // Eine Gruppe hat kein Geburtsdatum; mit Minderjährigen gehören die Kinder einzeln erfasst (AP C1)
  const gruppenMitMinderjaehrigen = await db.all(
    'SELECT id, name, headcount FROM extras WHERE project_id = ? AND is_group AND minors_included ORDER BY name', [projectId]) as any[]
  return res.json({
    data: {
      personen: ergebnisse,
      ohne_geburtsdatum: ohneGeburtsdatum.length,
      ohne_geburtsdatum_liste: ohneGeburtsdatum,
      gruppen_mit_minderjaehrigen: gruppenMitMinderjaehrigen,
      verstoesse: ergebnisse.reduce((s, e) => s + e.verstoesse, 0),
      unterlagen: ANTRAGSUNTERLAGEN,
    },
    error: null,
  })
})

/** Die Bewilligung eintragen. */
router.put('/projects/:projectId/jugendschutz/:art/:personId', requireAuth, requireMember, async (req: Request, res: Response) => {
  const projectId = Number(req.params.projectId)
  const art = String(req.params.art)
  const tabelle = art === 'cast' ? '"cast"' : art === 'extra' ? 'extras' : null
  if (!tabelle) return res.status(400).json({ data: null, error: 'Unbekannte Personenart' })

  const geprueft = jugendschutzFelder(req.body ?? {}, art as Personenart)
  if ('fehler' in geprueft) return res.status(400).json({ data: null, error: geprueft.fehler })
  const felder = geprueft.spalten.map(spalte => `${spalte} = ?`)
  const werte = geprueft.werte
  if (felder.length === 0) return res.status(400).json({ data: null, error: 'Keine Angabe zum Ändern' })

  const zeile = await db.run(
    `UPDATE ${tabelle} SET ${felder.join(', ')} WHERE id = ? AND project_id = ?`,
    [...werte, Number(req.params.personId), projectId]
  )
  if (zeile.changes === 0) return res.status(404).json({ data: null, error: 'Person nicht gefunden' })
  return res.json({ data: { gespeichert: true }, error: null })
})

export default router
