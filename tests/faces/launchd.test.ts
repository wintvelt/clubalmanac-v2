import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// WP43 §A3, §A17 (heraudit deel b R2): de LaunchAgent hangt niet aan een
// checkout. Het voorbeeld van de plist wijst naar het vaste pad buiten de repo,
// en het runbook vraagt niet om de checkout op main te houden.

const LAUNCHD = fileURLToPath(new URL("../../services/faces/launchd/", import.meta.url));
const RUNBOOK = fileURLToPath(new URL("../../docs/runbooks/gezichtsherkenning.md", import.meta.url));

describe("R2: de LaunchAgent buiten de checkout", () => {
  it("het voorbeeld van de plist wijst naar ~/.local/bin/clubalmanac-faces.sh, niet naar ~/Code/", () => {
    const files = readdirSync(LAUNCHD).filter((f) => f.endsWith(".plist") || f.endsWith(".plist.example"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const xml = readFileSync(`${LAUNCHD}${f}`, "utf8");
      expect(xml, f).not.toMatch(/\/Code\//);
      expect(xml, f).toMatch(/\.local\/bin\/clubalmanac-faces\.sh/);
    }
  });

  it("het runbook vraagt niet om de checkout op main te houden", () => {
    const text = readFileSync(RUNBOOK, "utf8");
    expect(text).not.toMatch(/checkout[^.\n]*op `?main`?\s*(staat|staan|houden)/i);
    expect(text).not.toMatch(/Laat die checkout altijd op `?main`?/i);
    expect(text).toMatch(/\.local\/bin\/clubalmanac-faces\.sh/);
  });

  it("het runbook noemt bij gate-stap 1 dat oude aanwijzingen niet als voorbeeld tellen (R4)", () => {
    const text = readFileSync(RUNBOOK, "utf8");
    expect(text).toMatch(
      /(vóór|voor) (deze |de )?deploy[\s\S]{0,300}voorbeeld|voorbeeld[\s\S]{0,300}(vóór|voor) (deze |de )?deploy/i,
    );
  });
});
