import { useSyncExternalStore } from "react";

// WP60 §A5, §A6: wat de vraag om meldingen en een tik tegenhoudt en niet aan het
// pad te zien is: een open blad, menu of dialoog (components/Modal.tsx, alert.ts,
// ActionMenu), en of Android nog een keuze van de kiezer moet teruggeven (WP42c
// A36).

let dialogs = 0;
let pickChecked = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Een menu of dialoog gaat open; de functie die terugkomt, sluit hem (één keer). */
export function dialogOpened(): () => void {
  let open = true;
  dialogs++;
  emit();
  return () => {
    if (!open) return;
    open = false;
    dialogs--;
    emit();
  };
}

export function setPickChecked(): void {
  pickChecked = true;
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useDialogOpen(): boolean {
  return useSyncExternalStore(subscribe, () => dialogs > 0);
}

export function usePickChecked(): boolean {
  return useSyncExternalStore(subscribe, () => pickChecked);
}
