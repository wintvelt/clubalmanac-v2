import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INFO_TEXTS } from "../src/content/infoTexts";

// WP60 §A11: de privacytekst over meldingen, in de app en op
// clubalmanac.com/privacy/nl (gemaakt met scripts/site/build.mjs).

const SITE = readFileSync(new URL("../../site/privacy/nl", import.meta.url), "utf8");

describe.each([
  ["app", JSON.stringify(INFO_TEXTS.privacy)],
  ["site", SITE],
])("privacytekst over meldingen: %s", (_name, text) => {
  it.each([
    "als je meldingen aanzet: het adres van je telefoon om ze te ontvangen",
    "Het adres van je telefoon voor meldingen (push-token)",
    "je berichten van je groep te sturen als je meldingen aanzet",
    "Meldingen staan uit tot je ze aanzet.",
    "gaan via Expo en via Apple (iPhone) of Google (Android) naar je telefoon, en staan ook op een vergrendeld scherm",
    "De oprichter ziet hoeveel leden meldingen aan hebben, niet wie.",
    "Zet je meldingen uit of log je uit, dan wissen we het adres.",
    "180 dagen",
    "Berichten bewaren we een jaar.",
    "Expo: geeft meldingen door aan Apple en Google.",
    "Data Privacy Framework",
    "Apple en Google: bezorgen de melding op je telefoon.",
  ])("%s", (part) => {
    expect(text).toContain(part);
  });
});
