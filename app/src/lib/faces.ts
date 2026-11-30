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

export type FaceMenuItem = "thisIsMe" | "notOnIt" | "whoIsOn";

/**
 * De gezichtsacties onder Acties, in deze volgorde, boven de bestaande. Niet
 * bij een foto die niet meedoet, niet bij een filmpje (C8), en niet zolang
 * `onPhoto` laadt (`people` undefined).
 */
export function faceMenuItems({
  on,
  me,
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
  const items: FaceMenuItem[] = [people.some((p) => p._id === me) ? "notOnIt" : "thisIsMe"];
  if (founderGroupId !== null) items.push("whoIsOn");
  return items;
}

const MENU_LABELS: Record<FaceMenuItem, string> = {
  thisIsMe: "Dit ben ik…",
  notOnIt: "Ik sta hier niet op",
  whoIsOn: "Wie staat erop…",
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

// --- Kiezen in de stap (A-invarianten 5, 7, 8) ------------------------------------------------

export type FaceChoice = "pick" | "current" | "taken";

/**
 * Per gezicht of het te kiezen is voor `target` (de caller zelf, of het lid
 * dat de oprichter koos), in leesvolgorde van de getoonde foto: zonder lid te
 * kiezen, van het doel "current", van een ander niet te kiezen.
 */
export function faceChoices<F extends { _id: string; box: Box; userId: string | null }>({
  faces,
  target,
  exifOrientation,
}: {
  faces: readonly F[];
  target: string;
  exifOrientation: number | undefined;
}): { faceId: F["_id"]; state: FaceChoice }[] {
  return faces
    .map((f) => ({ f, d: displayedBox(f.box, exifOrientation) }))
    .sort((a, b) => a.d.x + a.d.w / 2 - (b.d.x + b.d.w / 2) || a.d.y - b.d.y)
    .map(({ f }) => ({
      faceId: f._id,
      state: f.userId === null ? "pick" : f.userId === target ? "current" : "taken",
    }));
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

// --- Kaarten bij Gezichten indelen (A-invariant 12) -------------------------------------------

/**
 * Een kaart per groepje: het aantal verschillende foto's, en hooguit `max`
 * gezichten, elk van een andere foto, in de volgorde van de backend.
 */
export function clusterCard<F extends { photoId: string }>(
  cluster: { faces: readonly F[] },
  max: number,
): { photos: number; sample: F[] } {
  const seen = new Set<string>();
  const sample: F[] = [];
  for (const f of cluster.faces) {
    if (seen.has(f.photoId)) continue;
    seen.add(f.photoId);
    if (sample.length < max) sample.push(f);
  }
  return { photos: seen.size, sample };
}

/** "1 foto", "12 foto's". */
export function photoCount(n: number): string {
  return n === 1 ? "1 foto" : `${n} foto's`;
}
