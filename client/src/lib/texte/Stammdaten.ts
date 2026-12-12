import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

/**
 * Texte der Stammdaten (Plan "CutSheet Seitenaufbau - Stammdaten", Abschnitt
 * Texte). Seit AP ST1 der Zeitplan, seit ST2 die Rechte; die übrigen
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
} satisfies Record<string, Text>
