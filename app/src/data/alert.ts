import { Alert, type AlertButton } from "react-native";
import { whenInFront } from "./inFront";
import { dialogOpened } from "./screenBusy";

/**
 * Elke `Alert` van de app loopt hierlangs: zolang hij openstaat, wacht een tik op
 * een melding (WP60 §A6). Op Android sluit de terugknop of ernaast tikken hem ook.
 */
export function showAlert(title: string, message: string, buttons: AlertButton[], onDismiss?: () => void): void {
  const closed = dialogOpened();
  const counted = buttons.map((button) => ({
    ...button,
    onPress: () => {
      closed();
      button.onPress?.();
    },
  }));
  whenInFront(() =>
    Alert.alert(title, message, counted, {
      cancelable: true,
      onDismiss: () => {
        closed();
        onDismiss?.();
      },
    }),
  );
}
