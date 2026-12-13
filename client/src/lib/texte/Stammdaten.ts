import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

/**
 * Texte der Stammdaten (Plan "CutSheet Seitenaufbau - Stammdaten", Abschnitt
 * Texte). Seit AP ST1 der Zeitplan, seit ST2 die Rechte, seit ST3 die Köpfe, seit ST4
 * Werk und Technik, seit ST5 die Produktionsfirma, seit ST6 der Auftraggeber, seit ST7 Geld
 * und Absicherung. Seit ST8 die Abschnitte, die Sprungleiste und alles, was
 * vorher als `masterT` in `lib/i18n.ts` stand (Schlüssel unverändert).
 */
export const stammdatenT = {
  // Kopf der Seite
  title: { de: 'Stammdaten', en: 'Master Data', fr: 'Données projet' },
  // Seit ST9 steht unter dem Titel die Zeile des Projekts statt des Untertitels
  phaseKopf: { de: 'Phase: {phase}', en: 'Phase: {phase}', fr: 'Phase : {phase}' },
  autoGespeichert: { de: 'Wird automatisch gespeichert', en: 'Saved automatically', fr: 'Enregistrement automatique' },
  gespeichert: { de: 'Gespeichert', en: 'Saved', fr: 'Enregistré' },
  speicherFehler: { de: 'Fehler beim Speichern', en: 'Could not save', fr: "Échec de l'enregistrement" },
  // Die sieben Abschnitte und die Sprungleiste (AP ST8)
  abschnittWerk: { de: 'Das Werk', en: 'The work', fr: "L'œuvre" },
  abschnittKoepfe: { de: 'Wer es macht', en: 'Who makes it', fr: 'Qui le fait' },
  abschnittZeitplan: { de: 'Zeitplan', en: 'Schedule', fr: 'Calendrier' },
  abschnittTechnik: { de: 'Technik', en: 'Technical', fr: 'Technique' },
  abschnittAbsicherung: { de: 'Geld und Absicherung', en: 'Money and cover', fr: 'Financement et assurances' },
  abschnittRegeln: { de: 'Regeln des Projekts', en: 'Project rules', fr: 'Règles du projet' },
  abschnittZugriff: { de: 'Zugriff', en: 'Access', fr: 'Accès' },
  abschnitte: { de: 'Abschnitte der Seite', en: 'Page sections', fr: 'Sections de la page' },
  // Das Werk
  labelTitle: { de: 'Titel', en: 'Title', fr: 'Titre' },
  phTitel: { de: 'Projekttitel', en: 'Project title', fr: 'Titre du projet' },
  labelFormat: { de: 'Format', en: 'Format', fr: 'Format' },
  labelStatus: { de: 'Status', en: 'Status', fr: 'Statut' },
  phaseLaut: { de: 'Laut Drehplan: {phase}', en: 'Per schedule: {phase}', fr: 'Selon le plan : {phase}' },
  labelGenre: { de: 'Genre', en: 'Genre', fr: 'Genre' },
  phGenre: { de: 'z.B. Drama, Thriller, Komödie', en: 'e.g. drama, thriller, comedy', fr: 'p. ex. drame, thriller, comédie' },
  laufzeitZiel: { de: 'Laufzeit (Ziel, Min.)', en: 'Running time (target, min)', fr: 'Durée (objectif, min)' },
  phMinuten: { de: 'z.B. 90', en: 'e.g. 90', fr: 'p. ex. 90' },
  vorstoppGeschaetzt: { de: 'Aus dem Drehbuch geschätzt: {min} Min.', en: 'Estimated from the script: {min} min', fr: "Estimé d'après le scénario : {min} min" },
  vorstoppGestoppt: { de: 'Vorgestoppt: {min} Min.', en: 'Pre-timed: {min} min', fr: 'Minutage : {min} min' },
  ffgKurz: { de: 'Kurzfilm nach FFG § 40', en: 'Short film under FFG § 40', fr: 'Court métrage selon le FFG § 40' },
  ffgLang: { de: 'Programmfüllend nach FFG § 40', en: 'Feature length under FFG § 40', fr: 'Long métrage selon le FFG § 40' },
  ffgKinder: { de: 'Programmfüllend nur als Kinderfilm (FFG § 40)', en: "Feature length only as a children's film (FFG § 40)", fr: 'Long métrage seulement comme film pour enfants (FFG § 40)' },
  ffgWeder: { de: 'Weder Kurzfilm noch programmfüllend (FFG § 40)', en: 'Neither short nor feature length (FFG § 40)', fr: 'Ni court ni long métrage (FFG § 40)' },
  sprachen: { de: 'Sprachen', en: 'Languages', fr: 'Langues' },
  sprachenHinweis: { de: 'Mehrere mit Komma trennen', en: 'Separate several with commas', fr: 'Séparer par des virgules' },
  herkunftsland: { de: 'Herkunftsland', en: 'Country of origin', fr: "Pays d'origine" },
  phLand: { de: 'Deutschland', en: 'Germany', fr: 'Allemagne' },
  labelSynopsis: { de: 'Kurzinhalt', en: 'Synopsis', fr: 'Synopsis' },
  phSynopsis: { de: 'Worum geht es in dem Film? (1-2 Sätze)', en: 'What is the film about? (1-2 sentences)', fr: 'De quoi parle le film ? (1-2 phrases)' },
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
  // Produktionsfirma (AP ST5)
  produktionsfirma: { de: 'Produktionsfirma', en: 'Production company', fr: 'Société de production' },
  phFirma: { de: 'Firmenname', en: 'Company name', fr: "Nom de l'entreprise" },
  firmaVerknuepfen: { de: 'Firma verknüpfen', en: 'Link company', fr: 'Lier une société' },
  firmaSitz: { de: 'Sitz: {ort}', en: 'Based in {ort}', fr: 'Siège : {ort}' },
  // Auftraggeber bei Werbe- und Imagefilm (AP ST6)
  auftraggeber: { de: 'Auftraggeber', en: 'Client', fr: 'Client' },
  erstFirma: { de: 'Erst eine Firma verknüpfen, dann ihre Kunden wählen.', en: 'Link a company first, then choose from its clients.', fr: "Lie d'abord une société, puis choisis parmi ses clients." },
  // Zeitplan (AP ST1)
  drehtage: { de: '{n} Drehtage · {von} bis {bis}', en: '{n} shoot days · {von} to {bis}', fr: '{n} jours de tournage · du {von} au {bis}' },
  drehtageEins: { de: '1 Drehtag · {von}', en: '1 shoot day · {von}', fr: '1 jour de tournage · {von}' },
  unitDrehtage: { de: '{unit}: {n} Drehtage · {von} bis {bis}', en: '{unit}: {n} shoot days · {von} to {bis}', fr: '{unit} : {n} jours de tournage · du {von} au {bis}' },
  unitDrehtageEins: { de: '{unit}: 1 Drehtag · {von}', en: '{unit}: 1 shoot day · {von}', fr: '{unit} : 1 jour de tournage · {von}' },
  imDrehplan: { de: 'Im Drehplan ändern', en: 'Change in the schedule', fr: 'Modifier dans le plan de travail' },
  drehplanAnlegen: { de: 'Drehplan anlegen', en: 'Create the shooting schedule', fr: 'Créer le plan de travail' },
  geplant: { de: 'Geplant, solange der Drehplan keine Tage hat', en: 'Planned until the schedule has days', fr: "Prévu tant que le plan de travail n'a pas de jours" },
  drehbeginn: { de: 'Drehbeginn', en: 'First shoot day', fr: 'Début du tournage' },
  drehschluss: { de: 'Drehschluss', en: 'Last shoot day', fr: 'Fin du tournage' },
  endeVorBeginn: { de: 'Drehschluss liegt vor dem Drehbeginn', en: 'The last shoot day is before the first', fr: 'La fin du tournage précède le début' },
  kalendertage: { de: '{n} Kalendertage', en: '{n} calendar days', fr: '{n} jours calendaires' },
  fertigstellung: { de: 'Fertigstellung laut Postplan: {datum}', en: 'Completion per post schedule: {datum}', fr: 'Achèvement selon le planning de post : {datum}' },
  // Technik (AP ST4)
  aufnahmeformat: { de: 'Aufnahmeformat', en: 'Shooting format', fr: 'Format de tournage' },
  aufnahmeformatHinweis: { de: 'Neue Kameraberichte übernehmen es.', en: 'New camera reports use it.', fr: 'Les nouveaux rapports caméra le reprennent.' },
  bildformat: { de: 'Bildformat', en: 'Aspect ratio', fr: "Format d'image" },
  // Geld und Absicherung, nur für die Produktion (AP ST7)
  herstellungskosten: { de: 'Herstellungskosten', en: 'Production cost', fr: 'Coût de production' },
  finanzierung: { de: 'Finanzierung', en: 'Financing', fr: 'Financement' },
  kennzeichenFehlt: { de: '{n} zugesagte Förderungen ohne Kennzeichen', en: '{n} confirmed grants without reference', fr: '{n} aides accordées sans référence' },
  kennzeichenFehltEins: { de: '1 zugesagte Förderung ohne Kennzeichen', en: '1 confirmed grant without reference', fr: '1 aide accordée sans référence' },
  keineVersicherung: { de: 'Keine Versicherung eingetragen, Dreh ab {datum}.', en: 'No insurance entered, shoot from {datum}.', fr: 'Aucune assurance saisie, tournage à partir du {datum}.' },
  versicherungEndet: { de: 'Keine Versicherung läuft bis zum letzten Drehtag ({datum}).', en: 'No insurance runs until the last shoot day ({datum}).', fr: "Aucune assurance ne court jusqu'au dernier jour de tournage ({datum})." },
  // Regeln des Projekts; jede Regel sagt, wo sie wirkt (AP ST8)
  wirktAuf: { de: 'Wirkt auf: {bereiche}', en: 'Affects: {bereiche}', fr: 'Agit sur : {bereiche}' },
  pdfs: { de: 'PDFs', en: 'PDFs', fr: 'PDF' },
  labelDefaultCall: { de: 'Standard-Calltime', en: 'Default Call Time', fr: "Heure d'appel par défaut" },
  wrap: { de: 'Standard-Drehschluss', en: 'Default wrap time', fr: 'Heure de fin par défaut (wrap)' },
  turnaround: { de: 'Mindest-Ruhezeit (Stunden)', en: 'Minimum turnaround (hours)', fr: 'Temps de repos minimum (heures)' },
  waehrung: { de: 'Währung', en: 'Currency', fr: 'Devise' },
  waehrungen: {
    EUR: { de: 'EUR - Euro', en: 'EUR - Euro', fr: 'EUR - Euro' },
    USD: { de: 'USD - US-Dollar', en: 'USD - US dollar', fr: 'USD - Dollar américain' },
    GBP: { de: 'GBP - Britisches Pfund', en: 'GBP - British pound', fr: 'GBP - Livre sterling' },
    CHF: { de: 'CHF - Schweizer Franken', en: 'CHF - Swiss franc', fr: 'CHF - Franc suisse' },
  } as Record<string, Text>,
  bundesland: { de: 'Bundesland (Feiertage)', en: 'Federal state (public holidays)', fr: 'Land (jours fériés)' },
  bundeslandKeins: { de: 'Keins - nur bundesweite Feiertage', en: 'None - only nationwide holidays', fr: 'Aucun - jours fériés nationaux seulement' },
  arbeitstage: { de: 'Arbeitstage', en: 'Working days', fr: 'Jours ouvrés' },
  arbeitstagName: { de: '{tag} ist ein Arbeitstag', en: '{tag} is a working day', fr: '{tag} est un jour ouvré' },
  arbeitstageHinweis: { de: 'Auf diesen Tagen legt der Stäbchenplan Drehtage an, ohne die Feiertage des Bundeslands.', en: 'The stripboard creates shoot days only on these days, without the public holidays of the federal state.', fr: 'Le tableau de bandes ne crée des jours de tournage que ces jours-là, sans les jours fériés du Land.' },
  akzent: { de: 'Akzentfarbe (Hex)', en: 'Accent colour (hex)', fr: "Couleur d'accent (hex)" },
  akzentWaehlen: { de: 'Akzentfarbe wählen', en: 'Choose accent colour', fr: "Choisir la couleur d'accent" },
  akzentHex: { de: 'Akzentfarbe als Hex-Wert', en: 'Accent colour as hex value', fr: "Couleur d'accent en hexadécimal" },
  // Zugriff: Einladungen und Mitglieder
  einladen: { de: 'Mitarbeiter einladen', en: 'Invite collaborators', fr: 'Inviter des collaborateurs' },
  einladenText: { de: 'Erstelle einen Einladungslink. Wer ihn öffnet, wird automatisch Mitglied dieses Projekts mit der gewählten Rolle.', en: 'Create an invitation link. Whoever opens it automatically becomes a member of this project with the selected role.', fr: "Crée un lien d'invitation. Toute personne qui l'ouvre devient automatiquement membre de ce projet avec le rôle choisi." },
  inviteRole: { de: 'Rolle', en: 'Role', fr: 'Rôle' },
  beschriftung: { de: 'Beschriftung der Einladung', en: 'Invitation label', fr: "Libellé de l'invitation" },
  phBeschriftung: { de: 'Beschriftung (optional)', en: 'Label (optional)', fr: 'Libellé (facultatif)' },
  emailFeld: { de: 'E-Mail-Adresse für die Einladung', en: 'Email address for the invitation', fr: "Adresse e-mail pour l'invitation" },
  phEmail: { de: 'E-Mail (optional - sendet Einladung direkt)', en: 'Email (optional - sends the invitation directly)', fr: "E-mail (facultatif - envoie l'invitation directement)" },
  createInvite: { de: 'Link erstellen', en: 'Create Link', fr: 'Créer lien' },
  laedt: { de: 'Laden…', en: 'Loading…', fr: 'Chargement…' },
  noInvites: { de: 'Keine aktiven Einladungen.', en: 'No active invitations.', fr: 'Aucune invitation active.' },
  copyLink: { de: 'Link kopieren', en: 'Copy link', fr: 'Copier lien' },
  showQr: { de: 'QR-Code anzeigen', en: 'Show QR code', fr: 'Afficher QR code' },
  erneutSenden: { de: 'Einladung erneut senden', en: 'Resend invitation', fr: "Renvoyer l'invitation" },
  deleteInvite: { de: 'Einladung löschen', en: 'Delete invitation', fr: 'Supprimer invitation' },
  versendet: { de: 'Einladung an {email} versendet', en: 'Invitation sent to {email}', fr: 'Invitation envoyée à {email}' },
  linkErstellt: { de: 'Link erstellt', en: 'Link created', fr: 'Lien créé' },
  keinMailserver: { de: 'E-Mail-Versand ist auf diesem Server nicht konfiguriert - teile den Link manuell.', en: 'Email sending is not configured on this server - share the link manually.', fr: "L'envoi d'e-mails n'est pas configuré sur ce serveur - partage le lien manuellement." },
  erneutAn: { de: 'Einladung erneut an {email} gesendet', en: 'Invitation resent to {email}', fr: 'Invitation renvoyée à {email}' },
  erneut: { de: 'Einladung erneut gesendet', en: 'Invitation resent', fr: 'Invitation renvoyée' },
  nichtGesendet: { de: 'Nicht gesendet', en: 'Not sent', fr: 'Non envoyée' },
  mitglieder: { de: 'Projektmitglieder', en: 'Project members', fr: 'Membres du projet' },
  removeMember: { de: 'Aus Projekt entfernen', en: 'Remove from project', fr: 'Retirer du projet' },
  entfernenFrage: { de: '{name} aus dem Projekt entfernen?', en: 'Remove {name} from the project?', fr: 'Retirer {name} du projet ?' },
} satisfies Record<string, Text | Record<string, Text>>
