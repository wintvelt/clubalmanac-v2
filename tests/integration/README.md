# Integration tests

Tests die tegen **echte externe services** praten — geen mocks, geen Convex
in-memory runtime. Doel: aannames over service-contracten valideren die de
default suite (mocks-only) niet kan vangen. Zie productie-blind-spots in
[`docs/conventions/external-services.md`](../../docs/conventions/external-services.md).

## Hoe runnen

```sh
npm run test:integration
```

Aparte config: [`vitest.integration.config.ts`](../../vitest.integration.config.ts)
(node-environment, langere timeouts, alleen `tests/integration/**`).

De default `npm test` excludeert deze folder — CI roept alleen `test` aan,
integration draait nooit automatisch. Bewust: externe API's zijn flaky en
counten richting fair-use limits.

## Werkpakketten

Integration suite groeit per werkpakket. Elk werkpakket = aparte sub-folder.

| WP | Service | Folder | Env-vars |
|----|---------|--------|----------|
| WP1 | Geoapify reverse geocoding | `geoapify/` | `GEOAPIFY_API_KEY` |
| WP2 | Convex storage roundtrip via `ConvexHttpClient` | `convex/` | `CONVEX_URL`, `INTEGRATION_TEST_SECRET` |
| WP4 | Clerk JWT validation roundtrip via `whoami` httpAction | `clerk/` | `CLERK_SECRET_KEY`, `CLERK_TEST_USER_*_EMAIL`, `INTEGRATION_TEST_SECRET` |
| WP11 | Mailjet Send-API contract (direct) | `mailjet/` | `MAILJET_API_KEY`, `MAILJET_API_SECRET`, `MAILJET_TEST_*_FROM` |
| WP11 | Clerk onboarding-webhook (atomic, live route) | `clerk/` | `CONVEX_URL`, `CLERK_WEBHOOK_SECRET`, `INTEGRATION_TEST_SECRET` |
| WP17a | Convex storage-URL: zonder auth, na wissen weg, headers (meting) | `convex/storageUrl.test.ts` | `CONVEX_URL`, `INTEGRATION_TEST_SECRET` |
| WP17a | Gate-stap 6: ex-lid krijgt met een oude beeld-URL 404 | `images/exMember.test.ts` | `CONVEX_URL`, `CLERK_SECRET_KEY`, `CLERK_TEST_USER_WEBMASTER_EMAIL`, `CLERK_TEST_USER_REGULAR_EMAIL` |
| WP26 | Gate-stap 6: `_test`-functies weigeren zonder geheim | `convex/testGate.test.ts` | `CONVEX_URL`, `INTEGRATION_TEST_SECRET` |

Env-vars voor WP2-4 lopen via `.env.integration` (in `.gitignore`),
geladen door [`_helpers/setup.ts`](./_helpers/setup.ts) via `dotenv` —
geregistreerd als `setupFiles` in
[`vitest.integration.config.ts`](../../vitest.integration.config.ts).
Template: [`.env.integration.example`](../../.env.integration.example).

## WP2 — Convex storage setup

WP2 vereist eenmalig per dev-machine:

1. Kopieer `.env.integration.example` → `.env.integration` en vul
   `CONVEX_URL` met de **dev-deployment** URL (zie `.env.local`,
   `CONVEX_URL=...`). Niet prod (`deafening-shark-296`) — de
   safety-helper in [`_helpers/safety.ts`](./_helpers/safety.ts) blokkeert
   dat als tweede laag.
2. Op de Convex dev-deployment zelf (Convex dashboard → Settings →
   Environment Variables): `INTEGRATION_TEST_ENABLED=true` en
   `INTEGRATION_TEST_SECRET` (WP26), en dezelfde waarde van het geheim in
   `.env.integration`. De test-only functies in `convex/_test.ts` en
   `/_test/whoami` weigeren anders, met één antwoord voor elke oorzaak
   (zie [`integration-tests.md`](../../docs/conventions/integration-tests.md)
   §Test-only Convex functions). Prod krijgt deze vars nooit.

Beide lagen — client-side prod-URL-check én server-side gate — moeten
passeren voordat tests een storage-write kunnen doen. Self-protection
redundant by design: één laag falen ≠ data-pollutie op prod.

## WP4 — Clerk JWT roundtrip setup

WP4 pint dat de Clerk JWT-template `convex` daadwerkelijk de `email`-claim
doorlevert in productie (zie productie-blind-spot in plan-doc r.251 / 
`convex/lib/auth.ts` header-comment). Eenmalig per dev-machine + dev-deployment:

1. Vul in `.env.integration`:
   - `CLERK_SECRET_KEY` met het **dev-instance** secret (prefix `sk_test_`).
     De helper in [`_helpers/clerkAuth.ts`](./_helpers/clerkAuth.ts) weigert
     elke andere prefix als extra prod-bescherming.
   - `CLERK_TEST_USER_REGULAR_EMAIL` en `CLERK_TEST_USER_WEBMASTER_EMAIL`
     met de twee test-user-emails uit het Clerk dev dashboard.
2. Maak in Clerk dev dashboard (`picked-quail-97.clerk.accounts.dev`) twee
   users aan met deze emails (handmatig).
3. Op de Convex dev-deployment:
   - `INTEGRATION_TEST_ENABLED` en `INTEGRATION_TEST_SECRET` (al gezet voor WP2).
   - `WEBMASTER_EMAILS` bevat de webmaster-test-user.
4. Voor beide test-users: zorg dat ze ook een `users`-record in Convex
   hebben (audit-7 §3: webmaster zónder users-record → `requireWebmaster`
   throwt). Eenvoudigste pad: log één keer in via de app of voer de
   `users.register`-mutation handmatig uit op dev.

## Waarom apart van de unit suite

- **Niet in CI:** netwerk-flakes, fair-use limits, externe downtime
  zouden anders builds breken op zaken die wij niet controleren.
- **Verschillende runtime:** unit-tests gebruiken edge-runtime VM
  (convex-test); integration-tests gebruiken plain Node + native fetch.
- **Verschillende discipline:** integration-tests pinnen externe contracten,
  niet onze eigen code-paths. Bij rood: bewijs dat onze aanname klopt-niet,
  niet dat onze code stuk is.
