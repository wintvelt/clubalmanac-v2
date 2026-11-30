# WP52: Toestemming gezichtsherkenning voor de huidige leden van een groep

> Draft van regie, 2026-11-30. A vult onderaan aan. Besluit Wouter 2026-11-30.

## Productdoel

De huidige leden van Blob bibliotheek, die buiten de app akkoord gaven, worden herkend zonder dat ze zelf toestemming hoeven aan te zetten. Wie niet wil, zet het zelf uit in zijn profiel (opt-out). Wie later lid wordt, geeft zelf toestemming (opt-in, zoals in WP43).

## Besluiten (Wouter, 2026-11-30)

1. Het geldt voor Blob bibliotheek, op dev en op prod.
2. Alleen voor de leden van dit moment. Een lid dat later binnenkomt, krijgt geen toestemming vanzelf (WP43 besluit 6 blijft voor hen gelden).
3. De toestemming is dezelfde als die het lid zelf aanzet (WP43 besluit 6: algemeen, niet per groep). Het lid kan hem uitzetten; dan geldt FC1 van WP43.

## Invarianten

1. Eén interne functie (niet aan te roepen vanuit de app) zet voor alle huidige leden van één groep de toestemming aan. De operator roept hem aan met de deploy-rechten (`npx convex run`), op dev en op prod.
2. Bij elke toestemming die zo ontstaat, staat de bron: dat de oprichter hem vastlegde namens het lid na akkoord buiten de app, met de tekst die de operator meegeeft en de tijd. Een toestemming die het lid zelf aanzette, heeft geen bron of een eigen bron.
3. Een lid dat al toestemming heeft, blijft ongewijzigd. Een lid bij wie het wissen nog loopt (`wiping`, WP43 A-keuze 17), krijgt geen toestemming: die heeft net "nee" gezegd.
4. Idempotent: twee keer draaien geeft geen dubbele rijen en verandert niets. Het antwoord telt per uitkomst (aangezet, had al, overgeslagen tijdens wissen), zonder namen of e-mail.
5. Alleen leden van de groep op het moment van draaien. Een uitnodiging die nog openstaat, telt niet.
6. Na het aanzetten gebeurt hetzelfde als wanneer het lid het zelf aanzet (kring, groepjes, besluit 15 en 20 van WP43).
7. Geen nieuwe weg om toestemming aan te zetten voor een ander lid vanuit de app.

## Scope

- **In scope:** de interne functie, het veld voor de bron op `faceConsents`, tests, de regel in het runbook van gezichtsherkenning (dev en prod, met het commando).
- **Bewust niet:** opt-out als vaste instelling per groep, schermen (WP50), de service op prod aanzetten.

## Risico-assessment

- **security/privacy:** medium. Toestemming voor bijzondere persoonsgegevens namens een ander; daarom alleen intern, met bron, en alleen huidige leden.
- **ops:** laag. Eén keer draaien per deployment.
- **external deps:** laag.
- **multi-user/concurrency:** laag. Een lid dat tegelijk zelf uitzet: invariant 3.
- **data/schema-evolutie:** laag. Een optioneel veld.
- **ops-runbook-impact:** het commando en de tekst voor de bron in `docs/runbooks/gezichtsherkenning.md`. Prod alleen nadat de backend van WP43 op prod staat.

## Acceptance

- Tests voor invarianten 1–7.
- Gate: op dev draaien voor Blob bibliotheek; de telling klopt met het aantal leden; een tweede keer verandert niets.

---

## Spec-criticus aanvullingen (A vult in)

> A, 2026-11-30. Bronnen: `convex/faces.ts` (`setConsent`, `hasConsent`, FC1), `faceConsents` in het schema, de tests in `tests/faces/`. Klein WP: één interne mutation en één optioneel veld.

### A1. De functie (invariant 1, 4, 5)

`internal.faces.grantConsentForGroup({ groupId: v.id("groups"), source: v.string() })`, een `internalMutation`. Niet publiek: alleen met deploy-rechten (`npx convex run`).

- **Wie:** de leden van de groep op dit moment (`memberships.by_group`). Een open uitnodiging telt niet (die heeft nog geen lidmaatschap). Een lid waarvan het account wordt verwijderd (`users.deletion`, WP29), slaat hij over.
- **Per lid:**
  - geen rij in `faceConsents`: een nieuwe rij, met de bron (A2);
  - een rij zonder `wiping`: blijft precies zoals hij is, ook zijn bron of het ontbreken ervan;
  - een rij met `wiping` (het lid zette net uit, WP43 A-keuze 17): niets.
- **Antwoord:** `{ granted, already, skippedWiping, skippedDeleting }`, vier getallen, samen het aantal leden. Geen id's, namen of e-mail.
- **Fout, en dan niets geschreven:** een groep die niet bestaat (`GROUP_NOT_FOUND`); een `source` die na trimmen leeg is, langer dan 500 tekens, of control-tekens bevat (`SOURCE_INVALID`).
- **Idempotent:** de tweede keer is alles `already` (of overgeslagen), en geen rij verandert.

### A2. De bron op `faceConsents` (invariant 2)

Nieuw optioneel veld `source: v.optional(v.object({ kind: v.literal("founder"), text: v.string(), at: v.number() }))`:
- `kind: "founder"`: de oprichter legde hem vast namens het lid, na akkoord buiten de app;
- `text`: de tekst die de operator meegaf, getrimd;
- `at`: wanneer de functie draaide.

Een toestemming die het lid zelf aanzet (`setConsent`), heeft geen `source`. Geen verwijzing naar een user of groep in het veld (geen FK, dus niets voor WP10 of een cascade). Wie de oprichter was, staat in de tekst.

**De app ziet hier niets van.** `myConsent` blijft `true` of `false`; geen enkele publieke read geeft `source` of `since`.

### A3. Na het aanzetten (invariant 3, 6)

Precies wat `setConsent({ on: true })` doet: alleen de rij. Geen planning, geen ronde. Daarna geldt alles van WP43 voor dat lid:
- de oprichter kan hem toewijzen en groepjes aan hem geven (`assign`, `assignCluster`);
- hijzelf kan "dit ben ik" zeggen;
- automatische herkenning begint pas als er referenties zijn (A4.1 van WP43);
- hij staat in `consentingMembers`.

Zet het lid het uit, dan geldt FC1. Na het wissen is de rij weg, met de bron. Zet hij het later zelf weer aan, dan is er een rij zonder bron.

### A4. Wie later lid wordt (besluit 2)

Een lid dat na het draaien binnenkomt, heeft geen toestemming, tot hij hem zelf aanzet. De functie draait niet vanzelf: geen cron en geen haak bij lidmaatschap.

### A5. Runbook (`docs/runbooks/gezichtsherkenning.md`, B-taak)

Een sectie "Toestemming voor de huidige leden (WP52)":
- **Wanneer:** één keer per deployment. Op prod pas als de backend van WP43 daar staat.
- **Het id van de groep:** Convex-dashboard → tabel `groups` → "Blob bibliotheek".
- **Dev:** `npx convex run faces:grantConsentForGroup '{"groupId":"<id>","source":"Akkoord buiten de app, vastgelegd door <oprichter> op <datum>"}'`.
- **Prod:** hetzelfde met `--prod`. Wouter draait het zelf.
- **Controle:** de vier getallen tellen op tot het aantal leden. Een tweede keer geeft `granted: 0`.

### A6. Toegang (invariant 7)

- De enige publieke weg naar `faceConsents` blijft `setConsent`, voor de caller zelf, met alleen `on`.
- Een inventaristest pint dat `grantConsentForGroup` intern is en dat de publieke functies van `faces` niet veranderen.

### A7. Tests

`tests/faces/wp52.test.ts`: A1 (wie, per lid, antwoord, fouten, idempotent), A2 (bron, en geen bron bij zelf aanzetten), A3 (het lid is daarna een gewoon lid met toestemming; uitzetten wist ook de bron), A4, A6 (intern, de app ziet de bron niet).
