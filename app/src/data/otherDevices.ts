import { useSession, useUser } from "@clerk/expo";
import { useMutation } from "convex/react";
import { api } from "../convexApi";
import { stopOtherDevices, type StopResult } from "../lib/otherDevices";
import { pushDevice } from "./push";

// WP60 §A8: de andere toestellen uitloggen, met Clerk en de backend. De
// volgorde en de controles staan in lib/otherDevices.ts.
export function useStopOtherDevices(): (verify: () => Promise<boolean>) => Promise<StopResult> {
  const { session } = useSession();
  const { user } = useUser();
  const stopOtherPhones = useMutation(api.push.stopOtherPhones);

  return async (verify) => {
    if (!session || !user) return { kind: "nothing" };
    let latest: Awaited<ReturnType<typeof user.getSessions>> = [];
    return stopOtherDevices({
      ownSessionId: session.id,
      fresh: pushDevice.fresh,
      sessions: async () => {
        // Clerk bewaart zijn eerste antwoord (clerk-js 6.43.1). Werkt dit bij een
        // nieuwe versie niet meer, dan meldt de app "niet gelukt", niet "gelukt".
        (user as { cachedSessionsWithActivities?: unknown }).cachedSessionsWithActivities = null;
        latest = await user.getSessions();
        return latest;
      },
      revoke: async (id) => {
        await latest.find((s) => s.id === id)?.revoke();
      },
      verify,
      registrationId: () => pushDevice.state().registrationId,
      stopPhones: (registrationId) => stopOtherPhones({ registrationId }),
    });
  };
}
