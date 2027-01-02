import type { MoneyTabKey } from "./claims";
import { groupTabPath, type BackTab } from "./groupRoutes";
import { groupIdOfPath, isGroupRoute, type StackRoute } from "./homeGroup";
import { isModalPath } from "./pushTap";
import type { GroupTabKey } from "./settlements";

// WP60 FC20 en FC21: na een tik op een melding ligt de groep onder het doel, op
// de tab van dat doel.

export type TapStep = { do: "switchTab"; groupId: string; tab: BackTab } | { do: "push"; path: string };

// Het stuk van het pad na de groep zegt op welke tab het doel staat.
function backTabOf(path: string): BackTab | null {
  switch (path.split("/")[3]) {
    case "film":
      return "films";
    case "geld":
      return "geld";
    case "album":
      return "albums";
    default:
      return null;
  }
}

/** Een scherm dat over de andere heen ligt. Een routenaam is hier het pad, met `[groupId]` als id. */
export function isModalRoute(route: StackRoute): boolean {
  return isModalPath(`/${route.name}`);
}

export function tapSteps(path: string, stack: readonly StackRoute[]): TapStep[] {
  const open: TapStep = { do: "push", path };
  const groupId = groupIdOfPath(path);
  const tab = backTabOf(path);
  if (groupId === null || tab === null) return [open];
  const top = stack.findLast((route) => !isModalRoute(route));
  return isGroupRoute(top, groupId)
    ? [{ do: "switchTab", groupId, tab }, open]
    : [{ do: "push", path: groupTabPath(groupId, tab) }, open];
}

const BACK_TABS: readonly unknown[] = ["albums", "films", "geld"] satisfies BackTab[];

export function backTabFrom(param: unknown): BackTab | null {
  return BACK_TABS.includes(param) ? (param as BackTab) : null;
}

/** `undefined`: laadt nog. Het antwoord is null zolang niet te zeggen is of de tab er is. */
export function resolveBackTab(i: {
  requested: BackTab;
  hasFilms: boolean | undefined;
  hasSettlements: boolean | undefined;
  hasClaims: boolean | undefined;
}): { tab: GroupTabKey; moneyTab: MoneyTabKey | null } | null {
  const albums = { tab: "albums", moneyTab: null } as const;
  if (i.requested === "albums") return albums;
  if (i.requested === "films") {
    if (i.hasFilms === undefined) return null;
    return i.hasFilms ? { tab: "films", moneyTab: null } : albums;
  }
  if (i.hasSettlements === undefined || i.hasClaims === undefined) return null;
  if (!i.hasSettlements && !i.hasClaims) return albums;
  // Zonder subtabs valt er niets te kiezen.
  return { tab: "geld", moneyTab: i.hasSettlements && i.hasClaims ? "afrekeningen" : null };
}
