# WP49: Declaraties open en dicht (backend)

> Draft van regie, 2026-11-29. Alleen `convex/` (backend nooit in een app-WP). Bouwt op [WP45](./WP45-declaraties.md) en [WP45b](./WP45b-declaraties-app-backend.md). De app volgt in een eigen WP, het clubboek in een eigen sessie.

## Productdoel

De penningmeester zet declaraties vanuit het clubboek open met een einddatum, en weer dicht. Alleen zolang ze open staan, kan een lid een nieuwe declaratie versturen. De app kan zien of declaraties open staan (tot wanneer) en of het lid zelf nog declaraties heeft, zodat Geld alleen verschijnt als het iets te tonen heeft.

## Besluiten (Wouter, 2026-11-29)

1. Het clubboek zet declaraties open met een einddatum, of dicht. Na de einddatum zijn ze vanzelf dicht.
2. In de app komt een kaart zoals bij een filmproject ("Declaraties · open tot …") zolang ze open staan (app-WP).
3. Geld is zichtbaar als de groep een afrekening heeft, of declaraties open staan, of het lid zelf declaraties heeft die het clubboek nog niet opruimde. Dat laatste volgt het opruimen na de jaarafsluiting.
4. Dicht: geen nieuwe declaraties. Intrekken, besluiten en opruimen gaan door.
5. Is Geld er alleen voor declaraties of alleen voor afrekeningen, dan geen subtabs (WP48, ongewijzigd).

## Invarianten

1. Open betekent: er is een einddatum en vandaag (datum in Nederland) valt er niet na. Geen cron nodig; de stand volgt uit de datum.
2. Alleen het clubboek zet de stand, via een HTTP-route met het lees-en-besluit-geheim van WP45 (zelfde toegang, één weigering, constante tijd). Geen publieke functie wijzigt hem.
3. De stand hoort bij de groep van `CLAIMS_GROUP_ID`. Zonder stand zijn declaraties dicht (fail-closed).
4. Versturen (`submitNew`, en `submit` van het conceptpad) weigert met een eigen foutcode als declaraties dicht zijn, vóór de grenzen. Intrekken, `POST /claims/decision` en `POST /claims/purge` kijken niet naar de stand.
5. Een lid leest de stand en of hij zelf declaraties heeft, zonder iets te verraden over andere groepen of andere leden (zoals `isEnabled`, WP45b).
6. Groep weg → de stand weg (cascade).

## Gegevens en functies (voorstel; A legt vast)

- Opslag van de stand per groep: de einddatum (`jjjj-mm-dd` of geen), wanneer gezet.
- Route voor het clubboek, bv. `POST /claims/window` met `{ openUntil: "jjjj-mm-dd" | null }`; `null` is dicht. Grenzen op de datum (niet in het verleden; een redelijke bovengrens).
- Het clubboek ziet de huidige stand terug, bv. als extra veld in `GET /claims` (toevoeging; `"v": 1` blijft).
- Een query voor de app: voor een lid van de groep of declaraties open staan, tot wanneer, en of hij zelf declaraties heeft die geen concept zijn; voor een lid van een andere groep "niets"; voor een niet-lid `NOT_MEMBER`.
- Wat er met `isEnabled` gebeurt (behouden, aanpassen of vervangen): A kiest en legt vast. De app op `main` (WP48, nog niet uitgebracht) gebruikt hem.

## Edge cases en scope

- **In**: de stand, de route, het extra veld in `GET /claims`, de query, de weigering bij versturen, cascade, MON1, migratie-tooling, tests, runbook.
- **Niet**: de app (kaart, zichtbaarheid van Geld), de schakelaar in het clubboek, meldingen of mail bij openen.
- Einddatum vandaag: open tot en met vandaag. Op reis: de datum in Nederland telt.
- Wordt de groep van `CLAIMS_GROUP_ID` gewijzigd: de stand van de oude groep telt niet meer.

## Risico-assessment

- **security/privacy: medium.** Een extra schrijfweg van buiten op het bestaande geheim; een nieuwe leesvraag voor leden. Toegangsdefinitie en inventaristests bijwerken.
- **multi-user/concurrency: laag.** Eén schrijver; een verzending tegelijk met dichtzetten mag in elke volgorde.
- **ops: laag.** Geen nieuwe env-vars. Runbook: hoe je declaraties open en dicht zet, en dat ze zonder stand dicht zijn (ook na een migratie-reset).
- **data/schema-evolutie: laag.** Een nieuwe, lege tabel of rij.
- **kosten: € 0.**

## Cross-refs

- WP45 (geheim, routes, foutcodes), WP45b (`isEnabled`, `submitNew`), WP38 (filmproject: open met einddatum, als voorbeeld), cascade-matrix (G-rij), WP10 (MON1).

## Aanpak

A (spec-criticus en RED tests) → B → audit → red-team op de nieuwe route. Daarna op dev via de stapel. Dan de app-WP (kaart, zichtbaarheid van Geld, de iPhone-check van alle drie de gevallen van subtabs), en de schakelaar in het clubboek.

## Acceptance

- Tests: de stand en de datumregel, de route (toegang, vorm, antwoord), het extra veld in `GET /claims`, de query, de weigering bij dicht, intrekken bij dicht, cascade, MON1, inventaris.

---

## Spec-criticus aanvullingen (A vult in)

> A, 2026-11-29. Geen oude code (nieuw onderwerp). Bronnen: WP45 (§A2, §A5–A8, §A10, §A11), WP45b (§A2, §A3), WP38 (einddatum, A1.5–A1.6), `convex/expenseClaims.ts`, `convex/lib/claimShape.ts`, `convex/groups.ts`, `convex/monitoring.ts`, `tests/migration/fkOracle.ts`. Namen van tabel, velden, route, query en foutcode zijn A-keuzes; het hoe is aan B.

### A1. Blinde vlekken

1. **Een query volgt de klok niet.** Convex rekent een query opnieuw uit als de gegevens veranderen, niet als de dag om is. Een app die "open tot vandaag" toont, blijft dat na middernacht tonen tot er iets anders verandert. De backend weigert dan wel (`CLAIMS_CLOSED`). De app-WP vergelijkt `openUntil` dus zelf met vandaag in Nederland, en vangt `CLAIMS_CLOSED` op. Omgekeerd (dicht → open) gaat altijd via de route, dus wel live.
2. **De stand van een oude groep komt terug.** Zet je `CLAIMS_GROUP_ID` naar een andere groep en later terug, dan telt de stand van toen weer, ook als die nog open is. Runbook: eerst dichtzetten, dan wisselen.
3. **Migratie-reset en T0.** De tooling leegt de tabel (MON1, zoals `expenseClaims`); de import vult hem niet. Daarna zijn declaraties dicht tot het clubboek ze opnieuw openzet, met de nieuwe `CLAIMS_GROUP_ID`.
4. **Welke "eigen declaraties" tellen voor Geld.** Besluit 3 bedoelt wat het lid in de lijst ziet: elke status behalve `draft`, ook ingetrokken en besloten, tot het clubboek opruimt. Een concept telt niet (de app kent geen concepten; ze bestaan alleen via het dashboard).
5. **Dicht en concepten.** Invariant 4 noemt alleen versturen. Een concept bewaren, wijzigen en weggooien gaat door als declaraties dicht zijn; verzenden (`submit`) niet. Zo blijft een concept staan tot het weer open is.
6. **Volgorde van de weigering.** Een lid buiten de groep of in een andere groep moet niets leren over de stand: `NOT_MEMBER` en `CLAIMS_DISABLED` gaan vóór `CLAIMS_CLOSED`. Bij `submit` gaat `WRONG_STATUS` ervoor (een verzonden declaratie opnieuw verzenden blijft `WRONG_STATUS`, zoals WP45 A-keuze 3). Bij `submitNew` gaat `CLAIMS_CLOSED` vóór de invoer: in een dichte stand heeft een invoerfout geen zin.
7. **"Niet in het verleden" en middernacht.** Het clubboek kan net na middernacht in Nederland nog "gisteren" sturen; dat is dan het verleden (400). Vandaag mag altijd: open tot het eind van vandaag. Dichtzetten is `null`, niet een datum van gisteren.
8. **Herhalen.** Het clubboek kan dezelfde stand opnieuw sturen (een retry). Dat is geen fout: 200, met de nieuwe `setAt` (A-keuze 6).
9. **Gelijk versturen en dichtzetten.** Beide volgordes zijn geldig: eerst versturen geeft een gewone declaratie, eerst dichtzetten geeft `CLAIMS_CLOSED`. Convex zet ze achter elkaar; geen extra afspraak nodig (niet getest).
10. **`isEnabled` zegt na WP49 iets anders dan de app denkt.** `true` betekent "dit is de groep van declaraties", niet "je kunt nu versturen". Tot de app-WP toont de app op `main` Geld met "Nieuwe declaratie", ook als het dicht is; versturen geeft dan `CLAIMS_CLOSED`. WP48 is nog niet uitgebracht, dus geen lid merkt het (§A7).

### A2. Opslag van de stand

Nieuwe tabel `claimWindows`, ten hoogste één rij per groep:

| Veld | Type | Betekenis |
|---|---|---|
| `groupId` | `v.id("groups")`, verplicht | de groep |
| `openUntil` | `jjjj-mm-dd` of `null` | de einddatum; `null` is dicht |
| `setAt` | ms | wanneer het clubboek de stand het laatst zette |

Index `by_group` op `groupId`. Geen `v.any()`, geen `v.record()`. Geen rij betekent dicht (invariant 3). Dichtzetten laat de rij staan met `openUntil` `null`, zodat het clubboek ziet wanneer.

**De datumregel**: open als `openUntil` niet `null` is en vandaag in Nederland (`dateInNetherlands`, WP45 §A3) er niet na valt. Dus open tot en met de einddatum, tot 24:00 Nederlandse tijd, ook in de zomertijd en op reis. Alleen de rij van de groep van `CLAIMS_GROUP_ID` telt; een rij van een andere groep doet niets.

### A3. `POST /claims/window`

Het clubboek zet de stand. Toegang: het lees-en-besluit-geheim (`CLAIMS_SECRET`, `_PREVIOUS`), precies zoals WP45 §A5, met dezelfde weigering byte voor byte; het purge-geheim en `FINANCE_SECRET` geven 403. Geen CORS, geen `OPTIONS`.

Body: precies `{ "openUntil": "jjjj-mm-dd" | null }`. Volgorde, de eerste die faalt bepaalt het antwoord, en er verandert niets:

1. Toegang (WP45 §A5): 403 `{ "v": 1, "error": "forbidden" }`, ook bij een kapotte of te grote body.
2. Body groter dan 1 KiB (1024 bytes): 413 `{ "v": 1, "error": "too_large" }`. Te groot én kapot: 413.
3. De vorm: geen JSON, geen object, `openUntil` ontbreekt, een ander veld (ook `groupId`), `openUntil` geen tekst en geen `null`, geen echte datum `jjjj-mm-dd`, vóór vandaag in Nederland, of meer dan 366 dagen na vandaag (kalenderdagen, A-keuze 4): 400 `{ "v": 1, "error": "invalid", "reason": "<pad>: <korte reden>" }`. De reden noemt geen waarde uit de body.
4. Opslaan, in één interne mutation, voor de groep van `CLAIMS_GROUP_ID`: `openUntil` zoals gestuurd, `setAt` nu. Is de groep intussen weg: 403. Een tweede keer zetten vervangt de rij (één rij per groep).

200: `{ "v": 1, "ok": true, "window": <de stand> }`. Query-parameters doen niets.

**`<de stand>`** (ook in `GET /claims`): precies `{ "openUntil": "jjjj-mm-dd" | null, "open": boolean, "setAt": ISO 8601 UTC | null }`. `open` volgt de datumregel op het moment van het verzoek; `openUntil` staat er ook als de datum voorbij is (dan `open` false). Zonder rij: `{ "openUntil": null, "open": false, "setAt": null }`.

### A4. `GET /claims`: het extra veld

Het antwoord wordt `{ "v": 1, "window": <de stand>, "claims": [...] }`: één veld erbij, `claims` ongewijzigd, `"v"` blijft 1. De stand is die van de groep van `CLAIMS_GROUP_ID` op dat moment, uit dezelfde interne query. Het voorbeeld in `tests/fixtures/wp45/claims.response.json` krijgt het veld; nieuw zijn `window.request.json` en `window.response.json`.

### A5. `expenseClaims.overview` (query voor de app)

- **Args**: `{ groupId: v.id("groups") }`. **Return**: `null`, of precies `{ open: boolean, openUntil: string | null, hasClaims: boolean }`, met een validator zonder `any` of `record` (WP23).
- Uitgelogd of zonder users-rij: een fout, geen antwoord.
- Geen lid, de groep bestaat niet (meer), een admin elders of de webmaster: `NOT_MEMBER`, voor de groep van `CLAIMS_GROUP_ID` en elke andere groep dezelfde weigering (geen orakel, zoals `isEnabled`).
- Lid van een andere groep, of `CLAIMS_GROUP_ID` ontbreekt, is leeg of geen groep: `null`. Gooit niet. Een stand van die groep doet niets.
- Lid van de groep van `CLAIMS_GROUP_ID`: altijd een object.
  - `open`: de datumregel (§A2).
  - `openUntil`: de einddatum als `open` true is, anders `null`. Een voorbije datum ziet het lid niet; het clubboek wel.
  - `hasClaims`: of de caller in deze groep een declaratie heeft die geen concept is en nog niet is opgeruimd (A1.4). Declaraties van anderen tellen niet.
- Leest alleen. Hangt niet af van een afrekening (die vraagt de app apart, WP41).

### A6. De weigering bij versturen

Nieuwe foutcode `CLAIMS_CLOSED` (ConvexError `{ code }`). Er verandert niets.

- `submitNew`: ingelogd → `NOT_MEMBER` → `CLAIMS_DISABLED` → **`CLAIMS_CLOSED`** → invoer (`TITLE_INVALID`, `DATE_INVALID`, `AMOUNT_INVALID`) → grenzen.
- `submit`: ingelogd → `NOT_MEMBER` → `CLAIMS_DISABLED` → `WRONG_STATUS` → **`CLAIMS_CLOSED`** → grenzen.
- Niet: `saveDraft`, `deleteDraft`, `withdraw`, `listMine`, `isEnabled`, `GET /claims`, `POST /claims/decision`, `POST /claims/purge` (invariant 4, A1.5). Die werken bij dicht zoals in WP45.

### A7. `isEnabled`: behouden, ongewijzigd

Gekozen: `isEnabled` blijft precies zoals WP45b §A2 (ook bij dicht `true` voor een lid van de groep). Waarom: de app op `main` (WP48) gebruikt hem; weghalen breekt die app, en hem "open" laten betekenen verbergt Geld voor een lid met declaraties (tegen besluit 3). De app-WP stapt over op `overview`; daarna haalt een kleine backend-WP `isEnabled` weg (backend eerst, eigen branch). Tot dan A1.10.

### A8. Cascade, MON1, migratie-tooling, runbook

- **G8** (groep weg): de rij van de groep in `claimWindows` weg, in `deleteGroupCascade`, dus ook bij M2-e. Andere groepen blijven. Account weg en uit de groep gaan raken de stand niet (geen koppeling met een gebruiker). B zet de rij in `docs/cascade-matrix.md`.
- **MON1**: `claimWindows.groupId` → `groups`, verplicht, in `MONITORED_FKS`. Gevolg (zoals WP45): de migratie-tooling telt en leegt de tabel; de import vult hem niet (`NOT_LOADED_BY_IMPORT`).
- **Runbook** (B), in "Clubboek → Declaraties" van `external-services.md`: de route en de body; zonder stand dicht, ook na een reset of op T0 (dan opnieuw openzetten, na `CLAIMS_GROUP_ID`); open tot en met de einddatum (Nederlandse tijd); dichtzetten met `null`; vóór het wisselen van `CLAIMS_GROUP_ID` eerst dichtzetten (A1.2); een lid krijgt bij dicht `CLAIMS_CLOSED`, intrekken en besluiten gaan door. Geen nieuwe env-vars.

### A9. Toegangsdefinitie (bijwerking van WP45 §A10)

- Beschermd object erbij: de stand. Schrijven: alleen het clubboek met het lees-geheim, alleen voor de groep van `CLAIMS_GROUP_ID`. Lezen: het clubboek (`GET /claims`, de route), en een lid van die groep via `overview` (zonder `setAt`).
- Publieke functies van de module: de zeven van WP45/WP45b plus `overview` (query). Geen publieke functie schrijft `claimWindows`. Geen nieuw publiek pad met een `expenseClaims`-id.
- HTTP: `POST /claims/window` erbij; geen andere route onder `/claims`.
- Inventaristests: `tests/expenseClaims/inventory.test.ts`, `tests/readWhitelist/inventory.test.ts` (`expenseClaims:overview`), `tests/images/httpRoute.test.ts`.

### A10. Waar de tests staan

- `tests/expenseClaims/_claims.ts`: `seedWorld` zet beide groepen open tot 2026-12-31 (rechtstreeks in `claimWindows`); helpers voor de stand en de route.
- `window.test.ts`: §A2 (datumregel) en §A3 (route: vorm, grenzen op de datum, 413, antwoord, één rij), §A4 (het veld in `GET /claims`).
- `overview.test.ts`: §A5.
- `closed.test.ts`: §A6 (weigering, volgorde, wat doorgaat, de oude groep).
- `access.test.ts`: de route in de lijst van routes (elke weigering, geen lek).
- `cascade.test.ts`, `integrity.test.ts`: §A8.
- `isEnabled.test.ts`: ongewijzigd bij dicht (§A7).
- `contract.test.ts` en `tests/fixtures/wp45/`: het extra veld en de route.
- Aangepast: `get.test.ts` (lege lijst met het veld), `inventory.test.ts`, `tests/readWhitelist/inventory.test.ts`, `tests/images/httpRoute.test.ts`, `tests/migration/fkOracle.ts`.

### A-keuzes

1. Tabel `claimWindows` (`groupId`, `openUntil`, `setAt`), index `by_group`, ten hoogste één rij per groep; dicht laat de rij staan met `openUntil` `null`.
2. Route `POST /claims/window`, met het lees-en-besluit-geheim (niet het purge-geheim). Body precies `{ openUntil }`.
3. Grens van de body: 1 KiB.
4. Grenzen op de datum: niet vóór vandaag in Nederland, niet na vandaag plus 366 kalenderdagen (zoals WP38 "hooguit een jaar", met een schrikkeljaar erin).
5. `<de stand>` is `{ openUntil, open, setAt }`, in `GET /claims` (veld `window`) en in het antwoord van de route; `open` rekent de backend uit, zodat het clubboek geen tijdzone hoeft te kennen.
6. Dezelfde stand opnieuw zetten is 200 en vernieuwt `setAt`.
7. Query `expenseClaims.overview({ groupId })` → `null` of `{ open, openUntil, hasClaims }`; `openUntil` alleen als het open is.
8. `hasClaims`: eigen declaraties in die groep in elke status behalve `draft`.
9. Foutcode `CLAIMS_CLOSED`, op de plek van §A6.
10. Bij dicht gaan concepten bewaren, wijzigen en weggooien door.
11. `isEnabled` blijft ongewijzigd tot de app over is (§A7).
12. Cascade-rij G8; MON1 op `claimWindows.groupId`; niet in de import.

### Open vragen voor Wouter

Geen. A1.10 (de app op `main` toont tot de app-WP "Nieuwe declaratie" ook als het dicht is) raakt geen lid, want WP48 is nog niet uitgebracht. Wordt WP48 toch eerder uitgebracht, dan eerst de app-WP.

**Regie (2026-11-29):** A-keuzes 1–12 aanvaard. `isEnabled` blijft tot de app-WP; daarna haalt een kleine backend-WP hem weg.

## Fix-cyclus 1 (regie, 2026-11-29)

Na audit (geen blocker, 1 should-fix) en red-team (geen gat, 2 zou, 1 nice) op `354d32b`. A legt vast, B bouwt.

- **H1. `setAt` opgeslagen** (audit 1): dezelfde stand opnieuw sturen ververst `setAt` in de rij, zichtbaar in `GET /claims`.
- **H2. `open` niet uit een query** (audit 4, red-team 1): de interne query voor het clubboek geeft de ruwe stand (`openUntil`, `setAt`); de route rekent `open` uit met zijn eigen klok. `overview` mag in de query blijven rekenen (de app vergelijkt zelf, A1.1). Runbook: het clubboek leest `openUntil` als bron.
- **H3. Datum ook in de mutation** (audit 5, red-team 2): de interne mutation controleert de datum met zijn eigen klok; een datum die daar al voorbij is, wordt niet opgeslagen (400 via de route).
- **H4. Groep weg in de mutation** (audit 2): test met een directe aanroep van de interne mutation.
- **H5. Geen andere schrijfweg** (audit 3): een statische test dat `claimWindows` alleen in `expenseClaims.ts`, `schema.ts` en `monitoring.ts` (en `migration.ts` via de lijst) voorkomt.
- **H6. Ongeldige rij is dicht** (red-team 3): `isWindowOpen` geeft dicht bij een `openUntil` die geen geldige datum is.
- §A10: "ongewijzigd bij dicht" voor `isEnabled` staat in `closed.test.ts` (audit 6).

**A (2026-11-29) op fix-cyclus 1:**

- **H1.** Dezelfde stand opnieuw: de rij krijgt de nieuwe `setAt`, en `GET /claims` toont die (ISO).
- **H2.** De interne query van `GET /claims` (`listForClubbook`) geeft de stand ruw: `window` is precies `{ openUntil, setAt }`, met `setAt` in ms, of `{ openUntil: null, setAt: null }` zonder rij. Geen `open`. De route rekent `open` uit met haar eigen klok en zet `setAt` om naar ISO; wat het clubboek ziet (§A3, §A4) blijft gelijk. Getest op de vorm van de interne query; het verschil in klok zelf is in convex-test niet te zien.
- **H3.** De interne mutation (`setWindowFromClubbook`) houdt zich aan dezelfde datumregels als §A3 (een echte datum, niet vóór vandaag in Nederland, hooguit 366 dagen erna), met haar eigen klok. Haalt de datum dat niet: `{ kind: "invalid" }`, er wordt niets opgeslagen, en de route geeft 400. `null` mag altijd.
- **H4.** Een verwijderde groep: `{ kind: "refused" }`, niets opgeslagen (de route: 403).
- **H5.** `claimWindows` komt in `convex/` (zonder `_generated` en commentaar) alleen voor in `expenseClaims.ts`, `schema.ts`, `monitoring.ts` en eventueel `migration.ts`.
- **H6.** `isWindowOpen` is dicht bij een `openUntil` die geen echte datum `jjjj-mm-dd` is (bv. `"9999"`, `"2027-02-30"`, `""`). Zo'n rij (drift) geeft overal dicht: `open` false in `GET /claims`, `overview` dicht, versturen `CLAIMS_CLOSED`.
- Tests: `window.test.ts` (H1–H4, H6), `inventory.test.ts` (H5). H1, H4 en H5 zijn al groen (de impl doet het); H2, H3 en H6 zijn rood.

**Heraudit en red-team (2026-11-29):** groen op `b55ad3f`. Gate: op dev via de stapel, samen met de app-WP en het clubboek.
