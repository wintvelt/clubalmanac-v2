# WP48: Declaraties in de app

> Draft van regie, 2026-11-28. Bouwt op [WP45](./WP45-declaraties.md) (backend, klaar). A vult onderaan aan.

## Productdoel

Een lid declareert in zijn groep een voorschot (wat, datum, bedrag) en ziet daarna de status van zijn eigen declaraties: verzonden, verwerkt, verwerkt met een ander bedrag, afgewezen of ingetrokken, met de toelichting van de penningmeester. Hij kan een declaratie intrekken.

Ontwerp: [`WP48-mockup.html`](./WP48-mockup.html), goedgekeurd door Wouter op 2026-11-28 met twee wijzigingen (subtabs, alleen de verzenddatum).

## Besluiten (Wouter, 2026-11-28)

1. De declaraties staan in de tab **Geld**. Onder de groepstabs staan in Geld twee subtabs: **Declaraties** (je eigen lijst) en **Afrekeningen** (de evenementen in de jaar-tijdlijn, zoals nu). De subtabs zien er lichter uit dan de groepstabs: tekst met een streep eronder, geen tweede pillenbalk, zodat de rangorde klopt.
2. De tab Geld staat er ook in een groep die declaraties heeft maar geen afrekening. Heeft de groep maar één van de twee, dan zijn er geen subtabs en staat dat ene direct onder Geld.
3. **Alleen versturen**: de app kent geen concepten. Invullen en versturen in één stap.
4. Op de schermen staat geen uitlegtekst (zoals WP41 besluit 6).
5. Op het scherm van een declaratie staat alleen de datum van verzenden.
7. Nieuwe declaratie sluit met "Sluiten" rechtsboven, zoals Nieuw album (docs/design.md §7), niet "Annuleer" linksboven zoals in de mockup (besluit Wouter 2026-11-28).
6. Open vraag voor A: welke subtab bij het openen van Geld; voorstel Declaraties.

## Invarianten

1. Alleen in de groep van `CLAIMS_GROUP_ID` kan een lid declareren; in andere groepen staat er niets over declaraties.
2. Een lid ziet alleen zijn eigen declaraties (WP45).
3. Versturen is één atomaire stap in de backend: er blijft nooit een half concept achter als de app halverwege wegvalt.
4. Een bedrag in de app is hetzelfde als in de backend, op de cent; invoer met een komma (`42,50`).
5. Een datum in de toekomst kan niet worden gekozen.
6. Intrekken vraagt eerst om bevestiging en is definitief.
7. Elke weigering van de backend (de grenzen, een fout in de invoer, geen lid meer) geeft een korte melding in gewone taal; er gaat niets verloren van wat het lid invulde.
8. Na verwerking ziet het lid binnen de live query de nieuwe status, zonder te verversen.

## Schermen (app en webapp, dezelfde Expo-code)

1. **Geld → Declaraties**: de knop "Nieuwe declaratie" en de eigen declaraties (nieuwste eerst) met titel, datum, bedrag en status. Bij "Verwerkt *" ook het gedeclareerde bedrag doorgestreept.
1b. **Geld → Afrekeningen**: de tijdlijn van de afrekeningen, ongewijzigd uit WP41.
2. **Nieuwe declaratie**: Wat, Datum (staat op vandaag), Bedrag, en "Verstuur". "Sluiten" rechtsboven (besluit 7).
3. **Declaratie**: titel, datum, status, de bedragen (bij "Verwerkt *" gedeclareerd en verwerkt), de toelichting van de penningmeester als die er is, de datum van verzenden (besluit Wouter: geen andere data), en "Intrekken" (niet bij een ingetrokken declaratie).
4. **Intrekken**: een bevestiging met "Intrekken" en "Annuleren" (F7).

Statussen: Verzonden, Verwerkt (groen), Verwerkt * (groen, beide bedragen), Afgewezen (rood), Ingetrokken (grijs). Een opgeruimde declaratie verdwijnt zonder uitleg.

## Backend

Geen backend in deze WP. De app gebruikt `expenseClaims.isEnabled` en `expenseClaims.submitNew` uit [WP45b](./WP45b-declaraties-app-backend.md) (in main), en `listMine` en `withdraw` uit WP45.

## Uitrol

De app vraagt in elke groep `expenseClaims.isEnabled`. Een build met WP48 tegen een backend zonder WP45b geeft "laden lukt niet" op elke groepspagina. Dus op prod eerst de backend (`deploy:prod` met WP45 en WP45b), dan pas een app-release met WP48.

## Edge cases en scope

- **In**: de vier schermen, de tab Geld bij declaraties, pure logica met tests (bedrag lezen en tonen, status naar label en kleur, welke tabs), webapp.
- **Niet**: concepten in de app, foto of bon, meldingen (push), declaraties van anderen, de kant van het clubboek.
- Grote tekst: de lijst en de bedragen volgen de lettergrootte van iOS; een bedrag breekt niet.
- Wie uit de groep gaat: de sectie verdwijnt (live query weigert).

## Risico-assessment

- **security/privacy: laag.** Geen nieuwe backend; de app gebruikt de functies van WP45 en WP45b.
- **multi-user/concurrency: laag.** Intrekken tegen een besluit vangt de backend af.
- **ops: laag.** Geen nieuwe env-vars. Gate op dev via de [convex-dev-stapel](../conventions/convex-dev-stapel.md).
- **data/schema-evolutie: laag.** Geen schemawijziging.
- **kosten: € 0.**

## Cross-refs

- WP45 (backend, contract, foutcodes), WP41 (tab Geld, `groupTabs`, opmaak van bedragen in `app/src/lib/settlements.ts`), WP23 (whitelist).

## Aanpak

A (spec-criticus en RED tests, ook voor de app-logica) → B → audit. Gate in de simulator en de webapp op dev: een declaratie versturen, die als clubboek verwerken met `curl`, en de status live zien veranderen; intrekken. Daarna kan de clubboek-kant testen met echte declaraties.

## Acceptance

- Tests: app (pure logica), plus `tests/expenseClaims/appMatchesBackend.test.ts` (app en backend rekenen datum en bedrag gelijk).
- Gate dev zoals hierboven.

---

## Spec-criticus aanvullingen (A vult in)

> A, 2026-11-28. Geen oude code (nieuw onderwerp). Bronnen: WP45 (§A1–A13, F1), `convex/expenseClaims.ts`, `convex/lib/claimShape.ts`, WP41 §A10, `app/src/lib/settlements.ts`, `app/src/lib/groupAdmin.ts` (dagkiezer), `GroupScreen.tsx`, `design.md`, de mockup. Namen van functies, codes en teksten hieronder zijn A-keuzes; het hoe is aan B.

### A1. Blinde vlekken

1. **"Heeft declaraties" is een eigenschap van de groep, niet van de lijst.** De tab Geld en "Nieuwe declaratie" moeten er ook zijn als het lid nog niets declareerde. De query vraagt dus "kan ik hier declareren", niet "zijn er rijen".
2. **`listMine` gooit in elke andere groep `CLAIMS_DISABLED`.** De groepspagina kan hem dus niet gebruiken om te beslissen of Geld er is: dan valt elke andere groep in de foutgrens. Daarom de eigen query (§A2), die in een andere groep `false` geeft.
3. **Revision bij één stap.** Via concept en verzenden heeft een net verzonden declaratie revision 2 (WP45 A1.3). Eén schrijfactie geeft revision 1 (§A3). Dat wijkt af van WP45 A1.3 ("minstens 2"), en klopt wel met het voorbeeld in de spec van het clubboek. Het clubboek moet weten: een `submitted` kan revision 1 of 2 hebben; alleen terugsturen, nooit een vast getal verwachten (regie meldt het aan de kant van het clubboek).
4. **De conceptgrens telt niet bij één stap.** Er ontstaat geen concept, dus `DRAFT_LIMIT` geldt niet: een lid met 20 concepten (via het dashboard) kan nog versturen.
5. **Concepten in `listMine`.** De app kent geen concepten (besluit 3), maar een concept uit het dashboard of de functierunner staat wel in `listMine`. De app laat ze weg (§A5).
6. **Twee keer tikken op "Verstuur".** De backend heeft geen ontdubbeling; twee aanroepen zijn twee declaraties. De knop doet niets meer zolang er een verzending loopt. Een dubbele kan het lid intrekken; de daggrens begrenst de schade.
7. **Geen query voor één declaratie.** Het scherm Declaratie haalt zijn declaratie uit `listMine` (zelfde toegang, geen nieuw pad in de inventaris). Staat hij er niet (meer) in (opgeruimd door het clubboek, een vreemd of onbekend id in de link), dan gaat het scherm zonder melding terug naar Geld (draft: "verdwijnt zonder uitleg").
8. **Webapp en `READ_ONLY`.** Op het web zijn de beheerknoppen weg (WP35 W5). Declaraties zijn daar wel volledig: versturen en intrekken werken op het web (draft §Schermen, §Aanpak). Geen `NotOnWeb`-variant voor de nieuwe routes.
9. **Datum en tijdzone van het toestel.** "Vandaag" en "niet in de toekomst" gaan naar de datum in Nederland, net als de backend. Op reis in Azië is de dag op het toestel soms al morgen in Nederland; de kiezer mag dan niet verder dan vandaag in Nederland. De verzenddatum (`submittedAt`, ms) toont de app als datum in Nederland. Een verkeerd ingestelde klok vangt de backend af (`DATE_INVALID`, met melding).
10. **Bedrag met een punt.** Een Engelse iPhone of een browser geeft `42.50`. Eén scheidingsteken met hoogstens twee cijfers erachter is de decimaal, komma of punt. Duizendtallen (`1.234,56`) zijn ongeldig, zodat een bedrag nooit een factor 100 of 1000 verschuift.
11. **Geld zonder afrekeningen maar met declaraties.** Laden de afrekeningen eerder dan het antwoord op §A2, dan kan Geld even zonder subtabs staan en daarna subtabs krijgen. Zolang het lid zelf niets koos, geldt de standaard-subtab; een keuze blijft staan zolang die subtab er is.
12. **Een subtab die verdwijnt.** Ruimt het clubboek de laatste afrekening op terwijl het lid in Afrekeningen staat, dan blijft alleen Declaraties over, zonder subtabs. Verdwijnen beide, dan valt de groepstab terug op Albums (zoals nu).
13. **Intrekken tegelijk met een besluit.** Beide volgordes mogen (WP45 A1.14). Komt het besluit eerst, dan trekt het lid de besloten declaratie in; het scherm toont daarna Ingetrokken. Is hij al ingetrokken (ander toestel), dan `WRONG_STATUS` met een melding.

### A2–A4. Backend

Verplaatst naar [WP45b](./WP45b-declaraties-app-backend.md) (besluit Wouter 2026-11-28: backend nooit in een app-WP).

### A5. App: pure logica (nieuw `app/src/lib/claims.ts`, tenzij anders gezegd)

Alles zonder React; tests in `app/tests/claims.test.ts`. Bedragen tonen met `formatEuro`, datums met `formatShortDate` uit `settlements.ts` (`26-11-2026`, zoals de mockup).

| Signature | Gedrag |
|---|---|
| `parseAmount(text: string): number \| null` | Centen, of `null` als het geen bedrag van € 0,01 tot € 10.000,00 is. Rand-witruimte eraf; een `€` vooraan (met of zonder spatie, ook een harde spatie) mag. Daarna alleen cijfers 0–9, met hoogstens één `,` of `.` en hoogstens twee cijfers erachter (`42` → 4200, `42,5` → 4250, `42,50` → 4250, `42.50` → 4250, `42,` → 4200). Ongeldig: leeg, `0`, `0,00`, een minteken of plus, drie decimalen, duizendtallen (`1.234,56`, `1.234`), spaties in het getal, `,50` zonder cijfer ervoor, letters, boven 1 000 000 centen. Rekent niet via een float |
| `formatAmountInput(cents: number): string` | Terug naar het invoerveld: `4250` → `42,50`, `5` → `0,05`, `1000000` → `10000,00`; zonder euroteken en zonder duizendtallen. `parseAmount(formatAmountInput(c)) === c` voor elk geldig bedrag |
| `todayInNetherlands(now: number): string` | `jjjj-mm-dd` in Nederland, zomer- en wintertijd; gelijk aan de backend (`dateInNetherlands`) op elk tijdstip, ook rond de omschakeling. Zonder tijdzone-database van het toestel |
| `isAllowedExpenseDate(iso: string, now: number): boolean` | Gelijk aan de backend (`isExpenseDate`): echte datum, vanaf `2000-01-01`, niet na vandaag in Nederland |
| `dayFromIso(iso: string): Day` en `isoFromDay(day: Day): string` | Omzetting naar en van de `Day` van de dagkiezer (`groupAdmin.ts`), met voorloopnullen in `jjjj-mm-dd` |
| `sentDate(submittedAt: number): string` | De verzenddatum als `d-m-jjjj`, de datum in Nederland (`2026-11-26T23:30Z` → `27-11-2026`) |
| `claimFormProblem(form: { title: string; expenseDate: string; amountText: string }, now: number): ClaimErrorCode \| null` | Wat de backend zou weigeren, vóór versturen, in de volgorde van de backend: `TITLE_INVALID` (leeg na trimmen of meer dan 80 tekens in codepunten), `DATE_INVALID`, `AMOUNT_INVALID` (`parseAmount` geeft `null`); anders `null`. De tekenregel van de titel controleert alleen de backend |
| `claimErrorMessage(error: unknown, action: "send" \| "withdraw"): string` | De melding bij een weigering, alleen uit de `code` van een `ConvexError` (nooit uit de fouttekst). Zie de tabel hieronder. Elke andere fout: de algemene melding van die handeling |
| `claimStatusView(status: ClaimStatus): { label: string; tone: ClaimTone }` | `submitted` Verzonden (`sent`), `processed` Verwerkt (`done`), `adjusted` Verwerkt * (`done`), `rejected` Afgewezen (`refused`), `withdrawn` Ingetrokken (`gone`), `draft` Concept (`gone`; komt niet op het scherm). `ClaimTone = "sent" \| "done" \| "refused" \| "gone"`; de kleuren kiest B uit de thema-tokens volgens de mockup (lichtblauw, groen, rood, grijs) |
| `claimAmounts(claim): { shown: number; struck: number \| null }` | In de lijst: bij `adjusted` het verwerkte bedrag, met het gedeclareerde doorgestreept; anders het gedeclareerde, niets doorgestreept (ook bij `withdrawn` na een besluit) |
| `claimAmountLines(claim): { label: string; cents: number }[]` | Op het scherm Declaratie: bij `adjusted` `Gedeclareerd` en `Verwerkt`; anders alleen `Gedeclareerd` |
| `claimAmountMuted(status: ClaimStatus): boolean` | G1: het bedrag telt niet mee, dus grijs en niet vet, zonder streep, in de lijst en op het scherm Declaratie. `true` precies bij `withdrawn` en `rejected`; anders `false` (ook `draft`). Staat los van het doorstrepen bij Verwerkt * (`claimAmounts`) |
| `canWithdraw(status: ClaimStatus): boolean` | `submitted`, `processed`, `adjusted`, `rejected`: ja; `withdrawn` en `draft`: nee |
| `withdrawPrompt(title: string): string` | De vraag in de bevestiging: `Bier borrel intrekken? Dit is definitief.` |
| `claimsForList<C extends { status: ClaimStatus }>(list: readonly C[] \| undefined): C[]` | Zonder concepten, in de volgorde van de backend (nieuwste eerst). Laden: leeg |
| `groupHasClaims(enabled: boolean \| undefined): boolean` | Het antwoord van `isEnabled`; zolang het laadt: nee |
| `moneyTabs(opts: { hasSettlements: boolean; hasClaims: boolean }): { key: MoneyTabKey; title: string }[]` | Beide: `Declaraties`, `Afrekeningen` (in die volgorde). Eén of geen: geen subtabs (lege lijst). `MoneyTabKey = "declaraties" \| "afrekeningen"` |
| `shownMoneyTab(opts: { hasSettlements: boolean; hasClaims: boolean; selected: MoneyTabKey \| null }): MoneyTabKey \| null` | Alleen declaraties: `declaraties`; alleen afrekeningen: `afrekeningen`; beide: de keuze van het lid, zonder keuze `DEFAULT_MONEY_TAB`; geen van beide: `null` |
| `DEFAULT_MONEY_TAB: MoneyTabKey` | `declaraties` (besluit 6, voorstel regie; A-keuze 6) |
| `moneyChoice(selected: MoneyTabKey \| null, opts: { hasSettlements: boolean; hasClaims: boolean }): MoneyTabKey \| null` | F5: de keuze die blijft staan na een wijziging in wat er is. Beide subtabs: de keuze blijft. Eén of geen: `null`, zodat een keuze vervalt zodra de subtabs verdwijnen en niet terugkomt als ze terugkomen (dan weer `DEFAULT_MONEY_TAB`) |
| `groupTabs(opts: { hasFilms; hasSettlements; hasClaims })` (in `settlements.ts`) | Geld staat er bij afrekeningen óf declaraties (besluit 2), op dezelfde plek (na Leden). `hasClaims` is verplicht |

**Meldingen** (`claimErrorMessage`; `€ x` met `formatEuro`, harde spatie):

| Code | Melding |
|---|---|
| `NOT_MEMBER` | Je bent geen lid meer van deze groep. |
| `CLAIMS_DISABLED` | In deze groep kun je niet declareren. |
| `TITLE_INVALID` | Vul bij Wat een omschrijving in van hoogstens 80 tekens, zonder tab of onzichtbaar teken. |
| `DATE_INVALID` | Kies een datum die niet in de toekomst ligt. |
| `AMOUNT_INVALID` | Vul een bedrag in van € 0,01 tot € 10.000,00. |
| `SUBMITTED_LIMIT` | Je hebt al 20 declaraties die nog niet zijn verwerkt. Wacht tot de penningmeester ze verwerkt. |
| `DAILY_SUBMIT_LIMIT` | Je hebt in 24 uur al 20 declaraties verstuurd. Probeer het later opnieuw. |
| `CLAIMS_LIMIT` | Je hebt het maximum aantal declaraties bereikt. Vraag de penningmeester om oude op te ruimen. |
| `WRONG_STATUS` | Deze declaratie is al ingetrokken. |
| anders, `send` | Versturen lukt nu niet. Controleer je internetverbinding en probeer het opnieuw. |
| anders, `withdraw` | Intrekken lukt nu niet. Controleer je internetverbinding en probeer het opnieuw. |

`DRAFT_LIMIT` komt in de app niet voor en geeft de algemene melding.

### A6. App: routes (`groupRoutes.ts`)

- `newClaimPath(groupId)` → `/groep/<groupId>/nieuwe-declaratie`: modaal in de Home-stack, zoals Nieuw album ("Sluiten" rechtsboven, besluit 7).
- `claimPath(groupId, claimId)` → `/groep/<groupId>/declaratie/<claimId>`: in de Home-stack onder de groep, terug naar Geld. Elk deel gecodeerd.
- Niet onder `geld/`: daar staat de dynamische route `[settlementId]`. De groepstab Geld en de subtabs hebben geen eigen route (WP16). Intrekken is een bevestiging op het scherm Declaratie (actieblad), geen route.

### A7. App: wat B bouwt (namen; het hoe is aan B)

- `app/src/lib/claims.ts` (§A5); `groupTabs` in `settlements.ts` met `hasClaims`; `newClaimPath` en `claimPath` in `groupRoutes.ts`.
- `GroupScreen`: `isEnabled` loopt altijd mee (klein, zoals de afrekeningen), en beslist mee of Geld er is. In Geld: de subtabs als die er zijn, dan `ClaimsTab` of `SettlementsTab`.
- `MoneySubtabs` (component): tekst met een streep eronder, lichter dan `SegmentedTabs` (besluit 1). **Besluit Wouter (2026-11-28):** verticaal compact, zichtbaar ±32 pt hoog (tekst 16, streep eronder), dicht onder de groepstabs; het aanraakvlak blijft 44 pt (design.md §4, bijvoorbeeld met `hitSlop`); bij grote tekst groeit de rij mee en breekt een titel niet af. `accessibilityRole` tablist/tab en de gekozen staat, zoals `SegmentedTabs`.
- `ClaimsTab`: de knop "Nieuwe declaratie" en de lijst (titel, `expenseDate`, bedrag met `claimAmounts`, status-pil). Leeg: alleen de knop, geen uitlegtekst (besluit 4).
- `NewClaimScreen` (`nieuwe-declaratie.tsx`): Wat, Datum (de `DayPicker`, standaard `todayInNetherlands`, grenzen `2000-01-01` en vandaag in Nederland), Bedrag (decimaal toetsenbord), "Verstuur", "Sluiten" rechtsboven (besluit 7). Bij een probleem of weigering een `Notice` met de melding; wat het lid invulde blijft staan (invariant 7). Na versturen terug naar Geld → Declaraties, met de nieuwe bovenaan (live query).
- `ClaimScreen` (`declaratie/[claimId].tsx`): titel, datum, status, `claimAmountLines`, "Penningmeester" met `note` als die er is (ook na intrekken), "Verzonden" met `sentDate`, en "Intrekken" als `canWithdraw`. Bij intrekken het actieblad met `withdrawPrompt`, "Intrekken" (rood) en "Annuleren" (F7). Niet in de lijst: terug (A1.7). Geen lid meer: de foutgrens van de groep (`NOT_MEMBER`).
- Webvarianten waar de bestaande componenten die al hebben (`DayPicker.web.tsx`); verder dezelfde code.

### A8. Waar de tests staan

- `tests/expenseClaims/submitNew.test.ts`: §A3 (wat er ontstaat, volgorde van de fouten, dezelfde invoerregels als `saveDraft`, de grenzen en hun volgorde, samen met het conceptpad, gelijktijdig, het contract met het clubboek op revision 1).
- `tests/expenseClaims/isEnabled.test.ts`: §A2.
- `tests/expenseClaims/appMatchesBackend.test.ts`: de datum en het bedrag van de app tegen de backend (zoals `tests/groups/adminMenuMatchesBackend.test.ts`; geen gedeelde code).
- `tests/expenseClaims/_claims.ts`: de twee nieuwe functies (forward-declared).
- Bijgewerkt: `tests/expenseClaims/inventory.test.ts`, `tests/readWhitelist/inventory.test.ts`, `tests/groups/beheerInventory.test.ts` (§A4).
- `app/tests/claims.test.ts`: §A5 en §A6; `app/tests/settlements.test.ts`: `groupTabs` met `hasClaims`.

### A-keuzes

1. *(naar WP45b)*
2. *(naar WP45b)*
3. *(naar WP45b)*
4. *(naar WP45b)*
5. Geen ontdubbeling in de backend; de app blokkeert een tweede tik zolang er een verzending loopt (A1.6).
6. Standaard-subtab: Declaraties (besluit 6, voorstel regie). Een keuze van het lid blijft staan zolang hij op de groepspagina is.
7. Een bedrag mag met komma of punt, één scheidingsteken, hoogstens twee decimalen, geen duizendtallen; een `€` vooraan mag (A1.10).
8. Bij Verwerkt toont het scherm alleen "Gedeclareerd"; alleen bij Verwerkt * twee regels.
9. De status-pillen: Verzonden lichtblauw, Verwerkt en Verwerkt * groen, Afgewezen rood, Ingetrokken grijs (mockup).
10. Geen query voor één declaratie; het scherm leest `listMine` en gaat zonder melding terug als hij er niet in staat (A1.7).
11. Versturen en intrekken werken ook op het web (A1.8).
12. De meldingen van §A5 letterlijk; de tests pinnen ze. Wouter kan de woorden wijzigen, dan past A de tests aan.
13. Vóór versturen controleert de app de invoer zelf met dezelfde codes en meldingen (`claimFormProblem`); "Verstuur" is altijd te tikken en geeft bij een probleem de melding, zonder iets te versturen.

### Open vragen voor Wouter

Geen. Besluit 6 (standaard-subtab) staat als A-keuze 6 op het voorstel van regie; de meldingen (A-keuze 12) kan Wouter bij de gate nog bijstellen.

## Fix-cyclus 1 (regie, 2026-11-28)

Na de audit op `b18e35a` (geen blocker, 3 should-fix). A legt vast waar het testbaar is, B bouwt.

- **F1. Bedrag breekt niet** (should-fix 1). Bij `fontScale ≥ LARGE_TEXT_SCALE` staan bedrag en status onder de titel, over de hele breedte, in de lijst en op het scherm Declaratie; ook in een smal webvenster. Gate: grootste AX-maat en smal venster.
- **F2. Alleen-lezen op het web** (should-fix 2). `readOnly.web.ts` noemt declaraties versturen en intrekken als uitzondering, zodat een latere WP het niet als lek ziet.
- **F3. Contrastparen** (should-fix 3, besluit regie). In een app-WP met nieuwe kleur-tokens mag B contrastparen toevoegen aan `app/tests/theme.test.ts` (alleen toevoegen). B zet de tokens ook in de tabel van `docs/design.md` §2.
- **F4. Melding bij "al ingetrokken"** blijft staan als de knop verdwijnt (A1.13).
- **F5. Subtab-keuze** vervalt als die subtab verdwijnt (A1.11).
- **F6. Schermlezer**: "Verwerkt *" klinkt als "Verwerkt, ander bedrag".
- **F7. Annuleren**: het actieblad zegt "Annuleren", zoals de andere menu's in de app.
- **F8. Kleine punten**: `codeOf` één keer (uit `claims.ts`), geen `returnKeyType="next"` zonder volgende veld, kloppende commentaren (`_layout.tsx`, DayPicker), op het web 44 pt hoge subtabs (daar werkt `hitSlop` niet), `menu`-rol rond de items van het web-actieblad.
- **F9. Testgat**: `messageFor` met een code als `"toString"` of `"constructor"` geeft de algemene melding.

Niet in deze ronde: een mutatie die offline blijft hangen (geldt voor de hele app; noemen in de gate), terug naar Geld na een deeplink of herladen op het web (backlog). Terugkerend patroon "bedrag breekt" (WP41, WP48): backlog voor een gedeelde component.

**A (2026-11-28) op fix-cyclus 1:** F9 en F5 in `app/tests/claims.test.ts`. F5 loopt via de nieuwe `moneyChoice` (§A5): `shownMoneyTab` rekent zonder geheugen, dus de keuze die vervalt moet zelf `null` worden. F7: geen test pint de knoptekst van het actieblad; §A7 zegt nu "Annuleren" (en "Sluiten" bij Nieuwe declaratie). F1: geen pure logica, dus geen test (de drempel staat inline, zoals `Notice`).

## Gate-besluit (Wouter, 2026-11-29)

- **G1. Bedrag grijs als het niet meetelt.** Bij Ingetrokken en Afgewezen staat het bedrag in de lijst grijs (`muted`) en niet vet, zonder streep. Doorstrepen blijft alleen voor het gedeclareerde bedrag bij Verwerkt *. Op het scherm Declaratie hetzelfde voor het bedrag.

**Gate (Wouter, 2026-11-29, webapp op dev via Tailscale, als Dev Wouter):** groen. Declaratie versturen, het clubboek (regie met `curl`) verwerkt met een ander bedrag en de status werd live "Verwerkt *" met beide bedragen en de toelichting, intrekken met bevestiging, daarna Ingetrokken met een grijs bedrag (G1). Een account zonder de groep van `CLAIMS_GROUP_ID` ziet geen Geld en krijgt geen laadfout.

Backlog uit de gate en de audits: de melding `<button> cannot contain a nested <button>` op het albumscherm (web, niet uit WP48); terug naar Geld na een deeplink of herladen op het web; een mutatie die offline blijft hangen (hele app); een gedeelde component voor bedragen die niet breken (WP41, WP48).
