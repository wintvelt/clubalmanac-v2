import { describe, expect, it } from "vitest";
import { dateInNetherlands, isAmount, isExpenseDate } from "../../convex/lib/claimShape";
import { isAllowedExpenseDate, parseAmount, todayInNetherlands } from "../../app/src/lib/claims";

// WP48 §A5 en invariant 4, 5: de app en de backend zijn het eens over de
// datum in Nederland, de toegestane datums en de grenzen van een bedrag. Het
// orakel is de backend (WP45, convex/lib/claimShape.ts); de app
// (app/src/lib/claims.ts) deelt er geen code mee, zoals
// tests/groups/adminMenuMatchesBackend.test.ts.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Elk kwartier rond de omschakelingen van 2026 en 2027, plus elke dag 's nachts door het jaar heen. */
function moments(): number[] {
  const out: number[] = [];
  const edges = [
    Date.UTC(2026, 2, 29, 1), // zomertijd in 2026
    Date.UTC(2026, 9, 25, 1), // wintertijd in 2026
    Date.UTC(2027, 2, 28, 1),
    Date.UTC(2027, 9, 31, 1),
    Date.UTC(2026, 11, 31, 23), // jaarwisseling
  ];
  for (const edge of edges) for (let m = -26 * HOUR; m <= 26 * HOUR; m += 15 * 60 * 1000) out.push(edge + m);
  for (let d = Date.UTC(2026, 0, 1, 22, 59); d < Date.UTC(2027, 0, 1); d += DAY) out.push(d, d + 2 * 60 * 1000);
  return out;
}

describe("vandaag in Nederland: app gelijk aan backend", () => {
  it("op elk gekozen tijdstip dezelfde datum", () => {
    for (const now of moments()) {
      expect(todayInNetherlands(now), new Date(now).toISOString()).toBe(dateInNetherlands(now));
    }
  });
});

describe("toegestane datum: app gelijk aan backend", () => {
  const candidates = [
    "1999-12-31",
    "2000-01-01",
    "2026-02-29",
    "2028-02-29",
    "2026-11-31",
    "2026-13-01",
    "26-11-2026",
    "2026-1-5",
    "",
    "2026-03-28",
    "2026-03-29",
    "2026-03-30",
    "2026-10-24",
    "2026-10-25",
    "2026-10-26",
    "2026-12-31",
    "2027-01-01",
  ];

  it("voor elke kandidaat en elk tijdstip dezelfde uitkomst", () => {
    for (const now of moments().filter((_, i) => i % 7 === 0)) {
      for (const iso of candidates) {
        expect(isAllowedExpenseDate(iso, now), `${iso} @ ${new Date(now).toISOString()}`).toBe(isExpenseDate(iso, now));
      }
    }
  });
});

describe("bedrag: wat de app accepteert, accepteert de backend", () => {
  const texts = ["0,01", "1", "42,50", "42.5", "9999,99", "10000", "10000,00", "10000,01", "0", "0,00", "100000"];

  it("parseAmount geeft alleen centen die de backend aanneemt, en weigert wat de backend weigert", () => {
    for (const text of texts) {
      const cents = parseAmount(text);
      if (cents !== null) expect(isAmount(cents), text).toBe(true);
    }
    expect(parseAmount("0,01")).toBe(1);
    expect(parseAmount("10000,00")).toBe(1_000_000);
    expect(isAmount(1_000_001)).toBe(false);
    expect(parseAmount("10000,01")).toBeNull();
    expect(isAmount(0)).toBe(false);
    expect(parseAmount("0,00")).toBeNull();
  });
});
