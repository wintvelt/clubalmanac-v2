import { AppState } from "react-native";

// WP60: een `Alert` van een app die niet in beeld is, komt op Android nooit, ook
// later niet, en geeft nooit antwoord (DialogModule.kt, RN 0.88). Zo'n dialoog
// wacht dus tot de app in beeld is.
export function whenInFront(show: () => void): void {
  if (AppState.currentState === "active") {
    show();
    return;
  }
  const sub = AppState.addEventListener("change", (next) => {
    if (next !== "active") return;
    sub.remove();
    show();
  });
}
