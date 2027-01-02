import { useSyncExternalStore } from "react";

// WP60 FC20: komen er twee schermen tegelijk bij, dan toont iOS eerst het
// onderste en schuift het bovenste erover. Een tik op een melding opent daarom
// zonder beweging: alleen het doel komt in beeld. Terug beweegt weer gewoon.

const PAUSE_MS = 1000;

let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: typeof timer) {
  timer = next;
  for (const l of [...listeners]) l();
}

export function pauseStackAnimation(): void {
  clearTimeout(timer);
  set(setTimeout(() => set(undefined), PAUSE_MS));
}

export function useStackAnimationPaused(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => timer !== undefined,
    () => false,
  );
}
