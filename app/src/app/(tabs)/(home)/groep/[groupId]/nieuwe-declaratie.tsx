import { InModalSheet } from "../../../../../components/useKeyboardReveal";
import { NewClaimScreen } from "../../../../../screens/ClaimScreens";

// WP48: modaal in de Home-stack (_layout.tsx), zoals Nieuw album, met
// "Sluiten" rechtsboven (besluit 7). Ook op het web (A1.8).
export default function NewClaimRoute() {
  return (
    <InModalSheet>
      <NewClaimScreen />
    </InModalSheet>
  );
}
