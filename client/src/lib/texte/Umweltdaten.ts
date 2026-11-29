import type { Lang } from '@/lib/i18n'

type Text = Record<Lang, string>

/** Umweltdaten (Plan Kino-Ausbau, AP E9). */
export const umweltT = {
  titel:      { de: 'Umweltdaten', en: 'Environmental data', fr: 'Données environnementales' },
  untertitel: { de: 'Tätigkeitsdaten für den CO2-Rechner, jede Zahl mit ihrer Quelle', en: 'Activity data for the carbon calculator, each figure with its source', fr: 'Données d’activité pour le calculateur carbone, chaque chiffre avec sa source' },
  hinweis:    { de: 'CutSheet ist kein CO2-Rechner. Die ökologischen Standards verlangen einen der dort genannten Rechner - hier steht, was du dort einträgst, so weit es in CutSheet erfasst ist.', en: 'CutSheet is not a carbon calculator. The ecological standards require one of the calculators they name - here is what you enter there, as far as it is recorded in CutSheet.', fr: 'CutSheet n’est pas un calculateur carbone. Les normes écologiques exigent l’un des calculateurs qu’elles citent - voici ce que tu y saisis, dans la mesure où c’est enregistré dans CutSheet.' },
  stand:      { de: 'Stand {datum}', en: 'As of {datum}', fr: 'Au {datum}' },
  csv:        { de: 'CSV', en: 'CSV', fr: 'CSV' },
  angabe:     { de: 'Angabe', en: 'Item', fr: 'Donnée' },
  wert:       { de: 'Wert', en: 'Value', fr: 'Valeur' },
  quelle:     { de: 'Quelle', en: 'Source', fr: 'Source' },
  nichts:     { de: 'Dazu steht noch nichts in CutSheet.', en: 'Nothing about this in CutSheet yet.', fr: 'Rien à ce sujet dans CutSheet pour l’instant.' },
} satisfies Record<string, Text>

/** Bereiche, mit dem, was man tun muss, damit dort etwas steht. */
export const bereichT: Record<string, { titel: Text; fehlt: Text; seite: string }> = {
  produktion:  { titel: { de: 'Produktion', en: 'Production', fr: 'Production' }, fehlt: { de: '', en: '', fr: '' }, seite: 'drehplan' },
  reisen:      { titel: { de: 'Reisen: Personenkilometer je Verkehrsmittel', en: 'Travel: passenger kilometres per means of transport', fr: 'Voyages : kilomètres-personne par moyen de transport' }, fehlt: { de: 'Reisen mit Verkehrsmittel und Kilometern eintragen', en: 'Enter trips with means of transport and kilometres', fr: 'Saisir les voyages avec moyen de transport et kilomètres' }, seite: 'reise' },
  naechte:     { titel: { de: 'Übernachtungen', en: 'Overnight stays', fr: 'Nuitées' }, fehlt: { de: 'Unterkünfte mit Belegung oder Reisen eintragen', en: 'Enter accommodation with rooms, or trips', fr: 'Saisir des hébergements avec chambres, ou des voyages' }, seite: 'reise' },
  fahrzeuge:   { titel: { de: 'Fahrzeuge', en: 'Vehicles', fr: 'Véhicules' }, fehlt: { de: 'Fahrzeuge eintragen', en: 'Enter vehicles', fr: 'Saisir les véhicules' }, seite: 'fahrzeuge' },
  verpflegung: { titel: { de: 'Verpflegung', en: 'Catering', fr: 'Restauration' }, fehlt: { de: 'Drehtage mit Dispo und Präferenzen im Catering eintragen', en: 'Enter shoot days with call sheets and catering preferences', fr: 'Saisir des jours avec feuille de service et préférences de restauration' }, seite: 'catering' },
  strom:       { titel: { de: 'Strom', en: 'Power', fr: 'Électricité' }, fehlt: { de: 'Strom je Drehtag in der Tagesdispo eintragen', en: 'Enter power per shoot day in the call sheet', fr: 'Saisir l’électricité par jour dans la feuille de service' }, seite: 'tagesdispo' },
}

export const einheitT: Record<string, Text> = {
  Tage: { de: 'Tage', en: 'days', fr: 'jours' },
  Personen: { de: 'Personen', en: 'people', fr: 'personnes' },
  km: { de: 'km', en: 'km', fr: 'km' },
  Reisen: { de: 'Reisen', en: 'trips', fr: 'voyages' },
  Nächte: { de: 'Nächte', en: 'nights', fr: 'nuits' },
  Fahrzeuge: { de: 'Fahrzeuge', en: 'vehicles', fr: 'véhicules' },
  Fahrten: { de: 'Fahrten', en: 'rides', fr: 'trajets' },
  Essen: { de: 'Essen', en: 'meals', fr: 'repas' },
  kWh: { de: 'kWh', en: 'kWh', fr: 'kWh' },
  Liter: { de: 'Liter', en: 'litres', fr: 'litres' },
}

/** Einzahl, wo es eine andere Form gibt. */
export const einheitEinsT: Record<string, Text> = {
  Tage: { de: 'Tag', en: 'day', fr: 'jour' },
  Personen: { de: 'Person', en: 'person', fr: 'personne' },
  Reisen: { de: 'Reise', en: 'trip', fr: 'voyage' },
  Nächte: { de: 'Nacht', en: 'night', fr: 'nuit' },
  Fahrzeuge: { de: 'Fahrzeug', en: 'vehicle', fr: 'véhicule' },
  Fahrten: { de: 'Fahrt', en: 'ride', fr: 'trajet' },
  Essen: { de: 'Essen', en: 'meal', fr: 'repas' },
  Liter: { de: 'Liter', en: 'litre', fr: 'litre' },
}

export const verkehrsmittelT: Record<string, Text> = {
  pkw: { de: 'Auto', en: 'Car', fr: 'Voiture' },
  sonstige: { de: 'Anderes Motorfahrzeug', en: 'Other motor vehicle', fr: 'Autre véhicule motorisé' },
  bahn: { de: 'Bahn', en: 'Train', fr: 'Train' },
  bus: { de: 'Bus', en: 'Bus', fr: 'Bus' },
  flug: { de: 'Flug', en: 'Plane', fr: 'Avion' },
}

export const stromquelleT: Record<string, Text> = {
  netz: { de: 'Netzstrom', en: 'Grid power', fr: 'Réseau' },
  oekostrom: { de: 'Ökostrom', en: 'Green power', fr: 'Électricité verte' },
  aggregat: { de: 'Aggregat', en: 'Generator', fr: 'Groupe électrogène' },
}

/** Angaben je Schlüssel; Häuser und Fahrzeugarten heißen, wie sie eingetragen sind. */
export const angabeT: Record<string, Text> = {
  drehtage: { de: 'Drehtage', en: 'Shoot days', fr: 'Jours de tournage' },
  stab: { de: 'Stab', en: 'Crew', fr: 'Équipe' },
  besetzung: { de: 'Besetzung', en: 'Cast', fr: 'Distribution' },
  komparserie: { de: 'Komparserie', en: 'Extras', fr: 'Figuration' },
  ohne_km: { de: 'Reisen ohne Kilometer', en: 'Trips without kilometres', fr: 'Voyages sans kilomètres' },
  ohne_haus: { de: 'Ohne eingetragene Unterkunft', en: 'Without accommodation entered', fr: 'Sans hébergement saisi' },
  summe: { de: 'Summe', en: 'Total', fr: 'Total' },
  fahrten: { de: 'Fahrten der Fahrdispo', en: 'Rides on the transport sheet', fr: 'Trajets de la feuille de transport' },
  essen: { de: 'Essen', en: 'Meals', fr: 'Repas' },
  vegetarisch: { de: 'davon vegetarisch', en: 'of which vegetarian', fr: 'dont végétariens' },
  vegan: { de: 'davon vegan', en: 'of which vegan', fr: 'dont végans' },
  essen_dispo: { de: 'Essen laut Dispo', en: 'Meals according to call sheet', fr: 'Repas selon la feuille de service' },
  ohne_angabe: { de: 'Drehtage ohne Angabe', en: 'Shoot days without entry', fr: 'Jours sans donnée' },
  ohne_quelle: { de: 'Quelle nicht angegeben', en: 'Source not given', fr: 'Source non indiquée' },
}

/** Woher die Zahl kommt. `{n}` steht nur, wo der Server eine Zahl mitgibt. */
export const quelleT: Record<string, Text> = {
  drehtage: { de: 'Drehplan, ohne Sperr-, Reserve-, Reise- und ausgefallene Tage', en: 'Schedule, without blocked, reserve, travel and cancelled days', fr: 'Plan de tournage, sans jours bloqués, de réserve, de voyage et annulés' },
  stab: { de: 'Stabliste, alle Einträge', en: 'Crew list, all entries', fr: 'Liste d’équipe, toutes les entrées' },
  besetzung: { de: 'Besetzung, alle Darstellenden', en: 'Cast, all performers', fr: 'Distribution, tous les interprètes' },
  komparserie: { de: 'Komparsen, Gruppen mit ihren Köpfen', en: 'Extras, groups with their heads', fr: 'Figurants, groupes avec leur effectif' },
  pkm: { de: 'Kilometer der Reisen mit diesem Verkehrsmittel, je Reise eine Person', en: 'Kilometres of the trips with this means of transport, one person per trip', fr: 'Kilomètres des voyages avec ce moyen, une personne par voyage' },
  ohne_km: { de: 'Reisen ohne Kilometerangabe - sie fehlen oben', en: 'Trips without kilometres - they are missing above', fr: 'Voyages sans kilomètres - ils manquent ci-dessus' },
  haus: { de: 'Reiter Unterkünfte, Belegung', en: 'Accommodation tab, rooms', fr: 'Onglet hébergements, chambres' },
  haus_reise: { de: 'Zeitraum der Reisen mit dieser Unterkunft, keine Zimmer eingetragen', en: 'Period of the trips with this accommodation, no rooms entered', fr: 'Période des voyages avec cet hébergement, aucune chambre saisie' },
  ohne_haus: { de: 'Zeitraum der Reisen ohne Unterkunft', en: 'Period of the trips without accommodation', fr: 'Période des voyages sans hébergement' },
  summe: { de: 'Summe der Zeilen darüber', en: 'Sum of the rows above', fr: 'Somme des lignes ci-dessus' },
  art: { de: 'Fahrzeuge, je Art', en: 'Vehicles, by type', fr: 'Véhicules, par type' },
  fahrten: { de: 'Fahrdispo aller Drehtage, ohne Kilometer', en: 'Transport sheet of all shoot days, without kilometres', fr: 'Feuille de transport de tous les jours, sans kilomètres' },
  essen: { de: 'Tageslisten aller Drehtage, je Person und Tag eines', en: 'Day lists of all shoot days, one per person and day', fr: 'Listes de tous les jours, un par personne et par jour' },
  vegetarisch: { de: 'Tageslisten, Präferenz vegetarisch', en: 'Day lists, preference vegetarian', fr: 'Listes du jour, préférence végétarien' },
  vegan: { de: 'Tageslisten, Präferenz vegan', en: 'Day lists, preference vegan', fr: 'Listes du jour, préférence végan' },
  essen_dispo: { de: 'Zahl der Essen in der Tagesdispo, von Hand', en: 'Number of meals on the call sheet, by hand', fr: 'Nombre de repas sur la feuille de service, à la main' },
  menge: { de: 'Strom des Drehtags in der Tagesdispo', en: 'Power of the shoot day on the call sheet', fr: 'Électricité du jour sur la feuille de service' },
  ohne_angabe: { de: 'Drehtage ohne Strommenge - sie fehlen oben', en: 'Shoot days without an amount - they are missing above', fr: 'Jours sans quantité - ils manquent ci-dessus' },
}
