import type { Lang } from '@/lib/i18n'
import { datum, konfliktWorteT, tagName } from './Konflikte'

/**
 * Die Sätze der offenen Punkte je Code (Dashboard-Plan, AP DA4), gebaut aus
 * `code` und `werte` eines Punkts aus server/src/lib/offenePunkte.ts; dazu
 * `{datum}`, das Datum des Punkts. `{tag}` setzt der Client aus `werte.tag`
 * zusammen wie bei den Radarmeldungen ("Drehtag 4", "2U Tag 1").
 *
 * `eins` gilt, wenn `n` gleich 1 ist; `laeuftAb` für eine Genehmigung, die
 * vorliegt und bald abläuft (`werte.art`).
 *
 * Rein, Laufzeit-Import nur aus texte/Konflikte.ts (ebenso rein): Der
 * Servertest (offenePunkteTexte.test.ts) hält die Codes gegen den Server und
 * die Platzhalter gegen die Werte. `punktText` baut den Satz (seit DA7).
 */
type Text = Record<Lang, string>
type Eintrag = { text: Text; eins?: Text; laeuftAb?: Text }

export const offenePunkteT = {
  dispo_fehlt: {
    text: { de: '{tag} am {datum}: Die Dispo fehlt oder ist leer.', en: '{tag} on {datum}: the call sheet is missing or empty.', fr: '{tag} le {datum} : la feuille de service manque ou est vide.' },
  },
  dispo_unbestaetigt: {
    text: { de: '{tag} am {datum}: {a} von {b} haben die Dispo bestätigt.', en: '{tag} on {datum}: {a} of {b} confirmed the call sheet.', fr: '{tag} le {datum} : {a} sur {b} ont confirmé la feuille de service.' },
  },
  bericht_fehlt: {
    text: { de: '{tag} am {datum}: Der Tagesbericht fehlt.', en: '{tag} on {datum}: the daily report is missing.', fr: '{tag} le {datum} : le rapport journalier manque.' },
  },
  tag_ungeklaert: {
    text: { de: '{tag} am {datum}: Der Bericht liegt vor, der Tag steht nicht auf abgedreht.', en: '{tag} on {datum}: the report is in, the day is not marked as wrapped.', fr: '{tag} le {datum} : le rapport est saisi, le jour n\'est pas marqué comme tourné.' },
  },
  zettel_pruefen: {
    text: { de: '{tag}: {n} Stundenzettel zu prüfen', en: '{tag}: {n} timesheets to check', fr: '{tag} : {n} feuilles d\'heures à vérifier' },
    eins: { de: '{tag}: 1 Stundenzettel zu prüfen', en: '{tag}: 1 timesheet to check', fr: '{tag} : 1 feuille d\'heures à vérifier' },
  },
  zettel_freigeben: {
    text: { de: '{tag}: {n} Stundenzettel freizugeben', en: '{tag}: {n} timesheets to approve', fr: '{tag} : {n} feuilles d\'heures à valider' },
    eins: { de: '{tag}: 1 Stundenzettel freizugeben', en: '{tag}: 1 timesheet to approve', fr: '{tag} : 1 feuille d\'heures à valider' },
  },
  rolle_unbesetzt: {
    text: { de: 'Rolle {rolle} ist nicht besetzt, gebraucht ab {tag} am {datum}.', en: 'Role {rolle} is not cast, needed from {tag} on {datum}.', fr: 'Le rôle {rolle} n\'est pas distribué, requis dès {tag} le {datum}.' },
  },
  liegen_geblieben: {
    text: { de: 'Liegen geblieben: {szenen}', en: 'Left over: {szenen}', fr: 'Restées en plan : {szenen}' },
  },
  nicht_eingeplant: {
    text: { de: '{n} Szenen nicht eingeplant', en: '{n} scenes unscheduled', fr: '{n} scènes non planifiées' },
    eins: { de: '1 Szene nicht eingeplant', en: '1 scene unscheduled', fr: '1 scène non planifiée' },
  },
  aufgabe: {
    text: { de: '{titel}, fällig am {datum}', en: '{titel}, due {datum}', fr: '{titel}, échéance le {datum}' },
  },
  vertrag_offen: {
    text: { de: '{titel}: seit {tage} Tagen verschickt, nicht bestätigt', en: '{titel}: sent {tage} days ago, not confirmed', fr: '{titel} : envoyé il y a {tage} jours, non confirmé' },
  },
  bewilligung: {
    text: { de: '{name}: Bewilligung fehlt ({alter} Jahre)', en: '{name}: child work permit missing (age {alter})', fr: '{name} : autorisation manquante ({alter} ans)' },
  },
  casting: {
    text: { de: '{agentur} hat nicht geantwortet', en: '{agentur} has not replied', fr: '{agentur} n\'a pas répondu' },
  },
  nachweis: {
    text: { de: '{titel}: gültig bis {datum}', en: '{titel}: valid until {datum}', fr: '{titel} : valable jusqu\'au {datum}' },
  },
  genehmigung: {
    text: { de: '{motiv}: keine Genehmigung für Drehtag {tag_nr} am {datum}', en: '{motiv}: no permit for shoot day {tag_nr} on {datum}', fr: '{motiv} : pas d\'autorisation pour le jour de tournage {tag_nr} le {datum}' },
    laeuftAb: { de: '{motiv}: Genehmigung gültig bis {datum}', en: '{motiv}: permit valid until {datum}', fr: '{motiv} : autorisation valable jusqu\'au {datum}' },
  },
  rate: {
    text: { de: 'Rate von {geldgeber} überfällig seit {datum}', en: 'Instalment from {geldgeber} overdue since {datum}', fr: 'Versement de {geldgeber} en retard depuis le {datum}' },
  },
  mail: {
    text: { de: '{n} Mails nicht zugestellt', en: '{n} emails not delivered', fr: '{n} e-mails non distribués' },
    eins: { de: '1 Mail nicht zugestellt', en: '1 email not delivered', fr: '1 e-mail non distribué' },
  },
  versicherung: {
    text: { de: '{art} gilt nur bis {bis}, letzter Drehtag {letzter_drehtag}', en: '{art} only runs until {bis}, last shoot day {letzter_drehtag}', fr: '{art} ne court que jusqu\'au {bis}, dernier jour de tournage {letzter_drehtag}' },
  },
  abnahme: {
    text: { de: 'Abnahme bei {empfaenger}: Frist {datum} vorbei', en: 'Approval by {empfaenger}: deadline {datum} passed', fr: 'Validation par {empfaenger} : échéance du {datum} dépassée' },
  },
  vfx: {
    text: { de: '{n} VFX-Shots über der Frist', en: '{n} VFX shots past their deadline', fr: '{n} plans VFX en retard' },
    eins: { de: '1 VFX-Shot über der Frist', en: '1 VFX shot past its deadline', fr: '1 plan VFX en retard' },
  },
  postphase: {
    text: { de: '{phase}: Ende am {datum} überschritten', en: '{phase}: end date {datum} passed', fr: '{phase} : date de fin du {datum} dépassée' },
  },
  wetter_aussen: {
    // Die Zahl der Cover-Sets hinter dem Doppelpunkt: so stimmt der Satz auch bei einem
    text: { de: '{tag}: Regen {regen} %, {n} Außenszenen, Cover-Sets: {c}', en: '{tag}: rain {regen}%, {n} exterior scenes, cover sets: {c}', fr: '{tag} : pluie {regen} %, {n} scènes en extérieur, cover sets : {c}' },
    eins: { de: '{tag}: Regen {regen} %, 1 Außenszene, Cover-Sets: {c}', en: '{tag}: rain {regen}%, 1 exterior scene, cover sets: {c}', fr: '{tag} : pluie {regen} %, 1 scène en extérieur, cover sets : {c}' },
  },
} satisfies Record<string, Eintrag>

type PunktEingabe = { code: string; werte?: Record<string, any>; datum: string | null }

/**
 * Der Satz eines Punkts in der Sprache der Oberfläche (Dashboard, Kachel "Zu
 * tun"): Daten als "07.12.2026", Drehtage als "Drehtag 4" oder "2U Tag 1",
 * Szenennummern mit Komma. Unbekannter Code (älterer Server): der Code selbst.
 */
export function punktText(p: PunktEingabe, lang: Lang): string {
  const eintrag = (offenePunkteT as Record<string, Eintrag>)[p.code]
  if (!eintrag) return p.code
  const w = p.werte ?? {}
  const text: Record<string, string> = {}
  for (const [k, v] of Object.entries(w)) if (typeof v === 'string' || typeof v === 'number') text[k] = String(v)
  text.datum = datum(p.datum, lang)
  if ('tag' in w) text.tag = tagName(w.tag, lang)
  if ('bis' in w) text.bis = datum(w.bis, lang)
  if ('letzter_drehtag' in w) text.letzter_drehtag = datum(w.letzter_drehtag, lang)
  // Höchstens fünf Nummern, dann "und n weitere" (gemessen in Projekt 4: über hundert in einer Zeile)
  if (Array.isArray(w.szenen)) {
    text.szenen = w.szenen.slice(0, 5).join(', ')
      + (w.szenen.length > 5 ? konfliktWorteT.undWeitere[lang].replace('{n}', String(w.szenen.length - 5)) : '')
  }
  const satz = w.art === 'laeuft_ab' && eintrag.laeuftAb ? eintrag.laeuftAb
    : Number(w.n) === 1 && eintrag.eins ? eintrag.eins
      : eintrag.text
  return satz[lang].replace(/\{(\w+)\}/g, (_, k) => text[k] ?? '')
}
