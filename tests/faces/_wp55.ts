import { expect } from "vitest";
import type { FunctionReference } from "convex/server";
import crons from "../../convex/crons";
import { internal } from "../../convex/_generated/api";
import type { T } from "./_faces";
import { failedScheduled, scanCounts, type ScaleWorld } from "./_scale";

// WP55 — gedeelde hulp voor de testbestanden van WP55 (wp55*.test.ts).
// WP58 splitste wp55.test.ts op zodat de bestanden naast elkaar draaien;
// de tests zelf zijn ongewijzigd. Spec: docs/work-packages/WP58-ci-sneller.md §A3.

export const sweepRef = (
  internal as unknown as { faces: { sweepSwitchedOff: FunctionReference<"mutation", "internal", Record<string, never>> } }
).faces.sweepSwitchedOff;

export type Cron = { name: string; schedule: { type: string; hourUTC?: number; minuteUTC?: number } };
export const allCrons = () => (crons as unknown as { crons: Record<string, Cron> }).crons;

export const ids = (xs: { photoId: string }[]) => xs.map((x) => x.photoId as string);
export const sorted = (xs: Iterable<string>) => [...xs].sort();

export function expectOnce(claimed: string[]): void {
  const seen = new Set<string>();
  const twice = claimed.filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
  expect(twice, "een foto twee keer geclaimd").toEqual([]);
}

export async function expectNoFailures(t: T): Promise<void> {
  expect(await failedScheduled(t), "geplande functies die faalden").toEqual([]);
}

/** Na een run: elke foto precies één rij in faceScans (gate-stap 1). */
export async function expectOneScanPerPhoto(t: T, world: ScaleWorld): Promise<void> {
  const counts = await scanCounts(t);
  const missing = world.photos.filter((p) => (counts.get(p.photoId) ?? 0) === 0).length;
  const double = world.photos.filter((p) => (counts.get(p.photoId) ?? 0) > 1).length;
  expect({ missing, double }).toEqual({ missing: 0, double: 0 });
}
