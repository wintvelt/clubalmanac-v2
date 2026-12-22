import { describe, expect, it } from "vitest";
import { backSkipsParent } from "../src/lib/webBack";

describe("backSkipsParent", () => {
  it("web na herladen: alleen Mijn groepen, of niets, eronder", () => {
    expect(backSkipsParent({ os: "web", below: "index" })).toBe(true);
    expect(backSkipsParent({ os: "web", below: undefined })).toBe(true);
  });

  it("web zonder herladen: de gewone terugknop", () => {
    expect(backSkipsParent({ os: "web", below: "groep/[groupId]/geld/[settlementId]/index" })).toBe(false);
  });

  it.each(["ios", "android"])("%s: altijd de gewone terugknop", (os) => {
    expect(backSkipsParent({ os, below: "index" })).toBe(false);
  });
});
