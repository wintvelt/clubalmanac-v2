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

(Leeg in draft.)
