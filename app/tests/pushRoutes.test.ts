import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { messageTargetPath, sendMessagePath, sentMessagesPath } from "../src/lib/groupRoutes";
import { PUBLIC_PATHS, routeAccess } from "../src/lib/routeAccess";
import { listFiles } from "./support/sourceScan";

// WP60 §A7: de schermen van de oprichter staan onder de groep, in de
// Home-stack, met op het web "Alleen in de app". Niet publiek.

const HOME = "(tabs)/(home)/";
const files = listFiles(fileURLToPath(new URL("../src/app", import.meta.url)), new Set());

// Past een routebestand (met [param]) op dit pad?
function hasRoute(path: string, web: boolean): boolean {
  const want = path.slice(1).split("/");
  return files
    .filter((f) => f.startsWith(HOME) && /\.web\.tsx$/.test(f) === web && !/_layout\./.test(f))
    .map((f) => f.slice(HOME.length).replace(/(\.web)?\.tsx$/, "").replace(/\/index$/, "").split("/"))
    .some((route) => route.length === want.length && route.every((part, i) => /^\[.+\]$/.test(part) || part === want[i]));
}

describe("routes van de oprichter", () => {
  it("de paden", () => {
    expect(sendMessagePath("g1")).toBe("/groep/g1/bericht");
    expect(messageTargetPath("g1")).toBe("/groep/g1/bericht/doel");
    expect(messageTargetPath("g1", "films")).toBe("/groep/g1/bericht/doel/films");
    expect(messageTargetPath("g1", "evenementen")).toBe("/groep/g1/bericht/doel/evenementen");
    expect(messageTargetPath("g1", "albums")).toBe("/groep/g1/bericht/doel/albums");
    expect(sentMessagesPath("g1")).toBe("/groep/g1/berichten");
    expect(sendMessagePath("g/1")).toBe("/groep/g%2F1/bericht");
  });

  it.each([
    ["Bericht sturen", () => sendMessagePath("g1")],
    ["Tik opent", () => messageTargetPath("g1")],
    ["Alle films", () => messageTargetPath("g1", "films")],
    ["Eerdere berichten", () => sentMessagesPath("g1")],
  ] as const)("%s: afgeschermd, in de app en met een web-variant", (_name, pathOf) => {
    const path = pathOf();
    expect(PUBLIC_PATHS.has(path)).toBe(false);
    expect(routeAccess(path, "signedOut")).toBe("login");
    expect(hasRoute(path, false)).toBe(true);
    expect(hasRoute(path, true)).toBe(true);
  });
});
