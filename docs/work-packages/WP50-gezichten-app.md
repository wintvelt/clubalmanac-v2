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
