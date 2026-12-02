# WP58: CI weer snel

> Draft van regie, 2026-12-01. Akkoord Wouter 2026-12-01 ("A"). Tooling-WP, A→B→audit. A vult onderaan aan.

## Productdoel

Een PR is binnen een paar minuten groen, zoals tot en met 30 november. Wouter hoeft niet een kwartier te wachten op een PR met alleen tekst of app-code. De bescherming van de schaaltests blijft: een wijziging in de backend wordt er nog steeds aan getoetst vóór de merge.

## Aanleiding (gemeten 2026-12-01)

- Een CI-run duurde tot en met 30 november 2 à 3 minuten, sinds WP55 en WP56 15 tot 22 minuten.
- Lokaal duren de root-tests samen ±1660 s (271 bestanden). Twee bestanden nemen bijna alles: `tests/faces/wp56.test.ts` ±770 s (30 tests) en `tests/faces/wp55.test.ts` ±700 s (24 tests). Daarna `tests/monitoring/referencesCheck.test.ts` ±68 s en `tests/users/deleteAccountScale.test.ts` ±24 s; de rest is samen ±100 s.
- Elke push start een nieuwe run zonder de vorige te stoppen. Op PR #105 liepen er twee tegelijk.
- De `main`-ruleset van GitHub eist een groene CI-check vóór de merge (`CLAUDE.md`, `commit-discipline.md`).

## Invarianten

1. **Snel bij app en docs.** Een PR die `convex/` en de backend-tests niet raakt, is in hooguit ±5 minuten groen.
2. **Geen gat in de bescherming.** Een PR die `convex/` raakt, draait alle tests, ook de schaaltests van WP55 en WP56. Een merge naar `main` met een rode schaaltest kan niet. A beschrijft hoe dat met de ruleset samengaat (een overgeslagen job telt in GitHub als geslaagd; een job die niet bestaat, blokkeert).
3. **Oude runs stoppen.** Een nieuwe push op dezelfde branch stopt de lopende run van die branch.
4. **Tests blijven gelijk.** Geen test verdwijnt en geen verwachting wordt zwakker. Sneller maken mag, bijvoorbeeld de testwereld één keer opbouwen in plaats van per test, als de test hetzelfde blijft toetsen.
5. **Lokaal duidelijk.** Een ontwikkelaar (of rol-sessie) weet hoe hij de snelle set en de volledige set draait. Een rol-sessie die `convex/` raakt, draait de volledige set.

## Te kiezen door A (met onderbouwing)

- **Splitsen of versnellen, of beide.** Bijvoorbeeld de schaaltests in een eigen map of met een eigen bestandsnaam, uit `npm test` en in `npm run test:scale`, in een aparte job die alleen draait bij wijzigingen in `convex/` of `tests/`. Of de wereld van WP55/WP56 één keer bouwen per bestand. Voorkeur regie: eerst kijken of versnellen genoeg is, omdat splitsen een tweede pad geeft dat kan verwateren.
- **Hoe de job weet of `convex/` geraakt is** (paths-filter in de workflow, of een stap die `git diff` doet), en wat er op `main` na de merge draait.
- **Parallel**: root-tests en app-tests in aparte jobs, of vitest-sharding.

## Scope

- **In scope:** `.github/workflows/ci.yml`, `vitest.config.ts` (en eventueel een tweede config), `package.json`-scripts, de testbestanden van WP55/WP56 en andere trage tests (alleen opbouw, niet de verwachtingen), `docs/conventions/` (waar het testen beschreven staat) en de rol-mandaten in `.claude/agents/` als die naar `npm test` verwijzen.
- **Bewust niet:** de backend zelf, de app, de integratietests (`npm run test:integration`), de andere workflows.

## Risico-assessment

- **correctheid:** medium. Een split die een backend-PR niet herkent, laat een fout door naar prod. A pint de voorwaarde vast.
- **ops:** laag. Geen deploy, geen env-vars.
- **ops-runbook-impact:** `docs/conventions/` noemt de nieuwe scripts en wanneer welke set draait.
- **data/schema, security/privacy, multi-user, app-compatibiliteit:** geen.

## Gate

1. Een PR met alleen docs: CI groen binnen ±5 minuten.
2. Een PR die `convex/` raakt (bijvoorbeeld deze WP zelf, als die een test raakt, of een proef-commit): de schaaltests draaien en een rode schaaltest blokkeert de merge.
3. Twee pushes kort na elkaar: de eerste run stopt.

## Cross-refs

- WP55, WP56: de schaaltests (`transactionLimits`, de wereld van 2× prod).
- `docs/conventions/integration-tests.md`, `commit-discipline.md`.


## Besluiten na A (regie)

- **Besluit 1 (regie, 2026-12-02):** A's keuze. convex-test blijft 0.0.52 met de lijst per tabel in de testopzet (A2), luid falend bij andere code. De upgrade naar 0.0.66+ (34 tests met exacte tijd) wordt een eigen backlog-WP; daarna gaat de aanpassing weg. Geen splitsing op paden (A1).
- **Besluit 2 (regie, 2026-12-02, na de audit):** fix-cyclus 1 neemt S1 (de poorttest eist `!= "success"` per job, `== "failure"` volstaat niet), N2 (unit-test op het luid falen van de plugin), N3 (commentaar over `main` in `ci.yml` en `ci.md` precies) en N4 (`.ts` in het import-pad). N5 meet de gate; N6 blijft.

---

## Spec-criticus aanvullingen (A vult in)

> A, 2026-12-02. Bronnen: profielen (`--cpu-prof`) en tijden per test (`--reporter=json`) van de root-set op de server (8 kernen), de broncode van convex-test 0.0.52 tot en met 0.0.75, `.github/workflows/ci.yml`, de ruleset zoals in `commit-discipline.md` en `remote-werkplek.md` (check `test`). Tooling-WP: geen oude code.

### A0. Gemeten

- **Waar de tijd zit.** Ruim 90% zit in convex-test zelf. In 0.0.52 loopt elke query langs álle documenten van álle tabellen om die van één tabel te vinden. Met 4000 foto's plus publicaties, scans, gezichten en kenmerken zijn dat per query tienduizenden documenten, en de schaaltests doen tienduizenden queries. Het opbouwen van de wereld van WP55 kost minder dan 1%.
- **De wereld één keer bouwen** levert daarom weinig op. Bij WP56 kost de wereld ±20 s per test, de rest is het werk zelf. Het kan ook alleen door de interne staat van convex-test te kopiëren. Niet gekozen.
- **Eén bestand loopt na elkaar.** Bestanden lopen naast elkaar, tests in één bestand niet. De wachttijd is dus minstens het langste bestand. Langste tests vóór deze WP: wp55 "groepjes van 400" 233 s, wp56 "carol" 183 s, "tien leden" 146 s en "tien groepjes" 135 s.
- **convex-test 0.0.75** (de nieuwste; een lijst per tabel sinds 0.0.66): de root-set gaat van 1664 naar 966 s. Maar 34 tests in 13 andere bestanden worden rood (declaraties, foto's, uitnodigingen, users, Mailjet). Sinds 0.0.63 krijgt elke transactie een eigen, oplopende tijd (minstens 1 ms na de vorige commit), en die tests verwachten precies de vaste klok. Ze aanpassen valt buiten de scope. Niet in deze WP.
- **Een eigen lijst per tabel in 0.0.52** (proef van A, alleen in de testconfig): de root-set gaat van 1664 naar 759 s, alles groen, geen test aangepast.
- **Versnellen alleen is niet genoeg.** Daarna duurt wp55 nog 319 s en wp56 308 s, elk als één bestand, en een kern van CI is trager dan een kern van de server. Met de bestanden opgesplitst (A3) en de lijst per tabel is de wachttijd op de server 225 s (eerst ±13 min). Het langste bestand duurt dan ±145 s, met tien zware bestanden tegelijk op 8 kernen.

### A1. Keuze: versnellen en verdelen, en bij elke PR alles

- Elke PR en elke push naar `main` draait de hele set: in de root typecheck en tests, in `app/` typecheck en tests. Er is geen tweede set die maar soms draait.
- **Waarom niet splitsen op paden:**
  - De root-tests toetsen ook app-code. Vier bestanden importeren `app/src/lib` (photoActions, groupAdmin, claims en addSelection). Een filter op `convex/` mist die; een filter met `app/` erin maakt juist de app-PR's niet sneller.
  - Een overgeslagen job telt als geslaagd. Een fout in het filter laat een rode schaaltest dus stil door.
  - Een tweede pad verwatert (voorkeur regie).
- **Hoe het dan snel wordt:** convex-test sneller (A2, B), de zware bestanden opgesplitst (A3, door A gedaan), en de root-tests verdeeld over jobs die naast elkaar lopen, met de app in een eigen job (A4, B).

### A2. convex-test sneller (B)

Gedrag:
- Een query gaat alleen langs de documenten van zijn eigen tabel. Getoetst in `tests/ci/convexTest.test.ts` (de eerste test). Nu rood: 1000 queries op een tabel met één document duren 4,1 s naast 30.000 documenten in een andere tabel, en 8 ms zonder.
- Wat een query teruggeeft blijft precies gelijk: de documenten, de volgorde, de paginering, de eigen writes van de lopende transactie, en terugdraaien na een fout. Getoetst in `tests/ci/convexTestQueries.test.ts`; nu groen, en dat moet zo blijven.
- De grenzen (`transactionLimits`, ook een eigen, lagere grens) en de leesmeter van WP56 blijven werken. Getoetst in de andere tests van `convexTest.test.ts`; nu groen. Valt een van die weg, dan worden de schaaltests niet rood maar zinloos groen (invariant 4).

Randvoorwaarden:
- convex-test blijft 0.0.52.
- De aanpassing hoort bij de testopzet (`vitest.config.ts` of iets wat die laadt). Dus geen wijziging met de hand in `node_modules` en geen install-script: CI moet precies krijgen wat lokaal draait.
- Hij faalt luid als convex-test niet de code heeft die hij verwacht, bijvoorbeeld na een upgrade: dan een rode run met een duidelijke melding. Nooit stil traag of stil anders.
- Klein: alleen het vinden van de documenten van één tabel. Geen eigen indexen en geen andere sortering.
- **Backlog, niet deze WP:** convex-test 0.0.66 of hoger maakt de aanpassing overbodig. Dan moeten wel de 34 tests met een exacte tijd mee met de oplopende transactietijd. Dat wordt een eigen WP, en daarna gaat de aanpassing weg.

### A3. De zware bestanden opgesplitst (A, in deze commit)

- `wp55.test.ts` is nu wp55, wp55Switch, wp55Check, wp55Inventory en wp55BigClusters. De gedeelde hulp staat in `_wp55.ts`.
- `wp56.test.ts` is nu wp56 (invarianten 1 en 3 tot en met 6, S1, N1 en N3), wp56Planned, wp56Carol, wp56TenClusters en wp56TenMembers. De getallen en de hulp staan in `_wp56Bounds.ts`.
- Geen test is veranderd. Alle 54 `it`-blokken zijn letterlijk uit het origineel gesneden, en `tests/faces/` heeft dezelfde 476 volledige testnamen (`npx vitest list tests/faces --json`, op `main` en op deze branch). De titels van de describes zijn gelijk gebleven.
- Komt er een nieuw zwaar testbestand: houd het lokaal onder ±2 minuten, of splits het.

### A4. De workflow en de ruleset (B)

De ruleset op `main` eist dat de check `test` groen is. Zo telt GitHub:
- Een overgeslagen job telt als geslaagd: door een `if`, maar ook als een job waar hij op wacht faalde.
- Een check die nooit verschijnt, blokkeert de PR voorgoed. Dat gebeurt als de workflow niet start (een `paths`-filter) of als de job anders heet.
- Een matrix-job geeft de checks `test (1)`, `test (2)` enzovoort, niet `test`.

Daarom:
- De workflow start bij elke pull request (zonder `paths`, `paths-ignore`, `branches` of `types`) en bij een push naar `main`.
- Precies één job geeft de check `test`, zodat de ruleset niet hoeft te veranderen. Zijn er meer jobs, dan is `test` de poort:
  - hij wacht op alle andere jobs;
  - hij draait altijd (`always()`). `!cancelled()` is niet genoeg: na een handmatige stop moet `test` rood zijn, niet overgeslagen;
  - hij faalt tenzij elke job geslaagd is, dus ook bij cancelled en skipped.
- Geen `if` op een job of stap die test of typecheckt, geen `continue-on-error` en geen `|| true`.
- De root-tests worden verdeeld met de sharding van vitest, over een matrix. Elk deel draait `npm test` (dezelfde set als lokaal) met `--shard=i/n`. Samen zijn de delen 1 tot en met n, met n als getal in de workflow. Vitest verdeelt de bestanden zelf, dus er is geen eigen lijst die kan verouderen. Het aantal delen kiest B op de meting; verwacht 3 à 4.
- Elk deel installeert root én app: de root-tests importeren app-code, en `app/tsconfig.json` leunt op expo. De typecheck hoeft niet per deel, zolang hij onder `test` valt.
- De app (typecheck en tests) in een eigen job of in een deel; B kiest.
- Concurrency op het niveau van de workflow, met een groep per workflow en per PR of branch. `cancel-in-progress` voor PR's; voor `main` mag het, maar het hoeft niet. De workflownaam hoort in de groep, zodat CI de backup, de site en de webapp niet stopt.
- Op `main` na de merge draait dezelfde workflow, met alles.
- Getoetst in `tests/ci/workflow.test.ts`, op de vorm van de workflow, niet door hem te draaien. Nu rood op één punt: er is geen concurrency.

### A5. Lokaal (B, docs)

- `npm test` in de root draait alles, ook de schaaltests; `npm test` in `app/` draait de app. Een aparte snelle set is niet nodig: op de server duurt de root-set dan ±4 minuten (eerst ±13). Een rol-sessie die `convex/` raakt, draait dus gewoon `npm test`; `wp-b.md` klopt al.
- Getoetst in `workflow.test.ts` A5: `npm test` is `vitest run` zonder filter, en de schaaltests vallen onder `include` en niet onder `exclude`.
- Doc in `docs/conventions/`, een korte alinea op een plek naar keuze van B (bij `integration-tests.md`, of een eigen `ci.md`):
  - wat CI draait, en waarom altijd alles;
  - de check `test` als poort;
  - de aanpassing aan convex-test, en wat te doen bij een upgrade;
  - hoe je de tijd per bestand meet (`--reporter=json`).

### A6. Randgevallen en risico's

- **Verdeling.** Vitest verdeelt op een hash van het pad, niet op duur. Twee zware bestanden kunnen dus in hetzelfde deel vallen. Met 4 kernen per runner lopen ze dan nog naast elkaar. De gate meet het.
- **Geheugen.** Een runner heeft 16 GB en draait tot 4 werelden van 2× prod tegelijk. Bij OOM: minder workers per deel, of meer delen.
- **Gestopte run.** Een gestopte run geeft op de oude commit een gestopte `test`, en de nieuwe commit krijgt zijn eigen run. Mergen kan alleen op de laatste commit.
- **Time-outs.** De time-outs per test (300 s tot 30 min) blijven; CI is trager dan de server.
- **Kosten.** De repo is publiek, dus de runners van GitHub zijn gratis.

### A7. Tests per invariant

| Inv. | Test | Niet getest, omdat … |
|---|---|---|
| 1 | — | de tijd op CI: gate 1 |
| 2 | `tests/ci/workflow.test.ts` (A4, A5), `tests/ci/convexTest.test.ts` (A2) | dat een rode schaaltest de merge echt tegenhoudt: gate 2 |
| 3 | `tests/ci/workflow.test.ts` (A4) | dat de eerste run echt stopt: gate 3 |
| 4 | `tests/ci/convexTestQueries.test.ts`, `tests/ci/convexTest.test.ts` (A2); de splitsing met `vitest list` (A3) | — |
| 5 | `tests/ci/workflow.test.ts` (A5) | de doc: audit |

### Checklist voor B

- [ ] convex-test 0.0.52 met een lijst per tabel, in de testopzet. Faalt luid bij andere code van convex-test. `tests/ci/` is groen.
- [ ] `ci.yml`: alle checks hierboven (A4). De root-tests in delen, de app erbij, en `test` als enige vereiste check.
- [ ] Concurrency met cancel voor PR's.
- [ ] De doc in `docs/conventions/` (A5).
- [ ] De hele root-set en app-set groen, zonder een test aan te passen. Zet de wachttijd van `npm test` op de server in de commit.

### Gate-aanvulling

1. Bij een PR met alleen docs: tijd vanaf de start van de eerste job tot `test` groen, hooguit ±5 minuten. Noteer de tijd per deel.
2. Regie maakt een proef-commit op een wegwerp-branch met één verwachting in een schaaltest rood. Dan is `test` rood en blijft de merge-knop dicht. Daarna de branch weggooien.
3. Twee pushes kort na elkaar: de eerste run stopt.
4. Een run met de hand stoppen: `test` is rood, niet grijs of geslaagd.
