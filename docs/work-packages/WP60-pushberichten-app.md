# WP60: Pushberichten in de app

> Draft van regie, 2027-01-01; A vulde aan en corrigeerde op 2027-01-01. Bouwt op [WP59](./WP59-pushberichten.md) (backend, in main). Het contract en de regels voor de app staan daar in §A2, §A3 en §A11. Alleen `app/` en docs; geen `convex/`. De aanvulling staat onderaan; bij verschil geldt die.

## Productdoel

De oprichter van een groep stuurt vanuit de app een kort bericht naar de leden. Een lid zet meldingen aan met één tik, krijgt het bericht op zijn telefoon, en komt met een tik op de melding meteen bij de film, het album of het evenement.

Ontwerp: acht schermen, goedgekeurd door Wouter op 2027-01-01. Plaatje: `/Users/macserver/Code/clubalmanac-v2/builds/push-schermen.png`, bron: `push-mockup.html` in dezelfde map (niet in git: er zit clubbeeld in).

## Besluiten (Wouter, 2027-01-01)

1. Een eenmalige pop-up op Home vraagt of je meldingen wilt. "Aanzetten" zet ze meteen aan, zonder omweg langs Instellingen. Later kan het met een schakelaar in Instellingen.
2. De oprichter staat in Leden apart bovenaan, met de gele sleutel. Daaronder Admins en Leden, zoals nu.
3. Meesturen kan alleen de omslag van de gekozen film, trailer of het gekozen album; niet bij een evenement of de groep.
4. Een evenement is een afrekening in de tab Geld.
5. In Instellingen komt een knop die de meldingen op je andere telefoons stopt en die toestellen uitlogt, ook een iPad of de webapp. De app zegt dat vooraf.
6. Geen uitlegtekst op de schermen.

## Schermen

1. **Leden**: bovenaan "Bericht sturen" met de sleutel, alleen voor de oprichter, boven "Gezichten indelen". Dan het aantal leden, **Oprichter**, **Admins**, **Leden**. Elke kop alleen als er iemand onder staat.
2. **Bericht sturen**: titel, bericht, "Tik opent", "Foto meesturen" (alleen als het doel een omslag heeft; staat dan aan), hoeveel leden het krijgen, "Proef naar mijn telefoon", "Versturen", "Eerdere berichten". Versturen vraagt eerst een bevestiging met het aantal leden.
3. **Tik opent**: de groep, films en trailers, evenementen, albums. Het nieuwste eerst en kort; "Alle films" en "Alle albums" voor de rest.
4. **Eerdere berichten**: titel, tijd, doel en uitkomst, live.
5. **De melding** op de telefoon, met de foto: op Android vanzelf, op iOS met een Notification Service Extension.
6. **Pop-up op Home** (Mijn groepen of de groepspagina, §A5): "Meldingen van je club?", "Aanzetten", "Niet nu".
7. De vraag van het systeem, alleen na "Aanzetten".
8. **Instellingen**: schakelaar "Meldingen" bovenaan, en de knop uit besluit 5 (alleen als er iets te stoppen is), met een codestap (§A8).

## Invarianten

1. Wie geen oprichter is, ziet niets over berichten sturen. De backend blijft de poort.
2. De pop-up komt hooguit één keer per account op een toestel, en niet als de meldingen al aan staan of het systeem ze al weigert. Hij komt nooit over een melding, een link of een andere taak heen.
3. De schakelaar toont de waarheid: aan betekent dat deze telefoon echt is aangemeld en het systeem meldingen toestaat. Weigert het systeem, dan brengt de schakelaar je naar de instellingen van de telefoon.
4. Na uitloggen krijgt deze telefoon niets meer voor het oude account, ook als het uitloggen zonder internet gebeurde of de app daarna is afgesloten. Uitloggen zelf wacht daar niet eindeloos op.
5. Een sessie die vanzelf afliep, is geen uitloggen: de meldingen blijven.
6. Een tik op een melding opent het juiste scherm: met de app open, op de achtergrond en afgesloten, één keer per tik. Ben je uitgelogd, dan eerst inloggen en dan door. Is het doel weg of ben je geen lid meer, dan een gewone "niet gevonden", geen fout en geen leeg scherm.
7. Wat in een melding zit, is niet te vertrouwen: de app maakt zelf het pad uit soort en id, en opent nooit een link uit het bericht.
8. Twee keer tikken, een trage verbinding of een herhaling geeft één bericht. Na een mislukte verbinding weet de oprichter of het bericht weg is, en zijn tekst is er nog.
9. De uitkomst liegt niet: "verstuurd" is niet "gelezen", onbekend is niet gelukt, en mislukt is zichtbaar.
10. Elke weigering van de backend geeft een korte melding in gewone taal.
11. De knop uit besluit 5 stopt nooit de telefoon waarop je hem indrukt, en laat geen half werk achter zonder dat je het ziet.
12. Geen push-token of aanmeld-id in logs, foutmeldingen of onversleutelde opslag.
13. Een build zonder Firebase-gegevens start gewoon, zonder meldingen. Een Android-build voor de leden zonder die gegevens stopt tijdens het bouwen, zoals bij de kaartsleutel (`app/app.config.ts`).
14. Een oudere app (2.0.5) blijft werken. Deze app tegen een backend zonder WP59 hoeft niet te werken: eerst prod-backend, dan de app.

## Scope

- **In**: iOS en Android; de schermen hierboven; de extensie voor de foto op iOS; de Firebase-instelling in de app-config; de privacytekst in de app en op de site (welke gegevens, via Expo, Apple en Google); pure logica met tests.
- **Niet**: de webapp, behalve dat de oprichter ook daar apart staat in Leden; geluid of meldingen per groep kiezen; een badge-teller; automatische berichten; plannen; antwoorden.
- Versie 2.0.6.

## Risico-assessment

- **security/privacy: midden.** Een push-token is een apparaatgegeven; een verkeerde koppeling geeft clubberichten op andermans scherm.
- **ops: hoog.** Een melding die niet komt, valt niemand op. Certificaten, Firebase en de extensie zijn alleen op een echt toestel te bewijzen.
- **external deps: midden.** Expo, Apple, Google, Clerk.
- **multi-user/concurrency: midden.** In- en uitloggen, tegelijk aanmelden, koude start door een tik.
- **data/schema: laag.** Geen schema.

Aanpak: A, B, audit en een red-team op invariant 2 tot en met 8, 11 en 12. Daarna de gate met Wouter.

## Gate (Wouter, op dev, iPhone en Android)

Proef en bericht met en zonder foto; een tik met de app open, op de achtergrond en afgesloten, naar elk soort doel; uitloggen met en zonder internet; een ander account op dezelfde telefoon; de knop voor andere telefoons; een sessie intrekken in Clerk; Android uit, vijf berichten, weer aan; grote letters en donker.

## Wat Wouter vooraf doet (regie geeft de stappen)

- Firebase-project voor Android; de sleutel bij Expo en `google-services.json` als bestand in de EAS-omgevingen (niet in git).
- In Clerk de events `session.removed` en `session.revoked` aan, op dev en later op prod.
- De eerste iOS-build met de extensie vraagt één keer een Apple-login.

## Spec-criticus aanvullingen

> A, 2027-01-01. Geen oude code: de oude app had geen pushberichten. Bronnen: WP59 (§A2–A11), `convex/push.ts`, `app/src/`, `design.md`, de mockup, en de externe bronnen in §A2 (gelezen op 2027-01-01). Namen, signatures en teksten hieronder liggen vast; het hoe is aan B.

### A1. Wat de draft miste of anders is

1. **Clerk vraagt een code per mail voordat een sessie mag worden beëindigd**, als je langer dan 10 minuten geleden inlogde (F3). De knop uit besluit 5 heeft dus een codestap nodig, een scherm dat niet in het ontwerp staat (§A8).
2. **Clerk verzwijgt een mislukte sessielijst.** `user.getSessions()` geeft bij een fout een lege lijst, en bewaart het eerste antwoord. Zonder controle zegt de app "gelukt" terwijl iedereen nog is ingelogd (F3, §A8).
3. **`GOOGLE_SERVICES_JSON` komt bij `eas build --local` niet binnen.** De build voor de leden zou altijd stoppen. Het pad moet in de shell staan (F5, §A10).
4. **Android kan zich zonder internet niet afmelden.** `unregisterForNotificationsAsync` vraagt op Android een verbinding, anders dan WP59 §A11 zegt. Invariant 4 vraagt daar dus iets extra's (§A4).
5. **Home is meestal de groepspagina.** Wie één groep of een thuisgroep heeft, ziet Mijn groepen nooit. Een pop-up op alleen dat scherm zou bijna niemand zien (§A5).
6. **Op prod loopt elke sessie na 7 dagen af.** Inloggen na een tik is dus gewoon, en de code komt uit de mail-app. De tik moet een herstart van de app overleven (§A6).
7. **Na zo'n afgelopen sessie kan een ander account inloggen.** De telefoon krijgt dan nog de berichten van de vorige. De app meldt de vorige af zodra een ander account binnen is (§A4).
8. **Een bericht opnieuw versturen via een nieuw bevestigscherm maakt een tweede bericht**, want dat krijgt een nieuwe `requestId`. Na een onduidelijke poging blijft de oude `requestId` gelden, met precies dezelfde inhoud (§A7).
9. **Op iOS zit er meer in de data dan `{ kind, groupId, id }`**: Expo zet er `_richContent` bij. De app negeert extra velden.
10. **Een nieuw push-token geeft een tweede aanmelding.** De oude blijft in de backend staan en telt als "andere telefoon". De app meldt het oude aanmeld-id af als hij een ander terugkrijgt.
11. **De privacytekst staat ook op de site** (`site/privacy/nl`, gemaakt uit de app). Beide gaan mee.

De backend mist niets voor dit WP.

### A2. Externe feiten

- **F1. Expo** ([expo-notifications, SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/notifications/), pakket 58.1.12). Hoort bij Expo 58 (`~58.1.12`). Het kanaal op Android moet bestaan vóór de systeemvraag en vóór het token. Een tik terwijl de app dicht was, komt uit `getLastNotificationResponse`, een latere uit de listener; dezelfde tik kan langs beide wegen komen, tot `clearLastNotificationResponse`. Het id van een melding is het id van het bericht (`collapseId`, `tag`). De foutteksten van `getExpoPushTokenAsync` bevatten het antwoord van de server: niet loggen. Android-rechten erbij: `POST_NOTIFICATIONS` (en `RECEIVE_BOOT_COMPLETED`).
- **F2. Foto op iOS** ([Expo: versturen](https://docs.expo.dev/push-notifications/sending-notifications), [voorbeeld van Expo](https://github.com/expo/expo/pull/36202)). Android toont de foto vanzelf. iOS heeft een Notification Service Extension nodig, die de link uit `body._richContent.image` haalt.
- **F3. Clerk** ([User](https://clerk.com/docs/expo/reference/objects/user), [SessionWithActivities](https://clerk.com/docs/expo/reference/types/session-with-activities), [reverification](https://clerk.com/docs/guides/secure/reverification), code van `@clerk/clerk-js` 6.43.1). `getSessions()` geeft de actieve sessies van de gebruiker, `revoke()` beëindigt er een; de eigen kan niet. *Revoke session* staat in de lijst van handelingen die een recente controle vragen: standaard 10 minuten na inloggen of een eerdere controle, anders de fout `session_reverification_required`. De fout heeft de vorm `{ errors: [{ code }] }`. Een verzoek zonder verbinding kan zonder fout terugkomen. Het venster van Clerk daarvoor werkt niet in React Native; `session.startVerification`, `prepareFirstFactorVerification` (`email_code`) en `attemptFirstFactorVerification` wel. Apparaten bekijken en uitloggen zit in het gratis plan ([prijzen](https://clerk.com/pricing)).
- **F4. Tweede target bij EAS** ([iOS App Extensions](https://docs.expo.dev/build-reference/app-extensions)). Met prebuild moet de extensie in `extra.eas.build.experimental.ios.appExtensions` staan (`targetName`, `bundleIdentifier`). Dan maakt EAS vóór de build een App ID en een profiel voor de extensie. Het distributiecertificaat is hetzelfde. Daarvoor is één keer een Apple-login nodig, en EAS vraagt dan ook naar een push-sleutel van Apple (hooguit 2 per account; een bestaande mag).
- **F5. Bestandsvariabele en `--local`** (code van `eas-cli` 27.4.1, [issue 2876](https://github.com/expo/eas-cli/issues/2876), [FAQ](https://docs.expo.dev/eas/environment-variables/faq/)). In de cloud krijgt `GOOGLE_SERVICES_JSON` een pad. Bij `--local` haalt de CLI de inhoud van bestandsvariabelen niet op, en volgens Expo is dat bedoeld. Een variabele uit de shell gaat wel mee, ook een absoluut pad buiten de repo. `eas env:pull` kan een *sensitive* bestand ophalen (naar `app/.eas/.env/GOOGLE_SERVICES_JSON`), maar schrijft standaard over `app/.env.local` heen. Een waarde die niet *secret* is, mag hooguit 4 kB zijn; een bestand met één app past daar ruim in.
- **F6. Apple** ([App privacy](https://developer.apple.com/app-store/app-privacy-details/)). Een push-token wordt niet apart genoemd. Het is een *device-level ID* dat langer wordt bewaard: **Identifiers → Device ID**, gekoppeld aan de gebruiker, doel *App Functionality*, niet voor tracking.
- **F7. Google** ([Data safety](https://support.google.com/googleplay/android-developer/answer/10787469), [Firebase](https://firebase.google.com/docs/android/play-data-disclosure)). **Device or other IDs** (het voorbeeld van Google is de *Firebase installation ID*): verzameld ja, gedeeld nee (Expo en Google zijn *service provider*), optioneel, doel *App functionality*, versleuteld onderweg, verwijderen kan. De tekst van een bericht: **Messages → Other in-app messages**. Het formulier is pas nodig voor productie in Play, niet voor de interne track.
- **F8. Expo en privacy** ([privacyverklaring](https://expo.dev/privacy)). Expo verwerkt push-tokens van eindgebruikers, zit in de VS en doet mee aan het EU-VS Data Privacy Framework.

### A3. Wat de app onthoudt

Versleuteld (`expo-secure-store`, sleutels `clubalmanac.push.…`), los van de opslag van Clerk, want uitloggen wist die:

| Wat | Waarom |
|---|---|
| het aanmeld-id en voor welk account | afmelden, de knop, een ander account herkennen |
| af te melden aanmeld-id's | een afmelding zonder internet |
| per account: `aan` of `uit`, of niets | niets = nooit gevraagd; zo staat ook vast dat de pop-up er was |
| een tik die nog moet openen, hooguit 1 uur, en de laatste 20 die klaar zijn | §A6 |
| een verzending zonder uitkomst, of de waarschuwing erna, per account en groep | §A7 |

Het push-token bewaart de app niet. Niets hiervan gaat mee naar een ander toestel (FC10). Op iOS overleeft dit een herinstallatie: de pop-up komt dan niet opnieuw.

### A4. Aanmelden en afmelden (`app/src/lib/pushDevice.ts`)

```ts
type PushPermission = "granted" | "ask" | "blocked"
type PushOutcome = "on" | "off" | "refused" | "blocked" | "failed"
type PushState = { ready: boolean; on: boolean; permission: PushPermission; registrationId: string | null }
createPushDevice(deps: {
  store: SecureBackend                 // zoals clerkStorage.ts
  server: { register(pushToken: string, sessionId: string): Promise<string>; unregister(registrationId: string): Promise<unknown> }
  phone: { permission(): Promise<PushPermission>; ask(): Promise<PushPermission>; token(): Promise<string>; stop(): Promise<void> }
}): PushDevice
PushDevice: enter(s: { userId; sessionId }): Promise<void> · flush(): Promise<void> · turnOn(): Promise<PushOutcome>
  turnOff(): Promise<PushOutcome> · signOut(deletedUserId?: string): Promise<void>
  asked(): Promise<boolean> · markAsked(): Promise<boolean>
  fresh(): Promise<{ ok: true; registrationId: string | null } | { ok: false }>
  state(): PushState · subscribe(l: () => void): () => void
SERVER_WAIT_MS = 10_000 · SIGN_OUT_WAIT_MS = 5_000
pushAvailable(o: { platform: string; firebase: boolean }): boolean   // iOS ja, Android met Firebase, web nee
```

- **`enter`** draait als de app ingelogd en klaar is: bij de start, na inloggen, bij terugkomst in beeld en bij een nieuw token van het systeem. Volgorde: een aanmelding van een ander account gaat naar de afmeldlijst en `phone.stop()`; de afmeldlijst wordt leeggemaakt; dan pas aanmelden, alleen bij keuze `aan` en toestemming. Lukt het afmelden niet, dan meldt hij niet aan. Zonder fout op het scherm; de volgende keer opnieuw.
- **Terugkrijgen van een ander aanmeld-id**: het oude gaat naar de afmeldlijst. Staat het ontvangen id zelf op die lijst, dan gaat het eraf.
- **Toestemming in het systeem ingetrokken**: de app meldt af en de keuze blijft `aan`. De oprichter telt deze telefoon dan niet mee, en geeft het lid weer toestemming, dan komt de aanmelding vanzelf terug.
- **`on`** is waar als er een aanmelding van dit account is én het systeem meldingen toestaat. Staat op Android het kanaal uit, dan telt dat als `blocked`. `ready` is waar na de eerste `enter` van deze start, ook als die mislukte.
- **`turnOn`** bewaart de keuze `aan`, vraagt zo nodig het systeem en meldt aan. `refused`: nu geweigerd. `blocked`: het systeem weigerde al. `failed`: geen verbinding of een fout; de volgende `enter` probeert het opnieuw.
- **`turnOff`** bewaart `uit`, zet het aanmeld-id op de afmeldlijst en roept `phone.stop()` aan. Ook zonder internet is de uitkomst `off`; `failed` alleen als de keuze niet te bewaren is (FC3).
- **`signOut`**, vóór het uitloggen bij Clerk: eerst het aanmeld-id op de afmeldlijst (op het toestel bewaard), dan `phone.stop()` en de afmelding. Samen hooguit 5 seconden, en nooit een fout: uitloggen gaat altijd door. Stopt de app ertussen, dan maakt de volgende start het af. De keuze `aan` blijft: wie opnieuw inlogt, hoeft niets te doen. Met `deletedUserId` gaat ook de keuze van dat account weg.
- **Een aanmelding die nog liep** en na `signOut` of `turnOff` een id teruggeeft, wordt meteen afgemeld.
- **`flush`** maakt de afmeldlijst leeg, ook uitgelogd: bij elke start en als het internet terugkomt. Zonder login, want `unregister` vraagt die niet.
- **Een sessie die vanzelf afliep** roept niets aan. De aanmelding blijft; na opnieuw inloggen komt er een nieuwe. "Opnieuw inloggen" op het scherm "App start niet" telt ook zo.
- **Elke server-aanroep duurt hooguit 10 seconden** voor de app. Convex verstuurt hem daarna nog als de verbinding terugkomt; alle aanroepen mogen herhaald worden.

`phone.stop()` zorgt dat het toestel zelf niets meer toont, ook zonder internet en met de app dicht, en wist de meldingen in het berichtencentrum. Op iOS is `unregisterForNotificationsAsync` daarvoor genoeg. Op Android mislukt dat zonder internet. Daar staat een **eigen berichtenservice** voor die van Expo (`app/modules/clubalmanac-push`). Hij gooit elk bericht weg zolang de telefoon uit staat, en ook alles wat is verstuurd vóór het moment van aanzetten, met een marge van 15 seconden. Aan of uit, en dat moment, staan op schijf en blijven na afsluiten, een herstart en een update. Bij opnieuw aanzetten vraagt de app eerst een nieuw token, zodat wat Google nog vasthield voor het oude, vervalt. De ontvanger van Firebase uitzetten (het eerste voorstel) kan niet: op de emulator hield Google Play de berichten dan vast en gaf ze later alsnog af. Het kanaal uitzetten ook niet: de app kan het daarna niet meer aanzetten.

### A5. De pop-up (`app/src/lib/pushPopup.ts`)

- Hij komt op **Mijn groepen of een groepspagina** (A1.5), 1 seconde nadat alles hieronder klopt: ingelogd en klaar, app in beeld, Home heeft zijn keuze gemaakt, lid van minstens één groep, `ready`, nog nooit gevraagd, meldingen nog niet aan, het systeem weigert ze niet, geen tik of bewaarde keuze die wacht, geen dialoog of menu open. Is de app in deze start geopend door een link of een tik, dan niet; de volgende start wel.
- **Gevraagd** geldt zodra hij verschijnt, niet pas bij een antwoord: `markAsked` schrijft eerst `uit`. Lukt dat schrijven niet, dan komt hij niet. Alleen *Aanzetten* maakt er `aan` van.
- Komt er een tik of link binnen terwijl hij openstaat, dan sluit hij.
- *Aanzetten* roept `turnOn` aan. Geweigerd: hij sluit zonder melding. Mislukt: hij blijft staan met de fout (FC2, FC5).

```ts
popupDue(i: { gate: GateState; appState: string; pathname: string; homeDecided: boolean; groupCount: number | undefined
  push: PushState; asked: boolean; openedByLinkOrTap: boolean; taskWaiting: boolean; dialogOpen: boolean }): boolean
POPUP_DELAY_MS = 1000 · POPUP_TEXT = { title, on, later, failed }
```

### A6. De tik (`app/src/lib/pushTap.ts`)

```ts
type Tap = { key: string; path: string; at: number; userId: string }
pushTargetPath(data: unknown): string | null
tapFrom(r: { actionIdentifier: string; notification: { date: number; request: { identifier: string; content: { data: unknown } } } }, now: number, userId: string): Tap | null
tapDecision(i: { tap: Tap; gate: GateState; userId: string | null; pathname: string; now: number; covered: boolean }): { do: "wait" | "drop" } | { do: "open" | "ask"; path: string }
keepsWork(pathname: string): boolean
tapToStore(t: Tap): string · tapFromStore(raw: string | null): Tap | null
DEFAULT_TAP = "expo.modules.notifications.actions.DEFAULT" · TAP_KEEP_MS = 3_600_000 · OPEN_TAP_CONFIRMATION: Confirmation
```

- **Het pad** komt alleen uit `kind`, `groupId` en `id`: `film` → filmscherm, `album` → album, `event` → afrekening, `group` → groepspagina. Ids: 1 tot 64 letters, cijfers, `_` of `-`. Iets anders, een onbekend `kind` of een link: geen pad, de app opent gewoon. Extra velden tellen niet.
- **Eén keer per tik**: de sleutel is het id van de melding met zijn tijd. De app bewaart de tik (§A3), wist hem dan bij Expo, en haalt hem weg zodra hij opent of vervalt. Een tweede tik vervangt een eerste die nog wacht. Wat klaar, vervangen of vergeten is, komt niet terug (FC4).
- **Nog niet klaar** (laden, geen verbinding, uitgelogd, code invullen): wachten, hooguit een uur. Uitloggen haalt hem weg.
- **De keuze van Home** (thuisgroep openen) gaat niet over het doel heen.
- **Bezig met iets** (`keepsWork`: toevoegen, een nieuwe groep, album, uitnodiging, declaratie of filmproject, bewerken, draaien, locatie, account verwijderen, ideeën, probleem melden): eerst de vraag uit §A9 (FC6). Bericht sturen hoort er niet bij (FC1). *Annuleren* laat de tik vervallen. Bij *Openen* sluit een modaal scherm eerst.
- **Al op dat scherm**: niets.
- **Terug** na een tik: naar de groep, op de tab van het doel (FC20).
- **Doel weg of geen lid meer**: de schermen die er al zijn ("Deze film is niet beschikbaar", "Deze afrekening is er niet", "Je bent geen lid van deze groep").
- **Is de app open**, dan komt de melding gewoon als banner met geluid, zonder teller. De app springt nergens heen zonder tik. Zonder aanmelding op deze telefoon (na uitloggen) toont hij niets.

### A7. Bericht sturen (`app/src/lib/pushMessage.ts`, `app/src/lib/pushSend.ts`)

```ts
// pushMessage.ts
type PushTarget = { kind: "film" | "album" | "event"; id: string } | { kind: "group" }
messageProblem(form: { title: string; body: string }): "TITLE_REQUIRED" | "TITLE_TOO_LONG" | "BODY_REQUIRED" | "BODY_TOO_LONG" | null
reachText(r: { members: number; reachable: number }): string
sendConfirmation(reachable: number, afterUnknown: boolean): Confirmation
photoPossible(target: PushTarget, lists: { films: { _id; hasCover }[]; albums: { _id; coverPhotoId? }[] }): boolean
newestFilms(films, groupId) · newestAlbums(albums) · shortList(items, selectedId: string | null, max = 3): { items; more: boolean }
sentAtText(sentAt: number, now: number): string
outcomeParts(m: PushMessage): { text: string; tone: "muted" | "success" | "danger" }[]
pushRefusal(error: unknown, action: "send" | "test"): string | null      // null: geen antwoord van de backend, dus onbekend
// pushSend.ts
type Attempt = { requestId: string; title: string; body: string; target: PushTarget; withPhoto: boolean }
type SendState = { step: "editing"; afterUnknown: boolean; refusal: string | null } | { step: "confirming"; attempt; afterUnknown: boolean }
  | { step: "sending" | "unknown"; attempt; afterUnknown: boolean } | { step: "sent"; messageId: string }
sendStep(s: SendState, e: SendEvent): SendState
  // events: confirmOpened { attempt } · cancelled · confirmed · slow · answered { requestId; messageId }
  //         refused { requestId; text } · failed { requestId } · retry · edit · again
SLOW_MS = 15_000
```

Bewaren en versturen: FC12 en FC13.

`afterUnknown`: er is een eerdere, andere poging waarvan de uitkomst onbekend bleef. Die vlag blijft staan tot er een bericht weg is. Een gebeurtenis die niet bij de stap of de `requestId` hoort, verandert niets.

- **`requestId`**: nieuw bij elk bevestigscherm dat opengaat. Hetzelfde bij dubbel tikken, bij "Opnieuw proberen" en na een herstart van de app. De app bewaart de poging vóór de aanroep (FC12) en haalt hem weg bij een antwoord.
- **Alleen een antwoord van de backend is zeker.** Een `ConvexError` met een code: niet verstuurd, de tekst blijft en is te wijzigen. Een andere fout, of 15 seconden niets: **onbekend**. De velden staan dan vast, met "Opnieuw proberen" (zelfde id, zelfde inhoud, zonder nieuwe bevestiging) en "Tekst aanpassen". Een laat antwoord op de eerste poging telt nog.
- **Tekst aanpassen na onbekend** geeft een nieuw bericht. De bevestiging zegt dan eerst bij Eerdere berichten te kijken.
- **Na versturen** gaat de app naar Eerdere berichten, met het nieuwe bovenaan. Het formulier is leeg.
- **Het concept** blijft tijdens deze app-sessie per groep staan, ook na teruggaan. Uitloggen wist het, en de bewaarde poging.
- **Proef**: dezelfde controle van de tekst, geen bevestiging. De knop doet niets terwijl er een loopt. Daarna staat de uitkomst live onder de knop. Geen antwoord: de tekst uit §A9; een tweede proef kan dan dubbel aankomen, alleen bij de oprichter.
- **Versturen** staat uit als niemand het kan krijgen; de regel erboven zegt waarom. De proef blijft dan mogelijk.
- **Tik opent** begint op de groep. Per soort de 3 nieuwste, met de gekozene erachter als die er niet bij zit (films op jaar, dan de volgorde van de backend; albums op hun datum; afrekeningen zoals de backend ze geeft). "Alle films", "Alle evenementen" en "Alle albums" alleen als er meer zijn. Een lege soort heeft geen kop.
- **Foto meesturen**: alleen bij een film, trailer of album met een omslag, en bij elk nieuw doel weer aan. Anders stuurt de app `withPhoto: false`.
- **Tijd** in de lijst: "Vandaag 20:15", "Gisteren 20:15", anders "12 dec 2026", in Nederlandse tijd. Het doel is `target.name`, bij de groep "De groep".
- **Routes** (`groupRoutes.ts`), onder de groep in de Home-stack, op het web "Alleen in de app": `sendMessagePath(g)` → `/groep/<g>/bericht`, `messageTargetPath(g, all?: "films" | "evenementen" | "albums")` → `/groep/<g>/bericht/doel[/<all>]`, `sentMessagesPath(g)` → `/groep/<g>/berichten`. Wie geen oprichter is en er via een link komt, ziet "Niet gevonden".

### A8. Andere toestellen uitloggen (`app/src/lib/otherDevices.ts`)

```ts
stopOtherDevices(d: {
  ownSessionId: string
  fresh(): Promise<{ ok: true; registrationId: string | null } | { ok: false }>
  sessions(): Promise<{ id: string }[]>        // vers van Clerk
  revoke(sessionId: string): Promise<unknown>
  verify(): Promise<boolean>                   // de codestap; false: gestopt
  registrationId(): string | null              // het id van deze telefoon op dit moment
  stopPhones(registrationId: string | null): Promise<unknown>
}): Promise<{ kind: "done" | "nothing" | "cancelled" | "phonesLeft" | "phonesStopped" | "phonesFailed" } | { kind: "partly"; signedOut: number; left: number }>
stopResultNotice(r): { kind: "success" | "error"; message: string } | null
stopButtonShown(i: { ready: boolean; hasOther: boolean | undefined; unfinished: boolean }): boolean
```

1. De bevestiging (§A9).
2. Deze telefoon opnieuw aanmelden (`fresh`). Mislukt dat: niets stoppen, `nothing`. Staan meldingen hier uit, dan heeft deze telefoon geen id (`null`).
3. De sessies vers lezen. Staat de eigen er niet in, dan is de lijst niet te vertrouwen (F3): `nothing`.
4. Elke andere sessie beëindigen, nooit de eigen. Vraagt Clerk een code, dan één keer de codestap, en dan verder. Gestopt zonder dat er iets is beëindigd: `cancelled`, er is niets veranderd. Mislukt er een, dan gaat hij door met de rest. Daarna leest hij de sessies opnieuw, want een antwoord zonder fout bewijst niets (F3). Wat er dan nog staat, is niet gelukt; een sessie die al weg was wel. Is die tweede lijst niet te vertrouwen, dan telt niets als gelukt.
5. Pas als alleen de eigen sessie over is: `stopOtherPhones` met het id van dat moment (FC9). Is er nog een toestel over, dan niet: anders verdwijnt de knop terwijl dat toestel zich weer aanmeldt. Uitkomst `partly`. Mislukt alleen deze stap: `phonesLeft`. Waren er in stap 3 al geen andere sessies: FC17.

Bij `partly`, `phonesLeft` en `phonesFailed` blijven de melding en de knop staan; opnieuw drukken maakt het af. Elke stap heeft een tijdsgrens (FC8). De knop komt pas als deze telefoon klaar is met aanmelden, anders telt hij zichzelf mee.

**De codestap**: een venster met "Vul de code in", het veld, *Verder* en *Annuleren*, zoals de codestap van het inloggen, met dezelfde foutmeldingen. De code gaat naar het e-mailadres van het account.

### A9. Teksten

| Plek | Tekst |
|---|---|
| Pop-up | Meldingen van je club? · Aanzetten · Niet nu |
| Aanzetten mislukt (pop-up, schakelaar) | Aanzetten lukt nu niet. Controleer je verbinding en probeer het opnieuw. |
| Uitzetten niet te bewaren (schakelaar) | Je meldingen staan uit, maar je telefoon kon dat niet bewaren. Kijk het na als je de app opnieuw opent. |
| Instellingen | Meldingen · Andere toestellen uitloggen |
| Kanaal op Android | Berichten (id `berichten`) |
| Tik tijdens iets anders | **Bericht openen?** Je bent hier nog bezig. Wat je niet hebt bewaard of verstuurd, gaat verloren. · Openen |
| Bereik | 12 van de 17 leden krijgen dit · 1 van de 17 leden krijgt dit · Alle 17 leden krijgen dit · Het andere lid krijgt dit · Niemand krijgt dit: geen lid heeft meldingen aan · Niemand krijgt dit: er zijn geen andere leden |
| Versturen | **Bericht versturen?** 12 leden krijgen dit meteen op hun telefoon. Terughalen kan niet. · Versturen (1: "1 lid krijgt dit meteen op zijn telefoon.") |
| Idem na onbekend | ervoor: "Kijk eerst bij Eerdere berichten of het vorige bericht weg is." |
| Onbekend | Geen antwoord. Je bericht is misschien al verstuurd. · Opnieuw proberen · Tekst aanpassen |
| Poging niet te bewaren | Er is niets verstuurd. Je telefoon kon het bericht niet bewaren. Probeer het opnieuw. |
| Proef onbekend | Geen antwoord. Kijk of de proef binnenkomt. |
| Uitkomst, `sending` | Bezig met versturen |
| Uitkomst, `checking` | Onderweg naar 14 telefoons (`total` min mislukt en onbekend) · 1 mislukt · 2 onbekend |
| Uitkomst, klaar | Verstuurd naar 13 telefoons · 1 mislukt · 2 onbekend |
| Uitkomst, niets aangenomen | Niet aangekomen · 3 mislukt. Is er ook iets onbekend, dan zonder "Niet aangekomen": 3 mislukt · 2 onbekend |
| Uitkomst, `total` 0 | Niemand was nog te bereiken |
| Uitkomst, `NOT_CONFIGURED` | Versturen lukt niet. Meld dit bij de beheerder. |
| Andere toestellen | **Andere toestellen uitloggen?** Je andere telefoons krijgen geen meldingen meer. Ook je iPad en de webapp worden uitgelogd. Deze telefoon blijft ingelogd. · Uitloggen |
| `done` | Je andere toestellen zijn uitgelogd en krijgen geen meldingen meer. |
| `nothing` | Er is niets veranderd. Controleer je verbinding en probeer het opnieuw. |
| `partly` | 2 toestellen uitgelogd, 1 nog niet. Probeer het opnieuw. |
| `partly`, 0 uitgelogd | Uitloggen is niet gelukt. Controleer je verbinding en probeer het opnieuw. |
| `phonesLeft` | Je andere toestellen zijn uitgelogd, maar de meldingen stoppen lukte niet. Probeer het opnieuw. |
| `phonesStopped` | De meldingen op je andere telefoons zijn gestopt. Gebruik je zo'n telefoon niet meer, log daar dan zelf uit. |
| `phonesFailed` | De meldingen op je andere telefoons stoppen is niet gelukt. Controleer je verbinding en probeer het opnieuw. |

"1 telefoon" en "1 toestel" in het enkelvoud; een aantal van 0 valt weg. "Verstuurd" is groen, "mislukt", "Niet aangekomen" en `NOT_CONFIGURED` zijn rood, de rest is `muted`. De uitkomst zegt nooit "gelezen" of "ontvangen". Bij een groen of rood deel staat altijd tekst. Bij `NOT_CONFIGURED` komt die regel in plaats van "Niet aangekomen", en ook al tijdens het versturen.

| Weigering | Melding |
|---|---|
| `NOT_MEMBER` | Je bent geen lid meer van deze groep. |
| `NOT_ALLOWED` | Alleen de oprichter kan berichten sturen. |
| `TITLE_REQUIRED` · `TITLE_TOO_LONG` | Vul een titel in. · De titel is te lang. Gebruik hoogstens 50 tekens. |
| `TITLE_INVALID` · `BODY_INVALID` | De titel (Het bericht) bevat een teken dat niet mag, zoals een tab of een onzichtbaar teken. |
| `BODY_REQUIRED` · `BODY_TOO_LONG` | Vul een bericht in. · Het bericht is te lang. Gebruik hoogstens 200 tekens. |
| `TARGET_NOT_FOUND` | Wat je koos bij Tik opent, is er niet meer. Kies iets anders. |
| `NO_RECIPIENTS`, bericht · proef | Niemand krijgt dit: geen lid heeft meldingen aan. · Zet eerst bij Instellingen je meldingen aan. |
| `DAILY_LIMIT`, bericht · proef | Je hebt vandaag het maximum aantal berichten verstuurd. Probeer het morgen opnieuw. · … aantal proeven … |
| `REQUEST_INVALID`, een onbekende code | Versturen lukt niet. Begin opnieuw. |

### A10. Bouwen

- **`app/app.config.ts`**: `GOOGLE_SERVICES_JSON` is een pad. Bestaat het bestand, dan `android.googleServicesFile` en `extra.firebase: true`. Is de variabele leeg of het bestand er niet, dan geen van beide (`firebase: false`), en start de build gewoon zonder meldingen. Een Android-build van profiel `production` stopt dan met een fout die de variabele noemt.
- **Runbook** (`external-services.md` §Expo Push): lokaal bouwen gaat met `GOOGLE_SERVICES_JSON=<absoluut pad> eas build … --local`. Het bestand staat op de server buiten git (`app/.eas/` en `google-services.json` in `.gitignore`). Ophalen kan met `eas env:pull`, maar altijd met `--path` naar een ander bestand dan `.env.local` (F5).
- **Plugin** `expo-notifications`: wit icoon op Android (96 × 96, uit `build-icon.mjs`), `defaultChannel: "berichten"`, geen achtergrondmeldingen.
- **Extensie op iOS**: bundle-id `com.wintvelt.clubalmanac-app.meldingen`, zelfde versie en buildnummer als de app. Alleen een `https`-link, hooguit 1 MB, alleen een beeld. Lukt het niet of duurt het te lang, dan de melding zonder foto. Geen login, gedeelde opslag of log. Eigen plugin of `@bacons/apple-targets`: B kiest, met een vaste versie.
- **Versie** 2.0.6 in `app.json` en `package.json`.
- **Ops-runbook-impact**: `GOOGLE_SERVICES_JSON` (sensitive, `development` en `production`), de push-sleutels van Apple en Google bij Expo, de nieuwe App ID, de privacyformulieren (F6, F7). B levert de runbooktekst mee.

### A11. Leden en privacytekst

- **Leden** (`groups.ts`): `memberSections` geeft eerst `role: "founder"`, dan `"admin"`, dan `"member"`. De oprichter staat alleen in de eerste. `sectionTitle("founder")` is "Oprichter". In zijn rij staat de sleutel in plaats van het woord "Oprichter". Zijn rol voor de acties verandert niet. Ook in de webapp.
- **Privacytekst** (`infoTexts.ts`, daarna `node scripts/site/build.mjs`):
  - Samenvatting, erbij: "als je meldingen aanzet: het adres van je telefoon om ze te ontvangen".
  - Welke gegevens, erbij: "Meldingen: alleen als je ze aanzet. Het adres van je telefoon voor meldingen (push-token), en wanneer je de app daar voor het laatst opende. Zie Meldingen."
  - Waarvoor: "… te mailen als dat voor de app nodig is, je berichten van je groep te sturen als je meldingen aanzet, en je op foto's te herkennen als je dat aanzet."
  - Nieuw, na Gezichtsherkenning, aanloop "Meldingen.": "Meldingen staan uit tot je ze aanzet. Daarna kan de oprichter van je groep je een bericht sturen. De titel, de tekst en soms een foto gaan via Expo en via Apple (iPhone) of Google (Android) naar je telefoon, en staan ook op een vergrendeld scherm. De oprichter ziet hoeveel leden meldingen aan hebben, niet wie. Zet je meldingen uit of log je uit, dan wissen we het adres. Gebruik je de app 180 dagen niet, dan ook. Berichten bewaren we een jaar."
  - Verwerkers, erbij: "Expo: geeft meldingen door aan Apple en Google. Expo krijgt het adres van je telefoon en het bericht, niet je naam of e-mailadres. Expo is een Amerikaans bedrijf. De doorgifte valt onder het EU-VS Data Privacy Framework." en "Apple en Google: bezorgen de melding op je telefoon."

### A12. Waar de tests staan

Nieuw in `app/tests/`: `pushDevice`, `pushPopup`, `pushTap`, `pushMessage`, `pushSend`, `otherDevices`, `pushConfig` (`app.config.ts`), `pushRoutes` en `pushPrivacy` (app en site); in fix-cyclus 1 ook `pushTaps` en `pushStorage`. Bijgewerkt: `groups` (§A11). Geen test, dus gate of emulator: de schermen, `phone.stop()`, de extensie, de codestap bij Clerk.

**Gate, extra**: de knop met een login ouder dan 10 minuten; op Android uitloggen in vliegtuigstand, app afsluiten, internet aan, bericht sturen: er komt niets; een tik terwijl de sessie is verlopen; een tik tijdens Toevoegen; meldingen uit in het systeem en weer aan.

### A-keuzes

1. De pop-up op Mijn groepen én de groepspagina, niet na een link of tik, en alleen voor wie lid is van een groep.
2. De keuze `aan` blijft bewaard na uitloggen, zodat wekelijks opnieuw inloggen niets kost.
3. Een tik blijft een uur geldig, ook over een herstart.
4. Bij een half ingevuld scherm vraagt de app het eerst.
5. Een onduidelijke verzending zet de tekst vast tot er een antwoord is, of tot de oprichter zelf kiest voor een nieuw bericht.
6. Met één toestel dat niet uitlogt, stopt de app de meldingen nog niet, zodat de knop blijft.
7. Ook "Alle evenementen" in de keuzelijst; de draft noemde alleen films en albums.

### Antwoorden van Wouter

- "Andere toestellen uitloggen" mag een code uit de mail vragen (A1.1): akkoord.
- De privacytekst (§A11): akkoord.

## Fix-cyclus 1

> A, 2027-01-01, na audit en red-team. Per punt de kleinste regel die het oplost. Wat hier staat, staat niet nog eens in §A. "Controle B" kan niet met een test van pure logica: B toont het aan op de emulator of in de code, of het gaat mee in de gate.

**Nieuw of anders**

```ts
// pushPopup.ts
type PopupState = "hidden" | "asking" | "busy" | "failed"
createPushPopup(deps: { markAsked(): Promise<boolean>; turnOn(): Promise<PushOutcome>; turnOff(): Promise<unknown> }): {
  show(userId: string, stillDue: () => boolean): Promise<void> · accept(): Promise<void> · later(): void · close(): void
  state(): PopupState · onChange(l: () => void): () => void }
popupShown(state: PopupState, gate: GateState): boolean
switchNotice(next: boolean, outcome: PushOutcome): string | null · PUSH_OFF_FAILED
// pushTaps.ts (nieuw)
createTaps(deps: { store: SecureBackend; owner(): Promise<string | null>; now(): number }): Taps
Taps: receive(response): Promise<void> · finish(tap: Tap): Promise<void> · forget(): Promise<void> · loaded(): Promise<void>
  current(): Tap | null · onChange(l: () => void): () => void
createTapFlow(deps: { taps: Taps; ask(): Promise<boolean>; open(path: string): void; now(): number }): {
  check(i: { gate: GateState; userId: string | null; pathname: string; covered: boolean }): void }
TAPS_KEPT = 20
// pushSend.ts (in plaats van attemptToStore en attemptFromStore)
sendToStore(s: SendState): string | null · sendFromStore(raw: string | null): SendState      // null: niets te bewaren
sendAttempt(attempt: Attempt, again: boolean, d: { save(): Promise<boolean>; call(a: Attempt): Promise<string>
  refusal(error: unknown): string | null }): Promise<SendEvent> · NOT_SAVED
// otherDevices.ts
STEP_WAIT_MS = 15_000
// data/pushStorage.ts (nieuw)
pushStorage: SecureBackend
```

- **FC1. Bericht sturen is geen "bezig".** Bericht sturen, Tik opent en de lijsten vallen uit `keepsWork`: het concept blijft staan.
- **FC2. "Niet nu" na een mislukte poging** (ook de terugknop) sluit meteen en roept `turnOff` aan. Zonder poging staat de keuze al op uit. Tijdens het aanzetten doen beide niets. Sluit de pop-up door een tik of link, dan blijft de keuze staan.
- **FC3. Uitzetten dat niet te bewaren is** geldt voor dat account zolang de app draait, ook na opnieuw inloggen. Elke `enter` probeert het alsnog te bewaren. De schakelaar toont dan de eigen tekst uit §A9.
- **FC4. Klaar is klaar.** Een tik die opende, verviel, werd vervangen of bij uitloggen werd vergeten, blijft over een herstart bekend; de laatste 20. Dat staat op het toestel vóór de wachtende tik daar wordt gewist (FC18).
- **FC5. De pop-up staat buiten het scherm.** Zijn toestand blijft bij een haperende verbinding, met de fout, en hij blijft te zien bij `ready` en `reconnecting`. `show` bewaart eerst "gevraagd" en werkt één keer per account per start. `close` is voor een tik, een link en uitloggen; een late uitkomst opent hem niet weer.
- **FC6. Eén vraag, voor één tik.** Er staat hooguit één "Bericht openen?". Het antwoord geldt alleen voor de tik waarvoor hij kwam. Kwam er een nieuwere, dan vervalt het antwoord en krijgt die zijn eigen beslissing. "Openen" zonder verbinding blijft staan: zodra het kan, opent de tik zonder nieuwe vraag, zolang je op dat scherm blijft (FC16).
  - Controle B: `check` draait bij elke verandering, ook bij `reconnecting`. De handler blijft dus staan zolang de navigator er staat.
- **FC7. Een klok die voorliep (Android).** Ligt het moment van aanzetten in de toekomst als er een bericht binnenkomt, dan wordt het nu, op schijf, en daarna geldt de gewone regel. De marge blijft 15 seconden. Blijft de klok voorlopen, dan mist de telefoon berichten tot zijn voorsprong voorbij is: staat in het runbook.
  - Controle B, op de emulator: klok een uur vooruit, aanzetten, klok terug, bericht sturen: het komt aan, ook het tweede. En de gewone gevallen opnieuw: uit, en van vóór het aanzetten.
- **FC8. Tijdsgrens per stap.** Aanmelden, de sessielijst, elke sessie en de laatste stap krijgen elk 15 seconden. Te laat is mislukt, en een laat antwoord zet niets meer in gang en verandert de uitkomst niet. De codestap heeft geen grens: die heeft *Annuleren*. Komt de laatste stap te laat toch aan, dan herstelt de volgende `enter` zo nodig deze telefoon.
- **FC9. Het id van dat moment.** `stopOtherDevices` leest `registrationId()` vlak vóór de laatste stap, niet uit `fresh`.
  - Controle B: de schakelaar staat uit zolang de knop bezig is.
- **FC10. Niet mee in een reservekopie.** Alles uit §A3 loopt via `pushStorage`, met `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`. De opslag van Clerk verandert niet.
  - Controle B: `data/push.ts` en `data/pushSending.ts` gebruiken geen andere opslag. Op Android houdt `expo-secure-store` zijn eigen opslag al buiten een kopie en een overzet; `clubalmanac-push` (aan of uit, en sinds wanneer) nog niet. Haal dat bestand er ook uit, zonder de regels van `expo-secure-store` te verliezen.
- **FC11. Niet achter een blad.** Staat er een blad, menu of venster open (`covered`), dan wacht de tik tot het dicht is, hooguit zijn uur.
  - Controle B: elk `Modal` en elke `Alert` in de app telt mee (`screenBusy.ts`), ook de codestap, de gezichtenbladen en de albumkeuze. De pop-up sluit zelf bij een tik.
- **FC12. Eerst bewaren, dan versturen.** Lukt het bewaren niet, dan gaat er niets weg en staat de tekst uit §A9 bij het formulier. "Opnieuw proberen" bewaart niet opnieuw: die poging stond er al, en "niets verstuurd" zou dan niet waar zijn.
- **FC13. De waarschuwing blijft na een herstart.** Bewaard wordt de poging met `afterUnknown`; na "Tekst aanpassen" alleen de waarschuwing. Ze verdwijnt als er een bericht weg is, of bij uitloggen.
  - Controle B: elke stap die hier iets aan verandert, wordt bewaard.
- **FC14. Uitloggen met een onleesbare opslag.** De app onthoudt dat er is uitgelogd, op het toestel en in het geheugen. De eerste keer dat de opslag weer te lezen is, ook zonder login, gaat de bewaarde aanmelding naar de afmeldlijst. Dat gebeurt één keer. Lukten lezen én schrijven niet en stopte de app daarna, dan blijft de aanmelding staan tot iemand inlogt.
- **FC15. Een tik hoort bij een account.** Dat is het account van de bewaarde aanmelding op deze telefoon; is die er niet, dan wie er is ingelogd; anders vervalt de tik. Is iemand anders ingelogd, dan vervalt hij, zonder vraag. Een tik met een tijd in de toekomst vervalt ook (marge: FC19).

**Bewust niet**

- Een telefoon die net op afstand is uitgelogd, kan zich nog heel even opnieuw aanmelden, zolang zijn sessietoken geldig is. Dat tegenhouden kan alleen de backend, en dit WP verandert `convex/` niet.
- Een tik achter een open blad wacht tot een uur (FC11): het blad sluiten zou half werk weggooien.
- Systeemvensters (delen, fotokiezer, datumkiezer) tellen niet mee als open: de app weet niet betrouwbaar wanneer ze dicht zijn.
- Een bewaarde poging die niet te lezen is, geeft een leeg formulier: er is dan niets om te tonen, en Eerdere berichten laat zien wat weg is.
- Hapert de verbinding precies tijdens het bewaren van "gevraagd", dan kan de pop-up gemist worden: één keer te weinig is beter dan twee keer, en de schakelaar blijft.
- Berichten van vóór het herstellen van een voorlopende klok (FC7) vallen één keer weg: ze zijn niet te onderscheiden van berichten van vóór het aanzetten.

**Gate, extra**: "Niet nu" na een mislukte poging in vliegtuigstand, daarna internet aan: de schakelaar blijft uit; een tik op de proef vanaf Bericht sturen, en terug: de tekst staat er nog; een tik terwijl er een blad openstaat; op Android een tik, de app door het systeem laten sluiten, en openen via *Recente apps*: er opent niets opnieuw; uitgelogd op een melding tikken en inloggen: het doel opent; op Android een bevestiging laten openstaan, naar een andere app en terug, en dan antwoorden: het antwoord telt één keer.

## Fix-cyclus 2

> A, 2027-01-01, na de hercontrole. Nieuw: de uitkomsten `phonesStopped` en `phonesFailed` (§A8) en `TAP_CLOCK_MARGIN_MS = 300_000` (`pushTap.ts`). Verder blijven de signatures gelijk.

- **FC16. "Openen" geldt tot je naar een ander scherm gaat.** Het scherm is het pad waar je antwoordde. Ga je weg voordat de tik opent, dan is het antwoord vervallen, ook als je terugkomt. Staat er half werk, dan komt de vraag opnieuw; op een scherm zonder werk opent de tik gewoon.
- **FC17. "Uitgelogd" alleen als er een andere sessie was.** Was de eerste sessielijst goed en stond er geen andere in, dan is de uitkomst `phonesStopped`, of `phonesFailed` als de laatste stap mislukt. Dat geldt ook bij opnieuw drukken na `phonesLeft`: de tekst klopt dan nog steeds.
  - Controle B: `phonesFailed` telt als half werk, dus de knop blijft. Is er na `phonesStopped` weer een andere telefoon aangemeld, dan verdwijnt de melding, net als bij `done`.
- **FC18. Pas wissen als "klaar" op het toestel staat.** Lukt dat bewaren niet, ook omdat de opslag niet te lezen is, dan blijft de wachtende tik op het toestel staan. In deze start geldt hij wel als klaar en opent hij niet meer. Elke volgende `receive`, `finish`, `forget` en `loaded` probeert het opnieuw en wist hem daarna alsnog. Een nieuwere tik mag zijn plek wel innemen.
  - Bekende rand: stopt de app voordat de opslag weer werkt, dan opent de tik na de herstart nog één keer, binnen zijn uur en alleen bij hetzelfde account.
  - Controle B: de app roept `loaded` aan bij terugkomst in beeld.
- **FC19. Vijf minuten marge.** Een tik vervalt pas als zijn tijd meer dan 5 minuten in de toekomst ligt. Het uur erna verandert niet.

## Fix-cyclus 3

> A, 2027-01-02, na de gate (Wouter, iPhone, build 121): terug van een film of evenement ging naar het scherm dat toevallig openstond.

```ts
// groupRoutes.ts
type BackTab = "albums" | "films" | "geld"
groupTabPath(groupId: string, tab: BackTab): string                     // /groep/<g>?tab=<tab>
// tapRoute.ts (nieuw)
type StackRoute = { name: string; params?: object }                     // de Home-stack, van onder naar boven
type TapStep = { do: "switchTab"; groupId: string; tab: BackTab } | { do: "push"; path: string }
tapSteps(path: string, stack: readonly StackRoute[]): TapStep[]
backTabFrom(param: unknown): BackTab | null
resolveBackTab(i: { requested: BackTab; hasFilms: boolean | undefined; hasSettlements: boolean | undefined; hasClaims: boolean | undefined }):
  { tab: GroupTabKey; moneyTab: MoneyTabKey | null } | null              // undefined: laadt nog; null: nog niet te zeggen
// homeGroup.ts
homeStackMove(stack: readonly StackRoute[], target: HomeButtonTarget): { dismiss: number; push: string | null }
```

- **FC20. Terug gaat naar de groep.** Onder het doel ligt de groepspagina: een film of trailer op Films, een evenement op Geld bij Afrekeningen, een album op Albums. Dat geldt voor de terugknop, terugvegen (behalve bij een film, die heeft dat niet, WP21) en de terugknop van Android. Een bericht met de groep als doel opent zoals nu.
  - **Ligt de pagina van die groep al bovenop** in de Home-stack, dan wisselt die van tab en komt er geen tweede bij. Een modaal scherm dat eerst sluit, telt niet mee.
  - **Anders** komt er een nieuwe groepspagina bovenop wat er lag, ook als dezelfde groep dieper ligt. Er gaat niets uit de stack, want daar kan een half ingevuld scherm tussen staan.
  - **Een tweede keer terug** gaat dus naar het eerdere scherm. Lag er niets (koude start), dan naar Mijn groepen.
- **FC21. De tab uit de route geldt één keer.** De groepspagina neemt hem over en haalt hem uit haar route: daarna telt de keuze van het lid, en een volgende tik met dezelfde tab werkt weer. Zonder tab verandert er niets. Een andere waarde dan de drie telt als geen tab.
  - Zolang niet vaststaat of de tab bestaat, toont de pagina laden, niet eerst Albums. Kiest het lid intussen zelf, dan geldt dat.
  - Bestaat de tab niet (het doel was de laatste film), dan Albums. Zijn er geen afrekeningen maar wel declaraties, dan Geld.
- **FC22. De Home-knop telt vanaf onder.** Er kan nu een tweede groepspagina in de stack liggen, en `dismissTo` stopt bij de bovenste, ook van een andere groep. Home haalt daarom een aantal schermen weg: tot Mijn groepen met daarop de thuisgroep, of tot Mijn groepen.
- **Doel weg of geen lid**: de meldingen blijven zoals ze zijn. Terug gaat naar de groepspagina; die zegt zelf dat je geen lid bent. De knop "Mijn groepen" daar gaat dan echt naar Mijn groepen, niet één scherm terug.

**Controle B**

- De stappen van `tapSteps` na elkaar, met de app open, op de achtergrond en afgesloten, en vanuit Profiel. Koude start: precies Mijn groepen, groep, doel. De groepspagina flitst niet in beeld.
- `switchTab` wijzigt de groepspagina zelf, ook als die niet in beeld is, en niet het scherm dat op dat moment voor is.
- `PushRunner.tsx` en `TabBar.tsx` geven de stack van de Home-tab door, ook vanuit een andere tab.
- Een album verwijderen na een tik: terug op de groep, met de melding.

**Gate, extra**: tik op een film, een evenement en een album, met de app open en afgesloten: terug gaat naar Films, Geld (Afrekeningen) en Albums. Vanuit Bericht sturen: twee keer terug, en de tekst staat er nog. Daarna de Home-knop.

## Fix-cyclus 4

> Regie, 2027-01-02, gevonden in de gate op de emulator (Android, build 16).

- **FC23. Na uitloggen zonder internet werkt aanmelden weer in dezelfde start.** Uitloggen in vliegtuigstand, internet aan, weer inloggen zonder dat de app opnieuw start: de telefoon meldde zich niet aan, ook niet bij terugkomst in beeld. De schakelaar stond op uit terwijl de keuze `aan` was. Na een herstart ging het goed, en uitloggen met internet ook.
  - Is er weer internet, dan meldt `enter` of `turnOn` deze telefoon aan, hoe het stil zetten eerder ook afliep.
  - Blijft gelden: na uitloggen komt er niets meer binnen, ook geen bericht dat bij Firebase wachtte, en een late afmelding haalt het nieuwe token niet weg.
  - Ook zonder herstart of terugkomst in beeld: komt het token te laat of niet, dan probeert de app het vanzelf opnieuw. Hooguit 5 keer per keer inloggen of aanzetten, in beide gevallen: een verbinding die steeds net te traag is, geeft geen eindeloze reeks. Een gelukte aanmelding begint weer bij nul. Na uitloggen of uitzetten volgt er geen poging meer.
  - Een afmelding die blijft lopen, telt mee: een nieuw token wordt pas gevraagd als elke eerdere afmelding klaar is, ook bij twee vragen tegelijk. De volgorde staat in `lib/pushToken.ts`.
  - Oorzaak (gemeten door B): zonder goede verbinding komt de afmelding bij Google soms pas na 10 tot 30 seconden terug, en de vraag aan Expo had op Android geen grens. Die vraag doet de app op Android nu zelf (`data/push.ts`): loop hem na bij een upgrade van expo-notifications.
  - Controle B, op de emulator: bovenstaande stappen, met een proef die aankomt; en uitloggen zonder internet met een wachtend bericht, ook met opnieuw inloggen.

## Uitkomst van audit en red-team

- **Ronde 1** (op 9101dc2): niets blokkerends. Audit twee "moet" en vijf "mag", red-team zes middel en negen laag. Alles in fix-cyclus 1, behalve de telefoon die zich na uitloggen op afstand nog even kan aanmelden (akkoord Wouter).
- **Hercontrole** (op 2c7b17b): audit akkoord; 19 mutatie-checks, alle gevangen door de tests. FC7 (Kotlin) en de bedrading van de schermen zijn alleen gelezen. Red-team niets hoogs; één nieuw punt op de grens van laag en middel (FC16, kwam door FC6) en vier lage. Vier punten in fix-cyclus 2, de rest staat bij "Bewust niet".
- **Fix-cyclus 2** is door regie nagelezen, zonder nieuwe ronde: vijf kleine bestanden, regels vast in tests.
- **Fix-cyclus 3** (op c9d461b): audit akkoord, geen "moet". Twee punten bewust niet: valt het internet weg na een tik op een evenement, dan staat er na terug "Laden…" tot er weer verbinding is; en het openen zonder beweging duurt een vaste seconde. De volgorde van de stappen in `PushRunner.tsx` en `TabBar.tsx` heeft geen test: loop de gate-stappen van FC20 en FC22 na bij een upgrade van expo-router.
- **Fix-cyclus 4** (op c0249c5): audit akkoord, geen "moet". Drie punten bewust niet, alle bij een trage verbinding:
  - Zijn de 5 pogingen op voordat het internet terug is, dan kan de telefoon pas bij de volgende terugkomst in beeld aangemeld raken.
  - De pop-up kan "lukt nu niet" tonen terwijl de aanmelding even later toch lukt; "Niet nu" zet meldingen dan weer uit.
  - Duurt het token elke keer langer dan 10 seconden, dan lukt aanmelden niet.
  - Gate op de emulator (Android, build 17, 2027-01-02): uitloggen in vliegtuigstand, internet aan, inloggen in dezelfde start: schakelaar aan, één aanmelding op dev, proef binnen 5 seconden binnen. Het wachtende bericht na offline uitloggen is door B gecontroleerd op een debug-build van 89cb4fb, niet opnieuw op build 17. Op een iPhone is deze wijziging nog niet gelopen: doen vóór de release van 2.0.6.
- Alleen op een toestel vast te stellen: aflevering via Apple en Google, de foto op iOS, en de dunne laag rond vensters en dialogen (`data/alert.ts`, `components/Modal.tsx`).
