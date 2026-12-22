// Wat LoadingState toont. Alleen als het toestel zeker geen internet heeft
// (`online` false) komt de melding; onbekend (null, vlak na de start) blijft
// de spinner, anders flitst de melding bij elke start. Zonder label is het de
// spinner onder een lijst die al inhoud heeft: die blijft ook.

export type LoadingView = { kind: "spinner" } | { kind: "offline"; title: string; text: string };

export function loadingView(input: {
  online: boolean | null;
  label: string | undefined;
  keepSpinner: boolean;
}): LoadingView {
  if (input.online !== false || input.keepSpinner || input.label === undefined) return { kind: "spinner" };
  return {
    kind: "offline",
    title: "Geen internet",
    text: "De app gaat vanzelf verder zodra er netwerk is.",
  };
}
