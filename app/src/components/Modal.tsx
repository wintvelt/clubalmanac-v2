import { useEffect } from "react";
import { Modal as NativeModal, type ModalProps } from "react-native";
import { dialogOpened } from "../data/screenBusy";

/**
 * Elk `Modal` van de app: zolang het openstaat, wacht een tik op een melding
 * (WP60 §A6). Gaat het scherm zelf weg, dan telt het ook niet meer.
 */
export function Modal(props: ModalProps) {
  const open = props.visible !== false;
  useEffect(() => (open ? dialogOpened() : undefined), [open]);
  return <NativeModal {...props} />;
}
