import { describe, expect, it } from "vitest";
import { getFunctionName } from "convex/server";
import type { FunctionReference } from "convex/server";
import crons from "../../convex/crons";
import { internal } from "../../convex/_generated/api";

// Forward-declared ref voor B's nog-niet-bestaande internal.monitoring.integrityCheck
// (WP10). Pre-impl resolveert dit naar undefined ⇒ getFunctionName throwt ⇒ RED.
const integrityCheckRef = (
  internal as unknown as {
    monitoring: {
      integrityCheck: FunctionReference<
        "mutation",
        "internal",
        Record<string, never>
      >;
    };
  }
).monitoring.integrityCheck;

// Cron registration pin (WP4 component 1).
//
// Audit-13 cyclus toonde dat een productie-cron simpelweg ontbreken een
// silent-fail-modus is — `npm test` blijft groen, runtime weet niet beter,
// pas op deploy of in productie merk je dat een job nooit liep. Deze test
// pin't statisch dat de daily cron-registraties voor FL1 en UI1 bestaan,
// met juiste schedule en juiste function-reference. Geen Convex runtime,
// geen netwerk, geen `convex-test`.
//
// Cascade-matrix mapping:
//   FL1 — `cleanup flagged photos` daily 03:00 UTC → internal.photos.cleanupFlaggedPhotos
//   UI1 — `cleanup old upload idempotency` daily 03:30 UTC → internal.uploads.cleanupOld
//   IB2 — `expire pending invites` daily 04:00 UTC → internal.invites.expirePendingInvites
//         (04:00 gespreid na FL1 03:00 + UI1 03:30, geen runtime-overlap)
//   WP10 — `integrity check` daily 04:30 UTC → internal.monitoring.integrityCheck
//         (04:30 gespreid ná IB2 04:00, geen runtime-overlap)

describe("convex/crons.ts — cron registration", () => {
  it("FL1: 'cleanup flagged photos' is daily 03:00 UTC en verwijst naar internal.photos.cleanupFlaggedPhotos", () => {
    const job = crons.crons["cleanup flagged photos"];
    if (!job) throw new Error("cron 'cleanup flagged photos' niet geregistreerd");
    expect(job.schedule).toEqual({
      type: "daily",
      hourUTC: 3,
      minuteUTC: 0,
    });
    expect(job.name).toBe(getFunctionName(internal.photos.cleanupFlaggedPhotos));
  });

  it("UI1: 'cleanup old upload idempotency' is daily 03:30 UTC en verwijst naar internal.uploads.cleanupOld", () => {
    const job = crons.crons["cleanup old upload idempotency"];
    if (!job) throw new Error("cron 'cleanup old upload idempotency' niet geregistreerd");
    expect(job.schedule).toEqual({
      type: "daily",
      hourUTC: 3,
      minuteUTC: 30,
    });
    expect(job.name).toBe(getFunctionName(internal.uploads.cleanupOld));
  });

  it("IB2: 'expire pending invites' is daily 04:00 UTC en verwijst naar internal.invites.expirePendingInvites", () => {
    const job = crons.crons["expire pending invites"];
    if (!job) throw new Error("cron 'expire pending invites' niet geregistreerd");
    expect(job.schedule).toEqual({
      type: "daily",
      hourUTC: 4,
      minuteUTC: 0,
    });
    expect(job.name).toBe(
      getFunctionName(internal.invites.expirePendingInvites),
    );
  });

  it("WP10: 'integrity check' is daily 04:30 UTC en verwijst naar internal.monitoring.integrityCheck", () => {
    const job = crons.crons["integrity check"];
    if (!job) throw new Error("cron 'integrity check' niet geregistreerd");
    expect(job.schedule).toEqual({
      type: "daily",
      hourUTC: 4,
      minuteUTC: 30,
    });
    expect(job.name).toBe(getFunctionName(integrityCheckRef));
  });

  // WP21 besluit 7: "film link check" (05:00 UTC), gepind in tests/films/monitoring.test.ts.
  // WP37 A-invariant 22: "video storage check" (05:15 UTC), gepind in tests/videos/storageCheck.test.ts.
  // WP38 A-invariant 9, 11 en 14: "film originals complete" (elk uur), "film originals expiry" en "film originals check" (dagelijks), gepind in tests/filmProject/inventory.test.ts.
  it("registreert exact deze zestien crons (geen onbedoelde extra registraties)", () => {
    const ids = Object.keys(crons.crons).sort();
    expect(ids).toEqual(
      [
        "cleanup flagged photos",
        "cleanup old upload idempotency",
        "expire pending invites",
        "integrity check",
        // Dagelijks 06:15 UTC de ontbrekende plaatsnamen
        // (tests/location/placeNames.test.ts pint schema en functie).
        "place names missing",
        "film link check",
        "video storage check",
        "film originals complete",
        "film originals expiry",
        "film originals check",
        // WP43 FC2: elk uur de kenmerken van gezichten zonder lid na 30 dagen
        // (tests/faces/retention.test.ts pint schema en functie).
        "faces forget",
        // WP43 FG3 (fix-cyclus 6): dagelijks 04:15 UTC het vangnet van besluit
        // 20, naar faces:sweepSwitchedOff (tests/faces/sweep.test.ts pint
        // schema en functie).
        "faces switch sweep",
        // WP53 fix-cyclus 1: dagelijks 04:00 UTC de controle van de samenvatting
        // van de groepjes (tests/faces/wp53.test.ts pint schema en functie).
        "faces summary check",
        // WP55 invariant 4: dagelijks tussen het vangnet (04:15) en MON1 (04:30)
        // de controle op kenmerken buiten een groep met de schakelaar aan
        // (tests/faces/wp55.test.ts pint schema en functie).
        "faces switch check",
        // WP55 besluit B1: dagelijks vóór MON1 (04:30) de controle van de
        // verwijzingen in stappen (tests/monitoring/referencesCheck.test.ts).
        "references check",
        // WP59 §A9: elk uur op minuut 50 het vangnet en opruimen van de
        // pushberichten (tests/push/inventory.test.ts pint schema en functie).
        "push sweep",
      ].sort(),
    );
  });
});
