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

(Leeg in draft.)
