# WP59: Pushberichten van de oprichter (backend)

> Draft van regie, 2027-01-01. Wens Wouter 2027-01-01. Alleen backend; de schermen en de app-kant komen in WP60, na de merge van dit WP. Akkoord Wouter 2027-01-01, met de omslagfoto. A vult onderaan aan.

## Productdoel

De oprichter van een groep stuurt een kort bericht naar de telefoons van de leden van die groep. Wie erop tikt, komt meteen op de juiste plek in de app: een film of trailer, een album, een evenement (de afrekening in Geld) of de groep.

## Invarianten

**Wie stuurt, wie krijgt**
1. Alleen de oprichter van de groep stuurt, ziet de tellingen en ziet eerdere berichten. Een ander lid, ook een admin, krijgt `NOT_ALLOWED`; een niet-lid of onbekende groep `NOT_MEMBER`.
2. Een bericht gaat alleen naar wie lid is op het moment van versturen, niet naar de afzender zelf. Wie net is vertrokken of zijn account verwijdert, krijgt niets, ook niet als het versturen al loopt.
3. Een lid met twee telefoons krijgt het op allebei. Eén telefoon krijgt een bericht hooguit één keer.
4. Een telefoon hoort bij hooguit één account: dat van wie er het laatst op inlogde. Na uitloggen, meldingen uitzetten of account verwijderen gaat er niets meer heen.

**Het doel van de tik**
5. Het doel bestaat en hoort bij dezelfde groep, anders wordt het bericht geweigerd. De server maakt het doel uit een soort en een id. Hij neemt nooit een vrije link of een pad van de app aan.
6. De melding bevat alleen titel, tekst, doel en (als de oprichter dat aanzet) één foto. De server voegt zelf geen namen, adressen of bedragen toe.

**De foto (besluit Wouter 2027-01-01)**
- De foto is de omslag van het gekozen doel: van de film, de trailer of het album. Geen losse foto uploaden. Een evenement of de groep zonder omslag: geen foto.
- De telefoon haalt de foto op zonder in te loggen, en Expo, Apple en Google zien de link. De link geeft daarom alleen dat ene beeld, in klein formaat, en verloopt. A kiest hoe lang, en legt vast wat er gebeurt als de foto intussen uit het album is.
- Lukt de foto niet, dan komt het bericht gewoon zonder foto aan.
- iOS heeft er een extra onderdeel in de app voor nodig (Notification Service Extension); dat hoort bij WP60.

**Versturen**
7. Hooguit één keer: twee keer tikken, een herhaalde aanroep of een herstart geeft één bericht. Is onduidelijk of Expo een bericht heeft aangenomen, dan stuurt de server het niet opnieuw. Liever een gemiste melding dan een dubbele.
8. Niets mislukt stil. Per bericht ziet de oprichter naar hoeveel telefoons het ging, hoeveel er mislukten en of het nog loopt. Mislukt alles of ontbreekt de configuratie, dan staat dat erbij en krijgt de webmaster een mail.
9. "Verstuurd" betekent aangenomen door Apple of Google, niet gelezen. De uitkomst mag niet meer beloven.
10. Een proef gaat alleen naar de telefoons van de oprichter zelf, met dezelfde inhoud en hetzelfde doel. Hij telt niet als bericht en staat niet bij de eerdere berichten.
11. Vooraf ziet de oprichter hoeveel leden het bericht kunnen krijgen ("12 van de 15"). Alleen het aantal: niet wie meldingen uit heeft staan.
12. Er is een grens aan het aantal berichten en proeven per groep per dag. A kiest de getallen.

**Opruimen**
13. Een telefoon die volgens Apple of Google niet meer bestaat, wordt verwijderd.
14. Een verwijderde groep neemt haar berichten mee, een verwijderd account zijn telefoons. Een bericht van een vertrokken oprichter blijft, zonder verwijzing naar hem.
15. Een adres van een telefoon (push-token) komt nooit in een antwoord aan een client, in een log of in een mail.

## Edge cases + scope

- **In scope:**
  - een telefoon aanmelden en afmelden;
  - een proef en een bericht sturen, met titel en tekst verplicht en begrensd in lengte, en de omslag van het doel aan of uit;
  - het aantal bereikbare leden, en de lijst van eerdere berichten met hun uitkomst;
  - de keuzelijst van doelen: wat de bestaande reads (`films.list`, `albums.listByGroup`, `settlements.listByGroup`) al geven, hergebruiken;
  - de uitkomst ophalen bij Expo (ontvangstbewijzen, na ongeveer 15 minuten, weg na 24 uur).
- **Edge cases:**
  - Het doel is verwijderd nadat het bericht is verstuurd: de app toont dan zijn bestaande "is er niet"-scherm (WP60).
  - Uitloggen zonder internet: de telefoon kan zich niet afmelden. A kiest hoe invariant 4 dan blijft gelden.
  - Een sessie die elders eindigt, of een telefoon die maanden niet is gebruikt.
  - Dezelfde telefoon met eerst een dev-build en daarna de App Store-versie: het token kan gelijk blijven, dus dev kan dan een prod-telefoon bereiken.
  - Geen enkel lid bereikbaar: weigeren met een duidelijke reden, niet "verstuurd naar 0".
  - Een groep die tijdens het versturen wordt verwijderd of van oprichter wisselt.
- **Bewust niet:**
  - automatische meldingen (nieuwe foto's, een nieuw album);
  - een bericht aan één lid of aan alle groepen tegelijk; later versturen; een eigen foto uploaden; een ondertitel, teller op het app-icoon of knoppen in de melding;
  - een postvak in de app voor leden, leesbevestiging, intrekken;
  - een agenda of een scherm voor een evenement dat nog moet komen (zo'n bericht opent de groep);
  - de webapp.

## Risico-assessment

- **security/privacy: medium.** Tekst en push-token gaan via Expo (VS), Apple en Google. De tekst staat op een vergrendeld scherm. De privacytekst en de App Store-gegevens moeten mee (WP60, vóór de release).
- **ops: hoog.** Versturen kan stil mislukken en is niet terug te halen. Daarom invariant 7, 8 en 9, en een red-team na de audit.
- **external deps: medium.** Expo Push Service: gratis, 100 berichten per verzoek, 600 per seconde, 4096 bytes per bericht. Android loopt via Firebase (FCM).
- **multi-user/concurrency: medium.** Dubbel tikken, vertrekken tijdens het versturen, twee accounts op één telefoon.
- **data/schema-evolutie: medium.** Alleen nieuwe tabellen; geen bestaande rij verandert, geen backfill. Nieuwe verwijzingen horen in `MONITORED_FKS`.
- **ops-runbook-impact:** nieuwe env-var `EXPO_ACCESS_TOKEN` per deployment, met *Enhanced Security for Push Notifications* aan in Expo, zodat niemand met alleen een token kan sturen. Ontbreekt hij, dan mislukt versturen zichtbaar (geen terugval). B levert de sectie in `external-services.md`. Firebase en `google-services.json` horen bij WP60. Wouter maakt de accounts en sleutels aan en vult ze zelf in.

## Toegang

- Publieke functies die een groep, een doel of een bericht aannemen, krijgen elk een gate (invariant 1 en 5) en staan in een inventaristest.
- Aanmelden en afmelden gaat alleen over de telefoon van de ingelogde gebruiker. Andermans token overnemen kan alleen door het op dezelfde telefoon te hebben; A beschrijft wat een verzonnen of gestolen token hier kan aanrichten.

## Cross-refs

- cascade-matrix: nieuwe rijen bij U (account weg), G (groep weg), M (lid weg) en MON4; A werkt ze uit.
- WP21 (films), WP41 (afrekeningen), WP28 (oprichter en opvolging), WP29 (account verwijderen), WP38 (oprichtersacties).
- Oude code: geen. De oude app had geen push.
- Expo: docs.expo.dev/push-notifications/sending-notifications

## Acceptance

- Tests voor elke invariant, met Expo nagebootst: aangenomen, geweigerd, gedeeltelijk mislukt, time-out, 429, 5xx en een telefoon die niet meer bestaat.
- Audit, daarna een red-team op invariant 2, 4, 5, 7 en 15 en op de fotolink. Wouter leest de zwaarste bevindingen letterlijk.
- Gate op dev, samen met WP60: een echt bericht op een iPhone en een Android-telefoon, met de app dicht, op de achtergrond en open. Eén telefoon met de app verwijderd: de uitkomst klopt en de telefoon verdwijnt.

---

## Spec-criticus aanvullingen (A vult in)

