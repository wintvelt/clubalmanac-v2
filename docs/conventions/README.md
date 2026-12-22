# Conventions

Werkdiscipline en architectuur-keuzes voor clubalmanac-v2 backend werk. Tijdens de migratie van AWS naar Convex zijn deze conventies door audits gevalideerd en aantoonbaar waardevol gebleken (10 productie-bugs gevonden vóór cutover).

Files in deze folder:

- [`ab-audit-workflow.md`](./ab-audit-workflow.md) — A→B→audit discipline voor backend werkpakketten
- [`work-package-specs.md`](./work-package-specs.md) — Per-WP spec-doc, rolverdeling + toegangs-tabel, subagent-configs
- [`commit-discipline.md`](./commit-discipline.md) — Wie committed wanneer, push-hook gedrag
- [`prompt-discipline.md`](./prompt-discipline.md) — Geen pseudo-code in B-prompts (bias-vermijding)
- [`external-services.md`](./external-services.md) — Geoapify (geocoding) / Mailjet (email) / Clerk (auth) keuzes
- [`ci.md`](./ci.md) — Wat CI draait (altijd alles), de check `test` als poort, de aanpassing aan convex-test
- [`integration-tests.md`](./integration-tests.md) — Aparte test-laag tegen echte externe services (productie-blind-spots)
- [`convex-runtimes.md`](./convex-runtimes.md) — Isolate vs `"use node"` runtime keuze + splits-patroon bij Buffer-vereisende libs
- [`data-migration-preflight.md`](./data-migration-preflight.md) — 0e sub-fase vóór schema/data-werk: tag + snapshot + count-query + strategie
- [`cross-cutting-review.md`](./cross-cutting-review.md) — Vier-perspectief-pas vóór cutover (a11y / security / GDPR / architectuur)
- [`remote-werkplek.md`](./remote-werkplek.md) — Sessies op een Mac-server laten doorlopen: opzet, installatie, credentials, testuitkomsten (ingericht 2026-11-04)
- [`convex-dev-stapel.md`](./convex-dev-stapel.md) — Dev alleen deployen vanaf de stapel (main plus open WP-branches), nooit vanaf een WP-branch
- [`audit-track-record.md`](./audit-track-record.md) — Productie-bugs gevonden door audit-pas (bewijs voor discipline-waarde)
