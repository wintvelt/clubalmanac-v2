/** Toont een dialoog. Android doet meer (presentAlert.android.ts). Geeft terug hoe dat stopt. */
export function presentAlert(show: () => void): () => void {
  show();
  return () => {};
}
