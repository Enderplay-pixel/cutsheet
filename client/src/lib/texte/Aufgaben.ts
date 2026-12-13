import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

export const aufgabenT = {
  statusOffen:    { de: 'Offen', en: 'Open', fr: 'Ouverte' },
  statusInArbeit: { de: 'In Arbeit', en: 'In progress', fr: 'En cours' },
  statusAbnahme:  { de: 'Abnahme', en: 'Client approval', fr: 'Validation client' },
  statusErledigt: { de: 'Erledigt', en: 'Done', fr: 'Terminée' },

  titel:             { de: 'Aufgaben', en: 'Tasks', fr: 'Tâches' },
  offenErledigt:     { de: '{offen} offen · {erledigt} erledigt', en: '{offen} open · {erledigt} done', fr: '{offen} ouvertes · {erledigt} terminées' },
  neuPlatzhalter:    { de: 'Neue Aufgabe - z. B. „Drehgenehmigung Stadtpark einholen“', en: 'New task - e.g. "Get the filming permit for the city park"', fr: "Nouvelle tâche - p. ex. « Obtenir l'autorisation de tournage au parc municipal »" },
  neueAufgabe:       { de: 'Neue Aufgabe', en: 'New task', fr: 'Nouvelle tâche' },
  zustaendig:        { de: 'Zuständig', en: 'Assignee', fr: 'Responsable' },
  zustaendigePerson: { de: 'Zuständige Person', en: 'Person responsible', fr: 'Personne responsable' },
  faelligAm:         { de: 'Fällig am', en: 'Due on', fr: 'Échéance le' },
  keineAufgaben:     { de: 'Noch keine Aufgaben', en: 'No tasks yet', fr: "Aucune tâche pour l'instant" },
  ersteAufgabe:      { de: 'Lege oben die erste Aufgabe für dein Team an.', en: "Create your team's first task above.", fr: 'Crée ci-dessus la première tâche de ton équipe.' },
  statusTitel:       { de: 'Status: {status} - klicken für nächsten Schritt', en: 'Status: {status} - click for the next step', fr: "Statut : {status} - clique pour passer à l'étape suivante" },
  ueberfaellig:      { de: 'überfällig', en: 'overdue', fr: 'en retard' },
  aufgabeLoeschen:   { de: 'Aufgabe löschen', en: 'Delete task', fr: 'Supprimer la tâche' },

  // Bezug und Frist am Drehtag (Aufgaben-Plan AU3)
  fristVorDrehtag:    { de: '{n} Tage vor Drehtag {nr}', en: '{n} days before shoot day {nr}', fr: '{n} jours avant le jour de tournage {nr}' },
  fristTagVorDrehtag: { de: '1 Tag vor Drehtag {nr}', en: '1 day before shoot day {nr}', fr: '1 jour avant le jour de tournage {nr}' },
  fristAmDrehtag:     { de: 'am Drehtag {nr}', en: 'on shoot day {nr}', fr: 'le jour de tournage {nr}' },
  drehtagOhneDatum:   { de: 'Drehtag {nr}, noch ohne Datum', en: 'Shoot day {nr}, no date yet', fr: 'Jour de tournage {nr}, pas encore de date' },
  drehtagAusgefallen: { de: 'Drehtag ausgefallen', en: 'Shoot day cancelled', fr: 'Jour de tournage annulé' },
  bezugSzene:         { de: 'Szene', en: 'Scene', fr: 'Scène' },
  bezugDrehtag:       { de: 'Drehtag', en: 'Shoot day', fr: 'Jour de tournage' },
  bezugMotiv:         { de: 'Motiv', en: 'Location', fr: 'Décor' },
  bezugRolle:         { de: 'Rolle', en: 'Character', fr: 'Rôle' },

  // Fristen im Projektkalender (Aufgaben-Plan AU4)
  kalenderFrist:      { de: 'Frist: {titel}', en: 'Due: {titel}', fr: 'Échéance : {titel}' },
} satisfies Record<string, Text>
