# Cascade Matrix

Inventaris van alle reactive cascades uit de oude `blob-images-api/handlersDBstreams/mainStream.js` (28 handlers), gemapt naar hun Convex-equivalent en test-locatie.

## Doel

1. **Audit:** zorg dat geen cascade vergeten wordt tijdens fase 2
2. **Acceptance criterium per domain:** alle rows met dat entity als trigger gelinkt aan een groene test
3. **Levend document:** Claude Code werkt status bij na elke commit

## Categorieën

| Cat | Naam | Convex aanpak | Test-aspect |
|---|---|---|---|
| **1** | Eliminated (join on read) | Geen cascade. Query joint live via `ctx.db.get(fk)`. UB/UV/US split uit DynamoDB komt vervalt: één `users` table | Test dat query joined data fresh returnt na update |
| **2** | Transactional aggregate | Aggregate veld (photoCount, upvoteCount, etc) wordt in dezelfde mutation atomisch herrekend | Test dat aggregate klopt na elke relevante mutation, en dat scheduled integrity check 'm zou flaggen bij drift |
| **3** | Cascade delete | Parent delete-mutation roept inline children-delete aan, alles in één transactie | Test dat parent delete leidt tot zero orphans |
| **4** | Reactive query coverage | Convex herschikt subscriptions automatisch IF query joint correct (= cat 1 voorwaarde). Test simuleert subscriber via 2x query rond mutatie | Test dat query-resultaat na mutatie verandert zoals verwacht — proxy voor UI rerender |

Een rule kan meerdere categorieën raken (bijv. een delete is cat 3 maar test moet ook cat 4 dekking checken voor subscribed views).

## Test-locatie regel

**Tests leven bij de trigger-mutation, niet bij de affected query.**

- Reden: bij refactor van trigger zie je in `tests/{entity}/` direct wat kapot gaat
- Cross-entity assertions worden binnen de test gemaakt (test setup creëert beide entities)
- Voorbeeld: "user updates avatar → group-members query toont nieuwe avatar" → `tests/users/avatar.test.ts`, niet `tests/groups/`

Uitzondering: queries zonder trigger (puur read-tests) leven bij de query-owner. Bijv. `tests/albums/getAlbumWithMembers.test.ts`.

## Status legenda

- ✅ Test geschreven en groen
- 🚧 Implementatie bezig, test bestaat (mogelijk rood)
- ⏳ Nog niet opgepakt
- ❌ Bewust geschrapt (zie note)

## Domain status

| Domain | Rules | Status |
|---|---|---|
| Users | 19 | ✅ U3-U4, U7-U19; ❌ U1, U2, U5 eliminated, U6 geschrapt |
| Groups | 8 | ✅ G1-G8 |
| Albums | 3 | ✅ A1-A3 |
| Photos | 11 | ✅ P1-P3, P5-P11; ❌ P4 geschrapt |
| Album-photos (publications) | 4 | ✅ AP1, AP2, AP4; ❌ AP3 geschrapt |
| Ratings | 1 | ❌ R1 (WP19a) |
| Memberships | 6 | ✅ M1-M6 |
| Flagging | 3 | ✅ FL1, FL2, FL3 |
| Invites | 2 | ✅ IB1 (WP5 bounce-webhook), IB2 (WP9 natural-expiry cron) |
| Uploads | 1 | ✅ UI1 (cyclus 1 architectuur rewrite + audit-cyclus-1 reservation-pattern hardening, 7d/30min cleanup; WP37: video-uploads na 1d, met hun object in R2) |
| Monitoring | 3 | ✅ MON1 (WP10 integrity-check — detect-only, geen cascade), MON2 (WP37 R2-check — detect-only), MON3 (WP38 R2-check originelen — detect-only) |
| Filmproject | 3 | ✅ FP1-FP3 (WP38: terugtrekken en verwijderen, een jaar, vanzelf afronden) |

## Cascade rules

### Trigger: Users

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| U1 | `userBaseChangeToUser` | UB modify/insert | Rebuild aggregated US record | 1 | Eliminated. UB/UV/US split was DynamoDB write-amplification truc; in Convex één `users` table | n.v.t. (vervalt) | ❌ |
| U2 | `userVisitChangeToUser` | UV modify/insert | Rebuild aggregated US record | 1 | Eliminated, zelfde reden | n.v.t. | ❌ |
| U3 | `userBaseChangeToPhoto` | UB modify | Update denormalized user-data op photos | 1+4 | Eliminated. `photos.getWithOwner` joint `ctx.db.get(ownerId)` | `tests/users/profile.test.ts` met `assertReactive` rond `updateProfile` | ✅ |
| U4 | `userChangeToMembership` | US modify | Update denormalized user-data op memberships | 1+4 | Eliminated. `groups.listMembers` joint user | `tests/users/profile.test.ts` met `assertReactive` rond `updateProfile` | ✅ |
| U5 | `userDelToBase` | US delete | Delete UB record | 1 | Eliminated. Eén users-row, één delete | n.v.t. | ❌ |
| U6 | `userDelToRating` | US delete | Delete user's ratings | 3 | Geschrapt in WP19a: er zijn geen ratings meer | n.v.t. | ❌ |
| U7 | `userDelToPhotos` | US delete | Delete user's photos (en bijbehorende file storage) | 3 | WP29: fase *foto's*, 50 per stap via `internalRemovePhoto` (P3-P5+P7, `cleanupStorage` voor origineel en formaten). Een losse profielfoto (gemigreerd, geen foto-rij) gaat apart uit storage (fase *profiel*) | `tests/users/delete.test.ts`, `tests/users/deleteAccount.test.ts`, `tests/users/deleteAccountScale.test.ts`, `tests/photos/cleanupStorage.test.ts` | ✅ |
| U8 | `userDelToMemberships` | US delete | Delete user's memberships **inclusief M2 admin/founder-successie en M2-e group-cascade bij laatste lid** | 3 | WP29: fase *lidmaatschappen*, één `internalRemoveMember` per stap (M1 + M2 (a-e) + M3). Daarna fase *groepen*: een groep die nog op zijn naam staat zonder lidmaatschap (kapotte data) krijgt een opvolger of gaat weg | `tests/users/delete.test.ts` (describe `U8 — M2 cascade`), `tests/users/deleteAccount.test.ts`, `tests/invites/exLid.test.ts` | ✅ |
| U9 | (nieuw, niet uit AWS) | US delete | Delete user's `albumLastSeen` records | 1+3 | M3 (via U8) ruimt ze per groep; WP29 fase *albumLastSeen* vangt de rest (`by_user`) | `tests/users/delete.test.ts` (describe `U9`), `tests/users/deleteAccount.test.ts` | ✅ |
| U10 | (nieuw, niet uit AWS) | US delete | Clear `flaggedBy` ref op photos die deze user heeft geflagd (photo en flag-state blijven) | 3 (selectief) | WP29 fase *meldingen*: `photos.by_flagged` (alleen gemelde foto's), filter op `flaggedBy`, patch `undefined` | `tests/users/delete.test.ts` (describe `U10`), `tests/users/deleteAccount.test.ts` | ✅ |
| U11 | (nieuw, WP15b) | US delete | Delete de bezoekrij van de user in `userVisits` | 3 | WP29 fase *bezoek* (`userVisits.by_user`). Het bezoek staat sinds WP15b buiten de users-rij, zodat `recordVisit` geen live query laat herdraaien | `tests/users/recordVisit.test.ts`, `tests/users/deleteAccount.test.ts` | ✅ |
| U12 | (nieuw, WP29) | US delete | Albums die hij maakte: maker wordt de oprichter van de groep (na de opvolging) | 2 | Fase *albums* (`albums.by_createdBy`), na U8. Album zonder groep (kapotte data) gaat weg | `tests/users/deleteAccount.test.ts` | ✅ |
| U13 | (nieuw, WP29) | US delete | Publicaties van andermans foto die hij toevoegde (gemigreerd): `addedBy` wordt de eigenaar van de foto | 2 | Fase *publicaties* (`albumPhotos.by_addedBy`), na U7 | `tests/users/deleteAccount.test.ts` | ✅ |
| U14 | (nieuw, WP29) | US delete | Uitnodigingen die hij verstuurde en die aan zijn adres (genormaliseerd en zoals in de rij), welke status ook | 3 | Fases *uitnodigingen* (`invites.by_invitedBy`, `invites.by_email`) | `tests/users/deleteAccount.test.ts` | ✅ |
| U15 | (nieuw, WP29) | US delete | Zijn features met hun upvotes; zijn upvotes op andere features, met hertelde `upvoteCount` | 3 | Fases *features* (`features.by_submittedBy`) en *upvotes* (`featureUpvotes.by_user`) | `tests/users/deleteAccount.test.ts` | ✅ |
| U16 | (nieuw, WP29) | US delete | De Clerk-user | 3 (extern) | `deleteClerkUser` direct na het afsluiten, los van de Convex-stappen. Alleen met een sleutel die bij de omgeving past; 404 = gelukt; anders herhaald (6 pogingen over 111 min, hooguit één reeks), daarna één mail aan de webmaster. Een hash van de subject (`deletedClerkSubjects`) blijft staan: die Clerk-user krijgt nooit meer een rij (S1). De users-rij gaat als laatste weg, als Convex én Clerk klaar zijn; tot dan houdt hij elke login tegen. Integriteitscheck meldt een rij die langer dan een uur wordt verwijderd | `tests/users/deleteAccount.test.ts` | ✅ |
| U17 | (nieuw, WP37) | US delete | Zijn filmpjes uit R2, en het tijdelijke object van een open video-upload | 3 (extern) | Fase *foto's* via `internalRemovePhoto` (P10) voor zijn filmpjes; fase *reserveringen* plant `internal.videos.deleteObjects` voor de `videoKey` (onder `uploads/`) van elke open video-upload, en wist zijn rijen in `videoUploadRequests` (de daggrens, A-invariant 36). Mislukt R2, dan meldt de R2-check (MON2) het wees-object. Uitzondering op WP10: `videoUploadRequests` en `originalRequests` (U18) staan bewust niet in `MONITORED_FKS` en niet in de reset van de migratie-tooling. Het zijn tellers voor een daggrens: een tijdstip per aanroep, zonder inhoud, alleen geteld voor hun eigen user; account verwijderen wist ze, en een rij van een user die niet meer bestaat doet niets | `tests/videos/cascade.test.ts` | ✅ |
| U18 | (nieuw, WP38) | US delete | Zijn originelen in filmprojecten, met object en open upload in R2 | 3 (extern) | Fase *foto's* via `internalRemovePhoto` (P11) voor de originelen van zijn filmpjes; fase *originelen* (`filmOriginals.by_owner`, vóór de lidmaatschappen) voor de rest. Beide plannen `internal.filmProjects.deleteOriginalObjects`. De fase *originelen* wist ook zijn rijen in `originalRequests` (de daggrens). Originelen van anderen blijven. Uitzondering op WP10 (zie U17): `originalRequests` staat niet in `MONITORED_FKS` en niet in de reset van de migratie-tooling. De markering `photos.originalBlockedAt` (teruggetrokken of verwijderd, fix-cyclus 2) is een tijdstip op het filmpje en gaat met het filmpje mee; geen verwijzing | `tests/filmProject/cascade.test.ts` | ✅ |
| U19 | (nieuw, WP45 besluit 4) | US delete | Al zijn declaraties (`expenseClaims`), elke status en elke groep, ook verzonden en in een groep die hij eerder verliet. Declaraties van anderen blijven. Wat het clubboek al boekte, blijft daar; de declaratie verdwijnt zonder opruimen uit `GET /claims` | 3 | Fase *declaraties* in `convex/accountDeletion.ts` (`expenseClaims.by_member_group_and_status` op `memberId`, vóór de lidmaatschappen). MON1 bewaakt `expenseClaims.memberId` | `tests/expenseClaims/cascade.test.ts`, `tests/expenseClaims/integrity.test.ts` | ✅ |

### Trigger: Groups

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| G1 | `groupChangeToMembership` | GB modify | Update denormalized group-data op memberships | 1+4 | Eliminated. `groups.listMine` joint group | `tests/groups/update.test.ts` met `assertReactive` rond `groups.update` | ✅ |
| G2 | `groupChangeToAlbum` | GB modify | Update denormalized group-data op albums | 1+4 | Eliminated. Nieuwe `albums.getWithGroup` joint group | `tests/groups/update.test.ts` met `assertReactive` rond `groups.update` | ✅ |
| G3 | `groupDelToMembers` | GB delete | Delete memberships, alle uitnodigingen voor de groep, welke status ook (WP28 invariant 4, A-invariant 8), en de films van de groep (WP21; de bestanden in S3 blijven): niets wijst daarna nog naar de groep | 3 | `deleteGroupCascade` in `convex/groups.ts`, gedeeld door `groups.remove` (alleen de oprichter, WP28 besluit 1) en M2-e. Uitnodigingen via `invites.by_group`. Een uitnodiging voor een gewiste groep maakt ook los daarvan geen lidmaatschap (`isGroupInviteStillValid`, zie S1) | `tests/groups/crud.test.ts` (describe `groups.remove`), `tests/invites/exLid.test.ts` (weg c), `tests/groups/fixGoneGroup.test.ts`, `tests/films/cascade.test.ts` | ✅ |
| G4 | `groupDelToAlbums` | GB delete | Delete albums, met covers en profielfoto's (AP4) | 3 | `deleteGroupCascade` (en transitief `albumPhotos`, zie A1; daarna `afterUnpublish`, zie AP4). Meting WP28 op prod-grootte (18 leden, 14 albums, 1460 publicaties): ±1500 index-reads | `tests/groups/crud.test.ts` (describe `groups.remove`), `tests/groups/beheerCascade.test.ts` | ✅ |
| G5 | (nieuw, WP38) | GB delete | De filmprojecten van de groep met al hun inzendingen; objecten en open uploads in de originelen-bucket | 3 (extern) | `deleteGroupCascade` via `removeProjectsOfGroup` (lib/filmOriginals), ook bij M2-e. R2 best-effort in `internal.filmProjects.deleteOriginalObjects`; MON3 meldt wat blijft | `tests/filmProject/cascade.test.ts` | ✅ |
| G6 | (nieuw, WP41) | GB delete | De afrekeningen uit het clubboek van de groep (`settlements`), met hun foto's in storage (WP41c); die van andere groepen blijven. Account verwijderen raakt ze niet (geen koppeling met een gebruiker) | 3 | `deleteGroupCascade` via `settlements.by_group`, ook bij M2-e. MON1 bewaakt `settlements.groupId` | `tests/settlements/cascade.test.ts`, `tests/settlements/integrity.test.ts`, `tests/settlements/image.test.ts` | ✅ |
| G7 | (nieuw, WP45) | GB delete | De declaraties van de groep (`expenseClaims`), elke status, ook van wie eerder vertrok; die van andere groepen blijven. Ze verdwijnen zonder opruimen uit `GET /claims` | 3 | `deleteGroupCascade` via `expenseClaims.by_group_and_submittedAt`, ook bij M2-e. MON1 bewaakt `expenseClaims.groupId` | `tests/expenseClaims/cascade.test.ts`, `tests/expenseClaims/integrity.test.ts` | ✅ |
| G8 | (nieuw, WP49) | GB delete | De stand van de declaraties van de groep (`claimWindows`: open tot een datum of dicht), ook als hij dicht staat; die van andere groepen blijft. Uit de groep gaan en account verwijderen raken hem niet (geen koppeling met een gebruiker) | 3 | `deleteGroupCascade` via `deleteWindowOfGroup` (`claimWindows.by_group`), ook bij M2-e. MON1 bewaakt `claimWindows.groupId` | `tests/expenseClaims/cascade.test.ts`, `tests/expenseClaims/integrity.test.ts` | ✅ |

### Trigger: Albums

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| A1 | `albumDelToAlbumPhoto` | GA delete | Delete albumPhotos (publicaties), met groepscover (AP4; WP28 invariant 5) | 3 | Cascade in `albums.remove` (alleen de oprichter, WP28 besluit 5), daarna `afterUnpublish` | `tests/albums/crud.test.ts` (describe `albums.remove > cascade albumPhotos`), `tests/groups/beheerCascade.test.ts` | ✅ |
| A2 | (nieuw, niet uit AWS) | GA delete | Delete `albumLastSeen` records voor deze album | 3 | Cascade in `albums.remove` via `deleteAlbumLastSeenByAlbum` helper (by_album index) | `tests/albums/lastSeenCascade.test.ts` | ✅ |
| A3 | (WP38 besluit 27) | GA delete | Een album mag altijd weg, ook met een open filmproject in de groep: een project hangt niet aan een album. De inzendingen blijven. Oude rijen met `albumId` (alleen dev) verliezen die verwijzing (geen losse verwijzing, WP10) | 3 | `detachProjectsFromAlbum` (lib/filmOriginals) in `albums.remove` | `tests/filmProject/cascade.test.ts` + `tests/filmProject/integrity.test.ts` | ✅ |

### Trigger: Photos

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| P1 | `photoChangeToPub` | PO modify | Update denormalized photo-data op albumPhotos | 1+4 | Eliminated. `albums.listPhotos` joint photo | `tests/photos/update.test.ts` met `assertReactive` rond `photos.update` | ✅ |
| P2 | `photoChangeToCover` | PO modify | Update denormalized photo-data op group/album covers | 1+4 | Eliminated. Nieuwe `groups.getWithCover` + `albums.getWithCover` joint photo | `tests/photos/update.test.ts` met `assertReactive` rond `photos.update` | ✅ |
| P3 | `photoDelToPublications` | PO delete | Remove from albumPhotos | 3 | Cascade in `photos.remove` (via `internalRemovePhoto`); de storage-opruiming neemt de formaten mee (WP25) | `tests/photos/delete.test.ts` + `tests/photoFormats/cascade.test.ts` | ✅ |
| P4 | `photoDelToRating` | PO delete | Delete ratings on this photo | 3 | Geschrapt in WP19a: er zijn geen ratings meer | n.v.t. | ❌ |
| P5 | `photoDelToCover` | PO delete | Clear cover-ref op group/album indien deze foto cover was, en de profielfoto van elke user met dat beeld (WP17b A-keuze 1, zoals v1 op `UBbase`) | 3 (selectief) | In `internalRemovePhoto` (`photos.remove`, `users.deleteSelf`, FL1-cron), full-table scan over groups/albums (acceptabel bij huidige schaal — TODO `by_cover` index als nodig) | `tests/photos/delete.test.ts`, `tests/photos/deleteClearsProfile.test.ts` | ✅ |
| P6 | `photoAddToStats` | PO insert | Increment `users.photoCount` | 2 | In `photos.create` mutation | `tests/photos/create.test.ts` | ✅ |
| P7 | `photoDelToStats` | PO delete | Decrement `users.photoCount` | 2 | In `photos.remove` mutation | `tests/photos/delete.test.ts` | ✅ |
| P8 | `fixPhotoRotation.js` (Jimp) | rotate-request (owner of group-admin) | **EXIF-only**: `photos.exifOrientation` waarde berekend via 8-staat-arithmetiek-tabel op `(rotation, flipY)`; `width`/`height` geswapt in DB bij 90°/270°; bestand zelf onaangeraakt. **Geen downstream cascade** — albumPhotos/group-+album-covers/flagging-state ongemoeid. Delta-semantiek (niet call-idempotent); inverse brengt terug. Per cyclus-2 hardening: clients passen CSS-transform toe gebaseerd op `photos.exifOrientation` uit DB (niet file-EXIF), dus DB-update = canonical rotate. Geen pixel-manipulatie nodig | n.v.t. (single-row mutation, geen cascade) | `photos.rotate` mutation (auth owner OR group-admin via `albumPhotos.by_photo`→publicatie-groups→`memberships` role=admin). Atomair: leest huidige `exifOrientation` (default 1), berekent nieuwe via lookup-tabel, patcht `exifOrientation` + (conditioneel) `width`/`height`-swap. Géén scheduled action, géén sharp, géén storage-swap, géén cleanup | `tests/photos/rotate.test.ts` (auth + EXIF-arithmetiek + dim-swap + delta+inverse + pixel-array-oracle op gespiegelde starts) | ✅ |
| P9 | (nieuw, niet uit AWS) | PO delete | Verwijder de upload-reservering van deze foto (WP18 A-invariant 22, uit de red-team) | 3 | In `internalRemovePhoto` (`photos.remove`, `users.deleteSelf`, FL1-cron) via `uploadIdempotency.by_photo`, zodat alleen de eigen reservering gelezen wordt (A-invariant 26). `users.deleteSelf` wist daarna alle reserveringen van de user, ook `in_progress` | `tests/http/uploadReservation.test.ts`, `tests/http/uploadReservationReads.test.ts` | ✅ |
| P10 | (nieuw, WP37) | PO delete | Een filmpje: het object (de eindsleutel onder `videos/`) uit R2 | 3 (extern) | In `internalRemovePhoto` (`photos.remove`, `photos.removeFlagged`, FL1-cron, `users.deleteSelf`): `internal.videos.deleteObjects` gepland na de transactie, best-effort; de poster en zijn formaten gaan zoals elk beeld (U7-stijl `cleanupStorage`). Uit een album halen wist niets. Mislukt R2, dan is de rij toch weg en meldt MON2 het wees-object | `tests/videos/cascade.test.ts` | ✅ |
| P11 | (nieuw, WP38 besluit 16) | PO delete | Een filmpje met een inzending: het origineel gaat mee (rij, object en open upload in R2). "Uit album" raakt de inzending niet (besluit 4) | 3 (extern) | In `internalRemovePhoto` via `removeOriginalsOfPhoto` (lib/filmOriginals), naast P10 | `tests/filmProject/cascade.test.ts` (besluit 16, ook een upload onderweg; account verwijderen) | ✅ |

### Trigger: Album-photos (Publications)

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| AP1 | `groupPhotoAddToMember` | GP insert | Bump `seenPics` array op alle group memberships (behalve uploader) | 1 | Eliminated. Vervangen door `albumLastSeen` timestamp + live count query in `albums.listByGroupWithUnread`: range scan `albumPhotos.by_album_added(albumId, addedAt > effective)`, filter `photo.ownerId != currentUser`, met `effectiveLastSeen = albumLastSeen?.lastSeenAt ?? max(album.createdAt, membership.joinedAt)`. Geen cascade op upload, geen write-amplification | `tests/albums/unreadCount.test.ts` | ✅ |
| AP2 | `groupPhotoDelToMember` | GP delete | Remove entry from `seenPics` arrays | 1 | Eliminated. Live count query corrigeert vanzelf bij delete. Geen cascade nodig | `tests/albums/unreadCount.test.ts` (describe `AP2`) | ✅ |
| AP3 | `groupPhotoDelToRating` | GP delete | Clear ratings van users die door de unpublication geen access meer hebben tot de photo | 3 (selectief) | Geschrapt in WP19a: er zijn geen ratings meer | n.v.t. | ❌ |
| AP4 | `groupPhotoDelToCover` | GP delete | Clear album cover indien die foto niet meer in dat album staat. Plus: clear `group.coverPhotoId` indien die foto in geen album van de groep meer staat (matcht AWS regel 20-31) | 3 (selectief) | `afterUnpublish` in `convex/lib/unpublish.ts`, langs elke weg (WP28 A-invariant 3): `albums.removePhoto`, `albums.remove`, M1, `groups.remove`, M2-e; een album of groep die zelf al weg is, slaat de check over | `tests/albumPhotos/delete.test.ts` (album-cover + describe `AP4 group-cover cleanup`), `tests/groups/beheerCascade.test.ts`, `tests/readWhitelist/coverAccess.test.ts` | ✅ |

### Trigger: Ratings

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| R1 | `ratingChangeToPhoto` | UF modify/insert | Recompute `photo.ratingAverage` + `ratingCount` | 2 | Geschrapt in WP19a: er zijn geen ratings meer. De transform meldt hoeveel likes er geschrapt zijn | n.v.t. | ❌ |

### Trigger: Memberships

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| M1 | `memberDelToAlbumPhoto` | UM delete | Remove their albumPhoto entries in this group (uploads die deze user in deze group deed worden uit publicaties gehaald), met covers (AP4) | 3 (selectief) | In `internalRemoveMember`: filter op photo-owner (match oude AWS gedrag), niet op addedBy. De foto-ids van de user (`photos.by_owner`) tegen de publicaties van de groep (`albumPhotos.by_group`), daarna `afterUnpublish`. Photos zelf blijven (eigendom users), andere groups intact | `tests/memberships/delete.test.ts`, `tests/groups/beheerCascade.test.ts`, `tests/groups/fixScale.test.ts` (3000 publicaties) | ✅ |
| M2 | `memberDelToGroup` | UM delete | Admin/founder succession + group cleanup. (a) member vertrekt → niets, (b) admin met andere admin → niets, (c) laatste admin → allen admin, (d) founder → eerste admin wordt founder, (e) laatste lid → group cascade | 2 + 3 | In `internalRemoveMember` na membership-delete. Sinds WP28 vertrekt de oprichter niet (`FOUNDER_MUST_TRANSFER`) en wordt hij niet verwijderd (`FOUNDER_PROTECTED`); hij draagt eerst over (`groups.transferFounder`). (c) en (d) lopen daardoor alleen nog via accountverwijdering (U8). (e) is `deleteGroupCascade`, dezelfde als `groups.remove` | `tests/memberships/delete.test.ts`, `tests/groups/beheerGates.test.ts` | ✅ |
| M3 | (nieuw, niet uit AWS) | UM delete | Delete `albumLastSeen` records voor die user × albums in die groep | 3 | In `groups.removeMember` via `deleteAlbumLastSeenForUserInGroup` helper: by_user op userId, filter op album.groupId == this group. Andere groepen blijven intact | `tests/memberships/delete.test.ts` (describe `M3`) | ✅ |
| M4 | (nieuw, WP28 invariant 4, A-invariant 10 en 13) | UM delete, en een admin die lid wordt | Uitnodigingen die vervallen worden verwijderd (WP28 A-keuze 2, zoals intrekken). (a) Open uitnodigingen aan het adres van wie verdwijnt, voor die groep. (b) Open uitnodigingen die hij zelf voor die groep verstuurde; ook als hij alleen zijn admin-rol verliest. Een later herstelde admin-rol laat ze niet herleven. Uitnodigingen voor andere groepen blijven | 3 | In `internalRemoveMember`: (a) `invites.by_email` op het genormaliseerde adres (`normalizeEmail`), filter op groupId en `pending`; (b) `expireInvitesBy` via `invites.by_invitedBy`, ook vanuit `groups.updateMemberRole` bij admin → lid. Daarnaast weigert `isGroupInviteStillValid` (`INVITE_INVALID`) een uitnodiging van wie geen admin is, in `invites.accept` en S1 | `tests/invites/exLid.test.ts`, `tests/invites/createGate.test.ts`, `tests/invites/fixInviterRights.test.ts` | ✅ |
| M5 | (nieuw, WP38 besluit 12) | UM delete | Zijn originelen in de filmprojecten van die groep, met object en open upload in R2 | 3 (extern) | In `internalRemoveMember` via `removeOriginalsOfMemberInGroup` (`filmOriginals.by_group_and_owner`) | `tests/filmProject/cascade.test.ts` (besluit 12: zelf vertrekken en eruit gezet) | ✅ |
| M6 | (nieuw, WP45 besluit 3) | UM delete | Zijn concepten (`draft`) in die groep. Verzonden declaraties blijven voor het clubboek (ook besluiten); hij ziet ze niet meer en kan niet intrekken (`NOT_MEMBER`). Komt hij terug, dan ziet hij ze weer (A-keuze 13) | 3 (selectief) | In `internalRemoveMember` via `deleteDraftsOfMemberInGroup` (`expenseClaims.by_member_group_and_status`). Geldt voor zelf vertrekken, eruit gezet worden en de lidmaatschappen bij account verwijderen | `tests/expenseClaims/cascade.test.ts` | ✅ |

### Trigger: Flagging (scheduled / appeal flow)

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| FL1 | (nieuw, niet uit AWS — was niet expliciet in oude code, mogelijk handmatig) | Daily cron | Auto-delete photos waar `flaggedDeleteDate <= now` (en niet onder appeal). Audit-9 §3: boundary `<=`, consistent met Invites `expiresAt <= now` | 3 | Convex scheduled cron `cleanupFlaggedPhotos`: scan `photos.by_flagged_delete`, sparse op `flaggedDeleteDate` (appeal pauzeert door dat veld te clearen → vanzelf geen match), roept `internalRemovePhoto` per match aan (transitief P3-P5+P7) | `tests/photos/flagCleanup.test.ts` (cron logica, fake clock voor 14d/7d countdowns + boundary-tests) + `tests/crons/registration.test.ts` (statisch pin op cron-registratie zelf — WP4 audit-13 follow-up) | ✅ |
| FL2 | `flagPhotoDecide.js` (deny-pad) | webmaster denies appeal | Email naar owner met decision + uitleg. Audit-9 §2: deny-na-deny idempotent (no re-email, no countdown reset); approve-na-deny overrulet | n.v.t. (action, geen cascade) | `decideFlag` mutation queue't `internal.photos.sendFlagDecisionEmail` action via `ctx.scheduler.runAfter(0, ...)`, action is stub tot email-werkpakket landt (Mailjet). Idempotency-guard op deny-pad: skip als `flaggedAppealDenyDate !== undefined` | `tests/photos/decideFlag.test.ts` (assert: email-action gequeue'd bij eerste deny niet bij approve, niet bij tweede deny; approve-na-deny wist alle velden) | ✅ |
| FL3 | (nieuw, WP20 besluit 1 en 2) | melding, of webmaster beslist zonder bezwaar | Eerste melding: mail aan de eigenaar met de verwijderdatum (`sendFlagReportedEmail`). `decideFlag(approve)` mag ook zonder bezwaar (alle flag-velden weg, geen mail); `deny` alleen na bezwaar. `photos.removeFlagged`: de webmaster verwijdert een gemelde foto meteen, in elke fase, en de eigenaar krijgt een mail (`sendFlagRemovedEmail`, op owner-id: de foto is al weg) | 3 | `removeFlagged` → `internalRemovePhoto` (P3-P5, P7, P9, zoals FL1). Webmaster-gate eerst; een niet-gemelde foto weigert hij | `tests/photos/flagOwnerMail.test.ts`, `tests/photos/webmasterWithoutAppeal.test.ts`, `tests/photos/denyMailDate.test.ts` | ✅ |

### Trigger: Invites (system events)

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| IB1 | (nieuw, niet uit AWS — oude code had geen bounce-feedback loop) | Email provider bounce webhook | Markeer alle pending invites voor email als `expired` + zet `bouncedAt`, queue notify-mail naar inviter, dedup via `inviteBounceEvents` | 2 + 3 | `internal.invites.handleBounce` aangeroepen vanuit `convex/http.ts` `/email-event` webhook endpoint (WP5) met Basic-auth-in-URL parsing van Mailjet payload. Patcht invite-records, queue't `sendInviteEmail({kind:"bounced"})`, schrijft providerEventId-record voor dedup. Gate 2 dev gepasseerd 2026-05-18 (echte bounce + replay-test) | `tests/invites/bouncedHandler.test.ts` + WP5 Gate 2 | ✅ |
| IB2 | (nieuw, niet uit AWS) | Daily cron | Patch invites met `status="pending"` en `expiresAt <= now` naar `status="expired"` (natural expiry, los van bounce; boundary `<=` consistent met FL1 + invites accept). Schrijft `bouncedAt` noch `respondedAt` — natural-expiry-fingerprint = `expired` zonder beide velden (WP9 inv. 3+8). Geen cascade, geen andere tabel, geen email | n.v.t. (single-row state-transition, geen cascade) | Convex scheduled cron `"expire pending invites"` 04:00 UTC → `internal.invites.expirePendingInvites` (WP9). `by_status`-index → in-memory `expiresAt <= now`-filter (geen composite-index nodig op 16-user schaal) | `tests/invites/naturalExpiry.test.ts` + `tests/crons/registration.test.ts` (statisch pin) | ✅ |

### Trigger: Uploads (idempotency cleanup)

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| UI1 | (nieuw, niet uit AWS) | Daily cron | Verwijder `uploadIdempotency` records met **twee thresholds** (audit-cyclus-1, reservation pattern): `status="completed"` ouder dan 7d (retry-safety horizon) én `status="in_progress"` ouder dan 30min (stale-reservation cleanup van gecrashte handlers tussen `reserve` en de atomic completion-patch in `createFromUploadInternal`). Sinds WP18 verloopt zo'n `in_progress` al bij een herhaling met dezelfde upload-id zodra hij 30 minuten oud is; een reservering van een gewiste foto verdwijnt met de foto (P9). Boundary `<=`, consistent met FL1 + invites accept. Photos en storage-blobs blijven onaangetast — UI1 ruimt alleen reservation-state op (storage-orphans → integrity-check, cyclus-2 backlog). **WP37:** een open video-upload (`videoKey` gezet) blijft 1 dag (niet 30 min); daarna gaan reservering én het tijdelijke object in R2 (`uploads/…`) weg via `internal.videos.deleteObjects`. Daarnaast wist een lifecycle-regel in R2 alles onder `uploads/` na 1 dag (runbook) | 3 (+ extern R2) | Convex scheduled cron `cleanupOldUploadIdempotency` (in `convex/crons.ts`) roept `internal.uploads.cleanupOld` aan. Scant `uploadIdempotency.by_status_and_createdAt` voor beide paden: status="completed" + createdAt<=now-7d, en status="in_progress" + createdAt<=now-30min, per match `ctx.db.delete`. Eén cron-run dekt beide thresholds | `tests/uploads/cleanupOld.test.ts` + `tests/crons/registration.test.ts` (statisch pin op cron-registratie zelf — WP4 audit-13 follow-up) | ✅ |

### Trigger: Monitoring (system events)

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| MON1 | (nieuw, niet uit AWS — oude AWS had geen monitoring-loop) | Daily cron | **Detect-only — geen cascade**. Scant de volledige DB op stille datakorruptie in vijf categorieën: storage-orphans (2a; de formaten van WP25 tellen als verwezen), aggregate-drift (2b: `users.photoCount`, `features.upvoteCount`), FK-integriteit (2c: 26 verplichte + 6 optionele FKs), geen-self-healing (2d), en formaten (WP25: een foto ouder dan een uur zonder formaten, of met een formaat-veld naar een gewist object: "formaten ontbreken" / "formaten dangling"; een met `formaten --accept-no-formats` afgetekende foto niet). Leest álle tabellen, schrijft **alleen** `monitoringRuns` + queue't bij drift één samenvattende alert-action. Fixt nooit iets. Dedup via drift-signature (één mail per persistente drift) + maandelijkse heartbeat | n.v.t. (detect-only, geen downstream-writes buiten `monitoringRuns`) | Convex scheduled cron `"integrity check"` 04:30 UTC → `internal.monitoring.integrityCheck` (WP10), gespreid ná IB2 (04:00). Eén `internalMutation` = één transactie/snapshot ⇒ race-resistentie (inv 11). Mail via `internal.monitoring.sendMonitoringAlert` action, `info@`-sender → `WEBMASTER_EMAILS` | `tests/monitoring/integrity.test.ts` + `tests/crons/registration.test.ts` (statisch pin) | ✅ |
| MON2 | (nieuw, WP37) | Daily cron | **Detect-only — geen cascade**. Legt de lijst in R2 naast de filmpjes (`photos.video.key`) en de open video-uploads (`uploadIdempotency.videoKey`): een wees-object (geen rij, geen open upload, ouder dan een dag), een ontbrekend bestand (rij zonder object), een object waarvan de grootte afwijkt van `video.bytes`, en elk object boven 120 MiB. Eén mail aan `WEBMASTER_EMAILS` als er iets is of als de check niet kon draaien (config, R2 onbereikbaar). Wist niets | n.v.t. (detect-only) | Convex scheduled cron `"video storage check"` 05:15 UTC → `internal.videos.checkStorage` (action: R2 is extern, de lijst komt uit `internal.videos.storageInventory`) | `tests/videos/storageCheck.test.ts` + `tests/crons/registration.test.ts` (statisch pin) | ✅ |
| MON3 | (nieuw, WP38 A-invariant 14) | Daily cron | **Detect-only — geen cascade**. Legt de originelen-bucket (`R2_ORIGINALS_BUCKET`) naast de inzendingen: een object zonder inzending (ouder dan een dag), een inzending die binnen is zonder object (niet vanaf een dag vóór een jaar na het aanmelden: dan kan de lifecycle-regel het al gewist hebben) of met een andere grootte, en een halve upload zonder inzending ouder dan 8 dagen (de lifecycle-regel werkt niet). Eén mail aan `WEBMASTER_EMAILS`, ook als de check niet kon draaien. Wist niets. MON2 ziet de originelen niet (andere bucket) | n.v.t. (detect-only) | Convex scheduled cron `"film originals check"` 05:45 UTC → `internal.filmProjects.checkStorage` | `tests/filmProject/storageCheck.test.ts` + `tests/crons/registration.test.ts` | ✅ |

### Trigger: Filmproject (WP38)

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| FP1 | (nieuw, WP38 besluit 5 en 9) | inzender trekt terug; oprichter verwijdert één of alle | De inzending meteen weg (uit elke lijst), object en open upload in R2 daarna. Het filmpje in het album blijft | 3 (extern) | `filmProjects.withdraw`, `removeOriginal`, `removeAll` via `removeOriginalRows` → `internal.filmProjects.deleteOriginalObjects` (afbreken en wissen los van elkaar geprobeerd: mislukt het een, dan gebeurt het ander toch; best-effort) | `tests/filmProject/cascade.test.ts` | ✅ |
| FP2 | (nieuw, WP38 A-invariant 11, besluit 13, 15, 18) | Daily cron | Een origineel een jaar na binnenkomst weg (rij en object); een inzending onderweg bij een project dat hem niet meer aanneemt (14 dagen na sluiten) weg met zijn halve upload; een project voorbij de einddatum dicht; een gesloten project zonder originelen weg na een jaar en 14 dagen (uit de groep is hij meteen); één herinnering aan de oprichter 30 dagen vóór de eerste originelen weggaan, pas als verstuurd gemarkeerd als de mail weg is (mislukt hij, dan de volgende ronde opnieuw; twee rondes vlak na elkaar geven één mail) | 3 (extern) | Cron `"film originals expiry"` 05:30 UTC → `internal.filmProjects.expireOriginals`; daarnaast sluit `closeIfDue` het project op de einddatum zelf. Vangnet in R2: lifecycle-regel (365 dagen, halve uploads na 7 dagen) | `tests/filmProject/cascade.test.ts` (een jaar) | ✅ |
| FP3 | (nieuw, WP38 A-invariant 9) | Hourly cron | Inzendingen waarvan alle delen in R2 staan, afronden zonder de app | 3 (extern) | Cron `"film originals complete"` elk uur (:20) → `internal.filmProjects.completeUploaded` | `tests/filmProject/originals.test.ts` | ✅ |

### Trigger: Stats / signup completion

| # | Oude handler | Trigger event | Effect | Cat | Convex aanpak | Test locatie | Status |
|---|---|---|---|---|---|---|---|
| S1 | `userStatsAddToMembership` | Clerk `session.created` webhook (was: UP-insert DynamoDB stream) | Atomic onboarding: insert users-row + accept alle pending non-expired invites voor email + insert membership(s) per invite met groupId — in één Convex-mutation-transactie. Idempotent op subject (re-login = no-op). WP19b A-invariant 1: zonder accepteerbare uitnodiging geen users-rij (`null`), ook niet voor de webmaster; de webhook geeft 200. De naam van het nieuwe lid komt uit de nieuwste uitnodiging met een naam (A-invariant 11). WP29: geen rij voor een Clerk-user waarvan het account is verwijderd (U16); de webhook geeft dan 200. WP28 A-invariant 4: een uitnodiging voor een groep telt alleen als de groep nog bestaat en de uitnodiger nog admin is (`isGroupInviteStillValid`, zelfde regel als `invites.accept`); anders blijft hij staan en maakt hij geen lidmaatschap. Een uitnodiging zonder groep telt nergens (WP19b A-invariant 16) | 2+3 | `/clerk-webhook` httpAction in `convex/http.ts` met `@clerk/backend.verifyWebhook` (Svix Standard Webhooks, expliciete signingSecret-pass), delegeert naar `internal.users.registerFromSession({subject, email, name?})`. Mutation vervangt publieke `api.users.register`. Email-resolutie via `primary_email_address_id` + verified-check, niet via index-0 | `tests/clerk/webhookAuth.test.ts` + `tests/clerk/webhookPayloadShape.test.ts` + `tests/users/registerFromSession.test.ts` + `tests/invites/exLid.test.ts` + `tests/invites/wp19bOnboarding.test.ts` | ✅ |

## Open design decisions

(geen — U10 cleanup-keuze opgelost: zie Vastgelegde decisions)

## Vastgelegde decisions

- **U7 file storage cleanup:** mutation deletet photo records inline + queued Convex action voor storage cleanup. Action is best-effort, integrity check vangt orphans af. Zie row U7
- **Transitieve cascade door photos:** `users.deleteSelf` cascadet niet langer photo-records direct, maar via `internalRemovePhoto` (helper in `convex/photos.ts`). Daarmee krijg je P3, P5 en P7 automatisch mee, voorkomt orphan albumPhotos/cover-refs
- **M2 group delete bij laatste lid weg:** nested cascade binnen één Convex mutation. Test-suite dekt 5 scenarios. Zie row M2
- **Cat-4 reactive test pattern:** helper `assertReactive(query, mutation)` die query 2x aanroept rond een mutation en asserteert dat het tweede resultaat afwijkt. Eenmalig bouwen in `tests/_helpers/reactive.ts`, hergebruiken in elke cat-1 test (U3, U4, G1, G2, P1, P2)
- **AP1/AP2 seenPics opslag:** timestamp-based via aparte `albumLastSeen` table met (userId, albumId, lastSeenAt). Schrijven alleen bij album-open. Count live berekend via range scan op photos.by_album_created. Fallback bij ontbrekend record: `max(album.createdAt, membership.joinedAt)`. Geen pre-create cascade bij member-join of album-create. Eigen uploads tellen niet mee. Group-level "markeer alles gelezen" mutation als escape hatch voor nieuwe members. Cascade-cleanup: A2 (album delete), U9 (user delete), M3 (membership delete). Zie design-sectie in [migratie-plan-convex.md](./migratie-plan-convex.md)
- **Webmaster-rol implementatie:** env-var based via `WEBMASTER_EMAILS` (comma-separated) per Convex deployment, helper `requireWebmaster(ctx)` matcht `ctx.auth.getUserIdentity().email`. 1:1 met oude AWS aanpak (hardcoded email). YAGNI keuze: Clerk publicMetadata of DB-flag is flexibeler maar onnodig bij 20 users + 1 webmaster. Webmaster-gated operations: `decideFlag`, `listAllFlagged`, `features.update`, `features.remove`, plus problem-report email-bestemming. Bootstrap: jouw email vooraf in Clerk dashboard, env-var zetten in prod deployment. Zie webmaster-rol sectie in [migratie-plan-convex.md](./migratie-plan-convex.md)
- **Flag-flow afwijking van oude AWS code:** approve clear álle flag-velden inclusief `flagReason` (volledige clean state — Wouter beslissing). Email gaat alleen bij deny (oude code stuurde altijd). `listAllFlagged` voor non-webmaster throwt (oude code returnde polite-fail object). Niet-appealable na deny: appeal mutation throwt om oneindige countdown-pauze te voorkomen
- **Audit-9 hardening:** (a) FL1 boundary-conditie naar `flaggedDeleteDate <= now` — consistent met Invites `expiresAt <= now`. (b) `decideFlag(approve)` na deny mág, webmaster overrulet eigen beslissing (permissief voor menselijke fout-correctie). (c) `decideFlag(deny)` na deny is idempotent: geen re-email, geen countdown-reset — voorkomt dubbel-click side-effects. (d) Owner kan eigen geflagde photo via `photos.remove` verwijderen — flag-state vervalt automatisch (zit op photo zelf), bewust geaccepteerde bypass
- **U10 cleanup-keuze:** alleen `flaggedBy` op `undefined`, flag-state blijft op photo. Implementatie loopt via `by_flagged` index (sparse op flaggedAt) gefilterd op `flaggedBy === user._id`. Aparte `by_flagger` index niet toegevoegd: bij 20 users + bescheiden flag-volume is full-scan over flagged-only acceptabel
- **Upload-flow rewrite (cyclus 1):** verlaten van 3-step `generateUploadUrl` + PUT + `createFromUpload` naar 1-step backend-mediated `POST /upload` httpAction met idempotency via `X-Upload-Id` header en aparte `uploadIdempotency` table. Lost orphan-storage, cross-user race en retry-safety op (zie File Storage sectie in migratie-plan). `photos.by_storageId` index vervalt; `api.photos.generateUploadUrl` + `api.photos.createFromUpload` worden verwijderd. Daily cron UI1 ruimt idempotency-records ouder dan 7d op
- **Audit-cyclus-1 hardening (upload-flow):** post-fact idempotency-log vervangen door **reservation pattern** als state machine (`status: "in_progress" | "completed"`). Composite index `by_owner_and_clientUploadId` levert per-user scope structureel — geen owner-mismatch fallthrough meer. Concurrent same-user same-UUID race: één wint (200 + photoId), ander krijgt 409 Conflict. Photo-limit error: typed sentinel string `"PHOTO_LIMIT_REACHED"` (vervangt fragiele `message.includes("limiet")` substring-match), status code **403** Forbidden (was 413; quota = policy-refuse, niet body-grootte). Whitespace-only `X-Upload-Id` → 400 (server-side trim vóór empty-check). UI1-cron krijgt tweede threshold: stale `in_progress` reservations worden opgeruimd zodat retries met dezelfde clientUploadId niet eeuwig geblokkeerd blijven door gecrashte handlers. Body > 20 MiB blijft known limitation tot R2-pad in cyclus 3+ (Convex platform-niveau reject, niet via onze handler). Boundary-tests in `tests/uploads/cleanupOld.test.ts` zijn echt pinnable via `vi.useFakeTimers()` + `vi.setSystemTime(FIXED_NOW)` i.p.v. `Date.now()`-slop
- **Audit-12 follow-up (upload-flow):** (a) **completion-patch verschoven** naar `createFromUploadInternal`: photo-insert + `photoCount++` + reservation-completion + extractMetadata-schedule draaien in één Convex transactie. Geen aparte `markCompleted`-mutation meer — voorkomt elke tussenstaat tussen photo-insert en reservation-completion. (b) **Stale `in_progress` cutoff verhoogd van 5min naar 30min** — 5min was te krap voor real-world mobile flow (slow networks + HEIC parsing). 30min houdt cleanup nuttig en blokkeert legitieme trage uploads niet. (c) Storage-orphan cleanup expliciet niet gedekt door UI1 — verschoven naar cyclus-2 integrity-check werkpakket (zie plan-doc cyclus-2 backlog)
- **WP2 — Convex storage roundtrip pin:** integration-test `tests/integration/convex/storage.test.ts` pin't dat bytes via `ctx.storage.store` (in productie gebruikt door `/upload` httpAction) identiek terugkomen via `ctx.storage.getUrl` + fetch. Geen nieuwe cascade-row — dit is een service-contract-pin, niet een domain-cascade. Architectuur: test-only Convex functions in `convex/_test.ts` (env-var-gated op `INTEGRATION_TEST_ENABLED`), aangeroepen via `ConvexHttpClient`. Motivatie + B-spec staat in [migratie-plan-convex.md](./migratie-plan-convex.md) sectie "WP2"

## Onderhoud van dit doc

- Elke nieuwe domain-implementatie: lees bovenstaande tabel en check welke rows van toepassing zijn
- Na elke commit van tests: status icon updaten
- Bij design change (bijv. AP1 alternatief b gekozen): notitie in row + open decisions sectie aanpassen
- Bij ontdekken van nieuwe cascade die niet in `mainStream.js` zat (bijv. nieuwe feature): row toevoegen met markering "(nieuw, niet uit AWS)"

## Bron

Oorspronkelijke handlers in `~/Code/v1/blob-images-api/handlersDBstreams/`. Dispatcher logica in `mainStream.js`.
