// WP16 §Routes. Groep en Album staan in de stack van de Home-tab, met Mijn
// groepen als wortel op `/`. De groepstabs hebben geen eigen route.

export function groupPath(groupId: string): string {
  return `/groep/${encodeURIComponent(groupId)}`;
}

// WP60 FC20: de groep onder het doel van een melding, op de tab van dat doel.
export type BackTab = "albums" | "films" | "geld";

export function groupTabPath(groupId: string, tab: BackTab): string {
  return `${groupPath(groupId)}?tab=${tab}`;
}

export function albumPath(groupId: string, albumId: string): string {
  return `${groupPath(groupId)}/album/${encodeURIComponent(albumId)}`;
}

// WP17a: het foto-detail staat onder het album, in dezelfde stack.
export function photoPath(groupId: string, albumId: string, photoId: string): string {
  return `${albumPath(groupId, albumId)}/foto/${encodeURIComponent(photoId)}`;
}

// WP17b: het draaischerm van een foto, in dezelfde stack als het detail.
export function rotatePath(groupId: string, albumId: string, photoId: string): string {
  return `${albumPath(groupId, albumId)}/draaien/${encodeURIComponent(photoId)}`;
}

// WP17d: de kaart van een album, en "Locatie wijzigen" van een foto (in het
// album en in Mijn foto's). `ids`: het detail toont alleen die foto's (een
// speld op de kaart, of "zonder locatie").
export function albumMapPath(groupId: string, albumId: string): string {
  return `${albumPath(groupId, albumId)}/kaart`;
}

export function locationPath(groupId: string, albumId: string, photoId: string): string {
  return `${albumPath(groupId, albumId)}/locatie/${encodeURIComponent(photoId)}`;
}

export function myLocationPath(photoId: string): string {
  return `/mijn-fotos/locatie/${encodeURIComponent(photoId)}`;
}

export function photoSubsetPath(groupId: string, albumId: string, photoIds: readonly string[]): string {
  const first = photoIds[0] ?? "";
  return `${photoPath(groupId, albumId, first)}?ids=${photoIds.map(encodeURIComponent).join(",")}`;
}

// WP28b: beheer. Nieuwe groep en Nieuw album zijn modaal in de Home-stack;
// Bewerk groep en Bewerk album liggen boven hun scherm.
export function newGroupPath(): string {
  return "/nieuwe-groep";
}

export function newAlbumPath(groupId: string): string {
  return `${groupPath(groupId)}/nieuw-album`;
}

// WP19b: Uitnodigen is modaal in de Home-stack, zoals Nieuw album. Geen
// "uitnodigen" als groepstab-route (WP16).
export function invitePath(groupId: string): string {
  return `${groupPath(groupId)}/nieuwe-uitnodiging`;
}

export function editGroupPath(groupId: string): string {
  return `${groupPath(groupId)}/bewerken`;
}

export function editAlbumPath(groupId: string, albumId: string): string {
  return `${albumPath(groupId, albumId)}/bewerken`;
}

// WP17c: Mijn foto's heeft een eigen stack in zijn tab, met het detail (swipen
// door je eigen foto's) en het draaischerm. Het detail kent de stand van de
// lijst: de schakelaar en hoeveel er geladen is.
export function myPhotoPath(photoId: string, opts: { withoutAlbum: boolean; loaded: number }): string {
  const q = `n=${opts.loaded}${opts.withoutAlbum ? "&los=1" : ""}`;
  return `/mijn-fotos/foto/${encodeURIComponent(photoId)}?${q}`;
}

export function myRotatePath(photoId: string): string {
  return `/mijn-fotos/draaien/${encodeURIComponent(photoId)}`;
}

// WP21: het filmscherm van een clubfilm, onder de groep in de Home-stack.
export function filmPath(groupId: string, filmId: string): string {
  return `${groupPath(groupId)}/film/${encodeURIComponent(filmId)}`;
}

// WP38c (38c-19): de projectpagina van een filmproject onder de groep, en
// "Filmproject starten" modaal, zoals Nieuw album.
export function filmProjectPath(groupId: string, projectId: string): string {
  return `${groupPath(groupId)}/filmproject/${encodeURIComponent(projectId)}`;
}

export function newFilmProjectPath(groupId: string): string {
  return `${groupPath(groupId)}/nieuw-filmproject`;
}

// WP41: Geld. Het overzicht van een afrekening, de hele tabel en één
// deelnemer, onder de groep in de Home-stack. De deelnemer staat op zijn naam
// in de route (uniek per afrekening), zodat hij na opnieuw sturen dezelfde blijft.
export function settlementPath(groupId: string, settlementId: string): string {
  return `${groupPath(groupId)}/geld/${encodeURIComponent(settlementId)}`;
}

export function settlementTablePath(groupId: string, settlementId: string): string {
  return `${settlementPath(groupId, settlementId)}/tabel`;
}

export function participantPath(groupId: string, settlementId: string, name: string): string {
  return `${settlementPath(groupId, settlementId)}/deelnemer/${encodeURIComponent(name)}`;
}

// WP48 §A6: Nieuwe declaratie modaal in de Home-stack, zoals Nieuw album; één
// declaratie onder de groep, terug naar Geld. Niet onder `geld/`: daar staat
// de dynamische route van een afrekening.
export function newClaimPath(groupId: string): string {
  return `${groupPath(groupId)}/nieuwe-declaratie`;
}

export function claimPath(groupId: string, claimId: string): string {
  return `${groupPath(groupId)}/declaratie/${encodeURIComponent(claimId)}`;
}

// WP50: gezichtsherkenning. "Foto's met …" (A-invariant 13) en het detail dat
// door die lijst veegt (C6) staan in de stack waar je vandaan komt: de groep
// (Leden, of een naam onder een foto in een album), Mijn foto's (een naam
// onder een eigen foto) of Profiel ("Foto's waarop ik sta"). Alleen vanuit de
// groep is er "In <groep>". `naam` is de naam die het vorige scherm al van de
// backend had, voor de titel.
export type FaceBase = { kind: "group"; groupId: string } | { kind: "mine" } | { kind: "profile" };

function faceBasePath(base: FaceBase): string {
  if (base.kind === "group") return groupPath(base.groupId);
  return base.kind === "mine" ? "/mijn-fotos" : "/profiel";
}

function nameQuery(name: string | null | undefined): string {
  return name ? `naam=${encodeURIComponent(name)}` : "";
}

export function personPath(base: FaceBase, userId: string, name?: string | null): string {
  const q = nameQuery(name);
  return `${faceBasePath(base)}/persoon/${encodeURIComponent(userId)}${q ? `?${q}` : ""}`;
}

// `inGroup`: het detail veegt door de foto's "In <groep>" (anders "Overal").
export function personPhotoPath(
  base: FaceBase,
  userId: string,
  photoId: string,
  opts: { inGroup: boolean; name?: string | null },
): string {
  const q = [opts.inGroup ? "in=groep" : "", nameQuery(opts.name)].filter(Boolean).join("&");
  return `${faceBasePath(base)}/persoon/${encodeURIComponent(userId)}/foto/${encodeURIComponent(photoId)}${q ? `?${q}` : ""}`;
}

// WP50 besluit 4: "Gezichten indelen" van de oprichter, onder de groep.
export function sortFacesPath(groupId: string): string {
  return `${groupPath(groupId)}/gezichten`;
}

// WP50 besluit 1: het toestemmingsscherm in Profiel.
export function consentPath(): string {
  return "/profiel/gezichtsherkenning";
}

// WP60 §A7: een bericht sturen (alleen de oprichter), onder de groep.
export function sendMessagePath(groupId: string): string {
  return `${groupPath(groupId)}/bericht`;
}

export type TargetList = "films" | "evenementen" | "albums";

export function messageTargetPath(groupId: string, all?: TargetList): string {
  return `${sendMessagePath(groupId)}/doel${all ? `/${all}` : ""}`;
}

export function sentMessagesPath(groupId: string): string {
  return `${groupPath(groupId)}/berichten`;
}
