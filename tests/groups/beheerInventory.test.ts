/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

// WP28 — standing rule Toegangsdefinities (work-package-specs.md): een
// inventaristest legt de publieke paden vast die een groep-, album-, lid- of
// uitnodiging-id aannemen. Een nieuw pad faalt hier tot iemand deze lijst
// bewust bijwerkt, en in de spec (§Vraag 3) zegt welke gate het heeft.
//
// Gelezen van de geëxporteerde functie-objecten (zoals WP23/WP24):
// publieke mutations en actions waarvan de args een id van zo'n tabel hebben.
// convex/_test.ts valt erbuiten: achter vlag en testgeheim (WP26).
//
// `groups:addMember` staat er niet meer in (A-keuze 1, bevestigd): een account
// in een groep zetten zonder uitnodiging of instemming is geen publiek pad.

type Registered = {
  isMutation?: boolean;
  isAction?: boolean;
  isPublic?: boolean;
  exportArgs?: () => string;
};

const convexModules = import.meta.glob<Record<string, unknown>>(
  ["../../convex/**/*.ts", "!../../convex/_generated/**", "!../../convex/**/*.d.ts"],
  { eager: true },
);

const OUT_OF_SCOPE_MODULES = new Set(["_test"]);

const PROTECTED_TABLES = ["groups", "albums", "memberships", "users", "invites"];

const EXPECTED = [
  "albums:addPhoto",
  "albums:create",
  "albums:markSeen",
  "albums:remove",
  "albums:removePhoto",
  "albums:update",
  // WP43 §A8, §A16: met de hand toewijzen en weghalen (lid zelf of oprichter),
  // en de groepjes (alleen de oprichter); anders NOT_MEMBER of NOT_ALLOWED
  // (tests/faces/assign.test.ts, tests/faces/clusters.test.ts).
  "faces:assign",
  "faces:assignCluster",
  "faces:markNotMember",
  "faces:unassign",
  // WP38 A-invariant 1: een filmproject openen neemt een groep-id (besluit 27:
  // geen album meer); gate = oprichter (NOT_ALLOWED voor admin en lid,
  // NOT_MEMBER voor wie geen lid is) (tests/filmProject/projects.test.ts).
  "filmProjects:open",
  // WP45 §A2, §A10: een concept bewaren neemt een groep-id; gate = lid van de
  // groep (NOT_MEMBER), dan de groep van CLAIMS_GROUP_ID (CLAIMS_DISABLED)
  // (tests/expenseClaims/member.test.ts). listMine is een query en valt
  // hier buiten (tests/readWhitelist/inventory.test.ts).
  "expenseClaims:saveDraft",
  // WP45b §A3: maken en versturen in één stap neemt een groep-id; gate zoals
  // saveDraft (NOT_MEMBER, dan CLAIMS_DISABLED) (tests/expenseClaims/submitNew.test.ts).
  "expenseClaims:submitNew",
  "groups:markAllAlbumsSeen",
  "groups:remove",
  "groups:removeMember",
  // WP43 besluit 20: gezichtsherkenning aan of uit; gate = oprichter
  // (NOT_ALLOWED voor admin en lid, NOT_MEMBER voor wie geen lid is)
  // (tests/faces/groupSwitch.test.ts).
  "groups:setFaceRecognition",
  "groups:transferFounder",
  "groups:update",
  "groups:updateMemberRole",
  // WP19b A-invariant 7 en 9: accepteren en afwijzen gaan op invite-id (was:
  // token); gate = genodigde op adres (tests/invites/acceptDeclineById.test.ts).
  "invites:accept",
  "invites:create",
  "invites:decline",
  "invites:remove",
  // WP59 §A2, §A8: een bericht of proef sturen; gate = oprichter (NOT_MEMBER,
  // NOT_ALLOWED), en het doel hoort bij de groep (tests/push/access.test.ts).
  "push:send",
  "push:sendTest",
  // WP37 A-invariant 26: een filmpje aanvragen neemt een album-id; gate = lid
  // van de groep van dat album, anders `geen_album` (tests/videos/upload.test.ts).
  "videos:startUpload",
].sort();

function publicPathsTakingProtectedIds(): string[] {
  const found: string[] = [];
  for (const [path, mod] of Object.entries(convexModules)) {
    const name = path.replace(/^\.\.\/\.\.\/convex\//, "").replace(/\.ts$/, "");
    if (OUT_OF_SCOPE_MODULES.has(name)) continue;
    for (const [exportName, value] of Object.entries(mod)) {
      const fn = value as Registered | null;
      if (!fn || fn.isPublic !== true) continue;
      if (fn.isMutation !== true && fn.isAction !== true) continue;
      const args = fn.exportArgs?.() ?? "";
      if (PROTECTED_TABLES.some((tbl) => args.includes(`"tableName":"${tbl}"`))) {
        found.push(`${name}:${exportName}`);
      }
    }
  }
  return found.sort();
}

describe("WP28 inventaris: publieke paden met een groep-, album-, lid- of uitnodiging-id", () => {
  it("modules zijn gevonden (sanity: de glob werkt)", () => {
    expect(Object.keys(convexModules).length).toBeGreaterThan(5);
  });

  it("de set is precies de lijst uit de spec (§Vraag 3), met oprichter overdragen erbij en addMember eruit", () => {
    expect(publicPathsTakingProtectedIds()).toEqual(EXPECTED);
  });
});
