import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

/** Texte zu Löschen mit Rückgängig, Rückfrage und Projekt löschen (Plan Kino-Ausbau, AP D2). */
export const loeschT = {
  geloescht: { de: '„{titel}“ gelöscht', en: '"{titel}" deleted', fr: '« {titel} » supprimé' },
  artGeloescht: { de: '{art} gelöscht', en: '{art} deleted', fr: '{art} supprimé' },
  imPapierkorb: {
    de: 'Liegt 30 Tage im Papierkorb.',
    en: 'Kept in the bin for 30 days.',
    fr: 'Reste 30 jours dans la corbeille.',
  },
  rueckgaengig: { de: 'Rückgängig', en: 'Undo', fr: 'Annuler' },
  zurueck: { de: '„{titel}“ ist zurück', en: '"{titel}" is back', fr: '« {titel} » est de retour' },
  artZurueck: { de: '{art} ist zurück', en: '{art} is back', fr: '{art} est de retour' },
  nichtZurueck: { de: 'Nicht zurückgeholt', en: 'Not restored', fr: 'Non restauré' },
  // Rückfrage
  weiter: { de: 'Fortfahren', en: 'Continue', fr: 'Continuer' },
  abbrechen: { de: 'Abbrechen', en: 'Cancel', fr: 'Annuler' },
  folgenTitel: { de: 'Was dabei mitgeht:', en: 'What goes with it:', fr: 'Ce qui part avec :' },
  // Drehtag löschen
  tagLoeschenTitel: { de: 'Drehtag {n} löschen?', en: 'Delete shoot day {n}?', fr: 'Supprimer le jour de tournage {n} ?' },
  tagLoeschenText: {
    de: 'Die Dispo kann schon verschickt sein. Alles liegt danach 30 Tage im Papierkorb.',
    en: 'The call sheet may already have been sent. Everything stays in the bin for 30 days.',
    fr: 'La feuille de service est peut-être déjà envoyée. Tout reste 30 jours dans la corbeille.',
  },
  folgeDispo: { de: 'die Dispo des Tags', en: 'the day’s call sheet', fr: 'la feuille de service du jour' },
  folgeTagesbericht: { de: 'der Tagesbericht', en: 'the daily report', fr: 'le rapport de tournage' },
  folgeCheckins: { de: 'die Check-ins', en: 'the check-ins', fr: 'les arrivées' },
  tagLoeschen: { de: 'Drehtag löschen', en: 'Delete shoot day', fr: 'Supprimer le jour' },
  // Projekt löschen
  projektTitel: { de: 'Projekt „{titel}“ löschen', en: 'Delete project "{titel}"', fr: 'Supprimer le projet « {titel} »' },
  projektText: {
    de: 'Das Projekt geht mit allem, was darin steht. Dafür gibt es keinen Papierkorb. Zum Bestätigen den Titel eintippen.',
    en: 'The project goes with everything in it. There is no bin for this. Type the title to confirm.',
    fr: 'Le projet part avec tout son contenu. Il n’y a pas de corbeille pour cela. Saisis le titre pour confirmer.',
  },
  projektFeld: { de: 'Titel des Projekts', en: 'Project title', fr: 'Titre du projet' },
  projektLoeschen: { de: 'Endgültig löschen', en: 'Delete for good', fr: 'Supprimer définitivement' },
} satisfies Record<string, Text>
