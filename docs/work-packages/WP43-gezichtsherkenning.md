# WP43: Gezichtsherkenning (service)

> Draft van regie, 2026-11-26. A vult onderaan aan.

## Productdoel

Alle foto's krijgen automatisch een indeling op gezicht. Daarna is met een naam (bv. "Kleiterp") op te vragen in welke foto's die persoon staat. Wie geen toestemming geeft, wordt niet herkend.

Dit WP levert de service en de backend. De schermen (toestemming in het profiel, toewijzen en weghalen door het lid en de oprichter, filteren) komen in een volgend WP. Tot dan is het resultaat te zien op dev, met een testfunctie.

## Besluiten (Wouter, 2026-11-25/26)

1. Open source, geen betaalde dienst. Ook geen Cloudflare Containers: dat kost €4,50 per maand.
2. De service draait op de Macserver. Valt die uit, dan blijft de app werken. Alleen nieuwe foto's worden dan (nog) niet herkend.
3. De service start na een herstart van de server vanzelf weer.
4. De service is portable: verhuizen naar een laptop, AWS of Cloudflare kost hooguit een middag. Er gaan geen gegevens mee.
5. Alleen leden met toestemming worden herkend. Niet-leden nooit.
6. Toestemming is één algemene instelling per lid, niet per foto of per groep. Het lid zet hem zelf aan of uit. Wouter regelt dat bij de huidige leden.
7. Foto's worden op drie manieren aan een lid met toestemming toegewezen of bij hem weggehaald: automatisch door de service, door het lid zelf ("ik sta hierop" / "ik sta hier niet op"), en door de oprichter van de groep.
8. Een toewijzing of weghaling met de hand blijft staan; een volgende run zet hem niet terug. Over zichzelf heeft het lid het laatste woord: wat het lid weghaalt, kan de oprichter niet terugzetten.
9. Open vraag 1: **optie B** (A15). Kenmerken van een gezicht zonder toewijzing blijven hooguit 30 dagen na de verwerking, in groepjes. De oprichter loopt de groepjes van zijn groep af en wijst een groepje in één keer toe aan een lid met toestemming (2026-11-26).
10. De oprichter kan een groepje ook markeren als **"geen lid"**. Dan verdwijnen de kenmerken van dat groepje meteen, en die gezichten komen niet terug in een groepje, ook niet na een nieuwe run. Alleen de plek blijft, met die markering (2026-11-26).
11. De flow bij optie B (2026-11-26):
    - Een gezicht zonder toewijzing komt alleen in een groepje bij de **eerste** verwerking van zijn foto. Het wordt vergeleken met de open groepjes (de kenmerken van de laatste 30 dagen), niet met oude foto's. Lijkt het op geen groepje, dan begint het een nieuw groepje.
    - Na 30 dagen verdwijnen de kenmerken; het kader blijft. Het gezicht kan daarna nog altijd aan een lid worden toegewezen: met de hand (tik op het kader) of automatisch als een lid nieuwe referenties krijgt. De foto gaat dan opnieuw door de service.
    - Bij zo'n nieuwe ronde wordt een gezicht dat op geen lid lijkt meteen weer vergeten. Het komt niet opnieuw in een groepje en er begint geen nieuwe termijn van 30 dagen. Dat vervangt "elke nieuwe run begint een nieuwe periode" in A15.
12. A-keuze 7 akkoord: over zichzelf heeft het lid het laatste woord, in beide richtingen. Een oprichter wijzigt een beslissing van het lid niet (2026-11-26).
13. A-keuze 6 **omgedraaid**: de service herkent een lid alleen op foto's in groepen waar hij lid van is, niet op elke foto. Een oprichter wijst alleen toe aan een lid van zijn groep (invariant 15) (2026-11-26).
14. Regie: de namen uit A6-A8 en A17 liggen vast. De service-tests draaien bij elke build van de image, niet in de GitHub-CI.

## Invarianten

### Portable en zonder eigen geheugen

1. De service is één container-image (OCI). Er zit niets in dat alleen op macOS of alleen op de Macserver werkt.
2. Eén run verwerkt wat er openstaat en stopt dan. Wanneer er een run is, bepaalt het platform: launchd op de Mac, een cron-trigger op Cloudflare, EventBridge op AWS. De image weet niet waar hij draait.
3. Alle stand staat in Convex: welke foto's verwerkt zijn, de gezichten en de indeling. Op de host staat niets wat bewaard moet blijven. Een nieuwe host start leeg en gaat verder waar de vorige stopte.
4. Instellingen gaan alleen via omgevingsvariabelen: het Convex-adres en het geheim. Ontbreekt er een, dan stopt de run meteen met een duidelijke fout. Er is geen stille standaardwaarde.
5. Het model zit in de image. Een run haalt niets van internet, behalve via Convex.

### Op de Macserver

6. Na een herstart, of na inloggen na een herstart, draait de service vanzelf weer, zonder dat iemand iets doet. Na FileVault-ontgrendeling via Scherm delen (zie [`remote-werkplek.md`](../conventions/remote-werkplek.md)) is er geen tweede handeling nodig.
7. Was de server een tijd uit, dan haalt de eerste run de achterstand in.
8. Er draait nooit meer dan één run tegelijk, ook niet als een run langer duurt dan de tijd tot de volgende.
9. Het geheim staat niet in de repo en niet in de image.

### Toegang en privacy

10. De service heeft geen deploy-sleutel van Convex. Hij praat met Convex via HTTP-routes achter één eigen geheim, zoals het clubboek in WP41. Met dat geheim kan hij alleen foto's ophalen die verwerkt moeten worden, en de resultaten wegschrijven. Hij kan niets anders lezen of wijzigen.
11. Het geheim wordt vergeleken in constante tijd. Er is één weigering voor elke oorzaak. Het geheim komt nooit in een antwoord, een fout of een log.
12. Het beeld verlaat Convex alleen naar de service. Gezichtskenmerken (embeddings) verlaten de backend nooit naar de app, ook niet in de testfunctie.
13. Toestemming staat standaard uit. Zonder toestemming wordt een lid niet herkend en kan niemand foto's aan hem toewijzen. Zet een lid de toestemming uit, dan verdwijnen meteen zijn gezichtskenmerken en al zijn toewijzingen, ook die met de hand.
14. Een filter op een naam geeft alleen foto's waar de vrager nu toegang toe heeft (dezelfde regel als de albums). Een naam of een gezicht verraadt niets over een groep waar de vrager geen lid van is.
15. Toestemming aan- of uitzetten kan alleen het lid zelf. Met de hand toewijzen of weghalen kan alleen het lid zelf, of de oprichter van een groep waarin de foto staat, en alleen aan een lid van die groep met toestemming. Elke andere vrager krijgt een weigering die niets verraadt.

### Cascades

16. Wordt een foto verwijderd (elke route via `internalRemovePhoto`), dan verdwijnen zijn gezichten mee. Wordt hij gedraaid of gespiegeld (WP17b), dan wordt hij opnieuw verwerkt.
17. Verwijdert iemand zijn account (WP29), dan verdwijnen zijn toestemming, zijn naam en zijn gekoppelde gezichtskenmerken.
18. Schrijft de service een resultaat voor een foto die intussen weg is, dan wordt er niets bewaard. Er ontstaat geen gezicht zonder foto.
19. Een filmpje (WP37) wordt niet verwerkt, ook de poster niet.

### Bewaking

20. Draait de service meer dan twee dagen niet, of mislukt elke run, dan ziet de webmaster dat in de dagelijkse controle (WP10, MON1). Een stille uitval bestaat niet.

## Scope

- **In scope**: de container-image met het model, de launchd-taak op de Macserver, de HTTP-routes en tabellen in Convex, de cascades, de backfill van alle bestaande foto's, de melding in WP10, en een runbook met verhuisinstructies voor drie doelen (laptop, AWS, Cloudflare).
- **Bewust niet**:
  - schermen in de app (volgend WP);
  - herkennen van gezichten in filmpjes;
  - herkennen van mensen die niet in de app zitten (besluit 5);
  - GPU of Metal: de herkenning draait op de CPU. Voor dit aantal foto's is dat genoeg (A schat de duur van de backfill).

## Keuzes voor A (onderbouwd in de spec)

- **Model, met de licentie.** De standaardmodellen van InsightFace (`buffalo_l`) zijn alleen voor niet-commercieel onderzoek. Kies een model met een licentie die past, en noem hem in de spec. Kandidaten: OpenCV YuNet + SFace (Apache 2.0), dlib / `face_recognition`, FaceNet. Weeg de licentie, de kwaliteit bij groepsfoto's en de grootte van de image.
- **Container op de Mac.** Docker Desktop vraagt bij zakelijk gebruik een licentie. Kandidaten: Apple `container` (open source, macOS 26 en hoger), Colima, Podman. Criterium: start vanzelf na een herstart, en `launchd` kan er een run mee starten.
- **Indelen.** Waar de indeling gebeurt (in de service of in Convex), hoe een nieuwe foto aansluit bij een bestaande groep zonder alles opnieuw in te delen, wat er met een naam gebeurt als een groep zich splitst of samenvoegt, en hoe een correctie (besluit 8) een volgende run overleeft.
- **Welk beeld.** Het formaat *groot* (WP25) of het origineel. `exifOrientation` telt mee.

## Open vragen voor Wouter

1. **Gezichten zonder toewijzing.** Om een gezicht in te delen, moet de service het eerst verwerken, ook als het van een niet-lid is. A werkt uit wat er bewaard mag worden van gezichten die (nog) niet aan een lid zijn toegewezen, en hoe lang. Bijvoorbeeld: alleen zolang de oprichter ze nog kan toewijzen, en hooguit een vaste termijn. Besloten: optie B, zie besluit 9 en 10.

## Risico-assessment

- **security/privacy**: hoog. Gezichtskenmerken zijn bijzondere persoonsgegevens (AVG art. 9). Een nieuwe toegangsroute met een geheim op een thuisserver. Filteren mag niets verraden over andere groepen. Regel Toegangsdefinities uit [`work-package-specs.md`](../conventions/work-package-specs.md) geldt.
- **ops**: hoog. Uitval van de Macserver is stil voor de gebruiker: nieuwe foto's worden gewoon niet herkend. Daarom invariant 20.
- **external deps**: medium. De licentie van het model, de container-runtime op macOS, Python-pakketten in de image.
- **multi-user/concurrency**: medium. Twee runs tegelijk, een foto die verwijderd of gedraaid wordt tijdens een run, een toestemming die tijdens een run wordt ingetrokken.
- **data/schema-evolutie**: medium. Nieuwe tabellen, een backfill van alle foto's, cascades op foto en gebruiker. Geen wijziging aan bestaande velden. Pre-flight per [`data-migration-preflight.md`](../conventions/data-migration-preflight.md): het aantal foto's op prod en de geschatte duur van de backfill.
- **ops-runbook-impact**: een nieuw geheim op de Convex-deployment (dev en prod) en hetzelfde geheim op de host; de launchd-taak; het runbook "service verhuizen". Alles in [`external-services.md`](../conventions/external-services.md) en een nieuw runbook in `docs/runbooks/`.

## Cross-refs

- cascade-matrix: Photos P3-P10 (nieuwe rij voor gezichten), Users (deleteSelf), rotatie (WP17b).
- Geheim-patroon: WP41 invarianten 2-4.
- Formaten en oriëntatie: WP25.
- Bewaking: WP10.
- Oude AWS-code: v1 had geen gezichtsherkenning. A leest alleen wat de oude app over personen en tags deed, als die er waren.

## Acceptance

- Tests: de HTTP-routes (geheim, weigeringen, alleen te verwerken foto's), de cascades (foto weg, gedraaid, account weg, toestemming ingetrokken), resultaat voor een verwijderde foto, toegangsregel van het filter, toestemming alleen door het lid zelf, toewijzen en weghalen door het lid en de oprichter (anderen geweigerd), geen toewijzing zonder toestemming, het laatste woord van het lid, toestemming uit wist alles, een correctie die een volgende run overleeft, de melding in WP10.
- Service: een test op een paar vaste testfoto's (geen foto's van leden in de repo) dat dezelfde persoon in dezelfde groep valt.
- Empirische gate op dev, door Wouter:
  1. Backfill op dev; met de testfunctie de foto's van één persoon opvragen en steekproefsgewijs nalopen.
  2. Herstart de Macserver. Na inloggen draait de volgende run vanzelf en verwerkt een foto die tijdens de uitval is geüpload.
  3. Draai dezelfde image één keer op de laptop tegen dev, met alleen de omgevingsvariabelen. Die run gaat verder waar de server stopte.
  4. Zet de service twee dagen uit (of zet de klok van de controle vooruit): de webmaster krijgt de melding.

---

## Spec-criticus aanvullingen (A vult in)

> A, 2026-11-26. v1 had geen gezichtsherkenning, geen personen en geen tags: in de API-repo's en de oude app komt niets voor (gezocht op face, person, people, tagged, rekognition). Alles hieronder is nieuw. De metingen zijn gedaan op de Macserver (M1, 16 GB, macOS 27.2) met OpenCV 5.1 en de twee modelbestanden van A2, in een venv in de scratchpad; er staat niets van op de server. Namen van tabellen, functies en routes zijn A-keuzes. Hoe B ze bouwt, is aan B.

### A1. Kernvondsten

1. **De detector ziet een liggend beeld niet.** *Groot* (WP25) heeft de ruwe pixels; de stand staat apart in `exifOrientation`. Gemeten met YuNet: een portret 90° gedraaid geeft 0 gezichten, rechtop 1; een foto met twee mensen 90° gedraaid 0, rechtop 2. De service moet de pixels dus eerst rechtop zetten.
2. **Draaien verandert alleen `exifOrientation`, niet de pixels (WP8).** Een plek in de ruwe pixels blijft dus dezelfde na draaien. Daarom bewaart Convex de plek van een gezicht in de ruwe pixels (A6). Een correctie op een gezicht blijft zo kloppen na draaien en een nieuwe run.
3. **Een correctie met de hand hoort bij (foto, lid), niet bij een gezicht-rij.** Een nieuwe run vervangt de gezichten van een foto. Hangt de correctie aan de foto en het lid, dan raakt een run hem nooit (besluit 8).
4. **Twee runs tegelijk kan ook op twee machines.** Gate-stap 3 draait de image op de laptop terwijl de server ook draait. launchd voorkomt alleen een tweede run op dezelfde Mac. Convex moet invariant 8 dus zelf bewaken.
5. **Het geheim geeft toegang tot elke foto die nog verwerkt moet worden.** Tijdens de backfill zijn dat alle foto's. Het geheim weegt dus even zwaar als toegang tot alle beelden (zie Risico's).
6. **Kenmerken van twee modellen zijn niet te vergelijken.** Verandert het model, dan moeten alle foto's opnieuw, en mogen oude en nieuwe kenmerken nooit naast elkaar vergeleken worden.
7. **"Geen run" is alleen een storing als de service aan staat.** Zonder geheim op de deployment (bv. prod vóór de installatie) hoort de controle niets te melden.
8. **Gemeten snelheid (CPU, één kern):** een JPEG van 1600×1200 openen 16 ms, gezichten zoeken 78 ms, kenmerken 16 ms per gezicht. Het rekenen is per foto ±0,15 s; de duur van een run hangt vooral af van het netwerk naar Dublin.
9. **Het model werkt op foto's met twee mensen.** Op drie foto's uit het publieke domein (A12): dezelfde persoon geeft een cosinus van 0,60 en 0,84, twee verschillende personen hooguit 0,13. De drempel van OpenCV (0,363) ligt daar ruim tussen.

### A2. Keuze: model en licentie

| Kandidaat | Licentie | Groepsfoto's | Image |
|---|---|---|---|
| **OpenCV YuNet (zoeken) + SFace (kenmerken)** | YuNet MIT, SFace Apache 2.0, OpenCV Apache 2.0 | YuNet vindt kleine gezichten (vanaf ±10 px); SFace 99,4% op LFW | modellen 0,2 + 37 MB; OpenCV headless + numpy; image ±300 MB |
| dlib / `face_recognition` | dlib Boost, `face_recognition` MIT | De snelle detector (HOG) mist kleine en gedraaide gezichten; de goede (CNN) is traag op een CPU | dlib moet in de image gecompileerd worden; `face_recognition` wordt niet meer onderhouden |
| FaceNet (`facenet-pytorch`) | code MIT; gewichten getraind op VGGFace2, met eigen voorwaarden | goed | PyTorch: image ruim 1 GB |
| InsightFace `buffalo_l` | alleen niet-commercieel onderzoek | goed | valt af (draft) |

**Keuze: YuNet + SFace.** De licenties passen, alles zit in één pakket (OpenCV heeft beide modellen ingebouwd), het is snel op een CPU, en de image blijft klein.

- De bestanden: `face_detection_yunet_2023mar.onnx` (sha256 `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`) en `face_recognition_sface_2021dec.onnx` (sha256 `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79`), uit `opencv/opencv_zoo`. De build van de image haalt ze op en controleert de hash; de image draagt de LICENSE-bestanden mee.
- De naam van het model is `yunet-2023mar+sface-2021dec`. Hij gaat mee in elk resultaat (A7).
- Kanttekening: SFace is getraind op academische gezichtsdatasets met eigen voorwaarden. De licentie op de gewichten is Apache 2.0. Dat restrisico heeft elke kandidaat; voor een besloten club zonder verkoop is het klein.

### A3. Keuze: container op de Mac

| Kandidaat | Licentie | Start na herstart | launchd start een run | Geheugen |
|---|---|---|---|---|
| **Apple `container`** | Apache 2.0, macOS 26+, Apple silicon | de dienst start met `container system start`; dat kan de run zelf doen | ja, één opdracht | een lichte VM per run, daarna niets |
| Colima (+ `docker`-CLI) | MIT (de CLI Apache 2.0) | `brew services start colima` (LaunchAgent) | ja | een VM die altijd draait (standaard 2 GB) |
| Podman | Apache 2.0 | geen eigen autostart; een eigen LaunchAgent voor `podman machine start` | ja | een VM die altijd draait |
| Docker Desktop | betaald bij zakelijk gebruik | ja | ja | valt af (draft) |

**Keuze: Apple `container`.** De server draait macOS 27.2 op een M1, dus het past. Er draait niets zolang er geen run is.

- Een **LaunchAgent** van de gebruiker `macserver`, zoals het clubboek (`~/Library/LaunchAgents/`). `RunAtLoad` en een interval van 15 minuten (A13). launchd start een taak niet opnieuw zolang hij nog loopt.
- De taak roept een klein script aan. Dat start eerst de dienst van `container` (doet niets als die al draait) en daarna de image, met de twee omgevingsvariabelen uit een bestand buiten de repo (alleen leesbaar voor de eigenaar). Log naar `~/Library/Logs/`.
- **Na een herstart:** FileVault ontgrendelen via Scherm delen is inloggen. Dan laadt de LaunchAgent, en `RunAtLoad` start meteen een run. Geen tweede handeling (invariant 6).
- **Terugval:** haalt Apple `container` gate-stap 2 niet, dan Colima met `brew services`. De image en het script blijven gelijk, alleen `container` wordt `docker`.
- Apple `container` is nog versie 0.x. Het runbook noemt de geteste versie.
- **Portabel:** de image is een gewone OCI-image uit één `Containerfile`. Op de laptop werkt hij met `container` of `docker`, op AWS en Cloudflare met hun eigen runner. Voor x86 (AWS, Cloudflare) wordt hij voor `amd64` gebouwd. Het runbook beschrijft de drie verhuizingen.

### A4. Keuze: waar het indelen gebeurt

**In Convex.** De service zoekt per foto de gezichten en rekent hun kenmerken uit, en vergeet alles na de foto. Convex wijst toe.

Waarom:
- Alle stand staat dan in Convex (invariant 3). Een nieuwe host begint leeg.
- Kenmerken gaan alleen de backend in, nooit eruit, ook niet naar de service (strenger dan invariant 12).
- Toestemming, toegang en correcties staan al in Convex. Het indelen leest ze in dezelfde transactie als het resultaat. Een toestemming die tijdens een run wordt ingetrokken, telt dus vanzelf mee.
- Een nieuwe foto sluit aan zonder alles opnieuw in te delen: zijn gezichten worden alleen met de referenties vergeleken.

Hoe het indelen werkt:
1. **Referentie.** Een gezicht dat het lid of de oprichter met de hand aanwees als dat lid ("dit gezicht ben ik"). Alleen leden met toestemming hebben referenties. Een automatisch gevonden gezicht is geen referentie: dan zou een fout zichzelf versterken. Per lid tellen de nieuwste 50.
2. **Automatisch.** Elk nieuw gezicht wordt vergeleken met de referenties van alle leden met toestemming (cosinus). Het beste lid boven de drempel (A13) krijgt het gezicht. Per foto krijgt een lid hooguit één gezicht: het gezicht met de hoogste score.
3. **Kring.** Alle leden met toestemming doen mee, niet alleen de leden van de groepen van de foto. Toestemming is algemeen (besluit 6), en wie wat ziet, regelt de toegang (A8).
4. **Nieuwe of vervallen referentie.** Dan worden eerdere foto's opnieuw beoordeeld. Hoe, hangt af van open vraag 1: zonder bewaarde kenmerken gaan de foto's opnieuw door de service; met bewaarde kenmerken doet Convex het zelf.

**Een naam bij splitsen of samenvoegen.** Een toewijzing hangt aan een foto en een lid (en eventueel aan een plek in die foto), nooit aan een groepje gezichten. Groepjes bestaan alleen bij optie B van open vraag 1, als hulpmiddel voor de oprichter. Splitst of verandert een groepje, dan verandert geen enkele toewijzing.

**Een correctie overleeft een run** (besluit 8):
- Een correctie is een beslissing over (foto, lid): "staat erop" of "staat er niet op", door het lid zelf of door een oprichter. Met "staat erop" kan een plek mee: het gezicht dat werd aangewezen.
- Een run raakt deze beslissingen nooit. Bij het indelen telt: "staat er niet op" houdt het lid van die foto af; "staat erop" met een plek koppelt het nieuwe gezicht op die plek aan het lid (overlap minstens de helft, A13).
- Wat geldt: **eerst het lid zelf, dan een oprichter, dan automatisch.** Tussen twee oprichters geldt de laatste beslissing.

### A5. Keuze: welk beeld

**Het formaat *groot*** (langste zijde hooguit 1600).
- Het origineel valt af: tot 20 MB, met metadata en GPS (WP17d), ±10× zoveel dataverkeer en geheugen.
- *Klein* (512) is te klein voor groepsfoto's.
- *Groot* heeft geen EXIF en geen GPS (WP25 invariant 18).

De stand:
- Bij het ophalen van het werk krijgt de service per foto de `exifOrientation` (leeg telt als 1).
- De service zet de pixels daarmee rechtop, zoekt daar, en rekent elke plek terug naar de ruwe pixels.
- Een HEIC heeft geen stand (WP25 kernvondst 1); de pixels staan al rechtop.

Wat niet verwerkt wordt:
- Een foto zonder volledige formaten wacht tot ze er zijn. WP10 meldt hem al.
- Een filmpje nooit, ook de poster niet (invariant 19).

### A6. Gegevens

Vijf nieuwe tabellen. De velden die naar een andere tabel wijzen, liggen vast (WP10 en de migratie-tooling, A11); de rest is aan B.

| Tabel | Eén rij per | Verwijzingen | Verder |
|---|---|---|---|
| `faceConsents` | lid met toestemming | `userId` (verplicht) | sinds wanneer. Geen rij = geen toestemming |
| `faceScans` | foto die de service had | `photoId` (verplicht) | voor welke stand en welk model, gelukt of mislukt, aantal pogingen, of hij uitstaat bij een run |
| `faces` | gevonden gezicht | `photoId` (verplicht), `userId` (optioneel: het lid van dit gezicht) | plek, score, kenmerken (alleen waar A15 dat toestaat), hoe toegewezen (automatisch, door het lid, door een oprichter) |
| `photoPeople` | beslissing met de hand over (foto, lid) | `photoId`, `userId` (beide verplicht) | staat erop of niet, door het lid zelf of door een oprichter, wanneer, en eventueel de plek |
| `faceRuns` | run | geen | begin, laatste teken van leven, einde, aantallen |

- **Plek:** `{ x, y, w, h }`, tussen 0 en 1, als deel van de breedte en hoogte van de **ruwe** pixels van *groot* (A1.2).
- **Geen verwijzing die kan blijven hangen.** De oprichter die een beslissing nam, wordt niet bewaard: wie het was, doet er niet toe (de laatste oprichter wint), en zo laat zijn vertrek niets achter. Een run wordt niet met een id bewaard op een foto of gezicht.
- `faceRuns` heeft geen verwijzing en valt dus niet onder WP10 en de reset (zoals `videoUploadRequests`, U17). Runs ouder dan 14 dagen worden opgeruimd.
- Geen bestaand veld verandert.

### A7. De routes voor de service

Allemaal achter de header `X-Faces-Secret`. Op de deployment `FACES_SECRET`.

| Route | Doet | Antwoord |
|---|---|---|
| `POST /faces/runs` | begint een run | 200 `{ "runId" }`; 409 `{ "error": "busy" }` als er al een run loopt |
| `POST /faces/claim` | body `{ runId, limit? }`: geeft foto's om te verwerken en zet ze op naam van de run | 200 `{ "photos": [{ "photoId", "orientation" }] }`, leeg als er niets meer is; 409 als de run niet (meer) loopt |
| `GET /faces/image?run=<runId>&photo=<photoId>` | de bytes van *groot* | 200 `image/jpeg`; 404 voor al het andere |
| `POST /faces/result` | body `{ runId, photoId, model, faces: [{ box, score, embedding }] }`, of `{ runId, photoId, error }` | 200 `{ "result": "stored" }` of `{ "result": "skipped" }`; 400 bij een fout in de vorm; 413 te groot |
| `POST /faces/finish` | body `{ runId }`: de run is klaar | 200 |

Volgorde van de controles, zoals WP41:
1. **Eerst het geheim.** Eén weigering (403, steeds dezelfde body) voor elke oorzaak:
   - geen of een lege `FACES_SECRET` op de deployment, of een die korter is dan 32 tekens;
   - geen header, een fout geheim, alleen het begin of een verlengde vorm;
   - `Bearer ` ervoor, of het geheim alleen in `Authorization`.

   Bij een weigering wordt niets van het verzoek bekeken.
2. **Dan de grootte:** een body boven 256 KiB geeft 413.
3. **Dan de vorm:** 400 met een korte reden. De reden noemt nooit een waarde uit de body. Er wordt dan niets geschreven.

**Een run.**
- Een run loopt tot hij zich afmeldt, of tot hij 10 minuten niets van zich laat horen (A13). Elke aanroep met zijn `runId` telt als teken van leven.
- Een run die niet meer loopt, krijgt 409 op `claim`, en zijn resultaten worden niet bewaard (`skipped`). Foto's die op zijn naam stonden, komen weer vrij.
- Zo draait er nooit meer dan één run, ook niet op twee machines (A1.4).

**`claim`.**
- `limit` is standaard 10 en hooguit 50.
- Geeft alleen foto's die verwerkt moeten worden:
  - geen filmpje;
  - met een volledige set formaten;
  - nog niet verwerkt voor de huidige stand en het huidige model;
  - niet al drie keer mislukt voor die stand (A13);
  - niet al op naam van een lopende run (ook deze) voor de huidige stand.
- `orientation` is de `exifOrientation` van de foto, leeg wordt 1.
- Een foto staat bij hooguit één run tegelijk. Is hij gedraaid nadat hij op naam kwam, dan telt die claim niet meer: hij komt terug met de nieuwe stand.

**`image`.** Alleen voor een foto die op naam staat van die run, die er nog is en die nog dezelfde stand heeft. Alles anders (een onbekend of misvormd id, een andere run, een al verwerkte foto, een filmpje) geeft dezelfde 404. Nooit het origineel of *klein*.

**`result`.**
- **De vorm:**
  - `model` is precies de naam van A2. Een ander model geeft 400: kenmerken van twee modellen komen nooit samen (A1.6).
  - Hooguit 100 gezichten per foto.
  - `box` als in A6: `w` en `h` groter dan 0, en het vak valt binnen het beeld.
  - `score` van 0 tot 1.
  - `embedding` heeft precies 128 eindige getallen.
  - `error` is tekst van hooguit 200 tekens.
- **Wordt niet bewaard (`skipped`)** als de foto weg is, niet op naam van deze run staat, of een andere stand heeft dan bij `claim`. Een gedraaide foto komt dan vanzelf terug in de volgende `claim`. Er ontstaat nooit een gezicht zonder foto (invariant 18).
- **Wordt wel bewaard (`stored`):** de gezichten vervangen alle vorige gezichten van die foto. Daarna deelt Convex ze in (A4).
- **Met `error`** telt het als een mislukte poging, en de foto komt terug.

**Verder:**
- Geen CORS: geen `OPTIONS`-route, geen `Access-Control-*`-headers.
- Een andere methode op deze paden geeft geen gegevens.
- Het geheim, de header en de body (dus ook kenmerken) komen niet in een log, antwoord of fout.

### A8. Functies voor de app

Publiek, in `convex/faces.ts`. Weigeringen zijn een ConvexError met een code.

**Toestemming:**
- `faces.myConsent()`: `boolean`.
- `faces.setConsent({ on: boolean })`: alleen voor de caller zelf; er is geen argument voor een ander lid. Uitzetten wist meteen (A10, U19).

**Met de hand:**
- `faces.assign({ photoId, userId, faceId? })`: "staat erop". Met `faceId`: dit gezicht is dat lid.
- `faces.unassign({ photoId, userId })`: "staat er niet op". Haalt het lid van de hele foto, ook van een gezicht.

Mag als een van de twee geldt:
- `userId` is de caller zelf, de caller heeft toegang tot de foto (WP23) en heeft toestemming;
- de caller is oprichter van een groep waarin de foto in een album staat, en `userId` is lid van die groep met toestemming.

Weigeringen:
- Elk ander geval geeft dezelfde `NOT_MEMBER`, of de foto nu bestaat of niet. Dat zijn: geen toegang tot de foto, geen oprichter, een doel zonder toestemming of buiten de groep, een onbekend id, een `faceId` van een andere foto, en de webmaster.
- De caller zelf zonder toestemming: `NO_CONSENT`. Hij leert alleen iets over zichzelf.
- Een oprichter op een foto waar het lid zelf al over besliste: `MEMBER_DECIDED`. Er verandert niets.

**Lezen:**
- `faces.onPhoto({ photoId })`: `{ scanned: boolean, faces: [{ _id, box, userId | null }], people: [{ _id, name? }] }`.
  - Toegang als `photos.getById`; anders `NOT_MEMBER`.
  - `people`: de leden die volgens A4 op de foto staan en die de caller mag zien: hijzelf, of een lid met wie hij nu een groep deelt.
  - Bij een gezicht van een lid dat de caller niet mag zien, is `userId` null.
- `faces.photosOf({ userId })`: de foto-id's waarop dat lid staat, nieuwste eerst (`takenAt`, anders `createdAt`). Alleen foto's waar de caller nu toegang toe heeft. Een lid dat de caller niet mag zien, zonder toestemming of onbekend: `[]`. Zo is er geen verschil te zien.
- `faces.consentingMembers({ groupId })`: de leden van de groep met toestemming, als `{ _id, name? }`. Geen lid van de groep: `NOT_MEMBER`.

**Voor alle functies:**
- Een return-validator zonder `any` (WP23).
- Nergens kenmerken, score, tijden of `photoPeople`-details.
- Uitgelogd: in elk geval geen gegevens.

### A9. De testfunctie (dev)

Intern, dus alleen met `npx convex run` (Wouter, dashboard-rechten):
- `faces.status({})`: tellingen. Foto's, te verwerken, verwerkt, mislukt, gezichten, toegewezen, leden met toestemming, en de laatste run (begin, einde, aantallen).
- `faces.inspect({ userId })`: de foto's van dat lid. Per foto het id, de albums, `takenAt`, hoe toegewezen en de score.

Geen van beide geeft kenmerken (invariant 12).

Voor de steekproef (gate-stap 1) een script in `scripts/`. Het schrijft *groot* van een paar foto's van dat lid, met het vak erop, naar een map die in `.gitignore` staat. Alleen op dev; het weigert met een prod-sleutel.

### A10. Cascades (nieuwe rijen in de cascade-matrix)

- **P12** (foto weg, elke route via `internalRemovePhoto`): `faces`, `faceScans` en `photoPeople` van die foto gaan mee, in dezelfde transactie. Daarna wijst niets meer naar de foto.
- **P8 erbij** (draaien of spiegelen): de foto moet opnieuw verwerkt worden, want de stand verandert. Beslissingen met de hand blijven. De oude gezichten blijven zichtbaar tot het nieuwe resultaat er is; hun plek is in ruwe pixels, dus die klopt nog.
- **U19** (account weg, WP29): zijn toestemming, zijn beslissingen (ook die een oprichter over hem nam), en de koppeling en kenmerken van zijn gezichten. Zijn gezichten op andermans foto's blijven als plek zonder lid en zonder kenmerken. Beslissingen die hij als oprichter over anderen nam, blijven: er staat geen verwijzing naar hem in.
- **FC1** (nieuw, toestemming uit): als U19, maar het account blijft. Meteen onzichtbaar. Weg in dezelfde transactie, of in stappen die direct gepland worden. Zet hij later weer aan, dan begint hij zonder referenties.
- **Bewust niets:**
  - een lid gaat uit een groep (M), een groep gaat weg (G), een foto gaat uit een album (AP): de beslissingen blijven. Wie wat ziet, volgt uit de toegang van dat moment (A8);
  - vertrekt een lid uit de enige groep met die foto, dan ziet hij de foto niet meer en kan hij zichzelf er niet meer afhalen. Toestemming uitzetten wist wel alles.

### A11. Bewaking (MON1, WP10)

Alleen als `FACES_SECRET` op de deployment staat:
- **Geen geslaagde run in 48 uur** (ook: nog nooit): één regel met `gezichtsherkenning` en het tijdstip van de laatste geslaagde run. Een run is geslaagd als hij zich afmeldde, en niet elke aangeboden foto erin mislukte. Dit dekt "draait niet" en "elke run mislukt" (invariant 20).
- **Per foto die drie keer mislukte** voor zijn huidige stand: een regel met het foto-id en `gezichten mislukt`. Hij verdwijnt als de foto weg is, gedraaid is, of alsnog lukt.
- **FK's in `MONITORED_FKS`:** `faceConsents.userId`, `faceScans.photoId`, `faces.photoId`, `faces.userId` (optioneel), `photoPeople.photoId` en `photoPeople.userId`. De import vult deze tabellen niet (`NOT_LOADED_BY_IMPORT`). Een reset op dev leegt ze; daarna doet de service de backfill opnieuw, en zijn beslissingen met de hand weg.

### A12. De service (de image)

- **Omgeving.** Precies twee variabelen: `CONVEX_SITE_URL` (moet met `https://` beginnen) en `FACES_SECRET` (minstens 32 tekens).
  - Ontbreekt er een of klopt hij niet, dan stopt het proces meteen met een niet-nul exitcode en een melding die de naam noemt, nooit de waarde.
  - Geen standaardwaarde (invariant 4).
- **Een run:**
  - begint een run; bij 409 stopt hij met exitcode 0 (er loopt al een);
  - haalt foto's op tot er niets meer is, met per foto het beeld en een resultaat;
  - meldt zich af.
- **Een fout bij één foto** (onleesbaar beeld, time-out) wordt een resultaat met `error`, en de run gaat door.
- **Exitcode:** niet-nul als de run niet kon beginnen (403, netwerk) of halverwege stopte.
- **Netwerk.** Alleen het Convex-adres (invariant 5). Elke aanroep heeft een time-out.
- **Logs:** per run het aantal foto's, gezichten en fouten. Nooit het geheim, een kenmerk of een plek.
- **Testbare grens** (pytest; de tests draaien bij elke build van de image, en een rode test breekt de build):
  - de omgeving;
  - de stand: rechtop zetten en een plek terugrekenen naar de ruwe pixels, alle acht standen, tegen een eigen orakel;
  - herkenning op drie foto's uit het publieke domein in `services/faces/tests/fixtures/`. Twee portretten (Obama en Biden, Official White House Photo) en een foto van hen samen. Elk portret hoort bij precies één gezicht van de foto samen, en de twee personen niet bij elkaar. Bron en licentie staan in de README daar. Geen foto's van leden;
  - een liggend beeld met stand 6 of 8 geeft hetzelfde gezicht, met de plek in ruwe pixels.

### A13. Termijnen en getallen (A-keuzes)

| Wat | Waarde | Waarom |
|---|---|---|
| Interval van de LaunchAgent | 15 minuten | een nieuwe foto is binnen het kwartier herkend; leeg kost een run 3 aanroepen (±9.000 per maand) |
| Een run telt als gestopt na | 10 minuten zonder teken van leven | ruim boven één foto (±1–3 s), kort genoeg dat een vastgelopen run een volgende niet lang ophoudt |
| Pogingen per foto en stand | 3 | daarna niet meer aangeboden en gemeld (A11) |
| Geen geslaagde run | 48 uur | invariant 20 |
| Runs bewaren | 14 dagen | genoeg voor de controle en voor uitzoeken |
| `limit` van `claim` | standaard 10, hooguit 50 | |
| Gezichten per foto | hooguit 100 | een clubfoto heeft er minder; een grens houdt een resultaat klein |
| Body | hooguit 256 KiB | 100 gezichten × 128 getallen past ruim |
| Drempel | cosinus ≥ 0,363 | de drempel van OpenCV voor SFace; bijstellen na de steekproef in de gate |
| Overlap van een plek met de hand | minstens 0,5 (doorsnede gedeeld door vereniging) | |
| Referenties per lid | de nieuwste 50 | houdt het vergelijken klein, ook bij elke nieuwe foto |
| Bewaren van gezichten zonder toewijzing | zie A15 | Wouter |

### A14. Backfill: aantal en duur (pre-flight)

- **Dev:** 1063 foto's, alle met formaten (geteld 2026-11-26 met `photos:formatStatus`, alleen lezen).
- **Prod:** 1511 foto's op T0 (2026-11-19, migratie-status), plus wat er sindsdien bij kwam. Niet geteld: geen prod-aanroepen.
- **Per foto:** ±0,15 s rekenen (A1.8). Daarbij drie verzoeken naar Dublin (beeld van ±0,3 MB, resultaat, claim per 10). Geschat 0,5–1,5 s. Samen ongeveer 1 s per foto, op één kern, één foto tegelijk.
- **Duur:** dev 10–30 minuten, prod 15–45 minuten. In het slechtste geval het dubbele. Eén run doet alles, want hij stopt pas als er niets meer is. Breekt hij af, dan gaat de volgende verder.
- **Kosten:** dataverkeer ±0,5 GB per volledige ronde (±$0,20). Function calls ±5.000 per ronde. Opslag ±1,2 KB per gezicht met kenmerken. Geen merkbare kosten.
- **Op prod pas na de gate**, via de normale release. Daarvoor eerst `FACES_SECRET` op prod en de LaunchAgent met de prod-waarden.

### A15. Open vraag 1: gezichten zonder toewijzing (opties voor Wouter)

Elke optie verwerkt het gezicht van een niet-lid even. Dat is onder de AVG ook verwerking. Het verschil zit in wat er daarna bewaard blijft. Een plek (een vak in de foto) is geen biometrisch gegeven; kenmerken wel (art. 9). Wat in alle drie hetzelfde is:
- kenmerken van een gezicht dat aan een lid met toestemming is toegewezen, blijven zolang die toestemming er is;
- toestemming uit of account weg wist ze meteen.

**Optie A: alleen de plek.**
Van een gezicht zonder toewijzing bewaart Convex alleen de plek, geen kenmerken. De kenmerken bestaan alleen even, in de service en in de transactie die het resultaat verwerkt.
- Privacy: geen opgeslagen kenmerken van niet-leden, of van leden zonder toestemming. Het kleinst mogelijke.
- Voor de oprichter: geen groepjes onbekende gezichten. Hij of het lid wijst een gezicht per foto aan. Na een paar referenties vindt de service de rest.
- Een nieuwe referentie of een nieuwe toestemming laat alle foto's opnieuw door de service gaan: een ronde van 15–45 minuten, ±$0,20. Het resultaat komt dus pas na de volgende run(s), niet meteen.
- Aanwijzen van een gezicht zonder kenmerken: de foto gaat opnieuw door de service, en het gezicht op die plek krijgt zijn kenmerken bij het lid.

**Optie B: tijdelijk, voor groepjes.**
Kenmerken van een gezicht zonder toewijzing blijven hooguit **30 dagen** na de verwerking (voorstel). Convex deelt ze in groepjes van gelijkende gezichten in. Een oprichter ziet de groepjes uit de foto's van zijn groep, en wijst een groepje in één keer toe aan een lid met toestemming. Na de termijn blijft alleen de plek, zoals bij A.
- Privacy: kenmerken van niet-leden staan tot 30 dagen opgeslagen, zonder hun toestemming. Uitdrukkelijke toestemming (art. 9 lid 2 a) kan een niet-lid niet geven. De optie leunt dan op de uitzondering voor huishoudelijk gebruik (art. 2 lid 2 c), en die is voor een app met 19 leden niet zeker. Elke backfill en elke nieuwe run begint een nieuwe periode.
- Voor de oprichter: de snelste start. Na de backfill wijst hij per lid één groepje aan. Een nieuwe referentie werkt meteen in Convex, zonder nieuwe ronde.
- Een groepje kan twee personen bevatten. Dan moet hij nalopen.
- Er komen twee functies bij voor de oprichter: de groepjes van zijn groep, en een groepje toewijzen.

**Optie C: zolang de foto bestaat.**
De kenmerken van elk gezicht blijven bij de foto.
- Privacy: de zwaarste. Een bestand met kenmerken van iedereen die ooit op een foto stond, ook van wie toestemming weigerde. Trekt een lid de toestemming in, dan komen zijn kenmerken bij de volgende run van die foto (na draaien, of een nieuw model) terug als "onbekend". Dat botst met de bedoeling van invariant 13.
- Voor de oprichter: het meest. Een nieuwe toestemming of referentie vindt meteen alle foto's, zonder service.

De tests van A zijn voor alle drie geschreven: ze laten de nep-service draaien tot er niets meer te doen is. Na de keuze komen er tests bij voor wat er bewaard blijft (A18).

### A16. Toegangsdefinitie (work-package-specs §Toegangsdefinities)

Beschermd:
- de toewijzing "lid X staat op foto P";
- de kenmerken.

Toestemmingslijst:
- **Lezen.** De caller heeft toegang tot P (WP23). En X is de caller zelf, of een lid met wie hij nu een groep deelt, met toestemming.
- **Schrijven.** Zie A8.
- **Kenmerken.** Niemand: ze verlaten de backend niet.

**Waar ids zichtbaar worden.**
- `faces.onPhoto` geeft gezicht-id's en lid-id's.
- `faces.photosOf` geeft foto-id's.
- `faces.consentingMembers` geeft lid-id's.
- De routes van A7 geven foto-id's alleen aan de service.

**Publieke paden.**
- Met een `photoId`: `onPhoto`, `assign`, `unassign`.
- Met een `userId`: `photosOf`, `assign`, `unassign`.
- Met een `faceId`: `assign`.
- Met een `groupId`: `consentingMembers`.
- Toestemming schrijven: alleen `setConsent`, voor de caller.
- Geen publieke action in `faces`.

**Waar de toegang op leunt:** lidmaatschap, publicaties (`albumPhotos`) en `faceConsents`. Alleen het lid zelf schrijft `faceConsents`.

**Inventaristest:** `tests/faces/inventory.test.ts`, en `tests/readWhitelist/inventory.test.ts` kent de vier queries.

### A17. Wat B bouwt (namen; het hoe is aan B)

**Backend:**
- schema: de vijf tabellen van A6, met indexen naar keuze. Geen `v.any()`.
- `convex/faces.ts`:
  - de publieke functies van A8;
  - de interne functies van A9;
  - de interne mutations achter de routes;
  - het indelen (A4).
- `convex/http.ts`: de vijf routes van A7. Het geheim vergeleken met `lib/constantTime.ts`.
- `internalRemovePhoto` (P12), `photos.rotate` (P8), `accountDeletion` (U19), `MONITORED_FKS` en `collectDriftLines` (A11).

**Service, in `services/faces/`:**
- `Containerfile`, met de modellen op hash (A2);
- het Python-pakket `faces_service` (in `services/faces/faces_service/`, te starten met `python -m faces_service` vanuit `services/faces/`). De tests gebruiken:
  - `config.load_config(env) -> Config` (met `site_url` en `secret`), en `config.ConfigError`;
  - `orientation.upright(pixels, orientation)`: de ruwe pixels rechtop; een stand buiten 1–8 geeft `ValueError`;
  - `orientation.box_to_raw(box, orientation)`: een plek (`dict` met `x`, `y`, `w`, `h`) van rechtop naar ruw;
  - `detect.Detector(models_dir).faces(raw_pixels, orientation)`: per gezicht `box` (ruw, A6), `score` en `embedding` (128 getallen);
- een script dat de modellen lokaal ophaalt (op hash), in een map die niet in git staat; de tests vinden hem via `FACES_MODELS_DIR`;
- pytest (A12), met de drie testfoto's in `services/faces/tests/fixtures/` (bron en licentie in de README daar);
- het launchd-script en een voorbeeld-plist.

**Docs:**
- `docs/runbooks/gezichtsherkenning.md`:
  - installeren op de Macserver;
  - geheim maken en roteren;
  - de backfill;
  - stoppen;
  - verhuizen naar laptop, AWS of Cloudflare.
- Een sectie in `external-services.md`: `FACES_SECRET` (64 hex-tekens, per deployment een eigen waarde) en de geteste versie van Apple `container`.
- De rijen P12, P8, U19, FC1 in `cascade-matrix.md`.

### A18. Waar de RED tests staan

- `tests/faces/_faces.ts`: de opzet en een nep-service. Die speelt per foto vaste gezichten af en draait run na run, tot er niets meer te doen is.
- `tests/faces/http.test.ts`: A7, het geheim (één weigering, ook vóór de body), geen lek, geen CORS.
- `tests/faces/work.test.ts`: A7, wat de service krijgt. De backfill, alleen te verwerken foto's, het beeld is *groot*, filmpjes en foto's zonder formaten niet, een nieuwe foto na een uitval.
- `tests/faces/runs.test.ts`: A7, één run tegelijk en een vastgelopen run.
- `tests/faces/results.test.ts`: A7, de vorm, een foto die weg of gedraaid is, mislukte pogingen.
- `tests/faces/consent.test.ts`: A8, invariant 13 en FC1.
- `tests/faces/assign.test.ts`: A4, A8, besluit 7 en 8: wie mag wat, het laatste woord, een correctie die een run overleeft.
- `tests/faces/recognize.test.ts`: A4, automatisch toewijzen.
- `tests/faces/reads.test.ts`: A8, A16, invariant 14.
- `tests/faces/cascade.test.ts`: A10.
- `tests/faces/monitoring.test.ts`: A11.
- `tests/faces/inventory.test.ts`: A16 en de interne testfunctie zonder kenmerken.
- Aangepast: `tests/readWhitelist/inventory.test.ts` (vier queries) en `tests/migration/fkOracle.ts` (zes FK's, vier tabellen). Daardoor zijn ook `tests/readWhitelist/inventory.test.ts`, `tests/migration/sharedLists.test.ts` en `tests/migration/migrationFunctions.test.ts` rood, tot B ze toevoegt.
- `services/faces/tests/`: pytest voor A12 (`test_config.py`, `test_orientation.py`, `test_recognize.py`), met de drie testfoto's.
- Na het besluit over open vraag 1 komen er tests bij voor wat er van een gezicht zonder toewijzing bewaard blijft, en hoe lang.

### A-invarianten (aanvulling op de draft)

1. De service is stateloos: hij leest nooit kenmerken uit Convex. Kenmerken gaan de backend alleen in.
2. Een plek is in ruwe pixels van *groot*. Draaien maakt een plek niet ongeldig.
3. Beslissingen met de hand hangen aan (foto, lid). Een run wijzigt ze nooit. Wat geldt: het lid zelf, dan een oprichter, dan automatisch.
4. Er draait nooit meer dan één run. Convex bewaakt dat, ook over machines heen.
5. Een resultaat wordt alleen bewaard voor een foto die nog bestaat, op naam van die lopende run staat, en dezelfde stand heeft.
6. Kenmerken van twee modellen worden nooit vergeleken. Een resultaat van een ander model wordt geweigerd.
7. Een lid staat op een foto hooguit één keer.
8. Een automatisch toegewezen gezicht wordt nooit een referentie.
9. Lezen toont alleen leden met toestemming die de caller zelf is of met wie hij nu een groep deelt, en alleen foto's waar hij nu toegang toe heeft.

### A-keuzes

1. YuNet + SFace (A2).
2. Apple `container` met een LaunchAgent, en Colima als terugval (A3).
3. Indelen in Convex, tegen referenties met de hand (A4).
4. *Groot* met de stand uit de DB (A5).
5. De getallen van A13.
6. Alle leden met toestemming zijn kandidaat, niet alleen de groepen van de foto (A4.3).
7. Een oprichter kan een beslissing van het lid zelf niet wijzigen, in beide richtingen (`MEMBER_DECIDED`). Besluit 8 noemt alleen weghalen. Het "laatste woord" lees ik ook voor "ik sta hierop".
8. Tussen twee oprichters geldt de laatste beslissing.
9. Uit een groep gaan, een groep weg of uit een album halen wist geen toewijzing (A10).
10. De controle in MON1 alleen met `FACES_SECRET` op de deployment (A1.7).
11. `photosOf` geeft `[]` voor elk lid dat de caller niet mag zien, zonder toestemming of onbekend. Geen weigering, zodat er geen verschil te zien is.

### Vragen voor Wouter (vóór B)

1. ~~Open vraag 1~~: besloten, optie B met 30 dagen en "geen lid" (besluit 9 en 10).
2. ~~A-keuze 7~~ (besluit 12): mag een oprichter een lid van een foto afhalen als het lid zichzelf erop zette? Besluit 8 noemt alleen het omgekeerde. Nu: nee, het lid beslist in beide richtingen.
3. ~~A-keuze 6~~ (besluit 13, omgedraaid): herkent de service een lid met toestemming op elke foto, of alleen op foto's in groepen waar hij lid van is? Nu: elke foto. Wie het ziet, volgt uit de toegang.
