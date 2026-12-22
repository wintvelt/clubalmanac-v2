import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INFO_TEXTS } from "../src/content/infoTexts";

// De privacytekst noemt de dienst die de coördinaten van foto's krijgt, in de
// app en op clubalmanac.com/privacy/nl (gemaakt met scripts/site/build.mjs).
const SITE = readFileSync(new URL("../../site/privacy/nl", import.meta.url), "utf8");

describe("privacytekst: plaatsnamen via Geoapify", () => {
  for (const [name, text] of [
    ["app", JSON.stringify(INFO_TEXTS.privacy)],
    ["site", SITE],
  ] as const) {
    it(`${name}: noemt Geoapify, niet meer Photon, met de verplichte link`, () => {
      expect(text).toContain("Geoapify: zet de GPS-gegevens");
      expect(text).not.toMatch(/Photon|Komoot/);
      expect(text).toContain("Powered by Geoapify");
      expect(text).toContain("https://www.geoapify.com/");
    });
  }
});
