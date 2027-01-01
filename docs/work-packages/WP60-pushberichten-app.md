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

1. **Clerk vraagt een code per mail voordat een sessie mag worden beëindigd**, als je langer dan 10 minuten geleden inlogde (F3). De knop uit besluit 5 heeft dus een codestap nodig, een scherm dat niet in het ontwerp staat (§A8, open vraag 1).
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
| een tik die nog moet openen, hooguit 1 uur | §A6 |
| een verzending zonder uitkomst, per account en groep | §A7 |

Het push-token bewaart de app niet. Op iOS overleeft dit een herinstallatie: de pop-up komt dan niet opnieuw.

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
- **`turnOff`** bewaart `uit`, zet het aanmeld-id op de afmeldlijst en roept `phone.stop()` aan. Ook zonder internet is de uitkomst `off`.
- **`signOut`**, vóór het uitloggen bij Clerk: eerst het aanmeld-id op de afmeldlijst (op het toestel bewaard), dan `phone.stop()` en de afmelding. Samen hooguit 5 seconden, en nooit een fout: uitloggen gaat altijd door. Stopt de app ertussen, dan maakt de volgende start het af. De keuze `aan` blijft: wie opnieuw inlogt, hoeft niets te doen. Met `deletedUserId` gaat ook de keuze van dat account weg.
- **Een aanmelding die nog liep** en na `signOut` of `turnOff` een id teruggeeft, wordt meteen afgemeld.
- **`flush`** maakt de afmeldlijst leeg, ook uitgelogd: bij elke start en als het internet terugkomt. Zonder login, want `unregister` vraagt die niet.
- **Een sessie die vanzelf afliep** roept niets aan. De aanmelding blijft; na opnieuw inloggen komt er een nieuwe. "Opnieuw inloggen" op het scherm "App start niet" telt ook zo.
- **Elke server-aanroep duurt hooguit 10 seconden** voor de app. Convex verstuurt hem daarna nog als de verbinding terugkomt; alle aanroepen mogen herhaald worden.

`phone.stop()` zorgt dat het toestel zelf niets meer toont, ook zonder internet en met de app dicht, en wist de meldingen in het berichtencentrum. Op iOS is `unregisterForNotificationsAsync` daarvoor genoeg. **Android vraagt meer**: dat mislukt zonder internet. Voorstel: de eigen module (`app/modules/clubalmanac-video`, of een nieuwe ernaast) zet de ontvanger van Firebase-berichten in de app uit en bij aanmelden weer aan (`PackageManager.setComponentEnabledSetting`; blijft staan na afsluiten en herstarten). Dit is niet empirisch getoetst: B bewijst het op een emulator met Google Play. Werkt het niet, dan stopt B en meldt het; een taak die de afmelding later verstuurt (`expo-background-task`) laat een gat open. Het kanaal uitzetten is geen optie: de app kan het daarna niet meer aanzetten.

### A5. De pop-up (`app/src/lib/pushPopup.ts`)

- Hij komt op **Mijn groepen of een groepspagina** (A1.5), 1 seconde nadat alles hieronder klopt: ingelogd en klaar, app in beeld, Home heeft zijn keuze gemaakt, lid van minstens één groep, `ready`, nog nooit gevraagd, meldingen nog niet aan, het systeem weigert ze niet, geen tik of bewaarde keuze die wacht, geen dialoog of menu open. Is de app in deze start geopend door een link of een tik, dan niet; de volgende start wel.
- **Gevraagd** geldt zodra hij verschijnt, niet pas bij een antwoord: `markAsked` schrijft eerst `uit`. Lukt dat schrijven niet, dan komt hij niet. Alleen *Aanzetten* maakt er `aan` van.
- Komt er een tik of link binnen terwijl hij openstaat, dan sluit hij.
- *Aanzetten* roept `turnOn` aan. Geweigerd: hij sluit zonder melding. Mislukt: hij blijft staan met de fout.

```ts
popupDue(i: { gate: GateState; appState: string; pathname: string; homeDecided: boolean; groupCount: number | undefined
  push: PushState; asked: boolean; openedByLinkOrTap: boolean; taskWaiting: boolean; dialogOpen: boolean }): boolean
POPUP_DELAY_MS = 1000 · POPUP_TEXT = { title, on, later, failed }
```

### A6. De tik (`app/src/lib/pushTap.ts`)

```ts
type Tap = { key: string; path: string; at: number }
pushTargetPath(data: unknown): string | null
tapFrom(r: { actionIdentifier: string; notification: { date: number; request: { identifier: string; content: { data: unknown } } } }, now: number): Tap | null
tapDecision(i: { tap: Tap; gate: GateState; pathname: string; now: number; handledKey: string | null }): { do: "wait" | "drop" } | { do: "open" | "ask"; path: string }
keepsWork(pathname: string): boolean
tapToStore(t: Tap): string · tapFromStore(raw: string | null): Tap | null
DEFAULT_TAP = "expo.modules.notifications.actions.DEFAULT" · TAP_KEEP_MS = 3_600_000 · OPEN_TAP_CONFIRMATION: Confirmation
```

- **Het pad** komt alleen uit `kind`, `groupId` en `id`: `film` → filmscherm, `album` → album, `event` → afrekening, `group` → groepspagina. Ids: 1 tot 64 letters, cijfers, `_` of `-`. Iets anders, een onbekend `kind` of een link: geen pad, de app opent gewoon. Extra velden tellen niet.
- **Eén keer per tik**: de sleutel is het id van de melding met zijn tijd. De app bewaart de tik (§A3), wist hem dan bij Expo, en haalt hem weg zodra hij opent of vervalt. Een tweede tik vervangt een eerste die nog wacht.
- **Nog niet klaar** (laden, geen verbinding, uitgelogd, code invullen): wachten, hooguit een uur. Uitloggen haalt hem weg.
- **De keuze van Home** (thuisgroep openen) gaat niet over het doel heen.
- **Bezig met iets** (`keepsWork`: toevoegen, een nieuwe groep, album, uitnodiging, declaratie of filmproject, bewerken, draaien, locatie, bericht sturen, account verwijderen, ideeën, probleem melden): eerst de vraag uit §A9. *Annuleren* laat de tik vervallen. Bij *Openen* sluit een modaal scherm eerst.
- **Al op dat scherm**: niets.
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
attemptToStore(a: Attempt): string · attemptFromStore(raw: string | null): SendState   // onleesbaar: gewoon beginnen
SLOW_MS = 15_000
```

`afterUnknown`: er is een eerdere, andere poging waarvan de uitkomst onbekend bleef. Die vlag blijft staan tot er een bericht weg is. Een gebeurtenis die niet bij de stap of de `requestId` hoort, verandert niets.

- **`requestId`**: nieuw bij elk bevestigscherm dat opengaat. Hetzelfde bij dubbel tikken, bij "Opnieuw proberen" en na een herstart van de app. De app bewaart de poging vóór de aanroep en haalt hem weg bij een antwoord.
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
  stopPhones(registrationId: string | null): Promise<unknown>
}): Promise<{ kind: "done" | "nothing" | "cancelled" | "phonesLeft" } | { kind: "partly"; signedOut: number; left: number }>
stopResultNotice(r): { kind: "success" | "error"; message: string } | null
stopButtonShown(i: { ready: boolean; hasOther: boolean | undefined; unfinished: boolean }): boolean
```

1. De bevestiging (§A9).
2. Deze telefoon opnieuw aanmelden (`fresh`). Mislukt dat: niets stoppen, `nothing`. Staan meldingen hier uit, dan is het id `null`.
3. De sessies vers lezen. Staat de eigen er niet in, dan is de lijst niet te vertrouwen (F3): `nothing`.
4. Elke andere sessie beëindigen, nooit de eigen. Vraagt Clerk een code, dan één keer de codestap, en dan verder. Gestopt zonder dat er iets is beëindigd: `cancelled`, er is niets veranderd. Mislukt er een, dan gaat hij door met de rest. Daarna leest hij de sessies opnieuw, want een antwoord zonder fout bewijst niets (F3). Wat er dan nog staat, is niet gelukt; een sessie die al weg was wel. Is die tweede lijst niet te vertrouwen, dan telt niets als gelukt.
5. Pas als alleen de eigen sessie over is: `stopOtherPhones` met het verse id. Is er nog een toestel over, dan niet: anders verdwijnt de knop terwijl dat toestel zich weer aanmeldt. Uitkomst `partly`. Mislukt alleen deze stap: `phonesLeft`.

Bij `partly` en `phonesLeft` blijven de melding en de knop staan; opnieuw drukken maakt het af. De knop komt pas als deze telefoon klaar is met aanmelden, anders telt hij zichzelf mee.

**De codestap**: een venster met "Vul de code in", het veld, *Verder* en *Annuleren*, zoals de codestap van het inloggen, met dezelfde foutmeldingen. De code gaat naar het e-mailadres van het account.

### A9. Teksten

| Plek | Tekst |
|---|---|
| Pop-up | Meldingen van je club? · Aanzetten · Niet nu |
| Aanzetten mislukt (pop-up, schakelaar) | Aanzetten lukt nu niet. Controleer je verbinding en probeer het opnieuw. |
| Instellingen | Meldingen · Andere toestellen uitloggen |
| Kanaal op Android | Berichten (id `berichten`) |
| Tik tijdens iets anders | **Bericht openen?** Je bent hier nog bezig. Wat je niet hebt bewaard of verstuurd, gaat verloren. · Openen |
| Bereik | 12 van de 17 leden krijgen dit · 1 van de 17 leden krijgt dit · Alle 17 leden krijgen dit · Het andere lid krijgt dit · Niemand krijgt dit: geen lid heeft meldingen aan · Niemand krijgt dit: er zijn geen andere leden |
| Versturen | **Bericht versturen?** 12 leden krijgen dit meteen op hun telefoon. Terughalen kan niet. · Versturen (1: "1 lid krijgt dit meteen op zijn telefoon.") |
| Idem na onbekend | ervoor: "Kijk eerst bij Eerdere berichten of het vorige bericht weg is." |
| Onbekend | Geen antwoord. Je bericht is misschien al verstuurd. · Opnieuw proberen · Tekst aanpassen |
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

Nieuw in `app/tests/`: `pushDevice`, `pushPopup`, `pushTap`, `pushMessage`, `pushSend`, `otherDevices`, `pushConfig` (`app.config.ts`), `pushRoutes` en `pushPrivacy` (app en site). Bijgewerkt: `groups` (§A11). Geen test, dus gate of emulator: de schermen, `phone.stop()`, de extensie, de codestap bij Clerk.

**Gate, extra**: de knop met een login ouder dan 10 minuten; op Android uitloggen in vliegtuigstand, app afsluiten, internet aan, bericht sturen: er komt niets; een tik terwijl de sessie is verlopen; een tik tijdens Toevoegen; meldingen uit in het systeem en weer aan.

### A-keuzes

1. De pop-up op Mijn groepen én de groepspagina, niet na een link of tik, en alleen voor wie lid is van een groep.
2. De keuze `aan` blijft bewaard na uitloggen, zodat wekelijks opnieuw inloggen niets kost.
3. Een tik blijft een uur geldig, ook over een herstart.
4. Bij een half ingevuld scherm vraagt de app het eerst.
5. Een onduidelijke verzending zet de tekst vast tot er een antwoord is, of tot de oprichter zelf kiest voor een nieuw bericht.
6. Met één toestel dat niet uitlogt, stopt de app de meldingen nog niet, zodat de knop blijft.
7. Ook "Alle evenementen" in de keuzelijst; de draft noemde alleen films en albums.

### Open vragen voor Wouter

1. **De knop "Andere toestellen uitloggen" vraagt eerst een code uit je mail** (A1.1). Advies: ja. Het is dezelfde stap als inloggen, en wie je open telefoon pakt, kan je dan niet overal uitloggen. Het alternatief, zonder code, laat de server de sessies beëindigen: dat is een eigen backend-WP. De spec gaat uit van de code.
