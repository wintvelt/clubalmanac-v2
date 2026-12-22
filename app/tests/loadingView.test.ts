import { describe, expect, it } from "vitest";
import { loadingView } from "../src/lib/loadingView";

const base = { online: false as boolean | null, label: "Foto's laden…" as string | undefined, keepSpinner: false };

describe("loadingView", () => {
  it("zeker geen internet: een melding die vanzelf herstel belooft", () => {
    const v = loadingView(base);
    expect(v.kind).toBe("offline");
    if (v.kind === "offline") {
      expect(v.title).toBe("Geen internet");
      expect(v.text).toMatch(/vanzelf/);
    }
  });

  it.each([true, null])("online %s: de spinner (onbekend geeft geen flits bij de start)", (online) => {
    expect(loadingView({ ...base, online }).kind).toBe("spinner");
  });

  it("een lopende handeling en de spinner onder een lijst blijven een spinner", () => {
    expect(loadingView({ ...base, keepSpinner: true }).kind).toBe("spinner");
    expect(loadingView({ ...base, label: undefined }).kind).toBe("spinner");
  });
});
