// Eén bron voor stijl (WP-Design invariant 2). Waarden uit docs/design.md
// §2–4. Schermen en componenten gebruiken alleen deze tokens. Mist er iets,
// vul het hier aan, niet lokaal. Geen React Native-import: de tests lezen
// dit bestand in Node.

export type ColorScheme = "light" | "dark";

export type ColorTokens = {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  line: string;
  primary: string;
  cta: string;
  onCta: string;
  ctaText: string;
  tabbar: string;
  tabInactive: string;
  tabPill: string;
  segBg: string;
  segOn: string;
  onSegOn: string;
  field: string;
  fieldLine: string;
  danger: string;
  success: string;
  onGradient: string;
  gradStart: string;
  gradEnd: string;
  washStart: string;
  washEnd: string;
  // WP38 (feedback na besluit 27): de gele sleutel achter de tekst op een knop
  // die alleen de oprichter heeft. Goud, ≥ 3:1 op bg en surface.
  founderKey: string;
  // WP60: dezelfde sleutel op een hoofdknop (`cta`).
  founderKeyOnCta: string;
  // WP48: de statuspillen van een declaratie (A-keuze 9). Verzonden lichtblauw,
  // Verwerkt groen, Afgewezen rood, Ingetrokken grijs; tekst op de pil ≥ 4,5:1.
  pillSent: string;
  onPillSent: string;
  pillDone: string;
  onPillDone: string;
  pillRefused: string;
  onPillRefused: string;
  pillGone: string;
  onPillGone: string;
};

export const colors: Record<ColorScheme, ColorTokens> = {
  light: {
    bg: "#F1F5F9",
    surface: "#FFFFFF",
    text: "#0F172A",
    muted: "#475569",
    line: "#E2E8F0",
    primary: "#0369A1",
    cta: "#C2410C",
    onCta: "#FFFFFF",
    ctaText: "#9A3412",
    tabbar: "#F8FAFC",
    tabInactive: "#475569",
    tabPill: "#E0F2FE",
    segBg: "#E2E8F0",
    segOn: "#0369A1",
    onSegOn: "#FFFFFF",
    field: "#FFFFFF",
    fieldLine: "#64748B",
    danger: "#DC2626",
    success: "#15803D",
    onGradient: "#0F172A",
    gradStart: "#A3E635",
    gradEnd: "#0EA5E9",
    washStart: "#F7FEE7",
    washEnd: "#E0F2FE",
    founderKey: "#A16207",
    founderKeyOnCta: "#FACC15",
    pillSent: "#E0F2FE",
    onPillSent: "#075985",
    pillDone: "#DCFCE7",
    onPillDone: "#15803D",
    pillRefused: "#FEE2E2",
    onPillRefused: "#B91C1C",
    pillGone: "#E2E8F0",
    onPillGone: "#475569",
  },
  dark: {
    bg: "#020617",
    surface: "#0F172A",
    text: "#E2E8F0",
    muted: "#94A3B8",
    line: "#1E293B",
    primary: "#7DD3FC",
    cta: "#FB923C",
    onCta: "#1C0A02",
    ctaText: "#FB923C",
    tabbar: "#0B1222",
    tabInactive: "#94A3B8",
    tabPill: "#0C4A6E",
    segBg: "#1E293B",
    segOn: "#7DD3FC",
    onSegOn: "#0F172A",
    field: "#0F172A",
    fieldLine: "#64748B",
    danger: "#F87171",
    success: "#4ADE80",
    onGradient: "#0F172A",
    gradStart: "#A3E635",
    gradEnd: "#0EA5E9",
    washStart: "#14240A",
    washEnd: "#082F49",
    founderKey: "#FACC15",
    founderKeyOnCta: "#1C0A02",
    pillSent: "#0C4A6E",
    onPillSent: "#E0F2FE",
    pillDone: "#14532D",
    onPillDone: "#BBF7D0",
    pillRefused: "#7F1D1D",
    onPillRefused: "#FECACA",
    pillGone: "#1E293B",
    onPillGone: "#CBD5E1",
  },
};

// Verloop: sky-500 vol vanaf 76% (38% lime). 135° voor vlakken, 90° voor
// het streepje naast een jaartal.
export const gradientStops = [0, 0.76, 1] as const;

// Tekst op foto's staat nooit los: altijd op een van deze lagen, met wit erop.
export const photoLayers = {
  // Zwart, van boven naar onder: 62%, 55% op 100 pt, 0% onderaan.
  coverScrim: { top: 0.62, at100: 0.55, bottom: 0 },
  pill: { color: "#0F172A", opacity: 0.62, blur: 8 },
  // Wit op een van de lagen hierboven.
  text: "#FFFFFF",
} as const;

// De + in de tabbalk (design.md §4, §5): rand alleen in licht, schaduw 0 4 14
// zwart 26% (blur 14 = radius 7).
export const plusButton = {
  ringLight: "rgba(15, 23, 42, 0.4)",
  shadow: { color: "#000000", offsetY: 4, radius: 7, opacity: 0.26 },
} as const;

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 22, xxl: 28 } as const;

export const size = {
  screenMargin: 16,
  touchMin: 44,
  button: 54,
  field: 56,
  row: 56,
  smallButton: 44,
  segTab: 44,
  plus: 58,
  plusRise: 26,
  tabbar: 66,
  // Pil achter het icoon van de actieve tab.
  tabPillWidth: 56,
  tabPillHeight: 32,
  noticeIcon: 26,
  emptyIcon: 84,
  // Vlak met de eerste letter: groep in Mijn groepen, album, lid (WP16).
  groupTile: 64,
  albumTile: 56,
  avatar: 44,
  // Eigen profielfoto bovenaan Profiel (WP17a, pariteit v1: 96 pt).
  profileAvatar: 96,
  // Hoogte van het vlak bovenaan Groep, onder de statusbalk.
  cover: 168,
  // Het verloopstreepje naast een jaartal.
  yearStripe: 4,
  // Leesbare tekstkolom op iPad en liggend (design.md §9).
  maxTextColumn: 640,
} as const;

export const radius = {
  button: 14,
  field: 12,
  card: 14,
  listBlock: 12,
  albumTile: 12,
  groupPhoto: 16,
  pill: 999,
} as const;

export const border = {
  field: 1.5,
  fieldFocus: 2.5,
  secondaryButton: 2,
  notice: 2,
  plusLight: 1.5,
  // WP41: de lijn boven een totaalregel (Geld), zoals in het clubboek.
  total: 1.5,
} as const;

// Literata zit in de build (expo-font-plugin in app.json), dus geen flits van
// de systeemletter. Op iOS heet hij naar zijn PostScript-naam.
export const LITERATA = "Literata-SemiBold";

type Weight = "400" | "600" | "700";

export type TypeRole = {
  fontSize: number;
  fontWeight?: Weight;
  fontFamily?: string;
  // Alleen de tabbalk-labels hebben een grens in hun rol. De labels in de
  // selectiebalk (`barLabel`, WP40) groeien ook hoogstens 1,2×, via de prop op
  // de tekst. Alle andere tekst schaalt vrij mee met de iOS-tekstgrootte, ook
  // in de AX-standen (design.md §3).
  maxFontSizeMultiplier?: number;
};

// Groottes in pt bij de standaard-tekststand. Basistekst 18 voor 50+.
export const typography = {
  largeTitle: { fontSize: 34, fontWeight: "700" },
  title: { fontSize: 30, fontWeight: "700" },
  yearLarge: { fontSize: 38, fontFamily: LITERATA },
  yearSmall: { fontSize: 22, fontFamily: LITERATA },
  emptyTitle: { fontSize: 22, fontWeight: "700" },
  // WP41: het bedrag op een tegel en de uitkomst van een deelnemer (Geld).
  amount: { fontSize: 22, fontWeight: "700" },
  groupName: { fontSize: 21, fontWeight: "600" },
  body: { fontSize: 18, fontWeight: "400" },
  bodyStrong: { fontSize: 18, fontWeight: "700" },
  // WP41b: de groepstabs met vier op één regel (iets kleiner dan body).
  segTabCompact: { fontSize: 16, fontWeight: "400" },
  segTabCompactActive: { fontSize: 16, fontWeight: "700" },
  listRow: { fontSize: 18, fontWeight: "400" },
  button: { fontSize: 18, fontWeight: "700" },
  meta: { fontSize: 17, fontWeight: "400" },
  backPill: { fontSize: 17, fontWeight: "600" },
  albumName: { fontSize: 17, fontWeight: "600" },
  albumMeta: { fontSize: 15, fontWeight: "400" },
  fieldLabel: { fontSize: 16, fontWeight: "600" },
  smallButton: { fontSize: 16, fontWeight: "700" },
  badge: { fontSize: 14, fontWeight: "700" },
  // WP40: de titel in de kop van de selectiestand (zoals de iOS-navigatiebalk)
  // en de labels in de selectiebalk onderin (die groeien hoogstens 1,2× mee,
  // via de prop, zoals de tabbalk; A6).
  navTitle: { fontSize: 17, fontWeight: "600" },
  barLabel: { fontSize: 15, fontWeight: "600" },
  tabLabel: { fontSize: 13, fontWeight: "600", maxFontSizeMultiplier: 1.2 },
  tabLabelActive: { fontSize: 13, fontWeight: "700", maxFontSizeMultiplier: 1.2 },
} as const satisfies Record<string, TypeRole>;

export type TypeRoleName = keyof typeof typography;

// Vanaf deze tekstvergroting gaan naast elkaar staande vlakken onder elkaar
// (design.md §3): de groepstabs, het icoon van een melding, de tegels van Geld.
export const LARGE_TEXT_SCALE = 1.2;
