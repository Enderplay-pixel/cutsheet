import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

/**
 * Texte der Stammdaten (Plan "CutSheet Seitenaufbau - Stammdaten", Abschnitt
 * Texte). Seit AP ST1 der Zeitplan, seit ST2 die Rechte, seit ST3 die Köpfe, seit ST4
 * Werk und Technik, seit ST5 die Produktionsfirma, seit ST6 der Auftraggeber, seit ST7 Geld
 * und Absicherung; die übrigen
 * Schlüssel und `masterT` kommen mit AP ST8 hierher.
 */
export const stammdatenT = {
  drehtage: { de: '{n} Drehtage · {von} bis {bis}', en: '{n} shoot days · {von} to {bis}', fr: '{n} jours de tournage · du {von} au {bis}' },
  drehtageEins: { de: '1 Drehtag · {von}', en: '1 shoot day · {von}', fr: '1 jour de tournage · {von}' },
  unitDrehtage: { de: '{unit}: {n} Drehtage · {von} bis {bis}', en: '{unit}: {n} shoot days · {von} to {bis}', fr: '{unit} : {n} jours de tournage · du {von} au {bis}' },
  unitDrehtageEins: { de: '{unit}: 1 Drehtag · {von}', en: '{unit}: 1 shoot day · {von}', fr: '{unit} : 1 jour de tournage · {von}' },
  imDrehplan: { de: 'Im Drehplan ändern', en: 'Change in the schedule', fr: 'Modifier dans le plan de travail' },
  geplant: { de: 'Geplant, solange der Drehplan keine Tage hat', en: 'Planned until the schedule has days', fr: "Prévu tant que le plan de travail n'a pas de jours" },
  kalendertage: { de: '{n} Kalendertage', en: '{n} calendar days', fr: '{n} jours calendaires' },
  fertigstellung: { de: 'Fertigstellung laut Postplan: {datum}', en: 'Completion per post schedule: {datum}', fr: 'Achèvement selon le planning de post : {datum}' },
  // Rechte (AP ST2): gleichlautend mit den Meldungen des Servers
  // (meldungFuerStufe in server/src/middleware/projectAuth.ts, MELDUNGEN in
  // server/src/lib/meldungenText.ts); stammdaten.test.ts hält beide zusammen
  nurProduktion: { de: 'Nur die Produktion kann das ändern.', en: 'Only production can change this.', fr: 'Seule la production peut modifier cela.' },
  nurRegie: { de: 'Nur Regie und Produktion können das ändern.', en: 'Only the director and production can change this.', fr: 'Seules la réalisation et la production peuvent modifier cela.' },
  // Die Technik ändern alle außer Nur-lesen (AP ST4)
  nurLesen: { de: 'Du hast nur Lesezugriff auf dieses Projekt.', en: 'You only have read access to this project.', fr: 'Tu as uniquement un accès en lecture à ce projet.' },
  // Köpfe aus dem Stab (AP ST3)
  regie: { de: 'Regie', en: 'Director', fr: 'Réalisation' },
  drehbuch: { de: 'Drehbuch', en: 'Screenplay', fr: 'Scénario' },
  produktion: { de: 'Produktion', en: 'Producer', fr: 'Production' },
  bildgestaltung: { de: 'Bildgestaltung', en: 'Cinematography', fr: 'Image' },
  ausStab: { de: 'Aus dem Stab wählen', en: 'Choose from crew', fr: "Choisir dans l'équipe" },
  neuImStab: { de: 'Neu im Stab anlegen', en: 'Add to crew', fr: "Ajouter à l'équipe" },
  nichtImStab: { de: 'Steht noch nicht im Stab.', en: 'Not in the crew list yet.', fr: 'Pas encore dans la liste équipe.' },
  inStabUebernehmen: { de: 'In den Stab übernehmen', en: 'Add to crew list', fr: 'Ajouter à la liste équipe' },
  drehbuchFehlt: { de: 'Ohne Drehbuch im Stab bleibt der Autor auf der Titelseite leer.', en: 'Without a screenwriter in the crew, the title page has no author.', fr: "Sans scénariste dans l'équipe, la page de titre n'a pas d'auteur." },
  // Das Werk und die Technik (AP ST4)
  abschnittTechnik: { de: 'Technik', en: 'Technical', fr: 'Technique' },
  laufzeitZiel: { de: 'Laufzeit (Ziel, Min.)', en: 'Running time (target, min)', fr: 'Durée (objectif, min)' },
  vorstoppGeschaetzt: { de: 'Aus dem Drehbuch geschätzt: {min} Min.', en: 'Estimated from the script: {min} min', fr: "Estimé d'après le scénario : {min} min" },
  vorstoppGestoppt: { de: 'Vorgestoppt: {min} Min.', en: 'Pre-timed: {min} min', fr: 'Minutage : {min} min' },
  ffgKurz: { de: 'Kurzfilm nach FFG § 40', en: 'Short film under FFG § 40', fr: 'Court métrage selon le FFG § 40' },
  ffgLang: { de: 'Programmfüllend nach FFG § 40', en: 'Feature length under FFG § 40', fr: 'Long métrage selon le FFG § 40' },
  ffgKinder: { de: 'Programmfüllend nur als Kinderfilm (FFG § 40)', en: "Feature length only as a children's film (FFG § 40)", fr: 'Long métrage seulement comme film pour enfants (FFG § 40)' },
  ffgWeder: { de: 'Weder Kurzfilm noch programmfüllend (FFG § 40)', en: 'Neither short nor feature length (FFG § 40)', fr: 'Ni court ni long métrage (FFG § 40)' },
  sprachen: { de: 'Sprachen', en: 'Languages', fr: 'Langues' },
  sprachenHinweis: { de: 'Mehrere mit Komma trennen', en: 'Separate several with commas', fr: 'Séparer par des virgules' },
  herkunftsland: { de: 'Herkunftsland', en: 'Country of origin', fr: "Pays d'origine" },
  aufnahmeformat: { de: 'Aufnahmeformat', en: 'Shooting format', fr: 'Format de tournage' },
  aufnahmeformatHinweis: { de: 'Neue Kameraberichte übernehmen es.', en: 'New camera reports use it.', fr: 'Les nouveaux rapports caméra le reprennent.' },
  bildformat: { de: 'Bildformat', en: 'Aspect ratio', fr: "Format d'image" },
  // Produktionsfirma (AP ST5)
  produktionsfirma: { de: 'Produktionsfirma', en: 'Production company', fr: 'Société de production' },
  firmaVerknuepfen: { de: 'Firma verknüpfen', en: 'Link company', fr: 'Lier une société' },
  firmaSitz: { de: 'Sitz: {ort}', en: 'Based in {ort}', fr: 'Siège : {ort}' },
  // Auftraggeber bei Werbe- und Imagefilm (AP ST6)
  auftraggeber: { de: 'Auftraggeber', en: 'Client', fr: 'Client' },
  erstFirma: { de: 'Erst eine Firma verknüpfen, dann ihre Kunden wählen.', en: 'Link a company first, then choose from its clients.', fr: "Lie d'abord une société, puis choisis parmi ses clients." },
  // Geld und Absicherung, nur für die Produktion (AP ST7)
  abschnittAbsicherung: { de: 'Geld und Absicherung', en: 'Money and cover', fr: 'Financement et assurances' },
  herstellungskosten: { de: 'Herstellungskosten', en: 'Production cost', fr: 'Coût de production' },
  finanzierung: { de: 'Finanzierung', en: 'Financing', fr: 'Financement' },
  kennzeichenFehlt: { de: '{n} zugesagte Förderungen ohne Kennzeichen', en: '{n} confirmed grants without reference', fr: '{n} aides accordées sans référence' },
  kennzeichenFehltEins: { de: '1 zugesagte Förderung ohne Kennzeichen', en: '1 confirmed grant without reference', fr: '1 aide accordée sans référence' },
  keineVersicherung: { de: 'Keine Versicherung eingetragen, Dreh ab {datum}.', en: 'No insurance entered, shoot from {datum}.', fr: 'Aucune assurance saisie, tournage à partir du {datum}.' },
  versicherungEndet: { de: 'Keine Versicherung läuft bis zum letzten Drehtag ({datum}).', en: 'No insurance runs until the last shoot day ({datum}).', fr: "Aucune assurance ne court jusqu'au dernier jour de tournage ({datum})." },
} satisfies Record<string, Text>
