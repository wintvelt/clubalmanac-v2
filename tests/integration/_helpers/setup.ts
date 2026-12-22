import { config } from "dotenv";

// Laadt `.env.integration` (gitignored) naar process.env voor alle
// integration-tests. Geregistreerd via `setupFiles` in
// vitest.integration.config.ts.
//
// dotenv gaat stilletjes door als de file ontbreekt. Tests die env-vars
// nodig hebben checken zelf op aanwezigheid en throwen met
// duidelijke melding (zie convexClient.ts).
config({ path: ".env.integration" });
