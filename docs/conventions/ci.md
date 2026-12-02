# CI en de testsets

Ingericht in WP58 (2026-12-02). Workflow: [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml).

## Wat CI draait

Bij elke pull request en elke push naar `main` draait alles: typecheck en tests in de root en in `app/`, ook de schaaltests van WP55 en WP56. Er is geen filter op paden. De root-tests toetsen ook app-code, een overgeslagen job telt in GitHub als geslaagd, en een workflow die niet start, geeft nooit de check `test`.

- **`root`**: de root-tests in 4 delen naast elkaar (`npm test -- --shard=i/4`). Vitest verdeelt de bestanden zelf.
- **`app`**: typecheck root en app, en de app-tests.
- **`test`**: de poort. De ruleset op `main` eist deze check. Hij wacht op alle jobs, draait altijd (`always()`) en is alleen groen als elke job `success` is. Na een fout, een overgeslagen job of een handmatige stop is hij rood.
- Een nieuwe push op een PR stopt de lopende run van die PR (`concurrency`, per workflow). Op `main` stopt een lopende run niet; de nieuwe wacht. Per groep houdt GitHub maar één wachtende run vast: een oudere wachtende run wordt gestopt als er een nieuwere bijkomt.

Een nieuwe job hoort onder `needs` van `test`, anders houdt zijn fout de merge niet tegen. `tests/ci/workflow.test.ts` toetst dit.

## Lokaal

`npm test` in de root draait alles, ook de schaaltests; `npm test` in `app/` draait de app. Er is geen aparte snelle set. Op de server duurt de root-set een paar minuten.

Komt er een nieuw zwaar testbestand: houd het lokaal onder ±2 minuten, of splits het. Een bestand loopt na elkaar, bestanden lopen naast elkaar. Tijd per bestand meten:

```sh
npx vitest run --reporter=json --outputFile.json=tijden.json
```

In `tijden.json` staat per bestand `startTime` en `endTime`, en per test `duration`.

## convex-test aangepast

convex-test 0.0.52 loopt voor elke query langs alle documenten van alle tabellen. In de wereld van twee keer prod maakte dat de schaaltests heel traag. [`tests/_setup/convexTestPerTable.ts`](../../tests/_setup/convexTestPerTable.ts) is een plugin in `vitest.config.ts` die bij het laden een lijst per tabel in convex-test zet. Wat een query teruggeeft blijft gelijk (`tests/ci/convexTestQueries.test.ts`).

De plugin faalt luid: bij een andere versie of andere code van convex-test is elke test met convex-test rood, met een melding die naar hier wijst. Laadt convex-test zonder de plugin, dan faalt `tests/_setup/convexTestCheck.ts`.

**Bij een upgrade van convex-test:** vanaf 0.0.66 heeft convex-test zelf een lijst per tabel. Haal dan de plugin, de check en `setupFiles` weg. Sinds 0.0.63 krijgt elke transactie een eigen, oplopende tijd; 34 tests die een exacte tijd verwachten, moeten dan mee. Dat is een eigen WP (backlog).
