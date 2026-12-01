import { ConvexError } from "convex/values";
import { swapsAspect } from "./photos";

// WP50: gezichtsherkenning in de app, de pure logica. Spec:
// docs/work-packages/WP50-gezichten-app.md §Spec-criticus aanvullingen
// (antwoorden 1, 3, 6; A-invarianten 1-5, 7-9, 12; testcontract). De backend
// is WP43 (§A8, besluit 20) en WP51. De app toont alleen wat de backend geeft
// (A-invariant 2): namen uit `people`, nooit een naam bij een gezicht zonder
// lid, en geen aantal onbekende gezichten.

export type Box = { x: number; y: number; w: number; h: number };
type Size = { width: number; height: number };
export type Rect = { left: number; top: number; width: number; height: number };

type MyGroup = { _id: string; faceRecognition?: boolean; createdBy: string };
type PhotoGroup = { groupId: string };

// --- Wanneer een foto meedoet (antwoord 1, A-invariant 1) -------------------------------

/**
 * De foto doet mee als hij in een album staat van een eigen groep met de
 * schakelaar aan: dezelfde regel als `faces.onPhoto`. Zolang een van beide
 * lijsten laadt: nee, zodat er niets verschijnt dat daarna weer verdwijnt.
 */
export function facesOn({
  photoGroups,
  myGroups,
}: {
  photoGroups: readonly PhotoGroup[] | undefined;
  myGroups: readonly MyGroup[] | undefined;
}): boolean {
  if (!photoGroups || !myGroups) return false;
  const on = new Set(myGroups.filter((g) => g.faceRecognition === true).map((g) => g._id));
  return photoGroups.some((g) => on.has(g.groupId));
}

/**
 * De groep voor de opties van de oprichter: de groep van de route als die
 * meetelt, anders de eerste groep van de foto die meetelt. Meetellen: de
 * caller is er oprichter, de schakelaar staat aan, en de foto staat erin.
 */
export function founderFaceGroup({
  me,
  routeGroupId,
  photoGroups,
  myGroups,
}: {
  me: string;
  routeGroupId: string | null;
  photoGroups: readonly PhotoGroup[] | undefined;
  myGroups: readonly MyGroup[] | undefined;
}): string | null {
  if (!photoGroups || !myGroups) return null;
  const mine = new Set(myGroups.filter((g) => g.faceRecognition === true && g.createdBy === me).map((g) => g._id));
  const counting = photoGroups.map((g) => g.groupId).filter((id) => mine.has(id));
  if (routeGroupId !== null && counting.includes(routeGroupId)) return routeGroupId;
  return counting[0] ?? null;
}

// --- De acties (A-invariant 4) -----------------------------------------------------------

export type FaceMenuItem = "thisIsMe" | "whoIsOn";

/**
 * G2: welke gezichtsactie onder Acties staat, boven de bestaande: "Wie staat
 * erop…" voor de oprichter, anders "Dit ben ik…" (ook als de caller er al op
 * staat: weghalen is de ✕ in de bewerkstand). Geen bij een foto die niet
 * meedoet of een filmpje (C8). Alleen de keuze zelf: of de actie al vaststaat
 * (de reads geladen, ook `myConsent`), beslist `faceMenuNow` (WP57 A6), die
 * deze functie pas aanroept als alles er is. Hier geeft `people` undefined
 * dus geen actie, niet "wachten".
 */
export function faceMenuItems({
  on,
  people,
  founderGroupId,
  isVideo,
}: {
  on: boolean;
  me: string;
  people: readonly { _id: string }[] | undefined;
  founderGroupId: string | null;
  isVideo: boolean;
}): FaceMenuItem[] {
  if (!on || isVideo || people === undefined) return [];
  return [founderGroupId !== null ? "whoIsOn" : "thisIsMe"];
}

/**
 * WP57 A6: de gezichtsacties onder Acties zodra ze vaststaan, of `null`
 * zolang een read die ervoor nodig is nog laadt (`undefined`). Meteen vast bij
 * een filmpje, op het web, en als geen eigen groep de schakelaar aan heeft.
 * Anders na de groepen van de foto; bij een foto die meedoet daarna na
 * `onPhoto`, en voor een gewoon lid ook na `myConsent` (anders vraagt de app
 * om toestemming die er misschien al is). De oprichter heeft `myConsent` niet
 * nodig.
 */
export function faceMenuNow({
  isVideo,
  readOnly,
  me,
  routeGroupId,
  photoGroups,
  myGroups,
  people,
  consent,
}: {
  isVideo: boolean;
  readOnly: boolean;
  me: string;
  routeGroupId: string | null;
  photoGroups: readonly PhotoGroup[] | undefined;
  myGroups: readonly MyGroup[] | undefined;
  people: readonly { _id: string }[] | undefined;
  consent: boolean | undefined;
}): FaceMenuItem[] | null {
  if (isVideo || readOnly) return [];
  if (myGroups === undefined) return null;
  if (!myGroups.some((g) => g.faceRecognition === true)) return [];
  if (photoGroups === undefined) return null;
  const on = facesOn({ photoGroups, myGroups });
  if (!on) return [];
  if (people === undefined) return null;
  const founderGroupId = founderFaceGroup({ me, routeGroupId, photoGroups, myGroups });
  if (founderGroupId === null && consent === undefined) return null;
  return faceMenuItems({ on, me, people, founderGroupId, isVideo });
}

/**
 * WP57 A7: Acties wacht tot de gezichtsactie vaststaat. Aanroepen bij een tik
 * (`tap`) en bij elke nieuwe stand. `waiting` is de foto waarop gewacht wordt;
 * `open` de gezichtsacties waarmee het menu nu opengaat (ook `[]`), of `null`
 * (geen menu). Het menu opent hooguit één keer per wachten; een andere foto,
 * of het scherm uit beeld, laat het wachten vervallen.
 */
export function actionsMenu({
  waiting,
  tap,
  photoId,
  items,
  inView,
}: {
  waiting: string | null;
  tap: boolean;
  photoId: string | undefined;
  items: FaceMenuItem[] | null;
  inView: boolean;
}): { waiting: string | null; open: FaceMenuItem[] | null } {
  if (tap) {
    if (photoId === undefined || !inView) return { waiting: null, open: null };
    return items !== null ? { waiting: null, open: items } : { waiting: photoId, open: null };
  }
  if (waiting === null || !inView || photoId !== waiting) return { waiting: null, open: null };
  return items !== null ? { waiting: null, open: items } : { waiting, open: null };
}

const MENU_LABELS: Record<FaceMenuItem, string> = {
  thisIsMe: "Dit ben ik…",
  // C4 (besluit na A): de sleutel als emoji in het menu.
  whoIsOn: "Wie staat erop… \u{1F511}",
};

export function faceMenuLabel(item: FaceMenuItem): string {
  return MENU_LABELS[item];
}

// --- Per groep (A-invariant 2) -----------------------------------------------------------

/** Wat Leden en Bewerk groep tonen. Alleen de oprichter; een admin ziet wat een lid ziet. */
export function groupFaceView({ me, group }: { me: string; group: { createdBy: string; faceRecognition?: boolean } }): {
  faceSwitch: boolean;
  sortFaces: boolean;
  memberPhotos: boolean;
} {
  const founder = group.createdBy === me;
  const on = group.faceRecognition === true;
  return { faceSwitch: founder, sortFaces: founder && on, memberPhotos: on };
}

// --- De rij in Profiel (antwoord 6) -------------------------------------------------------

/**
 * Zichtbaar als een eigen groep de schakelaar aan heeft, of als de
 * toestemming aan staat (om hem uit te kunnen zetten). De stand pas als
 * `myConsent` er is.
 */
export function consentRow({
  myGroups,
  consent,
}: {
  myGroups: readonly { faceRecognition?: boolean }[] | undefined;
  consent: boolean | undefined;
}): { visible: boolean; value: "Aan" | "Uit" | null } {
  const anyOn = myGroups?.some((g) => g.faceRecognition === true) ?? false;
  return {
    visible: anyOn || consent === true,
    value: consent === undefined ? null : consent ? "Aan" : "Uit",
  };
}

// --- De plek in de getoonde foto (A-invariant 8) --------------------------------------------

function validTag(tag: number | undefined): number {
  return tag !== undefined && Number.isInteger(tag) && tag >= 1 && tag <= 8 ? tag : 1;
}

/**
 * De plek van een gezicht in de rechtop gezette foto, als deel van 0 tot 1.
 * `box` hoort bij de ruwe pixels (WP43 A1.2); de stand zet ze rechtop zoals
 * `orientationTransform` in lib/photos (eerst spiegelen, dan draaien). Geen
 * of een ongeldige stand (een HEIC, WP25): zoals opgeslagen.
 */
export function displayedBox(box: Box, exifOrientation: number | undefined): Box {
  const { x, y, w, h } = box;
  switch (validTag(exifOrientation)) {
    case 2:
      return { x: 1 - x - w, y, w, h };
    case 3:
      return { x: 1 - x - w, y: 1 - y - h, w, h };
    case 4:
      return { x, y: 1 - y - h, w, h };
    case 5:
      return { x: y, y: x, w: h, h: w };
    case 6:
      return { x: 1 - y - h, y: x, w: h, h: w };
    case 7:
      return { x: 1 - y - h, y: 1 - x - w, w: h, h: w };
    case 8:
      return { x: y, y: 1 - x - w, w: h, h: w };
    default:
      return { x, y, w, h };
  }
}

/** De maat van de rechtop gezette foto, uit de maat van de ruwe pixels. */
function uprightSize(image: Size, exifOrientation: number | undefined): Size {
  return swapsAspect(validTag(exifOrientation)) ? { width: image.height, height: image.width } : image;
}

/**
 * Het kader in punten, als de rechtop gezette foto passend (contain) in
 * `frame` staat. `image` is de maat van het geladen beeld in ruwe pixels (niet
 * `width`/`height` uit de database: die ontbreken bij bijna elke foto op prod).
 */
export function faceFrame(
  box: Box,
  { exifOrientation, image, frame }: { exifOrientation: number | undefined; image: Size; frame: Size },
): Rect {
  const upright = uprightSize(image, exifOrientation);
  const scale = Math.min(frame.width / upright.width, frame.height / upright.height);
  const width = upright.width * scale;
  const height = upright.height * scale;
  const left = (frame.width - width) / 2;
  const top = (frame.height - height) / 2;
  const d = displayedBox(box, exifOrientation);
  return { left: left + d.x * width, top: top + d.y * height, width: d.w * width, height: d.h * height };
}

/** Zoveel van de uitsnede vult het gezicht (langste zijde); de rest is ruimte eromheen. */
const CROP_FILL = 0.6;

/**
 * Waar de rechtop gezette foto staat in een vierkante uitsnede van `size`
 * punten: het gezicht in het midden, helemaal in beeld, en het vult
 * `CROP_FILL` van de uitsnede (minstens de helft). Bij een gezicht aan de rand
 * valt een deel van de uitsnede buiten de foto.
 */
export function faceCrop(
  box: Box,
  { exifOrientation, image, size }: { exifOrientation: number | undefined; image: Size; size: number },
): Rect {
  const upright = uprightSize(image, exifOrientation);
  const aspect = upright.width / upright.height;
  const d = displayedBox(box, exifOrientation);
  // Bij een fotobreedte van 1: de maat van het gezicht in die eenheid.
  const faceW = Math.max(d.w, 1e-6);
  const faceH = Math.max(d.h / aspect, 1e-6);
  const width = (size * CROP_FILL) / Math.max(faceW, faceH);
  const height = width / aspect;
  return {
    left: size / 2 - (d.x + d.w / 2) * width,
    top: size / 2 - (d.y + d.h / 2) * height,
    width,
    height,
  };
}

/** *Klein* heeft een langste zijde van hooguit 512 pixels (WP25). */
const SMALL_LONG_SIDE = 512;

/**
 * Welk formaat voor een uitsnede, vóór het laden (de maat van het beeld is
 * dan nog niet bekend): *klein* als het gezicht daarin minstens `pixels`
 * pixels is, anders *groot*.
 */
export function cropFormat(box: Box, pixels: number): "klein" | "groot" {
  return Math.max(box.w, box.h) * SMALL_LONG_SIDE >= pixels ? "klein" : "groot";
}

// --- "Op deze foto" (A-invariant 3) ---------------------------------------------------------

type Person = { _id: string; name?: string };
type ShownFace = { box: Box; userId: string | null };

function nameOf(p: Person): string | null {
  const name = p.name?.trim();
  return name ? name : null;
}

function centerX(box: Box, exifOrientation: number | undefined): number {
  const d = displayedBox(box, exifOrientation);
  return d.x + d.w / 2;
}

/**
 * De namen van "Op deze foto", alleen uit `people`: "Jij" vooraan, dan de
 * anderen met een gezicht van links naar rechts (zoals de foto getoond
 * wordt), dan wie niet in beeld is op naam, en wie geen naam heeft onderaan.
 * Een gezicht zonder lid, of van iemand die niet in `people` staat, geeft
 * geen naam.
 */
export function peopleLine({
  me,
  people,
  faces,
  exifOrientation,
}: {
  me: string;
  people: readonly Person[];
  faces: readonly ShownFace[];
  exifOrientation: number | undefined;
}): { userId: string; label: string }[] {
  const leftmost = new Map<string, number>();
  for (const f of faces) {
    if (f.userId === null) continue;
    const x = centerX(f.box, exifOrientation);
    const known = leftmost.get(f.userId);
    if (known === undefined || x < known) leftmost.set(f.userId, x);
  }
  const self: { userId: string; label: string }[] = [];
  const inView: { userId: string; label: string; x: number }[] = [];
  const named: { userId: string; label: string }[] = [];
  const unnamed: { userId: string; label: string }[] = [];
  for (const p of people) {
    if (p._id === me) {
      self.push({ userId: p._id, label: "Jij" });
      continue;
    }
    const label = nameOf(p) ?? "Naam onbekend";
    const x = leftmost.get(p._id);
    if (x !== undefined) inView.push({ userId: p._id, label, x });
    else if (nameOf(p) !== null) named.push({ userId: p._id, label });
    else unnamed.push({ userId: p._id, label });
  }
  inView.sort((a, b) => a.x - b.x);
  named.sort((a, b) => a.label.localeCompare(b.label, "nl"));
  return [...self, ...inView.map(({ userId, label }) => ({ userId, label })), ...named, ...unnamed];
}

// --- De bewerkstand "Wie staat erop?" (G2, A-invarianten 5-7) -----------------------------

export type EditRole = "founder" | "member";

/** Klaar (oprichter) of één handeling die de stand sluit (lid); de sleutel in de kop. */
export function editMode(role: EditRole): { done: boolean; closeAfterAction: boolean; key: boolean } {
  return role === "founder"
    ? { done: true, closeAfterAction: false, key: true }
    : { done: false, closeAfterAction: true, key: false };
}

type Member = { _id: string; name?: string };

function labelOf(userId: string, me: string, name: string | null | undefined): string {
  if (userId === me) return "Jij";
  const n = name?.trim();
  return n ? n : "Naam onbekend";
}

/** "Jij" vooraan, dan op naam, wie geen naam heeft onderaan. */
function byLabel<T extends { userId: string; label: string }>(me: string, named: (r: T) => boolean) {
  return (a: T, b: T) =>
    Number(b.userId === me) - Number(a.userId === me) ||
    Number(named(b)) - Number(named(a)) ||
    a.label.localeCompare(b.label, "nl");
}

function readingOrder<F extends { box: Box }>(faces: readonly F[], exifOrientation: number | undefined): F[] {
  return faces
    .map((f) => ({ f, d: displayedBox(f.box, exifOrientation) }))
    .sort((a, b) => a.d.x + a.d.w / 2 - (b.d.x + b.d.w / 2) || a.d.y - b.d.y)
    .map(({ f }) => f);
}

export type EditFace<F> = {
  faceId: string;
  face: F;
  userId: string | null;
  label: string;
  /** Een ✕ bij het label (weghalen van de hele foto). */
  remove: boolean;
  /** Wat een tik op het kader doet. */
  tap: "whoIsThis" | "assignMe" | null;
  /** Herkenbaar niet te kiezen (WP43 besluit 18; of buiten de groep van de oprichter). */
  dimmed: boolean;
  a11y: string;
};

/**
 * Per gezicht, in leesvolgorde, het label en wat er kan. `members`: de leden
 * van de groep van de oprichter (voor een gewoon lid niet nodig). Een vrij
 * gezicht ("?") noemt nooit een naam.
 */
export function editFaces<F extends { _id: string; box: Box; userId: string | null }>({
  role,
  me,
  faces,
  people,
  members,
  exifOrientation,
}: {
  role: EditRole;
  me: string;
  faces: readonly F[];
  people: readonly Person[];
  members: readonly string[];
  exifOrientation: number | undefined;
}): EditFace<F>[] {
  const names = new Map(people.map((p) => [p._id, p.name]));
  const inGroup = new Set(members);
  const ordered = readingOrder(faces, exifOrientation);
  return ordered.map((face, i) => {
    const base = { faceId: face._id, face, userId: face.userId };
    if (face.userId === null) {
      return {
        ...base,
        label: "?",
        remove: false,
        tap: role === "founder" ? "whoIsThis" : "assignMe",
        dimmed: false,
        a11y: `Gezicht ${i + 1} van ${ordered.length}, nog niemand`,
      };
    }
    const label = labelOf(face.userId, me, names.get(face.userId));
    const mine = face.userId === me;
    const canChange = role === "founder" ? inGroup.has(face.userId) : mine;
    if (!canChange) {
      return { ...base, label, remove: false, tap: null, dimmed: true, a11y: `${label}, niet te kiezen` };
    }
    return { ...base, label, remove: true, tap: role === "founder" ? "whoIsThis" : null, dimmed: false, a11y: label };
  });
}

export type WhoRow = {
  userId: string;
  label: string;
  note: "al op deze foto" | "geen toestemming" | null;
  enabled: boolean;
};

/**
 * De lijst Wie is dit? van de oprichter: bovenaan wie nu op dat gezicht
 * staat (met ✕), daaronder de leden van zijn groep: vrij, dan al op deze
 * foto, dan zonder toestemming (grijs).
 */
export function whoIsThis({
  me,
  faceUserId,
  members,
  consenting,
  people,
}: {
  me: string;
  faceUserId: string | null;
  members: readonly Member[];
  consenting: readonly string[];
  people: readonly Person[];
  faces: readonly ShownFace[];
}): { current: { userId: string; label: string } | null; rows: WhoRow[] } {
  const allowed = new Set(consenting);
  const onPhoto = new Set(people.map((p) => p._id));
  const names = new Map<string, string | undefined>([
    ...members.map((m) => [m._id, m.name] as const),
    ...people.map((p) => [p._id, p.name] as const),
  ]);
  const current =
    faceUserId === null ? null : { userId: faceUserId, label: labelOf(faceUserId, me, names.get(faceUserId)) };
  const rows = members
    .filter((m) => m._id !== faceUserId)
    .map((m) => {
      const label = labelOf(m._id, me, m.name);
      const named = m._id === me || Boolean(m.name?.trim());
      if (!allowed.has(m._id))
        return { row: { userId: m._id, label, note: "geen toestemming" as const, enabled: false }, rank: 2, named };
      if (onPhoto.has(m._id))
        return { row: { userId: m._id, label, note: "al op deze foto" as const, enabled: true }, rank: 1, named };
      return { row: { userId: m._id, label, note: null, enabled: true }, rank: 0, named };
    })
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(b.row.userId === me) - Number(a.row.userId === me) ||
        Number(b.named) - Number(a.named) ||
        a.row.label.localeCompare(b.row.label, "nl"),
    )
    .map((x) => x.row);
  return { current, rows };
}

export type FaceCall = { call: "unassign"; userId: string } | { call: "assign"; userId: string; faceId: string };

/**
 * De aanroepen na een keuze in Wie is dit?, in volgorde. Een gezicht van een
 * ander lid gaat niet in één stap over (besluit 18): eerst eraf, dan erop
 * (D2). `chosen` null is de ✕.
 */
export function chooseWho({
  faceId,
  current,
  chosen,
}: {
  faceId: string;
  current: string | null;
  chosen: string | null;
}): FaceCall[] {
  if (chosen === current) return [];
  const out: FaceCall[] = current !== null ? [{ call: "unassign", userId: current }] : [];
  if (chosen !== null) out.push({ call: "assign", userId: chosen, faceId });
  return out;
}

/** Wie op de foto staat zonder kader. */
function withoutFace(people: readonly Person[], faces: readonly ShownFace[]): Person[] {
  const onFace = new Set(faces.map((f) => f.userId).filter((id): id is string => id !== null));
  return people.filter((p) => !onFace.has(p._id));
}

/**
 * De rij Zonder smoeltje (G3): wie erop staat zonder kader, als chips; ✕ bij
 * wie de caller mag weghalen; en "+ Lid" (oprichter) of "+ Ik" (lid dat er
 * nog niet op staat).
 */
export function noFaceRow({
  role,
  me,
  people,
  faces,
  members,
}: {
  role: EditRole;
  me: string;
  people: readonly Person[];
  faces: readonly ShownFace[];
  members: readonly string[];
}): { chips: { userId: string; label: string; remove: boolean }[]; add: "+ Lid" | "+ Ik" | null } {
  const inGroup = new Set(members);
  const chips = withoutFace(people, faces)
    .map((p) => ({
      userId: p._id,
      label: labelOf(p._id, me, p.name),
      remove: role === "founder" ? inGroup.has(p._id) : p._id === me,
      named: p._id === me || Boolean(p.name?.trim()),
    }))
    .sort(byLabel(me, (r) => r.named))
    .map(({ userId, label, remove }) => ({ userId, label, remove }));
  const add = role === "founder" ? "+ Lid" : people.some((p) => p._id === me) ? null : "+ Ik";
  return { chips, add };
}

/**
 * De lijst achter "+ Lid": de leden van de groep die niet op een kader
 * staan; wie zonder smoeltje op de foto staat, is aangevinkt; zonder
 * toestemming grijs en onderaan.
 */
export function noFaceChoices({
  me,
  members,
  consenting,
  people,
  faces,
}: {
  me: string;
  members: readonly Member[];
  consenting: readonly string[];
  people: readonly Person[];
  faces: readonly ShownFace[];
}): { userId: string; label: string; checked: boolean; enabled: boolean; note: "geen toestemming" | null }[] {
  const allowed = new Set(consenting);
  const onFace = new Set(faces.map((f) => f.userId).filter((id): id is string => id !== null));
  const onPhoto = new Set(people.map((p) => p._id));
  return members
    .filter((m) => !onFace.has(m._id))
    .map((m) => ({
      userId: m._id,
      label: labelOf(m._id, me, m.name),
      checked: onPhoto.has(m._id),
      enabled: allowed.has(m._id),
      note: allowed.has(m._id) ? null : ("geen toestemming" as const),
      named: m._id === me || Boolean(m.name?.trim()),
    }))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || byLabel(me, (r: typeof a) => r.named)(a, b))
    .map(({ userId, label, checked, enabled, note }) => ({ userId, label, checked, enabled, note }));
}

/** Opslaan bij "+ Lid": wie erbij kwam toewijzen, wie uitgevinkt werd weghalen. */
export function noFaceSave(
  before: readonly string[],
  after: readonly string[],
): { assign: string[]; unassign: string[] } {
  const was = new Set(before);
  const now = new Set(after);
  return { assign: after.filter((id) => !was.has(id)), unassign: before.filter((id) => !now.has(id)) };
}

/** G3: de zin bij zonder smoeltje; `null` is de caller zelf. */
export function noFaceText(name: string | null): string {
  return name === null ? "Ik sta erop, maar zonder smoeltje" : `${name} staat erop, maar zonder smoeltje`;
}

// --- Weigeringen (A-invariant 9) ------------------------------------------------------------

export type FaceAction =
  "assign" | "unassign" | "setConsent" | "assignCluster" | "markNotMember" | "setFaceRecognition";

function codeOf(error: unknown): string | null {
  if (!(error instanceof ConvexError)) return null;
  const data: unknown = error.data;
  if (typeof data !== "object" || data === null) return null;
  const code: unknown = (data as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

const GENERAL = { title: "Helaas, dat lukte niet", message: "Er is niets veranderd. Probeer het later opnieuw." };

/**
 * De melding bij een weigering, alleen uit de code (nooit de tekst van de
 * fout). `by`: de caller over zichzelf, of de oprichter over een lid
 * (`name`). `withFace`: met een aangewezen gezicht. `toConsent`: de melding
 * leidt naar het toestemmingsscherm.
 */
export function faceRefusal(
  error: unknown,
  {
    action,
    by,
    withFace,
    name,
  }: { action: FaceAction; by: "self" | "founder"; withFace: boolean; name: string | null },
): { title: string; message: string; toConsent: boolean } {
  const out = (title: string, message: string, toConsent = false) => ({ title, message, toConsent });
  switch (codeOf(error)) {
    case "NO_CONSENT":
      return out("Gezichtsherkenning staat uit", "Zet hem eerst aan, dan kun je jezelf aanwijzen.", true);
    case "MEMBER_DECIDED":
      if (by === "founder") {
        return out(
          `${name ?? "Dit lid"} besliste zelf al over deze foto`,
          withFace
            ? "Of dit gezicht hoort al bij iemand anders. Kies dan een ander gezicht."
            : "Wat het lid zelf zei, gaat voor.",
        );
      }
      return out(
        "Dit gezicht hoort al bij iemand anders",
        "Kies een ander gezicht, of tik op “Ik sta erop, maar zonder smoeltje”.",
      );
    case "CONSENT_WIPING":
      return out("Je gegevens worden nog gewist", "Probeer het over een paar minuten opnieuw.");
    case "NOT_ALLOWED":
      return out("Dat kan alleen de oprichter", "Misschien is iemand anders net oprichter geworden.");
    case "NOT_MEMBER":
      if (action === "assignCluster") {
        return out("Dat kan niet meer", "Dit lid zit niet meer in de groep, of zette gezichtsherkenning uit.");
      }
      if (action === "markNotMember" || action === "setFaceRecognition") {
        return out("Dat kan niet meer", "Je bent geen lid meer van deze groep, of de groep bestaat niet meer.");
      }
      return out("Dat kan niet meer", "De foto is weg, of gezichtsherkenning staat hier niet meer aan.");
    default:
      return out(GENERAL.title, GENERAL.message);
  }
}

// --- Gezichten indelen (G1, A-invariant 12) ------------------------------------------------

/** Het aantal groepjes op de rij in Leden: het getal, "99+" bij meer, niets bij 0. */
export function clusterCountText({ count, more }: { count: number; more: boolean }): string | null {
  if (count === 0) return null;
  return more ? `${count}+` : String(count);
}

/** "1 foto", "12 foto's". */
export function photoCount(n: number): string {
  return n === 1 ? "1 foto" : `${n} foto's`;
}

// --- "Foto's van …" met alle foto's (WP57 A1–A5) ------------------------------------------

/** Eén pagina van `faces.photosOfPage`, met de cursor waarvoor hij kwam. */
export type PhotosOfAnswer<T extends { photo: { _id: string } }> = {
  cursor: string | null;
  value: { page: readonly T[]; isDone: boolean; continueCursor: string };
};

export type PhotosOfList<T> = { items: T[]; isDone: boolean };

/**
 * De keten van pagina's (A1–A3). `pages[k]` is het laatste antwoord voor
 * pagina k, of `undefined`. Geeft de cursors die nu een abonnement horen te
 * hebben (`cursors[0]` is het begin) en de lijst, of `null` zolang een pagina
 * nog geen antwoord heeft op zijn huidige cursor.
 *
 * Pagina k+1 begint bij de `continueCursor` van pagina k zoals die nu is; heeft
 * pagina k nog alleen een antwoord op een oude cursor, dan die van dat
 * antwoord (pagina k+1 blijft zo staan tot pagina k er weer is). Een pagina
 * komt erbij zolang de lijst korter is dan `limit`; een pagina die al geladen
 * is, blijft. Na een pagina die klaar is, een lege cursor, of een cursor die
 * al in de keten staat, komt er geen meer. In die laatste twee gevallen kan de
 * keten niet verder, en telt de lijst als klaar (anders wacht het scherm
 * eeuwig).
 */
export function photosOfPages<T extends { photo: { _id: string } }>({
  pages,
  limit,
}: {
  pages: readonly (PhotosOfAnswer<T> | undefined)[];
  limit: number;
}): { cursors: (string | null)[]; list: PhotosOfList<T> | null } {
  const cursors: (string | null)[] = [null];
  const seen = new Set<string>();
  const items: T[] = [];
  let fresh = true;
  let isDone = false;
  for (let k = 0; ; k++) {
    const answer = pages[k];
    if (answer === undefined) {
      fresh = false;
      break;
    }
    if (answer.cursor !== cursors[k]) fresh = false;
    for (const item of answer.value.page) {
      if (seen.has(item.photo._id)) continue;
      seen.add(item.photo._id);
      items.push(item);
    }
    if (answer.value.isDone) {
      isDone = true;
      break;
    }
    const next = answer.value.continueCursor;
    if (next === "" || cursors.includes(next)) {
      isDone = true;
      break;
    }
    if (items.length >= limit && pages[k + 1] === undefined) break;
    cursors.push(next);
  }
  return { cursors, list: fresh ? { items, isDone } : null };
}

/** A5: het aantal bij "Foto's waarop ik sta"; nooit te laag. Niets zonder lijst. */
export function photosOfCountText(list: { items: readonly unknown[]; isDone: boolean } | null | undefined): string | null {
  if (!list) return null;
  return list.isDone ? String(list.items.length) : `${list.items.length}+`;
}

export type PersonDetailStep = { kind: "show"; photoId: string } | { kind: "more" } | { kind: "back" };

/**
 * A4: welke foto het detail van "Foto's van …" toont bij een nieuwe lijst
 * (`ids`), na de vorige (`previous`, of `null`). De foto in beeld blijft als hij
 * erin staat. Verdween hij: de eerste foto erna die er nog is, anders de foto
 * die nu direct na de laatste overgebleven voorganger staat (het begin zonder
 * voorganger), anders die voorganger. Stond hij er nog nooit in: doorladen
 * ("more") zolang de lijst niet klaar is, anders terug. Nooit een andere foto
 * dan waarop je tikte, zolang die nog kan komen.
 */
export function personDetailStep({
  ids,
  previous,
  isDone,
  current,
}: {
  ids: readonly string[];
  previous: readonly string[] | null;
  isDone: boolean;
  current: string;
}): PersonDetailStep {
  if (ids.includes(current)) return { kind: "show", photoId: current };
  const at = previous?.indexOf(current) ?? -1;
  if (previous && at >= 0 && ids.length > 0) {
    const now = new Set(ids);
    const after = previous.slice(at + 1).find((id) => now.has(id));
    if (after !== undefined) return { kind: "show", photoId: after };
    const before = previous
      .slice(0, at)
      .reverse()
      .find((id) => now.has(id));
    if (before === undefined) return { kind: "show", photoId: ids[0]! };
    const next = ids[ids.indexOf(before) + 1];
    return { kind: "show", photoId: next ?? before };
  }
  return isDone ? { kind: "back" } : { kind: "more" };
}
