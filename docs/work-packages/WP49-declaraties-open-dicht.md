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
