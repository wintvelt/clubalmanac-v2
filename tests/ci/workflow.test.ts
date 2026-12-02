import { readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import vitestConfig from "../../vitest.config";
import { parseYaml, type Yaml } from "./_yaml";

// WP58 — CI weer snel. Spec: docs/work-packages/WP58-ci-sneller.md
// §Spec-criticus aanvullingen, A4 en A5.
//
// Getoetst op de vorm van .github/workflows/ci.yml, package.json en
// vitest.config.ts, niet door de workflow te draaien. Of een run echt binnen
// ±5 minuten groen is en of een tweede push de eerste stopt: de gate.
//
// De ruleset op `main` eist de check `test`. GitHub telt een overgeslagen
// job als geslaagd, ook als hij is overgeslagen omdat een job waar hij op
// wacht faalde; een check die nooit verschijnt (workflow niet gestart),
// blokkeert de PR voorgoed. Daarom: de workflow start bij elke PR, `test`
// bestaat altijd, en niets dat tests draait kan stil worden overgeslagen.

const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

type Obj = { [key: string]: Yaml };
type Step = Obj & { run?: string; if?: string; "working-directory"?: string };
type Job = Obj & { name?: string; needs?: string | string[]; if?: string; steps?: Step[] };

const asObj = (y: Yaml | undefined): Obj => (y && typeof y === "object" && !Array.isArray(y) ? y : {});

function workflow(): Obj {
  return asObj(parseYaml(readFileSync(root(".github/workflows/ci.yml"), "utf8")));
}

function jobs(): Record<string, Job> {
  return asObj(workflow().jobs) as Record<string, Job>;
}

/** De naam van de check die een job op een PR geeft. */
const checkName = (id: string, job: Job) => (typeof job.name === "string" ? job.name : id);

function needsOf(job: Job): string[] {
  if (job.needs === undefined) return [];
  return Array.isArray(job.needs) ? job.needs.map(String) : [String(job.needs)];
}

/** De job die de check `test` geeft. */
function testJob(): [string, Job] {
  const found = Object.entries(jobs()).filter(([id, job]) => checkName(id, job) === "test");
  expect(found.map(([id]) => id), "jobs met de check-naam `test`").toHaveLength(1);
  return found[0]!;
}

/** `test` zelf plus alles waar hij (via needs) op wacht. */
function guarded(): Set<string> {
  const all = jobs();
  const [id] = testJob();
  const out = new Set<string>();
  const visit = (j: string) => {
    if (out.has(j)) return;
    out.add(j);
    for (const n of needsOf(all[j] ?? {})) visit(n);
  };
  visit(id);
  return out;
}

const runsTests = (s: Step) => typeof s.run === "string" && /\bnpm (run )?test\b|\bvitest\b|\bnpm run typecheck\b|\btsc\b/.test(s.run);

/** Elke stap die test of typecheckt, met zijn job en zijn map (root of app). */
function testSteps(): { job: string; step: Step; dir: string }[] {
  const out: { job: string; step: Step; dir: string }[] = [];
  for (const [id, job] of Object.entries(jobs())) {
    const dirOfJob = String(asObj(asObj(job.defaults).run)["working-directory"] ?? ".");
    for (const step of job.steps ?? []) {
      if (!runsTests(step)) continue;
      out.push({ job: id, step, dir: String(step["working-directory"] ?? dirOfJob).replace(/^\.\//, "").replace(/\/$/, "") || "." });
    }
  }
  return out;
}

// --- A4: de check `test` en wat hij dekt ------------------------------------------------

describe("A4: elke PR krijgt de check `test` (de ruleset op main)", () => {
  it("de workflow start bij elke pull request (geen paths-, paths-ignore- of branches-filter) en bij een push naar main", () => {
    const on = asObj(workflow().on);
    expect("pull_request" in on, "on: pull_request").toBe(true);
    const pr = asObj(on.pull_request);
    for (const filter of ["paths", "paths-ignore", "branches", "branches-ignore", "types"]) {
      expect(pr[filter], `on.pull_request.${filter}: dan verschijnt \`test\` niet bij elke PR`).toBeUndefined();
    }
    const push = asObj(on.push);
    expect(push.branches, "on.push.branches").toContain("main");
    expect(push.paths, "on.push.paths").toBeUndefined();
    expect(push["paths-ignore"], "on.push.paths-ignore").toBeUndefined();
  });

  it("precies één job geeft de check `test`, en het is geen matrix (die geeft `test (1)`, `test (2)`, …)", () => {
    const [id, job] = testJob();
    expect("matrix" in asObj(job.strategy), `${id}: een matrix geeft geen check die precies \`test\` heet`).toBe(false);
    expect(checkName(id, job), "een naam met ${{ … }} is geen vaste check-naam").not.toMatch(/\$\{\{/);
  });

  it("typecheck en tests in de root én in app/ hangen allemaal onder `test`", () => {
    const covered = guarded();
    const steps = testSteps().filter((s) => covered.has(s.job));
    const has = (dir: string, re: RegExp) => steps.some((s) => s.dir === dir && re.test(s.step.run!));
    expect(has(".", /\bnpm test\b|\bnpm run test\b/), "root: npm test").toBe(true);
    expect(has(".", /\bnpm run typecheck\b/), "root: npm run typecheck").toBe(true);
    expect(has("app", /\bnpm test\b|\bnpm run test\b/), "app: npm test").toBe(true);
    expect(has("app", /\bnpm run typecheck\b/), "app: npm run typecheck").toBe(true);
  });

  it("geen job buiten `test`: elke job is `test` of iets waar `test` op wacht", () => {
    const covered = guarded();
    const outside = Object.keys(jobs()).filter((id) => !covered.has(id));
    expect(outside, "jobs waarvan een fout de merge niet tegenhoudt").toEqual([]);
  });
});

describe("A4: niets dat tests draait, wordt stil overgeslagen (invariant 2)", () => {
  it("geen `if` op een stap die test of typecheckt", () => {
    const conditional = testSteps()
      .filter((s) => s.step.if !== undefined)
      .map((s) => `${s.job}: ${s.step.run!.trim()} (if: ${String(s.step.if)})`);
    expect(conditional).toEqual([]);
  });

  it("geen `if` op een job met tests (behalve `test` als poort, zie hieronder)", () => {
    const [gate] = testJob();
    const withTests = new Set(testSteps().map((s) => s.job));
    const conditional = Object.entries(jobs())
      .filter(([id, job]) => withTests.has(id) && id !== gate && job.if !== undefined)
      .map(([id, job]) => `${id} (if: ${String(job.if)})`);
    expect(conditional).toEqual([]);
  });

  it("geen continue-on-error en geen `|| true` (of `|| exit 0`) achter een test", () => {
    const offenders: string[] = [];
    for (const [id, job] of Object.entries(jobs())) {
      if (job["continue-on-error"] !== undefined && job["continue-on-error"] !== false) offenders.push(`${id}: continue-on-error`);
      for (const step of job.steps ?? []) {
        if (step["continue-on-error"] !== undefined && step["continue-on-error"] !== false) {
          offenders.push(`${id}: continue-on-error op ${String(step.run ?? step.uses ?? step.name)}`);
        }
      }
    }
    for (const s of testSteps()) {
      if (/\|\|\s*(true|:|exit 0)\b/.test(s.step.run!)) offenders.push(`${s.job}: ${s.step.run!.trim()}`);
    }
    expect(offenders).toEqual([]);
  });

  it("is `test` een poort (needs), dan draait hij altijd en faalt hij als een job waar hij op wacht niet slaagde", () => {
    const [, gate] = testJob();
    const needs = needsOf(gate);
    if (needs.length === 0) return; // `test` draait zelf alles: niets te poorten.
    // Zonder always() wordt `test` overgeslagen als een job faalt, en een
    // overgeslagen check telt als geslaagd. Ook `!cancelled()` is niet genoeg:
    // na een handmatige stop slaat `test` over en is de PR te mergen.
    expect(String(gate.if ?? ""), "`test` met needs zonder `if: always()`").toMatch(/\balways\(\)/);
    // Per stap (en de `if` van de job) één stuk tekst: de `if` en het script samen.
    const chunks = [String(gate.if ?? ""), ...(gate.steps ?? []).map((s) => `${String(s.if ?? "")}\n${String(s.run ?? "")}`)];
    for (const n of needs) {
      const ref = (t: string) => t.includes(`needs.${n}.result`) || /needs\.\*\.result/.test(t);
      expect(chunks.some(ref), `\`test\` kijkt niet naar de uitkomst van ${n}`).toBe(true);
      // Fix-cyclus 1 (S1): falen bij alles behalve success. Een vergelijking op
      // `== "failure"` laat cancelled en skipped door, en die tellen als geslaagd.
      const failsUnlessSuccess = chunks.some((chunk) => {
        if (!ref(chunk) || !/\bexit 1\b/.test(chunk)) return false;
        const lines = chunk.split("\n");
        // `needs.<job>.result != success` (of `-ne`) op één regel, met exit 1 op die
        // regel of de twee regels erna; of als `if` van de stap, met exit 1 in het script.
        const ne = lines.some(
          (l, i) =>
            ref(l) &&
            /(!=|-ne)\s*\\?["']?success\b/.test(l) &&
            (i === 0 || lines.slice(i, i + 3).some((x) => /\bexit 1\b/.test(x))),
        );
        if (ne) return true;
        // `= success … || exit 1` op één regel.
        if (lines.some((l) => ref(l) && /[^!=<>]==?\s*\\?["']?success\b/.test(l) && /\|\|\s*exit 1\b/.test(l))) return true;
        // contains(needs.*.result, …) op alle drie de andere uitkomsten.
        return /contains\(\s*needs\.\*\.result/.test(chunk) && ["failure", "cancelled", "skipped"].every((r) => chunk.includes(r));
      });
      expect(
        failsUnlessSuccess,
        `\`test\` faalt niet bij elke andere uitkomst dan success van ${n} (ook cancelled en skipped; \`== "failure"\` is niet genoeg)`,
      ).toBe(true);
    }
  });
});

/** De waarden van een matrix-variabele van een job (`strategy.matrix.<name>`). */
function matrixValues(job: Job, name: string): string[] | null {
  const values = asObj(asObj(job.strategy).matrix)[name];
  return Array.isArray(values) ? values.map(String) : null;
}

/** `${{ matrix.x }}` → de waarden van x; een getal → dat getal. */
function resolve(job: Job, part: string): string[] | null {
  const m = /^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/.exec(part.trim());
  if (m) return matrixValues(job, m[1]!);
  return /^\d+$/.test(part.trim()) ? [part.trim()] : null;
}

describe("A4: verdeeld over jobs, dan samen precies alles (invariant 2)", () => {
  it("elke `--shard=i/n` hoort bij een volledige reeks: samen draaien de delen 1 tot en met n", () => {
    const shards = new Map<string, Set<string>>();
    for (const { job, step } of testSteps()) {
      const token = /--shard[= ]"?((?:\$\{\{[^}]*\}\}|[^\s"/])+)\/((?:\$\{\{[^}]*\}\}|[^\s"])+)/g;
      for (const m of step.run!.matchAll(token)) {
        const j = jobs()[job]!;
        const index = resolve(j, m[1]!);
        const count = resolve(j, m[2]!);
        expect(index, `${job}: deel ${m[1]} niet te bepalen`).not.toBeNull();
        expect(count, `${job}: aantal ${m[2]} niet te bepalen`).not.toBeNull();
        expect(count, `${job}: het aantal delen verschilt per job in de matrix`).toHaveLength(1);
        const key = `${step["working-directory"] ?? "."}:${count![0]}`;
        const set = shards.get(key) ?? new Set<string>();
        for (const i of index!) set.add(i);
        shards.set(key, set);
      }
    }
    for (const [key, set] of shards) {
      const n = Number(key.split(":").pop());
      const want = Array.from({ length: n }, (_, k) => String(k + 1));
      expect([...set].sort(), `delen van ${key}: samen moeten ze 1..${n} zijn`).toEqual(want.sort());
    }
  });

  it("een matrix-job met tests valt niet stil om: fail-fast mag, maar geen continue-on-error per deel", () => {
    for (const [id, job] of Object.entries(jobs())) {
      const strategy = asObj(job.strategy);
      if (!("matrix" in strategy)) continue;
      expect(job["continue-on-error"] ?? false, `${id}: continue-on-error`).toBe(false);
    }
  });
});

// --- A4: oude runs stoppen ---------------------------------------------------------------

describe("A4: een nieuwe push stopt de lopende run van dezelfde branch (invariant 3)", () => {
  it("concurrency op het niveau van de workflow: per workflow en per branch of PR, met cancel-in-progress", () => {
    const c = workflow().concurrency;
    expect(c, "concurrency op het niveau van de workflow").toBeDefined();
    const group = typeof c === "string" ? c : String(asObj(c).group ?? "");
    expect(group, "de groep hoort bij deze workflow (anders stopt CI de backup of de site-deploy, of omgekeerd)").toMatch(
      /github\.workflow/,
    );
    expect(group, "de groep is per branch of PR").toMatch(/github\.(head_ref|ref)\b|pull_request\.number/);
    const cancel = typeof c === "string" ? undefined : asObj(c)["cancel-in-progress"];
    const ok = cancel === true || (typeof cancel === "string" && /pull_request/.test(cancel));
    expect(ok, `cancel-in-progress: ${JSON.stringify(cancel)}`).toBe(true);
  });
});

// --- A5: de schaaltests zitten in de gewone set --------------------------------------------

/** De schaaltests van WP55/WP56 en de andere tests op twee keer prod. */
const SCALE_TESTS = [
  "tests/faces/wp55.test.ts",
  "tests/faces/wp56.test.ts",
  "tests/monitoring/referencesCheck.test.ts",
  "tests/users/deleteAccountScale.test.ts",
];

describe("A5: `npm test` draait alles, ook de schaaltests (invariant 2 en 5)", () => {
  it("package.json: `test` is `vitest run` met de standaardconfig, zonder filter", () => {
    const pkg = JSON.parse(readFileSync(root("package.json"), "utf8")) as { scripts: Record<string, string> };
    const script = pkg.scripts.test ?? "";
    expect(script).toMatch(/^vitest run\b/);
    expect(script, "een andere config, een filter of een shard in `npm test`").not.toMatch(
      /--config|-c\s|--exclude|--project|--shard|\s-t\s|--testNamePattern|--changed|--related|\.test\.ts|tests\//,
    );
  });

  it("vitest.config.ts neemt de schaaltests mee", () => {
    const test = (vitestConfig as { test?: { include?: string[]; exclude?: string[] } }).test ?? {};
    const include = test.include ?? ["**/*.{test,spec}.?(c|m)[jt]s?(x)"];
    const exclude = test.exclude ?? [];
    for (const file of SCALE_TESTS) {
      expect(readFileSync(root(file), "utf8").length, `${file} bestaat`).toBeGreaterThan(0);
      expect(include.some((g) => matchesGlob(file, g)), `${file} valt onder include`).toBe(true);
      expect(exclude.filter((g) => matchesGlob(file, g)), `${file} valt onder exclude`).toEqual([]);
    }
  });
});
