import type { QueryCtx } from "../_generated/server";

// WP55 — werk in stappen binnen de grenzen van één transactie.
// Spec: docs/work-packages/WP55-gezichten-prod-schaal.md §A2.4, §A3, §A4, §A5, §B1.
//
// Een stap kijkt wat de transactie al las (`ctx.meta.getTransactionMetrics()`,
// dus ook wat lib-functies lazen, zoals het herberekenen van een groepje) en
// stopt op tijd. Daarna gaat hij verder in een volgende transactie, met een
// cursor. Elke stap doet minstens één stuk werk, zodat het werk opraakt.
//
// Elke vraag naar de metrics is zelf een system operation (op prod liep het
// vangnet in "too many system operations"). `Budget` vraagt daarom pas als de
// aanroeper sinds de vorige vraag zo'n CHECK_EVERY index-reads opgaf
// (`used(n)`, een schatting). Tussen twee vragen gaat hooguit CHECK_EVERY
// plus één stuk werk voorbij; de stoppunten laten daar ruimte voor (HALF:
// 1400 tegen 2048 index-reads).

const MiB = 1024 * 1024;

type Point = { databaseQueries: number; documentsRead: number; bytesRead: number };

/**
 * Het vangnet en de controles: onder de helft van de grenzen (2048
 * index-reads, 16.000 documenten, 8 MiB), met ruimte voor het laatste stuk
 * werk (§A2.4). Op prod liep het vangnet in een time-out vóór de leesgrens.
 */
export const HALF: Point = { databaseQueries: 1400, documentsRead: 11_000, bytesRead: 5 * MiB };

/** Claimen en het begin van een run: onder de volle grenzen (4096, 32.000, 16 MiB), met ruimte. */
export const FULL: Point = { databaseQueries: 2800, documentsRead: 22_000, bytesRead: 11 * MiB };

/** Zoveel van de grens van de deployment mag een stap hooguit gebruiken, ook als die lager ligt. */
const SHARE = 0.7;

/** Of de transactie zijn deel heeft gelezen; dan stopt de stap. */
export async function spent(ctx: Pick<QueryCtx, "meta">, stopAt: Point): Promise<boolean> {
  const m = await ctx.meta.getTransactionMetrics();
  const over = (key: keyof Point): boolean => {
    const used = m[key].used;
    const limit = used + m[key].remaining;
    return used >= Math.min(stopAt[key], SHARE * limit);
  };
  return over("databaseQueries") || over("documentsRead") || over("bytesRead");
}

/** Na zoveel geschatte index-reads vraagt `Budget` opnieuw naar de metrics. */
export const CHECK_EVERY = 200;

/**
 * Het budget van één stap. `used(n)`: het stuk werk dat net klaar is, las
 * ongeveer `n` index-reads (een query of `get` telt als één). Waar als de
 * stap moet stoppen. Alleen na CHECK_EVERY geschatte reads vraagt hij de
 * metrics echt op, of altijd met `now()`.
 */
export class Budget {
  private pending = 0;

  constructor(
    private readonly ctx: Pick<QueryCtx, "meta">,
    private readonly stopAt: Point,
    private readonly every: number = CHECK_EVERY,
  ) {}

  async used(n: number): Promise<boolean> {
    this.pending += n;
    if (this.pending < this.every) return false;
    return await this.now();
  }

  /** Nu opvragen, los van de schatting (bijvoorbeeld na een duur stuk werk). */
  async now(): Promise<boolean> {
    this.pending = 0;
    return await spent(this.ctx, this.stopAt);
  }
}
