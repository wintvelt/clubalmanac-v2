import * as SecureStore from "expo-secure-store";
import type { SecureBackend } from "../auth/clerkStorage";

// WP60 §A3: wat de app over meldingen onthoudt. Alleen op dit toestel: via een
// reservekopie op een andere iPhone zou die de aanmelding van deze afmelden. Ook
// te lezen als de telefoon vergrendeld is, voor een melding die dan binnenkomt.
const OPTIONS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const pushStorage: SecureBackend = {
  getItem: (key) => SecureStore.getItemAsync(key, OPTIONS),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, OPTIONS),
  deleteItem: (key) => SecureStore.deleteItemAsync(key, OPTIONS),
};
