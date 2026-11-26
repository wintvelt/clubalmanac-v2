import { describe, expect, it, vi } from "vitest";
import {
  claim,
  finish,
  image,
  inClub,
  MODEL,
  newT,
  person,
  postJson,
  result,
  SECRET,
  SECRET_HEADER,
  seedPhoto,
  seedWorld,
  startRun,
  startRunOk,
  useFacesEnv,
  face,
  LEFT,
  type Opts,
  type T,
} from "./_faces";

// WP43 §A7 — de routes van de service, achter één geheim.
//   Invariant 10: alleen met het geheim, en daarmee alleen te verwerken foto's
//   ophalen en resultaten schrijven.
//   Invariant 11: vergelijking in constante tijd (lib/constantTime.ts), één
//   weigering voor elke oorzaak, het geheim nooit in een antwoord, fout of log.
//   A7.1: bij een weigering wordt niets van het verzoek bekeken.
//   Geen CORS.

useFacesEnv();

type Call = { label: string; send: (t: T, opts: Opts) => Promise<Response> };

/** Elke route, met een verzoek dat met het juiste geheim geldig zou zijn. */
const CALLS: Call[] = [
  { label: "POST /faces/runs", send: (t, o) => startRun(t, o) },
  { label: "POST /faces/claim", send: (t, o) => claim(t, "run-onbekend", 10, o) },
  { label: "GET /faces/image", send: (t, o) => image(t, "run-onbekend", "foto-onbekend", o) },
  {
    label: "POST /faces/result",
    send: (t, o) => result(t, { runId: "run-onbekend", photoId: "foto-onbekend", model: MODEL, faces: [] }, o),
  },
  { label: "POST /faces/finish", send: (t, o) => finish(t, "run-onbekend", o) },
];

const OTHER = `${SECRET.slice(0, -1)}${SECRET.endsWith("0") ? "1" : "0"}`;

type Refusal = { label: string; env: () => void; opts: Opts };

const REFUSALS: Refusal[] = [
  { label: "geen FACES_SECRET op de deployment", env: () => delete process.env.FACES_SECRET, opts: {} },
  {
    label: "lege FACES_SECRET, leeg geheim in de header",
    env: () => (process.env.FACES_SECRET = ""),
    opts: { secret: "" },
  },
  {
    label: "FACES_SECRET korter dan 32 tekens, ook met precies dat geheim",
    env: () => (process.env.FACES_SECRET = SECRET.slice(0, 31)),
    opts: { secret: SECRET.slice(0, 31) },
  },
  { label: "geen header", env: () => {}, opts: { secret: null } },
  { label: "een fout geheim", env: () => {}, opts: { secret: OTHER } },
  { label: "alleen het begin van het geheim", env: () => {}, opts: { secret: SECRET.slice(0, 40) } },
  { label: "een verlengd geheim", env: () => {}, opts: { secret: `${SECRET}0` } },
  { label: "Bearer ervoor", env: () => {}, opts: { secret: `Bearer ${SECRET}` } },
  {
    label: "het juiste geheim alleen in Authorization",
    env: () => {},
    opts: { secret: null, headers: { Authorization: `Bearer ${SECRET}` } },
  },
  {
    label: "het geheim van WP41 in de header van WP41",
    env: () => (process.env.FINANCE_SECRET = SECRET),
    opts: { secret: null, headers: { "X-Clubboek-Secret": SECRET } },
  },
];

async function refusalOf(t: T, call: Call, opts: Opts): Promise<{ status: number; body: string }> {
  const res = await call.send(t, opts);
  return { status: res.status, body: await res.text() };
}

describe("A7.1: één weigering voor elke oorzaak, op elke route", () => {
  for (const call of CALLS) {
    describe(call.label, () => {
      it.each(REFUSALS)("$label: 403, dezelfde body als bij een fout geheim", async ({ env, opts }) => {
        const t = newT();
        await seedWorld(t);
        const reference = await refusalOf(t, call, { secret: OTHER });
        expect(reference.status).toBe(403);
        env();
        const got = await refusalOf(t, call, opts);
        delete process.env.FINANCE_SECRET;
        expect(got.status).toBe(403);
        expect(got.body).toBe(reference.body);
      });
    });
  }

  it("de weigering noemt geen env-var, geen header en geen geheim", async () => {
    const t = newT();
    await seedWorld(t);
    for (const call of CALLS) {
      const { body } = await refusalOf(t, call, { secret: OTHER });
      expect(body).not.toContain(SECRET);
      expect(body).not.toContain(OTHER);
      expect(body).not.toMatch(/FACES_SECRET|X-Faces-Secret/i);
    }
  });
});

describe("A7.1: zonder geldige toegang wordt het verzoek niet bekeken", () => {
  it("een kapotte body met een fout geheim: 403, geen 400", async () => {
    const t = newT();
    await seedWorld(t);
    for (const path of ["/faces/claim", "/faces/result", "/faces/finish"]) {
      const res = await postJson(t, path, "{kapot", { secret: OTHER });
      expect(res.status, path).toBe(403);
    }
  });

  it("een te grote body met een fout geheim: 403, geen 413", async () => {
    const t = newT();
    await seedWorld(t);
    const big = JSON.stringify({ runId: "x", photoId: "y", model: MODEL, faces: [], pad: "a".repeat(400 * 1024) });
    const res = await postJson(t, "/faces/result", big, { secret: OTHER });
    expect(res.status).toBe(403);
  });

  it("een weigering schrijft niets en begint geen run", async () => {
    const t = newT();
    await seedWorld(t);
    const refused = await startRun(t, { secret: OTHER });
    expect(refused.status).toBe(403);
    // Met het juiste geheim kan direct een run beginnen: er loopt er geen.
    await startRunOk(t);
  });
});

describe("invariant 11: het geheim lekt niet", () => {
  it("geen antwoord, header of log bevat het geheim, ook niet bij een volledige run", async () => {
    const t = newT();
    const w = await seedWorld(t);
    const { photoId } = await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const logs: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(" "));
      });
    }
    const seen: string[] = [];
    const record = async (res: Response) => {
      seen.push(String(res.status), JSON.stringify([...res.headers.entries()]), await res.clone().text());
      return res;
    };
    const start = await record(await startRun(t));
    const runId = (JSON.parse(await start.text()) as { runId: string }).runId;
    await record(await claim(t, runId));
    await record(await image(t, runId, photoId));
    await record(
      await result(t, { runId, photoId, model: MODEL, faces: [face(LEFT, person(1))] }),
    );
    await record(await finish(t, runId));
    await record(await startRun(t, { secret: OTHER }));
    for (const text of [...seen, ...logs]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(SECRET.slice(0, 16));
    }
  });
});

describe("geen CORS: de routes zijn niet voor een browser", () => {
  it("geen Access-Control-headers, ook niet met een Origin", async () => {
    const t = newT();
    await seedWorld(t);
    for (const call of CALLS) {
      const res = await call.send(t, { headers: { Origin: "https://app.clubalmanac.com" } });
      const cors = [...res.headers.keys()].filter((k) => k.toLowerCase().startsWith("access-control-"));
      expect(cors, call.label).toEqual([]);
    }
  });

  it("OPTIONS op de paden geeft geen toestemming voor een browser", async () => {
    const t = newT();
    await seedWorld(t);
    for (const path of ["/faces/runs", "/faces/claim", "/faces/image", "/faces/result", "/faces/finish"]) {
      const res = await t.fetch(path, {
        method: "OPTIONS",
        headers: {
          Origin: "https://app.clubalmanac.com",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": SECRET_HEADER,
        },
      });
      expect(res.headers.get("access-control-allow-origin"), path).toBeNull();
      expect(res.headers.get("access-control-allow-headers"), path).toBeNull();
    }
  });
});

describe("andere methodes geven geen gegevens", () => {
  it("GET op de POST-routes en POST op de beeld-route: geen 200", async () => {
    const t = newT();
    const w = await seedWorld(t);
    await seedPhoto(t, w.users.alice, { albums: inClub(w) });
    const runId = await startRunOk(t);
    for (const path of ["/faces/runs", "/faces/claim", "/faces/result", "/faces/finish"]) {
      const res = await t.fetch(path, { method: "GET", headers: { [SECRET_HEADER]: SECRET } });
      expect(res.status, `GET ${path}`).not.toBe(200);
    }
    const res = await t.fetch(`/faces/image?run=${runId}&photo=x`, {
      method: "POST",
      headers: { [SECRET_HEADER]: SECRET },
    });
    expect(res.status).not.toBe(200);
  });
});
