# WP51: Gezichten, reads voor de schermen

> Draft van regie, 2026-11-29. A vult onderaan aan. Akkoord Wouter 2026-11-29. Backend-WP vóór B van WP50 (de schermen), zie [`WP50-gezichten-app.md`](./WP50-gezichten-app.md) op branch `wp50`, §Antwoorden 2–4 en beslispunt C3.

## Productdoel

In de schermen van WP50 laadt het raster "foto's met <lid> in <groep>" en de kaart met groepjes zonder een read per foto, en de uitsneden van gezichten staan rechtop.

## Invarianten

1. `faces.photosOf` krijgt een optioneel argument `groupId`. Met een groep: alleen foto's in een album van die groep, en alleen als de schakelaar van besluit 20 (WP43) daar aan staat en de vrager er lid van is. Zonder groep: het gedrag van nu.
2. `faces.photosOf` geeft per foto de foto-vorm die het raster nodig heeft, dezelfde velden als de rasterreads van een album (id, stand, of er formaten zijn, filmpje of niet, en wat de tegel verder gebruikt), in plaats van alleen het id. De nieuwste foto eerst, zoals nu.
3. `faces.clusters` geeft per gezicht ook de stand van de foto (`exifOrientation`, leeg is 1) en of de foto formaten heeft.
4. Dezelfde toegangsregels als in WP43: een lege uitkomst of dezelfde weigering verraadt niets over een groep waar je geen lid van bent, of waar de schakelaar uit staat. Een groep van een ander geeft hetzelfde als een groep die niet bestaat.
5. Geen kenmerken, scores of interne velden (`ref`, `refScope`, `neverRef`, `cluster`-id's van anderen) naar de app (WP43 invariant 12). Return-validators noemen elk veld, geen `any`, geen spread van een rij (whitelist, WP23).
6. Achterwaarts compatibel waar het kan: een optioneel argument en extra velden. Verandert de vorm van `photosOf` (ids → objecten), dan noemt de spec dat en wie het gebruikt.

## Scope

- **In scope:** `faces.photosOf` en `faces.clusters` in `convex/faces.ts`, tests, de readWhitelist-inventaris.
- **Bewust niet:** de schermen (WP50), nieuwe mutations, iets aan de service.

## Risico-assessment

- **security/privacy:** medium. Nieuwe velden op reads die gezichtsgegevens raken; de whitelist en "niets verraden" moeten blijven gelden.
- **ops:** laag.
- **external deps:** laag.
- **multi-user/concurrency:** laag (alleen reads).
- **data/schema-evolutie:** laag. Geen schemawijziging verwacht; een index als `photosOf` per groep dat nodig heeft.
- **ops-runbook-impact:** geen.

## Acceptance

- Tests voor invarianten 1–6, ook een groep van een ander, een groep met de schakelaar uit, en een filmpje in het raster.
- Gate: de app van WP50 op dev laadt het raster en de groepjes met één read per scherm.

---

## Spec-criticus aanvullingen (A vult in)

(Leeg in draft.)
