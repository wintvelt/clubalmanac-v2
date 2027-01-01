import { ActionSheetIOS } from "react-native";
import { dialogOpened } from "../data/screenBusy";

// WP42 A1: één ingang voor de menu's met opties (foto, lid, profielfoto,
// cover, status). Op iOS is dit precies het actieblad van iOS, met dezelfde
// argumenten als voorheen. Android heeft geen actieblad (de aanroep crasht
// daar); ActionMenu.android.tsx toont een Android-menu met dezelfde opties,
// volgorde en teksten. WP48: het web heeft er ook geen; ActionMenu.web.tsx
// toont een blad zoals dat van iOS.

export type ActionMenuOptions = {
  /** Boven het menu, bv. de naam van het lid. */
  title?: string;
  /** Alle knoppen, ook Annuleren (op `cancelButtonIndex`), zoals het iOS-blad. */
  options: string[];
  cancelButtonIndex: number;
  /** Herkenbaar als gevaarlijk (rood). */
  destructiveButtonIndex?: number;
};

// WP60: zolang een menu open is, wachten de vraag om meldingen en een tik.
let closed: (() => void) | null = null;

/** Toont het menu; `onSelect` krijgt de index, of `cancelButtonIndex` bij sluiten zonder keuze. */
export function showActionMenu(options: ActionMenuOptions, onSelect: (index: number) => void): void {
  closed?.();
  closed = dialogOpened();
  const done = closed;
  ActionSheetIOS.showActionSheetWithOptions(options, (index) => {
    done();
    onSelect(index);
  });
}

/** Sluit een open menu zonder keuze. */
export function dismissActionMenu(): void {
  closed?.();
  ActionSheetIOS.dismissActionSheet();
}

/** Alleen op Android en het web iets: daar staat het menu in de boom. */
export function ActionMenuHost(): null {
  return null;
}
