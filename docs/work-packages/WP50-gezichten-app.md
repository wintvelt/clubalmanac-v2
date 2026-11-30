# WP50: gezichtsherkenning in de app (schermen)

> Regie 2026-11-29. App-WP op de backend van [WP43](./WP43-gezichtsherkenning.md) (gemerged, met besluit 20). Mockup: [`WP50-mockup.html`](./WP50-mockup.html) (namen en foto's verzonnen). A → B → audit → gate op een echte iPhone (dev-build) en de Android-emulator. Eigen branch `wp50` vanaf `main`. Geen backend-wijziging; mist er een functie, dan stop en melden (backend-wijzigingen in een eigen branch en WP).

## Productdoel

In een groep waar de oprichter gezichtsherkenning aanzette, ziet een lid wie er op een foto staat, vindt hij de foto's van een clublid via Leden, en zegt hij zelf "dit ben ik" of "ik sta hier niet op". Het lid zet zijn toestemming zelf aan of uit in Profiel. De oprichter deelt de groepjes onbekende gezichten in. In een groep waar het uit staat, ziet niemand iets van gezichtsherkenning.

## Besluiten (Wouter, 2026-11-29)

1. **Toestemming in Profiel.** Rij "Gezichtsherkenning" met de stand (Aan/Uit) → eigen scherm met de schakelaar, één zin over wat aan- en uitzetten doet (uitzetten wist meteen), en de rij "Foto's waarop ik sta".
2. **Foto-detail.** Onder de foto de regel "Op deze foto" met de namen die de caller mag zien ("Jij" voor zichzelf); een tik op een naam opent de foto's van die persoon. Onder **Acties**: "Dit ben ik…" en "Ik sta hier niet op" (wat past bij de huidige stand). "Dit ben ik…" toont de gezichtskaders: tik op je gezicht, of "Ik sta erop, maar niet in beeld". Zonder toestemming vraagt de app eerst om die aan te zetten.
3. **Foto's van een persoon via Leden.** Groep → Leden → lid → zijn foto's, met "In <groep>" en "Overal".
4. **Oprichter.** In Leden bovenaan "Gezichten indelen" (gele sleutel, `founderKey`, met het aantal groepjes) → kaarten per groepje met een paar gezichten, het aantal foto's, en de knoppen "Dit is…" (een lid met toestemming kiezen) en "Geen lid". Onder Acties in het foto-detail "Wie staat erop…" (sleutel): een lid met toestemming kiezen en zijn gezicht aanwijzen.
5. **Geen filter "Ik sta erop" in Mijn foto's.** Mijn foto's blijft wat je zelf deelde.
6. **Gezichtskaders alleen in de stap "Dit ben ik…" / "Wie staat erop…"**, niet altijd over de foto.
7. **Per groep aan of uit (WP43 besluit 20).** De oprichter zet het aan in **Bewerk groep** (schakelaar met sleutel). Alle opties hierboven alleen in groepen waar het aan staat. De rij in Profiel alleen als een van je groepen het aan heeft (of als je toestemming nog aan staat, zodat je hem kunt uitzetten).

## Wat er is (backend, WP43 §A8 en besluit 20)

- Toestemming: `faces.myConsent()`, `faces.setConsent({ on })` (weigering `CONSENT_WIPING` zolang het wissen loopt).
- Met de hand: `faces.assign({ photoId, userId, faceId? })`, `faces.unassign({ photoId, userId })`; weigeringen `NOT_MEMBER`, `NO_CONSENT`, `MEMBER_DECIDED`.
- Lezen: `faces.onPhoto({ photoId })` (`scanned`, `faces` met `box` en `userId | null`, `people`), `faces.photosOf({ userId })`, `faces.consentingMembers({ groupId })`.
- Groepjes (oprichter): `faces.clusters({ groupId })`, `faces.assignCluster(...)`, `faces.markNotMember(...)`.
- Schakelaar: `groups.setFaceRecognition({ groupId, on })` (alleen oprichter); `faceRecognition: boolean` in `groups.getById`, `getWithCover`, `listMine` en de groep in `albums.getWithGroup`.
- `box` is `{ x, y, w, h }` tussen 0 en 1 van de **ruwe** pixels van *groot* (WP43 A1.2/A6); de app toont de foto rechtop met `exifOrientation`.
- App: Profiel (`ProfileScreen`), Leden in `GroupScreen`, `PhotoMenu`/Acties, `PhotoDetailScreen` en `MyPhotoDetailScreen` (WP46: standen), Bewerk groep (WP28), de founder-knoppen met sleutel (WP38c).

## Invarianten

1. **Uit is onzichtbaar.** In een groep met `faceRecognition` false: geen regel "Op deze foto", geen acties, geen "Gezichten indelen", geen foto's per lid. Een foto die in meerdere albums staat, toont de opties als hij in minstens één groep van de caller met de schakelaar aan staat. A bepaalt de regel exact.
2. **Alleen wat de backend geeft.** De app toont namen en gezichten alleen uit `onPhoto`/`clusters`; hij leidt niets af over leden die hij niet mag zien (`userId` null blijft "onbekend", zonder naam).
3. **Kaders kloppen.** Een kader valt op het gezicht in de getoonde (rechtop gezette) foto, ook bij een gedraaide of gespiegelde foto en een HEIC zonder stand.
4. **Weigeringen worden meldingen** in het patroon van `design.md` §6 (onder de actie, met wat je kunt doen); `NO_CONSENT` leidt naar het toestemmingsscherm; `MEMBER_DECIDED` legt uit dat het lid zelf al besliste.
5. **Toestemming uit is direct zichtbaar:** na uitzetten verdwijnen "Jij"-markeringen en de eigen foto's-lijst meteen; aanzetten tijdens het wissen geeft een duidelijke melding.
6. **Alleen de oprichter** ziet de schakelaar, "Gezichten indelen" en "Wie staat erop…" (sleutel); een admin niet.
7. **Live en zuinig:** reads volgen de focusregel (design §7, subscription-discipline); geen gezichtsquery op een scherm dat niet in beeld is.
8. **Geen kenmerken of scores** in de app; de app vraagt ze niet en toont ze niet.
9. **Webapp:** doet niet mee aan beheer (de webapp is een fallback). A adviseert of lezen ("Op deze foto") op web meekomt of helemaal weg blijft.
10. **Android en iOS gelijk**; menu's volgens WP42 (`ActionMenu`).

## Open vragen voor A (rapporteren aan regie)

1. Welke reads heeft het foto-detail nodig om "aan" te bepalen (invariant 1) zonder extra query per foto? Volstaat `faceRecognition` van de groep in de route (album → groep), en wat in Mijn foto's (foto zonder groep in de route)?
2. Het aantal groepjes voor de rij "Gezichten indelen": uit `clusters` (zwaar?) of een telling; is er een lichte manier zonder backend-wijziging?
3. Gezichtsuitsneden voor de kaarten: hoe knip je een gezicht uit *klein* of *groot* met `box` op ruwe pixels en de stand, zonder het hele beeld per gezicht te laden?
4. "Foto's van een persoon": `photosOf` geeft id's van alle toegankelijke foto's; hoe filter je "In <groep>" zonder backend-wijziging, en hoe toon je het raster (bestaand album-raster hergebruiken)?
5. Wat toont het detail voor een foto die nog niet verwerkt is (`scanned` false), en voor een foto zonder gezichten?
6. Waar komt de rij in Profiel precies, en wat als de caller toestemming aan heeft maar geen enkele groep de schakelaar aan heeft (invariant 7 van de besluiten)?

## Risico-assessment

- **security/privacy: medium.** Namen van leden op foto's; de backend whitelist (WP43 A8, A16) is leidend, de app voegt niets toe (invariant 2, 8).
- **UI/regressie: medium.** Foto-detail (WP46-standen), Acties, Leden, Profiel, Bewerk groep.
- **ops-runbook-impact:** geen nieuwe env-vars. Voor de gate: de schakelaar op dev aanzetten in de testgroep (WP43-runbook "Eerste deploy met de schakelaar per groep").
- **data: geen** (backend ongewijzigd).
- **toegangsdefinitie:** geen nieuwe; volgt WP43.

## Gate

Dev-build op de iPhone en de Android-emulator, tegen dev met de service van WP43: schakelaar aan/uit als oprichter (en niet zichtbaar als lid/admin), toestemming aan/uit, "Op deze foto" en een naam aantikken, "Dit ben ik…" met kader en zonder, "Ik sta hier niet op", Leden → lid → foto's (in groep en overal), "Gezichten indelen" met "Dit is…" en "Geen lid", een groep met de schakelaar uit (niets zichtbaar), licht en donker, grote letters.

## Cross-refs

- WP43 (backend, §A8, besluit 20), WP46 (foto-detail standen), WP38c (sleutel `founderKey`), WP28 (Bewerk groep, oprichter), WP42 (`ActionMenu` op Android), WP27 (Profiel), `design.md`.

## Spec-criticus aanvullingen (A vult in)

> A 2026-11-29. Bronnen: deze spec en de mockup, WP43 (§A5, A6, A8, besluiten 13, 16, 18, 19, 20), `convex/faces.ts`, `convex/groups.ts`, `convex/albums.ts` (`listForPhoto`), `convex/lib/shapes.ts`, WP25 (kernvondst 1, invariant 12), WP32 (B3, B4), WP46, WP28b, WP42, `design.md`, en de app (`PhotoDetailScreen`, `MyPhotoDetailScreen`, `PhotoMenu`, `GroupScreen` (Leden), `GroupAdminScreens` (Bewerk groep), `ProfileScreen`, `ActionMenu`, `FounderButton`, `useLiveQuery`, `lib/photos`, `lib/groupAdmin`). Niets op een toestel gezien.

### Pariteit met de oude app

De oude app had geen gezichtsherkenning, geen personen en geen tags (gezocht in `clubalmanac-app`; WP43 vond hetzelfde in de API-repo's). Er is dus geen pariteit-checklist. Wel veranderen bestaande v2-schermen, en die moeten blijven doen wat ze nu doen:

- **Leden** (WP28b): een tik op een lid opent nu het menu met wat een admin bij dat lid mag. Besluit 3 legt daar de foto's van het lid onder. Zie beslispunt C1.
- **Foto-detail** (WP32 B3, WP46): het infoblok heeft een vaste hoogte die meeschuift met de tekstgrootte; de regel "Op deze foto" mag het fotogebied niet laten verspringen. De standen van WP46 blijven.
- **Acties** (WP17b, WP42): op iOS het actieblad van het systeem, op Android het menu van WP42. Daar kan geen icoon in, dus ook geen gele sleutel. Zie beslispunt C4.
- **Profiel** (WP20, WP27): de rijen Uitnodigingen en Gemelde foto's.
- **Bewerk groep** (WP28): een formulier met Bewaar. Ook een admin opent het.

### Antwoorden op de open vragen

1. **"Aan" bij een foto: geen extra query.** Twee reads die het detail al heeft, bepalen het:
   - `albums.listForPhoto` geeft de albums van de foto in de eigen groepen, met de groep. Het detail laadt hem al voor de regel "In album".
   - `groups.listMine` geeft per eigen groep `faceRecognition`, `createdBy` en de rol. Het menu laadt hem al.

   De foto doet mee als minstens één groep uit de eerste lijst in de tweede de schakelaar aan heeft. Dat is precies de regel van de backend (`onPhoto` toont alleen iets als de caller lid is van een groep van de foto met de schakelaar aan). De groep in de route volstaat niet: een foto in een album van een groep met de schakelaar uit kan ook in een album van een groep met de schakelaar aan staan, en dan geeft `onPhoto` wel gezichten. In Mijn foto's (geen groep in de route) geldt dezelfde regel. Een foto zonder album doet nooit mee. Pas als de foto meedoet, loopt `faces.onPhoto`, en alleen voor de foto in beeld.
2. **Het aantal groepjes kan alleen via `clusters`, en die is zwaar.** `clusters` leest alle publicaties van de groep en per foto alle gezichten. Hij draait opnieuw bij elke wijziging aan een gezicht in de groep, dus tijdens een run steeds weer. Een lichtere telling bestaat niet zonder backend-wijziging. Zie beslispunt C2.
3. **Uitsneden.** Een plek (`box`) is een deel van de breedte en hoogte van de ruwe pixels. *Klein* en *groot* zijn dezelfde ruwe pixels in twee maten, zonder EXIF (WP25). Dezelfde plek geldt dus voor beide.
   - De app neemt *klein* als het gezicht daarin groot genoeg is voor de uitsnede op het scherm, en anders *groot*.
   - Het beeld laadt in zijn geheel, één keer per foto. Twee gezichten van dezelfde foto delen het, uit de cache. De app zet het rechtop met de `exifOrientation` van de foto en toont alleen het stuk rond het gezicht.
   - Echt uitknippen op de server kan niet zonder backend-wijziging.
   - `clusters` geeft per gezicht alleen `photoId` en `box`, niet de stand of `hasFormats`. Per foto in een kaart in beeld is dus een `photos.getById` nodig, of een uitbreiding van `clusters` (beslispunt C3).
4. **"In <groep>" en het raster.**
   - *Filteren:* `photosOf` geeft alleen id's. Welke daarvan in de groep staan, geeft geen lichte read. Je kunt het per album samenstellen (`albums.listByGroup` en dan `albums.listPhotos` per album) of per foto vragen (`albums.listForPhoto` per id). Beide zijn zwaar. Per foto geeft bovendien gaten in het raster tot alles binnen is.
   - *Raster:* het album-raster heeft per tegel de foto-vorm nodig (stand, `hasFormats`, filmpje). Uit id's is dat een `photos.getById` per tegel in beeld. Dat kan, maar het is een read per tegel.
   - Advies in beslispunt C3: een kleine backend-uitbreiding.
5. **Niet verwerkt (`scanned` false) en geen gezichten.**
   - Geen regel "Op deze foto", tenzij er al mensen op staan door een beslissing met de hand. Dan staan die namen er.
   - Geen tekst als "wordt verwerkt": de service op de Macserver kan uit staan (WP43 besluit 2), en dan klopt zo'n tekst dagen niet.
   - De acties blijven. In de bewerkstand staan dan geen kaders; alleen Zonder smoeltje werkt.
   - Een foto met alleen onbekende gezichten krijgt ook geen regel. Het aantal gezichten noemt de app nergens.
6. **De rij in Profiel.**
   - *Plek:* in het blok met Uitnodigingen, direct daaronder, en boven Gemelde foto's (mockup 1). Rechts de stand ("Aan" of "Uit").
   - *Zichtbaar:* als een van je groepen de schakelaar aan heeft, of als je toestemming aan staat.
   - *Toestemming aan, maar geen groep met de schakelaar aan:* de rij blijft, en het scherm toont de schakelaar en de zin. De rij "Foto's waarop ik sta" valt dan weg, want die lijst is leeg. Aan- en uitzetten blijft gewoon kunnen.
   - *Web:* geen rij (beslispunt C7).

### Wat in de draft niet klopt of ontbreekt

- **Mockup 9 toont een filter "Ik sta erop" in Mijn foto's.** Besluit 5 zegt: geen filter. Besluit 5 geldt; de mockup is op dat punt oud.
- **Mockup 4 toont "Dit ben ik…" en "Ik sta hier niet op" tegelijk.** Besluit 2 toont er één, wat past bij de stand. A-invariant 4 legt vast welke.
- **`MEMBER_DECIDED` heeft twee betekenissen.** Een oprichter op een foto waar het lid zelf al over besliste. Maar ook: een gezicht aanwijzen dat al bij een ander lid hoort, automatisch of met de hand, ook als de caller dat lid niet mag zien (WP43 besluit 16b, 18). In dat laatste geval geeft `onPhoto` voor dat gezicht `userId` null. De app kan het dus niet vooraf weten, en de melding mag geen naam noemen (A-invariant 9).
- **Uitzetten als het al uit staat, maakt een wis-rij.** `setConsent({ on: false })` zonder toestemming zet de rij op "wissen". Aanzetten geeft daarna even `CONSENT_WIPING`. De app stuurt dus alleen een echte wijziging (A-invariant 10).
- **Drie handelingen zijn niet terug te draaien:** toestemming uitzetten (alles over jou gaat weg), de schakelaar van de groep uitzetten (de groepjes en de automatische herkenning in die groep vervallen), en "Geen lid" (die gezichten komen niet terug). `design.md` §6 vraagt daarvoor een bevestiging met een rode knop. Dat staat niet in de besluiten. Zie A-invarianten 10 tot 12.
- **`width` en `height` ontbreken bij bijna elke foto op prod** (WP32 B4: gemigreerde foto's en HEIC). De kaders kunnen dus niet op die velden rekenen. Ze rekenen met de maat van het beeld dat geladen is (A-invariant 8).
- **Kleine gezichten.** Op een groepsfoto is een kader vaak kleiner dan 44 pt. Zie A-invariant 8 en de gate.
- **Filmpjes en foto's zonder formaten.** De service verwerkt een filmpje nooit (WP43 invariant 19), en een foto zonder formaten pas als ze er zijn. `assign` zonder gezicht weigert een filmpje niet. Zonder regel in de app komt een filmpje dan in "Foto's met …" terecht. Zie beslispunt C8.
- **De oprichter haalt iemand van een foto af.** WP43 besluit 7 laat dat toe, `unassign` ook, maar besluit 4 noemt alleen "Wie staat erop…". Zie beslispunt C5.
- **Een tik op een foto in "Foto's met …"** is niet beschreven. Het detail van een album en dat van Mijn foto's horen bij hun eigen lijst. Zie beslispunt C6.
- **Na aanzetten herkent de app je nog niet.** Zonder voorbeelden (referenties) herkent de service niemand. Je wordt pas herkend nadat je jezelf een paar keer aanwees, of nadat de oprichter een groepje aan je gaf. Wie aanzet en niets ziet, kan denken dat het stuk is. Dat is iets voor de tekst op het toestemmingsscherm (aan Wouter), en een punt voor de gate.

### A-invarianten

1. **Wanneer een foto meedoet.**
   - Gezichtsopties bij een foto (de regel "Op deze foto", de acties, de kaders) alleen als de foto in een album staat van een groep van de caller met de schakelaar aan (antwoord 1). Dat geldt in elk detail: album, Mijn foto's en "Foto's met …".
   - Zolang dat niet vaststaat, gedraagt de foto zich als "uit": niets verschijnt en verdwijnt dan weer.
   - Bij een filmpje nooit (C8).
   - De opties van de oprichter alleen als de caller oprichter is van zo'n groep. Hij werkt dan met de groep van de route als die meetelt, en anders met de eerste groep van de foto die meetelt.
2. **Per groep (Leden, Bewerk groep).**
   - *De schakelaar:* alleen de oprichter, in beide standen.
   - *"Gezichten indelen":* alleen de oprichter, alleen als de schakelaar aan staat.
   - *De foto's van een lid:* alleen als de schakelaar aan staat.
   - Een admin ziet hetzelfde als een lid.
   - Wordt iemand oprichter of houdt hij ermee op (`transferFounder`), dan volgt het scherm dat meteen.
3. **"Op deze foto".**
   - *Namen:* alleen uit `people` van `onPhoto`. "Jij" voor de caller, vooraan. Dan de anderen met een gezicht, van links naar rechts op de foto zoals je die ziet (rechtop gezet). Dan de mensen zonder smoeltje (zonder kader), op naam. Zonder naam: "Naam onbekend".
   - *Onbekend blijft onbekend:* een gezicht met `userId` null krijgt nooit een naam. De app noemt geen aantal onbekende gezichten.
   - *Geen namen:* dan geen regel.
   - *Plek:* in het infoblok, boven "In album". De regel verandert de maat van het fotogebied niet (WP32 B3).
   - *Tikken:* elke naam is een eigen tikvlak van minstens 44 pt hoog en opent "Foto's met …" van die persoon (bij "Jij": je eigen). Met grote letters lopen de namen door op de volgende regel.
   - *VoiceOver:* de regel leest als "Op deze foto: Jij, …", en elke naam als een link naar de foto's van die persoon.
4. **Acties (G2).**
   - *Oprichter* (A-invariant 1): alleen "Wie staat erop… 🔑" (besluit C4).
   - *Gewoon lid:* alleen "Dit ben ik…", ook als hij al op de foto staat, en ook zonder toestemming. "Ik sta hier niet op" is geen los item meer: dat is de ✕ bij "Jij" in de bewerkstand.
   - Het item staat boven de bestaande acties. Het staat er niet zolang `onPhoto` laadt, en niet op het web.
5. **De bewerkstand "Wie staat erop?" (G2).**
   - *Zonder toestemming* (gewoon lid): eerst de vraag om die aan te zetten, nog geen stand. Wie aanzet, komt terug bij dezelfde foto.
   - *Op de foto zelf:* kaders met een label, in de foto zoals die in het detail staat. Zoomen kan (iOS), en de kaders zoomen mee. Vegen naar een andere foto, Acties en het wisselen van de stand (WP46) doen niets zolang de stand open is.
   - *Labels:* "Jij" bij je eigen gezicht, de naam bij een gezicht van een lid dat je mag zien ("Naam onbekend" zonder naam), "?" bij een gezicht met `userId` null.
   - *Zonder smoeltje* (G3): onder de foto de leden die erop staan zonder kader (in `people`, geen gezicht), als chips: "Jij" vooraan, dan op naam. VoiceOver leest een chip als "<naam> staat erop, maar zonder smoeltje", en "Jij" en "+ Ik" als "Ik sta erop, maar zonder smoeltje" (A-keuze: de zinnen van G3).
   - *Labels en chips* staan alleen in de bewerkstand. Onder een gewone foto blijft "Op deze foto" (A-invariant 3).
6. **De bewerkstand voor een gewoon lid.**
   - *Vrij kader ("?"):* een tik maakt het "Jij" (`assign` met dat gezicht). Stond je al op een ander gezicht, dan verhuis je.
   - *"Jij":* de ✕ haalt je van de hele foto af (`unassign`). Een tik op het label zelf doet niets.
   - *Kader met de naam van een ander lid* (WP43 besluit 18, ongewijzigd, Wouter 2026-11-30): herkenbaar niet te kiezen. Het label is gedimd, zonder ✕, en niet tikbaar. VoiceOver zegt "<naam>, niet te kiezen".
   - *Zonder smoeltje:* "+ Ik" als je niet op de foto staat. De chip "Jij" heeft een ✕, de chips van anderen niet.
   - *Eén handeling* voert uit en sluit de stand. Er is geen Klaar; "Annuleren" sluit zonder iets te doen.
   - *Bekend randgeval:* een "?" kan bij een lid horen dat de caller niet mag zien (WP43 besluit 18, 19). Dat is niet van een vrij kader te onderscheiden, dus de tik geeft `MEMBER_DECIDED` en de melding van A-invariant 9. De stand blijft dan open.
7. **De bewerkstand voor de oprichter.**
   - *Een tik op een kader* (vrij of met een naam) opent **Wie is dit?**, met de uitsnede van dat gezicht erboven.
     - *Bovenaan:* staat er al iemand op dat gezicht, dan die persoon met ✕ (weghalen).
     - *Daaronder:* de leden van zijn groep (`groups.listMembers`), zonder die persoon. Eerst wie vrij te kiezen is ("Jij" vooraan, dan op naam), dan wie al op de foto staat, met "al op deze foto" (kiezen verhuist hem naar dit gezicht), dan wie geen toestemming heeft (niet in `consentingMembers`): grijs, met "geen toestemming", niet te kiezen.
     - Een lid van een andere groep dat op de foto staat, staat niet in de lijst: de oprichter kan alleen leden van zijn groep toewijzen.
   - *Kiezen op een vrij kader:* `assign` met dat gezicht.
   - *Kiezen op een kader met een naam:* eerst die persoon eraf (`unassign`), dan de keuze erop (`assign` met dat gezicht). De backend laat een gezicht van een ander lid niet in één stap overnemen (besluit 18). Zie beslispunt D2 voor een halve uitkomst.
   - *✕ bij een naam* (op een kader of een chip): `unassign`. Dat lid gaat van de hele foto af.
   - *Iemand van buiten zijn groep* (op de foto via een andere groep, zichtbaar in `onPhoto`): de oprichter kan die niet weghalen of vervangen (`requireDecider`: alleen leden van zijn groep). Zo'n kader of chip is voor hem net zo gedimd als bij een gewoon lid: geen ✕, niet tikbaar, "<naam>, niet te kiezen".
   - *"+ Lid" bij Zonder smoeltje:* een lijst met vinkjes en Opslaan. In de lijst staan de leden van de groep die niet op een gezicht staan. Wie nu zonder smoeltje op de foto staat, is aangevinkt. Zonder toestemming: grijs. Opslaan wijst wie erbij kwam toe zonder gezicht, en haalt wie uitgevinkt werd van de foto. Niets veranderd: niets versturen.
   - Na elke keuze terug naar de foto met kaders. **Klaar** rechtsboven sluit de stand. In de kop staat de sleutel (`founderKey`).
   - *Wat de app niet weet:* of het lid een toewijzing zelf deed. `onPhoto` geeft dat niet (A-invariant 15). Een ✕, of een vervanging, bij zo'n lid geeft na de tik `MEMBER_DECIDED`. Zie beslispunt D3.
8. **Kaders.**
   - *Plek:* een kader valt op het gezicht in de foto zoals die getoond wordt. Dat geldt in alle acht standen (ook gespiegeld), na draaien (de plek hangt aan de ruwe pixels, WP43 A1.2), en bij een HEIC (stand leeg, telt als 1).
   - *Maat van het beeld:* de app rekent met de maat van het beeld dat geladen is, niet met `width` en `height` uit de database (die ontbreken bij bijna elke foto op prod).
   - *Wanneer:* kaders verschijnen pas als dat beeld geladen is, en alleen bij een foto met formaten.
   - *Tikvlak:* minstens 44 × 44 pt. Liggen twee vlakken over elkaar, dan telt het gezicht waarvan het midden het dichtst bij de tik ligt.
   - *Live:* veranderen de gezichten tijdens de bewerkstand (een nieuwe run), dan volgen de kaders. Een tik op een gezicht dat net weg is, geeft een melding, en de stand blijft open.
   - *VoiceOver:* de kaders lezen in leesvolgorde, van links naar rechts ("Gezicht 2 van 4").
9. **Meldingen bij een weigering** (`design.md` §6: onder de handeling, met wat je kunt doen). Alleen de code telt, nooit de tekst van de fout.
   - `NO_CONSENT`: naar het toestemmingsscherm.
   - `MEMBER_DECIDED` bij de caller zelf met een gezicht: dit gezicht hoort al bij iemand anders; kies een ander gezicht, of zet jezelf erop zonder smoeltje (G3). Geen naam.
   - `MEMBER_DECIDED` bij de oprichter: het lid (met naam) besliste zelf al over deze foto. Met een gezicht ook: of dit gezicht hoort al bij iemand anders.
   - `CONSENT_WIPING`: je gegevens worden nog gewist; probeer het zo opnieuw.
   - `NOT_ALLOWED`: alleen de oprichter (bijvoorbeeld net overgedragen).
   - `NOT_MEMBER`: het kan niet (meer); de foto is weg, of gezichtsherkenning staat hier niet meer aan.
   - Alles anders: de algemene melding.
10. **Toestemming.**
    - *De schakelaar* volgt `myConsent` live. Een tik stuurt alleen een echte wijziging, en tijdens het bewaren is de schakelaar niet te bedienen.
    - *Uitzetten:* eerst een iOS-dialoog met "Annuleren" en een rode knop "Uitzetten" (wissen is niet terug te draaien). Daarna verdwijnen "Jij" en je eigen lijst meteen.
    - *Aanzetten tijdens het wissen:* een melding onder de schakelaar, en de schakelaar staat weer op Uit.
    - *"Foto's waarop ik sta":* met het aantal uit `photosOf` van de caller, alleen met toestemming en een groep met de schakelaar aan. Een tik opent "Foto's met jou", alleen "Overal".
11. **De schakelaar van de groep (Bewerk groep).**
    - Werkt meteen, los van Bewaar, met de sleutel en de melding eronder.
    - *Uitzetten:* eerst een dialoog met een rode knop. De groepjes en de automatische herkenning in deze groep vervallen; wat met de hand is aangewezen, blijft.
    - *Aanzetten:* de foto's moeten nog door de service. Het duurt dus even voor er iets te zien is.
12. **Gezichten indelen.**
    - *Lezen (G1):* de kaarten komen uit `faces.clusterSummaries`, per pagina, en dan meer bij het doorscrollen. De rij in Leden toont het aantal uit `faces.clusterCount`: het getal, "99+" bij `more`, en geen getal bij 0. `faces.clusters` gebruikt de app niet.
    - *Kaarten:* een kaart per groepje, in de volgorde van de backend (grootste eerst). Per kaart de `samples` van de backend (hooguit drie, met stand en `hasFormats`), rechtop uitgesneden, en `photoCount` ("1 foto", "12 foto's").
    - *Bezig (G4):* tijdens toewijzen of "Geen lid" staat de bezig-toestand op die kaart (`design.md` §6). De andere kaarten blijven bruikbaar.
    - *"Dit is…":* een lid uit `consentingMembers` kiezen (jijzelf als "Jij"). Daarna de uitkomst: "N foto's toegewezen aan …". Is N kleiner dan het aantal foto's van de kaart, dan zegt de melding dat het lid bij de rest zelf al besliste of er al op staat. N = 0: niets toegewezen, en waarom dat kan.
    - *"Geen lid":* eerst een dialoog met een rode knop (die gezichten komen niet terug).
    - De kaart verdwijnt meteen na de handeling. Het herindelen loopt daarna op de achtergrond.
    - *Leeg:* een lege toestand met een kop en een zin.
    - Is de caller geen oprichter meer, of staat de schakelaar uit, dan zegt het scherm dat, met de weg terug.
13. **"Foto's met …".**
    - *Titel:* de naam (bij jezelf: "Foto's met jou").
    - *Filter:* "In <groep>" en "Overal", als er een groep is waar je vandaan komt met de schakelaar aan. Anders alleen "Overal", zonder balk.
    - *Volgorde:* zoals de backend, nieuwste eerst.
    - *Leeg:* "Nog geen foto's met …", zonder reden. De app zegt niet of iemand toestemming gaf.
14. **Live en zuinig** (design §7). Elke gezichts-read loopt in het scherm dat hem toont, via `useLiveQuery`, en alleen voor de foto in beeld, niet voor de buren in de lijst. Geen gezichts-read in de tabbalk, een kop of een `_layout`. Op het web geen enkele (C7).
15. **Niets extra's.** Geen score, geen kenmerken, niet hoe of door wie iets is toegewezen. De backend geeft het niet, en de app vraagt er niet naar.
16. **Android gelijk aan iOS.**
    - Menu's via `ActionMenu` (WP42).
    - Bevestigingen sluiten met terug of ernaast tikken, als Annuleren.
    - De schakelaars zijn die van het systeem.
    - Grote letters: namen, kaarten en de stap lopen door, en er valt niets weg.

### Beslispunten voor regie en Wouter

- **C1. Een tik op een lid in Leden.** Nu opent de tik het menu van een admin (rol, oprichter, uit de groep halen; WP28b), of doet hij niets.
  - (a) In een groep met de schakelaar aan opent de tik "Foto's met …". De admin-acties staan dan onder "Acties" in de kop van dat scherm. In een groep met de schakelaar uit blijft alles zoals nu.
  - (b) Het menu blijft, met bovenaan "Foto's met …". Een lid zonder admin-acties krijgt dan een menu met één regel.

  Advies: **(a)**. Geen backend nodig.
- **C2. Het aantal groepjes op de rij "Gezichten indelen"** (besluit 4).
  - (a) Het aantal uit `clusters`, live zolang Leden in beeld is. Dat leest elke keer alle gezichten van de groep, ook tijdens een run.
  - (b) De rij zonder aantal; het aantal staat op het scherm zelf.
  - (c) Een lichte telling in de backend (eigen WP).

  Advies: **(b)** nu, en (c) als Wouter het getal op de rij wil.
- **C3. Backend voor "In <groep>", het raster en de uitsneden.** Zonder backend: per album alle foto's laden om de groep te filteren, een `photos.getById` per tegel, en een per uitsnede.

  Advies: een klein backend-WP vóór B (eigen branch):
  - `photosOf` met een optionele groep, met de foto-vorm per foto in plaats van alleen het id;
  - `clusters` met de stand en `hasFormats` per gezicht.

  Wil regie geen backend-WP, dan levert WP50 eerst alleen "Overal", en de uitsneden met een read per foto.
- **C4. De sleutel in Acties.** Het actieblad van iOS en het menu van Android kunnen geen icoon tonen.
  - (a) "Wie staat erop…" zonder sleutel in het menu; de sleutel staat in de kop van de stap.
  - (b) De tekst "Wie staat erop… (oprichter)".

  Advies: **(a)**. Geen backend nodig.
- **C5. De oprichter haalt iemand eraf.** Mag volgens WP43 besluit 7, en `unassign` kan het.

  Advies: ja, binnen "Wie staat erop…". Kiest de oprichter een lid dat al op de foto staat, dan kan hij ook "… staat er niet op" kiezen. Geen backend nodig.
- **C6. Een tik op een foto in "Foto's met …".**
  - (a) Een detail dat door die lijst veegt. Acties: Delen en de gezichtsacties; de rest hoort in het album.
  - (b) Het detail opent zonder vegen.

  Advies: **(a)**. Zonder C3 is dat een read per foto.
- **C7. Het web.** Advies: helemaal weg, ook "Op deze foto" en de rij in Profiel. De webapp is een terugval, heeft geen menu's (WP35), en elk extra scherm met namen is een extra plek om te bewaken.
- **C8. Filmpjes.** Advies: geen gezichtsopties bij een filmpje, ook niet "Dit ben ik…" zonder gezicht. De service kijkt er nooit naar (WP43 invariant 19), dus het zou alleen met de hand werken, en dan ongemerkt in "Foto's met …" verschijnen.

### Besluiten na A (Wouter, 2026-11-29)

- **C1, C2, C5, C6, C8:** volgens het advies van A.
- **C3:** eerst een klein backend-WP in een eigen branch (**WP51**, via de sessie van WP43): `photosOf` met een optionele groep en de foto-vorm per foto, `clusters` met de stand en `hasFormats` per gezicht. B van WP50 begint pas na de merge van WP51.
- **C4:** de sleutel als emoji in het menu: "Wie staat erop… 🔑". Dat die er anders uitziet dan de gele sleutel elders, is goed (Wouter). In de kop van de stap de gewone sleutel (`founderKey`).
- **C7:** niets van gezichtsherkenning in de webapp, ook niet "Op deze foto" of de rij in Profiel. Misschien later in een bredere ronde voor de webapp.
- **Mockup:** scherm 4 (beide menu-items tegelijk) en scherm 9 (filter in Mijn foto's) gelden niet; A4 en besluit 5 gaan voor.
- Het toestemmingsscherm zegt dat de app je pas herkent nadat je jezelf een paar keer aanwees (gate-punt).

### Testcontract (A)

> Namen en vormen zijn A-keuzes; het hoe is aan B. Alles puur, zonder React of native modules, in **`app/src/lib/faces.ts`**. Id's zijn gewone strings, zoals in `lib/photoActions.ts`.

- `facesOn({ photoGroups, myGroups })`: doet deze foto mee (A1). `photoGroups` is de lijst van `albums.listForPhoto` (alleen `groupId` telt), `myGroups` die van `groups.listMine` (`_id`, `faceRecognition`, `createdBy`). Een van beide nog niet geladen: `false`.
- `founderFaceGroup({ me, routeGroupId, photoGroups, myGroups })`: de groep voor de opties van de oprichter, of `null` (A1).
- `faceMenuItems({ on, me, people, founderGroupId, isVideo })`: de gezichtsacties: `["whoIsOn"]` voor de oprichter, anders `["thisIsMe"]`. `people` nog niet geladen: geen acties (A4). `faceMenuLabel(item)` geeft de tekst ("Wie staat erop… 🔑", "Dit ben ik…").
- `editMode(role)`: met `role` `"founder"` of `"member"`. Geeft `{ done, closeAfterAction, key }`: Klaar, of één handeling de stand sluit, en of de sleutel in de kop staat (A6, A7).
- `editFaces({ role, me, faces, people, members, exifOrientation })`: per gezicht, in leesvolgorde, `{ faceId, label, remove, tap, dimmed, a11y }`. `tap` is `"whoIsThis"`, `"assignMe"` of `null`. `members` zijn de id's van de leden van de groep van de oprichter (A5–A7).
- `whoIsThis({ me, faceUserId, members, consenting, people, faces })`: de lijst Wie is dit?: `{ current, rows }`. `current` is de persoon op dat gezicht (of `null`); `rows` zijn `{ userId, label, note, enabled }` met `note` "al op deze foto", "geen toestemming" of `null` (A7).
- `chooseWho({ faceId, current, chosen })`: de aanroepen in volgorde, `{ call: "unassign" | "assign", userId, faceId? }`. `chosen` `null` is de ✕ (A7).
- `noFaceRow({ role, me, people, faces, members })`: `{ chips, add }`, met per chip `{ userId, label, remove }` en `add` "+ Lid", "+ Ik" of `null` (A5–A7).
- `noFaceChoices({ me, members, consenting, people, faces })`: de lijst achter "+ Lid": `{ userId, label, checked, enabled, note }` (A7).
- `noFaceSave(before, after)`: `{ assign, unassign }`: de verschillen tussen de vinkjes vóór en na (A7).
- `noFaceText(name)`: de zin van G3, met `null` voor jezelf.
- `clusterCountText({ count, more })`: het getal op de rij in Leden, "99+", of `null` bij 0 (A12, G1).
- `groupFaceView({ me, group })`: `{ faceSwitch, sortFaces, memberPhotos }` voor Leden en Bewerk groep (A2).
- `consentRow({ myGroups, consent })`: `{ visible, value }`, met `value` "Aan", "Uit" of `null` zolang `myConsent` laadt (antwoord 6).
- `displayedBox(box, exifOrientation)`: de plek in de rechtop gezette foto, ook als deel van 0 tot 1 (A8).
- `faceFrame(box, { exifOrientation, image, frame })`: het kader in punten, als de rechtop gezette foto passend in `frame` staat. `image` is de maat in ruwe pixels van het geladen beeld (A8).
- `faceCrop(box, { exifOrientation, image, size })`: waar de rechtop gezette foto staat in een vierkante uitsnede van `size` punten. Het gezicht staat in het midden, helemaal in beeld, en vult minstens de helft (antwoord 3).
- `cropFormat(box, pixels)`: `"klein"` of `"groot"`, vóór het laden (de maat van het beeld is dan nog niet bekend). *Klein* als de grootste zijde van het gezicht in *klein* (langste zijde 512, WP25) minstens `pixels` pixels is (antwoord 3).
- `peopleLine({ me, people, faces, exifOrientation })`: de namen van "Op deze foto" in volgorde, als `{ userId, label }` (A3).
- `faceRefusal(error, { action, by, withFace, name })`: `{ title, message, toConsent }` (A9).
- **Bronscan:** de app-code buiten `src/lib` roept elke publieke functie van WP43 §A8 aan die dit WP gebruikt, en de functies hierboven die een scherm nodig heeft. Een gezichts-read staat niet in `src/navigation` of een `_layout`.

### Tests per invariant

| Inv. | Test | Niet getest, omdat … |
|---|---|---|
| A1 | `app/tests/faces.test.ts` (`facesOn`, `founderFaceGroup`, `faceMenuItems` met `isVideo`) | het laden zonder flits: gate |
| A2 | `faces.test.ts` (`groupFaceView`) | live na `transferFounder`: gate |
| A3 | `faces.test.ts` (`peopleLine`) | tikvlak, plek, voorlezen, WP32 B3: audit en gate |
| A4 | `faces.test.ts` (`faceMenuItems`, `faceMenuLabel`) | web: bronscan van WP35 dekt het menu al |
| A5–A7 | `faces.test.ts` (`editMode`, `editFaces`, `whoIsThis`, `chooseWho`, `noFaceRow`, `noFaceChoices`, `noFaceSave`, `noFaceText`) | zoomen met kaders, vegen uit, de uitsnede, terug na aanzetten, de melding na een weigering: gate |
| A8 | `faces.test.ts` (`displayedBox` per stand, `faceFrame`) | maat van het geladen beeld, tikvlak 44 pt, overlap: audit en gate |
| A9 | `faces.test.ts` (`faceRefusal`) | waar de melding staat: gate |
| A10–A11 | | dialogen, schakelaars, één wijziging per tik: audit en gate |
| A12 | `faces.test.ts` (`clusterCountText`, `faceCrop`, `cropFormat`); `facesWiring.test.ts` (`clusterSummaries`, `clusterCount`, geen `clusters`) | doorscrollen, bezig per kaart (G4): gate |
| A13 | | filter en raster hangen af van C3: gate |
| A14 | `app/tests/facesWiring.test.ts` (bronscan); `liveQueryAccess.test.ts` (bestaat) | alleen de foto in beeld: audit |
| A15 | | de backend geeft het niet (WP43 A8) |
| A16 | | gate op de Android-emulator |
| antw. 6 | `faces.test.ts` (`consentRow`) | |

### Gate-checks (aanvulling)

- Een groepsfoto met kleine gezichten: elk gezicht is te kiezen, ook met grote letters.
- Kaders op een foto die met Draaien of spiegelen (WP8) is gedraaid en gespiegeld, en op een HEIC van de iPhone.
- Een foto in twee groepen, de ene met de schakelaar aan en de andere uit: vanuit beide albums dezelfde opties.
- Aanzetten zonder voorbeelden: wat ziet het lid, en is dat duidelijk?
- Toestemming uit en meteen weer aan: de melding, en daarna lukt het.
- Uitzetten van de schakelaar in de groep terwijl een ander lid de stap "Dit ben ik…" open heeft.

## Besluiten na de gate (Wouter, 2026-11-30)

Uit de gate met dev-builds 104–106. Mockup: [`WP50-mockup-koppelen.html`](./WP50-mockup-koppelen.html) (namen verzonnen).

- **G1. Groepjes snel laden (WP53).** Gezichten indelen gebruikt `faces.clusterSummaries({ groupId, paginationOpts })` (gepagineerd, grootste eerst, per groepje `photoCount` en hooguit 3 `samples`) en de rij in Leden `faces.clusterCount({ groupId })` (`{ count, more }`, toon "99+"). `assignCluster`/`markNotMember` laten de kaart meteen verdwijnen; het herindelen loopt op de achtergrond. De oude `faces.clusters` gebruikt de app niet meer.
- **G2. Eén bewerkstand "Wie staat erop?" in plaats van losse menu-items.**
  - Op de foto zelf (geen blad met een kopie), kaders met labels: een naam met ✕ bij een gezicht met een lid, "?" bij een vrij gezicht. Zoomen kan (iOS), de kaders zoomen mee. Andere bediening op de pagina is weg zolang de stand open is.
  - Onder de foto de rij **Zonder smoeltje**: leden die erop staan zonder kader, als chips met ✕, en een knop om toe te voegen.
  - **Oprichter** (Acties → "Wie staat erop… 🔑"): tik op een kader (vrij of met naam) → de lijst **Wie is dit?** met de uitsnede erboven; bovenaan, als er al iemand op dat gezicht staat, die persoon met ✕ (weghalen), daaronder de rest (kiezen = vervangen/toewijzen). Leden die al op de foto staan "al op deze foto", zonder toestemming grijs. **+ Lid** bij Zonder smoeltje: meerkeuze met vinkjes en **Opslaan**. Na elke keuze terug naar de foto met kaders; **Klaar** rechtsboven sluit.
  - **Gewoon lid** (Acties → "Dit ben ik…"): dezelfde stand, labels van anderen zichtbaar maar alleen te wijzigen volgens de backendregels; een tik op een vrij kader maakt het "Jij", ✕ bij "Jij" haalt het weg, **+ Ik** bij Zonder smoeltje. **Geen Klaar**: één handeling voert uit en sluit de stand. "Ik sta hier niet op" als los menu-item vervalt (✕ in de stand).
  - Labels alleen in de bewerkstand; onder een gewone foto blijft "Op deze foto".
- **G3. Tekst:** "Ik sta erop, maar zonder smoeltje" / "<naam> staat erop, maar zonder smoeltje" (zonder-smoeltje = op de foto, maar zonder kader, bv. van achteren).
- **G4. Bezig-toestand** per kaart bij toewijzen en "Geen lid" (design §6), andere kaarten bruikbaar.
- **G5. Zoomen op Android** komt later, in een aparte Android-ronde.
- **Besluit 18 blijft (Wouter, 2026-11-30):** een gewoon lid kan een gezicht dat bij een ander lid staat niet overnemen; de app volgt de backend.

### A na de gate (2026-11-30)

> A heeft A-invarianten 4 tot 7, 9 en 12, het testcontract en de tests aangepast aan G1 tot G4. Weg: `faceChoices` (de stap met een doel bestaat niet meer), `clusterCard` (de backend geeft `photoCount` en `samples`), en het item "notOnIt". Mockup [`WP50-mockup-koppelen.html`](./WP50-mockup-koppelen.html) wijkt op twee punten af van de tekst van G2. A volgt de tekst (D1).

**Beslispunten**

- **D1. Mockup en tekst van G2 verschillen.** Twee verschillen:
  - Scherm 3 toont bij een tik op een naam een klein menu ("Iemand anders", "Bas staat er niet op"). G2 zegt: de lijst Wie is dit?, met die persoon bovenaan met ✕.
  - Scherm 5 (gewoon lid) heeft Klaar. G2 zegt: geen Klaar.

  A volgt de tekst. Advies: zo laten; de mockup bijwerken is niet nodig.
- **D2. Vervangen is twee stappen.** Een gezicht met Bas aan Eva geven kan niet in één mutation (besluit 18): eerst `unassign` Bas, dan `assign` Eva.
  - *Weigert de eerste stap* (Bas besliste zelf): er verandert niets.
  - *Weigert de tweede stap* (Eva zei zelf "ik sta er niet op"): Bas is eraf en Eva staat er niet op.
  - (a) Zo laten, met een melding die beide zegt ("Bas is eraf gehaald; Eva toewijzen lukte niet: …").
  - (b) Een backend-mutation "vervang" die het in één transactie doet (eigen WP).

  Advies: **(a)**. Het komt zelden voor, en de oprichter ziet meteen wat er staat.
- **D3. Een vlag per gezicht "door het lid zelf".** Met zo'n vlag in `onPhoto` (per gezicht en per persoon zonder smoeltje) kan de app een ✕ of vervangen bij die leden vooraf uitzetten voor de oprichter. Nu krijgt hij de melding pas na de tik. Wat de vlag laat zien, kan de oprichter nu al afleiden (WP43 besluit 17, 19). Het is dus geen nieuw privacyrisico, maar het is wel een backend-WP.

  Advies: **nog niet**. Eerst de gate met de melding. Botst de oprichter er vaak op, dan een kleine backend-WP. De vlag helpt niet bij D2 (Eva's beslissing gaat over de foto, niet over een gezicht).
- **D4. "+ Lid" opslaan met meer leden** kan per lid weigeren (`MEMBER_DECIDED` als het lid zelf zei dat hij er niet op staat, `NO_CONSENT` niet, want grijs). Advies: één melding met de namen die niet lukten. De rest blijft bewaard. Geen backend.
- **Randgeval, geen besluit nodig:** een "?" kan bij een verborgen lid horen. Voor de oprichter en voor een gewoon lid geeft de tik dan `MEMBER_DECIDED` (A-invariant 6).

## Gate-uitslag (2026-11-30)

✅ Gate op de iPhone met dev-builds 104 tot 112, tegen dev. Negen fix-cycli: 1 na de audit, 2 en 3 na de eerste gate, 4 tot 9 na de besluiten G1 tot G5 en de builds daarna.

- Voor de schermen kwamen er drie backend-WP's bij: WP51 (reads), WP53 (samenvatting van de groepjes) en WP54 ("al op x/y" in Wie is dit?).
- Bewerk groep en Bewerk album zijn een potlood naast de titel (`EditableTitle`), op het midden van de eerste titelregel.
- Kaders en labels hebben schermmaat: bij zoomen een dunne lijn en een rond "?"-bolletje.
- **Niet in deze gate:** Android (zoom in de bewerkstand, G5) volgt in een aparte Android-ronde.
