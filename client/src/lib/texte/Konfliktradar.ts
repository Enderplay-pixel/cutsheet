import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

export const konfliktradarT = {
  titel:        { de: 'Konfliktradar', en: 'Conflict radar', fr: 'Radar des conflits' },
  untertitel:   { de: 'Automatische Projektprüfung · alle 30 Sek.', en: 'Automatic project check · every 30 sec.', fr: 'Vérification automatique du projet · toutes les 30 s' },
  neuPruefen:   { de: 'Neu prüfen', en: 'Check again', fr: 'Revérifier' },
  allesOk:      { de: 'Alles in Ordnung', en: 'All good', fr: 'Tout est en ordre' },
  keineKonflikte: { de: 'Keine Konflikte im Projekt gefunden.', en: 'No conflicts found in the project.', fr: 'Aucun conflit trouvé dans le projet.' },
  oeffnen:      { de: 'Öffnen', en: 'Open', fr: 'Ouvrir' },
  fehler:       { de: 'Fehler', en: 'Error', fr: 'Erreur' },
  fehlerMehr:   { de: 'Fehler', en: 'Errors', fr: 'Erreurs' },
  warnung:      { de: 'Warnung', en: 'Warning', fr: 'Avertissement' },
  warnungMehr:  { de: 'Warnungen', en: 'Warnings', fr: 'Avertissements' },
  hinweis:      { de: 'Hinweis', en: 'Note', fr: 'Remarque' },
  ueberschneidung: { de: 'Überschneidungen', en: 'Overlaps', fr: 'Chevauchements' },
  ueberschneidungHilfe: { de: 'Dasselbe an zwei Stellen zugleich - eines davon muss weichen.', en: 'The same thing in two places at once - one of them has to give way.', fr: 'La même chose à deux endroits en même temps - l’un des deux doit céder.' },
  nichtVerfuegbar: { de: 'Nicht verfügbar', en: 'Not available', fr: 'Indisponible' },
  nichtVerfuegbarHilfe: { de: 'Gesperrt, nicht genehmigt oder nicht erlaubt: Sperrtage, Genehmigungen, Jugendschutz.', en: 'Blocked, not permitted or not allowed: blocked days, permits, child protection.', fr: 'Bloqué, sans autorisation ou interdit : jours bloqués, autorisations, protection des mineurs.' },
  weitere:      { de: 'Weitere Prüfungen', en: 'Further checks', fr: 'Autres vérifications' },
  nichts:       { de: 'Nichts gefunden.', en: 'Nothing found.', fr: 'Rien trouvé.' },
  hinweisMehr:  { de: 'Hinweise', en: 'Notes', fr: 'Remarques' },
  vergangen:    { de: 'Vergangen ({n})', en: 'Past ({n})', fr: 'Passé ({n})' },
  vergangenHilfe: { de: 'Meldungen zu Tagen vor heute. Sie zählen in Seitenleiste und Hauptseite nicht mit.', en: 'Messages about days before today. They are not counted in the sidebar or on the main page.', fr: 'Messages sur des jours passés. Ils ne sont comptés ni dans la barre latérale ni sur la page principale.' },
} satisfies Record<string, Text>
