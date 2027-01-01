import { Alert, type AlertButton } from "react-native";
import { presentAlert } from "./presentAlert";
import { dialogOpened } from "./screenBusy";

/**
 * Elke `Alert` van de app loopt hierlangs: zolang hij openstaat, wacht een tik op
 * een melding (WP60 §A6). Op Android sluit de terugknop of ernaast tikken hem ook.
 */
export function showAlert(title: string, message: string, buttons: AlertButton[], onDismiss?: () => void): void {
  const closed = dialogOpened();
  let answered = false;
  let stop = () => {};
  const answer = (work?: () => void) => {
    if (answered) return;
    answered = true;
    stop();
    closed();
    work?.();
  };
  let shown = 0;
  stop = presentAlert(() => {
    const mine = ++shown;
    Alert.alert(
      title,
      message,
      buttons.map((button) => ({ ...button, onPress: () => answer(() => button.onPress?.()) })),
      // Een dialoog die door zichzelf is vervangen, is geen antwoord.
      { cancelable: true, onDismiss: () => mine === shown && answer(onDismiss) },
    );
  });
  if (answered) stop();
}
