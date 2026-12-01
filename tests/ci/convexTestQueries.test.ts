import { convexTest } from "convex-test";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { describe, expect, it } from "vitest";
import { modules } from "../_helpers/modules";

// WP58 — CI weer snel. Spec: docs/work-packages/WP58-ci-sneller.md
// §Spec-criticus aanvullingen, A2.
//
// De versnelling van convex-test verandert hoe hij de documenten van een
// tabel vindt. Wat een query teruggeeft, mag daardoor niet veranderen: dezelfde
// documenten, in dezelfde volgorde, ook na wissen en wijzigen in andere
// transacties, en met de eigen writes van de lopende transactie. Groen vóór
// én na de versnelling; anders toetsen alle tests op convex-test iets anders
// dan voorheen (invariant 4).

const schema = defineSchema({
  a: defineTable({ k: v.string(), n: v.number() }).index("by_k", ["k"]),
  b: defineTable({ n: v.number() }),
  c: defineTable({ k: v.string(), n: v.number() }).index("by_k", ["k"]),
});

type Doc = { _id: string; k?: string; n: number };
type Row = { id: string; k?: string; n: number };

const newT = () => convexTest({ schema, modules });
type T = ReturnType<typeof newT>;

const rows = (docs: Doc[]): Row[] => docs.map((d) => ({ id: d._id, ...(d.k !== undefined ? { k: d.k } : {}), n: d.n }));

/** Drie tabellen door elkaar gevuld, over meerdere transacties; daarna wissen en wijzigen. */
async function mixed(t: T) {
  const model = { a: [] as Row[], b: [] as Row[], c: [] as Row[] };
  for (let round = 0; round < 4; round++) {
    const made = await t.run(async (ctx) => {
      const out: { table: "a" | "b" | "c"; row: Row }[] = [];
      for (let i = 0; i < 25; i++) {
        const n = round * 100 + i;
        const k = ["x", "y", "z"][n % 3]!;
        if (i % 3 === 0) out.push({ table: "a", row: { id: await ctx.db.insert("a", { k, n }), k, n } });
        else if (i % 3 === 1) out.push({ table: "b", row: { id: await ctx.db.insert("b", { n }), n } });
        else out.push({ table: "c", row: { id: await ctx.db.insert("c", { k, n }), k, n } });
      }
      return out;
    });
    for (const { table, row } of made) model[table].push(row);
  }
  // Wissen en wijzigen, in een eigen transactie.
  const gone = [model.a[1]!.id, model.a[5]!.id, model.c[0]!.id];
  const moved = model.a[2]!;
  await t.run(async (ctx) => {
    for (const id of gone) await ctx.db.delete(id as never);
    await ctx.db.patch(moved.id as never, { k: "w" } as never);
  });
  model.a = model.a.filter((r) => !gone.includes(r.id)).map((r) => (r.id === moved.id ? { ...r, k: "w" } : r));
  model.c = model.c.filter((r) => !gone.includes(r.id));
  return model;
}

describe("A2: een query ziet precies de documenten van zijn tabel", () => {
  it("na inserts in drie tabellen door elkaar, wissen en wijzigen: elke tabel precies zijn eigen documenten, in volgorde", async () => {
    const t = newT();
    const model = await mixed(t);
    for (const table of ["a", "b", "c"] as const) {
      const got = await t.run(async (ctx) => rows((await ctx.db.query(table).collect()) as Doc[]));
      expect(got, `tabel ${table}`).toEqual(model[table]);
      const desc = await t.run(async (ctx) => rows((await ctx.db.query(table).order("desc").collect()) as Doc[]));
      expect(desc, `tabel ${table}, nieuwste eerst`).toEqual([...model[table]].reverse());
    }
  });

  it("een index-range: dezelfde documenten in de volgorde van de index, ook na een wijziging van de sleutel", async () => {
    const t = newT();
    const model = await mixed(t);
    for (const k of ["w", "x", "y", "z"]) {
      const got = await t.run(async (ctx) =>
        rows((await ctx.db.query("a").withIndex("by_k", (q) => q.eq("k", k)).collect()) as Doc[]),
      );
      expect(got, `a.by_k = ${k}`).toEqual(model.a.filter((r) => r.k === k));
    }
    const all = await t.run(async (ctx) => rows((await ctx.db.query("a").withIndex("by_k").collect()) as Doc[]));
    const byK = [...model.a].sort((p, q) => (p.k! < q.k! ? -1 : p.k! > q.k! ? 1 : 0));
    expect(all, "a.by_k, alles: op k, dan op aanmaak").toEqual(byK);
  });

  it("pagineren geeft dezelfde reeks als collect, elk document één keer", async () => {
    const t = newT();
    const model = await mixed(t);
    const seen: Row[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 100; page++) {
      const res: { page: Doc[]; isDone: boolean; continueCursor: string } = await t.run(
        async (ctx) => (await ctx.db.query("a").paginate({ numItems: 4, cursor })) as never,
      );
      seen.push(...rows(res.page));
      if (res.isDone) break;
      cursor = res.continueCursor;
    }
    expect(seen).toEqual(model.a);
  });

  it("binnen een transactie: de eigen inserts, wissingen en wijzigingen tellen mee; na een fout is alles terug", async () => {
    const t = newT();
    const model = await mixed(t);
    const [first, second] = model.a;
    const inside = await t.run(async (ctx) => {
      const fresh = await ctx.db.insert("a", { k: "x", n: 999 });
      await ctx.db.delete(first!.id as never);
      await ctx.db.patch(second!.id as never, { n: -1 } as never);
      return {
        fresh,
        rows: rows((await ctx.db.query("a").collect()) as Doc[]),
        x: rows((await ctx.db.query("a").withIndex("by_k", (q) => q.eq("k", "x")).collect()) as Doc[]),
        b: rows((await ctx.db.query("b").collect()) as Doc[]),
      };
    });
    const expected = [
      ...model.a.filter((r) => r.id !== first!.id).map((r) => (r.id === second!.id ? { ...r, n: -1 } : r)),
      { id: inside.fresh, k: "x", n: 999 },
    ];
    expect(inside.rows).toEqual(expected);
    expect(inside.x).toEqual(expected.filter((r) => r.k === "x"));
    expect(inside.b, "een andere tabel ziet de writes op a niet").toEqual(model.b);

    // Een transactie die faalt, laat niets achter.
    const before = await t.run(async (ctx) => rows((await ctx.db.query("a").collect()) as Doc[]));
    await expect(
      t.run(async (ctx) => {
        await ctx.db.insert("a", { k: "y", n: 12345 });
        await ctx.db.delete(before[0]!.id as never);
        throw new Error("terug");
      }),
    ).rejects.toThrow("terug");
    expect(await t.run(async (ctx) => rows((await ctx.db.query("a").collect()) as Doc[]))).toEqual(before);
  });

  it("een gewist document komt nergens meer terug, ook niet na nieuwe inserts in dezelfde tabel", async () => {
    const t = newT();
    const id = await t.run(async (ctx) => await ctx.db.insert("b", { n: 1 }));
    await t.run(async (ctx) => {
      await ctx.db.delete(id);
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 10; i++) await ctx.db.insert("b", { n: 2 + i });
    });
    const after = await t.run(async (ctx) => ({
      get: await ctx.db.get(id),
      ids: (await ctx.db.query("b").collect()).map((d) => d._id as string),
    }));
    expect(after.get).toBeNull();
    expect(after.ids).not.toContain(id);
    expect(after.ids).toHaveLength(10);
  });
});
