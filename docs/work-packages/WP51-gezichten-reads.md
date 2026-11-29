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

> A, 2026-11-29. Bronnen: `convex/faces.ts` (`photosOf`, `clusters`), de rasterreads `albums.listPhotos` en `photos.listMine`, `lib/shapes.ts`, en hoe `AlbumScreen` een tegel tekent. Klein WP: twee reads, geen schema, geen index.

### A1. Wat de tegel echt gebruikt

`AlbumScreen` tekent een tegel uit `albums.listPhotos`. Per tegel leest hij uit de foto-vorm `_id`, `ownerId`, `exifOrientation`, `hasFormats`, `video` (duur), `takenAt` en `createdAt` (datum in het label), en uit `owner` de naam (menu en selectie). `albumPhoto` en `isNew` horen bij een album en hebben hier geen betekenis.

### A2. `faces.photosOf` (invariant 1, 2, 6)

- **Argumenten:** `{ userId: v.id("users"), groupId?: v.id("groups") }`.
- **Antwoord:** een lijst van `{ photo, owner }`:
  - `photo`: precies de foto-vorm van `lib/shapes.ts` (`photo`): `photoFields` plus `hasFormats` plus, bij een filmpje, `video: { durationMs }`. Dezelfde vorm als `photos.getById` en `albums.listPhotos` (via `photoView`), dus geen tweede definitie;
  - `owner`: `publicProfile` (met de velden van de avatar), of `null` als de eigenaar weg is. Zoals `albums.listPhotos`.
  - Geen `albumPhoto`, geen `isNew` (A1).
- **Volgorde:** de nieuwste eerst (`takenAt`, anders `createdAt`), zoals nu.
- **Zonder `groupId`:** de foto's van nu (WP43 A8, besluit 20), in de nieuwe vorm.
- **Met `groupId`:** alleen foto's in een album van die groep. Is de vrager geen lid van die groep, staat de schakelaar daar uit, of bestaat de groep niet: `[]`. Niets verraadt welke van de drie. De andere regels blijven: het lid is de vrager zelf of deelt nu een groep met hem, heeft toestemming, en de foto doet mee (een groep met de schakelaar aan waar de vrager lid van is; met `groupId` is dat die groep).
- **Vorm verandert (invariant 6).** Van `Id<"photos">[]` naar objecten. Wie hem nu gebruikt: geen enkel scherm (de app roept `photosOf` nog niet aan; WP50 wordt de eerste), en de tests in `tests/faces/` via de helper `photosOf` in `_faces.ts` (die geeft voortaan de id's uit `photo._id`).
- **Index:** niet nodig. De groep wordt per foto getoetst met `albumPhotos.by_photo`, zoals de toegang nu al. Het aantal foto's per lid is het aantal van nu.

### A3. `faces.clusters` (invariant 3)

Per gezicht erbij:
- `exifOrientation: number`: de stand van de foto, leeg wordt 1 (zoals de stand naar de service, A5 van WP43);
- `hasFormats: boolean`: of de foto een volledige set formaten heeft (dezelfde regel als de foto-vorm).

Per foto één keer gelezen (de gezichten van een foto delen het). Verder niets: geen kenmerken, score, `ref`, `refScope`, `neverRef` of `expiresAt`. De `clusterId` is alleen die van groepjes met een gezicht in het deel van de oprichter, zoals nu.

### A4. Toegang (invariant 4, 5)

Ongewijzigd ten opzichte van WP43; de nieuwe velden komen alleen mee waar het id er nu al staat. De return-validators zijn de bestaande vormen (`photo`, `publicProfile`) en een vorm per gezicht met precies `_id`, `photoId`, `box`, `exifOrientation`, `hasFormats`. Geen `any`, geen `record`, geen spread van een rij.

### A5. Wat B bouwt

- `convex/faces.ts`: `photosOf` met `groupId` en de nieuwe vorm; `clusters` met de twee velden. Hergebruik `photoView` en `avatarFieldsOf`.
- Geen schema, geen index, geen nieuwe functie.

### A6. Tests

- `tests/faces/wp51.test.ts`: A2 (vorm, volgorde, `groupId`, een groep van een ander, de schakelaar uit, een groep die weg is, een filmpje), A3 (stand en formaten), A4 (de vorm, geen interne velden of kenmerken), de argumenten.
- Aangepast: de helper `photosOf` in `tests/faces/_faces.ts` en de forward-declaratie van de vorm.
