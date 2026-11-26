import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

/** Texte zum Speicherstand in der Kopfleiste und zur Rückfrage beim Verlassen (Plan Kino-Ausbau, AP D1). */
export const speicherT = {
  speichert: { de: 'Speichert…', en: 'Saving…', fr: 'Enregistrement…' },
  gespeichert: { de: 'Gespeichert', en: 'Saved', fr: 'Enregistré' },
  nichtGespeichert: { de: 'Nicht gespeichert - {grund}', en: 'Not saved - {grund}', fr: 'Non enregistré - {grund}' },
  keinServer: { de: 'Server nicht erreichbar', en: 'server not reachable', fr: 'serveur injoignable' },
  unbekannt: { de: 'unbekannter Fehler', en: 'unknown error', fr: 'erreur inconnue' },
  verwerfenTitel: { de: 'Änderungen verwerfen?', en: 'Discard changes?', fr: 'Abandonner les modifications ?' },
  verwerfenText: {
    de: 'Auf dieser Seite ist etwas geändert und noch nicht gespeichert. Wer jetzt weitergeht, verliert es.',
    en: 'Something on this page has changed and is not saved yet. Leaving now loses it.',
    fr: 'Quelque chose a été modifié sur cette page et n’est pas encore enregistré. En partant maintenant, c’est perdu.',
  },
  bleiben: { de: 'Bleiben', en: 'Stay', fr: 'Rester' },
  verwerfen: { de: 'Verwerfen', en: 'Discard', fr: 'Abandonner' },
} satisfies Record<string, Text>
