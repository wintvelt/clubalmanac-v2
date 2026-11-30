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

> A, 2026-11-30. Geen oude code: de functie is nieuw. Bronnen: `assignCluster`, `openFacesInCluster`, `decisionOf`, `consentingMembers` en `clusterSummaries` in `convex/faces.ts`, en de bestaande gezichtstests.

### A1. Keuzes

1. **`already` blijft één getal.**
   - De app heeft alleen het getal nodig, voor "al op x/y" en om het lid grijs te tonen.
   - Een splitsing zou de oprichter per lid laten zien op hoeveel foto's dat lid zelf "ik sta er niet op" zei. Die beslissing ziet hij nergens anders. Eén getal verraadt niets meer dan `assigned` van `assignCluster` nu al doet.
   - Bewuste keuze (audit N5): bij een groepje van één foto kan de oprichter hiermee zonder bijwerking zien of een lid zelf over die foto besliste. Dat kon hij al via `assigned: 0` van `assignCluster`; WP54 lekt niets nieuws.
   - Het verschil, voor WP50: `already` telt twee soorten foto's. Op de ene staat het lid al op een ander gezicht. Op de andere besliste het lid zelf over de foto, "staat erop" of "staat er niet op". "Al op" klopt dus voor de eerste soort en is bij de tweede een benadering. Dat is bewust.
2. **De gedeelde regel bestaat uit twee delen, en beide delen gebruiken de query en `assignCluster`.**
   - **De ronde:** welke foto's er meedoen, en per foto welk gezicht uit het groepje. Dat is het eerste open gezicht per foto uit `openFacesInCluster`, oudste eerst. `photoCount` is het aantal foto's in deze ronde.
   - **De overslaanregel:** één pure functie die zelf niets leest. Hij krijgt per foto en lid wat er al gelezen is: de gezichten op de foto, het gezicht uit het groepje en of het lid zelf over de foto besliste. Hij zegt of `assignCluster` die foto voor dat lid overslaat.
   - Waarom zo: de query leest per foto één keer de gezichten en de beslissingen, en past de regel dan toe op elk lid. Dat zijn ongeveer twee index-reads per foto, en niet een read per foto per lid. Bij 49 foto's en 16 leden zou dat laatste ongeveer 800 reads zijn. `assignCluster` mag zijn eigen reads houden, zolang hij dezelfde ronde en dezelfde functie gebruikt.

### A2. Gedrag dat de draft niet noemt

- **`photoCount` volgt de klok, net als `assignCluster`:** een verlopen gezicht telt niet, ook als de wisronde het nog niet heeft gewist. In dat venster van hooguit een uur kan dit getal lager zijn dan `photoCount` van `clusterSummaries` (WP53 §A2 "Open"). Voor "al op x/y" gebruikt de app het getal van `clusterMembers`.
- **Wat niet meetelt als `already`:**
  - een beslissing van de oprichter, ook "staat er niet op", want `assignCluster` overschrijft die;
  - een foto van het groepje die alleen in een andere groep staat.
- Een foto die in beide groepen staat, telt in beide groepen mee.
- **Een onbekend of leeg groepje is geen fout:** `photoCount` is 0 en elk lid met toestemming staat erin met 0.
- Altijd geldt `0 ≤ already ≤ photoCount`.
- **`members`:**
  - Elk lid staat er één keer in.
  - De oprichter zelf staat erin als hij toestemming gaf.
  - Een lid zonder toestemming staat er niet in, ook niet als zijn toestemming aan het wissen is.
  - De volgorde ligt niet vast: de app koppelt op `userId` met `consentingMembers`.
- **Toegang**, precies als `clusterSummaries`:
  - een lid of admin die de groep niet oprichtte: `NOT_ALLOWED`;
  - een niet-lid, de webmaster of een onbekende groep: `NOT_MEMBER`;
  - de schakelaar uit: `{ photoCount: 0, members: [] }`.
- **Wat "licht" betekent (invariant 5):**
  - De leden en hun toestemming lezen mag. Dat aantal hangt af van het aantal leden, en niet van het aantal foto's.
  - Wat niet mag: foto's, gezichten of beslissingen van de groep lezen buiten het groepje, en elke read op `faceEmbeddings`.
  - Op `faces` leest de query alleen via `by_cluster` en `by_photo`.
  - De query heeft geen query zonder index en geen `.filter`, zodat het aantal gelezen documenten gelijk is aan het aantal dat hij teruggeeft.
- **Een momentopname:** tussen de query en `assignCluster` kan er iets veranderen. `assigned` van de mutation blijft leidend voor wat de app daarna meldt. Direct na `assignCluster` zijn de toegewezen foto's uit het groepje. Daarna is `photoCount` dus lager met `assigned`, en voor dat lid geldt `already = photoCount`.

### A3. Tests

`tests/faces/wp54.test.ts`. `assignCluster` is het orakel voor `already`: de tests rekenen niet zelf uit wat hij overslaat, ze laten hem lopen. De pariteitswereld heeft zes foto's met een onbekende in de club en één in Ander. Daarin staat:

- carol op een ander gezicht (P0);
- carol met een eigen "niet" (P1);
- alice op een ander gezicht via de oprichter (P2);
- alice met een "niet" van de oprichter (P3).

Verwacht: carol 2, alice 1 en bob 0. Dat is vooraf gecontroleerd met `assignCluster`. Invariant 5 meet de echte handler met een recorder om `ctx.db` (zoals `tests/http/uploadReservationReads.test.ts`). Als de groep met 20 foto's groeit en het groepje gelijk blijft, moet de query precies even veel lezen.
