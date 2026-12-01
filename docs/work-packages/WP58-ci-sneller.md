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

---

## Spec-criticus aanvullingen (A vult in)
