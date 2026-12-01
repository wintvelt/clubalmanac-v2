import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { listFiles } from "./support/sourceScan";

// WP50: bronscan. De schermen gebruiken de backend van WP43 (§A8, besluit 20)
// en de logica uit src/lib/faces.ts; een gezichts-read staat niet in de
// tabbalk of een _layout (A-invariant 14, design.md §7). Spec:
// docs/work-packages/WP50-gezichten-app.md §Testcontract. WP57: "Foto's van …"
// via `photosOfPage`, en Acties wacht tot de gezichtsactie vaststaat
// (docs/work-packages/WP57-gezichten-app-na-wp56.md §Testcontract).

const SRC = join(fileURLToPath(new URL(".", import.meta.url)), "..", "src");
const files = listFiles(SRC)
  .filter((f) => /\.(ts|tsx)$/.test(f))
  .map((f) => ({ f, text: readFileSync(join(SRC, f), "utf8") }));
const outsideLib = files.filter(({ f }) => !f.startsWith("lib/"));

const uses = (pattern: RegExp) => outsideLib.filter(({ text }) => pattern.test(text)).map(({ f }) => f);

describe("bronscan: de schermen gebruiken de backend van WP43", () => {
  it.each([
    "faces.myConsent",
    "faces.setConsent",
    "faces.assign",
    "faces.unassign",
    "faces.onPhoto",
    "faces.photosOfPage",
    "faces.consentingMembers",
    "faces.clusterSummaries",
    "faces.clusterCount",
    "faces.assignCluster",
    "faces.markNotMember",
    "groups.setFaceRecognition",
  ])("api.%s wordt buiten src/lib gebruikt", (name) => {
    const pattern = new RegExp(`\\bapi\\.${name.replace(".", "\\.")}\\b`);
    expect(uses(pattern), `geen api.${name} in de app-code`).not.toEqual([]);
  });
});

describe("bronscan: de schermen gebruiken de logica (testcontract)", () => {
  it.each([
    "facesOn",
    "founderFaceGroup",
    "faceMenuNow",
    "faceMenuLabel",
    "groupFaceView",
    "consentRow",
    "faceFrame",
    "faceCrop",
    "cropFormat",
    "peopleLine",
    "faceRefusal",
    "editMode",
    "editFaces",
    "whoIsThis",
    "chooseWho",
    "noFaceRow",
    "noFaceChoices",
    "noFaceSave",
    "noFaceText",
    "clusterCountText",
    "photosOfPages",
    "photosOfCountText",
    "personDetailStep",
    "actionsMenu",
  ])("%s( wordt buiten src/lib aangeroepen", (name) => {
    expect(uses(new RegExp(`\\b${name}\\(`)), `geen aanroep van ${name}( in de app-code`).not.toEqual([]);
  });
});

describe("bronscan: de oude groepjes-read is weg (G1)", () => {
  it("api.faces.clusters wordt nergens in de app gebruikt (wel clusterSummaries en clusterCount)", () => {
    const hits = files.filter(({ text }) => /\bapi\.faces\.clusters\b/.test(text)).map(({ f }) => f);
    expect(hits).toEqual([]);
  });
});

describe("bronscan: photosOf is weg uit de app (WP57 A8)", () => {
  it("api.faces.photosOf wordt nergens in de app gebruikt (wel photosOfPage)", () => {
    const hits = files.filter(({ text }) => /\bapi\.faces\.photosOf\b/.test(text)).map(({ f }) => f);
    expect(hits).toEqual([]);
  });
});

describe("bronscan: geen gezichts-read buiten een scherm (A-invariant 14)", () => {
  it("niet in src/navigation of een _layout", () => {
    const hits = files
      .filter(({ f }) => f.startsWith("navigation/") || /(^|\/)_layout\.(ts|tsx)$/.test(f))
      .filter(({ text }) => /\bapi\.faces\./.test(text))
      .map(({ f }) => f);
    expect(hits).toEqual([]);
  });
});
