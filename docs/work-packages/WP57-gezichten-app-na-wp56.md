# WP57: Gezichten in de app na WP56

> Draft van regie, 2026-12-01. Akkoord Wouter 2026-12-01 ("Start WP57"). App-WP (lichte variant, zie `docs/conventions/work-package-specs.md` §App-WP's), A→B→audit. Geen backend: WP56 staat op prod (gate gehaald 2026-12-01). A vult onderaan aan.

## Productdoel

Bij "Foto's van …" ziet een lid alle foto's van dat lid, niet alleen de nieuwste 100. Wie op Acties tikt bij een foto, ziet meteen de gezichtsactie ("Dit ben ik…" of "Wie staat erop… 🔑") als die bij de foto hoort. Hij hoeft nooit een tweede keer te tikken.

## Aanleiding

- **"Foto's van …":** WP56 maakte `faces.photosOfPage` (eigen cursor, hooguit 100 per pagina). `faces.photosOf` geeft alleen nog de nieuwste 100, voor app 2.0.4 (WP56 besluit 1). De app gebruikt `photosOf` op drie plekken:
  - het raster van "Foto's van …" (`FaceScreens.tsx`, `PersonPhotosContent`);
  - het detail daarachter, swipen door die foto's (`PhotoDetailScreen.tsx`, `PersonDetailContent`);
  - het aantal bij "Foto's waarop ik sta" (`FaceScreens.tsx`, `MyPhotosRow`).
- **Acties:** de app verbergt de gezichtsactie zolang `faces.onPhoto` laadt (`faceMenuItems` in `app/src/lib/faces.ts`, "niet zolang `onPhoto` laadt"). Wie snel op Acties tikt, krijgt dan alleen Annuleren en Delen, naast elkaar. Bij de tweede tik staat "Wie staat erop…" er wel. Wouter ziet dit vaak.

## Invarianten

1. **Alle foto's.** Het raster van "Foto's van …" (met en zonder groep) laadt via `photosOfPage` stap voor stap verder tot alles er is. De volgorde en de filter blijven zoals in WP51 §A2. Een pagina kan korter zijn dan gevraagd terwijl hij nog niet klaar is (`isDone` false); de app laadt dan door.
2. **Swipen loopt door.** In het detail daarachter swipe je door dezelfde lijst als het raster, ook voorbij de eerste 100. Bij het einde van wat geladen is, laadt de app verder. De foto waarop je tikte blijft de foto die je ziet.
3. **Het aantal klopt.** "Foto's waarop ik sta" toont nooit een aantal dat te laag is. Regie-voorstel: het exacte aantal als alles op één pagina past, anders "100+". A mag iets anders voorstellen, met onderbouwing (er is geen tel-query, en een nieuwe hoort in een backend-WP).
4. **Acties wacht.** Wie op Acties tikt voordat `onPhoto` binnen is, krijgt nooit een menu zonder de gezichtsactie die er na het laden wél in zou staan. Bij een filmpje of een foto die niet meedoet blijft het menu zoals nu.
5. **Geen backend.** Niets in `convex/`. `photosOf` blijft bestaan voor app 2.0.4; de app zelf roept hem niet meer aan.

## Te kiezen door A (met onderbouwing)

- **De vorm van het laden (invariant 1 en 2).** Bijvoorbeeld één live query die groeit, zoals `useMyPhotos` in `MyPhotosScreen.tsx`, gedeeld door raster en detail. Of `usePaginatedQuery` van Convex: die werkt niet met de eigen cursor van `photosOfPage` als die niet de vorm van Convex volgt; A kijkt na.
- **Hoe Acties wacht (invariant 4).** Bijvoorbeeld de knop pas tonen of activeren als `onPhoto` binnen is, of het menu openen zodra hij binnen is. Voorkeur van regie: wat het snelst voelt en nooit een half menu toont.
- **Een detail geopend op een foto die nog niet geladen is** (bijvoorbeeld na een lijst die verschoof). Wat de app dan doet.

## Scope

- **In scope:** `FaceScreens.tsx` (raster en aantal), `PhotoDetailScreen.tsx` (detail van "Foto's van …"), `FaceParts.tsx` en `app/src/lib/faces.ts` (Acties), tests voor de pure logica (aantal, wachten bij Acties, laden tot klaar), `app/tests/facesWiring.test.ts` waar die `photosOf` pint.
- **Bewust niet:** de backend; andere schermen; nieuwe functies; het menu van een groepje of lid.

## Risico-assessment

- **correctheid:** medium. Een lijst die groeit tijdens het swipen kan de huidige foto laten verspringen. A pint dat vast.
- **multi-user/concurrency:** laag. Een nieuwe toewijzing tijdens het kijken verandert de lijst live, zoals nu.
- **data/schema-evolutie:** geen.
- **security/privacy:** laag. De backend bepaalt wat je ziet (WP51 invariant 4).
- **app-compatibiliteit:** laag. Na deze app-versie mag `photosOf` later weg (aparte backend-WP, als 2.0.4 niet meer in gebruik is).
- **ops-runbook-impact:** geen.

## Gate

1. **Simulator (regie):** met de dev-backend "Foto's van …" bij een lid met meer dan 100 foto's: het raster laadt door, swipen in het detail gaat voorbij 100. Acties direct na het openen van een foto toont de gezichtsactie.
2. **TestFlight (Wouter):** op prod bij een lid met veel foto's, en Acties direct na het openen van een foto, een paar keer achter elkaar.

## Cross-refs

- WP56 §A2.4 (`photosOfPage`), besluit 1 (100 in app 2.0.4).
- WP51 §A2 (`photosOf`, volgorde en filter).
- WP50 en G2 in `app/src/lib/faces.ts` (de gezichtsactie onder Acties).
- WP17c (`useMyPhotos`, het groeiende laden in Mijn foto's).

---

## Besluiten na A (regie)

- **Besluit 1 (regie, 2026-12-01, D1):** Acties wacht in alle drie de detailschermen: album (`DetailContent` in `PhotoDetailScreen.tsx`), Mijn foto's (`MyPhotoDetailScreen.tsx`) en "Foto's van …". Centraal in `FaceParts.tsx`; de scope groeit met `MyPhotoDetailScreen.tsx`. Reden: Wouter zag het halve menu juist in het album.
- **Besluit 2 (regie, 2026-12-01, na de audit):** fix-cyclus 1 neemt S1 (het detail en het raster laden per stap één pagina, niet twee), N1 (een keten die niet verder kan telt als klaar: in A1 en getest), N2 (een fout in de probe herstelt bij een andere foto) en N3 (doc-comment van `faceMenuItems`). N4 gaat regie na bij de gate.

## Spec-criticus aanvullingen (A vult in)

> A, 2026-12-01. Geen pariteit met de oude app: v1 had geen gezichtsherkenning.

### Wat in de draft ontbreekt

1. **`usePaginatedQuery` kan niet.** De bronscan van WP15a (`app/tests/liveQueryAccess.test.ts`) laat buiten `src/data/useLiveQuery.ts` geen live hook van Convex toe, en `usePaginatedQuery` staat niet op de lijst. Hij pauzeert ook niet buiten beeld of op de achtergrond. De opmerking in WP56 §A2.4 ("`usePaginatedQuery` werkt met deze vorm") vervalt dus.
2. **Er ontbreekt ook een foto, niet alleen een dubbele.** `photosOfPage` kent geen `endCursor`. Pagina's met een vaste begincursor (zoals `usePaginatedQuery` ze maakt) laten bij een nieuwe toewijzing bovenaan de laatste foto van elke pagina vallen. Die foto komt pas terug als het scherm opnieuw laadt, en in het detail springt de foto in beeld naar een andere. Daarom A1 en A2.
3. **Het detail toont nu de verkeerde foto** als de getikte foto niet in de eerste 100 staat. De index wordt dan 0, en `nextAfterRemoval` kiest de eerste foto van de lijst. Daarom A4.
4. **Een half menu heeft twee oorzaken.** De gezichtsactie ontbreekt zolang `onPhoto` laadt. "Dit ben ik…" ontbreekt ook zolang `myConsent` laadt (het filter in `useFaceActions`). Invariant 4 geldt voor beide.
5. **"Doet niet mee" moet ook eerst bekend zijn.** Ook bij een foto die niet meedoet staat dat pas vast na `albums.listForPhoto` en `groups.listMine`. Er is één uitzondering: heeft geen eigen groep de schakelaar aan, dan staat het meteen vast. Op prod geldt dat voor de meeste leden, en voor hen wacht Acties dus nooit.
6. **Acties zit in drie detailschermen**, niet alleen in dat van "Foto's van …": het album (`DetailContent` in `PhotoDetailScreen.tsx`), Mijn foto's (`MyPhotoDetailScreen.tsx`) en "Foto's van …". Zie beslispunt D1.
7. **Een korte pagina die niet klaar is**, komt met de huidige backend niet voor: een pagina is vol, of de laatste. De app vangt hem toch op (invariant 1), want dat is het contract.

### Keuzes van A

**Het laden (invariant 1 en 2).** Elke pagina is een eigen `useLiveQuery` op `photosOfPage`, bijvoorbeeld in een klein onzichtbaar component per pagina dat zijn antwoord meldt (zoals `PhotoFacesProbe`). Pagina k+1 begint bij de cursor waar pagina k *nu* eindigt. Verschuift pagina k, dan schuift pagina k+1 mee. De app toont pas een nieuwe lijst als elke pagina een antwoord heeft op zijn huidige cursor. Tot dan blijft de vorige lijst staan. Convex werkt alle abonnementen tegelijk bij, dus op dat moment sluiten de pagina's precies op elkaar aan.
- Het raster en het detail hebben elk hun eigen keten. Een gedeelde lijst lukt niet: het raster pauzeert zodra het detail erboven staat (`useLiveQuery` volgt de focus).
- Een stap is 100 foto's, het maximum van de backend.
- Kosten: elke pagina leest alle kandidaten van het lid. Bij n pagina's lees je bij elke wijziging dus n keer alle kandidaten. Bij 16 leden en hooguit honderden foto's per lid is dat geen probleem.

**Acties (invariant 4).** De knop blijft staan en reageert altijd.
- Staat de gezichtsactie al vast, dan opent het menu meteen.
- Staat ze nog niet vast, dan opent het menu één keer, zodra ze vaststaat. Er is nooit een tweede tik nodig. Merkbaar wachten (richtwaarde: langer dan een halve seconde) toont "bezig" in de knop (design.md §6).
- Verbergen of uitschakelen tot alles geladen is, valt af. Een uitgeschakelde knop vraagt een tweede tik, en een knop die verschijnt laat de kop bij elke veeg verspringen.
- Het wachten wordt korter als de reads die niet van de foto afhangen (`groups.listMine`, `myConsent`) niet per foto opnieuw starten.

**Een detail op een foto die nog niet geladen is.** Het detail laadt door tot die foto er is. Tot dan staat er "laden", nooit een andere foto. Is alles geladen en staat de foto er niet meer in, dan gaat het detail terug naar het raster. Dat raster toont dan zelf al de bijgewerkte lijst. Een andere foto laten zien dan waarop je tikte, lijkt op een fout.

**Het aantal (invariant 3).** Het voorstel van regie, met één nuance. Het aantal komt uit dezelfde keten, met een doel van 100 foto's: het exacte aantal als de lijst klaar is, anders het geladen aantal met "+". Met de huidige backend is dat "100+". Komt er ooit een korte pagina, dan wordt het bijvoorbeeld "137+", en ook dat is nooit te laag.

### A-invarianten

- **A1 De keten.** De eerste pagina begint bij het begin. Elke volgende begint bij de huidige `continueCursor` van de pagina ervoor. Na een pagina die klaar is (`isDone`), komt geen pagina meer, ook niet een die al geladen was. Een lege cursor, of een cursor die al eerder in de keten staat, geeft geen nieuwe pagina. De keten kan dan niet verder, en de lijst telt als klaar (anders vraagt het raster eindeloos om meer).
- **A2 De lijst.** Elke foto staat één keer in de lijst (op foto-id, de eerste plek telt), in de volgorde van de backend. De app sorteert niet zelf. Een nieuwe lijst komt er pas als elke pagina in de keten een antwoord heeft op zijn huidige cursor. Tot dan blijft de vorige lijst staan, of "laden" als er nog geen lijst is.
- **A3 Verder laden.** Er komt een pagina bij zolang de lijst korter is dan het doel en niet klaar is. Dat gebeurt dus ook vanzelf na een korte pagina die niet klaar is. Een pagina die al geladen is, blijft in de keten, ook als de pagina's ervoor samen het doel al halen. Zo krimpt de lijst niet onder je vinger. Het raster verhoogt het doel aan het eind van de lijst. Het detail doet dat voordat de laatste geladen foto in beeld komt. Een volgende stap komt pas als de huidige binnen is.
- **A4 De foto in het detail.**
  1. Staat de foto in de lijst, dan blijft hij in beeld, ook als de lijst achteraan groeit of er vooraan een foto bij komt.
  2. Stond de foto in de vorige lijst en nu niet meer (bijvoorbeeld "Ik sta hier niet op" via de ✕), dan komt in deze volgorde in beeld:
     - de eerste foto die erna kwam en er nog is;
     - anders de foto die nu direct na de laatste overgebleven voorganger staat (het begin als er geen voorganger is);
     - anders de laatste foto die er nog is ervóór.
     Is de lijst leeg, dan laadt het detail door als hij niet klaar is, en gaat het anders terug.
  3. Stond de foto nog nooit in de lijst, dan laadt het detail door zolang de lijst niet klaar is, en gaat het terug als hij wel klaar is.
- **A5 Het aantal.** Bij "Foto's waarop ik sta" staat niets zolang er nog geen lijst is. Daarna het exacte aantal als de lijst klaar is, anders het aantal met "+".
- **A6 Vast of niet.** De gezichtsactie onder Acties staat vast:
  - meteen bij een filmpje, op het web, en als geen eigen groep de schakelaar aan heeft;
  - anders na `albums.listForPhoto` en `groups.listMine`;
  - bij een foto die meedoet daarna pas na `onPhoto`, en voor een gewoon lid ook na `myConsent`. De oprichter heeft `myConsent` niet nodig.

  Lukt het laden niet (de foutgrens van de probe), dan telt dat als "geen gezichtsactie". Anders wacht het menu eeuwig.
- **A7 Wachten op Acties.** Een tik terwijl de gezichtsactie nog niet vaststaat, opent nog geen menu. Zodra ze vaststaat, opent het menu één keer, met de gezichtsactie als die erbij hoort. Een tweede tik tijdens het wachten geeft geen tweede menu. Komt er een andere foto in beeld, verlaat je het scherm of gaat de app naar de achtergrond, dan vervalt het wachten: er gaat later niet zomaar een menu open. Heeft de foto zonder gezichtsactie geen acties, dan staat de knop er pas als de gezichtsactie vaststaat. Er komt dan nooit een half menu.
- **A8 Geen `photosOf` meer.** De app roept `faces.photosOf` nergens meer aan (invariant 5).

### Beslispunten

- **D1 De scope van invariant 4.** Acties wacht in alle drie de detailschermen. Mijn foto's (`MyPhotoDetailScreen.tsx`) en het albumdetail staan niet in de scope van de draft. Advies: los het centraal op in `FaceParts.tsx`, zodat de drie schermen het alleen aanroepen (een paar regels per scherm). Anders blijft het halve menu in het album, en daar zag Wouter het juist.

### Testcontract (A)

> Namen en vormen zijn A-keuzes, het hoe is aan B. Alles is puur en staat in **`app/src/lib/faces.ts`**.

- `photosOfPages({ pages, limit })` geeft `{ cursors, list }` (A1 tot A3).
  - `pages[k]` is het laatste antwoord voor pagina k met de cursor waarvoor het kwam (`{ cursor, value: { page, isDone, continueCursor } }`), of `undefined`.
  - `cursors` zijn de pagina's die nu een abonnement horen te hebben: `cursors[0]` is `null`.
  - `list` is `{ items, isDone }`, of `null` zolang een pagina nog geen antwoord heeft op zijn huidige cursor.
  - Een item heeft minstens `photo._id`.
- `photosOfCountText(list)` geeft de tekst bij "Foto's waarop ik sta", of `null` zonder lijst (A5).
- `personDetailStep({ ids, previous, isDone, current })` geeft `{ kind: "show", photoId }`, `{ kind: "more" }` (doorladen, laden tonen) of `{ kind: "back" }` (A4). `previous` zijn de id's van de vorige lijst, of `null`.
- `faceMenuNow({ isVideo, readOnly, me, routeGroupId, photoGroups, myGroups, people, consent })` geeft de gezichtsacties (`FaceMenuItem[]`), of `null` zolang die niet vaststaan (A6). Elke read is `undefined` zolang hij laadt of niet gevraagd is.
- `actionsMenu({ waiting, tap, photoId, items, inView })` geeft `{ waiting, open }` (A7).
  - Roep hem aan bij een tik (`tap: true`) en bij elke nieuwe stand (`tap: false`).
  - `waiting` is de foto waarop gewacht wordt, of `null`.
  - `open` is `null` (geen menu), of de gezichtsacties waarmee het menu nu opengaat (ook `[]`).
- **Bronscan** (`app/tests/facesWiring.test.ts`): `api.faces.photosOfPage` erin, `api.faces.photosOf` nergens in de app (A8). `faceMenuNow` vervangt `faceMenuItems` in de lijst, en `photosOfPages`, `photosOfCountText`, `personDetailStep` en `actionsMenu` komen erbij.

### Tests per invariant

| Inv. | Test | Niet getest, omdat … |
|---|---|---|
| A1–A3 | `app/tests/personPhotos.test.ts` (`photosOfPages`) | wanneer "het eind" in beeld is: gate |
| A4 | `app/tests/personPhotos.test.ts` (`personDetailStep`) | dat "laden" in beeld staat en de FlatList meescrollt: gate |
| A5 | `app/tests/personPhotos.test.ts` (`photosOfCountText`) | — |
| A6, A7 | `app/tests/faceMenuWait.test.ts` | "bezig" in de knop en het menu zelf: gate |
| A8 | `app/tests/facesWiring.test.ts` | — |

### Checklist voor B

- [ ] Het raster van "Foto's van …" (met en zonder groep) laadt met de keten van `photosOfPages` en verhoogt het doel aan het eind. Een wissel tussen "In <groep>" en "Overal" begint een nieuwe keten; pagina's van de andere tab komen er nooit in.
- [ ] Het detail heeft een eigen keten. Het laadt door voordat de laatste geladen foto in beeld komt, en volgt `personDetailStep`. Bij "more" staat er "laden", geen andere foto.
- [ ] "Foto's waarop ik sta" gebruikt de keten met doel 100 en `photosOfCountText`.
- [ ] Geen `api.faces.photosOf` meer in `app/` (types van een item komen van `photosOfPage`).
- [ ] De probe meldt "staat nog niet vast", "geen gezichtsactie" en "deze gezichtsacties" apart (nu is `null` beide). Een fout in de probe telt als "geen gezichtsactie".
- [ ] Acties gebruikt `faceMenuNow` en `actionsMenu` in alle drie de detailschermen (D1). Bij merkbaar wachten staat "bezig" in de knop.
- [ ] Het filter "Dit ben ik… pas als `myConsent` er is" in `useFaceActions` gaat op in `faceMenuNow` (niet dubbel).
- [ ] Simulator: een lid met meer dan 100 foto's, in het raster en in het detail voorbij 100. "Ik sta hier niet op" bij de laatste geladen foto gaat naar de volgende. Acties direct na het openen en direct na een veeg.

### Gate-checks (aanvulling)

- Een toewijzing bovenaan terwijl het detail op foto 100 tot 101 staat: de foto in beeld blijft dezelfde, en er ontbreekt geen foto.
- Acties bij een lid zonder groep met de schakelaar aan opent meteen (geen "bezig").
