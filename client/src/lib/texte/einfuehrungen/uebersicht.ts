import type { Schritt } from '@/lib/einfuehrung'

/** Einführungen: Hauptseite, Stammdaten, Aufgaben. */
export const uebersicht: Record<string, Schritt[]> = {
  // Dashboard der Filmprojekte (Plan "CutSheet Seitenaufbau - Dashboard",
  // Abschnitt Einführung): Ziele sind die Anker der Kacheln; fehlt eine, fällt
  // der Schritt weg. einfuehrungDashboard.test.ts hält die Ziele gegen die Anker.
  '': [
    {
      ziel: 'titel',
      nurMitZiel: true,
      titel: { de: 'Die Hauptseite deines Projekts', en: "Your project's main page", fr: 'La page principale de ton projet' },
      text: {
        de: 'Sie zeigt, was jetzt zählt: in der Vorbereitung, was noch fehlt, im Dreh den Tag, danach die Fertigstellung. Die Phase ergibt sich aus den Drehtagen.',
        en: 'It shows what matters now: what is missing in prep, the day while shooting, delivery after that. The phase follows from the shoot days.',
        fr: 'Elle montre ce qui compte : ce qui manque en préparation, la journée pendant le tournage, la finition ensuite. La phase découle des jours de tournage.',
      },
    },
    {
      ziel: 'tag',
      nurMitZiel: true,
      titel: { de: 'Der Tag', en: 'The day', fr: 'La journée' },
      text: {
        de: 'Zeiten, Ort, Wetter und Szenen aus der Dispo. Stehst du selbst darauf, stehen deine Zeiten zuerst. Steht dort kein Wetter, kommt die Vorhersage für das Motiv.',
        en: 'Times, place, weather and scenes from the call sheet. If you are on it, your times come first. Without weather there, the forecast for the location is shown.',
        fr: 'Horaires, lieu, météo et scènes de la feuille de service. Si tu y figures, tes horaires viennent en premier. Sans météo, la prévision pour le décor s’affiche.',
      },
    },
    {
      ziel: 'zutun',
      nurMitZiel: true,
      titel: { de: 'Zu tun', en: 'To do', fr: 'À faire' },
      text: {
        de: 'Was überfällig ist, heute oder in den nächsten 14 Tagen dran ist. Jede Zeile führt an die Stelle, an der man es erledigt. Vergangenes zählt nicht mit.',
        en: 'What is overdue, due today or within 14 days. Each line leads to where you fix it. Past items are not counted.',
        fr: "Ce qui est en retard, dû aujourd'hui ou sous 14 jours. Chaque ligne mène là où on le règle. Le passé ne compte pas.",
      },
    },
    {
      ziel: 'drehstand',
      nurMitZiel: true,
      titel: { de: 'Stand des Drehs', en: 'Shoot progress', fr: 'Avancement' },
      text: {
        de: 'Seiten, Tempo und ob die Tage reichen. Gestern gegen den Plan, wie er morgens stand.',
        en: 'Pages, pace and whether the days suffice. Yesterday against the plan as it stood that morning.',
        fr: "Pages, rythme et si les jours suffisent. Hier face au plan tel qu'il était le matin.",
      },
    },
    {
      ziel: 'vorbereitung',
      nurMitZiel: true,
      titel: { de: 'Vorbereitung', en: 'Preparation', fr: 'Préparation' },
      text: {
        de: 'Was bis zum ersten Drehtag fehlt, aus den Seiten gezählt, nicht von Hand abgehakt.',
        en: 'What is missing before day one, counted from the pages, not ticked by hand.',
        fr: 'Ce qui manque avant le premier jour, compté depuis les pages, pas coché à la main.',
      },
    },
    {
      ziel: 'vorschau',
      nurMitZiel: true,
      titel: { de: 'Die nächsten Tage', en: 'The next days', fr: 'Les prochains jours' },
      text: {
        de: 'Szenen, Motive und ob die Dispo bestätigt ist.',
        en: 'Scenes, locations and whether the call sheet is confirmed.',
        fr: 'Scènes, décors et si la feuille est confirmée.',
      },
    },
    {
      ziel: 'post',
      nurMitZiel: true,
      titel: { de: 'Postproduktion', en: 'Post-production', fr: 'Postproduction' },
      text: {
        de: 'Die laufende Phase, die letzte Fassung und offene Abnahmen.',
        en: 'The current phase, the latest cut and open approvals.',
        fr: 'La phase en cours, la dernière version et les validations en attente.',
      },
    },
    {
      ziel: 'abteilung',
      nurMitZiel: true,
      titel: { de: 'Deine Abteilung', en: 'Your department', fr: 'Ton département' },
      text: {
        de: 'Was die Szenen des Tages laut Breakdown von dir brauchen. Deine Abteilung kommt aus dem Stab.',
        en: "What the day's scenes need from you according to the breakdown. Your department comes from the crew list.",
        fr: "Ce que les scènes du jour demandent d'après le dépouillement. Ton département vient de la liste équipe.",
      },
    },
    {
      ziel: 'geld',
      nurMitZiel: true,
      titel: { de: 'Geld', en: 'Money', fr: 'Budget' },
      text: {
        de: 'Endstand, Abweichung und die Zuschläge von gestern. Nur für die Produktion.',
        en: "Estimated final cost, variance and yesterday's premiums. Production only.",
        fr: "Coût final, écart et majorations d'hier. Réservé à la production.",
      },
    },
    {
      ziel: 'termine',
      nurMitZiel: true,
      titel: { de: 'Termine', en: 'Events', fr: 'Rendez-vous' },
      text: {
        de: 'Die nächsten 14 Tage aus dem Kalender, ohne Drehtage.',
        en: 'The next 14 days from the calendar, without shoot days.',
        fr: 'Les 14 prochains jours du calendrier, sans les jours de tournage.',
      },
    },
    {
      ziel: 'neues',
      nurMitZiel: true,
      titel: { de: 'Neues', en: "What's new", fr: 'Nouveautés' },
      text: {
        de: 'Was in den letzten sieben Tagen Wichtiges dazugekommen ist.',
        en: 'Important additions in the last seven days.',
        fr: 'Les ajouts importants des sept derniers jours.',
      },
    },
    {
      ziel: 'arbeitsplatz',
      nurMitZiel: true,
      titel: { de: 'Alle Bereiche', en: 'All areas', fr: 'Tous les espaces' },
      text: {
        de: 'Aufklappen und anordnen; die Seitenleiste folgt.',
        en: 'Open and arrange; the sidebar follows.',
        fr: 'Ouvre et organise ; la barre latérale suit.',
      },
    },
    {
      ziel: 'anordnen',
      nurMitZiel: true,
      titel: { de: 'Ordnen und auswählen', en: 'Arrange and choose', fr: 'Organiser et choisir' },
      text: {
        de: 'Hier bringst du die Kacheln in deine Reihenfolge und blendest aus, was du nicht brauchst. Gilt für alle deine Projekte.',
        en: 'Put the tiles in your order here and hide what you do not need. Applies to all your projects.',
        fr: "Mets les tuiles dans ton ordre et masque ce dont tu n'as pas besoin. Vaut pour tous tes projets.",
      },
    },
    {
      ziel: 'hilfe',
      nurMitZiel: true,
      titel: { de: 'Jede Seite erklärt sich', en: 'Every page explains itself', fr: "Chaque page s'explique" },
      text: {
        de: 'Beim ersten Öffnen zeigt dir jede Seite so wie diese, wofür sie da ist, was ihre Teile tun und wohin deine Eingaben weiterwirken. Über das Fragezeichen holst du die Einführung jederzeit zurück; mit den Pfeiltasten blätterst du, Escape beendet sie.',
        en: 'The first time you open it, every page shows you like this one what it is for, what its parts do and where your entries carry over to. The question mark brings the introduction back at any time; the arrow keys page through it, Escape ends it.',
        fr: "À la première ouverture, chaque page te montre comme celle-ci à quoi elle sert, ce que font ses parties et où tes saisies se répercutent. Le point d'interrogation relance la présentation à tout moment ; les flèches la font défiler, Échap la termine.",
      },
    },
  ],
  'creator:': [
    {
      ziel: 'titel',
      titel: { de: 'Die Hauptseite deines Kanals', en: 'Your channel’s main page', fr: 'La page principale de ta chaîne' },
      text: {
        de: 'Hier landest du, wenn du das Projekt öffnest. Titel, Format und Kurzinhalt kommen aus den Stammdaten.',
        en: 'This is where you land when you open the project. Title, format and synopsis come from the project details.',
        fr: "C'est ici que tu arrives en ouvrant le projet. Titre, format et synopsis viennent des données du projet.",
      },
      wirktAuf: ['stammdaten'],
    },
    {
      ziel: 'naechstes',
      titel: { de: 'Was als Nächstes erscheint', en: 'What comes out next', fr: 'Ce qui sort ensuite' },
      text: {
        de: 'Das nächste noch nicht veröffentlichte Video mit Termin, seinem Stand und den Tagen bis dahin. Der Knopf öffnet es direkt. Den Termin legst du im Video unter "Zahlen" als geplante Veröffentlichung fest.',
        en: 'The next unpublished video with its date, its status and the days left. The button opens it directly. You set the date in the video under "Numbers" as the planned release.',
        fr: "La prochaine vidéo non publiée avec sa date, son état et les jours restants. Le bouton l'ouvre directement. Tu fixes la date dans la vidéo, sous « Chiffres », comme publication prévue.",
      },
      wirktAuf: ['creator', 'creator/redaktionsplan'],
    },
    {
      ziel: 'kennzahlen',
      titel: { de: 'Die Zahlen des Kanals', en: 'The channel’s figures', fr: 'Les chiffres de la chaîne' },
      text: {
        de: 'Videos und wie viele davon veröffentlicht sind, Aufrufe und gewonnene Abos über alle Videos, dazu die Sponsoring-Honorare. Ein Klick auf eine Kachel öffnet die Seite dahinter.',
        en: 'Videos and how many are published, views and subscribers gained across all videos, plus sponsorship fees. Click a tile to open the page behind it.',
        fr: "Les vidéos et combien sont publiées, les vues et abonnés gagnés sur toutes les vidéos, plus les cachets de sponsoring. Un clic sur une tuile ouvre la page correspondante.",
      },
      wirktAuf: ['creator', 'creator/performance', 'creator/kanal', 'creator/sponsoren'],
    },
    {
      ziel: 'fortschritt',
      titel: { de: 'Wie weit der Kanal ist', en: 'How far the channel is', fr: 'Où en est la chaîne' },
      text: {
        de: 'Wie viele Videos schon veröffentlicht sind und wie viele einen Termin haben. Ohne Termin steht ein Video in keinem Plan.',
        en: 'How many videos are already published and how many have a date. Without a date a video is in no plan.',
        fr: "Combien de vidéos sont déjà publiées et combien ont une date. Sans date, une vidéo ne figure dans aucun plan.",
      },
    },
    {
      ziel: 'schnellzugriff',
      titel: { de: 'Schnell dorthin, wo die Arbeit ist', en: 'Quickly to where the work is', fr: 'Vite là où est le travail' },
      text: {
        de: 'Videos, Ideen, Redaktionsplan, Kanal, Sponsoren und Budget. Strg+K öffnet von überall die Suche.',
        en: 'Videos, ideas, editorial plan, channel, sponsors and budget. Ctrl+K opens search from anywhere.',
        fr: 'Vidéos, idées, plan éditorial, chaîne, sponsors et budget. Ctrl+K ouvre la recherche depuis partout.',
      },
    },
    {
      ziel: 'arbeitsplatz',
      titel: { de: 'Dein Arbeitsplatz', en: 'Your workspace', fr: 'Ton espace de travail' },
      text: {
        de: 'Alle Bereiche des Kanals in deiner Reihenfolge. Mit "Anordnen" ziehst du Bereiche dorthin, wo sie für deine Arbeit hingehören - auch in eine andere Kategorie - und ganze Kategorien an ihrem Griff. Die Seitenleiste übernimmt das sofort, in allen deinen Creator-Projekten.',
        en: 'Every area of the channel in your order. With "Arrange" you drag areas to where they belong in your work - even into another category - and whole categories by their handle. The sidebar follows at once, in all your creator projects.',
        fr: "Tous les espaces de la chaîne dans ton ordre. Avec « Organiser », tu fais glisser les espaces là où ils ont leur place - même dans une autre catégorie - et des catégories entières par leur poignée. La barre latérale suit aussitôt, dans tous tes projets créateur.",
      },
    },
    {
      ziel: 'anordnen',
      titel: { de: 'Abschnitte einer Seite umstellen', en: 'Rearrange the sections of a page', fr: "Réorganiser les sections d'une page" },
      text: {
        de: 'Wo dieser Knopf erscheint, lassen sich die Abschnitte der Seite in eine eigene Reihenfolge bringen. Am Telefon: gedrückt halten, dann ziehen.',
        en: 'Wherever this button appears, the sections of the page can be put in your own order. On a phone: press and hold, then drag.',
        fr: 'Là où ce bouton apparaît, tu peux remettre les sections de la page dans ton propre ordre. Sur téléphone : maintiens appuyé, puis fais glisser.',
      },
    },
    {
      ziel: 'hilfe',
      titel: { de: 'Jede Seite erklärt sich', en: 'Every page explains itself', fr: "Chaque page s'explique" },
      text: {
        de: 'Beim ersten Öffnen zeigt dir jede Seite, wofür sie da ist, was ihre Teile tun und wohin deine Eingaben weiterwirken. Über das Fragezeichen holst du die Einführung jederzeit zurück; mit den Pfeiltasten blätterst du, Escape beendet sie.',
        en: 'The first time you open it, every page shows you what it is for, what its parts do and where your entries carry over to. The question mark brings the introduction back at any time; the arrow keys page through it, Escape ends it.',
        fr: "À la première ouverture, chaque page te montre à quoi elle sert, ce que font ses parties et où tes saisies se répercutent. Le point d'interrogation relance la présentation à tout moment ; les flèches la font défiler, Échap la termine.",
      },
    },
  ],

  // Stammdaten (Plan "CutSheet Seitenaufbau - Stammdaten", Abschnitt
  // Einführung, AP ST8): Ziele sind die Anker der sieben Abschnitte; fehlt
  // einer (Technik bei Creator, Geld und Absicherung unter der Produktion),
  // fällt der Schritt weg. stammdatenSeite.test.ts hält Ziele und Anker zusammen.
  stammdaten: [
    {
      ziel: 'titel',
      titel: { de: 'Alles über dein Projekt an einer Stelle', en: 'Everything about your project in one place', fr: 'Tout ton projet au même endroit' },
      text: {
        de: 'Was hier steht, gilt überall: in Dispo, PDFs, Verträgen und im Förderantrag. Was andere Seiten pflegen, siehst du hier mit Link.',
        en: 'What is entered here applies everywhere: call sheets, PDFs, contracts and the funding application. What other pages maintain is shown here with a link.',
        fr: "Ce qui est saisi ici vaut partout : feuilles de service, PDF, contrats et dossier de financement. Ce que d'autres pages gèrent s'affiche ici avec un lien.",
      },
    },
    {
      ziel: 'werk',
      titel: { de: 'Das Werk', en: 'The work', fr: "L'œuvre" },
      text: {
        de: 'Titel, Format, Laufzeit, Sprachen und Kurzinhalt. Neben der Laufzeit steht, wie lang das Drehbuch ungefähr ist und wie das FFG den Film einordnet.',
        en: "Title, format, running time, languages and synopsis. Next to the running time: the script's estimated length and how the German FFG classifies the film.",
        fr: "Titre, format, durée, langues et résumé. À côté de la durée : la longueur estimée du scénario et le classement selon le FFG allemand.",
      },
      wirktAuf: [''],
    },
    {
      ziel: 'koepfe',
      titel: { de: 'Wer es macht', en: 'Who makes it', fr: 'Qui le fait' },
      text: {
        de: 'Regie, Drehbuch, Produktion und Bildgestaltung kommen aus dem Stab. Wer fehlt, wird von hier aus im Stab angelegt. Dazu die Produktionsfirma.',
        en: 'Director, screenwriter, producer and cinematographer come from the crew list. Anyone missing is added to the crew from here. Plus the production company.',
        fr: "Réalisation, scénario, production et image viennent de la liste équipe. Qui manque y est ajouté d'ici. Plus la société de production.",
      },
      wirktAuf: ['drehplan', 'stabliste', 'besetzung'],
    },
    {
      ziel: 'zeitplan',
      titel: { de: 'Zeitplan', en: 'Schedule', fr: 'Calendrier' },
      text: {
        de: 'Drehtage je Unit aus dem Drehplan, Fertigstellung aus dem Postplan. Solange der Drehplan leer ist, trägst du hier den geplanten Zeitraum ein.',
        en: 'Shoot days per unit from the shooting schedule, completion from the post schedule. While the schedule is empty, enter the planned period here.',
        fr: "Jours de tournage par équipe d'après le plan de travail, achèvement d'après le planning de post. Tant que le plan est vide, saisis ici la période prévue.",
      },
      wirktAuf: ['budget'],
    },
    {
      // Nur bei Filmprojekten, ohne Anker fällt der Schritt weg
      ziel: 'technik',
      titel: { de: 'Technik', en: 'Technical', fr: 'Technique' },
      text: {
        de: 'Aufnahme- und Bildformat. Neue Kameraberichte und die Shotlist übernehmen sie.',
        en: 'Shooting format and aspect ratio. New camera reports and the shot list use them.',
        fr: "Format de tournage et format d'image. Les nouveaux rapports caméra et la liste des plans les reprennent.",
      },
      wirktAuf: ['kameraberichte', 'shotlist'],
    },
    {
      // Nur für die Produktion, ohne Anker fällt der Schritt weg. Kein "wirkt
      // auf": Der Abschnitt liest nur, was Budget und Versicherungen pflegen
      ziel: 'absicherung',
      titel: { de: 'Geld und Absicherung', en: 'Money and cover', fr: 'Financement et assurances' },
      text: {
        de: 'Herstellungskosten, Finanzierung, Förderer und Versicherungen auf einen Blick, mit Hinweis, wenn keine Versicherung den Dreh deckt. Nur für die Produktion.',
        en: 'Production cost, financing, funders and insurance at a glance, with a note when no insurance covers the shoot. Production only.',
        fr: "Coût de production, financement, aides et assurances d'un coup d'œil, avec un avertissement si aucune assurance ne couvre le tournage. Réservé à la production.",
      },
    },
    {
      ziel: 'regeln',
      titel: { de: 'Regeln des Projekts', en: 'Project rules', fr: 'Règles du projet' },
      text: {
        de: 'Calltime, Ruhezeit, Arbeitstage, Bundesland und Arbeitszeit. Bei jeder Regel steht, wo sie wirkt.',
        en: 'Call time, rest period, working days, federal state and working hours. Each rule shows where it applies.',
        fr: 'Heure de convocation, repos, jours ouvrés, Land et temps de travail. Chaque règle indique où elle agit.',
      },
      wirktAuf: ['tagesdispo', 'tagesbericht', 'konfliktradar', 'timesheets'],
    },
    {
      ziel: 'team',
      titel: { de: 'Wer im Projekt mitarbeitet', en: 'Who works on the project', fr: 'Qui travaille sur le projet' },
      text: {
        de: 'Eine Einladung ist ein Link mit einer Rolle - per Mail, kopiert oder als QR-Code zum Scannen am Set. Die Rolle legt fest, was jemand sehen und ändern darf: Admin, Produktion, Regie, Abteilungsleitung oder nur Lesen. Darunter stehen alle, die schon dabei sind.',
        en: 'An invitation is a link with a role - by email, copied or as a QR code to scan on set. The role decides what someone can see and change: admin, producer, director, head of department or read-only. Below are everyone already on board.',
        fr: "Une invitation est un lien avec un rôle - par e-mail, copié ou en QR code à scanner sur le plateau. Le rôle détermine ce que la personne peut voir et modifier : admin, production, réalisation, chef de département ou lecture seule. En dessous figurent tous ceux déjà présents.",
      },
    },
  ],

  // Aufgaben-Plan AU5, Abschnitt "Einführung" (ersetzt die vier Schritte von
  // vorher: "offen und erledigt" im Kopf und die Stufe "Abnahme" gibt es nicht mehr)
  aufgaben: [
    {
      ziel: 'titel',
      titel: { de: 'Was fällig ist', en: "What's due", fr: 'Ce qui est dû' },
      text: {
        de: 'Oben steht, was überfällig, heute und in den nächsten sieben Tagen fällig ist. Ein Klick auf eine Zahl zeigt genau diese Aufgaben.',
        en: 'At the top you see what is overdue, due today and due within seven days. Click a number to see exactly those tasks.',
        fr: 'En haut, tu vois ce qui est en retard, dû aujourd\'hui et dans les sept prochains jours. Un clic sur un chiffre affiche exactement ces tâches.',
      },
    },
    {
      ziel: 'ansichten',
      titel: { de: 'Meine, von mir, alle', en: 'Mine, created by me, all', fr: 'Les miennes, créées par moi, toutes' },
      text: {
        de: '"Meine" zeigt, was dir oder deiner Abteilung gehört. Nach Abteilung geordnet ist es die Liste für die Produktionsbesprechung.',
        en: '"Mine" shows what belongs to you or your department. Grouped by department, it is the list for the production meeting.',
        fr: '"Les miennes" montre ce qui revient à toi ou à ton département. Regroupée par département, c\'est la liste pour la réunion de production.',
      },
    },
    {
      ziel: 'neu',
      titel: { de: 'Eine Zeile, Enter', en: 'One line, Enter', fr: 'Une ligne, Entrée' },
      text: {
        de: 'Der Titel reicht. Was du gerade filterst, wird vorbelegt; den Rest trägst du im Detail ein.',
        en: 'The title is enough. Whatever you are filtering by is filled in; add the rest in the details.',
        fr: 'Le titre suffit. Ce que tu filtres est prérempli ; le reste se complète dans le détail.',
      },
    },
    {
      ziel: 'frist',
      titel: { de: 'Frist am Drehtag', en: 'Due date on the shoot day', fr: 'Échéance au jour de tournage' },
      text: {
        de: 'Hängt eine Aufgabe an einem Drehtag, kann ihre Frist "n Tage vorher" heißen. Wird der Drehtag verschoben, wandert die Frist mit.',
        en: 'If a task is linked to a shoot day, its due date can be "n days before". If the shoot day moves, the due date moves with it.',
        fr: 'Si une tâche est liée à un jour de tournage, son échéance peut être "n jours avant". Si le jour est déplacé, l\'échéance suit.',
      },
      wirktAuf: ['drehplan'],
    },
    {
      ziel: 'status',
      titel: { de: 'Vier Stufen', en: 'Four stages', fr: 'Quatre étapes' },
      text: {
        de: 'Offen, in Arbeit, zur Prüfung, erledigt. Zur Prüfung liegt sie bei der Person, die sie angelegt hat. Gelöschte liegen noch 30 Tage im Papierkorb.',
        en: 'Open, in progress, in review, done. In review, it waits for the person who created it. Deleted tasks stay in the bin for 30 days.',
        fr: 'Ouverte, en cours, à vérifier, terminée. À vérifier, elle attend la personne qui l\'a créée. Les tâches supprimées restent 30 jours dans la corbeille.',
      },
      wirktAuf: ['papierkorb'],
    },
  ],
}
