# WP53: Groepjes gezichten, samenvatting en paginering

> Draft van regie, 2026-11-30. A vult onderaan aan. Akkoord Wouter 2026-11-30. Backend-WP voor WP50 (scherm "Gezichten indelen").

## Productdoel

Het scherm "Gezichten indelen" laadt snel, ook in een grote groep: de app krijgt per pagina een vast aantal groepjes met het aantal foto's en een paar voorbeeldgezichten, en de backend leest daarvoor niet de hele groep.

## Aanleiding

`faces.clusters({ groupId })` leest bij elke aanroep alle publicaties van de groep, alle gezichten per foto en per foto met een open gezicht de foto en twee storage-rijen: op dev voor Blob bibliotheek ±4200 reads, ±6400 documenten en een antwoord van ±272 KB (230 groepjes, 1598 gezichten). Als subscription draait hij opnieuw bij elke run en elke wijziging in de groep. Bij een iets grotere groep raakt hij de leesgrenzen van een transactie. De app gebruikt per groepje alleen 3 gezichten en het aantal foto's.

## Invarianten

1. Per (groep, groepje) houdt de backend een samenvatting bij: het aantal foto's in het deel van die groep met een open gezicht in dat groepje, en hooguit 3 voorbeeldgezichten (`photoId`, `box`, `exifOrientation`, `hasFormats`). Geen kenmerken, scores of interne velden.
2. De samenvatting klopt altijd met wat `clusters` nu zou geven voor die groep: na indelen (eerste verwerking), toewijzen (`assign`, `assignCluster`, ook automatisch), "geen lid", verlopen na 30 dagen, foto weg, draaien, foto uit een album of album weg, lid uit de groep, groep weg, en de schakelaar van besluit 20 (uit en aan). Een groepje zonder open gezichten in de groep heeft geen samenvatting.
3. Een nieuwe read voor de app geeft de samenvattingen van één groep gepagineerd (`paginationOpts`, bv. 20 per pagina), grootste eerst. Het aantal reads hangt af van de pagina, niet van de groepsgrootte.
4. Toegang zoals `clusters` nu: alleen de oprichter, alleen met de schakelaar aan; anders dezelfde lege uitkomst of weigering, niets verraden (WP43 invariant 14, besluit 20).
5. Toewijzen en "geen lid" per groepje (`assignCluster`, `markNotMember`) blijven werken en lezen alleen dat groepje (WP43 N4).
6. Bestaande data: een eenmalige opbouw of een herstelfunctie vult de samenvattingen voor groepen die al groepjes hebben (dev). Op prod is er nog geen data.
7. Bewaking: een afwijking tussen samenvatting en werkelijkheid valt op (bv. een controle in MON1 of een interne herbouw), zonder stille drift.

## Te kiezen door A (met onderbouwing)

- Of de oude `clusters` blijft tot WP50 overstapt, of meteen vervangen wordt. Advies van regie: laten staan in dit WP (WP50 gebruikt hem nog), en weghalen in een volgend klein WP zodra WP50 over is; noem het in de spec.
- Hoe de samenvatting actueel blijft: overal mee schrijven op de plekken van invariant 2, of herberekenen per (groep, groepje) na een wijziging (gepland). Weeg kosten, OCC-conflicten tijdens een run en de kans op drift.
- De sortering "grootste eerst" met paginering (een index op aantal).

## Scope

- **In scope:** de samenvattingstabel, het bijhouden, de gepagineerde read, de opbouw voor bestaande data, bewaking, tests.
- **Bewust niet:** de schermen (WP50), wijzigingen aan de service.

## Risico-assessment

- **security/privacy:** medium. Een nieuwe read op gezichtsgegevens; zelfde toegang en whitelist als `clusters`.
- **ops:** medium. Een samenvatting die stil afwijkt, toont de oprichter verkeerde groepjes; daarom invariant 7.
- **external deps:** laag.
- **multi-user/concurrency:** medium. Een run die tijdens een toewijzing schrijft; OCC-conflicten op dezelfde samenvattingsrij.
- **data/schema-evolutie:** medium. Een nieuwe tabel met een opbouw voor bestaande data.
- **ops-runbook-impact:** de opbouw op dev (en later prod) in het runbook van gezichtsherkenning.

## Acceptance

- Tests voor invarianten 1–7, met een vergelijking tussen samenvatting en `clusters` na elke soort wijziging.
- Gate: op dev laadt "Gezichten indelen" in Blob bibliotheek met één pagina-read; het aantal gelezen documenten per pagina is klein en hangt niet af van de groepsgrootte.

---

## Spec-criticus aanvullingen (A vult in)

> A, 2026-11-30. Bronnen: `convex/faces.ts` (`clusters`, `openFacesInGroup`, `openFacesInCluster`, `assignCluster`, `markNotMember`, `storeResult`, de cascades in `lib/faceCascade.ts`), het schema, en WP50 (§Antwoorden 2–3, C2: de app gebruikt per groepje 3 gezichten en het aantal foto's, en de rij "Gezichten indelen" toont het aantal groepjes). Medium WP: één tabel, twee reads, één herberekening die op een vaste set plekken wordt aangeroepen, een opbouw en een controle.

### A1. Keuzes

1. **De oude `clusters` blijft** in dit WP, ongewijzigd. WP50 gebruikt hem nu nog. Een volgend klein WP haalt hem weg zodra WP50 op `clusterSummaries` is overgestapt; tot dan is hij ook het orakel in de tests (A8).
2. **Herberekenen, niet optellen.** De samenvatting van één (groep, groepje) wordt telkens opnieuw berekend uit de gezichten van dat groepje (index `faces.by_cluster`) met per gezicht de groepscheck, precies de regel van `clusters`. Optellen en aftrekken per wijziging lijkt goedkoper, maar elke gemiste plek of dubbele aanroep is blijvende drift; herberekenen is idempotent en een gemiste aanroep herstelt de volgende.
   - **Waar:** in dezelfde transactie als de wijziging, voor de geraakte (groep, groepje)-paren. Een groepje is klein (tientallen gezichten), dus dat is goedkoop.
   - **Groepsbrede wijzigingen** (de schakelaar, een album of groep weg, een foto in of uit een album) raken alle groepjes van die foto's in die groep; die worden ook direct herberekend als het om één foto gaat, en anders gepland in stappen (zoals FG1).
   - **OCC:** tijdens een run raakt elk resultaat de samenvatting van de groepjes van die foto. Twee resultaten tegelijk bestaan niet (één run, één foto per keer), dus het enige conflict is een run tegen een toewijzing van de oprichter in hetzelfde groepje; Convex probeert dan opnieuw. Geen extra wachtrij.
3. **Grootste eerst met paginering:** een index `by_group_count` op `["groupId", "photoCount"]`, aflopend gelezen. Gelijke aantallen in de volgorde van de index.
4. **Ook een telling:** WP50 toont op de rij "Gezichten indelen" het aantal groepjes (C2). Daarvoor een aparte read die alleen de samenvattingen van de groep telt (`by_group_count`), niet de gezichten.

### A2. De tabel `clusterSummaries` (invariant 1)

| Veld | Wat |
|---|---|
| `groupId` | `v.id("groups")`, verplicht (FK, WP10) |
| `cluster` | de sleutel van het groepje (`faces.cluster`) |
| `photoCount` | het aantal verschillende foto's in het deel van de groep met een open gezicht in dit groepje |
| `samples` | hooguit 3: per gezicht `faceId`, `photoId`, `box`, `exifOrientation` (leeg is 1), `hasFormats`. De eerste drie gezichten in de volgorde van `clusters` (oudste eerst) |
| `updatedAt` | wanneer herberekend |

Indexen: `by_group_count` (`groupId`, `photoCount`) en `by_group_cluster` (`groupId`, `cluster`). Geen kenmerken, score, `ref`, `refScope`, `neverRef` of `expiresAt`. Een groepje zonder open gezichten in de groep heeft **geen** rij (de herberekening haalt hem weg). FK in `MONITORED_FKS`: `clusterSummaries.groupId`; de import vult de tabel niet. De id's in `samples` zijn geen FK voor WP10; de herberekening houdt ze bij.

**Open (fix-cyclus 1).** Samenvatting, opbouw en controle delen één definitie zonder klok: een gezicht is open zolang het in een groepje zit, kenmerken heeft, geen lid en geen "geen lid" heeft. `expiresAt` telt niet mee; een verlopen gezicht is open tot `forgetExpired` (elk uur om :40) het wist, en dan wordt de samenvatting herberekend. Gevolg, bewust: in dat venster toont de read hooguit een uur een verlopen gezicht. De oude `clusters` filtert wel op de klok; in dat venster kunnen ze dus een uur verschillen.

**Een groep met de schakelaar uit heeft geen rijen** (fix-cyclus 1, X14): uitzetten (FG1) en de herberekening halen ze weg; ze worden niet alleen verborgen door de read.

### A3. De reads (invariant 3, 4)

- `faces.clusterSummaries({ groupId, paginationOpts })`: een gewone pagina (`page`, `isDone`, `continueCursor`) met per groepje `{ clusterId, photoCount, samples: [{ _id, photoId, box, exifOrientation, hasFormats }] }` (`_id` is het gezicht, zoals in `clusters`). Grootste eerst.
- `faces.clusterCount({ groupId })`: `{ count: number, more: boolean }`. Leest hooguit 100 samenvattingsrijen. Zijn er 99 of minder: `count` is het aantal, `more` is `false`. Zijn er meer: `count` is 99 en `more` is `true`; de app toont dan "99+" (fix-cyclus 1). WP50 is nog niet over, dus de vorm mag nog veranderen.
- **Toegang**, precies als `clusters`: geen lid of onbekende groep `NOT_MEMBER`; lid of admin `NOT_ALLOWED`; de oprichter met de schakelaar uit: een lege pagina (`page: []`, `isDone: true`) en `{ count: 0, more: false }`.
- Return-validators zonder `any`; geen andere velden.
- Het aantal gelezen documenten hangt af van de pagina (hooguit `numItems` rijen), niet van de groep.

### A4. Waar herberekend wordt (invariant 2)

Elke plek die een van deze dingen verandert voor een gezicht met `cluster`: `open`, `cluster`, `userId`, `notMember`, `hasEmbedding`, of de foto weg; en elke plek die verandert in welke groepen een foto staat, of de stand of formaten van een foto:

| Gebeurtenis | Plek |
|---|---|
| eerste verwerking (indelen) en een nieuwe ronde (vergeten) | `storeResult` |
| toewijzen met de hand, ook "dit ben ik" | `assign`, `unassign` |
| een groepje toewijzen of "geen lid" | `assignCluster`, `markNotMember` |
| automatisch toegewezen bij een nieuwe beoordeling | `reassessPhotos` (en wat daar het indelen doet) |
| 30 dagen voorbij | `forgetExpired` (FC2) |
| toestemming uit, account weg | het wissen van FC1 en U20 |
| foto weg | `internalRemovePhoto` (P12) |
| draaien of spiegelen | `photos.rotate` → het nieuwe resultaat (`storeResult`); de stand in `samples` meteen |
| foto in of uit een album, album weg | `albums.addPhoto`, `placeInAlbum`, `albums.removePhoto`, `albums.remove` |
| lid uit de groep | `internalRemoveMember` (FG1-achtig: automatische toewijzingen) |
| groep weg | `deleteGroupCascade`: alle rijen van die groep weg |
| schakelaar uit en aan | FG1, FG2 |
| vangnet | FG3 (`sweepSwitchedOff`) |
| formaten erbij of hersteld | `attachFormats` (`hasFormats` in `samples`) |

### A5. Bestaande data (invariant 6)

`internal.faces.rebuildClusterSummaries({ groupId?: Id<"groups"> })`: herberekent alle samenvattingen van één groep, of van alle groepen met de schakelaar aan, in stappen (zichzelf opnieuw plannen). Idempotent; haalt rijen weg die er niet horen. Runbook (`docs/runbooks/gezichtsherkenning.md`, B-taak): na de deploy op dev één keer `npx convex run faces:rebuildClusterSummaries '{}'`; op prod hetzelfde met `--prod`, ook als daar nog niets staat (doet dan niets).

### A6. Bewaking (invariant 7; fix-cyclus 1)

De vergelijking draait **niet** in `integrityCheck` (dat zou per groepje alle gezichten lezen, binnen de ene transactie van MON1).
- **De controle:** `internal.faces.checkClusterSummaries({})`, cron dagelijks 04:00 UTC `"faces summary check"` (vóór FG3 en MON1). In stappen per groep met de schakelaar aan, met een cursor (zoals FG3), zichzelf opnieuw plannend. Per groep vergelijkt hij de opgeslagen samenvattingen met een herberekening (de definitie van A2, zonder klok).
- **Binnen een groep in stappen (fix-cyclus 2):** zoals `rebuildClusterSummaries`. De sleutels van de groepjes van de groep (uit de samenvattingen én uit de open gezichten op foto's van de groep) worden één keer opgebouwd; per aanroep vergelijkt hij hooguit `CHECK_BATCH` groepjes (geëxporteerd uit `convex/faces.ts`, hooguit 100) en plant hij de rest. Zo blijft elke aanroep ver onder de leesgrens, ook in een grote groep.
- **Eén keer opnieuw kijken (fix-cyclus 2):** een groepje met een verschil telt pas als afwijkend als het verschil er bij een tweede vergelijking, 5 minuten later, nog is. Zo telt een herberekening die al gepland was (FG1, een album weg) niet als afwijking. De controle is pas afgerond als die tweede vergelijkingen gedaan zijn.
- **De uitkomst** staat in een rij van een nieuwe tabel `clusterSummaryChecks`: wanneer begonnen en afgerond, en de groepen met een verschil (als tekst, geen verwijzing). Hooguit de laatste 14 rijen blijven.
- **MON1 leest alleen die rij:**
  - per groep met een verschil in de laatste afgeronde controle een regel met `groepjes`, `samenvatting` en het groep-id, met de herstelstap `faces:rebuildClusterSummaries`;
  - zijn er samenvattingen, en is de laatste afgeronde controle ouder dan 48 uur (of was er nooit een): één regel met `groepjes`, `controle` en `liep niet`.
  - Het woord "gezicht" staat niet in deze regels (andere controles filteren erop).
- MON1 herstelt niets zelf (WP10: detect-only), en herberekent geen samenvatting.

### A6b. `assignCluster` en `markNotMember` in stukken (fix-cyclus 2, prestaties voor WP50)

Gemeten op dev: `assignCluster` doet per foto een beslissing plus opnieuw indelen (±30 reads en de kenmerken per gezicht) en per lid met toestemming ±350 reads voor zijn referenties; bij 5 leden en 50 foto's ±3250 reads in één mutation.

- **In de mutation zelf** alleen:
  - `assignCluster`: per foto de beslissing van de oprichter met dat gezicht (zodat het lid er meteen op staat, `photosOf` en `onPhoto`), het gezicht uit het groepje, en de samenvatting van dat groepje herberekend (de kaart verdwijnt live uit `clusterSummaries` en `clusterCount`);
  - `markNotMember`: de markering en de kenmerken weg (besluit 10: meteen), en de samenvatting herberekend.
- **Gepland in stukken:** het opnieuw indelen (het oordeel van besluit 16 per gezicht, de referenties, de beoordeling van andere foto's, de poort van besluit 15 en het ontdubbelen per lid) in geplande mutations van hooguit 10 foto's. Het eindresultaat is hetzelfde als wanneer alles in één mutation gebeurt.
- **Referenties één keer per aanroep:** binnen één mutation worden de referenties van een lid één keer gelezen (een cache per aanroep), niet per foto.
- **Bovengrens (gate):** de mutation zelf leest bij een groepje van 60 foto's en 5 leden met toestemming hooguit ±400 documenten; elke geplande stap hooguit ±1000. Te zien in de logs van het Convex-dashboard (documents read per functie). convex-test telt geen reads; de tests pinnen het gedrag (A8).
- **Oordeel volgt (fix-cyclus 3, A).** Een gezicht dat `assignCluster` gaf, krijgt in de mutation een expliciete markering "oordeel volgt" (een veld op het gezicht, naam aan B). Elke `classify` die in het venster op die foto komt (`reassessPhotos`, `afterPublish`, `afterSwitch`, `decide`, of het geplande stuk zelf), beoordeelt zo'n gezicht volgens besluit 16 en haalt de markering weg. Hij behandelt het nooit als een oude aanwijzing zonder oordeel (R4 van WP43). Het eindresultaat is hetzelfde als wanneer alles in één transactie gebeurde.
- **Keten, één beoordeling (fix-cyclus 3, B).** De stukken lopen als keten: de mutation plant alleen het eerste stuk, en elk stuk plant het volgende. De referentie-wijzigingen worden over de stukken verzameld (in de argumenten van het volgende stuk of in een rij); alleen het laatste stuk plant de beoordeling (`reassessUser`, met de poort van besluit 15 en het ontdubbelen per lid). Eén `assignCluster` geeft dus hooguit één ronde langs de service en hooguit één `reassessUser` per lid, ook als er tussen de stukken andere functies lopen.
- **De tweede vergelijking van de controle** (A6) doet de verdachte groepjes ook in stappen van hooguit `CHECK_BATCH`.
- **Een tweede `assignCluster` of `markNotMember` tijdens het geplande werk** doet niets dubbel: het groepje heeft dan geen open gezichten meer in de groep (antwoord 0), en er komt geen tweede beslissing per foto.

### A7. Wat B bouwt

- schema: `clusterSummaries` (A2).
- `convex/faces.ts`: de herberekening per (groep, groepje), aangeroepen op de plekken van A4; `clusterSummaries` en `clusterCount` (A3); `rebuildClusterSummaries` (A5); `checkClusterSummaries`, de tabel `clusterSummaryChecks`, de cron en de regels in MON1 (A6).
- `MONITORED_FKS`, de readWhitelist-inventaris, het runbook.
- `clusters`, `assignCluster` en `markNotMember` blijven zoals ze zijn (invariant 5).

### A8. Tests

`tests/faces/wp53.test.ts`: na elke gebeurtenis van A4 een vergelijking tussen alle pagina's van `clusterSummaries` (met kleine pagina's, dus ook de paginering) en wat `clusters` geeft, voor beide groepen; de toegang; de vorm; de volgorde; `clusterCount`; de opbouw op data zonder samenvattingen; de regel in MON1. Aangepast: `tests/migration/fkOracle.ts`, `tests/faces/inventory.test.ts` en `tests/readWhitelist/inventory.test.ts`.

Fix-cyclus 2: `tests/faces/wp53.test.ts` (de controle over meer groepjes dan `CHECK_BATCH`, een afwijking voorbij de eerste stap, en de tweede vergelijking). Fix-cyclus 3: "oordeel volgt" (een beoordeling in het venster tussen de mutation en het geplande stuk), de keten met hooguit één `reassessUser` per lid, en de tweede vergelijking met meer verdachten dan `CHECK_BATCH`. Ook A6b: het groepje verdwijnt meteen, het eindresultaat na het geplande werk is gelijk aan `clusters` en de verwachte toewijzingen, geplande stukken van hooguit 10 foto's, en een tweede aanroep tijdens het geplande werk.

Fix-cyclus 1: `tests/faces/wp53.test.ts` aangepast en uitgebreid (het venster tussen verlopen en wisronde, de controle buiten MON1, `clusterCount` als `{ count, more }`, `attachFormats`, geen rijen voor een groep die uit staat); `tests/crons/registration.test.ts` (twaalf crons).
