# WP56: Gezichten snel toewijzen op prod

> Draft van regie, 2026-12-01. Akkoord Wouter 2026-12-01 ("Ja, start WP56"). Backend-WP, A→B→audit. A vult onderaan aan. De app volgt in een eigen WP (WP57), na de merge van dit WP.

## Productdoel

Een oprichter kan op prod groepjes en foto's toewijzen zonder te wachten. De leden laden snel bij "Wie is dit?", net als wie er op een foto staat en "Foto's van …". Een toewijzing zet geen golf werk op de achtergrond in gang die de app urenlang traag maakt en de server veel data laat lezen.

## Aanleiding (prod, 2026-12-01)

Op prod liep de eerste ronde over Blob bibliotheek: 1753 foto's, 2590 gezichten en 294 groepjes, zonder fouten. Daarna wees Wouter groepjes toe. In de logs tussen 11:50 en 12:00:

- **`faces:reassessPhotos`** liep 607 keer, gepland door de scheduler, met 50 tot 127 aanroepen per minuut. Een aanroep duurde gemiddeld 3,7 s (max 5,9 s) en las tot 10.639 documenten en 4,1 MB. Samen las dat ongeveer 1,55 GB, van de 1,7 GB die alle functies samen lazen in die 9 minuten. Om 12:00 liep het nog steeds.
- **De oorzaak:**
  - Een nieuwe referentie of een vervallen referentie van lid X (`assign`, `unassign`, `assignCluster`) plant `reassessUser`.
  - Die plant `reassessPhotos` voor álle foto's in álle groepen van X, in stukken van 25. Op prod is dat ±1800 foto's, dus ±73 aanroepen per toewijzing.
  - Elke foto wordt helemaal opnieuw ingedeeld (`classify`). Daarbij gaat hij langs alle leden van de groep met hun toestemming, en bij elke kandidaat langs tot 50 referenties met kenmerken. Bij elke referentie haalt hij ook de actieve groepen van de foto op.
  - De wachtrij per lid (`faceJobs`) dempt alleen `reassessUser`, niet de ±73 stukken daarna.
- **Gevolgen in de app:**
  - De stukken schrijven in `faces` en in de samenvattingen van de groepjes. Daardoor laden reactieve queries steeds opnieuw: `photosOf`, `onPhoto`, `clusterMembers` en `clusterSummaries`.
  - Mutaties uit de app botsen met de stukken. `unassign` duurde tot 3,0 s en las 2.906 documenten; `assign` en `assignCluster` duurden tot 1,9 s.
  - Om 11:57 faalde `faces:storeResult` van de service door een conflict met `reassessPhotos`. De route `/faces/result` gaf toen 500.
- **`faces:photosOf`** duurt los daarvan 3,6 tot 4,3 s en leest tot 4.860 documenten. Dit is de TBD-rij "Foto's van … gepagineerd" (uit WP55 §A7).
- **Wat Wouter ziet:** het laden van de leden bij het toewijzen van een groepje is traag, net als het laden van wie er op een foto staat en het wijzigen van leden bij een label. Het Acties-menu toont de eerste keer alleen Annuleren en Delen, omdat de app "Wie staat erop…" verbergt zolang `onPhoto` laadt. Dat laatste lost WP57 op.

## Invarianten

1. **Een toewijzing beoordeelt alleen wat kan veranderen.** Na een nieuwe of vervallen referentie van lid X worden alleen gezichten opnieuw beoordeeld waarvan de uitkomst door X kan veranderen:
   - gezichten zonder lid die nu op X kunnen lijken;
   - gezichten die automatisch aan X hangen.
   Foto's zonder zo'n gezicht slaat hij over. Het eindresultaat van elk gezicht is gelijk aan dat van de huidige volledige herbeoordeling.
2. **Begrensd per toewijzing.** Bij twee keer de omvang van prod blijft één toewijzing beperkt:
   - ≥ 4000 foto's in de groep, ≥ 5000 gezichten, ≥ 20 leden met toestemming en 50 referenties per lid;
   - al het werk dat de toewijzing plant, leest samen hooguit een vast aantal documenten. A stelt dat aantal voor, met onderbouwing.
   Tien toewijzingen kort na elkaar leiden niet tot tien volledige rondes. Werk dat al gepland staat voor hetzelfde lid of dezelfde foto's wordt samengevoegd.
3. **Snel in de app.** `assign`, `unassign`, `assignCluster` en `markNotMember` lezen bij de omvang van invariant 2 hooguit een vast aantal documenten, los van het aantal foto's in de groep. A stelt dat aantal voor. Het zware werk komt pas na de mutatie, gepland.
4. **Geen botsing met de service.** Werk op de achtergrond laat `storeResult` niet falen. Een conflict mag even duren, maar het resultaat van de service gaat nooit verloren.
5. **"Foto's van …" gepagineerd.** `faces.photosOf` wordt gepagineerd. Eén pagina blijft binnen de grenzen bij een lid met ≥ 800 foto's. De volgorde en de filter op groep blijven zoals in WP51 §A2. `faces.clusters` gaat weg, want de app gebruikt hem niet meer.
6. **Reads blijven klein.** Een aanroep van `onPhoto`, `clusterMembers` of `clusterSummaries` blijft bij de omvang van invariant 2 binnen een vast aantal documenten. A meet dit en legt de getallen vast in een test.
7. **Gedrag gelijk.** Alle bestaande tests van WP43, WP51, WP53, WP54 en WP55 blijven groen. Hun verwachting verandert alleen waar het oude gedrag deze invarianten breekt; A noemt elke zulke test met een reden.

## Te kiezen door A (met onderbouwing)

- **Hoe invariant 1 de gezichten vindt.** Ofwel via de vector-index (alleen in een action; die plant dan een mutatie voor de gevonden foto's), ofwel via indexen in `faces`, ofwel anders. Voorkeur van regie: het goedkoopste dat aantoonbaar hetzelfde eindresultaat geeft.
- **Of `classify` in de stand `reassess` per foto minder hoeft te lezen.** Bijvoorbeeld de kandidaten en referenties één keer per aanroep in plaats van per foto, of alleen lid X als kandidaat.
- **Hoe samenvoegen werkt (invariant 2).** Bijvoorbeeld één wachtrij voor alle leden, of een korte vertraging die toewijzingen bundelt.
- **De vorm van de paginering van `photosOf`.** De standaard `paginationOptsValidator` van Convex of een eigen cursor, met het oog op de app in WP57.
- **De ronde langs de service (besluit 15, `rescan`).** Die blijft zoals hij is, tenzij A een reden ziet.

## Scope

- **In scope:**
  - `reassessUser`, `reassessPhotos`, `scheduleReferenceChanges` en het pad van de toewijzingen (`decide`, `assignCluster`, `markNotMember`);
  - de reassess-stand van `classify`;
  - `photosOf` met paginering;
  - het weghalen van `faces.clusters`;
  - tests op de omvang van invariant 2;
  - het runbook.
- **Bewust niet:**
  - de app: dat is WP57, met "Foto's van …" gepagineerd en een Acties-menu dat wacht op `onPhoto`;
  - de service;
  - de eerste verwerking (`first`) en de rondes van de service;
  - nieuwe functies voor de gebruiker.
- **App-compatibiliteit:** app 2.0.4 staat op prod en roept `photosOf` aan zonder paginering. Tot WP57 live is, moet die app blijven werken. Een oude app mag dan bijvoorbeeld alleen de eerste pagina zien. A beschrijft hoe de oude aanroep zich gedraagt en test dat.

## Risico-assessment

- **ops:** hoog. Op prod maakt elke toewijzing de app nu traag, en het lezen kost bandbreedte bij Convex. Tot de deploy wijst Wouter liever niet veel toe.
- **correctheid:** hoog. Minder herbeoordelen mag geen gezicht missen dat nu wel een lid krijgt of verliest. A pint dit vast met tests die het oude en het nieuwe pad vergelijken op dezelfde wereld.
- **data/schema-evolutie:** medium. Mogelijk een nieuwe index of een nieuwe tabel voor de wachtrij.
- **multi-user/concurrency:** medium. Toewijzingen in de app, runs van de service en werk op de achtergrond lopen tegelijk.
- **security/privacy:** laag. De regels voor wie wat mag lezen blijven gelijk (WP51 invariant 4).
- **app-compatibiliteit:** medium. Zie de scope voor app 2.0.4.
- **ops-runbook-impact:** in `docs/runbooks/gezichtsherkenning.md` een regel over wat een toewijzing op de achtergrond doet, en hoe je in de logs ziet dat het klaar is.

## Gate

1. **Dev:** Wouter deployt de stapel. Op dev wijst hij in de app tien groepjes kort na elkaar toe. In de logs zijn er hooguit zoveel geplande aanroepen als A in invariant 2 noemde, en die zijn binnen een minuut klaar.
2. **Prod:** Wouter deployt main naar prod en wijst tien groepjes toe in Blob bibliotheek. Regie meet in de logs van prod de aantallen en de duur van de aanroepen, en de gelezen bytes. Er is geen fout in `storeResult`. Het laden van de leden bij "Wie is dit?" voelt snel aan.

## Cross-refs

- WP43: A4.4 (nieuwe beoordelingen), besluit 15 (ronde hooguit één per 24 uur), besluit 16 (referenties), besluit 17 en besluit 20.
- WP51 §A2: `photosOf`.
- WP53: samenvattingen en `touchPhoto`.
- WP54: `clusterMembers`.
- WP55: schaaltests met `transactionLimits`, `Budget` en §A7 (`photosOf`).
- TBD-rij "Foto's van … gepagineerd". Die gaat op in WP56 voor de backend en WP57 voor de app.

---

## Besluiten na A (regie, Wouter)

- **Besluit 1 (Wouter, 2026-12-01):** app 2.0.4 toont bij "Foto's van …" tot WP57 hooguit de nieuwste 100 foto's (§A2.4). Akkoord.
- **Besluit 2 (regie, 2026-12-01, na de audit):** fix-cyclus 1 neemt S1 (test boven 256 treffers), N1 (momentopname van de referenties pas na het werk), N3 (vangnet voor gezichten met `recheck`) en N5 (docs). N2, N4 en N6 blijven buiten WP56; N2 alleen als het in de gate opvalt.

## Spec-criticus aanvullingen (A vult in)

> A, 2026-12-01. Bronnen: `convex/faces.ts` (`decide`, `classify`, `referencesOf`, `scheduleReferenceChanges`, `reassessUser`, `reassessPhotos`, `classifyPhotos`, `assignCluster`, `photosOf`, `clusters`), `convex/lib/faceCascade.ts`, `convex/lib/clusterSummaries.ts`, de app (`FaceScreens.tsx`, `PhotoDetailScreen.tsx`, `app/tests/facesWiring.test.ts`), `.github/workflows/ci.yml`, en metingen in convex-test. Geen oude AWS-code: v1 had geen gezichtsherkenning.

### A1. Kernvondsten

1. **De draft mist gezichten (invariant 1).** Het automatisch indelen gaat per foto: elk lid krijgt hooguit één gezicht, de hoogste score eerst. Een nieuwe referentie van X kan daardoor:
   - een gezicht overnemen dat automatisch aan Y hing, omdat X hoger scoort;
   - Y daarmee een ander gezicht op die foto geven, dat niet op X lijkt.

   Een vervallen referentie werkt andersom. "Gezichten zonder lid die op X lijken" en "gezichten die automatisch aan X hangen" missen dus het eerste gezicht, dat automatisch aan Y hing. Wat telt: elk gezicht met kenmerken dat niet met de hand is aangewezen en geen "geen lid" heeft (open, of automatisch van wie dan ook), en dat op een referentie van X lijkt. De hele foto van zo'n gezicht wordt opnieuw beoordeeld. Test: "een nieuwe referentie neemt een gezicht van een ander lid over".
2. **Het venster van 50.** Per lid tellen de nieuwste 50 referenties. Een nieuwe referentie bij een lid met 50 duwt de oudste eruit. Een vervallen referentie bij een lid met meer dan 50 laat een oudere weer meetellen. Wat telt zijn dus de referenties die in of uit de nieuwste 50 gaan. Test: "een nieuwe referentie duwt de oudste uit de 50".
3. **Waar het lezen nu zit** (gemeten in §A4.2):
   - elke geplande stap leest de referenties van alle kandidaten opnieuw: per lid tot 100 gezichten, 50 kenmerken, en per referentie de groepen van zijn foto;
   - per foto opnieuw de leden van de groep en hun toestemming;
   - per foto het herberekenen van de groepjes op die foto (`touchPhoto`), ook als er niets veranderde. Dat is nodig na een publicatie of de schakelaar, niet na een andere referentie;
   - `assign` en `unassign` delen de foto in binnen de mutation en lezen daarvoor ook de referenties van alle kandidaten (prod: 2.906 documenten voor `unassign`).
4. **De ronde van besluit 15 lift mee op de volledige herbeoordeling.** Hij vindt de foto's met een vergeten gezicht door elke foto van de groepen te lezen. Blijft dat zo, dan kost de eerste toewijzing van een dag alsnog alles (§A2.5).
5. **App 2.0.4 en de typecheck.** De app op prod roept `photosOf({ userId, groupId? })` aan en gebruikt het antwoord als lijst (`photos.length`, `shown.map`). CI typecheckt de app tegen de backend (`ci.yml`). Een ander antwoord van `photosOf` breekt dus 2.0.4 én de CI van dit backend-WP. Daarom een nieuwe query (§A2.4).
6. **Andere paden die alle foto's van een groep langsgaan**, met dezelfde kosten: `reassessGroup` (een nieuw lid met toestemming), FG1 en FG2 (de schakelaar), en `afterLeave`. Ze vallen buiten de scope (§A7).
7. **`touchPhoto` in `reassessPhotos`** (bevinding van regie, nagemeten). `reassessPhotos` rekent na elke foto de samenvatting opnieuw uit van elk groepje met een gezicht op die foto, ook als `classify` niets veranderde. Gemeten, met de grenzen aan:
   - **Kosten.** 25 foto's met een open gezicht in groepjes van 12: 2.343 documenten (0,57 MB, 1.469 index-reads), alleen voor `touchPhoto`. Bij groepjes van 400 foto's (WP55 heraudit) kost één foto met twee open gezichten al 3.226 documenten en 1.629 index-reads. Vijf zulke foto's halen de grens van 4.096 index-reads niet, en een stuk van 25 zou op prod ±80.000 documenten lezen, boven de grens van 32.000.
   - **Hetzelfde groepje telt per foto opnieuw.** Staan tien foto's van een stuk in hetzelfde groepje, dan rekent hij dat groepje tien keer uit.
   - **Schrijven.** Verandert er niets, dan schrijft `writeSummary` niets (0 documenten geschreven, gemeten). De queries van `clusterSummaries` worden daar dus niet ongeldig van. Wel leest elke stap zo veel gezichten en publicaties, dat de kans op een conflict met `storeResult` groter wordt (invariant 4).
   - **Wanneer het nodig is.** De samenvatting hangt af van de gezichten (open, groepje), de stand en formaten van de foto, de publicaties en de schakelaar. Na een andere referentie veranderen alleen gezichten, en die rekent `classify` al zelf opnieuw. `touchPhoto` is dan niet nodig. Na een publicatie, een foto uit een album, een groep weg of de schakelaar wel (WP53, de reden in de comment).
8. **`faces.clusters`** gebruikt de app niet meer (`app/tests/facesWiring.test.ts`). De tests gebruikten hem als orakel; dat wordt een hulpfunctie in de tests (§A6).

### A2. Keuzes

**A2.1 Hoe invariant 1 de gezichten vindt: via de vector-index.**
- De foto's die opnieuw moeten: elke foto met een gezicht dat kenmerken heeft, niet met de hand is aangewezen en geen "geen lid" heeft, en dat lijkt (cosinus ≥ de drempel) op een referentie die in of uit de nieuwste 50 van X ging (§A1.2). Op elke andere foto kan de uitkomst niet veranderen, als die foto al volgens de vorige referenties was ingedeeld. Het oordeel van besluit 16 over een met de hand aangewezen gezicht hangt niet aan deze ronde: dat volgt zijn eigen pad ("oordeel volgt").
- Zoeken in de vector-index (alleen in een action, die daarna de beoordeling plant), per referentie die in of uit ging.
- **Volledig, ook boven de 256.** De index geeft hooguit 256 treffers per zoekvraag. Een lid op 800 foto's heeft er meer. Er mag geen gezicht ontbreken. Hoe B dat oplost is vrij, bijvoorbeeld de automatische gezichten van X via een index, en open gezichten via een filter dat na het beoordelen niet meer treft.
- Een foto te veel kost alleen lezen: hij wordt volledig beoordeeld, dus de uitkomst klopt. Een foto die B kan overslaan omdat de uitkomst aantoonbaar gelijk blijft, mag hij overslaan.
- **Waarom niet via indexen in `faces`.** Dan moet hij bij elke toewijzing de kenmerken van alle open en automatische gezichten lezen. Bij 2× prod zijn dat ±5000 gezichten met hun kenmerken (±6 MB), en het groeit met de bibliotheek. De vector-index groeit met het aantal treffers.
- convex-test dwingt de grens van 256 niet af. B houdt zich eraan, de audit kijkt het na.

**A2.2 `classify` in de stand `reassess`: per aanroep lezen, niet per foto.**
- De leden met toestemming per groep, en hun referenties met kenmerken en of hun foto in een groep met de schakelaar aan staat: één keer per aanroep.
- Niet "alleen lid X als kandidaat": dan mist hij §A1.1.
- **Geen `touchPhoto` als alleen referenties veranderden** (§A1.7). Wel de groepjes van de gezichten die echt veranderen, zoals `classify` nu al doet.
- **Waar het wel moet**, blijft het: na een publicatie (`afterPublish`), een foto uit een album, een album of groep weg of een lid weg (`afterUnpublishFaces`), en de schakelaar (FG1, FG2). Daar is de reden van WP53 de aanleiding; die paden roepen `reassessPhotos` aan. Zo blijft de reden gedekt, en de tests van WP53 invariant 2 (album in en uit, groep weg, schakelaar uit en aan) bewaken het.
- **Elk groepje één keer per aanroep**, niet één keer per foto. Ook in `reassessPhotos`.

**A2.3 Samenvoegen: per lid één openstaande beoordeling, die de nieuwe wijzigingen opneemt.**
- Per lid staat er hooguit één beoordeling klaar, zoals nu met `faceJobs` (heraudit N1 van WP43).
- Komt er voor dat lid een wijziging bij voordat die beoordeling liep, dan gaat de wijziging mee in dezelfde beoordeling. Tien toewijzingen aan hetzelfde lid geven zo één ronde.
- Een vaste vertraging is niet nodig: de wachtrij bundelt zelf. Een korte vertraging van enkele seconden mag, zolang de gate binnen een minuut klaar is.

**A2.4 "Foto's van …" gepagineerd: een nieuwe query `faces.photosOfPage`.**
- Argumenten `{ userId, groupId?, paginationOpts }`, met de standaard `paginationOptsValidator`. Antwoord `{ page, isDone, continueCursor }`. Per item precies de vorm van `photosOf`: `{ photo, owner }`.
- Volgorde, filter en toegang precies als `photosOf` (WP51 §A2): de nieuwste eerst, met `groupId` alleen die groep.
- De volgorde komt van de foto's, niet van een index. Daarom een eigen cursor binnen die vorm: de plek na het laatste item. Bij gelijke datum een vaste volgorde, zodat pagina's elkaar niet overlappen en niets overslaan. `splitCursor` en `pageStatus` zijn niet nodig.
- Hooguit 100 per pagina. Vraagt de app om meer, dan krijgt hij er 100.
- **`photosOf` blijft**, met dezelfde argumenten en vorm, voor app 2.0.4. Hij geeft voortaan precies de eerste pagina van 100: de nieuwste 100. Na WP57, zodra 2.0.4 niet meer gebruikt wordt, kan `photosOf` weg (zoals nu `clusters`).
- Waarom een nieuwe naam: §A1.5.
- Voor WP57: `usePaginatedQuery` werkt met deze vorm. Verandert de lijst terwijl hij open staat (iemand wordt toegewezen), dan kan op een paginagrens even een foto dubbel staan of ontbreken, tot de lijst opnieuw laadt. De app ontdubbelt op foto-id. De "ene query die groeit" van de groepjes (WP53) werkt hier maar tot 100.

**A2.5 De ronde langs de service (besluit 15): hetzelfde gedrag, anders gevonden.**
- Gelijk blijft:
  - welke foto's: met een gezicht zonder kenmerken, zonder lid en zonder "geen lid", in een groep van het lid met de schakelaar aan;
  - hooguit één ronde per 24 uur voor alle leden samen, daarna uitgesteld (de ronde gaat niet verloren);
  - ontdubbelen per lid (N1) en de poort los van een foto (`faceRounds`, N2).
- Anders: hij vindt die foto's zonder elke foto van de groepen te lezen, bijvoorbeeld via een index op zulke gezichten.
- Reden: invariant 2. Na 30 dagen zijn de meeste onbekenden op prod zo'n vergeten gezicht. De kosten groeien dan met het aantal vergeten gezichten, niet met de groep.

**A2.6 Wat blijft.**
- `internal.faces.reassessUser({ userId, rescan, except?, slot? })` blijft de ingang voor "de referenties van dit lid veranderden". P12 roept hem aan via `removeFacesOfPhoto`, en de tests gebruiken hem. Hoe hij werkt, is aan B.
- `internal.faces.reassessPhotos({ photoIds, rescan, round? })` blijft "deze foto's helemaal opnieuw", met het herberekenen van hun groepjes (§A2.2). Hij is er voor publicaties, de schakelaar en vertrek, en de tests gebruiken hem als orakel. De nieuwe beoordeling na een andere referentie hoeft hem niet te gebruiken.
- `classifyPhotos` (WP53 A6b) mag blijven of opgaan in de nieuwe beoordeling. Hooguit 10 foto's per stap blijft gelden (`tests/faces/wp53.test.ts`).

**A2.7 Schema.** Niet voorgeschreven. Een filterveld op `faceEmbeddings` voor de vector-index, een index op `faces` voor de ronde, of een tabel voor de wachtrij mag. Een nieuwe verwijzing komt in `MONITORED_FKS` (WP10), en in de cascades van U20 en FC1 (account weg, toestemming uit). De rij van FC3 in `docs/cascade-matrix.md` beschrijft het nieuwe pad.

### A3. Wat de app meteen ziet (invariant 3)

Het zware werk volgt gepland. Direct na de mutation, zonder dat er iets gepland liep, geldt:
- **`assign` met een gezicht:** het lid staat op dat gezicht (`onPhoto`), en op geen ander gezicht van die foto. Zijn beslissing staat.
- **`assign` zonder gezicht:** het lid staat op de foto (`people`, `photosOf`).
- **`unassign`:**
  - het lid staat niet meer op de foto, op geen enkel gezicht;
  - het gezicht is meteen vrij: een ander lid kan het claimen (besluit 18, `tests/faces/claims.test.ts`);
  - de kenmerken van dat gezicht mogen blijven tot de geplande beoordeling beslist of een ander lid het krijgt. Daarna is het gelijk aan de volledige herbeoordeling. Tot dan telt zo'n gezicht niet als open groepje.
- **`assignCluster` en `markNotMember`:** zoals nu (WP53 A6b).
- **Het oordeel van besluit 16** over een aangewezen gezicht (referentie of niet) mag gepland volgen, zoals nu bij `assignCluster` ("oordeel volgt", `refPending`).
- **De weigeringen** blijven precies gelijk: `NOT_MEMBER`, `NO_CONSENT` en `MEMBER_DECIDED`.

### A4. De getallen

#### A4.1 De wereld van invariant 2

`tests/faces/_wp56.ts`, `wp56World`:
- één groep ("De Heeren") met 4000 foto's;
- 20 leden met toestemming. 19 van hen hebben 50 referenties (met de hand door het lid zelf);
- carol staat automatisch op 800 foto's, de 18 anderen elk op 80;
- alice heeft nog geen referenties, en 150 open gezichten in groepjes van 12;
- onbekenden staan op 1800 foto's, in groepjes van 12;
- 300 vergeten gezichten (zonder kenmerken en zonder lid);
- samen 5440 gezichten.

De wereld staat rechtstreeks in de database, als vast punt: een volledige herbeoordeling verandert niets. Dat is getoetst op een wereld van 400 foto's met dezelfde opbouw.

#### A4.2 Gemeten: de huidige code in die wereld

Gemeten met de leesmeter (§A6), met de grenzen van Convex aan:
- **Eén geplande beoordeling van één foto** (`reassessPhotos`): 3.847 documenten, 1,8 MB en 2.919 index-reads. Bijna alles daarvan is het lezen van de referenties van de 20 kandidaten. Met 25 foto's haalt één aanroep in convex-test de grens van 4.096 index-reads niet: convex-test telt elke `get` mee. Op prod liep hij wel, met tot 10.639 documenten.
- **Eén toewijzing** (alice wijst haar eerste gezicht aan): 161 geplande aanroepen, namelijk 1 `reassessUser` en 160 `reassessPhotos` van 25 foto's. De meting stopte na 8 aanroepen en 50.153 documenten. Doorgerekend is dat ±800.000 documenten en ±300 MB per toewijzing. Op prod: 1,55 GB in 9 minuten.
- **`assign` met een gezicht:** 3.720 documenten (1,8 MB). **`unassign`:** 3.664 (1,8 MB). Allebei delen ze de foto in, en lezen daarvoor de referenties van alle kandidaten.
- **`assignCluster`** (12 foto's): 99 documenten. **`markNotMember`** (12 foto's): 67.
- **`onPhoto`:** 16 documenten. **`clusterMembers`** (12 foto's, 20 leden): 129. **`clusterSummaries`** (een pagina van 20): 23.
- **`photosOf`** voor een lid op 850 foto's past niet binnen de grenzen (WP55 §A7.2: al niet bij 400).

#### A4.3 Invariant 2: al het geplande werk van één toewijzing samen

| Toewijzing | Documenten | Bytes | Geplande aanroepen |
|---|---|---|---|
| Een lid met hooguit 150 foto's (alice), of een groepje van 12 foto's | 25.000 | 25 MiB | 10 |
| Het lid met de meeste foto's (carol: 800 automatisch, 50 referenties), een referentie erbij of weg | 50.000 | 50 MiB | 20 |
| Tien groepjes kort na elkaar aan hetzelfde lid | 80.000 | 80 MiB | 40 |
| Tien leden die kort na elkaar elk een referentie kwijtraken (tien keer de eerste regel) | 250.000 | 250 MiB | 100 |
| Elke geplande aanroep afzonderlijk | 8.000 | 8 MiB | — |

Onderbouwing:
- **Per stap.** Een geplande stap leest de referenties van de kandidaten. Gemeten: ±3.800 documenten (§A4.2). Dat kan lager, bijvoorbeeld door de groepen van een referentie alleen op te zoeken als het oordeel van besluit 16 nodig is. De getallen gaan uit van ±4.000 per stap, plus ±15 per foto.
- **alice:** ±150 foto's in twee stappen, plus het zoeken en de ronde: ±11.000. Met de keten van `assignCluster` (twee stappen van hooguit 10 foto's) erbij: ±19.000.
- **carol:** beoordeelt B haar 800 foto's (de eenvoudige weg), dan zijn dat ±7 stappen: ±40.000. Kan B laten zien dat er niets verandert, dan veel minder.
- **Tien groepjes aan één lid:** de keten over 120 foto's (12 stappen, ±48.000) plus één samengevoegde beoordeling (±11.000). Zonder samenvoegen is het tien keer de eerste regel.
- **Per aanroep:** 8.000 documenten duurt op prod ruim onder een seconde. Op prod las één `reassessPhotos` tot 10.639 documenten, in gemiddeld 3,7 s.
- **Nu** is het ±800.000 per toewijzing (§A4.2).

Elke geplande aanroep blijft bovendien binnen de grenzen van Convex (`transactionLimits`). De tests stoppen zodra het werk boven 1,2 keer het getal komt: in convex-test kan een te dure toewijzing anders een half uur lopen.

**Voor de gate.** Per toewijzing hooguit 10 geplande aanroepen, bij een lid met weinig foto's. Tien groepjes kort na elkaar geven samen hooguit 40 aanroepen als ze naar hetzelfde lid gaan, en hooguit 100 als ze naar tien leden gaan. Op dev is de wereld kleiner, dus liggen de aantallen daar lager. Alles is binnen een minuut klaar.

#### A4.4 Invariant 3: één mutation

Bij de wereld van §A4.1, met groepjes van 12 foto's:

| Mutation | Documenten | Nu (§A4.2) |
|---|---|---|
| `assign`, met of zonder gezicht | 600 | 3.720 |
| `unassign` | 600 | 3.664 |
| `assignCluster` (12 foto's) | 300 | 99 |
| `markNotMember` (12 foto's) | 200 | 67 |

Elke mutation leest bovendien hooguit 1 MiB.

Onderbouwing:
- Wat een mutation nodig heeft: de toegang, de beslissing, de gezichten van de foto, en het groepje van een gezicht dat verandert. Eventueel de referenties van het lid zelf, voor het oordeel van besluit 16 (±250). Samen ±50 tot 350 documenten.
- De referenties van alle kandidaten (±3.800 documenten, 1,8 MB) passen er niet in. Die horen in het geplande werk.
- Bij `assignCluster` en `markNotMember` groeit het met de grootte van het groepje, niet met de groep. Hun getal is ±3 keer wat ze nu lezen, als ruimte voor B.

#### A4.5 Invariant 6: één read

| Read | Documenten | Nu (§A4.2) |
|---|---|---|
| `onPhoto` (een foto met 3 gezichten) | 50 | 16 |
| `clusterMembers` (12 foto's, 20 leden) | 300 | 129 |
| `clusterSummaries` (een pagina van 20) | 50 | 23 |

Ze lezen nu al weinig. Het getal is ruimte voor B en een bewaking dat het zo blijft. Traag op prod waren ze doordat ze steeds opnieuw laadden: het werk op de achtergrond schreef steeds in `faces` en in de samenvattingen. Dat lost invariant 2 op.

#### A4.6 Invariant 5: "Foto's van …"

- Een pagina van 100 leest hooguit 8.000 documenten bij een lid op 850 foto's, in de wereld van §A4.1, en blijft binnen de grenzen. Dat geldt ook voor `photosOf` van 2.0.4.
- Alle pagina's achter elkaar geven elke foto één keer, in dezelfde volgorde en vorm als `photosOf`.

### A5. Invariant 4: een resultaat gaat nooit verloren

- Het werk op de achtergrond loopt in korte stappen (§A4.3) en schrijft alleen wat echt verandert. Zo blijft de kans klein op een conflict met `storeResult`. Convex probeert een mutation bij een conflict zelf opnieuw.
- Faalt de transactie van `storeResult` toch, dan is er niets bewaard. De foto blijft op naam van die run en staat nog op `todo`. De service logt het en gaat door (`run.py`). De volgende run krijgt de foto opnieuw. Zo gaat een resultaat nooit verloren; het komt hooguit later. Test: "de transactie van een resultaat faalt".
- Dat `storeResult` niet meer faalt, toont de gate: geen fout in de logs van prod. convex-test speelt geen conflicten na.

### A6. Tests

**Nieuw: `tests/faces/wp56.test.ts`, met hulp in `tests/faces/_wp56.ts`.**
- De leesmeter in `_wp56.ts` telt wat convex-test per transactie als gelezen telt, ook voor mutations en geplande functies.
- Invariant 1, op kleine werelden. Steeds daarna het orakel: een volledige herbeoordeling van elke foto (`reassessPhotos`) verandert niets meer, aan geen gezicht en geen samenvatting. De gevallen:
  - een gezicht van een ander lid overnemen (§A1.1), en die referentie weer kwijt;
  - het venster van 50 (§A1.2);
  - de referentie van een oprichter telt alleen in zijn groep (besluit 16c);
  - een groep waar het lid niet in zit;
  - "staat er niet op" blijft staan;
  - vijf soorten toewijzingen kort na elkaar in een wereld van 400 foto's en 20 leden.
- Invariant 2, op de wereld van §A4.1: assign (alice), assignCluster (alice), carol (erbij en weg), tien groepjes aan alice, tien leden. Steeds ook de uitkomst, en bij alice de ronde van besluit 15.
- Invariant 3: de vier mutations met hun getal, en wat de app meteen ziet (§A3). Ook "het vrijgekomen gezicht meteen claimen".
- Invariant 4: een resultaat waarvan de transactie faalt.
- Invariant 5: `photosOfPage` (argumenten, pagina's = `photosOf`, met groep, niets te zien, hooguit 100), `photosOf` voor 2.0.4, op schaal (850 foto's), en `clusters` weg.
- Invariant 6: de drie reads met hun getal.

**Rood nu** (16 tests, om de juiste reden; gedraaid tegen de huidige code):
- invariant 2 (5 tests): 161 tot 1.610 geplande aanroepen, en gestopt boven het getal;
- invariant 3, de leesgrenzen (1 test): `assign` 3.720, `assign` zonder gezicht 3.659 en `unassign` 3.664 documenten, elk ±1,8 MB;
- invariant 5 (8 tests): `photosOfPage` bestaat niet, `photosOf` geeft 130 in plaats van 100, `clusters` bestaat nog;
- de inventaris van publieke queries (2 tests in `tests/readWhitelist/inventory.test.ts`).

**Niet apart getest:** "elk groepje één keer per aanroep" in `reassessPhotos` (§A2.2). De grenzen van invariant 2 dekken het pad na een andere referentie.

**Groen nu**, als bewaking voor B (11 tests):
- invariant 1 (de huidige code beoordeelt alles);
- invariant 4;
- invariant 6;
- het getal van `assignCluster` en `markNotMember`, en wat de app meteen ziet (in de test van invariant 3);
- de omvang van de wereld.

**Bestaande tests met een andere verwachting (invariant 7):**

| Test | Wat verandert | Reden |
|---|---|---|
| `tests/faces/_faces.ts`, `clustersOf` | Leest de groepjes uit de database met de regel van de oude read. De toegang loopt via `clusterSummaries`. Voor de aanroepers blijft de verwachting gelijk. | `faces.clusters` gaat weg (invariant 5) |
| `tests/faces/clusters.test.ts` (5 weigeringen), `tests/faces/groupSwitch.test.ts` (1) | Dezelfde codes, nu op `clusterSummaries` | idem; WP53 invariant 4: dezelfde toegang |
| `tests/faces/wp51.test.ts`, invariant 3 (3 tests) | Weg. Dezelfde velden staan in de voorbeelden van `clusterSummaries` (`wp53.test.ts`) | idem |
| `tests/faces/wp54.test.ts`, "de recorder werkt" | Toetst de recorder met `status` in plaats van `clusters` | idem |
| `tests/readWhitelist/inventory.test.ts` | `faces:clusters` eruit, `faces:photosOfPage` erin | invariant 5 |
| `tests/faces/inventory.test.ts`, "precies acht queries …" | `faces:clusters` eruit, `faces:photosOfPage` erin (nog steeds acht) | invariant 5 |
| `tests/faces/inventory.test.ts`, "de functies voor groepjes …" | De argumenten van `clusterSummaries` (`groupId`, `paginationOpts`) in plaats van `clusters` | invariant 5 |
| `tests/faces/consentWipe.test.ts` (2 tests) | Telt de 520 foto's van carol via alle pagina's van `photosOfPage`, en "niets meer te zien" ook over alle pagina's. De bedoeling blijft: meer dan 500 rijen per stap, en daarna nergens meer zichtbaar | §A2.4: `photosOf` geeft hooguit de nieuwste 100 |

**Blijven gelijk**, en zijn voor B van belang:
- `tests/faces/rounds.test.ts` N1 telt geplande functies op de namen `reassessUser` en `reassessPhotos`;
- `tests/faces/wp53.test.ts` "keten" telt de stappen na `assignCluster`: hooguit 10 foto's per stap;
- `tests/faces/wp55.test.ts` roept `reassessUser` en `reassessGroup` rechtstreeks aan;
- `tests/faces/claims.test.ts` claimt een gezicht direct na `unassign`, zonder dat er iets gepland liep (§A3).

### A7. Risico's en buiten de scope

- **Andere paden over een hele groep** (§A1.6): een nieuw lid met toestemming (`reassessGroup`), de schakelaar (FG1, FG2) en een lid dat vertrekt. Ze zijn zeldzaam en blijven zoals ze zijn. Bij 2× prod gaat dat over 160 stukken van 25 foto's. Komt een nieuw lid vaak voor, dan is het een vervolg-WP, met dezelfde aanpak als hier.
- **Grote groepjes op het pad van publicaties en de schakelaar** (§A1.7). Een stuk van 25 foto's met open gezichten in groepjes van honderden foto's past ook met "elk groepje één keer" niet altijd in één transactie. Dat pad (een foto in een album van een groep, de schakelaar) valt buiten de scope. Gebeurt het op prod, dan is het een vervolg-WP met stappen op budget, zoals WP55.
- **De grens van 256** van de vector-index dwingt convex-test niet af (§A2.1).
- **App 2.0.4 ziet tot WP57 hooguit 100 foto's** bij "Foto's van …", en de rij "Foto's waarop ik sta" telt tot 100.
- **Paginering en live wijzigingen** (§A2.4): op een paginagrens kan even een foto dubbel staan of ontbreken.
- **Een gezicht na `unassign`** houdt zijn kenmerken enkele seconden, tot de geplande beoordeling (§A3). Nu gebeurt dat in de mutation zelf.
- **Looptijd van de tests.** Elke schaaltest bouwt de wereld van §A4.1 (±1 minuut). Tegen de huidige code duurt het hele bestand ±48 minuten, omdat het werk pas stopt boven het getal. Met begrensd werk verwacht ik ±10 minuten, zoals `wp55.test.ts`.
- **convex-test** telt elke `get` als index-read, strenger dan Convex (WP55 A1). De grenzen van §A4 zijn in documenten en bytes; daar klopt convex-test goed.

### A8. Wat B bouwt

- **`convex/faces.ts`:**
  - de beoordeling na een andere referentie volgens §A2.1–A2.3, achter `reassessUser`;
  - `classify` in de stand `reassess` volgens §A2.2;
  - de ronde volgens §A2.5;
  - `decide` (`assign`, `unassign`) volgens §A3;
  - `photosOfPage`, en `photosOf` als de eerste pagina (§A2.4);
  - `clusters` weg.
- Waar nodig het schema (§A2.7) en `convex/lib/faceCascade.ts`.
- **Runbook** `docs/runbooks/gezichtsherkenning.md`:
  - wat een toewijzing op de achtergrond doet;
  - welke functies je in het dashboard ziet (onder Scheduled functions en in de logs);
  - hoe je ziet dat het klaar is;
  - wat normaal is: de aantallen van §A4.3.
- **`docs/cascade-matrix.md`:** de rij FC3.
- Niets aan de app, de service of `services/faces/`.

### A9. Open vragen

Geen die B tegenhouden. Ter kennis voor regie en Wouter:
1. `photosOfPage` is een nieuwe naam naast `photosOf` (§A2.4, reden §A1.5). Liever één naam, dan moet de app in hetzelfde WP mee. Dat kan niet, want backend en app staan in aparte WP's.
2. Tot WP57 toont 2.0.4 hooguit 100 foto's bij "Foto's van …" (§A7). De draft stond dat toe.

### A10. Fix-cyclus 1 (besluit 2: S1, N1, N3)

> A, 2026-12-01. De tests staan in `tests/faces/wp56.test.ts`, onder "S1", "N1" en "N3". Een stap laten falen gaat met een hulp in die test, die de handler van één functie één keer laat falen. De namen (`reassessSome`, `lookalikes`, `classifyPhotos`) zijn die van de huidige code van B.

**S1. Meer dan 256 treffers per zoekvraag (§A2.1).**
- Een wereld van 580 foto's:
  - carol staat automatisch op 300 foto's die precies op haar nieuwe referentie lijken. Elke zoekvraag zit daardoor vol;
  - 270 open gezichten lijken minder op die referentie. Ook de zoekvraag naar open gezichten zit vol;
  - daaronder: een open gezicht (f1) en een gezicht dat automatisch van alice is (f2). Beide liggen buiten de top 256 van elke zoekvraag.
- Na de referentie zijn f1 en f2 van carol, net als na de volledige herbeoordeling.
- Nagegaan in een kopie van de code. De test faalt als:
  - het doorzoeken buiten de index helemaal uit staat;
  - het doorzoeken van de automatische gezichten ontbreekt;
  - het doorzoeken van de open gezichten ontbreekt.

  Met de code van B is hij groen.

**N1. De momentopname van de referenties pas na het laatste werk.**
- **Eis.** De beoordeling van een lid legt de referenties waarvan hij uitging (`faceJobs.refs`, met zijn volgnummer) pas vast als het laatste stuk werk van die beoordeling geslaagd is. Dat stuk is de laatste stap, en de zoekactie als die er is. Het volgnummer blijft dat van de beoordeling zelf: een latere beoordeling die al klaar is, wint nog steeds.
- **Gevolg.** Faalt een stap halverwege, of faalt de zoekactie, dan blijft de vorige momentopname staan. De volgende beoordeling van dat lid (een nieuwe toewijzing, of `reassessUser` met de hand) ziet het hele verschil dus nog, en beoordeelt die foto's alsnog. Er gaat geen verschil verloren.
- **Herstel na een gefaalde stap** is een volgende beoordeling van dat lid. In het runbook komt: bij een gefaalde `faces:reassessSome` of `faces:lookalikes` in de logs `npx convex run faces:reassessUser '{"userId":"<id>","rescan":false}'` (met `--prod` voor prod).
- **Tests:**
  - "een latere stap faalt". carol verliest haar enige referentie terwijl ze op 40 foto's automatisch staat. Met een lage grens per transactie loopt de beoordeling in stappen, en de tweede stap faalt. Daarna `reassessUser` voor carol: ze staat op geen van de 40 meer. **Rood**: de eerste stap legde de momentopname al vast, dus de volgende beoordeling ziet geen verschil;
  - "de zoekactie faalt": de foto's komen bij de volgende beoordeling alsnog aan de beurt. **Groen**: de momentopname komt nu pas in de eerste stap na de zoekactie. Dit blijft zo als bewaking.

**N3. Het vangnet voor gezichten die op opnieuw indelen wachten.**
- **Het risico.** Na `unassign` houdt een gezicht zijn kenmerken zonder lid, met de markering "opnieuw indelen" (`recheck`), tot de keten `classifyPhotos` loopt (§A3). Faalt de keten en gebeurt er daarna niets meer, dan blijven die kenmerken staan. Dat breekt besluit 11: verliest een gezicht zijn lid, dan gaan zijn kenmerken weg.
- **Keuze: herstellen elk uur, en melden als ook dat niet lukt.** Alleen melden wacht op Wouter, en MON1 loopt één keer per dag. Herstellen houdt de belofte van besluit 11 binnen een uur.
  1. **Herstellen.** De cron "faces forget" (elk uur, `faces:forgetExpired`) bewaakt al hoe lang kenmerken mogen blijven (FC2). Hij start ook het indelen voor gemarkeerde gezichten, als er voor hen geen stap van de keten klaarstaat. Dat geldt voor `recheck`, en ook voor "oordeel volgt" (`refPending`). Na zijn aanroep en het geplande werk is zo'n gezicht ingedeeld, gelijk aan de volledige herbeoordeling.
  2. **Melden.** MON1 (`faceDriftLines`) meldt gezichten die al langer dan twee uur gemarkeerd zijn voor opnieuw indelen (`recheck`). Twee uur, niet één: binnen het eerste uur kan het herstel nog komen, en een regel is dan nog geen fout. De regel:
     - bevat het aantal, de woorden "opnieuw indelen" en `faces:classifyPhotos`;
     - bevat geen "groepjes" of "schakelaar", want daarop filteren andere controles;
     - komt ook zonder `FACES_SECRET`, zoals de regel over wissen.
  - Om te weten hoe lang een gezicht gemarkeerd is, is een tijdstip nodig (bijvoorbeeld bij de markering). Hoe, is aan B. MON1 leest alleen de gemarkeerde gezichten via een index, niet de hele tabel (WP55 invariant 4).
- **Tests:**
  - "het uurlijkse vangnet": `unassign`, de keten faalt, een uur later `forgetExpired`. Daarna zijn de markering en de kenmerken weg, en is alles gelijk aan de volledige herbeoordeling. **Rood**;
  - "MON1 meldt het": na een uur geen regel, na ruim twee uur precies één. **Rood**.
- **Docs, door B:**
  - `docs/cascade-matrix.md`: in FC2 het herstel van gemarkeerde gezichten, en de nieuwe regel van MON1;
  - `docs/runbooks/gezichtsherkenning.md` en de sectie gezichtsherkenning in `docs/conventions/external-services.md`: de regel, wat hij betekent (de keten faalde, ook het herstel van elk uur), en wat te doen. Kijk in de logs naar `faces:classifyPhotos`, en draai daarna `npx convex run faces:classifyPhotos '{}'`.
