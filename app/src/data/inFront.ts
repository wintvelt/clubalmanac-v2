/** Android toont een dialoog niet als de app niet in beeld is (inFront.android.ts). */
export function whenInFront(show: () => void): void {
  show();
}
