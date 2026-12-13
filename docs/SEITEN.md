# Die Seiten von CutSheet

Jede Seite der Oberfläche: was sie tut und wann man sie aufmacht.

Stand 21. Oktober 2026, 87 Seiten. Die Zuordnung Seite → Route stammt aus
`client/src/main.tsx`, die Beschreibung aus den API-Aufrufen der jeweiligen
Seite - nicht aus dem Gedächtnis.

Die Platzhalter in den Routen: `:id` ist das Projekt, `:companyId` die Firma,
`:token` ein Link aus einer Mail.

---

## Inhalt

- [1. Ohne Anmeldung](#1-ohne-anmeldung)
- [2. Übergreifend](#2-übergreifend)
- [3. Firma und Geld](#3-firma-und-geld)
- [4. Stoff und Drehbuch](#4-stoff-und-drehbuch)
- [5. Menschen](#5-menschen)
- [6. Planung](#6-planung)
- [7. Ressourcen](#7-ressourcen)
- [8. Am Drehtag](#8-am-drehtag)
- [9. Projektgeld](#9-projektgeld)
- [10. Postproduktion](#10-postproduktion)
- [11. Verwaltung des Projekts](#11-verwaltung-des-projekts)
- [12. Creator-Modus](#12-creator-modus)
- [13. Verwaltung der Anwendung](#13-verwaltung-der-anwendung)
- [14. Ohne Route](#14-ohne-route)

---

## 1. Ohne Anmeldung

Elf Seiten, die ohne Konto funktionieren. Fünf davon hängen an einem Token im
Pfad: Wer eine Dispo bestätigt, einen Vertrag unterschreibt, als Agentur
antwortet oder eine Fassung abnimmt, legt sich kein Konto an - er würde sonst
zurückmailen, und dann steht die Antwort in einem Postfach statt im Projekt.

| Seite | Route | Was sie tut |
|---|---|---|
| **Login** | `/login` | Anmeldung mit Mail und Passwort, zweiter Faktor wenn eingeschaltet. |
| **ForgotPassword** | `/forgot-password` | Fordert eine Mail mit Rücksetzlink an. |
| **ResetPassword** | `/reset-password/:token` | Neues Passwort über den Link aus der Mail. |
| **Impressum** | `/impressum` | Pflichtangaben nach § 5 DDG. |
| **Datenschutz** | `/datenschutz` | Datenschutzerklärung. |
| **Invite** | `/invite/:token` | Einladung in ein Projekt annehmen. Verlangt anders als die vier folgenden ein Konto - der Token sagt nur, zu welchem Projekt. |
| **PublicDispo** | `/dispo/:token` | Die eigene Tagesdisposition: Call-Zeit, eigene Zeiten (Abholung, Maske, Kostüm, Probe, am Set, Ende) und die eigene Fahrt, Motiv, Szenen, Wetter. Bestätigen mit einem Klick. |
| **VertragBestaetigen** | `/vertrag/:token` | Vertrag lesen, als PDF öffnen, zustimmen oder ablehnen. Name und Zeitpunkt werden festgehalten. |
| **CastingAntwort** | `/casting/:token` | Eine Agentur sieht die ausgeschriebenen Rollen und meldet Vorschläge mit Verfügbarkeit, Gage und Link auf Material. |
| **AbnahmeAnsicht** | `/abnahme/:token` | Der Auftraggeber sieht die Fassung, hinterlässt Anmerkungen mit Zeitstelle und nimmt ab oder verlangt eine Runde mehr. |
| **SetApp** | `/set` | Die Ansicht fürs Telefon am Set: heutige Dispo, Einstellungen, abhaken. |

**Anwendungsfall:** Alles, was nach außen geht. Die Produktion verschickt
einen Link, der Empfänger erledigt eine Sache und ist fertig. Niemand muss
erklären, wie man sich anmeldet.

---

## 2. Übergreifend

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **ProjectList** | `/` | Alle Projekte, anlegen, duplizieren, archivieren, löschen (nur mit getipptem Titel); Firmenzuordnung. | Beim Start. Der Einstieg in alles. |
| **Dashboard** | `/projects/:id` | Filmprojekte: Kopf mit Titel, Phase (Vorbereitung, Dreh, Post, Abschluss; folgt aus den Drehtagen), Stand und einer Zeile Zahlen, jede ein Link, dazu der Knopf "Tagesblatt" (PDF des Tages). Darunter Kacheln nach Phase und Rolle: Der Tag (Zeiten, die eigenen zuerst, Ort, Wetter aus der Dispo oder sonst die Vorhersage, Szenen, wer bestätigt hat), Zu tun (offene Punkte und Konfliktradar ohne Vergangenes, jede Zeile springt an die Stelle), Stand des Drehs (Seiten, Tempo, ob die Tage reichen, gestern gegen den festgehaltenen Plan, Filmlänge), Vorbereitung, Die nächsten Tage, Postproduktion, Deine Abteilung, Geld (nur Produktion), Termine, Neues; unten "Alle Bereiche", zugeklappt. Kacheln ordnen und ein- und ausblenden gilt je Konto. Creator-Projekte behalten ihre Übersicht. | Nach dem Öffnen eines Projekts - was heute zählt, bevor man ins Detail geht. |
| **Suche** | `/projects/:id/suche` | Volltextsuche über Szenen, Rollen, Besetzung, Stab und Motive; eine Figur bringt Darsteller, Szenen und Drehtage mit. | Wenn man weiß, wie etwas heißt, aber nicht, wo es steht. |
| **Aufgaben** | `/projects/:id/aufgaben` | Aufgaben des Projekts. Zuständig ist eine Person aus dem Stab, ein Mitglied mit Konto oder nur eine Abteilung. Eine Aufgabe hängt auf Wunsch an Szene, Drehtag, Motiv oder Rolle; ihre Frist ist ein Datum oder "n Tage vor Drehtag" und wandert dann mit dem Drehplan. Oben die Zählerzeile (überfällig, heute, nächste 7 Tage, zur Prüfung bei dir; ein Klick zeigt genau diese), darunter die Ansichten Meine, Von mir, Alle und Erledigt, Ordnen nach Frist, Abteilung, Person oder Bezug, Filter und Suche. Vier Stufen: offen, in Arbeit, zur Prüfung (bei der Person, die sie angelegt hat), erledigt. Detail mit allen Feldern; ändern darf, wer sie angelegt hat, wer zuständig ist, die Abteilung der Aufgabe und die Produktion, Nur-lesen sieht nur, was der eigenen Person zugewiesen ist. Fristen stehen im Kalender und im Kalender-Abo; für Zuständige mit Konto legt der Server bei Zuweisung und am Tag vor der Frist eine Meldung an (eine Anzeige dafür gibt es noch nicht, F8). An Drehtag, Motiv, Szene und Rolle steht ein Block "Aufgaben" mit Anlegen. | Für alles, was jemand tun muss und was sonst in einer Nachricht untergeht; nach Abteilung geordnet ist es die Liste für die Produktionsbesprechung. |
| **ActivityFeed** | `/projects/:id/aktivitaet` | Was im Projekt zuletzt passiert ist, chronologisch. | Montags: Was haben die anderen am Wochenende gemacht? |
| **Settings** | `/settings` | Eigenes Konto: Name, Passwort, zweiter Faktor, aktive Sitzungen, Anmeldeverlauf, Datenexport, Konto löschen. | Beim Einrichten und wenn ein Gerät verlorengeht. |

---

## 3. Firma und Geld

Die Firmenebene liegt über den Projekten. Sie gibt Zugriff auf Stammdaten der
Firma, ausdrücklich **nicht** auf Inhalte fremder Projekte.

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **Firma** | `/firma`, `/firma/:companyId` | Firmen anlegen, Adressbuch, Gagensätze, Mailvorlagen, Mitglieder, Firmenprofil. Oben die Karte **„Was anliegt"**: offene Punkte über alle Projekte. | Täglich als erstes - die Karte sagt, was ansteht. |
| **Rechnungen** | `/firma/:companyId/rechnungen` | Auftraggeber verwalten, Rechnungen anlegen, Positionen, festschreiben, stornieren, PDF, Umsatzsteuer-Voranmeldung. | Wenn eine Leistung erbracht ist. |
| **OffenePosten** | `/firma/:companyId/offene-posten` | Was offen ist, mit Altersstruktur. Zahlungen erfassen. **Mahnlauf** mit Stichtag: zeigt je Rechnung die Aufstellung aus Betrag, Verzugszinsen, Gebühr und Pauschale. | Wöchentlich. Und bevor man jemandem hinterhertelefoniert. |
| **Angebote** | `/firma/:companyId/angebote` | Angebote mit eigenem Nummernkreis (`A-2026-0001`), festschreiben, annehmen - daraus entsteht ein Rechnungsentwurf mit denselben Positionen. | Nach jeder Anfrage. |
| **Buchhaltung** | `/firma/:companyId/buchhaltung` | Einfache Tabelle als CSV und DATEV-Buchungsstapel, mit Prüfung davor. Angaben der Kanzlei, Basiszinssatz, Mahnwesen an/aus. | Monatlich oder vor dem Termin beim Steuerberater. |
| **Auswertungen** | `/firma/:companyId/auswertungen` | Umsatz je Monat, Auftraggeber und Projekt, Deckungsbeitrag und Marge. Zweiter Reiter: **Künstlersozialabgabe** je Person und Jahr. | Quartalsweise - und im Januar für die KSK-Meldung bis zum 31. März. |

---

## 4. Stoff und Drehbuch

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **Stammdaten** | `/projects/:id/stammdaten` | Das Projektblatt, das nichts doppelt hält: Was andere Seiten pflegen, steht hier mit Link. Kopf mit Titel, Format, Laufzeit und Phase; Sprungleiste mit dem Abschnitt, in dem man steht. Sieben Abschnitte: Das Werk (Titel, Format, Genre, Laufzeit mit Einordnung nach FFG § 40 und Länge aus dem Drehbuch, Sprachen, Herkunftsland, Status mit Phase laut Drehplan, Kurzinhalt), Wer es macht (Regie, Drehbuch, Produktion und Bildgestaltung aus dem Stab, dort auch anzulegen; Produktionsfirma mit Firmierung und Sitz; bei Werbe- und Imagefilm der Auftraggeber), Zeitplan (Drehtage je Unit aus dem Drehplan, sonst geplanter Zeitraum; Fertigstellung aus dem Postplan), Technik (Aufnahme- und Bildformat für Kameraberichte und Shotlist), Geld und Absicherung (nur Produktion, lesend: Herstellungskosten, Finanzierung, Förderer, Versicherungen, Hinweise), Regeln des Projekts (Calltime, Drehschluss, Ruhezeit, Währung, Bundesland, Arbeitstage, Arbeitszeit-Regel, Akzentfarbe, je mit "Wirkt auf"), Zugriff (Mitglieder, Einladungen). Wer was ändern darf, folgt der Rolle. Creator-Projekte ohne Technik, Geld und Phase. | Einmal am Anfang, danach zum Nachschlagen: wer es macht, wann gedreht wird, nach welchen Regeln. |
| **Drehbuch** | `/projects/:id/drehbuch` | Szenenliste mit Szenenkopf, Kurzbeschreibung, Achteln, Innen/Außen, Tag/Nacht, Motiv, Figuren und Requisiten. Import aus Datei. Mehrere Szenen auf einmal: löschen, Innen/Außen, Tageszeit, Motiv, Status, Drehtag, Cover-Set, Erzähltag, Figur hinzufügen oder entfernen. Im gesperrten Drehbuch: Nummer fest, Löschen heißt "entfällt" (grau, Filter, Zurückholen). Je Szene "Cover-Set" (Ausweichszene bei Schlechtwetter) und bei Nachtszenen "Tag für Nacht" (T/N), Erzähltag und Vorstopp (geschätzt aus der Seitenlänge, bis gestoppt). "Listen": Requisiten, Kostüm und Maske nach Erzähltag als PDF. | Nach dem ersten Buch - die Grundlage für alles Weitere. |
| **ScreenplayEditor** | `/projects/:id/screenplay-editor` | Drehbuch schreiben im Format, mit Blöcken, Notizen und PDF-Export (auch mit Anmerkungen). Fassungen (AP A3): Einlesen als neue Fassung mit Vorschau, Sperren ab Produktion, Liste mit Vergleich, Sternchen in Editor und PDF, Kopfzeile mit Fassung. | Wenn das Buch im Haus entsteht. |
| **Shotlist** | `/projects/:id/shotlist` | Einstellungen je Szene: Größe, Bewegung, Brennweite, Dauer, bester Take. Abhaken am Drehtag, PDF nach Szenen oder nach Drehtagen. | In der Auflösung mit der Regie, dann täglich am Set. |
| **SzenenKommentare** | `/projects/:id/kommentare` | Anmerkungen an einzelnen Szenen, auflösbar. | Wenn Regie und Produktion über eine Szene reden. |
| **Moodboard** | `/projects/:id/moodboard` | Bilder und Referenzen sammeln. | In der Entwicklung, für Look und Ausstattung. |
| **Pinboard** | `/projects/:id/pinboard` | Farbige Zettel im Raster, für alle im Projekt sichtbar. | Für alles, was in keine Liste passt. |

---

## 5. Menschen

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **Besetzung** | `/projects/:id/besetzung` | Figuren und ihre Darsteller, Gage, Agentur aus dem Adressbuch der Firma (Name und Kontakt folgen ihr; ohne Firma Text), Mail, Geburtsdatum, Foto. Mehrere Darsteller auf einmal: löschen, Agentur setzen. | Sobald die Besetzung steht. |
| **Komparsen** | `/projects/:id/komparsen` | Komparserie als Person oder Gruppe mit Kopfzahl, Tagessatz, Agentur aus dem Adressbuch der Firma und Abruf je Drehtag mit Anzahl; viele Namen auf einmal einfügen; mehrere auf einmal löschen, einem Drehtag zuordnen, Satz setzen. Die Kopfzahl geht in Dispo, Verpflegung, Check-in und Kalkulation. | Bei Massenszenen. |
| **Stabliste** | `/projects/:id/stabliste` | Der Stab nach Gewerk, mit Tages- oder Wochengage, Vor- und Abwicklungstagen, als PDF. Mit mehreren Units: je Person ihre Unit oder alle Units. Mehrere auf einmal: löschen, Abteilung, Unit, E-Mail-Adressen kopieren. | Beim Aufbau der Crew. |
| **Kontaktliste** | `/projects/:id/kontakte` | Alle Beteiligten an einem Ort, mit Agentur und deren Kontakt, Export als CSV und **vCard** fürs Telefon. | Vor dem ersten Drehtag - damit alle Nummern im Telefon sind. |
| **SperrtageKalender** | `/projects/:id/sperrtage` | Wann wer nicht kann, von Hand oder aus einem Termin der Art "Sperrtag". Fließt in den Konfliktradar. | Direkt nach der Besetzung, vor der Drehplanung. |
| **Agenturen** | `/projects/:id/agenturen` | Agenturen (auf Firmenebene geführt) und **Besetzungsanfragen** mit mehreren Rollen in einem Schreiben. Vorschläge einsammeln, nachfassen, übernehmen. | Im Casting, bevor die Besetzung steht. |
| **Vertraege** | `/projects/:id/vertraege` | Wer hat was unterschrieben. Verträge aus Vorlagen erzeugen (auch mit Agentur und deren Kontakt); ein Entwurf mit Lücken steht als "unvollständig" da und lässt sich neu füllen. "Prüfen und senden" zeigt den Text vor dem Versand, mit Lücken nur ausdrücklich. Link und Text jederzeit kopieren, unterschriebenes Exemplar am Vertrag hochladen. Zweiter Reiter: **Jugendarbeitsschutz** - prüft jeden Drehtag jedes Kindes gegen § 6 JArbSchG. | Sobald jemand zusagt. Und vor jedem Drehtag mit Kindern. |

---

## 6. Planung

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **Drehplan** | `/projects/:id/drehplan` | Drehtage anlegen (ein Zeitraum nur an Arbeitstagen, Wochenenden auf Wunsch), Szenen per Ziehen zuordnen, zwischen Tagen verschieben und innerhalb eines Tages umsortieren (Fund 265), Versionen, KI-Optimierung der Reihenfolge. Units anlegen (Name, Kürzel, Farbe), Unit-Wähler, Tage einer anderen Unit mit Kürzel ("2U Tag 1"). Status auch Drehfrei und Reisetag; geteilte Szenen als "12 (1/2)"; Summenzeile mit Wochenend-, Feiertags- und Nachtdrehs. | Das Herzstück der Vorbereitung. |
| **StaebchenplanNew** | `/projects/:id/staebchenplan` | Board zum Planen (AP A2): je Drehtag die Streifen mit Nummer, I/E, T/N, Schauplatz, Kurzbeschreibung, Motiv, Seiten, Zeit und Figurennummern, darunter die Tagesgrenze mit Summen, Sonnenstand und Warnung über der Tageslänge, ganz unten die Ablage. Markieren, Ziehen, Alt und Pfeil, Verschieben nach…, Tagesgrenze einfügen und entfernen, Banner, automatisch einteilen. Jede Unit als eigene Folge von Tagen, Unit-Wähler. Szene teilen (Teile mit eigenen Seiten, Hinweis, wenn sie nicht die ganze Szene ergeben), Tag tauschen mit und verschieben auf, Tagesarten an der Tagesgrenze, Summenzeile. Dieselben Tabellen wie der Drehplan. | Wenn man den Plan umwirft und sehen will, was das kostet. |
| **Terminkalender** | `/projects/:id/kalender` | Alle Termine des Projekts, Export als iCal fürs eigene Kalenderprogramm; Termine der Art "Meilenstein" stehen als Marke im Cashflow, Proben mit Personen im DOOD; ein "Sperrtag" mit Personen sperrt sie (Sperrtage, Konfliktradar). | Für alles neben dem Dreh: Besprechungen, Abgaben. |
| **Konfliktradar** | `/projects/:id/konfliktradar` | Prüft den Plan: Teile einer Szene, die nicht die ganze Szene ergeben, Szenen gar nicht eingeplant, leere Drehtage, mehrere Drehtage einer Unit an einem Datum, dieselbe Figur oder Person des Stabs am selben Datum in zwei Units, dasselbe Motiv in zwei Units, Tage nur mit Außenszenen ohne offenes Cover-Set, zu kurze Ruhezeiten, Besetzung an ihren Sperrtagen (seit Fund 262), Szenen ohne Motiv oder Figuren, Motive ohne Adresse, Drehtage ohne vorliegende Genehmigung, Budget gegen Finanzierung; seit AP D7 Jugendschutz aus der Dispo (Text und Paragraf der Jugendschutz-Seite), Dämmerungsszenen gegen das Licht am Motiv, entfallene Szenen im Plan, Personen ohne bestätigten Vertrag auf einer Dispo der nächsten 14 Tage und unvollständige Kalkulation (beides nur Produktion). Zwei Gruppen mit eigenem Zähler: Überschneidungen und Nicht verfügbar. | Nach jeder Änderung am Drehplan. |
| **DOOD** | `/projects/:id/dood` | Day-out-of-Days nach den Kürzeln der Branche (SW, W, WF, SWF, H, WD/PW, TR, R, FT): je Darsteller eine Zeile, je Kalendertag eine Spalte, über alle Units ("DT4 · 2U 1"). Haltetage nur, wo sie in der Besetzung eingeschaltet sind; Reisen aus Reise und Unterkunft, Proben aus dem Kalender. Darunter und in der CSV je Person Beginn, Ende und Summen. Der Wähler oben zeigt denselben Bericht für den Breakdown der Szenen (Fahrzeuge, Tiere, Requisite …), eine Zeile je Name, ohne Haltetage und Kosten. | Für Verträge, Gagen und Verfügbarkeitsanfragen. Rechnung in `server/src/lib/dood.ts`. |
| **ZeitAnalyse** | `/projects/:id/zeitanalyse` | Geplante gegen tatsächliche Drehzeit je Szene und Tag. | Nach ein paar Drehtagen: Sind wir im Plan? |
| **Motive** | `/projects/:id/motive` | Drehorte mit Adresse, Ansprechpartner, Eigentümer, Miete, Strom und Karte; Sets darin (aus der Szenenüberschrift), Krankenhaus, Basecamp, Crew-Parken, Anfahrt; Genehmigungen mit Status und Zeitraum; Sonnenstand für ein Datum; in der Liste Szenen, Sets, Vertrag und Genehmigung - und dem **Motivvertrag** je Motiv, auf dem Bildschirm unterschreibbar. | In der Motivsuche und vor jeder Genehmigung. |
| **Setplan** | `/projects/:id/setplan` | Grundrisse zeichnen: Kamera, Licht, Technik platzieren, als PDF. | Vor einem komplizierten Drehtag. |
| **Reise** | `/projects/:id/reise` | Reisen je Person mit **Verpflegungspauschalen** nach § 9 Abs. 4a EStG, Verkehrsmittel, Zeitraum mit erstem und letztem Arbeitstag vorbelegt, "Mittag gestellt" aus der Dispo; zweiter Reiter Unterkünfte mit Zimmerbelegung. | Bei jedem auswärtigen Dreh. |

---

## 7. Ressourcen

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **Equipment** | `/projects/:id/equipment` | Equipmentlisten je Drehtag oder Gewerk, mit Mietpreis je Tag, Woche oder pauschal und Status. | In der Vorbereitung, dann beim Packen. |
| **EquipmentKalender** | `/projects/:id/equipment-kalender` | Wann welches Gerät wo ist - findet Doppelbuchungen. | Wenn mehrere Projekte sich Technik teilen. |
| **Fahrzeuge** | `/projects/:id/fahrzeuge` | Fahrzeuge mit Kennzeichen, Plätzen und Fahrer aus dem Stab oder als Text; in der Fahrdispo der Tagesdispo wählbar. | Bei Fahrgemeinschaften und auswärtigen Drehs. |
| **CateringListe** | `/projects/:id/catering` | Wer isst was nicht - Unverträglichkeiten und Vorlieben, je Drehtag ausgewertet; ohne Dispo vorläufig aus Besetzung der Szenen und Stab. Eine Komparsengruppe zählt mit ihrer Kopfzahl des Tages. | Vor der Bestellung beim Caterer. |
| **Umweltdaten** | `/projects/:id/umweltdaten` | Tätigkeitsdaten für den CO2-Rechner der ökologischen Standards: Personenkilometer je Verkehrsmittel, Nächte, Fahrzeuge, Essen (davon vegetarisch und vegan), Strom, Drehtage, Personen - jede Zahl mit Quelle und Sprung dorthin. CSV und PDF. Kein eigener Rechner, keine Checkliste (wartet auf F10). | Vor und nach dem Dreh, für den Nachweis gegenüber der Förderung. |
| **Versicherungen** | `/projects/:id/versicherungen` | Policen mit Nummer, Laufzeit und Deckung. | Vor dem ersten Drehtag, und wenn ein Motiv den Nachweis verlangt. |

---

## 8. Am Drehtag

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **Tagesdispo** | `/projects/:id/tagesdispo`, `/tagesdispo/:dayId` | Die Disposition: Unit im Kopf, Stab der Unit, "Bei Schlechtwetter" mit den Cover-Sets eines Tages mit Außenszenen, General Call, geplanter Drehschluss mit Arbeitszeit-Befund, persönliche Zeiten, Szenen, Motiv, Wetter; Krankenhaus, Basecamp und Parken vom Motiv, Frühstück, Mittag, Temperaturen, Funkkanäle, Strom des Drehtags; Abteilungszeilen aus dem Breakdown; je Darsteller Abholung, Maske, Kostüm, Probe, am Set, Ende; Fahrdispo mit Fahrzeug, Fahrer und Mitfahrenden; Zeitplan der Szenen. Versand per Mail mit persönlichem Bestätigungslink, Links auch ohne Mail kopierbar; alle Zeiten verschieben mit Vorschau und Rückgängig. | Am Vortag, meist abends. |
| **DisposUebersicht** | `/projects/:id/dispos` | Alle Dispos: je Drehtag Call, geplanter Drehschluss, Szenen, Vorstopp, Stand von Versand und Bestätigungen. | Vor der Woche und am Vorabend. |
| **CheckinBoard** | `/projects/:id/checkin` | Wer ist da: alle von der Dispo des Tages, am Set abzuhaken; eine Komparsengruppe checkt mit Zahl ein ("38 von 40 da"). (Selbst einchecken über einen Link gibt es nicht, siehe Fund 79.) | Morgens am Set. |
| **Tagesbericht** | `/projects/:id/tagesbericht` | Was wirklich gedreht wurde: Szenen, Seiten, Zeiten, Pausen, Vorkommnisse, gedrehte Filmzeit gegen den Vorstopp, aufgelaufen mit Rest des Films. Als PDF. | Abends nach Drehschluss. |
| **Kameraberichte** | `/projects/:id/kameraberichte` | Takes je Einstellung mit Bewertung, Karten und Speicherplatz. | Am Set durch die Kamera-Assistenz. |
| **Continuity** | `/projects/:id/continuity` | Anschlüsse: Kostüm, Maske, Requisite je Szene, mit Foto und Erzähltag der Szene. | Am Set durch die Script/Continuity. |
| **Stundenzettel** | `/projects/:id/timesheets` | Arbeitszeiten je Drehtag oder je Person mit Pause, Fahrzeit, Überstunden und Befunden nach der Arbeitszeit-Regel (mit Fundstelle); Freigabe in Stufen (erfasst, geprüft, freigegeben, abgerechnet) mit Sammelfreigabe; Zuschlag in Euro und Lohnexport (nur freigegebene Zettel, mit den Befunden je Person) nur für die Produktion. | Täglich erfassen, am Monatsende exportieren. |

---

## 9. Projektgeld

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **Budget** | `/projects/:id/budget` | Kalkulation in Fassungen, im FFA-Schema mit elf Kostenarten und Rechenwerk (Handlungskosten, Reserve, Produzentenhonorar, Herstellungskosten) oder frei (ein negativer Preis heißt dort "Abzug", im FFA-Schema ist er abgelehnt); PDF und CSV im selben Aufbau; Finanzierungsplan mit Stand je Geldgeber, Raten, Lücke gegen die Herstellungskosten; Fassungen kopieren und vergleichen (Bildschirm, CSV, PDF); Zeitraum je Zeile, markierte Zeilen auf "Drehzeit"; je Zeile zurückgestellt und beigestellt, im Finanzierungsplan als zwei Zeilen aus der Kalkulation; Rückflussrang je Geldgeber; Reiter Regionaleffekt (Regionen, Anteile je Zeile, geforderter Effekt je Geldgeber, erfüllt oder nicht), deutsche Herstellungskosten und interne Kosten; Förderantrag-Export. Kosten aus dem Projekt übernehmen. | In der Kalkulation, dann bei jeder Änderung. |
| **Cashflow** | `/projects/:id/cashflow` | Je Woche oder Monat: Einnahmen aus den Raten, Ausgaben laut Plan aus den Budgetzeilen mit Zeitraum, Ausgaben laut Belegen, Saldo und Saldo aufgelaufen; Unterdeckung markiert, Drehbeginn, Drehende und Meilensteine als Marken, Nicht-Terminiertes mit Betrag darunter. CSV und PDF. | Bei der Finanzierung und wenn Raten oder Drehtage sich verschieben. |
| **Kostenstand** | `/projects/:id/kostenstand` | Plan gegen Ist je Kategorie, im FFA-Schema je Kostenart, aufklappbar je Zeile: Kalkulation, Ist, noch zu erwarten (überschreibbar, Zeile abschließbar), Endstand und Abweichung; mit Warnschwellen. Ausgaben mit Kostenart erfassen. | Wöchentlich während des Drehs. |

---

## 10. Postproduktion

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **Postplan** | `/projects/:id/postplan` | Phasen von Rohschnitt bis Mastering mit Terminen und Verantwortlichen. | Direkt nach dem letzten Drehtag. |
| **Musikliste** | `/projects/:id/musikliste` | Music Cues mit Timecode, Rechteinhaber und Lizenzstand. | Vor jeder Veröffentlichung - und für die GEMA. |
| **VFX** | `/projects/:id/vfx` | VFX-Einstellungen mit Aufwand, Dienstleister und Status. | Wenn Effekte vorkommen. |
| **Abnahme** | `/projects/:id/abnahme` | **Fassungen** (Rohschnitt bis final) mit Link und Länge; **Abnahmerunden** an den Auftraggeber. Anmerkungen abhaken, Abnahmeprotokoll als PDF. | Bei jeder Fassung, die rausgeht. |

---

## 11. Verwaltung des Projekts

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **Dateien** (Ablage) | `/projects/:id/ablage` | Genehmigungen, Versicherungsnachweise, Vertragsscans, Eingangsrechnungen. Nachweise mit Ablaufdatum melden sich 30 Tage vorher. | Immer, wenn Papier hereinkommt. |
| **Listen** | `/projects/:id/listen` | Einlesen als CSV: Stab, Besetzung, Komparserie - mit Vorschau vor dem Übernehmen. Ausgeben dazu Szenen und Drehplan. | Wenn Daten aus einer Tabelle kommen oder dorthin sollen. |
| **EmailCenter** | `/projects/:id/email` | Postausgang, Vorlagen, Empfängergruppen, Absenderidentität, Quittungen. | Wenn eine Mail nicht ankam - und zum Pflegen der Vorlagen. |
| **AuditLog** | `/projects/:id/audit` | Jede Änderung mit Zeitpunkt, Person und Inhalt. Sechs Filter, seitenweise, CSV-Ausleitung. | Wenn jemand fragt „wer hat das geändert". |
| **DatenschutzWerkzeuge** | `/projects/:id/datenschutz` | Auskunft nach Art. 15 DSGVO je Person als lesbare Tabellen und PDF (bis zu 16 Bereiche), dazu maschinenlesbar als JSON (Art. 20); Zugriffsübersicht, Anonymisieren. Nur für die Produktion. | Auf Verlangen einer betroffenen Person. |
| **Papierkorb** | `/projects/:id/papierkorb` | Alles, was im Projekt gelöscht wurde, 30 Tage lang wiederherstellbar; direkt nach dem Löschen auch über "Rückgängig" in der Meldung. | Nach einem Fehlklick. |
| **Abschluss** | `/projects/:id/abschluss` | Prüfliste aus acht Quellen: offene Rechnungen, unbestätigte Verträge, Abnahmen ohne Entscheidung, fehlende Bewilligungen, nicht abgerechnete Reisen, KSK, Agenturanfragen, abgelaufene Nachweise. Dazu die Aufbewahrungsfristen. | Wenn ein Projekt vorbei scheint. |

---

## 12. Creator-Modus

Für Videoprojekte ohne klassischen Drehplan. Ein Projekt im Creator-Modus
zeigt diese Seiten statt der Filmseiten.

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **CreatorVideos** | `/projects/:id/creator` | Alle Videos des Kanals mit Status. | Der Einstieg im Creator-Modus. |
| **CreatorVideo** | `/projects/:id/creator/:videoId` | Ein Video im Detail: Abschnitte, Sprechtext, Material, Clips, Checkliste. | Beim Bauen eines Videos. |
| **CreatorKanal** | `/projects/:id/creator/kanal` | Kanalübersicht und wiederkehrende Muster. | Monatlich. |
| **CreatorIdeen** | `/projects/:id/creator/ideen` | Ideenspeicher, aus einer Idee wird ein Video. | Wann immer etwas einfällt. |
| **CreatorRedaktionsplan** | `/projects/:id/creator/redaktionsplan` | Was wann erscheint. | Bei der Monatsplanung. |
| **CreatorSerien** | `/projects/:id/creator/serien` | Formate und Reihen. | Wenn ein Format wiederkehrt. |
| **CreatorTitel** | `/projects/:id/creator/titel` | Titel und Thumbnails durchspielen. | Vor der Veröffentlichung. |
| **CreatorSeo** | `/projects/:id/creator/seo` | Beschreibung, Schlagwörter, Kapitelmarken. | Vor der Veröffentlichung. |
| **CreatorSponsoren** | `/projects/:id/creator/sponsoren` | Sponsorenverträge, Integrationen, Fristen. | Bei bezahlten Platzierungen. |
| **CreatorRechte** | `/projects/:id/creator/rechte` | Musik, Material, Lizenzen je Video. | Vor jeder Veröffentlichung. |
| **CreatorClips** | `/projects/:id/creator/clips` | Kurzformate aus einem Video. | Nach der Veröffentlichung. |
| **CreatorChecklisten** | `/projects/:id/creator/checklisten` | Wiederkehrende Schritte vor dem Hochladen. | Bei jedem Video. |
| **CreatorPerformance** | `/projects/:id/creator/performance` | Zahlen aus YouTube: Aufrufe, Haltekurve. | Nach der Veröffentlichung. |

---

## 13. Verwaltung der Anwendung

| Seite | Route | Was sie tut | Wann man sie aufmacht |
|---|---|---|---|
| **AdminPanel** | `/admin`, `/admin/benutzer` | Alle Konten: anlegen, Rolle ändern, Passwort zurücksetzen, löschen; alle Projekte mit ihren Mitgliedern. | Nur als Administrator. |
| **AdminStats** | `/admin/stats` | Nutzung über alle Konten und Projekte. | Gelegentlich. |

---

## 14. Ohne Route

Zwei Dateien liegen unter `client/src/pages`, sind aber von nirgends
erreichbar - sie stehen in keiner Route und werden von keiner Datei
importiert. Sie landen deshalb auch nicht im Build.

| Datei | Zeilen | Befund |
|---|---|---|
| `Benutzerverwaltung.tsx` | 222 | Ältere, kleinere Benutzerverwaltung. Die Navigation zeigt auf `/admin`, und `AdminPanel` kann dasselbe und mehr. Offenbar abgelöst. Der Übersetzungsdurchgang hat ihr trotzdem eine Textdatei angelegt. |
| `ProjectTemplates.tsx` | 151 | Exportiert `TemplateSelector`, wird nirgends verwendet. |

**Zu entscheiden:** löschen oder anbinden. Beides ist vertretbar - deshalb
steht hier nur der Befund.

---

## Zum Nachprüfen

Diese Übersicht lässt sich jederzeit gegen den Code prüfen:

```bash
python3 scripts/routen-pruefen.py          # jeder API-Aufruf hat eine Route
python3 scripts/texte-pruefen.py client/src/pages/*.tsx   # feste Texte finden
python3 scripts/importe-pruefen.py         # Importe stimmen mit den Dateien überein
```
