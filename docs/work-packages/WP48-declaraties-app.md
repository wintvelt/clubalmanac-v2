# WP48: Declaraties in de app

> Draft van regie, 2026-11-28. Bouwt op [WP45](./WP45-declaraties.md) (backend, klaar). A vult onderaan aan.

## Productdoel

Een lid declareert in zijn groep een voorschot (wat, datum, bedrag) en ziet daarna de status van zijn eigen declaraties: verzonden, verwerkt, verwerkt met een ander bedrag, afgewezen of ingetrokken, met de toelichting van de penningmeester. Hij kan een declaratie intrekken.

Ontwerp: [`WP48-mockup.html`](./WP48-mockup.html), goedgekeurd door Wouter op 2026-11-28 met twee wijzigingen (subtabs, alleen de verzenddatum).

## Besluiten (Wouter, 2026-11-28)

1. De declaraties staan in de tab **Geld**. Onder de groepstabs staan in Geld twee subtabs: **Declaraties** (je eigen lijst) en **Afrekeningen** (de evenementen in de jaar-tijdlijn, zoals nu). De subtabs zien er lichter uit dan de groepstabs: tekst met een streep eronder, geen tweede pillenbalk, zodat de rangorde klopt.
2. De tab Geld staat er ook in een groep die declaraties heeft maar geen afrekening. Heeft de groep maar één van de twee, dan zijn er geen subtabs en staat dat ene direct onder Geld.
3. **Alleen versturen**: de app kent geen concepten. Invullen en versturen in één stap.
4. Op de schermen staat geen uitlegtekst (zoals WP41 besluit 6).
5. Op het scherm van een declaratie staat alleen de datum van verzenden.
6. Open vraag voor A: welke subtab bij het openen van Geld; voorstel Declaraties.

## Invarianten

1. Alleen in de groep van `CLAIMS_GROUP_ID` kan een lid declareren; in andere groepen staat er niets over declaraties.
2. Een lid ziet alleen zijn eigen declaraties (WP45).
3. Versturen is één atomaire stap in de backend: er blijft nooit een half concept achter als de app halverwege wegvalt.
4. Een bedrag in de app is hetzelfde als in de backend, op de cent; invoer met een komma (`42,50`).
5. Een datum in de toekomst kan niet worden gekozen.
6. Intrekken vraagt eerst om bevestiging en is definitief.
7. Elke weigering van de backend (de grenzen, een fout in de invoer, geen lid meer) geeft een korte melding in gewone taal; er gaat niets verloren van wat het lid invulde.
8. Na verwerking ziet het lid binnen de live query de nieuwe status, zonder te verversen.

## Schermen (app en webapp, dezelfde Expo-code)

1. **Geld → Declaraties**: de knop "Nieuwe declaratie" en de eigen declaraties (nieuwste eerst) met titel, datum, bedrag en status. Bij "Verwerkt *" ook het gedeclareerde bedrag doorgestreept.
1b. **Geld → Afrekeningen**: de tijdlijn van de afrekeningen, ongewijzigd uit WP41.
2. **Nieuwe declaratie**: Wat, Datum (staat op vandaag), Bedrag, en "Verstuur". "Annuleer" linksboven.
3. **Declaratie**: titel, datum, status, de bedragen (bij "Verwerkt *" gedeclareerd en verwerkt), de toelichting van de penningmeester als die er is, de datum van verzenden (besluit Wouter: geen andere data), en "Intrekken" (niet bij een ingetrokken declaratie).
4. **Intrekken**: een bevestiging met "Intrekken" en "Annuleer".

Statussen: Verzonden, Verwerkt (groen), Verwerkt * (groen, beide bedragen), Afgewezen (rood), Ingetrokken (grijs). Een opgeruimde declaratie verdwijnt zonder uitleg.

## Backend (klein, in deze WP)

- Een query of een groep declaraties heeft (voor de tab Geld en de sectie), zonder iets te verraden over andere groepen.
- Een mutation die een declaratie in één keer maakt en verstuurt, met de controles en grenzen van `saveDraft` en `submit` uit WP45.
- De concept-functies van WP45 blijven; de app gebruikt ze niet.

## Edge cases en scope

- **In**: de vier schermen, de tab Geld bij declaraties, de twee backend-functies, pure logica met tests (bedrag lezen en tonen, status naar label en kleur, welke tabs), webapp.
- **Niet**: concepten in de app, foto of bon, meldingen (push), declaraties van anderen, de kant van het clubboek.
- Grote tekst: de lijst en de bedragen volgen de lettergrootte van iOS; een bedrag breekt niet.
- Wie uit de groep gaat: de sectie verdwijnt (live query weigert).

## Risico-assessment

- **security/privacy: medium.** Nieuwe publieke functies op een bestaande toegangsregel (WP45); inventaristests bijwerken.
- **multi-user/concurrency: laag.** Intrekken tegen een besluit vangt de backend af.
- **ops: laag.** Geen nieuwe env-vars. Gate op dev via de [convex-dev-stapel](../conventions/convex-dev-stapel.md).
- **data/schema-evolutie: laag.** Geen schemawijziging.
- **kosten: € 0.**

## Cross-refs

- WP45 (backend, contract, foutcodes), WP41 (tab Geld, `groupTabs`, opmaak van bedragen in `app/src/lib/settlements.ts`), WP23 (whitelist).

## Aanpak

A (spec-criticus en RED tests, ook voor de app-logica) → B → audit. Gate in de simulator en de webapp op dev: een declaratie versturen, die als clubboek verwerken met `curl`, en de status live zien veranderen; intrekken. Daarna kan de clubboek-kant testen met echte declaraties.

## Acceptance

- Tests: backend (de twee functies, inventaris), app (pure logica).
- Gate dev zoals hierboven.

---

## Spec-criticus aanvullingen (A vult in)
