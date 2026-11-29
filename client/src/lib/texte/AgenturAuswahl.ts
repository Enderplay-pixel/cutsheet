import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

export const agenturT = {
  keine:     { de: 'Keine Agentur', en: 'No agency', fr: 'Aucune agence' },
  nurText:   { de: '{name} (nicht im Adressbuch)', en: '{name} (not in the address book)', fr: '{name} (hors du carnet d’adresses)' },
  neu:       { de: 'Neue Agentur anlegen …', en: 'Add a new agency …', fr: 'Ajouter une agence …' },
  neuName:   { de: 'Name der neuen Agentur', en: 'Name of the new agency', fr: 'Nom de la nouvelle agence' },
  anlegen:   { de: 'Anlegen', en: 'Add', fr: 'Ajouter' },
  abbrechen: { de: 'Abbrechen', en: 'Cancel', fr: 'Annuler' },
  angelegt:  { de: 'Agentur im Adressbuch der Firma angelegt', en: 'Agency added to the company address book', fr: 'Agence ajoutée au carnet d’adresses de la société' },
  fehler:    { de: 'Nicht angelegt', en: 'Not added', fr: 'Non ajoutée' },
  ohneKontakt: { de: 'Ohne Mail und Telefon im Adressbuch', en: 'No email or phone in the address book', fr: 'Sans e-mail ni téléphone dans le carnet d’adresses' },
  agentur:   { de: 'Agentur', en: 'Agency', fr: 'Agence' },
} satisfies Record<string, Text>
