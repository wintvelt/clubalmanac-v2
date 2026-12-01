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
