import { beforeEach, expect, it, vi } from "vitest";

// WP60 fix-cyclus 1, punt 10: wat de app over meldingen onthoudt, hoort bij dit
// toestel. Via een reservekopie op een andere iPhone zou die de aanmelding van
// de oude afmelden.

const native = vi.hoisted(() => ({
  AFTER_FIRST_UNLOCK: 0,
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: vi.fn(async () => "waarde"),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));
vi.mock("expo-secure-store", () => native);

beforeEach(() => vi.clearAllMocks());

it("lezen, schrijven en wissen: alleen op dit toestel, ook als het vergrendeld is", async () => {
  const { pushStorage } = await import("../src/data/pushStorage");
  const here = expect.objectContaining({ keychainAccessible: native.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  await pushStorage.setItem("clubalmanac.push.x", "1");
  expect(native.setItemAsync).toHaveBeenCalledWith("clubalmanac.push.x", "1", here);
  expect(await pushStorage.getItem("clubalmanac.push.x")).toBe("waarde");
  expect(native.getItemAsync).toHaveBeenCalledWith("clubalmanac.push.x", here);
  await pushStorage.deleteItem("clubalmanac.push.x");
  expect(native.deleteItemAsync).toHaveBeenCalledWith("clubalmanac.push.x", here);
});
