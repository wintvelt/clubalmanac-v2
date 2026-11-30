# WP54: Per lid hoeveel foto's van een groepje hij al heeft

> Draft van regie, 2026-11-30. Akkoord Wouter 2026-11-30. Klein backend-WP voor WP50 (scherm "Gezichten indelen", keuze "Wie is dit?"). A vult onderaan aan.

## Productdoel

Als de oprichter bij een groepje "Dit is…" opent, ziet hij bij elk lid op hoeveel van de foto's van dat groepje dat lid al staat, bijvoorbeeld "Dev Anna · al op 49/49". Een lid dat al op alle foto's staat, kan hij niet kiezen. Zo kiest hij niet meer een lid waarbij er niets gebeurt.

## Aanleiding

Op dev gaf `assignCluster` voor het grootste groepje van Blob bibliotheek `{ assigned: 0 }`. Dev Anna stond al op een ander gezicht op alle 49 foto's van dat groepje. `assignCluster` slaat zo'n foto over (WP43 A-keuze 14). Dat klopt, maar de oprichter krijgt er geen melding van.

## Invarianten

1. Een nieuwe query `faces.clusterMembers({ groupId, clusterId })` geeft `{ photoCount, members: [{ userId, already }] }`.
   - `photoCount` is het aantal foto's in het deel van dat groepje in de groep: precies de foto's die `assignCluster` zou langsgaan.
   - `already` is per lid het aantal van die foto's die `assignCluster` voor dat lid zou overslaan.
2. Pariteit: voor elk lid geldt `photoCount - already` = de `assigned` die `assignCluster` voor dat lid op dat moment zou geven. Query en mutation gebruiken één gedeelde regel, zodat ze niet uit elkaar kunnen lopen.
3. Toegang zoals `clusterSummaries` en `assignCluster`: alleen de oprichter. Met de schakelaar uit (besluit 20) een lege uitkomst (`photoCount` 0, geen leden). Niets verraden (WP43 invariant 14).
4. `members` is dezelfde set als `consentingMembers` voor die groep: leden van de groep met toestemming. Geen niet-leden en geen leden zonder toestemming, ook niet als ze op de foto's staan. Alleen `userId` en een getal; namen en foto's haalt de app uit `consentingMembers`.
5. Licht: de query leest alleen het deel van één groepje (index `by_cluster`, per foto de gezichten en beslissingen). Hij leest niets van de hele groep en nooit kenmerken. Het aantal reads hangt af van de grootte van het groepje, niet van de groep.

## Te kiezen door A (met onderbouwing)

- Of `already` één getal blijft of wordt gesplitst. Er zijn twee redenen om over te slaan: het lid staat al op een ander gezicht, of het lid besliste zelf over de foto (ook "ik sta er niet op"). Advies van regie: één getal (wat de app nodig heeft om grijs te tonen) en het verschil noemen in de spec.
- De vorm van de gedeelde regel tussen `assignCluster` en de query.

## Scope

- **In scope:** de query, de gedeelde overslaanregel, tests (pariteit met `assignCluster`, toegang, schakelaar uit, wie er in `members` staat).
- **Bewust niet:** de schermen (WP50), wijzigingen aan `assignCluster` buiten het delen van de regel, `clusterSummaries` uitbreiden (dan zou de lijst per groepje per lid moeten tellen, en dat is zwaar en zelden nodig).

## Risico-assessment

- **security/privacy:** medium. Een nieuwe read op wie op welke foto staat. Daarom alleen voor de oprichter, alleen leden met toestemming, alleen tellingen.
- **ops:** laag.
- **external deps:** laag.
- **multi-user/concurrency:** laag. Alleen een query; als subscription leest hij opnieuw bij een wijziging in het groepje.
- **data/schema-evolutie:** laag. Geen schemawijziging.
- **ops-runbook-impact:** geen.

## Cross-refs

- WP43 (A-keuze 14, invariant 14, besluit 20), WP53 (`clusterSummaries`, `assignCluster` met `refPending`), WP50 (§"Wie is dit?").
- cascade-matrix: geen nieuwe rij (alleen een read).

## Acceptance

- Tests voor invarianten 1–5, met een pariteitstest: na `clusterMembers` geeft `assignCluster` voor elk lid precies `photoCount - already`.
- Gate op dev: voor het groepje `gmwzggmvkmdem0md0` in Blob bibliotheek geeft de query voor Dev Anna `already` = `photoCount` = 49.

---

## Spec-criticus aanvullingen (A vult in)

(Leeg in draft.)
