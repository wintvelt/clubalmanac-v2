# WP45b: Declaraties, twee backend-functies voor de app

> Regie, 2026-11-28. Uit WP48 gehaald (besluit Wouter: eerst de backend, dan de app). Contract en tests door A, impl door B, tijdens WP48 geschreven. Basis: [WP45](./WP45-declaraties.md).

## Productdoel

De app kan vragen of een lid in een groep kan declareren, en een declaratie in één stap versturen (WP48 besluit 3: de app kent geen concepten).

## Scope

- **In**: `expenseClaims.isEnabled` (query) en `expenseClaims.submitNew` (mutation), inventaristests.
- **Niet**: de app (WP48), het contract met het clubboek (ongewijzigd, op A1.3 na).

## Spec (A, uit WP48)

### A1. Blinde vlekken

1. **"Heeft declaraties" is een eigenschap van de groep, niet van de lijst.** De tab Geld en "Nieuwe declaratie" moeten er ook zijn als het lid nog niets declareerde. De query vraagt dus "kan ik hier declareren", niet "zijn er rijen".
2. **`listMine` gooit in elke andere groep `CLAIMS_DISABLED`.** De groepspagina kan hem dus niet gebruiken om te beslissen of Geld er is: dan valt elke andere groep in de foutgrens. Daarom de eigen query (§A2), die in een andere groep `false` geeft.
3. **Revision bij één stap.** Via concept en verzenden heeft een net verzonden declaratie revision 2 (WP45 A1.3). Eén schrijfactie geeft revision 1 (§A3). Dat wijkt af van WP45 A1.3 ("minstens 2"), en klopt wel met het voorbeeld in de spec van het clubboek. Het clubboek moet weten: een `submitted` kan revision 1 of 2 hebben; alleen terugsturen, nooit een vast getal verwachten (regie meldt het aan de kant van het clubboek).
4. **De conceptgrens telt niet bij één stap.** Er ontstaat geen concept, dus `DRAFT_LIMIT` geldt niet: een lid met 20 concepten (via het dashboard) kan nog versturen.

### A2. `expenseClaims.isEnabled` (query)

- **Args**: `{ groupId: v.id("groups") }`. **Return**: `v.boolean()`.
- Uitgelogd of zonder users-rij: een fout, geen antwoord (zoals `listMine`).
- Geen lid van de groep, of de groep bestaat niet (meer): `NOT_MEMBER`, voor elke oorzaak dezelfde, ook voor een admin elders of de webmaster. Wie geen lid is, leert zo niet welke groep declaraties heeft (geen orakel): het antwoord is voor de groep van `CLAIMS_GROUP_ID` en elke andere groep gelijk.
- Lid: `true` alleen als de groep die van `CLAIMS_GROUP_ID` is; anders `false`, ook als `CLAIMS_GROUP_ID` ontbreekt, leeg is of geen groep is. Gooit dan niet (A1.2).
- Hangt niet af van het aantal declaraties (A1.1). Leest niets uit `expenseClaims`.
- Na vertrek uit de groep: `NOT_MEMBER` (draft: "de sectie verdwijnt").

### A3. `expenseClaims.submitNew` (mutation)

- **Args**: precies `{ groupId: v.id("groups"), title: v.string(), expenseDate: v.string(), amountCents: v.number() }`. Geen `claimId`, `memberId`, `userId` of `status`. **Return**: het id van de nieuwe declaratie.
- **Volgorde** (WP45 §A2 zonder de status; de eerste die faalt bepaalt de fout, en er verandert niets):
  1. ingelogd, met een users-rij (anders een fout);
  2. lid van de groep die bestaat: anders `NOT_MEMBER` (ook voor een admin elders of de webmaster), ook als de invoer fout is;
  3. de groep is die van `CLAIMS_GROUP_ID`: anders `CLAIMS_DISABLED`, ook als de invoer fout is;
  4. de invoer, met de regels van WP45 §A3 en in deze volgorde: `TITLE_INVALID`, `DATE_INVALID`, `AMOUNT_INVALID`;
  5. de grenzen, in deze volgorde: `SUBMITTED_LIMIT` (20 `submitted`), `DAILY_SUBMIT_LIMIT` (20 verzendingen in de laatste 24 uur), `CLAIMS_LIMIT` (200 bewaard die geen concept zijn). `DRAFT_LIMIT` geldt niet (A1.4).
- **Wat er ontstaat**, in één schrijfactie: `status` `submitted`, `submittedAt` nu, `revision` 1 (A1.3), `memberId` de caller, de titel zoals `saveDraft` hem bewaart (rand-witruimte eraf), `processedCents`, `note`, `decidedAt` en `withdrawnAt` `null`. Er staat op geen enkel moment een concept (invariant 3).
- De grenzen tellen samen met het conceptpad: een verzending via `submitNew` telt voor `submit` en andersom, per lid per groep.
- Daarna geldt alles van WP45: het clubboek ziet hem in `GET /claims` (revision 1), besluit met revision 1, het lid kan intrekken; bij vertrek uit de groep blijft hij voor het clubboek (geen concept).
- De concept-functies van WP45 blijven ongewijzigd.

### A4. Inventaris en whitelist

- `tests/expenseClaims/inventory.test.ts`: de publieke functies zijn de vijf van WP45 plus `submitNew` (mutation) en `isEnabled` (query), met precies de args hierboven. Geen nieuw publiek pad dat een `expenseClaims`-id aanneemt.
- `tests/readWhitelist/inventory.test.ts`: `expenseClaims:isEnabled`, return-validator zonder `any` of `record`.
- `tests/groups/beheerInventory.test.ts`: `expenseClaims:submitNew` neemt een groep-id; gate zoals §A3.


### A-keuzes

1. De query heet `expenseClaims.isEnabled({ groupId })` en geeft een boolean; niet-lid `NOT_MEMBER`, lid van een andere groep `false` (§A2).
2. De mutation heet `expenseClaims.submitNew({ groupId, title, expenseDate, amountCents })` en geeft het id.
3. Een declaratie uit `submitNew` begint op revision 1 (A1.3). De voorbeelden in `tests/fixtures/wp45/` blijven zoals ze zijn (het conceptpad, revision 2).
4. `DRAFT_LIMIT` geldt niet voor `submitNew` (A1.4).
5. Geen ontdubbeling in de backend; de app blokkeert een tweede tik zolang er een verzending loopt (A1.6).

## Voor het clubboek

Een declaratie uit de app heeft bij verzenden revision 1, via het conceptpad revision 2. Het clubboek stuurt de revision alleen terug en verwacht nooit een vast getal.

## Tests

`tests/expenseClaims/isEnabled.test.ts`, `submitNew.test.ts`, en de inventarissen (`tests/expenseClaims/inventory.test.ts`, `tests/readWhitelist/inventory.test.ts`, `tests/groups/beheerInventory.test.ts`).

## Aanpak

Tests (A) en impl (B) bestaan al; audit, dan PR. Gate: op dev via de stapel, samen met de gate van WP48.
