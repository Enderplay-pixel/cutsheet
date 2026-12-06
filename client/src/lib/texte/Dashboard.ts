import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

/**
 * Texte des Dashboards für Filmprojekte (Plan "CutSheet Seitenaufbau -
 * Dashboard", Abschnitt "Texte", AP DA7). Platzhalter in geschweiften
 * Klammern; wo eine Zahl vorkommt, steht die Einzahl unter `…Eins`.
 * Das Creator-Dashboard behält seine Texte in `dashT` (lib/i18n.ts).
 */
export const dashboardT = {
  // Phase und Kopf
  phaseVorbereitung: { de: 'Vorbereitung', en: 'Prep', fr: 'Préparation' },
  phaseDreh:         { de: 'Dreh', en: 'Shoot', fr: 'Tournage' },
  phasePost:         { de: 'Postproduktion', en: 'Post-production', fr: 'Postproduction' },
  phaseAbschluss:    { de: 'Abschluss', en: 'Wrap-up', fr: 'Clôture' },
  stand:             { de: 'Stand {zeit}', en: 'As of {zeit}', fr: 'État à {zeit}' },
  statusVeraltet:    { de: 'Letzter Drehtag war am {datum}, der Status steht auf {status}.', en: 'The last shoot day was {datum}, the status is {status}.', fr: 'Le dernier jour de tournage était le {datum}, le statut est {status}.' },
  statusSetzen:      { de: 'Auf Postproduktion setzen', en: 'Set to post-production', fr: 'Passer en postproduction' },
  statusFrage:       { de: 'Status des Projekts auf Postproduktion setzen? Das ändert die Stammdaten.', en: 'Set the project status to post-production? This changes the project details.', fr: 'Passer le statut du projet en postproduction ? Cela modifie les données du projet.' },
  minuten:           { de: '{n} Min.', en: '{n} min', fr: '{n} min' },
  szenen:            { de: '{n} Szenen', en: '{n} scenes', fr: '{n} scènes' },
  szenenEins:        { de: '1 Szene', en: '1 scene', fr: '1 scène' },
  seiten:            { de: '{n} Seiten', en: '{n} pages', fr: '{n} pages' },
  seitenEins:        { de: '1 Seite', en: '1 page', fr: '1 page' },
  drehtage:          { de: '{n} Drehtage', en: '{n} shoot days', fr: '{n} jours de tournage' },
  drehtageEins:      { de: '1 Drehtag', en: '1 shoot day', fr: '1 jour de tournage' },
  darsteller:        { de: '{n} Darsteller', en: '{n} cast members', fr: '{n} comédiens' },
  darstellerEins:    { de: '1 Darsteller', en: '1 cast member', fr: '1 comédien' },
  imStab:            { de: '{n} im Stab', en: '{n} crew', fr: "{n} dans l'équipe" },

  // Kachel 1: Der Tag
  tag:               { de: 'Der Tag', en: 'The day', fr: 'La journée' },
  heute:             { de: 'Heute', en: 'Today', fr: "Aujourd'hui" },
  morgen:            { de: 'Morgen', en: 'Tomorrow', fr: 'Demain' },
  inTagen:           { de: 'In {n} Tagen', en: 'In {n} days', fr: 'Dans {n} jours' },
  drehbeginn:        { de: 'Drehbeginn in {n} Tagen', en: 'Shoot starts in {n} days', fr: 'Début du tournage dans {n} jours' },
  drehbeginnEins:    { de: 'Drehbeginn morgen', en: 'Shoot starts tomorrow', fr: 'Début du tournage demain' },
  tagVon:            { de: '{tag} von {n}', en: '{tag} of {n}', fr: '{tag} sur {n}' },
  deineZeiten:       { de: 'Deine Zeiten', en: 'Your times', fr: 'Tes horaires' },
  nichtBestaetigt:   { de: 'noch nicht bestätigt', en: 'not confirmed yet', fr: 'pas encore confirmé' },
  call:              { de: 'Call', en: 'Call', fr: 'Convocation' },
  abholung:          { de: 'Abholung', en: 'Pick-up', fr: 'Prise en charge' },
  maske:             { de: 'Maske', en: 'Make-up', fr: 'Maquillage' },
  kostuem:           { de: 'Kostüm', en: 'Wardrobe', fr: 'Costume' },
  amSet:             { de: 'Am Set', en: 'On set', fr: 'Sur le plateau' },
  klappe:            { de: 'Erste Klappe', en: 'First shot', fr: 'Premier plan' },
  schluss:           { de: 'Drehschluss', en: 'Wrap', fr: 'Fin de journée' },
  sonne:             { de: 'Sonne {auf} bis {unter}', en: 'Sun {auf} to {unter}', fr: 'Soleil de {auf} à {unter}' },
  temperatur:        { de: '{min} bis {max}', en: '{min} to {max}', fr: '{min} à {max}' },
  karte:             { de: 'Karte', en: 'Map', fr: 'Carte' },
  mehr:              { de: 'Krankenhaus und Parken', en: 'Hospital and parking', fr: 'Hôpital et stationnement' },
  krankenhaus:       { de: 'Krankenhaus', en: 'Hospital', fr: 'Hôpital' },
  parken:            { de: 'Parken', en: 'Parking', fr: 'Stationnement' },
  neuAmSet:          { de: 'Neu: {namen}', en: 'Starting: {namen}', fr: 'Début : {namen}' },
  letzterTag:        { de: 'Letzter Tag: {namen}', en: 'Last day: {namen}', fr: 'Dernier jour : {namen}' },
  bestaetigt:        { de: '{a} von {b} bestätigt', en: '{a} of {b} confirmed', fr: '{a} sur {b} confirmés' },
  da:                { de: '{a} von {b} da', en: '{a} of {b} arrived', fr: '{a} sur {b} arrivés' },
  coverSet:          { de: '{n} Cover-Sets bei Regen', en: '{n} cover sets if it rains', fr: '{n} cover sets en cas de pluie' },
  coverSetEins:      { de: '1 Cover-Set bei Regen', en: '1 cover set if it rains', fr: '1 cover set en cas de pluie' },
  abgedreht:         { de: 'abgedreht', en: 'wrapped', fr: 'tournée' },
  fehlerN:           { de: '{n} Fehler', en: '{n} errors', fr: '{n} erreurs' },
  fehlerEins:        { de: '1 Fehler', en: '1 error', fr: '1 erreur' },
  warnungenN:        { de: '{n} Warnungen', en: '{n} warnings', fr: '{n} avertissements' },
  warnungenEins:     { de: '1 Warnung', en: '1 warning', fr: '1 avertissement' },
  keineDispo:        { de: 'Für diesen Tag gibt es noch keine Dispo.', en: 'There is no call sheet for this day yet.', fr: 'Pas encore de feuille de service pour ce jour.' },
  dispoAnlegen:      { de: 'Dispo anlegen', en: 'Create call sheet', fr: 'Créer la feuille de service' },
  dispoOeffnen:      { de: 'Tagesdispo öffnen', en: 'Open call sheet', fr: 'Ouvrir la feuille de service' },
  checkin:           { de: 'Check-in', en: 'Check-in', fr: 'Présence' },
  bericht:           { de: 'Tagesbericht', en: 'Daily report', fr: 'Rapport journalier' },
  keinDrehtag:       { de: 'Noch kein Drehtag geplant.', en: 'No shoot day planned yet.', fr: 'Aucun jour de tournage prévu.' },
  drehplanAnlegen:   { de: 'Drehplan anlegen', en: 'Create schedule', fr: 'Créer le plan de tournage' },

  // Kachel 2: Zu tun
  zutun:             { de: 'Zu tun', en: 'To do', fr: 'À faire' },
  nichtsOffen:       { de: 'Nichts offen. Geprüft um {zeit}.', en: 'Nothing open. Checked at {zeit}.', fr: 'Rien en attente. Vérifié à {zeit}.' },
  weitere:           { de: '{n} weitere bis zum Drehende', en: '{n} more until wrap', fr: "{n} autres jusqu'à la fin du tournage" },
  weitereEins:       { de: '1 weiterer Punkt bis zum Drehende', en: '1 more until wrap', fr: "1 autre jusqu'à la fin du tournage" },
  alleAnzeigen:      { de: 'Alle {n} anzeigen', en: 'Show all {n}', fr: 'Tout afficher ({n})' },
  gruppeSofort:      { de: 'Heute und überfällig', en: 'Today and overdue', fr: "Aujourd'hui et en retard" },
  gruppeBald:        { de: 'Bis {datum}', en: 'Until {datum}', fr: "Jusqu'au {datum}" },
  ruhezeitTag:       { de: '{tag}: {n} Personen unter der Ruhezeit', en: '{tag}: {n} people below the rest period', fr: '{tag} : {n} personnes sous le repos minimal' },
  ruhezeitTagEins:   { de: '{tag}: 1 Person unter der Ruhezeit', en: '{tag}: 1 person below the rest period', fr: '{tag} : 1 personne sous le repos minimal' },
  arbeitszeitTag:    { de: '{tag}: {n} Personen über der Tagesarbeitszeit', en: '{tag}: {n} people over the daily working time', fr: '{tag} : {n} personnes au-delà du temps de travail journalier' },
  arbeitszeitTagEins: { de: '{tag}: 1 Person über der Tagesarbeitszeit', en: '{tag}: 1 person over the daily working time', fr: '{tag} : 1 personne au-delà du temps de travail journalier' },
  sammel:            { de: '{bereich}: {n} Punkte', en: '{bereich}: {n} items', fr: '{bereich} : {n} points' },
  laedtNicht:        { de: 'Das ließ sich gerade nicht laden.', en: 'This could not be loaded right now.', fr: 'Impossible à charger pour le moment.' },
  nochmal:           { de: 'Nochmal', en: 'Try again', fr: 'Réessayer' },

  // Kachel 5: Die nächsten Tage
  vorschau:          { de: 'Die nächsten Tage', en: 'The next days', fr: 'Les prochains jours' },
  nacht:             { de: 'Nacht', en: 'Night', fr: 'Nuit' },
  dispoKeine:        { de: 'Dispo: keine', en: 'Call sheet: none', fr: 'Feuille : aucune' },
  dispoAngelegt:     { de: 'Dispo: angelegt', en: 'Call sheet: created', fr: 'Feuille : créée' },
  dispoBestaetigt:   { de: 'Dispo: {a} von {b} bestätigt', en: 'Call sheet: {a} of {b} confirmed', fr: 'Feuille : {a} sur {b} confirmés' },
  keinWeiterer:      { de: 'Kein weiterer Drehtag geplant.', en: 'No further shoot day planned.', fr: 'Aucun autre jour de tournage prévu.' },
} satisfies Record<string, Text>

/** Platzhalter füllen: "{n} Szenen" mit { n: '160' } */
export const fuellen = (text: string, werte: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k) => (werte[k] ?? '').toString())
