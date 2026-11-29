import { describe, expect, it, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import { isWindowOpen } from "../../convex/lib/claimShape";
import {
  as,
  claimsApi,
  configureClaims,
  expectCode,
  newClaimInput,
  FIXED_NOW,
  FORBIDDEN_BODY,
  getClaims,
  NO_WINDOW,
  OPEN_UNTIL,
  postWindow,
  PURGE_SECRET,
  read,
  seedWorld,
  sendNew,
  setWindow,
  snapshot,
  TODAY,
  TOO_LARGE_BODY,
  useClaimsEnv,
  WINDOW_KEYS,
  WINDOW_MAX_BYTES,
  windowRows,
  windowSnapshot,
  newT,
  type R,
  type T,
} from "./_claims";

// WP49 §A2–A4 — de stand van de declaraties (open met een einddatum, of dicht).
//   §A2: tabel claimWindows, één rij per groep; open als vandaag in Nederland
//     niet na openUntil valt; geen rij is dicht (invariant 1, 3).
//   §A3: POST /claims/window met { openUntil } (lees-geheim; de weigeringen
//     zelf staan in access.test.ts): 413 boven 1 KiB, 400 voor de vorm en de
//     datum (niet vóór vandaag, niet na vandaag + 366 dagen), dan 200 met de
//     stand.
//   §A4: GET /claims krijgt het veld `window`; "v" blijft 1.
// Spec: docs/work-packages/WP49-declaraties-open-dicht.md §Spec-criticus aanvullingen.

useClaimsEnv();

const at = (ms: number) => vi.setSystemTime(ms);
const iso = (ms: number) => new Date(ms).toISOString();

/** Het veld `window` van GET /claims. */
async function windowFromGet(t: T): Promise<R> {
  const { status, body, text } = await read(await getClaims(t));
  expect(status, text).toBe(200);
  return body.window as R;
}

/** Een geldige zet-actie; geeft de body. */
async function setOk(t: T, openUntil: string | null): Promise<R> {
  const { status, body, text } = await read(await postWindow(t, { openUntil }));
  expect(status, `verwacht 200, kreeg ${status}: ${text}`).toBe(200);
  return body;
}

describe("§A3: openzetten en dichtzetten", () => {
  it("openzetten met een einddatum: 200 met de stand, en precies één rij voor de groep", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    const body = await setOk(t, "2026-12-15");
    expect(body).toEqual({ v: 1, ok: true, window: { openUntil: "2026-12-15", open: true, setAt: iso(FIXED_NOW) } });
    const rows = await windowRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ groupId: w.groups.club, openUntil: "2026-12-15", setAt: FIXED_NOW });
  });

  it("de rij heeft precies groupId, openUntil en setAt (A-keuze 1)", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    await setOk(t, "2026-12-15");
    const [row] = await windowRows(t);
    expect(Object.keys(row!).filter((k) => !k.startsWith("_")).sort()).toEqual(["groupId", "openUntil", "setAt"]);
  });

  it("dichtzetten met null: 200, open false; de rij blijft met openUntil null", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    await setOk(t, "2026-12-15");
    vi.setSystemTime(FIXED_NOW + 60_000);
    const body = await setOk(t, null);
    expect(body).toEqual({ v: 1, ok: true, window: { openUntil: null, open: false, setAt: iso(FIXED_NOW + 60_000) } });
    const rows = await windowRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ groupId: w.groups.club, openUntil: null, setAt: FIXED_NOW + 60_000 });
  });

  it("dichtzetten zonder stand: 200, en er is één rij met openUntil null", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    const body = await setOk(t, null);
    expect(body.window).toEqual({ openUntil: null, open: false, setAt: iso(FIXED_NOW) });
    expect(await windowRows(t)).toHaveLength(1);
  });

  it("open, dicht, open: nooit meer dan één rij voor de groep", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    await setOk(t, "2026-12-15");
    await setOk(t, null);
    await setOk(t, "2027-01-10");
    const rows = await windowRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.openUntil).toBe("2027-01-10");
  });

  it("A-keuze 6: dezelfde stand opnieuw: 200, en setAt is nu", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    await setOk(t, "2026-12-15");
    vi.setSystemTime(FIXED_NOW + 3_600_000);
    const body = await setOk(t, "2026-12-15");
    expect(body.window).toEqual({ openUntil: "2026-12-15", open: true, setAt: iso(FIXED_NOW + 3_600_000) });
    expect(await windowRows(t)).toHaveLength(1);
  });

  it("de groep staat op de deployment: alleen de rij van CLAIMS_GROUP_ID verandert", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const otherBefore = (await windowRows(t)).find((r) => r.groupId === w.groups.other);
    await setOk(t, null);
    const rows = await windowRows(t);
    expect(rows.find((r) => r.groupId === w.groups.club)!.openUntil).toBeNull();
    expect(rows.find((r) => r.groupId === w.groups.other)).toEqual(otherBefore);
    configureClaims(w.groups.other);
    await setOk(t, "2026-12-01");
    const after = await windowRows(t);
    expect(after.find((r) => r.groupId === w.groups.other)!.openUntil).toBe("2026-12-01");
    expect(after.find((r) => r.groupId === w.groups.club)!.openUntil).toBeNull();
  });

  it("query-parameters doen niets (ook een groupId niet)", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const res = await postWindow(t, { openUntil: null }, {}, `groupId=${w.groups.other}`);
    expect(res.status).toBe(200);
    const rows = await windowRows(t);
    expect(rows.find((r) => r.groupId === w.groups.club)!.openUntil).toBeNull();
    expect(rows.find((r) => r.groupId === w.groups.other)!.openUntil).toBe(OPEN_UNTIL);
  });

  it("de route raakt geen declaraties", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await sendNew(as.alice(t), w.groups.club);
    const before = await snapshot(t);
    await setOk(t, null);
    await setOk(t, "2026-12-20");
    expect(await snapshot(t)).toEqual(before);
  });

  it("antwoordt met JSON; de stand heeft precies openUntil, open en setAt", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    const res = await postWindow(t, { openUntil: TODAY });
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    const body = (await read(res)).body;
    expect(Object.keys(body).sort()).toEqual(["ok", "v", "window"]);
    expect(Object.keys(body.window as R).sort()).toEqual(WINDOW_KEYS);
  });

  it("een verwijderde groep van CLAIMS_GROUP_ID: 403, en er komt geen rij", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    await t.run(async (ctx) => {
      await ctx.db.delete(w.groups.club);
    });
    const { status, body } = await read(await postWindow(t, { openUntil: "2026-12-15" }));
    expect(status).toBe(403);
    expect(body).toEqual(FORBIDDEN_BODY);
    expect(await windowRows(t)).toEqual([]);
  });

  it("het purge-geheim zet niets (de rest van de weigeringen: access.test.ts)", async () => {
    const t = newT();
    await seedWorld(t);
    const before = await windowSnapshot(t);
    const { status, body } = await read(await postWindow(t, { openUntil: null }, { secret: PURGE_SECRET }));
    expect(status).toBe(403);
    expect(body).toEqual(FORBIDDEN_BODY);
    expect(await windowSnapshot(t)).toEqual(before);
  });
});

describe("§A3: de grenzen op de datum (A-keuze 4)", () => {
  it("vandaag mag: open tot en met vandaag", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    expect((await setOk(t, TODAY)).window).toMatchObject({ openUntil: TODAY, open: true });
  });

  it("gisteren en eerder: 400, er verandert niets", async () => {
    const t = newT();
    await seedWorld(t);
    const before = await windowSnapshot(t);
    for (const d of ["2026-11-26", "2026-01-01", "2000-01-01"]) {
      const { status, body } = await read(await postWindow(t, { openUntil: d }));
      expect(status, d).toBe(400);
      expect(body).toMatchObject({ v: 1, error: "invalid" });
    }
    expect(await windowSnapshot(t)).toEqual(before);
  });

  it("tot vandaag + 366 dagen mag; een dag later niet", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    expect((await setOk(t, "2027-11-28")).window).toMatchObject({ openUntil: "2027-11-28", open: true });
    const { status } = await read(await postWindow(t, { openUntil: "2027-11-29" }));
    expect(status).toBe(400);
    expect((await windowRows(t))[0]!.openUntil).toBe("2027-11-28");
  });

  it("vandaag is de datum in Nederland: na 00:00 Nederlandse tijd is de vorige dag verleden (wintertijd)", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    // 2026-11-27 23:30 UTC = 2026-11-28 00:30 in Nederland (CET).
    at(Date.UTC(2026, 10, 27, 23, 30));
    expect((await read(await postWindow(t, { openUntil: "2026-11-27" }))).status).toBe(400);
    expect((await setOk(t, "2026-11-28")).window).toMatchObject({ open: true });
    // 2026-11-27 22:30 UTC = 23:30 in Nederland: de 27e is nog vandaag.
    at(Date.UTC(2026, 10, 27, 22, 30));
    expect((await setOk(t, "2026-11-27")).window).toMatchObject({ open: true });
  });

  it("zomertijd: om 22:00 UTC begint in Nederland de volgende dag", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    at(Date.UTC(2026, 6, 1, 21, 59, 59, 999));
    expect((await setOk(t, "2026-07-01")).window).toMatchObject({ open: true });
    at(Date.UTC(2026, 6, 1, 22, 0, 0, 0));
    expect((await read(await postWindow(t, { openUntil: "2026-07-01" }))).status).toBe(400);
  });
});

describe("§A3: de vorm (400)", () => {
  const bad: Array<[string, unknown]> = [
    ["geen JSON", "{ kapot"],
    ["een lijst", [{ openUntil: null }]],
    ["een tekst", '"2026-12-15"'],
    ["null", "null"],
    ["leeg object (openUntil ontbreekt)", {}],
    ["een onbekend veld erbij", { openUntil: "2026-12-15", extra: 1 }],
    ["een groupId erbij", { openUntil: "2026-12-15", groupId: "x" }],
    ["openUntil een getal", { openUntil: 20261215 }],
    ["openUntil true", { openUntil: true }],
    ["openUntil een object", { openUntil: { date: "2026-12-15" } }],
    ["openUntil leeg", { openUntil: "" }],
    ["geen echte datum (30 februari)", { openUntil: "2027-02-30" }],
    ["geen echte datum (31 november)", { openUntil: "2026-11-31" }],
    ["maand 13", { openUntil: "2026-13-01" }],
    ["zonder voorloopnul", { openUntil: "2026-12-5" }],
    ["andere volgorde", { openUntil: "15-12-2026" }],
    ["met een tijd", { openUntil: "2026-12-15T12:00:00Z" }],
    ["met witruimte", { openUntil: " 2026-12-15" }],
  ];

  for (const [label, body] of bad) {
    it(`${label}: 400 { v: 1, error: "invalid", reason }, er verandert niets`, async () => {
      const t = newT();
      await seedWorld(t);
      const before = await windowSnapshot(t);
      const { status, body: out, text } = await read(await postWindow(t, body));
      expect(status, text).toBe(400);
      expect(Object.keys(out).sort()).toEqual(["error", "reason", "v"]);
      expect(out).toMatchObject({ v: 1, error: "invalid" });
      expect(typeof out.reason).toBe("string");
      expect(await windowSnapshot(t)).toEqual(before);
    });
  }

  it("de reden noemt geen waarde uit de body", async () => {
    const t = newT();
    await seedWorld(t);
    for (const value of ["2027-02-30", "2026-11-01", "2099-12-31", "zeer-geheim-woord"]) {
      const { status, body } = await read(await postWindow(t, { openUntil: value }));
      expect(status).toBe(400);
      expect(String(body.reason), value).not.toContain(value);
    }
    const { body } = await read(await postWindow(t, { openUntil: null, geheimVeld: "zeer-geheim-woord" }));
    expect(JSON.stringify(body)).not.toContain("geheimVeld");
    expect(JSON.stringify(body)).not.toContain("zeer-geheim-woord");
  });
});

describe("§A3: de grens van de body (A-keuze 3)", () => {
  it("boven 1 KiB: 413, er verandert niets", async () => {
    const t = newT();
    await seedWorld(t);
    const before = await windowSnapshot(t);
    const big = JSON.stringify({ openUntil: null }) + " ".repeat(WINDOW_MAX_BYTES);
    const { status, body } = await read(await postWindow(t, big));
    expect(status).toBe(413);
    expect(body).toEqual(TOO_LARGE_BODY);
    expect(await windowSnapshot(t)).toEqual(before);
  });

  it("te groot én kapot: 413", async () => {
    const t = newT();
    await seedWorld(t);
    expect((await postWindow(t, "{ kapot" + "x".repeat(WINDOW_MAX_BYTES))).status).toBe(413);
  });

  it("precies 1 KiB mag", async () => {
    const t = newT();
    await seedWorld(t);
    const core = JSON.stringify({ openUntil: null });
    const exact = core + " ".repeat(WINDOW_MAX_BYTES - core.length);
    expect(new TextEncoder().encode(exact).byteLength).toBe(WINDOW_MAX_BYTES);
    expect((await postWindow(t, exact)).status).toBe(200);
  });
});

describe("§A2: de datumregel, gezien via GET /claims", () => {
  it("open tot en met de einddatum, tot 24:00 in Nederland (wintertijd)", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    await setOk(t, TODAY);
    at(Date.UTC(2026, 10, 27, 22, 59, 59, 999));
    expect(await windowFromGet(t)).toMatchObject({ openUntil: TODAY, open: true });
    at(Date.UTC(2026, 10, 27, 23, 0, 0, 0));
    expect(await windowFromGet(t)).toMatchObject({ openUntil: TODAY, open: false });
  });

  it("zomertijd: dicht om 22:00 UTC na de einddatum", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    at(Date.UTC(2026, 5, 20, 10));
    await setWindow(t, w.groups.club, "2026-07-01");
    at(Date.UTC(2026, 6, 1, 21, 59, 59, 999));
    expect(await windowFromGet(t)).toMatchObject({ open: true });
    at(Date.UTC(2026, 6, 1, 22, 0, 0, 0));
    expect(await windowFromGet(t)).toMatchObject({ open: false });
  });

  it("de einddatum blijft zichtbaar voor het clubboek als hij voorbij is", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    await setWindow(t, w.groups.club, "2026-11-20");
    expect(await windowFromGet(t)).toEqual({ openUntil: "2026-11-20", open: false, setAt: iso(FIXED_NOW) });
  });
});

describe("§A4: GET /claims krijgt het veld window", () => {
  it("zonder stand: { v: 1, window: dicht, claims: [] }", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    const { status, body } = await read(await getClaims(t));
    expect(status).toBe(200);
    expect(body).toEqual({ v: 1, window: NO_WINDOW, claims: [] });
  });

  it("open: de stand met openUntil, open true en setAt in ISO 8601 UTC", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    await setOk(t, "2026-12-15");
    const { body } = await read(await getClaims(t));
    expect(Object.keys(body).sort()).toEqual(["claims", "v", "window"]);
    expect(body.v).toBe(1);
    expect(body.window).toEqual({ openUntil: "2026-12-15", open: true, setAt: iso(FIXED_NOW) });
  });

  it("dichtgezet: openUntil null, open false, setAt van het dichtzetten", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    await setOk(t, "2026-12-15");
    vi.setSystemTime(FIXED_NOW + 1000);
    await setOk(t, null);
    expect(await windowFromGet(t)).toEqual({ openUntil: null, open: false, setAt: iso(FIXED_NOW + 1000) });
  });

  it("de stand van de groep van CLAIMS_GROUP_ID, niet die van een andere groep", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    await setWindow(t, w.groups.other, "2026-12-01");
    expect(await windowFromGet(t)).toEqual(NO_WINDOW);
    configureClaims(w.groups.other);
    expect(await windowFromGet(t)).toMatchObject({ openUntil: "2026-12-01", open: true });
  });

  it("de declaraties zelf blijven zoals in WP45", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const id = await sendNew(as.alice(t), w.groups.club);
    const { body } = await read(await getClaims(t));
    expect((body.claims as R[]).map((c) => c.id)).toEqual([id]);
    expect(body.window).toMatchObject({ openUntil: OPEN_UNTIL, open: true });
  });
});

// --- fix-cyclus 1 (H1–H4, H6) ---------------------------------------------------------

describe("H1: dezelfde stand opnieuw ververst setAt in de rij en in GET /claims", () => {
  it("de rij en GET /claims tonen de nieuwe setAt", async () => {
    const t = newT();
    await seedWorld(t, { windows: false });
    await setOk(t, "2026-12-15");
    const later = FIXED_NOW + 2 * 3_600_000;
    vi.setSystemTime(later);
    await setOk(t, "2026-12-15");
    const rows = await windowRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ openUntil: "2026-12-15", setAt: later });
    expect(await windowFromGet(t)).toEqual({ openUntil: "2026-12-15", open: true, setAt: iso(later) });
  });
});

describe("H2: de interne query geeft de ruwe stand; de route rekent open uit", () => {
  it("listForClubbook: window is precies { openUntil, setAt } (ms), zonder open", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    await setWindow(t, w.groups.club, "2026-11-20");
    const out = (await t.query(internal.expenseClaims.listForClubbook, { groupId: w.groups.club })) as R;
    expect(out.window).toEqual({ openUntil: "2026-11-20", setAt: FIXED_NOW });
  });

  it("listForClubbook zonder stand: window { openUntil: null, setAt: null }", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    const out = (await t.query(internal.expenseClaims.listForClubbook, { groupId: w.groups.club })) as R;
    expect(out.window).toEqual({ openUntil: null, setAt: null });
  });

  it("de route geeft nog steeds { openUntil, open, setAt } met setAt in ISO", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    await setWindow(t, w.groups.club, TODAY);
    expect(await windowFromGet(t)).toEqual({ openUntil: TODAY, open: true, setAt: iso(FIXED_NOW) });
  });
});

describe("H3: de interne mutation controleert de datum met zijn eigen klok", () => {
  const setDirect = (t: T, groupId: string, openUntil: string | null) =>
    t.mutation(internal.expenseClaims.setWindowFromClubbook, {
      groupId: groupId as never,
      openUntil,
    }) as Promise<R>;

  it("een datum die bij de mutation al voorbij is: invalid, niets opgeslagen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const before = await windowSnapshot(t);
    // De route las nog 27 november; de mutation loopt net na middernacht in Nederland.
    vi.setSystemTime(Date.UTC(2026, 10, 27, 23, 0, 0, 0));
    const out = await setDirect(t, w.groups.club, TODAY);
    expect(out.kind).toBe("invalid");
    expect(await windowSnapshot(t)).toEqual(before);
  });

  it("ook een datum ver voorbij de bovengrens of geen echte datum: invalid, niets opgeslagen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const before = await windowSnapshot(t);
    for (const d of ["2027-11-29", "2027-02-30", "9999", ""]) {
      expect((await setDirect(t, w.groups.club, d)).kind, d).toBe("invalid");
    }
    expect(await windowSnapshot(t)).toEqual(before);
  });

  it("vandaag en null: ok, en opgeslagen", async () => {
    const t = newT();
    const w = await seedWorld(t);
    expect((await setDirect(t, w.groups.club, TODAY)).kind).toBe("ok");
    expect((await windowRows(t)).find((r) => r.groupId === w.groups.club)!.openUntil).toBe(TODAY);
    expect((await setDirect(t, w.groups.club, null)).kind).toBe("ok");
    expect((await windowRows(t)).find((r) => r.groupId === w.groups.club)!.openUntil).toBeNull();
  });

  it("H4: een verwijderde groep: refused, niets opgeslagen", async () => {
    const t = newT();
    const w = await seedWorld(t, { windows: false });
    await t.run(async (ctx) => {
      await ctx.db.delete(w.groups.club);
    });
    for (const d of ["2026-12-15", null]) {
      expect((await setDirect(t, w.groups.club, d)).kind).toBe("refused");
    }
    expect(await windowRows(t)).toEqual([]);
  });
});

describe("H6: een rij met een ongeldige openUntil is dicht", () => {
  it("isWindowOpen: geen echte datum jjjj-mm-dd is dicht, ook als hij 'later' sorteert", () => {
    for (const bad of ["9999", "2027-02-30", "2026-13-01", "abc", "", " 2026-12-15", "2026-12-15T00:00", "2026-12-5"]) {
      expect(isWindowOpen(bad, FIXED_NOW), JSON.stringify(bad)).toBe(false);
    }
    expect(isWindowOpen("2026-12-15", FIXED_NOW)).toBe(true);
    expect(isWindowOpen(TODAY, FIXED_NOW)).toBe(true);
    expect(isWindowOpen("2026-11-26", FIXED_NOW)).toBe(false);
    expect(isWindowOpen(null, FIXED_NOW)).toBe(false);
  });

  it("zo'n rij (drift) in de database: GET /claims open false, overview dicht, versturen CLAIMS_CLOSED", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await setWindow(t, w.groups.club, "9999");
    expect(await windowFromGet(t)).toMatchObject({ open: false });
    expect(await as.alice(t).query(claimsApi.overview, { groupId: w.groups.club })).toEqual({
      open: false,
      openUntil: null,
      hasClaims: false,
    });
    await expectCode(as.alice(t).mutation(claimsApi.submitNew, newClaimInput(w.groups.club)), "CLAIMS_CLOSED");
  });
});
