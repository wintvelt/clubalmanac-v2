# WP55: Gezichten op de schaal van prod

> Draft van regie, 2026-11-30. Akkoord Wouter 2026-11-30 ("Ja, start WP55"). Backend-WP, A→B→audit. A vult onderaan aan.

## Productdoel

De service voor gezichtsherkenning kan ook tegen prod draaien. Ook de nachtelijke taken van de gezichten blijven daar binnen de grenzen van Convex: het vangnet en de dagelijkse controle (MON1). Het gedrag blijft hetzelfde als op dev; alleen hoe het werk in stukken wordt verdeeld, verandert.

## Aanleiding (prod, 2026-11-30)

Prod heeft 1840 foto's, 1819 publicaties (`albumPhotos`) en 3 groepen. De schakelaar staat in elke groep uit, en `faceScans` en `faces` zijn leeg. Op dev is er minder data, en daar liep de backfill al voor de schakelaar per groep (besluit 20) bestond.

- **`faces:claimPhotos`** (de eerste run met de hand, 18:23): `Too many reads in a single function execution (limit: 4096)` in `collectClaimable`. De route `/faces/claim` gaf 500, de service stopte met exitcode 1. Alles werd teruggedraaid; `faceScans` is nog steeds leeg.
- **`faces:sweepSwitchedOff`** (cron, 05:16): `Your request timed out performing too many system operations`. Het budget telt alleen gelezen gezichten, niet de foto's, publicaties en groepen die hij daarvoor langsgaat.
- **`monitoring:integrityCheck`** (MON1, 05:30): `Too many reads` in `photosOutsideSwitch` via `faceDriftLines`, zonder grens (`budget` null). De hele controle faalt, dus ook de regels die niets met gezichten te maken hebben. Vlak ervoor kwam een waarschuwing: 27131 van de 32000 gelezen documenten.

Het is waarschijnlijk dat MON1 en het vangnet op prod elke nacht falen sinds de backend van WP43 daar staat. De logs gaan alleen terug tot vandaag.

## Invarianten

1. **Claimen binnen de grenzen.** `claimPhotos` en de controle in `startRun` (`workAtStart`) blijven binnen de transactiegrenzen van Convex. Dat geldt bij twee keer de omvang van prod (≥ 4000 foto's), zowel met alle groepen uit als met één groep aan waarin al die foto's nog te doen zijn.
2. **Voortgang.** Elke aanroep komt verder dan de vorige: registreren, overslaan (`todo: false`) en claimen. Een backlog raakt dus in een eindig aantal aanroepen op. Een aanroep die stopt omdat zijn budget op is, mag voor de service en voor besluit 17 er niet uitzien als "geen werk". Dan zou een run stoppen of als mislukt tellen terwijl er nog werk is.
3. **Vangnet in stappen.** `sweepSwitchedOff` telt elke read mee in zijn budget, ook foto's zonder gezichten, publicaties en groepen. Zo blijft elke aanroep binnen de grenzen, en het vangnet plant zichzelf opnieuw tot alles gedaan is. Het eindresultaat is gelijk aan nu.
4. **MON1 leest geen hele tabellen voor gezichten.** Zoals WP53 deed met de samenvatting: het deel van `faceDriftLines` dat alle foto's langsgaat, wordt een eigen controle in stappen met een uitkomst-rij. MON1 leest alleen die rij, en meldt het als die controle niet liep. Er komt geen blinde vlek: dezelfde gezichten worden gemeld als nu.
5. **Inventaris.** A zoekt in `convex/faces.ts` elke functie die een hele tabel of alle foto's langsgaat, ook interne functies voor de operator (bijvoorbeeld `faces:status`). Elke functie krijgt een test met `transactionLimits` op ≥ 4000 foto's, of een korte reden waarom dat niet nodig is.
6. **Gedrag gelijk.** Alle bestaande tests van WP43, WP51, WP53 en WP54 blijven groen, zonder dat hun verwachting verandert.

## Te kiezen door A (met onderbouwing)

- Hoe `claimPhotos` laat weten dat er nog werk is, als zijn budget op is: binnen het huidige contract met de service, of met een kleine wijziging aan de service (`services/faces/`). Voorkeur van regie: alleen de backend, want een wijziging aan de service vraagt een nieuwe image op de server.
- Of registreren alleen foto's in een groep met de schakelaar aan moet opnemen. Daarbij geldt: FG2 opent een foto weer als een groep aan gaat.
- De vorm van de controle uit invariant 4: hergebruik van het patroon van `clusterSummaryChecks`, of een eigen tabel.

## Scope

- **In scope:** `collectClaimable` en wat het aanroept (`registerNewPhotos`, `candidateScans`, `hasNewPhotoToScan`), `sweepSwitchedOff` en `photosOutsideSwitch`, het gezichtendeel van MON1, de inventaris van invariant 5, tests op de omvang van prod en de regels in het runbook.
- **Bewust niet:**
  - de rest van MON1, die op prod al op 27131 van de 32000 documenten zit (zie Risico);
  - nieuwe functies;
  - schermen;
  - de service op prod aanzetten (runbook, Wouter).

## Risico-assessment

- **ops:** hoog. MON1 op prod faalt nu elke nacht, dus er wordt daar niets gecontroleerd. Na de deploy moet de eerste nacht zonder fout verlopen. A meet in de test hoeveel documenten de rest van MON1 leest. Ligt dat boven 75% van de grens, dan meldt A het als vervolg-WP.
- **data/schema-evolutie:** medium. Mogelijk een nieuwe tabel voor de controle. Claimen en het vangnet schrijven al.
- **security/privacy:** laag. Geen nieuwe reads naar buiten; de route en het geheim blijven gelijk.
- **multi-user/concurrency:** medium. Werk in stappen naast lopende runs en toewijzingen in de app. Een stap mag niets dubbel claimen en niets overslaan dat open moet blijven.
- **external deps:** laag. Alleen als A toch de service wijzigt: dan een nieuwe image (runbook "Bijwerken").
- **ops-runbook-impact:** de nieuwe controle en wat MON1 erover meldt, in `docs/runbooks/gezichtsherkenning.md` en `external-services.md`.

## Gate

1. **Wouter deployt main naar prod.** Daarna stap 2 van het runbook "Prod naast dev": exitcode 0, en `faceScans` heeft een rij voor elke foto.
2. **De nacht erna in de logs van prod:** `faces:sweepSwitchedOff`, `monitoring:integrityCheck` en de nieuwe controle draaien zonder fout.
3. **Daarna stap 3 tot en met 5** (LaunchAgent, toestemming, schakelaar). De eerste volledige ronde over Blob bibliotheek loopt zonder 500 door, over meer runs als dat nodig is.

## Cross-refs

- WP43 (besluit 17 `workAtStart`, besluit 20 en FG1–FG3, §A11 MON1), WP53 (controle buiten MON1, `clusterSummaryChecks`), WP45 (les: schaaltest met `transactionLimits`).
- Runbook: `docs/runbooks/gezichtsherkenning.md` §Prod naast dev.

## Acceptance

- Tests voor invarianten 1–6, met `transactionLimits: true` op ≥ 4000 foto's: alle groepen uit, één groep aan, en een mix met video's en foto's zonder formaten.
- Een test die laat zien dat een backlog groter dan één aanroep in meerdere aanroepen opraakt, zonder dubbel claimen.
- Typecheck en de hele suite groen.

---

## Spec-criticus aanvullingen (A vult in)

> A, 2026-11-30. Bronnen: `convex/faces.ts` (claim, start, vangnet, `faceDriftLines`, `status`, de functies van WP53), `lib/faceCascade.ts`, `lib/clusterSummaries.ts`, `convex/monitoring.ts`, `convex/crons.ts`, de service (`services/faces/faces_service/run.py`), het runbook op `main` (§Prod naast dev, PR #99) en metingen in convex-test. v1 had geen gezichtsherkenning, dus er is geen oude flow.

### A1. Gemeten

- **convex-test tegen prod.** convex-test telt elke `db.get` als index-read, dus iets strenger dan Convex. Het aantal documenten klopt goed: de rest van MON1 leest in een prod-achtige wereld (1840 foto's, 1819 publicaties, 3 groepen, 16 leden) 27.949 documenten, op prod 27.131.
- **claim.** Per aanroep registreert hij tot 20 keer 500 nieuwe foto's. Elke ronde gaat hij weer alle open rijen langs: per rij de foto, de formaten, de publicaties en de groepen. Met alles uit wordt elke foto pas tijdens het claimen overgeslagen, en na twee rondes staat de teller boven de 4096. Dezelfde fout als op prod.
- **Vangnet.** Het budget telt alleen gelezen gezichten. Bij alles uit en nul gezichten leest één aanroep alle publicaties, groepen en foto's.
- **MON1, het gezichtendeel.** In de prod-achtige wereld met alles uit: 9.119 documenten en 7.377 index-reads.
- **Besluit 17.** `workAtStart` kijkt alleen naar de eerste 500 foto's zonder rij. Staat het werk daarachter, dan telt een run zonder claim als geslaagd.

### A2. Keuzes

1. **Claim: alleen de backend, het contract blijft.** De service stopt bij het eerste lege antwoord en leest alleen `photos` (`run.py`). Een extra veld zou dus een nieuwe image vragen. Daarom:
   - Een leeg antwoord van `/faces/claim` betekent: na deze aanroep is er niets meer te claimen.
   - Raakt het budget van één transactie op voordat er een foto is, dan gaat de backend zelf verder in een volgende transactie, binnen dezelfde HTTP-aanroep, tot hij een foto heeft of zeker weet dat er niets is.
   - Bij 2× prod zijn dat een paar transacties. De vorm van het antwoord blijft gelijk, en de service hoeft niet te veranderen.
2. **Registreren: alle foto's, zoals nu.** Ook filmpjes, foto's in geen album en foto's in een groep die uit staat. De redenen:
   - Gate-stap 1 verwacht na een run met alles uit een rij in `faceScans` voor elke foto.
   - FG2 (`switchedOn`) en `afterPublish` openen alleen een rij die al bestaat. Het registreren loopt verder vanaf de nieuwste geregistreerde foto. Een foto die bij het registreren werd overgeslagen, krijgt later dus nooit meer een rij en wordt nooit verwerkt, ook niet als zijn groep aan gaat.
   - Het kost één rij per foto, één keer. Wat dat aan MON1 toevoegt, staat in §A7.1.
3. **De controle: een eigen tabel volgens het patroon van `clusterSummaryChecks`, met een eigen cron.**
   - Niet in dezelfde tabel als WP53: de inhoud verschilt (een aantal tegenover een lijst groepen), en MON1 neemt van WP53 de laatste afgeronde rij als controle van de samenvatting.
   - Niet in het vangnet: het vangnet wist wat het vindt. Een gecombineerde ronde zou melden wat net is opgeruimd, niet wat blijft hangen. En als het vangnet faalt, verdwijnt dan ook zijn eigen alarm.
4. **Ruimte onder de grenzen.** Het vangnet en de controle blijven per stap onder de helft van de grenzen voor index-reads (2048), documenten (16.000) en gelezen bytes (8 MiB). Op prod liep het vangnet in een time-out ("too many system operations"), nog voordat het de leesgrens haalde. Voor claim en het begin van een run gelden de volle grenzen; die faalden op de leesgrens.

### A3. Claimen en het begin van een run (invariant 1, 2)

- **Voortgang.** Ook werk dat geen foto oplevert telt mee in het budget en blijft bewaard: registreren, en `todo: false` bij een filmpje, een foto buiten een groep die aan staat, een foto die klaar is of een foto die drie keer mislukte. Een volgende transactie doet dat werk niet over.
- **Foto's zonder formaten.** Ze wachten, en komen vanzelf zodra ze formaten hebben, zonder andere aanleiding (zoals nu, `tests/faces/work.test.ts`). Ze houden de rest niet op, ook niet als er 4000 vóór de rest staan.
- **Besluit 17.** `workAtStart` is waar als er bij het begin een foto is die de eerste claim zou krijgen, ook als die achter duizenden andere foto's staat. Met alles uit, of als alleen foto's zonder formaten openstaan, is het onwaar. Het begin geeft nog steeds één run, of 409 als er al een loopt.
- **Vorm.** Het antwoord blijft `{ photos: [{ photoId, orientation }] }`, `limit` werkt zoals nu (standaard 10, hooguit 50), en de routes, het geheim en de foutcodes blijven gelijk.
- **Gelijktijdigheid (multi-user).**
  - Binnen een run wordt geen foto twee keer geclaimd, ook niet over transacties heen.
  - Gaat een foto open tijdens een run (FG2, een publicatie, draaien), dan wordt hij uiterlijk in de volgende run geclaimd, ook als een eerdere stap hem al voorbij was.
  - Een overgeslagen foto komt alleen terug als hij opnieuw open gaat.

### A4. Het vangnet (invariant 3)

- **Budget.** Het budget telt elke read: publicaties, groepen, foto's zonder gezichten, de lus over foto's in geen album, en het herberekenen van de samenvatting van de geraakte groepjes (WP53, `touchClusters`).
- **Stappen.** Elke stap blijft onder de helft van de grenzen (§A2.4). Daarna plant het vangnet zichzelf opnieuw met een cursor, tot alles gedaan is. `SWEEP_BATCH` blijft geëxporteerd en hooguit 4000 (`tests/faces/sweep.test.ts`).
- **Eindresultaat zoals nu.** Op een foto in geen groep die aan staat verliezen automatisch toegewezen gezichten en gezichten in een groepje hun kenmerken. Bij automatisch toegewezen gezichten vervalt ook het lid. Al het andere blijft precies zoals het was: beslissingen met de hand, gezichten op foto's in een groep die aan staat (ook als de foto daarnaast in een groep staat die uit staat), en de plekken zelf.
- Een foto die tijdens het vangnet bijkomt, kan tot de volgende dag blijven liggen, zoals nu.

### A5. De controle buiten MON1 (invariant 4)

- **Functie en cron.** `internal.faces.checkSwitchedOff({})` (deze naam gebruiken de tests), met de cron `"faces switch check"`, dagelijks na het vangnet (04:15 UTC) en vóór MON1 (04:30 UTC); voorstel 04:20.
- **Wat hij telt.** Precies de regel van WP43 §A11. Een gezicht telt als het kenmerken heeft, automatisch is toegewezen of in een groepje zit, en op een foto staat die in geen album van een groep met de schakelaar aan staat. Dat moet al langer dan twee uur zo zijn, gerekend vanaf het laatste van deze twee: het moment waarop een groep van de foto uit ging, of het ontstaan van het gezicht. Foto's in een groep die aan staat leest hij niet.
- **In stappen, alleen lezen.** Elke stap blijft onder de helft van de grenzen, en de controle plant zichzelf opnieuw. Hij schrijft alleen zijn eigen rij.
- **De uitkomst.** Een rij per controle: begonnen, afgerond, en het aantal gezichten. Hooguit de laatste 14 rijen blijven. Geen verwijzing, dus niet in `MONITORED_FKS`.
- **MON1 leest alleen de laatste afgeronde rij.**
  - Is het aantal groter dan 0, dan komt dezelfde regel als nu, met dezelfde tekst: `gezichtskenmerken: N gezicht(en) met kenmerken op foto's zonder groep met de schakelaar aan (faces:sweepSwitchedOff)`.
  - Zijn er ergens gezichten die het vangnet zou wissen als hun foto uit stond (kenmerken, en automatisch of in een groepje), en is de laatste afgeronde controle ouder dan 48 uur (of was er nooit een)? Dan komt er één regel met `schakelaar`, `controle`, `liep niet` en `faces:checkSwitchedOff`. In die regel staan geen `gezicht` en geen `groepjes`, want andere controles filteren op die woorden. Zonder zulke gezichten komt er geen regel.
  - Beide regels komen ook zonder `FACES_SECRET`, zoals nu.
- **MON1 leest bijna niets voor gezichten.** Het gezichtendeel (`faceDriftLines`, geëxporteerd zoals nu) leest hooguit 100 documenten en 30 index-reads, ongeacht het aantal foto's. MON1 herstelt niets en rekent niet zelf.
- **Timing.**
  - Is een controle om 04:30 nog niet klaar, dan leest MON1 de vorige afgeronde controle.
  - Loopt het vangnet om 04:20 nog, dan kan de controle gezichten tellen die het vangnet kort daarna wist. Dan staat er die dag één regel te veel. Dat is aanvaard.
- **Bestaande tests (invariant 6).** Twee tests lieten MON1 zelf de foto's langsgaan. Ze draaien nu eerst de controle; hun verwachting is gelijk gebleven:
  - `tests/faces/sweep.test.ts` "4100 gezichten … MON1 zien die ene";
  - `tests/faces/groupSwitch.test.ts` "zonder wisronde: na twee uur een regel in MON1".

  `tests/crons/registration.test.ts` telt nu dertien crons.

### A6. Inventaris (invariant 5)

Functies in `convex/faces.ts` die een hele tabel, alle foto's of alle foto's van een groep of lid langsgaan:

| Functie | Gaat langs | Test (4000 foto's, `transactionLimits`) of reden |
|---|---|---|
| `claimPhotos`, `startRun` (met `collectClaimable`, `registerNewPhotos`, `candidateScans`, `hasNewPhotoToScan`) | alle foto's en alle open rijen | invariant 1 en 2: rood |
| `sweepSwitchedOff` (`photosOutsideSwitch`) | alle foto's buiten een groep die aan staat | invariant 3: rood |
| `faceDriftLines` (MON1) | hetzelfde, zonder grens | invariant 4: rood |
| `status` (intern) | `photos`, `faceScans`, `faces` en `faceConsents`, helemaal | groen (±13.000 documenten bij 4000 foto's met gezichten) |
| `switchedOn` (FG2) en FG1 (via `groups.setFaceRecognition`) | alle publicaties van de groep, per foto de rij | groen; krap: ±4003 index-reads in convex-test |
| `reassessGroup`, `reassessUser` | alle publicaties van de groep(en) | groen |
| `rebuildClusterSummaries` (één groep), `checkClusterSummaries` | `clustersOfGroup`: per foto van de groep zijn gezichten | rood: rebuild > 4096; de controle haalt het krap |
| `clusters` (publiek) | `openFacesInGroup`: per foto van de groep | geen test. De app gebruikt hem niet meer (WP50 leest `clusterSummaries`); vervolg: weghalen (WP53 A1.1). Faalt bij ±4000 foto's in één groep. |
| `photosOf`, `inspect`, `sampleItems` (`photosWith`) | alle foto's van één lid | geen hele tabel, dus buiten deze invariant; zie §A7.2 |
| `rebuildClusterSummaries({})` | `groups`, helemaal | klein: het aantal groepen |
| `switchedOn`, zeldzaam pad (binnen 24 uur na een ronde) | `_scheduled_functions`, helemaal | zie §A7.4 |
| `forgetExpired`, `wipeUser`, `reassessPhotos`, `classifyPhotos`, de tweede vergelijking van WP53 | vaste stappen (500, 500, 25, 10, `CHECK_BATCH`) | per stap begrensd |
| `onPhoto`, `assign`, `unassign`, `storeResult`, `imageFor`, `finishRun`; `consentingMembers`, `grantConsentForGroup`; `clusterSummaries`, `clusterCount`, `clusterMembers`, `assignCluster`, `markNotMember` | één foto, één run, de leden van één groep, of één pagina of één groepje | begrensd (WP53, WP54) |

### A7. Risico's voor regie (buiten de scope van dit WP)

1. **De FK-controle van MON1.** Opgelost door besluit B1 (§B1 hieronder).
2. **`photosOf` per lid.** In convex-test lukt het bij 250 foto's van één lid, bij 400 niet. Op prod gaat het om het scherm "Foto's van …" na een volledige ronde over Blob bibliotheek. Vervolg-WP, met paginering in de app.
3. **`clusters`** (§A6): weghalen als vervolg.
4. **`switchedOn`**: het zeldzame pad leest alle geplande functies.

### A8. Wat B bouwt

- **Claimen en het begin van een run** volgens §A3: in `convex/faces.ts`, en waar nodig in de routes. Niets aan `services/faces/`.
- **Het vangnet** volgens §A4.
- **De controle** volgens §A5: de functie, de tabel, de cron, en de regels in `faceDriftLines`.
- **`rebuildClusterSummaries` en `checkClusterSummaries`** binnen de grenzen bij 4000 foto's in een groep (§A6).
- **Runbook** `docs/runbooks/gezichtsherkenning.md`:
  - de nieuwe controle;
  - wat MON1 erover meldt;
  - `npx convex run faces:checkSwitchedOff '{}'` (met `--prod` voor prod);
  - bij "liep niet": in het dashboard kijken of `faces:checkSwitchedOff` of het vangnet faalt.
- **`external-services.md`**: dezelfde regels in de sectie over gezichtsherkenning.

### A9. Tests

- **`tests/faces/_scale.ts`.** De wereld op 2× prod (3 groepen; A met driekwart van de foto's; 1% in geen album, 2% filmpjes, 2% zonder formaten), een lichte nep-service die praat zoals `run.py`, gezichten rechtstreeks in de database, en het gezichtendeel van MON1 met wat het las.
- **`tests/faces/wp55.test.ts`:**
  - invariant 1: alles uit; één groep met 4000 te doen;
  - invariant 2: 3950 uit vóór 50 aan; besluit 17 achter de eerste 500; 4000 zonder formaten vóór 50; prod-achtig met B aan; FG2 na een run, en een groep die aan gaat tijdens een run;
  - invariant 3: het vangnet zonder gezichten en met gezichten, onder de helft van de grenzen. Het eindresultaat is nagerekend tegen de huidige code zonder grenzen;
  - invariant 4: de cron; dezelfde telling als nu (346 gezichten, nagerekend tegen de huidige MON1); MON1 leest bijna niets; de controle schrijft niets; "liep niet";
  - invariant 5: `status`, FG2/FG1, `reassessGroup`/`reassessUser`, de samenvatting van WP53.
- **Aangepast (§A5):** `tests/faces/sweep.test.ts`, `tests/faces/groupSwitch.test.ts` en `tests/crons/registration.test.ts`.

## Besluit na A (Wouter, 2026-11-30)

- **B1. De hele controle van de verwijzingen in MON1 in stappen, in dit WP.** Uit §A1: deze controle (`MONITORED_FKS` in `convex/monitoring.ts`) leest op prod nu al ±27.100 van de 32.000 documenten, en na een ronde over Blob bibliotheek ±48.000. De controle gaat in stappen, met een uitkomst-rij, net als de controle van §A5. MON1 leest alleen die rij en meldt het als de controle niet liep. De regels die MON1 meldt, blijven dezelfde. Dit geldt voor alle tabellen in de lijst, niet alleen die van de gezichten. Daarmee valt het vervolg-WP voor de rest van MON1 weg.

### B1 uitgewerkt (A, 2026-11-30)

**Gemeten.** In een wereld van 2× prod na een volledige ronde over Blob bibliotheek (4000 foto's met elk hun eigen drie objecten in storage, een rij in `faceScans` per foto, ±5800 gezichten met kenmerken):
- de controle van de verwijzingen leest ±86.000 documenten;
- de rest van MON1 leest 16.007 documenten (50% van de grens), doet 6 index-reads en leest 2,8 MB.

Zonder die controle past MON1 dus ruim, en een vervolg-WP is niet nodig.

**Keuze van A: `integrityReport` blijft de volledige controle in één keer.**
- MON1 (`integrityCheck`) leest de uitkomst.
- `integrityReport` is de query van `verify` (WP12). Die draait als script en kan niet wachten op geplande stappen. Sinds T0 draait hij alleen nog op dev of bij een migratie.
- Bij prod-omvang haalt `integrityReport` de grenzen dus niet meer. Dat komt in het runbook.
- Beide gebruiken één definitie van de regel per rij, en `MONITORED_FKS` blijft de enige lijst (WP12).

**Invarianten.**
1. **Dezelfde regels.** Elke regel blijft `<tabel>/<id>: <veld> dangling` of `<tabel>/<id>: <veld> ontbreekt`, voor elke regel in `MONITORED_FKS`. Een optioneel veld dat leeg is, telt niet.
2. **Geen blinde vlek.** Elke rij van elke tabel komt één keer per controle aan de beurt, ook de laatste rijen van een grote tabel. Een rij die erbij komt nadat de controle hem voorbij is, komt de volgende dag aan de beurt.
3. **In stappen.** Elke stap blijft onder de helft van de grenzen: 2048 index-reads, 16.000 documenten en 8 MiB. Bij 2× prod zijn dat dus meerdere stappen.
4. **Geen vals alarm tussen stappen.** Een rij en de rij waarnaar hij verwijst, worden in dezelfde stap gelezen. Een cascade die beide weghaalt, geeft dus geen regel. Een cascade in stappen kan, net als nu, even een losse verwijzing laten zien.
5. **Alleen lezen.** De controle schrijft alleen zijn eigen rijen.
6. **De uitkomst.**
   - Een rij per controle: begonnen, afgerond, de regels (hooguit 1000) en het totaal. Hooguit de laatste 14 rijen blijven, zonder verwijzing (dus niet in `MONITORED_FKS`).
   - MON1 meldt de regels van de laatste afgeronde controle.
   - Zijn er meer dan 1000, dan komt er één regel bij met `verwijzingen` en het aantal dat niet getoond is.
7. **Liep niet.**
   - Is er een controle begonnen meer dan 48 uur geleden, en is er sinds 48 uur geen afgerond? Dan komt er één regel met `verwijzingen`, `controle`, `liep niet` en `monitoring:checkReferences`. In die regel staan geen `gezicht`, `groepjes` of `schakelaar`.
   - Nooit begonnen: geen regel. Zo melden de bestaande tests van MON1, waarin de cron nooit liep, geen drift.
   - Een controle die bij zijn eerste stap vastloopt, telt wel als begonnen. Het begin vastleggen mag dus niet afhangen van de hoeveelheid data.
8. **De cron.**
   - Naam en functie: `"references check"`, die `internal.monitoring.checkReferences({})` aanroept.
   - Dagelijks na de opruimronde van 03:30 en vóór MON1 om 04:30; voorstel 03:45.
   - Is de controle om 04:30 nog niet klaar, dan geldt de vorige afgeronde.
9. **MON1 zelf blijft onder 75% van de grenzen**, ook bij 2× prod na een volledige ronde over Blob bibliotheek.
10. **De mail.** De signatuur en het ontdubbelen blijven zoals ze zijn; de regels veranderen alleen als er een nieuwe controle klaar is.

**B bouwt:**
- `checkReferences`, de tabel van de uitkomst, de cron, en de regels in `collectDriftLines` voor MON1;
- `integrityReport` zoals hierboven;
- in het runbook (`external-services.md` en het WP10-deel van `docs/runbooks`):
  - de cron;
  - met de hand draaien: `npx convex run monitoring:checkReferences '{}'`, met `--prod` voor prod;
  - wat te doen bij "liep niet";
  - de grens van `verify` bij prod-omvang.

**Tests:**
- `tests/monitoring/referencesCheck.test.ts`:
  - de cron;
  - dezelfde regels als `integrityReport`;
  - MON1 vóór de controle zonder regels over losse verwijzingen;
  - de controle schrijft niets;
  - 1200 losse verwijzingen;
  - liep niet: nooit begonnen, afgerond (47 en 49 uur), en vastgelopen na de eerste stap;
  - op 2× prod na Blob: losse verwijzingen aan het eind van grote tabellen, onder de helft van de grenzen;
  - MON1 onder 75% en schoon.
- Aangepast, met dezelfde verwachting:
  - `tests/monitoring/integrity.test.ts`: de twee tests over losse verwijzingen draaien eerst de controle;
  - `tests/crons/registration.test.ts`: veertien crons.
- Hulp in `tests/faces/_scale.ts`.
