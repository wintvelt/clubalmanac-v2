import { AppState } from "react-native";

// WP60: een `Alert` van een app die net niet in beeld is, komt op Android nooit,
// ook later niet, en geeft nooit antwoord (DialogModule.kt, RN 0.88). Dat gebeurt
// bij een tik op een melding terwijl de fotokiezer openstaat. Dus bij elke
// terugkomst in beeld opnieuw, tot er een antwoord is; stond hij er nog, dan
// vervangt Android hem.
export function presentAlert(show: () => void): () => void {
  if (AppState.currentState === "active") show();
  const sub = AppState.addEventListener("change", (next) => {
    if (next === "active") show();
  });
  return () => sub.remove();
}
