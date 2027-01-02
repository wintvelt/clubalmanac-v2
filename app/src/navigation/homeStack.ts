import type { StackRoute } from "../lib/homeGroup";

// De Home-stack uit de hele navigatieboom: ook te lezen vanuit een andere tab.

export const HOME = "(home)";

type NavState = { key?: string; index?: number; routes: (StackRoute & { key?: string; state?: NavState })[] };
type HomeStack = { key?: string; routes: NavState["routes"] };

export function homeStack(root: unknown): HomeStack | null {
  for (const route of (root as NavState | undefined)?.routes ?? []) {
    if (route.name === HOME) return openRoutes(route.state);
    const found = homeStack(route.state);
    if (found) return found;
  }
  return null;
}

// Van onder naar boven, zonder wat alleen vooraf geladen is.
function openRoutes(state: NavState | undefined): HomeStack {
  const routes = state?.routes ?? [];
  return { key: state?.key, routes: routes.slice(0, (state?.index ?? routes.length - 1) + 1) };
}
