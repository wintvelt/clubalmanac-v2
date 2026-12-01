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

## Spec-criticus aanvullingen (A vult in)
