import { requireOptionalNativeModule } from "expo";

// WP60 §A4: of dit toestel berichten van Firebase toont, alleen op Android
// (android/…/ClubalmanacMessagingService.kt). Op iOS is dit niet nodig.

type Native = {
  setReceiving(receiving: boolean): Promise<void>;
  isReceiving(): Promise<boolean>;
};

const native = requireOptionalNativeModule<Native>("ClubalmanacPush");

/** Uit: dit toestel toont niets meer, ook zonder internet en na een herstart. */
export async function setReceiving(receiving: boolean): Promise<void> {
  if (!native) throw new Error("De module clubalmanac-push ontbreekt in deze build.");
  await native.setReceiving(receiving);
}

export async function isReceiving(): Promise<boolean> {
  return native ? native.isReceiving() : false;
}
