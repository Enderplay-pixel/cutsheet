import type { Lang } from '@/lib/i18n'

/**
 * Die Sätze der Radarmeldungen je Code (Dashboard-Plan, AP DA3), gebaut aus
 * `code` und `werte` der Meldung. Vorher schickte der Server fertige deutsche
 * Sätze: Mit englischer Oberfläche war am 30.11.2026 jede Meldung und jede
 * Kategorie deutsch. Die Sätze mit Paragraf (Jugendschutz) und die Hinweise
 * des FFA-Schemas bleiben deutsch, sie kommen als Wert.
 *
 * Rein und ohne Laufzeit-Import: Der Servertest (konfliktTexte.test.ts) hält
 * die Codes gegen server/src/lib/konflikte.ts und rendert die Sätze.
 */
type Text = Record<Lang, string>

export const kategorienT = {
  drehplan:     { de: 'Drehplan', en: 'Schedule', fr: 'Plan de tournage' },
  besetzung:    { de: 'Besetzung', en: 'Cast', fr: 'Distribution' },
  motive:       { de: 'Motive', en: 'Locations', fr: 'Décors' },
  budget:       { de: 'Budget', en: 'Budget', fr: 'Budget' },
  szenen:       { de: 'Szenen', en: 'Scenes', fr: 'Scènes' },
  arbeitszeit:  { de: 'Arbeitszeit', en: 'Working hours', fr: 'Temps de travail' },
  ruhezeit:     { de: 'Ruhezeit', en: 'Rest period', fr: 'Temps de repos' },
  stab:         { de: 'Stab', en: 'Crew', fr: 'Équipe' },
  fahrdispo:    { de: 'Fahrdispo', en: 'Transport', fr: 'Transport' },
  jugendschutz: { de: 'Jugendschutz', en: 'Child protection', fr: 'Protection des mineurs' },
  vertraege:    { de: 'Verträge', en: 'Contracts', fr: 'Contrats' },
  pruefung:     { de: 'Prüfung', en: 'Check', fr: 'Vérification' },
} satisfies Record<string, Text>

/** Wörter, aus denen die Werte zusammengesetzt werden */
export const konfliktWorteT = {
  drehtag:      { de: 'Drehtag {n}', en: 'Shoot day {n}', fr: 'Jour de tournage {n}' },
  unitTag:      { de: '{unit} Tag {n}', en: '{unit} Day {n}', fr: '{unit} Jour {n}' },
  ohneDatum:    { de: 'ohne Datum', en: 'no date', fr: 'sans date' },
  szene:        { de: 'Sz.', en: 'Sc.', fr: 'Sc.' },
  undWeitere:   { de: ' und {n} weitere', en: ' and {n} more', fr: ' et {n} autres' },
  stunden:      { de: '{n} Std.', en: '{n} h', fr: '{n} h' },
  minuten:      { de: '{n} Min.', en: '{n} min', fr: '{n} min' },
  verstoss:     { de: 'Verstoß', en: 'violation', fr: 'infraction' },
  zuschlag:     { de: 'zuschlagspflichtig', en: 'premium due', fr: 'majoration due' },
  tarif:        { de: 'Tarifvertrag', en: 'collective agreement', fr: 'convention collective' },
  gesetz:       { de: 'Gesetz', en: 'law', fr: 'loi' },
  inTagen:      { de: ' in {n} Tagen', en: ' in {n} days', fr: ' dans {n} jours' },
  inEinemTag:   { de: ' in 1 Tag', en: ' in 1 day', fr: ' dans 1 jour' },
  heute:        { de: ', heute', en: ', today', fr: ", aujourd'hui" },
  ohneKoordinaten: { de: '(für München, am Motiv fehlen Koordinaten und Postleitzahl)', en: '(for Munich, the location has no coordinates or postcode)', fr: '(pour Munich, le décor n’a ni coordonnées ni code postal)' },
} satisfies Record<string, Text>

type Eintrag = {
  kategorie: keyof typeof kategorienT
  titel: Text
  /** Einzahl, wenn `werte.n` 1 ist */
  titelEins?: Text
  detail?: Text
}

const nurWert = (platzhalter: string): Text => ({ de: platzhalter, en: platzhalter, fr: platzhalter })

export const konflikteT = {
  teile_unvollstaendig: {
    kategorie: 'drehplan',
    titel: { de: 'Teile von Szene {nummer} „{titel}" ergeben nicht die ganze Szene', en: 'Parts of scene {nummer} "{titel}" do not add up to the whole scene', fr: 'Les parties de la scène {nummer} « {titel} » ne forment pas la scène entière' },
    detail: { de: '{teile} Teile mit zusammen {summe} von {ganz} Seiten.', en: '{teile} parts with {summe} of {ganz} pages in total.', fr: '{teile} parties, {summe} pages sur {ganz} au total.' },
  },
  szenen_nicht_eingeplant: {
    kategorie: 'drehplan',
    titel: { de: '{n} Szenen noch nicht im Drehplan', en: '{n} scenes not in the schedule yet', fr: '{n} scènes pas encore au plan de tournage' },
    titelEins: { de: '1 Szene noch nicht im Drehplan', en: '1 scene not in the schedule yet', fr: '1 scène pas encore au plan de tournage' },
    detail: nurWert('{szenen}'),
  },
  drehtag_leer: {
    kategorie: 'drehplan',
    titel: { de: '{tag} ({datum}) enthält keine Szenen', en: '{tag} ({datum}) has no scenes', fr: '{tag} ({datum}) ne contient aucune scène' },
  },
  besetzung_ohne_rolle: {
    kategorie: 'besetzung',
    titel: { de: '{name} ist keiner Rolle zugewiesen', en: '{name} is not assigned to a role', fr: '{name} n’a aucun rôle attribué' },
  },
  szenen_ohne_motiv: {
    kategorie: 'motive',
    titel: { de: '{n} Szenen ohne Motivzuweisung', en: '{n} scenes without a location', fr: '{n} scènes sans décor' },
    titelEins: { de: '1 Szene ohne Motivzuweisung', en: '1 scene without a location', fr: '1 scène sans décor' },
    detail: nurWert('{nummern}'),
  },
  motiv_ohne_adresse: {
    kategorie: 'motive',
    titel: { de: 'Motiv „{motiv}" hat keine Adresse', en: 'Location "{motiv}" has no address', fr: 'Le décor « {motiv} » n’a pas d’adresse' },
  },
  finanzierungsluecke: {
    kategorie: 'budget',
    titel: { de: 'Finanzierungslücke von {luecke}', en: 'Financing gap of {luecke}', fr: 'Manque de financement de {luecke}' },
    detail: { de: 'Budget ({budget}) übersteigt Finanzierung ({finanzierung})', en: 'Budget ({budget}) exceeds financing ({finanzierung})', fr: 'Le budget ({budget}) dépasse le financement ({finanzierung})' },
  },
  keine_kalkulation: {
    kategorie: 'budget',
    titel: { de: 'Noch keine Kalkulation erstellt', en: 'No budget created yet', fr: 'Aucun budget créé pour l’instant' },
  },
  szenen_ohne_figuren: {
    kategorie: 'szenen',
    titel: { de: '{n} Szenen ohne Figuren', en: '{n} scenes without characters', fr: '{n} scènes sans personnages' },
    titelEins: { de: '1 Szene ohne Figuren', en: '1 scene without characters', fr: '1 scène sans personnages' },
    detail: nurWert('{nummern}'),
  },
  arbeitszeit: {
    kategorie: 'arbeitszeit',
    titel: { de: '{tag} ({datum}): {n} Personen über der Tagesarbeitszeit - {quelle}: {art}', en: '{tag} ({datum}): {n} people over the daily working time - {quelle}: {art}', fr: '{tag} ({datum}) : {n} personnes au-delà du temps de travail journalier - {quelle} : {art}' },
    titelEins: { de: '{tag} ({datum}): 1 Person über der Tagesarbeitszeit - {quelle}: {art}', en: '{tag} ({datum}): 1 person over the daily working time - {quelle}: {art}', fr: '{tag} ({datum}) : 1 personne au-delà du temps de travail journalier - {quelle} : {art}' },
    detail: { de: 'Nach eingestellter Regel ({regel}), geplant bis zum Drehschluss der Dispo, abzüglich der Mindestpause: {namen}', en: 'By the configured rule ({regel}), planned until the end of day on the call sheet, minus the minimum break: {namen}', fr: 'Selon la règle définie ({regel}), prévu jusqu’à la fin de journée de la feuille de service, moins la pause minimale : {namen}' },
  },
  bundesland_fehlt: {
    kategorie: 'arbeitszeit',
    titel: { de: 'Bundesland nicht gesetzt', en: 'Federal state not set', fr: 'Land non défini' },
    detail: { de: 'Ohne Bundesland prüft CutSheet nur die bundesweiten Feiertage. Einstellen in den Stammdaten.', en: 'Without a federal state, CutSheet only checks nationwide public holidays. Set it in Master Data.', fr: 'Sans Land, CutSheet ne vérifie que les jours fériés nationaux. À régler dans Données projet.' },
  },
  ruhezeit: {
    kategorie: 'ruhezeit',
    titel: { de: 'Ruhezeit unterschritten: {name} ({n}×)', en: 'Rest period too short: {name} ({n}×)', fr: 'Temps de repos insuffisant : {name} ({n}×)' },
    titelEins: { de: 'Ruhezeit unterschritten: {name}', en: 'Rest period too short: {name}', fr: 'Temps de repos insuffisant : {name}' },
    detail: { de: '{liste}. Kürzeste Ruhezeit {kuerzeste}h (Minimum: {minimum}h, {quelle})', en: '{liste}. Shortest rest {kuerzeste}h (minimum: {minimum}h, {quelle})', fr: '{liste}. Repos le plus court {kuerzeste} h (minimum : {minimum} h, {quelle})' },
  },
  mehrere_tage: {
    kategorie: 'drehplan',
    titel: { de: 'Mehrere Drehtage am {datum}{unit}', en: 'Several shoot days on {datum}{unit}', fr: 'Plusieurs jours de tournage le {datum}{unit}' },
    detail: { de: '{anzahl} aktive Drehtage derselben Unit am selben Datum - Terminkonflikt prüfen.', en: '{anzahl} active shoot days of the same unit on the same date - check for a scheduling conflict.', fr: '{anzahl} jours de tournage actifs de la même unité à la même date - vérifier le conflit de dates.' },
  },
  figur_zwei_units: {
    kategorie: 'drehplan',
    titel: { de: '{figur} dreht am {datum} in zwei Units', en: '{figur} shoots in two units on {datum}', fr: '{figur} tourne dans deux unités le {datum}' },
    detail: { de: '{tage} - dieselbe Figur kann nicht an zwei Sets zugleich spielen.', en: '{tage} - the same character cannot act on two sets at once.', fr: '{tage} - le même personnage ne peut pas jouer sur deux plateaux à la fois.' },
  },
  motiv_zwei_units: {
    kategorie: 'motive',
    titel: { de: 'Motiv „{motiv}" am {datum} in zwei Units', en: 'Location "{motiv}" in two units on {datum}', fr: 'Décor « {motiv} » dans deux unités le {datum}' },
    detail: { de: '{tage} - beide Units am selben Ort: Platz, Parken und Ton absprechen.', en: '{tage} - both units at the same place: agree on space, parking and sound.', fr: '{tage} - les deux unités au même endroit : coordonner l’espace, le stationnement et le son.' },
  },
  stab_zwei_dispos: {
    kategorie: 'stab',
    titel: { de: '{name} steht am {datum} auf zwei Dispos', en: '{name} is on two call sheets on {datum}', fr: '{name} figure sur deux feuilles de service le {datum}' },
    detail: { de: '{tage} - aus einer der Dispos nehmen oder die Unit der Person prüfen.', en: '{tage} - remove them from one of the call sheets or check their unit.', fr: '{tage} - la retirer d’une des feuilles de service ou vérifier son unité.' },
  },
  nur_aussen_ohne_cover: {
    kategorie: 'drehplan',
    titel: { de: '{tag} ({datum}) hat nur Außenszenen und kein Cover-Set', en: '{tag} ({datum}) has only exterior scenes and no cover set', fr: '{tag} ({datum}) n’a que des scènes en extérieur et aucun décor de repli' },
    detail: { de: 'Bei Schlechtwetter gibt es nichts zum Ausweichen. Eine Innenszene im Drehbuch als Cover-Set markieren.', en: 'In bad weather there is nothing to fall back on. Mark an interior scene in the screenplay as a cover set.', fr: 'Par mauvais temps, rien pour se replier. Marquer une scène en intérieur comme décor de repli dans le scénario.' },
  },
  fahrzeug_doppelt: {
    kategorie: 'fahrdispo',
    titel: { de: '{tag} ({datum}): Das Fahrzeug fährt um {abfahrt} schon eine andere Fahrt', en: '{tag} ({datum}): the vehicle already has another trip at {abfahrt}', fr: '{tag} ({datum}) : le véhicule fait déjà un autre trajet à {abfahrt}' },
    detail: nurWert('{fahrt}'),
  },
  zu_wenig_plaetze: {
    kategorie: 'fahrdispo',
    titel: { de: '{tag} ({datum}): {mitfahrende} Mitfahrende, das Fahrzeug hat {plaetze} Plätze', en: '{tag} ({datum}): {mitfahrende} passengers, the vehicle has {plaetze} seats', fr: '{tag} ({datum}) : {mitfahrende} passagers, le véhicule a {plaetze} places' },
    detail: nurWert('{fahrt}'),
  },
  gesperrt: {
    kategorie: 'besetzung',
    titel: { de: '{name} ist am {datum} gesperrt', en: '{name} is unavailable on {datum}', fr: '{name} est indisponible le {datum}' },
    detail: { de: 'Drehtag {nr}{grund}', en: 'Shoot day {nr}{grund}', fr: 'Jour de tournage {nr}{grund}' },
  },
  genehmigung_fehlt: {
    kategorie: 'motive',
    titel: { de: 'Keine Genehmigung für „{motiv}" am {datum}', en: 'No permit for "{motiv}" on {datum}', fr: 'Pas d’autorisation pour « {motiv} » le {datum}' },
    detail: { de: 'Drehtag {nr}{wann} - am Motiv ist eine Genehmigung nötig, keine mit Status „liegt vor" deckt das Datum.', en: 'Shoot day {nr}{wann} - the location needs a permit, none with status "granted" covers the date.', fr: 'Jour de tournage {nr}{wann} - le décor exige une autorisation, aucune avec le statut « accordée » ne couvre la date.' },
  },
  jugendschutz: {
    kategorie: 'jugendschutz',
    titel: { de: '{name} ({alter} Jahre) am {datum}: Jugendschutz verletzt', en: '{name} ({alter} years) on {datum}: child protection rules broken', fr: '{name} ({alter} ans) le {datum} : protection des mineurs non respectée' },
    // Tag und Paragrafen kommen deutsch von der Jugendschutz-Seite
    detail: nurWert('{tag} - {befunde}'),
  },
  bewilligung_fehlt: {
    kategorie: 'jugendschutz',
    titel: { de: 'Bewilligung für {name} fehlt', en: 'Permit for {name} missing', fr: 'Autorisation manquante pour {name}' },
    detail: { de: '{text} Drehtage: {daten}', en: '{text} Shoot days: {daten}', fr: '{text} Jours de tournage : {daten}' },
  },
  daemmerung: {
    kategorie: 'drehplan',
    titel: { de: '{tag} ({datum}): {dauer} Drehzeit in Dämmerungsszenen, das Lichtfenster hat {fenster}', en: '{tag} ({datum}): {dauer} of shooting in twilight scenes, the light window is {fenster}', fr: '{tag} ({datum}) : {dauer} de tournage en scènes de crépuscule, la fenêtre de lumière dure {fenster}' },
    detail: { de: '{szene} {nummern} - Sonnenaufgang {aufgang}, Sonnenuntergang {untergang} {ort}, gerechnet je {je} Minuten. Szenen auf zwei Tage legen oder als Tag-für-Nacht markieren.', en: '{szene} {nummern} - sunrise {aufgang}, sunset {untergang} {ort}, counting {je} minutes each. Split the scenes over two days or mark them as day for night.', fr: '{szene} {nummern} - lever du soleil {aufgang}, coucher du soleil {untergang} {ort}, compté {je} minutes chacun. Répartir les scènes sur deux jours ou les marquer en nuit américaine.' },
  },
  entfallene_szene: {
    kategorie: 'drehplan',
    titel: { de: 'Entfallene Szene {nummer} „{titel}" ist eingeplant', en: 'Omitted scene {nummer} "{titel}" is scheduled', fr: 'La scène supprimée {nummer} « {titel} » est planifiée' },
    detail: { de: '{tag} ({datum}) - aus dem Drehtag nehmen oder die Szene zurückholen.', en: '{tag} ({datum}) - remove it from the shoot day or restore the scene.', fr: '{tag} ({datum}) - la retirer du jour de tournage ou rétablir la scène.' },
  },
  vertrag_fehlt: {
    kategorie: 'vertraege',
    titel: { de: '{n} Personen stehen in den nächsten {tage} Tagen auf einer Dispo, ohne bestätigten Vertrag', en: '{n} people are on a call sheet in the next {tage} days without a confirmed contract', fr: '{n} personnes figurent sur une feuille de service dans les {tage} prochains jours sans contrat confirmé' },
    titelEins: { de: '{name} steht am {datum} auf der Dispo, ohne bestätigten Vertrag', en: '{name} is on the call sheet on {datum} without a confirmed contract', fr: '{name} figure sur la feuille de service le {datum} sans contrat confirmé' },
    detail: nurWert('{personen}'),
  },
  kalkulation_unvollstaendig: {
    kategorie: 'budget',
    titel: { de: 'Kalkulation „{name}" ist unvollständig', en: 'Budget "{name}" is incomplete', fr: 'Le budget « {name} » est incomplet' },
    // Die Hinweise kommen deutsch aus dem FFA-Schema
    detail: nurWert('{hinweise}'),
  },
  pruefung_ausgefallen: {
    kategorie: 'pruefung',
    titel: { de: 'Prüfung „{pruefung}" konnte nicht ausgeführt werden', en: 'Check "{pruefung}" could not be run', fr: 'La vérification « {pruefung} » n’a pas pu être exécutée' },
    detail: nurWert('{fehler}'),
  },
} satisfies Record<string, Eintrag>

export type KonfliktCode = keyof typeof konflikteT

/** Was der Client von einer Meldung braucht */
export type Radarmeldung = {
  code?: string
  werte?: Record<string, any>
  message: string
  detail?: string
  category: string
}

const GEBIETSSCHEMA: Record<Lang, string> = { de: 'de-DE', en: 'en-GB', fr: 'fr-FR' }
const einsetzen = (text: string, werte: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k) => werte[k] ?? '')

/** "04.11.2026", "04/11/2026" */
export function datum(iso: unknown, lang: Lang): string {
  const d = String(iso ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return konfliktWorteT.ohneDatum[lang]
  const [j, m, t] = d.split('-')
  return lang === 'de' ? `${t}.${m}.${j}` : `${t}/${m}/${j}`
}

/** "Drehtag 4", "2U Day 1"; ein Text (Jugendschutz) bleibt, wie er ist */
export function tagName(tag: unknown, lang: Lang): string {
  if (typeof tag === 'string') return tag
  const t = tag as { nr?: number; unit?: string | null } | null
  if (!t) return ''
  return t.unit
    ? einsetzen(konfliktWorteT.unitTag[lang], { unit: t.unit, n: String(t.nr) })
    : einsetzen(konfliktWorteT.drehtag[lang], { n: String(t.nr) })
}

/** "A, B, C und 2 weitere" */
function liste(teile: string[], weitere: unknown, lang: Lang, trenner = ', '): string {
  const n = Number(weitere) || 0
  return teile.join(trenner) + (n > 0 ? einsetzen(konfliktWorteT.undWeitere[lang], { n: String(n) }) : '')
}

/** Seiten in Achteln: "1 7/8" */
function achtel(wert: unknown): string {
  const a = Number(wert) || 0
  const ganze = Math.floor(a / 8), rest = a % 8
  return ganze === 0 ? `${rest}/8` : rest === 0 ? String(ganze) : `${ganze} ${rest}/8`
}

/** "2 Std. 30 Min." */
function dauer(minuten: unknown, lang: Lang): string {
  const m = Number(minuten) || 0
  const std = Math.floor(m / 60), min = m % 60
  return [std > 0 ? einsetzen(konfliktWorteT.stunden[lang], { n: String(std) }) : '', min > 0 ? einsetzen(konfliktWorteT.minuten[lang], { n: String(min) }) : '']
    .filter(Boolean).join(' ') || einsetzen(konfliktWorteT.minuten[lang], { n: '0' })
}

/** Minuten nach Mitternacht als "07:30", wie `uhr` in server/src/lib/fahrdispo.ts */
const uhr = (minuten: unknown) => {
  const m = Math.round(Number(minuten) || 0)
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`
}

/** Die Werte einer Meldung als Text für die Platzhalter, in der Sprache der Oberfläche */
function aufbereiten(code: KonfliktCode, w: Record<string, any>, lang: Lang): Record<string, string> {
  const zahl = (n: unknown) => new Intl.NumberFormat(GEBIETSSCHEMA[lang]).format(Number(n) || 0)
  const euro = (cent: unknown) => new Intl.NumberFormat(GEBIETSSCHEMA[lang], { style: 'currency', currency: 'EUR' }).format((Number(cent) || 0) / 100)
  const sz = konfliktWorteT.szene[lang]
  const text: Record<string, string> = {}
  for (const [k, v] of Object.entries(w)) if (typeof v === 'string' || typeof v === 'number') text[k] = String(v)
  if ('datum' in w) text.datum = datum(w.datum, lang)
  if ('tag' in w) text.tag = tagName(w.tag, lang)
  switch (code) {
    case 'teile_unvollstaendig': return { ...text, summe: achtel(w.summe), ganz: achtel(w.ganz) }
    case 'szenen_nicht_eingeplant': return { ...text, szenen: (w.szenen ?? []).map((s: any) => `${sz} ${s.nummer}: ${s.titel}`).join(', ') }
    case 'szenen_ohne_motiv':
    case 'szenen_ohne_figuren': return { ...text, nummern: (w.nummern ?? []).map((n: string) => `${sz} ${n}`).join(', ') }
    case 'finanzierungsluecke': return { ...text, luecke: euro(w.luecke_cents), budget: euro(w.budget_cents), finanzierung: euro(w.finanzierung_cents) }
    case 'arbeitszeit': return { ...text, art: konfliktWorteT[w.art === 'verstoss' ? 'verstoss' : 'zuschlag'][lang], regel: konfliktWorteT[w.regel === 'tarif' ? 'tarif' : 'gesetz'][lang], namen: liste(w.namen ?? [], w.weitere, lang) }
    case 'ruhezeit': return {
      ...text, kuerzeste: zahl(w.kuerzeste), minimum: zahl(w.minimum),
      liste: liste((w.liste ?? []).map((v: any) => `${datum(v.von, lang)} → ${datum(v.bis, lang)}: ${zahl(v.stunden)}h`), w.weitere, lang, '; '),
    }
    case 'mehrere_tage': return { ...text, unit: w.unit ? ` (${w.unit})` : '' }
    case 'figur_zwei_units':
    case 'motiv_zwei_units':
    case 'stab_zwei_dispos': return { ...text, tage: (w.tage ?? []).map((t: any) => tagName(t, lang)).join(', ') }
    case 'fahrzeug_doppelt': return { ...text, abfahrt: uhr(w.abfahrt) }
    case 'gesperrt': return { ...text, grund: w.grund ? ` - ${w.grund}` : '' }
    case 'genehmigung_fehlt': {
      const n = Number(w.tage_bis)
      const wann = n > 1 ? einsetzen(konfliktWorteT.inTagen[lang], { n: String(n) }) : n === 1 ? konfliktWorteT.inEinemTag[lang] : n === 0 ? konfliktWorteT.heute[lang] : ''
      return { ...text, wann }
    }
    case 'bewilligung_fehlt': return { ...text, daten: liste((w.daten ?? []).map((d: string) => datum(d, lang)), w.weitere, lang) }
    case 'daemmerung': return {
      ...text, szene: sz, dauer: dauer(w.minuten, lang), fenster: dauer(w.fenster, lang), nummern: (w.nummern ?? []).join(', '),
      aufgang: w.aufgang ?? '-', untergang: w.untergang ?? '-', ort: w.ort ? `(${w.ort})` : konfliktWorteT.ohneKoordinaten[lang],
    }
    case 'vertrag_fehlt': return { ...text, personen: liste((w.personen ?? []).map((p: any) => `${p.name} (${datum(p.datum, lang)})`), w.weitere, lang) }
    case 'kalkulation_unvollstaendig': return { ...text, hinweise: (w.hinweise ?? []).join(', ') }
    default: return text
  }
}

/**
 * Titel, Detail und Kategorie einer Meldung in der Sprache der Oberfläche.
 * Eine Meldung ohne bekannten Code (älterer Server) zeigt den deutschen Satz.
 */
export function konfliktText(m: Radarmeldung, lang: Lang): { titel: string; detail: string | null; kategorie: string } {
  const eintrag: Eintrag | undefined = m.code ? (konflikteT as Record<string, Eintrag>)[m.code] : undefined
  if (!eintrag) return { titel: m.message, detail: m.detail ?? null, kategorie: m.category }
  const werte = aufbereiten(m.code as KonfliktCode, m.werte ?? {}, lang)
  const titel = Number(m.werte?.n) === 1 && eintrag.titelEins ? eintrag.titelEins : eintrag.titel
  const detail = eintrag.detail ? einsetzen(eintrag.detail[lang], werte) : null
  return { titel: einsetzen(titel[lang], werte), detail: detail || null, kategorie: kategorienT[eintrag.kategorie][lang] }
}
