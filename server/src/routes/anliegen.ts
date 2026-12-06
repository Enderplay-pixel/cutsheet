/**
 * Was anliegt.
 *
 * Die Anwendung erzeugt inzwischen an einem Dutzend Stellen Verpflichtungen:
 * ein Vertrag, auf den niemand geantwortet hat; eine Bewilligung, die fehlt;
 * eine Rechnung, die überfällig ist; eine Agentur, die nicht zurückschreibt.
 * Jede dieser Stellen hat ihre eigene Seite, und keine davon sieht man, wenn
 * man gerade woanders ist.
 *
 * Diese Datei sammelt sie an einem Ort - nicht als Nachrichtenstrom, sondern
 * als Liste offener Punkte, die kürzer wird, wenn man sie abarbeitet.
 *
 * ## Was hier nicht passiert
 *
 * Es wird nichts verschickt und nichts verändert. Die Liste rechnet nur. Wer
 * nachfassen will, tut das auf der Seite, zu der der Punkt gehört - dort steht
 * der Zusammenhang, hier nur der Hinweis.
 */
import { Router, Request, Response } from 'express'
import { db } from '../db'
import { requireAuth } from '../middleware/auth'
import { erfordereFirma, FIRMEN_RANG } from './companies'
import { tageZwischen } from '../lib/mahnwesen'
import { heuteISO } from '../lib/datum'
import { offenePunkte, type OffenerPunkt } from '../lib/offenePunkte'

const router = Router()

export type Punkt = {
  /** Woher der Punkt kommt - für das Symbol und die Gruppierung. */
  art: 'vertrag' | 'bewilligung' | 'rechnung' | 'casting' | 'ksk' | 'nachweis' | 'mail' | 'rate' | 'genehmigung'
  /** 'dringend' sperrt etwas oder kostet Geld. 'offen' will nur erledigt werden. */
  stufe: 'dringend' | 'offen'
  titel: string
  /** Ein Satz, der sagt, was zu tun ist. */
  text: string
  /** Wohin man klickt. Relativ, ohne führenden Schrägstrich-Präfix der App. */
  pfad: string
  /** Seit wie vielen Tagen, falls das zählt. */
  tage?: number
}

/**
 * Alle offenen Punkte einer Firma.
 *
 * Eine Abfrage je Quelle, nicht eine je Projekt: Bei zwanzig Projekten wäre
 * das sonst der N+1-Fehler aus Runde 8, nur an neuer Stelle.
 */
router.get('/companies/:companyId/anliegen', requireAuth, erfordereFirma('mitarbeiter'), async (req: Request, res: Response) => {
  const companyId = Number(req.params.companyId)
  const heute = heuteISO()
  const punkte: Punkt[] = []
  // Rechnungen sieht nur, wer sie auch auf ihrer Seite sehen darf
  // (erfordereAbrechnung: ab Produktion). Gemessen am 24.10.2026: Ein
  // Mitarbeiter bekam dort 403, hier aber Nummer und offenen Betrag.
  const mitRechnungen = (FIRMEN_RANG[(req as any).firmenrolle] ?? 0) >= FIRMEN_RANG.produktion

  // Was zu einem Projekt gehört, kommt aus lib/offenePunkte.ts (Dashboard-Plan,
  // AP DA4), mit denselben Regeln wie vorher hier; Sätze und Stufen bleiben.
  // Rechnungen, KSK und Mahnungen ohne Projekt gehören der Firma und bleiben
  // hier.
  const projekte = await db.all('SELECT id, title, archived FROM projects WHERE company_id = ?', [companyId]) as any[]
  const projektName = new Map(projekte.map((p) => [Number(p.id), String(p.title ?? '')]))
  const archiviert = new Set(projekte.filter((p) => Number(p.archived)).map((p) => Number(p.id)))

  const [ausProjekten, rechnungen, ksk, mahnungen] = await Promise.all([
    offenePunkte(db, {
      projektIds: [...projektName.keys()], heute, ohneGagen: false, rolle: null,
      // Raten sind Geld - wie die Rechnungen ab Produktion
      nur: ['vertrag_offen', 'bewilligung', 'casting', 'nachweis', 'genehmigung', 'mail', ...(mitRechnungen ? ['rate' as const] : [])],
    }),
    mitRechnungen ? db.all(
      `SELECT id, number, due_date, gross_cents, paid_cents, reminder_level, client_id
         FROM invoices
        WHERE company_id = ? AND kind = 'rechnung'
          AND status NOT IN ('entwurf', 'storniert', 'bezahlt')
          AND due_date IS NOT NULL AND due_date < ?
        ORDER BY due_date ASC`,
      [companyId, heute]
    ) as Promise<any[]> : Promise.resolve([] as any[]),
    // Unentschiedene KSK-Fälle, über alle Projekte der Firma.
    db.get(
      `SELECT (SELECT COUNT(*) FROM crew c JOIN projects p ON c.project_id = p.id
                WHERE p.company_id = ? AND c.ksk_relevant IS NULL AND c.fee_per_day > 0)
            + (SELECT COUNT(*) FROM "cast" c JOIN projects p ON c.project_id = p.id
                WHERE p.company_id = ? AND c.ksk_relevant IS NULL AND c.fee_per_day > 0) AS anzahl`,
      [companyId, companyId]
    ) as Promise<any>,
    // Hängen gebliebene Mails ohne Projekt gehören der Firma nur, wenn sie
    // eine Mahnung zu einer ihrer Rechnungen sind - alle anderen ohne Projekt
    // sind Kontomails (Passwort) irgendeines Kontos. Vorher zählte jede Firma
    // die Kontomails der ganzen Installation mit. Die Mails der Projekte
    // kommen aus offenePunkte.
    db.get(
      `SELECT COUNT(*) AS anzahl FROM email_outbox o
        WHERE o.status = 'fehlgeschlagen' AND o.project_id IS NULL AND o.purpose = 'mahnung'
          AND o.reference_id IN (SELECT id FROM invoices WHERE company_id = ?)`,
      [companyId]
    ) as Promise<any>,
  ])

  // Abgeschlossene Projekte nicht für Nachweise, Raten und Genehmigungen: Ihre
  // Genehmigungen laufen alle irgendwann ab, und keine muss verlängert werden -
  // die Liste wüchse mit jedem Projekt, ohne dass etwas zu tun ist.
  const NUR_LAUFENDE = new Set(['nachweis', 'rate', 'genehmigung'])
  const jeCode = (code: string) => ausProjekten.filter((p) =>
    p.code === code && !(NUR_LAUFENDE.has(code) && archiviert.has(p.projekt_id)))
  const stufeAus = (p: OffenerPunkt): Punkt['stufe'] => (p.stufe === 'sofort' ? 'dringend' : 'offen')
  const projektVon = (p: OffenerPunkt) => projektName.get(p.projekt_id) ?? ''

  for (const p of jeCode('vertrag_offen')) {
    const w = p.werte as { titel: string; tage: number }
    punkte.push({
      art: 'vertrag',
      stufe: stufeAus(p),
      titel: `${w.titel} - keine Antwort`,
      text: `Seit ${w.tage} Tagen verschickt und nicht bestätigt. ${projektVon(p)}.`,
      pfad: p.pfad,
      tage: w.tage,
    })
  }

  for (const p of jeCode('bewilligung')) {
    const w = p.werte as { name: string; komparserie: boolean; alter: number; tage: number | null }
    punkte.push({
      art: 'bewilligung',
      stufe: stufeAus(p),
      titel: `${w.name}${w.komparserie ? ' (Komparserie)' : ''}: Bewilligung fehlt`,
      text: w.tage === null
        ? `${w.alter} Jahre, steht auf keiner Disposition. Ohne Bewilligung nach § 6 JArbSchG darf nicht gedreht werden.`
        : w.tage < 0
          ? `${w.alter} Jahre, erster Drehtag war vor ${-w.tage} Tagen - ohne Bewilligung.`
          : `${w.alter} Jahre, erster Drehtag in ${w.tage} Tagen. Der Antrag braucht ein bis zwei Wochen.`,
      pfad: p.pfad,
      tage: w.tage ?? undefined,
    })
  }

  for (const r of rechnungen) {
    const offen = Number(r.gross_cents || 0) - Number(r.paid_cents || 0)
    if (offen <= 0) continue
    const tage = tageZwischen(String(r.due_date).slice(0, 10), heute)
    punkte.push({
      art: 'rechnung',
      stufe: tage >= 30 ? 'dringend' : 'offen',
      titel: `Rechnung ${r.number} überfällig`,
      text: `${tage} Tage über der Frist, ${(offen / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })} offen.`
        + (Number(r.reminder_level || 0) > 0 ? ` Zuletzt Stufe ${r.reminder_level}.` : ' Noch nicht gemahnt.'),
      pfad: `/firma/${companyId}/offene-posten`,
      tage,
    })
  }

  for (const p of jeCode('casting')) {
    const w = p.werte as { agentur: string | null; tage: number; frist: string | null; nachgefasst: boolean }
    const fristVorbei = p.stufe === 'sofort'
    punkte.push({
      art: 'casting',
      stufe: stufeAus(p),
      titel: `${w.agentur || 'Agentur'} hat nicht geantwortet`,
      text: fristVorbei
        ? `Die Frist war am ${new Date(String(w.frist)).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })}. ${projektVon(p)}.`
        : `Seit ${w.tage} Tagen offen.${w.nachgefasst ? ' Bereits nachgefasst.' : ' Noch nicht nachgefasst.'} ${projektVon(p)}.`,
      pfad: p.pfad,
      tage: w.tage,
    })
  }

  const kskOffen = Number(ksk?.anzahl ?? 0)
  if (kskOffen > 0) {
    punkte.push({
      art: 'ksk',
      stufe: 'offen',
      titel: `${kskOffen} ${kskOffen === 1 ? 'Person' : 'Personen'} ohne KSK-Entscheidung`,
      text: 'Solange nicht entschieden ist, wer künstlerisch tätig war, ist die Jahresmeldung nicht fertig.',
      pfad: `/firma/${companyId}/auswertungen`,
    })
  }

  for (const p of jeCode('nachweis')) {
    const w = p.werte as { titel: string; tage: number }
    // Ein abgelaufener Nachweis sperrt etwas, ein ablaufender nicht.
    const abgelaufen = p.stufe === 'sofort'
    punkte.push({
      art: 'nachweis',
      stufe: stufeAus(p),
      titel: `${w.titel}: ${abgelaufen ? 'abgelaufen' : 'läuft ab'}`,
      text: abgelaufen
        ? `Seit ${-w.tage} Tagen abgelaufen. ${projektVon(p)}.`
        : `Noch ${w.tage} Tage gültig. Verlängern dauert. ${projektVon(p)}.`,
      pfad: p.pfad,
      tage: Math.abs(w.tage),
    })
  }

  for (const p of jeCode('rate')) {
    const w = p.werte as { geldgeber: string | null; label: string | null; tage: number; betrag_cents: number }
    punkte.push({
      art: 'rate',
      stufe: stufeAus(p),
      titel: `Rate von ${w.geldgeber || 'Geldgeber'} überfällig`,
      text: `${(Number(w.betrag_cents) / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}${w.label ? ` (${w.label})` : ''}, seit ${w.tage} ${w.tage === 1 ? 'Tag' : 'Tagen'} fällig. ${projektVon(p)}.`,
      pfad: p.pfad,
      tage: w.tage,
    })
  }

  for (const p of jeCode('genehmigung')) {
    const w = p.werte as { art: 'fehlt' | 'laeuft_ab'; motiv: string; tag_nr?: number; titel?: string | null; tage: number }
    punkte.push(w.art === 'fehlt'
      ? {
        art: 'genehmigung',
        stufe: stufeAus(p),
        titel: `Genehmigung für ${w.motiv} fehlt`,
        text: `Drehtag ${w.tag_nr} ${w.tage === 0 ? 'ist heute' : `in ${w.tage} ${w.tage === 1 ? 'Tag' : 'Tagen'}`}, keine Genehmigung liegt vor. ${projektVon(p)}.`,
        pfad: p.pfad,
        tage: w.tage,
      }
      : {
        art: 'genehmigung',
        stufe: stufeAus(p),
        titel: `${w.titel || 'Genehmigung'} (${w.motiv}): läuft ab`,
        text: `Noch ${w.tage} Tage gültig. Verlängern dauert. ${projektVon(p)}.`,
        pfad: p.pfad,
        tage: w.tage,
      })
  }

  const mailsFehler = Number(mahnungen?.anzahl ?? 0) + jeCode('mail').reduce((n, p) => n + (Number((p.werte as any).n) || 0), 0)
  if (mailsFehler > 0) {
    punkte.push({
      art: 'mail',
      stufe: 'dringend',
      titel: `${mailsFehler} ${mailsFehler === 1 ? 'Mail' : 'Mails'} nicht zugestellt`,
      text: 'Der Versand ist endgültig gescheitert. Adresse prüfen und neu einreihen.',
      pfad: `/firma/${companyId}`,
    })
  }

  // Dringendes zuerst, innerhalb davon das Älteste.
  punkte.sort((a, b) => {
    if (a.stufe !== b.stufe) return a.stufe === 'dringend' ? -1 : 1
    return (b.tage ?? 0) - (a.tage ?? 0)
  })

  return res.json({
    data: {
      punkte,
      dringend: punkte.filter((p) => p.stufe === 'dringend').length,
      offen: punkte.filter((p) => p.stufe === 'offen').length,
      stand: heute,
    },
    error: null,
  })
})

export default router
