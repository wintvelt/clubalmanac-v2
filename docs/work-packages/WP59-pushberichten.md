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
12. Er is een grens aan het aantal berichten en proeven per groep en per afzender per dag. A kiest de getallen.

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


> A, 2027-01-01. Geen oude code. Bronnen: `convex/` (`groups`, `films`, `settlements`, `images`, `http`, `accountDeletion`, `monitoring`, `lib/mailCover`, `lib/names`), [Expo: versturen](https://docs.expo.dev/push-notifications/sending-notifications), [Expo: FAQ](https://docs.expo.dev/push-notifications/faq), [Expo: `expo-notifications`](https://docs.expo.dev/versions/latest/sdk/notifications), [Clerk: sessies](https://clerk.com/docs/guides/secure/session-options), [Clerk: JWT-templates](https://clerk.com/docs/guides/sessions/jwt-templates), [Convex: geplande functies](https://docs.convex.dev/scheduling/scheduled-functions). Gelezen op 2027-01-01.

### A1. Wat de draft miste of anders is

1. **Een sessie die vanzelf afloopt is geen uitloggen.** Op prod loopt elke Clerk-sessie na hooguit 7 dagen af (Hobby, `external-services.md`). Zou de aanmelding daarmee stoppen, dan krijgt wie een week niet in de app was niets meer. Alleen zelf uitloggen en een ingetrokken sessie tellen (§A3).
2. **Eén vreemd token laat een heel verzoek mislukken.** Expo weigert een verzoek met tokens van twee projecten (`PUSH_TOO_MANY_EXPERIENCE_IDS`). Een lid dat zo'n token aanmeldt, legt dan elk bericht stil. Daarom één telefoon per verzoek (A-keuze 1).
3. **De foutteksten van Expo bevatten het token** (`"ExponentPushToken[…]" is not a registered…`). Het veld `message` gaat dus nergens heen: geen log, rij, antwoord of mail. Alleen de code.
4. **Expo kan zelf dubbel afleveren** ("at-least-once"). Dat is niet te voorkomen, wel te verbergen: elk bericht krijgt een eigen `collapseId` (iOS) en `tag` (Android), zodat een tweede levering de eerste vervangt.
5. **Expo raadt aan om een 5xx te herhalen; invariant 7 verbiedt dat.** Na een 5xx, een time-out of een netwerkfout is onbekend of het bericht is aangenomen. Alleen een 429 is zeker geweigerd en mag opnieuw.
6. **"Gelukt" heeft drie uitkomsten, niet twee.** Aangenomen, mislukt en onbekend. Zonder "onbekend" zou de teller liegen (invariant 9).
7. **Een ondertekende S3-link als foto lekt de bestandsnaam van de film** en het sleutel-id naar Expo, Apple en Google. De foto loopt daarom via een eigen route (§A7).
8. **Een pushfoto wordt niet gedraaid door de telefoon.** *Klein* heeft ruwe pixels met de stand ernaast (WP25). De stand moet in de pixels, zoals bij de uitnodigingsmail (`lib/mailCover.ts`).
9. **`films.replaceAll` geeft elke film een nieuw id.** Een eerder bericht over een film wijst daarna nergens meer naar; de app toont "is er niet". Geen fout, wel iets voor het runbook.
10. **Elke gebruiker kan een groep maken en is daar oprichter.** Versturen is dus niet alleen iets van Wouter. De ontvangers zijn altijd mensen die zelf lid werden.
11. **Op iOS blijft het token gelijk na verwijderen en opnieuw installeren.** Een ontvangstbewijs "bestaat niet meer" over een eerder bericht mag een telefoon die zich daarna opnieuw aanmeldde niet weghalen.
12. **Op Android verschijnt een melding niet als het kanaal onbekend is.** De server stuurt daarom geen `channelId`; WP60 zet het standaardkanaal in de app.
13. **Een grens per groep is te omzeilen**: een groep verwijderen wist haar berichten, en een nieuwe groep begint op nul. Daarom ook een grens per afzender, met een eigen telling (§A4).
14. **Eén geweigerd token lijkt op een kapotte sleutel.** Expo kan een verzoek voor een vreemd token weigeren met `UNAUTHORIZED`. Dat is pas een sleutelprobleem als er geen enkele telefoon doorkomt (§A6).

### A2. De publieke functies (contract voor WP60)

In `convex/push.ts`. `MessageId` is een id van `pushMessages`.

| Functie | Args | Antwoord |
|---|---|---|
| `register` (mutation) | `{ pushToken: string, sessionId: string }` | `string`: het aanmeld-id, door de app te bewaren |
| `unregister` (mutation) | `{ registrationId: string }` | `null`, altijd |
| `hasOtherPhones` (query) | `{ registrationId: string \| null }` | `boolean`: is er iets te stoppen |
| `stopOtherPhones` (mutation) | `{ registrationId: string \| null }` | `null`, altijd |
| `reach` (query) | `{ groupId }` | `{ members: number, reachable: number }` |
| `send` (mutation) | `{ groupId, requestId: string, title, body, target: Target, withPhoto: boolean }` | `MessageId` |
| `sendTest` (mutation) | `{ groupId, title, body, target: Target, withPhoto: boolean }` | `MessageId` |
| `list` (query) | `{ groupId }` | `Message[]`, nieuwste eerst, hooguit 50, zonder proeven |
| `get` (query) | `{ messageId }` | `Message`, ook van een proef |

`Target` is één van: `{ kind: "film", id }` (film én trailer, id van `films`), `{ kind: "album", id }`, `{ kind: "event", id }` (id van `settlements`), `{ kind: "group" }`.

`Message` heeft precies deze velden:

| Veld | Betekenis |
|---|---|
| `_id`, `title`, `body`, `sentAt` | `sentAt` in ms: de tik op Verstuur |
| `target` | `{ kind, id, name }`; `id` is tekst of `null` (groep); `name` is de naam van het doel bij het versturen en blijft staan als het doel weg is |
| `photo` | of er een foto meeging |
| `status` | `sending` (nog niet alle telefoons gehad), `checking` (wacht op Apple en Google), `done` |
| `total` | naar hoeveel telefoons het gaat |
| `accepted` | aangenomen door Apple of Google, niet "gelezen" |
| `failed` | zeker niet aangekomen |
| `unknown` | geen duidelijk antwoord; kan aangekomen zijn |
| `problem` | `null`, `NOT_CONFIGURED` (sleutelprobleem, §A6; kan al tijdens het versturen verschijnen en weer verdwijnen) of `NONE_ACCEPTED` (klaar, en geen enkele van de `total` telefoons aangenomen) |

Altijd `accepted + failed + unknown ≤ total`; bij `done` zijn ze gelijk. Een telefoon die tijdens het versturen afvalt (invariant 2, 4) gaat uit `total`. Vallen ze allemaal af, dan is het bericht `done` met `total` 0 en `problem` `null`: er is niets mislukt.

**Controles**, in deze volgorde; de eerste die faalt bepaalt de fout (`ConvexError { code }`) en er verandert niets:
1. Ingelogd, met een actief account (anders een fout, zoals elders).
2. Lid van de groep, anders `NOT_MEMBER` (ook een onbekende groep en een onbekend bericht). De oprichter, anders `NOT_ALLOWED`. De webmaster is geen uitzondering.
3. `send`: is deze `requestId` in deze groep al gebruikt, dan komt het id van dat bericht terug en gebeurt er verder niets, ook als de inhoud anders is of de daggrens bereikt is. Leeg of langer dan 100 tekens: `REQUEST_INVALID`.
4. `TITLE_REQUIRED`, `TITLE_TOO_LONG`, `TITLE_INVALID`, `BODY_REQUIRED`, `BODY_TOO_LONG`, `BODY_INVALID` (§A4).
5. Het doel bestaat en hoort bij deze groep, anders `TARGET_NOT_FOUND` (één code voor elke oorzaak).
6. Er is minstens één telefoon: bij `send` van een ander lid, bij `sendTest` van de oprichter zelf. Anders `NO_RECIPIENTS`.
7. De daggrens van de groep en die van de afzender: `DAILY_LIMIT`, één code voor beide.

`reach` telt leden zonder de oprichter zelf en zonder accounts die worden verwijderd. `reachable` zijn de leden daarvan met minstens één geldige telefoon.

### A3. Telefoons aanmelden en afmelden (invariant 3, 4)

- **Aanmelden** doet de app bij elke start met een ingelogde gebruiker en meldingen aan. Een `pushToken` heeft de vorm `ExponentPushToken[…]` of `ExpoPushToken[…]`, met 1 tot 100 letters, cijfers, `_` of `-` ertussen; anders `TOKEN_INVALID`. `sessionId` is het sessie-id van Clerk, 1 tot 100 tekens; anders `SESSION_INVALID`. De app geeft het mee omdat ons JWT-template het niet bevat.
- **Zelfde telefoon, zelfde account, zelfde sessie:** hetzelfde aanmeld-id, alleen het tijdstip schuift op. **Anders** (ander account, of opnieuw ingelogd): de oude aanmelding is weg en er komt een nieuw aanmeld-id. Beide schrijfwijzen van een token (`ExponentPushToken[x]` en `ExpoPushToken[x]`) zijn dezelfde telefoon.
- **Loopt er dan een bericht:** zelfde telefoon en zelfde account, dan gaat wat nog wacht (ook na een 429) naar de nieuwe aanmelding, één keer. Ander account: die telefoon valt af, en komt er niet weer bij als de eerste gebruiker terugkomt. Na een afmelding valt hij ook af.
- **Uitloggen zonder internet:** de app bewaart het aanmeld-id en roept `unregister` aan zodra er weer internet is. Dat werkt **zonder login**, want die is er dan niet meer. Omdat een nieuwe login een nieuw aanmeld-id geeft, kan een late afmelding nooit de aanmelding van een volgende gebruiker weghalen.
- **Sessie ingetrokken** (telefoon kwijt, *Revoke device* in Clerk): `/clerk-webhook` haalt bij `session.removed` en `session.revoked` de aanmeldingen met dat sessie-id van die gebruiker weg. `session.ended` en elk ander type doen niets: of `ended` ook bij vanzelf aflopen komt, staat niet in de documentatie (A1.1).
- **Andere telefoons stoppen:** een lid stopt met `stopOtherPhones` al zijn aanmeldingen, behalve die met het meegegeven aanmeld-id. Dat is het id dat de app op deze telefoon bewaart, of `null` als de meldingen hier uit staan. Het werkt ook voor een telefoon waarvan de sessie al voorbij is. Een wachtend bericht gaat er niet meer heen. Een onbekend id, een kapot id en het id van een ander account tellen als `null`, zonder verschil in antwoord; de aanmelding van dat andere account blijft. `hasOtherPhones` zegt met dezelfde regel of er iets te stoppen is: alleen ja of nee, geen aantal of toestel. Een aanmelding van meer dan 180 dagen telt niet. Beide vragen een login.
- **Grens daarvan:** een telefoon die nog is ingelogd, meldt zich bij de volgende start van de app weer aan. Voor een verloren telefoon hoort de sessie daar dus ook te eindigen (§A11). Aanvaard: met een aangepaste app kan dat na het intrekken nog zolang het toegangsbewijs geldt; daarna nog eens stoppen helpt.
- **Lang niet gebruikt:** een aanmelding die 180 dagen niet is ververst, krijgt niets meer en telt niet mee in `reach`. De opruimronde haalt hem weg.
- **Hooguit 10 telefoons per account.** Bij de elfde vervalt de langst niet gebruikte.
- **Account verwijderen:** vanaf de eerste stap (`users.deletion`) krijgt geen telefoon van hem nog iets.

**Een verzonnen of gestolen token**
- Lezen kan niemand ermee: een bericht gaat naar de telefoon achter het token, niet naar wie het aanmeldde.
- *Verzonnen*: Expo zegt "bestaat niet"; de aanmelding verdwijnt en telt als mislukt. Andere telefoons merken niets (A1.2).
- *Gestolen* (alleen van de telefoon zelf te halen; het staat in geen antwoord of log): de dief kan het onder zijn account zetten. De eigenaar mist dan berichten tot hij de app opent, en krijgt die van de groepen van de dief. De dief kan als oprichter van een eigen groep proeven naar die telefoon sturen, hooguit 20 per dag. Aanvaard: de eigenaar herstelt het door de app te openen of meldingen uit te zetten.
- Rechtstreeks via Expo sturen kan hij niet, door *Enhanced Security*.

### A4. Tekst en grenzen

| Wat | Grens | Waarom |
|---|---|---|
| `title` | 1 tot 50 tekens, één regel | past op een vergrendeld scherm |
| `body` | 1 tot 200 tekens, regeleinden mogen | ongeveer vier regels; met foto en doel ruim onder 4096 bytes, ook met alleen emoji |
| Berichten | 5 per groep en 10 per afzender, per 24 uur (glijdend) | ruim voor een club, een rem op een vergissing en op misbruik |
| Proeven | 40 per groep en 40 per afzender, per 24 uur (glijdend), apart geteld | genoeg om een tekst bij te schaven en te testen (20 was te krap, besluit Wouter 2027-01-02) |
| Mails aan de webmaster | 3 per 24 uur (glijdend), over alle groepen | een storing raakt elk bericht; de eerste mails zeggen genoeg |
| Bewaren | 1 jaar na versturen | besluit Wouter 2 |

Tekens zijn codepunten. Witruimte aan begin en eind gaat eraf, `\r\n` wordt `\n`, en elke regel volgt de tekenregel van namen (`hasForbiddenChar`), plus geldige Unicode. Elk bericht telt voor de daggrens, ook een mislukt bericht en een bericht van een vorige oprichter; een geweigerde of herhaalde aanroep niet.

De telling per afzender loopt over al zijn groepen. Een groep verwijderen, overdragen of verlaten, of de opruimronde, zet hem niet terug. Alleen zijn account verwijderen wist hem; wie dat doet, is ook zijn foto's en groepen kwijt. De telling van de mails hangt aan geen groep, bericht of persoon.

### A5. Wat er naar Expo gaat

`POST https://exp.host/--/api/v2/push/send`, met `Authorization: Bearer <EXPO_ACCESS_TOKEN>` op elk verzoek, ook bij de ontvangstbewijzen. Per bericht precies deze velden:

| Veld | Waarde |
|---|---|
| `to` | één token |
| `title`, `body` | de tekst van de oprichter, na §A4 |
| `data` | precies `{ kind, groupId, id }`; `id` is `null` bij de groep |
| `sound`, `priority` | `"default"` (anders is iOS stil), `"high"` (anders wacht een slapende Android) |
| `ttl` | 259200 (3 dagen; Expo bewaart anders 4 weken) |
| `collapseId`, `tag` | het id van het bericht (A1.4) |
| `richContent`, `mutableContent` | alleen met foto: `{ image: <link> }` en `true` |

Geen `subtitle`, `badge`, `channelId` of iets anders. Op een andere omgeving dan prod (`CLUBALMANAC_STAGE` is niet `prod`) begint de titel met `[dev] `: een dev-bericht kan op een telefoon met de App Store-versie komen, en is dan herkenbaar.

### A6. Versturen en de uitkomst (invariant 2, 7, 8, 9)

- **Wie:** de ontvangers staan vast op het moment van de tik. Vlak vóór het verzoek van elke telefoon, ook vóór een herhaling, controleert de server opnieuw: de groep en het bericht bestaan, de ontvanger is nog lid en zijn account is actief, en de aanmelding is nog dezelfde. Klopt er iets niet, dan valt die telefoon af zonder fout. Wie na de tik lid wordt of zich aanmeldt, krijgt het niet.
- **Wisselt de groep van oprichter** tijdens het versturen, dan loopt het bericht door: het was toegestaan toen hij tikte. De nieuwe oprichter ziet het in de lijst, de oude niet meer.
- **De foto-stap stopt:** na een minuut gaat het bericht zonder foto. Een kopie die daarna nog komt, gaat meteen weg; het bericht gaat niet nog eens.
- **Vastleggen vóór versturen:** dat een telefoon aan de beurt is, staat in de database vóór het verzoek de deur uit gaat. Stopt de server daarna, dan is die telefoon "onbekend" en krijgt hij het niet nog eens. Convex start een action nooit zelf opnieuw.

| Antwoord van Expo | Gevolg |
|---|---|
| ticket `ok` met id | wacht op het ontvangstbewijs |
| ticket `error` | `failed`; bij `DeviceNotRegistered` ook de aanmelding weg |
| HTTP 429 | zeker niet aangenomen: opnieuw met oplopende wachttijd, hooguit 4 pogingen in totaal, binnen een uur; daarna `failed` |
| andere 4xx | `failed`, niet opnieuw; 401, 403 of `UNAUTHORIZED`: de sleutel is geweigerd |
| 5xx, netwerkfout, geen antwoord na 30 seconden, onleesbaar antwoord, ticket zonder id | `unknown`, niet opnieuw |
| ontvangstbewijs `ok` | `accepted` |
| ontvangstbewijs `error` | `failed`; bij `DeviceNotRegistered` ook de aanmelding weg, tenzij die na het versturen is ververst (A1.11) |
| geen ontvangstbewijs binnen 24 uur | `unknown` |

- **Ontvangstbewijzen** haalt de server na 15 minuten op, en voor wat er nog niet is later opnieuw, hooguit 10 keer tot 24 uur na het versturen. Die aanroep mag wel herhaald worden.
- **Niet te laat:** wat een uur na de tik nog niet is verstuurd, gaat niet meer weg en is `failed`.
- **Sleutelprobleem (`NOT_CONFIGURED`)**: de sleutel ontbreekt of is geweigerd, en geen enkele telefoon is aangenomen of heeft een ticket waarvan de uitkomst nog kan komen. Eén weigering tussen geslaagde telefoons is dus één mislukte telefoon: geen `problem`, geen mail.
- **Ontbreekt de sleutel of wordt hij geweigerd bij de ontvangstbewijzen**, dan kan de uitkomst van de tickets zolang niet komen. Is er nog niets aangenomen, dan staat `NOT_CONFIGURED` er meteen na die ronde, terwijl `status` `checking` blijft. De rondes gaan door; lukt er een, dan verdwijnt het. Herstelt de sleutel niet, dan zijn de tickets na 24 uur `unknown`.
- **Ontbreekt `EXPO_ACCESS_TOKEN`** (of is hij leeg) bij het versturen: geen verzoek naar Expo, alles `failed`, `done`, `NOT_CONFIGURED`.
- **Mail aan `WEBMASTER_EMAILS`**, hooguit één per bericht, als het klaar is, en niet bij een proef of bij `total` 0: bij `NOT_CONFIGURED`, bij `NONE_ACCEPTED`, en als een telefoon mislukte op `InvalidCredentials` of `MismatchSenderId`. Dat laatste treft alle telefoons van één soort en is onze fout, terwijl de andere soort gewoon werkt. In de mail: het id van het bericht, de tijd, de aantallen en de codes. Geen titel, tekst, naam of token. Boven de 3 per 24 uur (§A4) gaat er geen mail; wat erin zou staan, staat in het log.
- **Na afloop** blijven alleen de aantallen. Zolang een bericht loopt, staat per telefoon een rij in `pushDeliveries`; bij `done` zijn die weg.
- **Vangnet:** elk uur sluit een ronde berichten af die zijn blijven hangen (§A9). Hij verstuurt nooit iets, en werkt alle open berichten af, ook als het er meer zijn dan één ronde aankan; berichten die nog gewoon lopen houden de rest niet tegen. Zo is elk bericht binnen 26 uur `done`.

### A7. De foto

- **Wanneer:** `withPhoto` is waar en het doel is een film, trailer of album met een omslag. Anders gaat het bericht zonder foto, zonder fout. Bij een album moet de omslag in dat album staan en niet gemeld zijn (`flaggedAt`).
- **Wat:** een eigen kopie. JPEG, langste zijde hooguit 512 px, rechtop in de pixels, zonder metadata, hooguit 200 kB (zoals `lib/mailCover.ts`). Van een album uit *klein*, nooit uit het origineel; van een film uit de omslag in S3. Lukt het niet binnen 30 seconden, of ontbreekt de config: zonder foto.
- **Link:** `GET {CONVEX_SITE_URL}/beeld/push/<sleutel>`. De sleutel is willekeurig, minstens 128 bits, per bericht anders, en zegt niets over film, album, foto of telefoon. De sleutel staat in geen antwoord, log of mail.
- **Geldig: 24 uur na de tik.** Lang genoeg voor een telefoon die 's nachts uit staat; wie later aangaat, krijgt het bericht zonder foto.
- **Bij elk ophalen opnieuw gecontroleerd:** het bericht bestaat, en de foto staat nog in dat album en is niet gemeld, of de film bestaat nog. Gaat de foto uit het album (ook omdat de eigenaar vertrekt of zijn account verwijdert), dan stopt de link meteen. Wat een telefoon al ophaalde, blijft daar staan.
- **Antwoord:** 200 met `image/jpeg`, `Cache-Control: private, no-store` en `nosniff`; al het andere is één 404, byte voor byte gelijk. Geen login, geen CORS, alleen `GET`.
- **Opruimen:** de kopie is een object in Convex-storage, verwezen vanuit `pushMessages.photoStorageId`. Hij telt mee in `referencedStorageIds` (MON1 en `prune-storage`) en is uiterlijk een paar uur na het verlopen weg, of meteen met de groep.

### A8. Toegangsdefinitie

Beschermd zijn een bericht (tekst en uitkomst) en een aanmelding.

- **Bericht:** alleen de huidige oprichter van de groep, als lid. Zichtbaar in `list`, `get` en het antwoord van `send` en `sendTest`. Alleen `get` neemt een id van `pushMessages` aan.
- **Aanmelding:** het aanmeld-id gaat alleen naar de telefoon die zich aanmeldde, als antwoord van `register`. Wie het heeft, kan die ene aanmelding stoppen en verder niets. `unregister` verraadt niet of het id bestond. `hasOtherPhones` en `stopOtherPhones` gaan alleen over de aanmeldingen van wie is ingelogd.
- **Afwijking van de draft:** afmelden vraagt geen login (§A3). Andermans telefoon afmelden vraagt zijn aanmeld-id.
- **Doel:** `send` en `sendTest` nemen een id van `films`, `albums` of `settlements` aan, met de gate van §A2 stap 5.
- **Het token** komt alleen binnen via `register`. Het staat in geen antwoord, log of mail, en ook niet in de argumenten van een geplande functie (Convex bewaart die 7 dagen en toont ze in het dashboard).
- **Kleine groepen:** met één ander lid is "1 van de 1" herleidbaar. Dat volgt uit invariant 11; aanvaard.
- **Inventaris:** `tests/push/inventory.test.ts`.

### A9. Tabellen, cascade en bewaking

Namen van tabellen en verwijzingen liggen vast; de andere velden en de indexen kiest B.

| Tabel | Verwijzingen |
|---|---|
| `pushDevices` | `userId` → `users` (verplicht) |
| `pushMessages` (ook proeven) | `groupId` → `groups` (verplicht), `photoStorageId` → storage (optioneel) |
| `pushDeliveries` | `messageId` → `pushMessages` (verplicht), `deviceId` → `pushDevices` (optioneel: leeg als de aanmelding intussen weg is) |

Een bericht zegt niet wie het stuurde (F4). De vier verwijzingen naar tabellen staan in `MONITORED_FKS`. Het doel van een bericht is tekst, geen verwijzing: het bericht overleeft zijn doel. De migratie-tooling telt en leegt de drie tabellen; de import vult ze niet.

- **Tellingen** (§A4: per afzender, en de mails): B kiest de vorm, los van `pushMessages`. Alleen een tijdstip en wat er telt; die per afzender wijst naar `users`, niet naar een groep of bericht. De opruimronde haalt ze weg zodra ze niet meer tellen, uiterlijk een paar uur later; account verwijderen wist die van hem. Niet in `MONITORED_FKS` en niet in de reset, zoals `originalRequests` (U18).
- **Cascade:** zie U21, G9, M7, A4, AP5 en PB1–PB3 in [`cascade-matrix.md`](../cascade-matrix.md).
- **Cron** `push sweep`, elk uur op minuut 50, `internal.push.sweep`: hangende berichten afsluiten, aanmeldingen ouder dan 180 dagen weg, verlopen foto's weg, oude tellingen weg, berichten ouder dan een jaar weg (proeven na 2 dagen). Veilig om vaker te draaien.

### A10. Wat B oplevert

- `convex/schema.ts`, `convex/push.ts`, de route in `convex/http.ts`, de webhook-typen, de cron, `groups`, `accountDeletion`, `monitoring` en `migration`. `sharp` draait alleen in een Node-action.
- Time-outs met `setTimeout` en een `AbortController`, niet `AbortSignal.timeout` (die loopt in de tests op de echte klok; zie WP29 fix 5).
- Runbook, sectie "Expo Push (WP59)" in `external-services.md`: `EXPO_ACCESS_TOKEN` per deployment, *Enhanced Security* aan, wat er gebeurt zonder sleutel, wisselen van sleutel, wat elke mail betekent, en A1.9. Bij Clerk: de events `session.removed` en `session.revoked` aanzetten op dev en prod. Kosten: € 0. Uit fix-cyclus 1 ook: een kopie die na een storing achterblijft (verwijderen in het dashboard, op het id uit de mail van MON1; `prune-storage` weigert op een deployment in gebruik); na het terugzetten van een back-up `pushDevices` legen (ook in `infra/backup.md`); een telefoon die uit stond kan een bericht tot 3 dagen later krijgen, en een Android-telefoon mogelijk niet elk bericht; de grens van 3 mails en waar de rest staat; bij `total` 0 geen mail.
- `sentBy` verdwijnt uit het schema. Staan er op een deployment al berichten met dat veld, dan weigert Convex de deploy; leeg `pushMessages` en `pushDeliveries` daar eerst.

### A11. Voor WP60

- Aanmelden bij elke start en na elke login; het aanmeld-id bewaren. Aanmelden als er al een afmelding klaarstaat: eerst die afmelding, dan aanmelden.
- Uitloggen: `unregister` vóór `signOut`; lukt dat niet, dan bewaren en later opnieuw. Ook `unregisterForNotificationsAsync` (werkt op het toestel zelf) en de meldingen in het berichtencentrum wissen. Een sessie die vanzelf afliep: niets afmelden.
- *Andere telefoons stoppen*: de knop alleen tonen als `hasOtherPhones` waar is, met het bewaarde aanmeld-id of `null`. Beëindig eerst de andere sessies van deze gebruiker in Clerk en roep dan `stopOtherPhones` aan, anders meldt een telefoon die nog is ingelogd zich bij de volgende start weer aan. Besluit Wouter 2027-01-01: de andere toestellen worden zo ook uitgelogd, ook een iPad of de webapp. De knop zegt dat vooraf. Meld deze telefoon vlak ervoor opnieuw aan en gebruik dat verse aanmeld-id; lukt dat niet, stop dan niets. Met een oud id stopt de knop ook deze telefoon.
- `DAILY_LIMIT` kan ook de grens van de afzender over al zijn groepen zijn: de tekst noemt geen groep.
- `done` met `total` 0: niemand was nog te bereiken. Niet tonen als gelukt.
- `requestId`: een nieuw id zodra het bevestigscherm opengaat, hetzelfde id bij elke tik daarop en bij een herhaling.
- De app maakt zelf het pad uit `{ kind, groupId, id }` en negeert een onbekend `kind`.
- Android: standaardkanaal via `defaultChannel` in de config-plugin, aangemaakt vóór het token wordt opgevraagd.
- De schakelaar voor de foto alleen tonen bij een film, trailer of album met een omslag.
- Gate op dev, extra: *Revoke device* in Clerk stopt de berichten, en een sessie die vanzelf afliep niet.

### A12. Waar de tests staan

`tests/push/`: `_push.ts` (opzet en nagebootste Expo), `devices`, `access`, `send`, `outcome`, `photo`, `cascade`, `privacy` en `inventory`. Bijgewerkt: `tests/readWhitelist/inventory`, `tests/groups/beheerInventory`, `tests/films/inventory`, `tests/settlements/inventory`, `tests/images/httpRoute`, `tests/crons/registration` en `tests/migration/fkOracle.ts`.

### A-keuzes

1. **Eén telefoon per verzoek aan Expo.** Een vreemd token of een onduidelijk antwoord raakt dan één telefoon. Bij 16 leden zijn dat een paar tientallen verzoeken, ver onder de grens van 600 per seconde.
2. **Het sessie-id en een afmelding zonder login** in plaats van een korte houdbaarheid: bij een houdbaarheid van weken zouden juist leden die zelden kijken niets krijgen.
3. **180 dagen** zonder gebruik: lang genoeg voor wie een paar keer per jaar kijkt, kort genoeg om een weggegeven telefoon stil te krijgen.
4. **Een eigen fotoroute met kopie** in plaats van een ondertekende link: intrekbaar, zonder bestandsnaam, rechtop.
5. **Een gemelde foto gaat niet mee.** In de app blijft hij zichtbaar tot de beslissing, maar naar buiten sturen gaat verder.
6. **`unknown` is een eigen teller** en telt niet als aangenomen.
7. **`[dev] ` in de titel** in plaats van een controle in de app: het systeem toont de melding voordat de app iets kan controleren.
8. **`sentBy` geschrapt** (F4) in plaats van leegmaken bij elk vertrek: niets leest het, en wat er niet staat kan niet achterblijven.

### Besluiten Wouter (2027-01-01)

1. **Foto alleen bij een film, trailer of album.** Niet bij een evenement of de groep, ook niet als die een omslag heeft.
2. **Verstuurde berichten blijven een jaar** in de lijst van de oprichter.

## Fix-cyclus 1 (besluit Wouter 2027-01-01)

Uit de audit en de red-team; verwerkt in de tekst hierboven.

- **F1** Andere telefoons stoppen: §A2, §A3, §A8, §A11.
- **F2** Sleutelprobleem alleen als het er een is: §A1.14, §A2, §A6.
- **F3** Grens per afzender en voor de mails, geen mail bij `total` 0: §A1.13, §A2, §A4, §A6, §A9.
- **F4** Geen verwijzing naar een vertrokken oprichter: §A9, A-keuze 8.
- **F5** Opnieuw inloggen tijdens het versturen: §A3.
- **F6** Het vangnet werkt alles af: §A6.
- **F7** Foto-stap die stopt, kopie die te laat komt, geweigerde sleutel bij de ontvangstbewijzen: §A6.
- **F8** Runbook (B): §A10.

**Aanvaard:** wie drie berichten laat mislukken, verbruikt de mails van die dag. Een echt probleem staat dan alleen in het log en bij de oprichter van dat bericht.

## Hercontrole (2027-01-01)

Red-team op de fixes: alles opgelost, drie nieuwe lage bevindingen. Eén is een regel voor WP60 (§A11, vers aanmeld-id). Aanvaard:

- Komt een bericht bij niemand aan en is één telefoon geweigerd, dan staat er `NOT_CONFIGURED`, ook als de sleutel werkt. Een proef wijst dat uit.
- Een mail die Mailjet niet aannam, telt mee voor de 3 per dag.
