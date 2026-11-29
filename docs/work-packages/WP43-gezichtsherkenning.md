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
15. Kosten van nieuwe rondes (uit de audit van deel a, 2026-11-26): een run zonder nieuwe foto's en zonder nieuwe toewijzing doet niets. Nieuwe foto's worden alleen zelf verwerkt. Oude foto's gaan alleen opnieuw door de service na een nieuwe toewijzing met de hand, en dan hooguit één ronde per dag, voor alle leden samen. Foto's komen in golven na een evenement; daarbuiten kost de service niets.
16. Uit de red-team (2026-11-26), akkoord Wouter:
    - Een nieuw voorbeeld (referentie) van een lid dat niet lijkt op zijn bestaande voorbeelden, telt niet mee als voorbeeld zodra het lid er een paar heeft. De toewijzing aan die ene foto blijft staan (HOOG 1).
    - Een gezicht dat een lid zelf als het zijne aanwees, kan een ander lid niet overnemen. Alleen dat lid zelf haalt het weg; de oprichter niet (besluit 12 blijft gelden) (HOOG 2).
    - Een toewijzing door een oprichter telt alleen als voorbeeld voor foto's in zijn eigen groep. Een toewijzing door het lid zelf telt in al zijn groepen (MEDIUM 3).
17. Regie, uit de red-team en de audit van deel b: een run die niets claimde terwijl er werk openstond, telt niet als geslaagd; kenmerken van een automatisch toegewezen gezicht dat buiten de kring van het lid valt, worden gewist; `faces:sample` geeft geen vaste storage-links; pip-pakketten op hash en de base-image op digest; het runbook laat de map van de steekproef daarna weggooien. Geaccepteerd zonder fix: wat het service-geheim kan (het staat alleen op de server) en dat een oprichter kan afleiden dat een lid over een foto besliste.
18. Uit de hercheck van de red-team (N1, 2026-11-27): een gezicht dat al bij een ander lid hoort, automatisch of met de hand, kan een lid niet claimen. Eerst zegt dat lid "dit ben ik niet"; een automatische toewijzing kan ook de oprichter weghalen.
19. Dreigingsmodel (2026-11-27): WP43 beschermt tegen vergissingen en tegen nieuwsgierigheid (iets zien of afleiden wat je niet mag zien). Niet tegen een lid dat bewust en met moeite de herkenning saboteert (bv. toestemming uit en aan om opnieuw met 0 voorbeelden te beginnen, N2). Geaccepteerd: dat een oprichter kan afleiden dat een gezicht bij een voor hem verborgen lid hoort, zonder te zien wie (7, N5).
20. Gezichtsherkenning staat per groep aan of uit; de oprichter beslist (Wouter, 2026-11-29):
    - Een veld op de groep, standaard uit, en een mutation om het te zetten, alleen voor de oprichter (zoals `requireFounder` in WP28; een admin niet). De groepsread geeft het veld mee, zodat de app de schermen alleen toont waar het aan staat.
    - De service herkent alleen op foto's in een album van een groep waar het aan staat. De kring (besluit 13) en de groepjes tellen alleen die groepen. Een foto in geen enkele groep met de schakelaar aan gaat niet door de service.
    - Zet de oprichter het uit, dan geldt dezelfde regel als toestemming intrekken, maar voor die groep: automatische toewijzingen en groepjes in die groep tellen niet meer en hun kenmerken gaan weg, behalve kenmerken die nog in een andere groep met de schakelaar aan gelden. Beslissingen met de hand blijven bewaard en tellen weer als het aan gaat.
    - `assign`, `unassign`, `onPhoto`, `photosOf`, `clusters`, `assignCluster` en `markNotMember` geven in een groep waar het uit staat dezelfde weigering of lege uitkomst als nu voor "niets te zien". Niets verraadt een groep waar je geen lid van bent.
    - `myConsent` blijft werken; de app toont de rij in het profiel alleen als een van je groepen het aan heeft.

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
- **Niet uit een checkout (heraudit deel b R2).** De installatie kopieert het startscript naar een vast pad buiten de repo (`~/.local/bin/clubalmanac-faces.sh`) en de plist wijst daarheen. De image wordt gebouwd en getagd bij de installatie; een checkout op een andere branch verandert de service niet. Het runbook zegt nergens "houd de checkout op main"; bijwerken is: de image opnieuw bouwen en het script opnieuw kopiëren, vanuit een checkout van `main` naar keuze.
- De taak roept dat script aan. Dat start eerst de dienst van `container` (doet niets als die al draait) en daarna de image, met de twee omgevingsvariabelen uit een bestand buiten de repo (alleen leesbaar voor de eigenaar). Log naar `~/Library/Logs/`.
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
- Een nieuwe foto sluit aan zonder alles opnieuw in te delen: zijn gezichten worden alleen met de referenties en de open groepjes vergeleken.

Hoe het indelen werkt:
1. **Referentie.** Een gezicht dat het lid of de oprichter met de hand aanwees als dat lid ("dit gezicht ben ik"). Alleen leden met toestemming hebben referenties. Een automatisch gevonden gezicht is geen referentie: dan zou een fout zichzelf versterken. Per lid tellen de nieuwste 50.
   - **Lijkt niet op de rest (besluit 16a).** Heeft het lid al minstens 3 referenties, dan telt een nieuw aangewezen gezicht alleen als referentie als het op minstens één daarvan lijkt (cosinus ≥ de drempel, A13). Anders blijft de toewijzing aan die foto staan, maar zoekt de service er nergens anders mee.
   - **"Geen lid" (besluit 10, 16a).** Wijst een lid een gezicht aan dat de oprichter als "geen lid" markeerde, dan staat het lid op die foto en gaat de markering weg, maar wordt dat gezicht nooit een referentie.
   - **Andermans gezicht (besluit 16b).** Een gezicht dat lid C zelf als het zijne aanwees, kan een ander lid niet overnemen: `assign` met dat `faceId` door een ander lid geeft `MEMBER_DECIDED` (de code die er al is; hij verraadt niets nieuws, want wie de foto ziet, ziet C al op dat gezicht). ~~Een gezicht dat automatisch aan C is gegeven, mag een ander lid wel als het zijne aanwijzen~~ (vervangen door besluit 18):
     - **Besluit 18.** Een gezicht dat nu bij een ander lid hoort, automatisch of met de hand, kan een lid niet claimen: `assign` met dat `faceId` geeft `MEMBER_DECIDED`, hoe vaak ook, en er komt nooit een referentie van. Eerst zegt het andere lid "dit ben ik niet", of haalt de oprichter een automatische toewijzing weg (`unassign`); een beslissing van het lid zelf haalt de oprichter niet weg (besluit 12). Daarna is het gezicht vrij.
     - Het lid zelf kan zijn eigen automatische gezicht wel claimen; dan wordt het een referentie volgens de regels hierboven.
   - **Het oordeel hoort bij het gezicht (N3, N6).** Of een aangewezen gezicht een referentie is, wordt beoordeeld voor dat gezicht op die plek, niet één keer vast bij de beslissing. Komt er na draaien of een nieuwe ronde een ander gezicht op die plek, dan wordt opnieuw vergeleken. Een gezicht met de markering "geen lid" blijft "nooit een referentie", ook via `assign` → `unassign` → `assign`.
   - **Vergelijken binnen de kring (N4).** Bij de regel "lijkt niet op de rest" telt alleen de referenties die voor die foto gelden: die van het lid zelf, en die van een oprichter van een groep waar de foto in staat. Referenties van een oprichter in een andere groep doen niet mee, niet om tegen te houden en niet om door te laten; ook het aantal (3) telt alleen die.
   - **Kring van een referentie (besluit 16c).** Een referentie die het lid zelf aanwees, telt in al zijn groepen. Een referentie die de oprichter van groep G aanwees (`assign` of `assignCluster`), telt alleen bij foto's in G.
2. **Automatisch.** Elk nieuw gezicht wordt vergeleken met de referenties van de leden in de kring (cosinus). Het beste lid boven de drempel (A13) krijgt het gezicht. Per foto krijgt een lid hooguit één gezicht: het gezicht met de hoogste score.
3. **Kring (besluit 13, 20).** Een lid met toestemming is alleen kandidaat op een foto die in een album staat van een groep waar hij nu lid van is **en waar gezichtsherkenning aan staat**. Een groep met de schakelaar uit telt nergens mee: niet voor de kring, niet voor de groepjes, niet voor het oordeel van A4.1 (een referentie op een foto die in geen groep met de schakelaar aan staat, telt niet), en de service krijgt een foto alleen als hij in een album staat van minstens één groep met de schakelaar aan. Een foto in geen album (alleen Mijn foto's) herkent niemand automatisch; met de hand kan het lid zichzelf er wel op zetten (A8). Een automatische toewijzing telt alleen zolang de foto in een groep van het lid staat; gaat het lid uit die groep, of de foto uit die albums, dan telt hij niet meer. Een gezicht met de markering "geen lid" krijgt nooit automatisch een lid.
4. **Nieuwe kring of referentie (besluit 15).**
   - Komt er een referentie bij of gaat er een weg, komt een foto in een album van een nieuwe groep (elk pad dat een publicatie maakt: `albums.addPhoto`, een herhaalde upload of een filmpje via `placeInAlbum`), of komt er een lid bij een groep, dan beoordeelt Convex de gezichten met kenmerken in die groep(en) opnieuw. Dat kost de service niets.
   - Oude foto's gaan **alleen** opnieuw door de service na een nieuwe toewijzing met de hand die een referentie maakt (`assign` met `faceId`, `assignCluster`). Dan gaan de foto's in de groepen van dat lid met een gezicht zonder kenmerken, zonder lid en zonder "geen lid" door de service: een nieuwe ronde (besluit 11).
   - **Hooguit één ronde per 24 uur, voor alle leden samen.** Komt er binnen 24 uur na het begin van de vorige ronde een nieuwe toewijzing, dan wacht de ronde tot die 24 uur voorbij zijn; hij gaat niet verloren, en twee toewijzingen in die tijd geven samen één ronde.
   - De foto waarop het gezicht met de hand werd aangewezen, gaat zelf meteen door de service als dat gezicht geen kenmerken meer heeft (één foto, om de referentie te krijgen). Dat telt niet als ronde.
   - Een run zonder nieuwe foto's en zonder zo'n toewijzing doet niets: geen claim, geen beeld.
   - **Ontdubbelen (heraudit N1).** Per lid staat er hooguit één uitgestelde ronde gepland, en hooguit één beoordeling in Convex die nog niet liep. N toewijzingen kort na elkaar geven er samen één.
   - **De poort van 24 uur (heraudit N2)** rekent vanaf het begin van de laatste ronde, vastgelegd los van een foto. Een foto die weg gaat, verschuift de poort niet.

**Groepjes (besluit 9, 10, 11).**
1. **Alleen bij de eerste verwerking.** De eerste keer dat een foto een resultaat krijgt, komt elk gezicht zonder lid in een groepje: bij het open groepje met het meest gelijkende gezicht (cosinus boven de drempel), anders in een nieuw groepje. Open is een groepje met een gezicht dat nog kenmerken heeft. Oude foto's tellen niet mee.
2. **30 dagen.** Vanaf die verwerking blijven de kenmerken van zo'n gezicht hooguit 30 dagen (A13). Daarna wist een ronde in Convex ze; het kader blijft, zonder groepje. Wordt het gezicht in die tijd aan een lid toegewezen, dan blijven zijn kenmerken bij dat lid (toestemming). Verliest een gezicht zijn lid (weggehaald, referentie vervallen, toestemming uit), dan gaan zijn kenmerken meteen weg en komt het niet (meer) in een groepje.
3. **Een nieuwe ronde** (draaien, een nieuw model, een nieuwe kring of referentie): een gezicht zonder lid wordt meteen weer vergeten. Geen groepje, geen nieuwe termijn. Een gezicht dat in een open groepje zat, valt er dan uit (A-keuze 13).
4. **Wat de oprichter ziet.** Alleen in een groep met de schakelaar aan (anders `[]`). Van een groepje alleen de gezichten op foto's in een album van zijn groep, die nog kenmerken hebben, zonder lid en zonder "geen lid". Een groepje dat ook gezichten op foto's van een andere groep heeft, toont hij alleen voor zijn deel, en zijn acties raken alleen dat deel.
5. **Toewijzen.** `assignCluster` en `markNotMember` lezen alleen de gezichten van dat groepje (een index op het groepje), met per gezicht de controle of zijn foto in de groep van de oprichter staat; niet alle gezichten van de groep (heraudit N4). De oprichter wijst zijn deel van een groepje in één keer toe aan een lid van zijn groep met toestemming. Dat telt als een beslissing van de oprichter met dat gezicht, per foto (A4.1: dus referenties). Een foto waar het lid zelf al over besliste, slaat hij over, net als een foto waar het lid al op een ander gezicht staat. Een groepje van N foto's plant **één** nieuwe beoordeling, niet N.
6. **"Geen lid" (besluit 10).** De oprichter markeert zijn deel van een groepje. De kenmerken gaan meteen weg; het kader blijft met de markering, en komt nooit meer in een groepje, ook niet na een nieuwe ronde (de markering gaat mee naar het gezicht op dezelfde plek, zoals een beslissing met de hand). Wijst iemand het gezicht later met de hand aan, dan gaat de markering weg.

**Een naam bij splitsen of samenvoegen.** Een groepje splitst of voegt nooit samen: een gezicht komt er één keer in en gaat er alleen uit (toegewezen, "geen lid", termijn voorbij, nieuwe ronde). Een toewijzing hangt aan een foto en een lid (en eventueel een plek), nooit aan een groepje. Toewijzen per groepje maakt gewone beslissingen per foto; daarna doet het groepje er niet meer toe.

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

Zes nieuwe tabellen. De velden die naar een andere tabel wijzen, liggen vast (WP10 en de migratie-tooling, A11); de rest is aan B.

| Tabel | Eén rij per | Verwijzingen | Verder |
|---|---|---|---|
| `faceConsents` | lid met toestemming | `userId` (verplicht) | sinds wanneer. Geen rij = geen toestemming |
| `faceScans` | foto die de service had | `photoId` (verplicht) | voor welke stand en welk model, gelukt of mislukt, aantal pogingen, of hij uitstaat bij een run |
| `faces` | gevonden gezicht | `photoId` (verplicht), `userId` (optioneel: het lid van dit gezicht) | plek, score, groepje (een ondoorzichtige sleutel, geen id), tot wanneer, de markering "geen lid", hoe toegewezen (automatisch, door het lid, door een oprichter). **Geen kenmerken** |
| `faceEmbeddings` | kenmerken van één gezicht | `faceId` (verplicht, naar `faces`) | de 128 getallen; de vectorindex staat hier. Alleen bij een lid met toestemming, of hooguit 30 dagen in een groepje |
| `photoPeople` | beslissing met de hand over (foto, lid) | `photoId`, `userId` (beide verplicht) | staat erop of niet, door het lid zelf of door een oprichter, wanneer, en eventueel de plek |
| `faceRuns` | run | geen | begin, laatste teken van leven, einde, aantallen |
| `groups` (bestaand, besluit 20) | | | nieuw veld `faceRecognition: v.optional(v.boolean())`; leeg is uit |

**Planning apart (heraudit fix-cyclus 2).** Wat er voor een lid gepland staat (de beoordeling die nog moet lopen en of die een ronde mag geven, de uitgestelde ronde), staat in een eigen tabel `faceJobs`, één rij per lid (`userId`, verplicht; een FK voor WP10). Niet op `faceConsents`: die rij lezen de toestemmingscheck, het indelen en de reads, dus elke planning zou live queries opnieuw laten draaien en botsende transacties geven. `faceConsents` verandert alleen bij aan- en uitzetten (en gaat weg als het wissen klaar is); `wiping` en het begin van het wissen worden geschreven bij het uitzetten. Account weg en toestemming uit ruimen de rij in `faceJobs` mee op.

Kenmerken staan apart (audit WP43a), zodat lezen voor de app, `clusters`, `status` en MON1 nooit kenmerken laadt. `clusters` leest alleen gezichten van foto's in de eigen groep (via een index of een bijgehouden groep op het gezicht), niet alle gezichten.

De markering "geen lid" staat op het gezicht en gaat bij een nieuwe ronde mee naar het gezicht op dezelfde plek. Op `faceScans` staat of de foto al eens een resultaat had (de eerste verwerking, A4).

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
  - niet al drie keer mislukt voor die stand (A13). Dat blijft zo na een nieuwe ronde en na terugdraaien naar die stand;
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
- **Wordt wel bewaard (`stored`):** de gezichten vervangen alle vorige gezichten van die foto. Daarna deelt Convex ze in (A4): eerst leden in de kring en beslissingen met de hand, dan, alleen bij de eerste verwerking, groepjes. Een gezicht zonder lid in een nieuwe ronde bewaart alleen zijn plek (en de markering "geen lid" als die op die plek stond).
- **Met `error`** telt het als een mislukte poging, en de foto komt terug.

**Verder:**
- Geen CORS: geen `OPTIONS`-route, geen `Access-Control-*`-headers.
- Een andere methode op deze paden geeft geen gegevens.
- Het geheim, de header en de body (dus ook kenmerken) komen niet in een log, antwoord of fout.

### A8. Functies voor de app

Publiek, in `convex/faces.ts`. Weigeringen zijn een ConvexError met een code.

**Toestemming:**
- `faces.myConsent()`: `boolean`.
- `faces.setConsent({ on: boolean })`: alleen voor de caller zelf; er is geen argument voor een ander lid. Uitzetten wist meteen (A10, U20).
- **Aanzetten terwijl het wissen nog loopt** (A-keuze 17): weigering `CONSENT_WIPING`. Er verandert niets; zodra het wissen klaar is, lukt het. Zo komt er van vóór het uitzetten niets terug: geen toewijzing, geen gezicht met zijn id, geen referentie. `myConsent` is in die tijd `false`.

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

**Groepjes, alleen voor de oprichter (besluit 9, 10; A4 Groepjes):**
- `faces.clusters({ groupId })`: `[{ clusterId: string, faces: [{ _id, photoId, box }] }]`. Per open groepje zijn deel (A4 Groepjes 4); een groepje zonder gezichten in zijn deel staat er niet in. Grootste groepje eerst.
- `faces.assignCluster({ groupId, clusterId, userId })`: zijn deel toewijzen (A4 Groepjes 5). Geeft `{ assigned: number }`.
- `faces.markNotMember({ groupId, clusterId })`: zijn deel markeren als "geen lid" (A4 Groepjes 6). Geeft `{ marked: number }`.

Weigeringen, zoals WP28 (`requireFounder`):
- Geen lid van de groep, of een onbekende groep: `NOT_MEMBER`.
- Wel lid, geen oprichter (ook een admin): `NOT_ALLOWED`.
- `assignCluster` aan een lid zonder toestemming of buiten de groep, of een onbekend lid: `NOT_MEMBER`.
- Een onbekend, verlopen of ander groepje (of een groepje zonder gezichten in zijn deel): `assigned` of `marked` is 0, geen weigering. Zo verraadt een sleutel niets.

**"Geen lid" met de hand weg:** wijst iemand een gemarkeerd gezicht met `faces.assign` (met `faceId`) toe, dan gaat de markering weg.

**De schakelaar per groep (besluit 20):**
- `groups.setFaceRecognition({ groupId, on: boolean })`: alleen de oprichter (`requireFounder`, WP28): geen lid of onbekende groep `NOT_MEMBER`, lid of admin `NOT_ALLOWED`. Twee keer hetzelfde doet niets extra.
- De groepsreads (`groups.getById`, `groups.getWithCover`, `groups.listMine`, en de groep in `albums.getWithGroup`) geven `faceRecognition: boolean`, altijd aanwezig, `false` als het veld leeg is.
- **Wat "uit" betekent voor de functies hierboven** (dezelfde uitkomst als voor "niets te zien"; niets verraadt of een andere groep het aan heeft):
  - `onPhoto`: toont gezichten en leden alleen als de foto in een album staat van een groep met de schakelaar aan waar de caller lid van is; anders `{ scanned: false, faces: [], people: [] }` (bij toegang; zonder toegang `NOT_MEMBER` zoals nu).
  - `photosOf`: alleen foto's in een album van een groep met de schakelaar aan waar de caller lid van is.
  - `assign`, `unassign`: het lid zelf alleen op een foto in een album van een groep met de schakelaar aan waar hij lid van is; een oprichter alleen als zijn eigen groep de schakelaar aan heeft. Anders `NOT_MEMBER`, net als zonder toegang.
  - `clusters`: `[]`; `assignCluster` en `markNotMember`: `{ assigned: 0 }` en `{ marked: 0 }`. De weigeringen voor wie geen oprichter is, blijven (`NOT_ALLOWED`, `NOT_MEMBER`).
  - `myConsent`, `setConsent` en `consentingMembers` blijven werken.

**Voor alle functies:**
- Een return-validator zonder `any` (WP23).
- Nergens kenmerken, score, tijden of `photoPeople`-details.
- Uitgelogd: in elk geval geen gegevens.

### A9. De testfunctie (dev)

Intern, dus alleen met `npx convex run` (Wouter, dashboard-rechten):
- `faces.status({})`: tellingen. Foto's, te verwerken, verwerkt, mislukt, gezichten, toegewezen, leden met toestemming, en de laatste run (begin, einde, aantallen).
- `faces.inspect({ userId })`: de foto's van dat lid. Per foto het id, de albums, `takenAt`, hoe toegewezen en de score.
- In `status` ook: het aantal open groepjes, gezichten met kenmerken zonder lid (en de oudste), en gezichten met "geen lid".

Geen van beide geeft kenmerken (invariant 12).

Voor de steekproef (gate-stap 1) een script in `scripts/`. Het schrijft *groot* van een paar foto's van dat lid, met het vak erop, naar een map die in `.gitignore` staat. Alleen op dev; het weigert met een prod-sleutel.

### A10. Cascades (nieuwe rijen in de cascade-matrix)

- **P12** (foto weg, elke route via `internalRemovePhoto`): `faces`, `faceScans` en `photoPeople` van die foto gaan mee, in dezelfde transactie. Daarna wijst niets meer naar de foto.
- **P8 erbij** (draaien of spiegelen): de foto moet opnieuw verwerkt worden, want de stand verandert. Beslissingen met de hand blijven. De oude gezichten blijven zichtbaar tot het nieuwe resultaat er is; hun plek is in ruwe pixels, dus die klopt nog. Terugdraaien naar de verwerkte stand haalt alleen de reden "gedraaid" weg: staat de foto om een andere reden nog open (een nieuwe ronde), dan blijft hij open.
- **U20** (account weg, WP29): zijn toestemming, zijn beslissingen (ook die een oprichter over hem nam), en de koppeling en kenmerken van zijn gezichten. Zijn gezichten op andermans foto's blijven als plek zonder lid en zonder kenmerken. Beslissingen die hij als oprichter over anderen nam, blijven: er staat geen verwijzing naar hem in.
- **FC1** (nieuw, toestemming uit): als U20, maar het account blijft. Meteen onzichtbaar. Weg in dezelfde transactie, of in stappen die direct gepland worden; tot die klaar zijn, weigert `setConsent({ on: true })` (A8). Zet hij later weer aan, dan begint hij zonder referenties. Zijn vroegere gezichten komen niet in een groepje (geen eerste verwerking).
- **FC2** (nieuw, cron elk uur `"faces forget"` → `internal.faces.forgetExpired`): wist de kenmerken van elk gezicht zonder lid waarvan de 30 dagen voorbij zijn; het kader blijft, zonder groepje. Ruimt ook runs ouder dan 14 dagen op. Een gezicht met een met de hand gegeven lid raakt hij niet. (Het vangnet van besluit 20 zit niet meer hier; zie FG3.)
- **FG1** (nieuw, besluit 20, schakelaar uit of groep weg): automatische toewijzingen en groepjes op foto's van die groep tellen meteen niet meer, en hun kenmerken gaan weg, behalve als de foto nog in een album staat van een andere groep met de schakelaar aan waar die toewijzing of dat groepje geldt. Beslissingen met de hand blijven, met de kenmerken van hun gezicht; ze tellen niet zolang de foto in geen groep met de schakelaar aan staat, en weer zodra dat zo is. In dezelfde transactie, of in stappen die direct gepland worden (zoals FC1).
- **FG3** (nieuw, vangnet van besluit 20; fix-cyclus 6): cron **dagelijks** 04:15 UTC `"faces switch sweep"` → `internal.faces.sweepSwitchedOff`, net vóór MON1 (04:30). Wist de kenmerken van automatisch toegewezen gezichten en gezichten in een groepje op foto's die in geen album staan van een groep met de schakelaar aan (FG1 bleef hangen, of data van vóór de schakelaar); automatische toewijzingen daar vervallen. Beslissingen met de hand niet.
  - **Leest alleen wat uit staat:** de foto's van groepen met de schakelaar uit (`albumPhotos.by_group` → `faces.by_photo`) en de foto's in geen groep (via `faceScans`, alleen foto's zonder publicatie lezen hun gezichten). Een groep met de schakelaar aan leest en raakt hij niet, hoeveel gezichten daar ook zijn.
  - **Geen blinde vlek:** per aanroep hooguit `SWEEP_BATCH` gezichten (geëxporteerd uit `convex/faces.ts`, hooguit 4000); is er meer, dan plant hij zichzelf opnieuw met een cursor tot alles gezien is.
- **FG2** (nieuw, schakelaar aan): de foto's van de groep worden opnieuw beoordeeld in Convex; foto's die de service nooit had, staan open voor de eerste verwerking (met groepjes, A4); foto's met gezichten zonder kenmerken krijgen een ronde, met de poort van besluit 15 (hooguit één per 24 uur, samen met de rest).
- **Ontdubbelen van FG2:** N keer uit en aan binnen 24 uur geeft per groep hooguit één uitgestelde `switchedOn` (zoals heraudit N1 voor leden).
- **Bestaande data (dev, en prod als daar al iets staat).** Na de deploy staat elke groep uit (veld leeg). Er is geen migratie: het vangnet (FG3) wist bij zijn eerste dagelijkse ronde de kenmerken van automatische toewijzingen en groepjes; de plekken en de beslissingen met de hand (op dev o.a. 65 toewijzingen) blijven, en tellen weer zodra de oprichter de schakelaar aanzet. Daarna FG2. **Runbook (A17):** direct na de eerste deploy met besluit 20 op een deployment met bestaande data, vóór 04:15 UTC (het eerste vangnet): eerst de schakelaar aan in elke groep waarvan de groepjes moeten blijven. Zet je hem later aan, dan zijn de groepjes weg en geeft het aanzetten een volledige ronde (A14). Staan er kenmerken bij een groep die uit staat op het moment van MON1, dan komt er één keer een mail met de regel van A11; dat is na deze deploy verwacht.
- **Kring (A4.4):** een foto in een album van een nieuwe groep, langs elk pad dat een publicatie maakt (`albums.addPhoto`; `placeInAlbum` bij een herhaalde upload of een herhaald filmpje; een nieuwe upload in een album krijgt de groep bij zijn eerste verwerking), of een nieuw lid in een groep (uitnodiging aanvaard) zet een nieuwe beoordeling in Convex in gang voor die groep. Geen ronde langs de service (besluit 15).
- **Bewust niets:**
  - een lid gaat uit een groep (M), een groep gaat weg (G), een foto gaat uit een album (AP): de beslissingen met de hand blijven. Een automatische toewijzing telt dan niet meer als de foto niet meer in een groep van het lid staat (A4.3). Wie wat ziet, volgt uit de toegang van dat moment (A8);
  - vertrekt een lid uit de enige groep met die foto, dan ziet hij de foto niet meer en kan hij zichzelf er niet meer afhalen. Toestemming uitzetten wist wel alles.

### A11. Bewaking (MON1, WP10)

Alleen als `FACES_SECRET` op de deployment staat:
- **Geen geslaagde run in 48 uur** (ook: nog nooit): één regel met `gezichtsherkenning` en het tijdstip van de laatste geslaagde run. Een run is geslaagd als hij zich afmeldde, en niet elke aangeboden foto erin mislukte, en hij iets claimde als er bij het begin werk openstond (besluit 17). Een run die loopt, telt niet: een run openhouden met alleen `claim` onderdrukt de melding dus niet. Dit dekt "draait niet" en "elke run mislukt" (invariant 20).
- **Per foto die drie keer mislukte** voor zijn huidige stand: een regel met het foto-id en `gezichten mislukt`. Hij verdwijnt als de foto weg is, gedraaid is, of alsnog lukt.

- **Wissen blijft hangen (heraudit N3):** een toestemming die langer dan een uur op "wissen" staat, geeft een regel met `toestemming` en `wissen` en het lid-id. Het lid kan dan niet aanzetten (A-keuze 17).

- **Schakelaar uit, kenmerken nog niet weg:** een gezicht met kenmerken, automatisch toegewezen of in een groepje, waarvan de foto al meer dan twee uur in geen groep met de schakelaar aan staat: één regel met `gezichtskenmerken` en `schakelaar` (FG3 loopt niet of FG1 bleef hangen). MON1 leest daarvoor, net als FG3, alleen de foto's van groepen met de schakelaar uit en de foto's in geen groep, zonder grens die lager ligt dan wat er is; zo is er geen blinde vlek als er veel gezichten in groepen met de schakelaar aan staan.

Altijd, ook zonder geheim:
- **Kenmerken te lang bewaard:** één regel met `gezichtskenmerken` en het aantal, als er een gezicht zonder lid is met kenmerken van meer dan 31 dagen oud (de cron van FC2 loopt niet). Besluit 9 is dan geschonden; dat mag niet stil blijven.
- **FK's in `MONITORED_FKS`:** `faceConsents.userId`, `faceScans.photoId`, `faces.photoId`, `faces.userId` (optioneel), `photoPeople.photoId`, `photoPeople.userId` en `faceEmbeddings.faceId`. De import vult deze tabellen niet (`NOT_LOADED_BY_IMPORT`). Een reset op dev leegt ze; daarna doet de service de backfill opnieuw, en zijn beslissingen met de hand weg.

### A12. De service (de image)

- **Omgeving.** Precies twee variabelen: `CONVEX_SITE_URL` (moet met `https://` beginnen) en `FACES_SECRET` (minstens 32 tekens).
  - Ontbreekt er een of klopt hij niet, dan stopt het proces meteen met een niet-nul exitcode en een melding die de naam noemt, nooit de waarde.
  - Geen standaardwaarde (invariant 4).
- **Een run:**
  - begint een run; bij 409 stopt hij met exitcode 0 (er loopt al een);
  - haalt foto's op tot er niets meer is, met per foto het beeld en een resultaat;
  - meldt zich af.
- **Een fout bij één foto** wordt een resultaat van precies `{ runId, photoId, error }`, en de run gaat door en meldt zich af. Dat zijn: een time-out of netwerkfout op `/faces/image`, een status anders dan 200 daar, een beeld dat niet te openen is (ook een `cv2.error`), een fout van de detector, en een 400 of 413 op het resultaat zelf (dan stuurt de service voor die foto alsnog het fout-resultaat). Alleen een fout op `/faces/runs`, `/faces/claim` of `/faces/finish` stopt de run (exitcode niet 0), en een netwerkfout (geen antwoord) op `/faces/result` ook: dan is niet zeker wat Convex heeft (heraudit deel b R1).
- **Wat de service stuurt** (audit deel b, S1): hooguit 100 gezichten per foto (die met de hoogste score), en elk kenmerk afgerond op float32 (de kortste notatie die dezelfde float32 geeft). Gemeten: 100 gezichten met kenmerken als float64 zijn ±290 KB, boven de grens; afgerond ±180 KB.
- **Openen** met `IMREAD_IGNORE_ORIENTATION`: de stand komt alleen uit `claim`, nooit uit een EXIF-tag in het bestand.
- **Exitcode:** niet-nul als de run niet kon beginnen (403, netwerk) of halverwege stopte.
- **Netwerk.** Alleen het Convex-adres (invariant 5). Elke aanroep heeft een time-out. Een redirect wordt niet gevolgd: het antwoord met 3xx is het antwoord.
- **Logs:** per run het aantal foto's, gezichten en fouten. Nooit het geheim, een kenmerk of een plek.
- **Testbare grens** (pytest; de tests draaien bij elke build van de image, en een rode test breekt de build):
  - de omgeving;
  - de stand: rechtop zetten en een plek terugrekenen naar de ruwe pixels, alle acht standen, tegen een eigen orakel;
  - herkenning op drie foto's uit het publieke domein in `services/faces/tests/fixtures/`. Twee portretten (Obama en Biden, Official White House Photo) en een foto van hen samen. Elk portret hoort bij precies één gezicht van de foto samen, en de twee personen niet bij elkaar. Bron en licentie staan in de README daar. Geen foto's van leden;
  - een liggend beeld met stand 6 of 8 geeft hetzelfde gezicht, met de plek in ruwe pixels.

### A13. Termijnen en getallen (A-keuzes)

| Wat | Waarde | Waarom |
|---|---|---|
| Ronde over oude foto's | hooguit één per 24 uur, voor alle leden samen | besluit 15 |
| Interval van de LaunchAgent | 15 minuten | een nieuwe foto is binnen het kwartier herkend; leeg kost een run 3 aanroepen (±9.000 per maand) |
| Een run telt als gestopt na | 10 minuten zonder teken van leven | ruim boven één foto (±1–3 s), kort genoeg dat een vastgelopen run een volgende niet lang ophoudt |
| Pogingen per foto en stand | 3 | daarna niet meer aangeboden en gemeld (A11) |
| Geen geslaagde run | 48 uur | invariant 20 |
| Runs bewaren | 14 dagen | genoeg voor de controle en voor uitzoeken |
| `limit` van `claim` | standaard 10, hooguit 50 | |
| Gezichten per foto | hooguit 100 | een clubfoto heeft er minder; een grens houdt een resultaat klein |
| Body | hooguit 256 KiB | 100 gezichten × 128 getallen, afgerond op float32, is gemeten ±180 KB (in het slechtste geval, 15 tekens per getal, ±205 KB); als float64 ±290 KB, dus de service rondt af (A12) |
| Drempel | cosinus ≥ 0,363 | de drempel van OpenCV voor SFace; bijstellen na de steekproef in de gate |
| Overlap van een plek met de hand | minstens 0,5 (doorsnede gedeeld door vereniging) | |
| Referenties per lid | de nieuwste 50 | houdt het vergelijken klein, ook bij elke nieuwe foto |
| Vanaf wanneer een nieuwe referentie moet lijken | 3 referenties | bij de eerste paar is er nog niets om mee te vergelijken; daarna houdt het een verkeerd aangewezen gezicht buiten |
| Hoeveel hij moet lijken | cosinus ≥ 0,363 met minstens één bestaande referentie | dezelfde drempel als het herkennen |
| Kenmerken van een gezicht zonder lid | hooguit 30 dagen na de eerste verwerking | besluit 9 |
| Cron die ze wist (FC2) | elk uur | zo is "hooguit 30 dagen" ook echt hooguit 30 dagen plus een uur |
| Melding "te lang bewaard" (A11) | ouder dan 31 dagen | een dag marge boven de cron |
| Vangnet van besluit 20 (FG3) | dagelijks 04:15 UTC, `SWEEP_BATCH` ≤ 4000 per aanroep, daarna opnieuw gepland | FG1 werkt direct; het vangnet is alleen voor wat bleef hangen, dus elk uur is onnodig |

### A14. Backfill: aantal en duur (pre-flight)

- **Dev:** 1063 foto's, alle met formaten (geteld 2026-11-26 met `photos:formatStatus`, alleen lezen).
- **Prod:** 1511 foto's op T0 (2026-11-19, migratie-status), plus wat er sindsdien bij kwam. Niet geteld: geen prod-aanroepen.
- **Per foto:** ±0,15 s rekenen (A1.8). Daarbij drie verzoeken naar Dublin (beeld van ±0,3 MB, resultaat, claim per 10). Geschat 0,5–1,5 s. Samen ongeveer 1 s per foto, op één kern, één foto tegelijk.
- **Duur:** dev 10–30 minuten, prod 15–45 minuten. In het slechtste geval het dubbele. Eén run doet alles, want hij stopt pas als er niets meer is. Breekt hij af, dan gaat de volgende verder.
- **Kosten:** dataverkeer ±0,5 GB per volledige ronde (±€0,20). Function calls ±5.000 per ronde. Opslag ±1,2 KB per gezicht met kenmerken.
- **Eerste keer de schakelaar aan (besluit 20)** in een groep met al verwerkte foto's: een volledige ronde over die foto's, met de poort van besluit 15. Prod (de foto's van Blob): ±1500 foto's, ±0,5 GB, ±€0,20 en 15–45 minuten; dev ±1063 foto's, hetzelfde bedrag.
- **Na de backfill (besluit 15):** nieuwe foto's één keer; een ronde over oude foto's alleen na een toewijzing met de hand, hooguit één per dag (in het slechtste geval 30 per maand, ±€6; in de praktijk een paar na een evenement). Een lege run kost 3 aanroepen en geen beeld.
- **Op prod pas na de gate**, via de normale release. Daarvoor eerst `FACES_SECRET` op prod en de LaunchAgent met de prod-waarden.

### A15. Gezichten zonder toewijzing (besloten: optie B)

Wouter koos optie B (besluit 9–11): kenmerken van een gezicht zonder lid blijven hooguit 30 dagen, in groepjes, alleen na de eerste verwerking van de foto. De werking staat in A4 (Groepjes), A8 en A10 (FC2).

Wat blijft staan uit de afweging:
- Een plek is geen biometrisch gegeven; kenmerken wel (AVG art. 9). Niet-leden kunnen geen uitdrukkelijke toestemming geven. Optie B leunt voor die 30 dagen op de uitzondering voor huishoudelijk gebruik (art. 2 lid 2 c), en die is voor een app met 19 leden niet zeker. Dat risico is met het besluit aanvaard.
- Een nieuwe ronde begint geen nieuwe termijn (besluit 11). Zo is 30 dagen na de eerste verwerking echt het maximum per gezicht.
- Een groepje kan twee personen bevatten. Toewijzen per groepje vraagt dan nalopen; een fout is per foto te herstellen (A8).

### A16. Toegangsdefinitie (work-package-specs §Toegangsdefinities)

Beschermd:
- de toewijzing "lid X staat op foto P";
- de kenmerken.

Toestemmingslijst:
- **Lezen.** De caller heeft toegang tot P (WP23). En X is de caller zelf, of een lid met wie hij nu een groep deelt, met toestemming.
- **Schrijven.** Zie A8.
- **Kenmerken.** Niemand: ze verlaten de backend niet.
- **Groepjes.** Alleen de oprichter van een groep, en alleen de gezichten op foto's in een album van die groep.

**Waar ids zichtbaar worden.**
- `faces.onPhoto` geeft gezicht-id's en lid-id's.
- `faces.photosOf` geeft foto-id's.
- `faces.consentingMembers` geeft lid-id's.
- `faces.clusters` geeft gezicht-id's, foto-id's en groepjes, alleen aan de oprichter en alleen voor foto's in zijn groep.
- De routes van A7 geven foto-id's alleen aan de service.

**Publieke paden.**
- Met een `photoId`: `onPhoto`, `assign`, `unassign`.
- Met een `userId`: `photosOf`, `assign`, `unassign`.
- Met een `faceId`: `assign`.
- Met een `groupId`: `consentingMembers`, `clusters`, `assignCluster`, `markNotMember`.
- Met een `clusterId` (geen id, een ondoorzichtige sleutel): `assignCluster`, `markNotMember`. Alleen de oprichter, en alleen zijn deel.
- Toestemming schrijven: alleen `setConsent`, voor de caller.
- Geen publieke action in `faces`.

**Waar de toegang op leunt:** lidmaatschap, publicaties (`albumPhotos`), `faceConsents` en `groups.faceRecognition` (besluit 20). Alleen het lid zelf schrijft `faceConsents`; alleen de oprichter schrijft `faceRecognition`, en alleen via `groups.setFaceRecognition`. Geen ander publiek pad wijzigt het veld (`groups.update` niet).

**Inventaristest:** `tests/faces/inventory.test.ts`, en `tests/readWhitelist/inventory.test.ts` kent de vijf queries.

### A17. Wat B bouwt (namen; het hoe is aan B)

**Backend:**
- schema: de vijf tabellen van A6, met indexen naar keuze. Geen `v.any()`.
- `convex/faces.ts`:
  - de publieke functies van A8;
  - de interne functies van A9;
  - de interne mutations achter de routes;
  - het indelen en de groepjes (A4);
  - `forgetExpired` (FC2), met de cron `"faces forget"` elk uur in `convex/crons.ts`.
- `convex/http.ts`: de vijf routes van A7. Het geheim vergeleken met `lib/constantTime.ts`.
- Besluit 20: het veld `groups.faceRecognition`, `groups.setFaceRecognition`, het veld in de groepsvorm (`lib/shapes.ts`), FG1 en FG2, het vangnet in FC2, en de regel in MON1.
- `internalRemovePhoto` (P12), `photos.rotate` (P8), `accountDeletion` (U20), de kring bij `albums.addPhoto` en een nieuw lid (A10), `MONITORED_FKS` en `collectDriftLines` (A11).

**Service, in `services/faces/`:**
- `Containerfile`, met de modellen op hash (A2);
- het Python-pakket `faces_service` (in `services/faces/faces_service/`, te starten met `python -m faces_service` vanuit `services/faces/`). De tests gebruiken:
  - `config.load_config(env) -> Config` (met `site_url` en `secret`), en `config.ConfigError`;
  - `orientation.upright(pixels, orientation)`: de ruwe pixels rechtop; een stand buiten 1–8 geeft `ValueError`;
  - `orientation.box_to_raw(box, orientation)`: een plek (`dict` met `x`, `y`, `w`, `h`) van rechtop naar ruw;
  - `detect.Detector(models_dir).faces(raw_pixels, orientation)`: per gezicht `box` (ruw, A6), `score` en `embedding` (128 getallen);
  - `run.run_once(config, detector, send) -> int`: één run (A12), met `send(method, url, headers, body) -> (status, body)` als enige weg naar buiten (`body` bytes of `None`). Een foto die niet lukt, wordt een resultaat van precies `{ runId, photoId, error }`;
- een script dat de modellen lokaal ophaalt (op hash), in een map die niet in git staat; de tests vinden hem via `FACES_MODELS_DIR`;
- pytest (A12), met de drie testfoto's in `services/faces/tests/fixtures/` (bron en licentie in de README daar);
- het launchd-script en een voorbeeld-plist.

- `faces.sample` (A9) geeft geen storage-link (besluit 17): de bytes van *groot* komen via een interne action die ze zelf leest, of op een andere manier zonder blijvende link. In het antwoord staat geen URL. Hooguit 10 foto's per aanroep (heraudit deel b R3).
- De HTTP-functie van de service is `faces_service.__main__._send(method, url, headers, body)`; die volgt geen redirects.

- Het voorbeeld van de plist (`services/faces/launchd/`) wijst naar het vaste pad van A3, niet naar `~/Code/` (R2).
- Het runbook zegt bij de eerste deploy met besluit 20: de schakelaar aan in elke groep waarvan de groepjes moeten blijven, vóór 04:15 UTC; de eenmalige MON1-mail; en de kosten van de eerste volledige ronde (A10 "Bestaande data", A14).
- Het runbook zegt bij gate-stap 1: gezichten die vóór deze deploy met de hand zijn aangewezen, tellen niet als voorbeeld (zonder oordeel van A4.1); wijs ze na de deploy opnieuw aan als ze moeten meetellen (R4).

**Docs** (het runbook en het steekproef-script van A9 horen bij deel b, met de service):
- `docs/runbooks/gezichtsherkenning.md`:
  - installeren op de Macserver;
  - geheim maken en roteren;
  - de backfill;
  - stoppen;
  - verhuizen naar laptop, AWS of Cloudflare.
- Een sectie in `external-services.md`: `FACES_SECRET` (64 hex-tekens, per deployment een eigen waarde) en de geteste versie van Apple `container`.
- De rijen P12, P8, U20, FC1, FC2 in `cascade-matrix.md`.

### A18. Waar de RED tests staan

- `tests/faces/_faces.ts`: de opzet en een nep-service. Die speelt per foto vaste gezichten af en draait run na run, tot er niets meer te doen is.
- `tests/faces/http.test.ts`: A7, het geheim (één weigering, ook vóór de body), geen lek, geen CORS.
- `tests/faces/work.test.ts`: A7, wat de service krijgt. De backfill, alleen te verwerken foto's, het beeld is *groot*, filmpjes en foto's zonder formaten niet, een nieuwe foto na een uitval.
- `tests/faces/runs.test.ts`: A7, één run tegelijk en een vastgelopen run.
- `tests/faces/results.test.ts`: A7, de vorm, een foto die weg of gedraaid is, mislukte pogingen.
- `tests/faces/consent.test.ts`: A8, invariant 13 en FC1.
- `tests/faces/assign.test.ts`: A4, A8, besluit 7 en 8: wie mag wat, het laatste woord, een correctie die een run overleeft.
- `tests/faces/recognize.test.ts`: A4, automatisch toewijzen, en de kring (besluit 13).
- `tests/faces/clusters.test.ts`: A4 Groepjes, A8: groepjes alleen voor de oprichter en zijn deel, toewijzen per groepje, "geen lid" (besluit 10).
- `tests/faces/retention.test.ts`: besluit 9 en 11, FC2: kenmerken hooguit 30 dagen, alleen de eerste verwerking, geen nieuwe termijn bij een nieuwe ronde, toewijzen na de termijn, de cron en de melding in MON1.
- Fix-cyclus 1 (audit WP43a):
  - `tests/faces/kring.test.ts`: elk pad dat een publicatie maakt (A4.4, A10 Kring);
  - `tests/faces/rounds.test.ts`: besluit 15 (geen ronde zonder toewijzing met de hand, hooguit één per 24 uur, één beoordeling per groepje), P8 terugdraaien;
  - `tests/faces/consentWipe.test.ts`: A-keuze 17;
- Fix-cyclus 6: `tests/faces/sweep.test.ts` (FG3: dagelijks, alleen wat uit staat, geen blinde vlek, ook in MON1; ontdubbelen van `switchedOn`); `tests/faces/groupSwitch.test.ts` aangepast (het vangnet zit niet meer in FC2).
- Fix-cyclus 5 (besluit 20): `tests/faces/groupSwitch.test.ts`; de opzet (`seedWorld`) zet de schakelaar aan in beide groepen via `groups.setFaceRecognition`, dus elke test in `tests/faces/` is rood tot die mutation er is. Aangepast: `work.test.ts` en `clusters.test.ts` (een foto in geen album gaat niet meer door de service), `tests/readWhitelist/_world.ts` (de groepsvorm heeft `faceRecognition`) en `tests/groups/beheerInventory.test.ts` (`groups:setFaceRecognition`).
- Fix-cyclus 4: `tests/faces/claims.test.ts` (besluit 18, N3, N4, N6, R3) en `tests/faces/launchd.test.ts` (R2); `tests/faces/references.test.ts` aangepast aan besluit 18.
- Fix-cyclus 3 (red-team en audit deel b): `tests/faces/references.test.ts` (besluit 16), `tests/faces/fixCycle3.test.ts` (besluit 17, bodygrens), `services/faces/tests/test_run_errors.py` (A12);
  - `tests/faces/embeddings.test.ts`: kenmerken in `faceEmbeddings`, met cascades;
  - `tests/faces/results.test.ts`: drie keer mislukt blijft uit, ook na een nieuwe ronde en terugdraaien;
  - `services/faces/tests/test_run.py`: `run_once`, met het fout-resultaat.
- Heraudit fix-cyclus 2: `tests/faces/rounds.test.ts` (N1 met tussendoor laten lopen, een ronde die niet verloren gaat) en `tests/faces/jobs.test.ts` (planning in `faceJobs`, `faceConsents` blijft gelijk); `tests/migration/fkOracle.ts` kent `faceJobs.userId`.
- Heraudit (mini-cyclus): `tests/faces/rounds.test.ts` (N1, N2), `tests/faces/monitoring.test.ts` (N3), `tests/faces/embeddings.test.ts` (N4: index op het groepje).
- `tests/faces/reads.test.ts`: A8, A16, invariant 14.
- `tests/faces/cascade.test.ts`: A10.
- `tests/faces/monitoring.test.ts`: A11.
- `tests/faces/inventory.test.ts`: A16 en de interne testfunctie zonder kenmerken.
- Aangepast: `tests/readWhitelist/inventory.test.ts` (vijf queries) en `tests/migration/fkOracle.ts` (zes FK's, vier tabellen). Daardoor zijn ook `tests/readWhitelist/inventory.test.ts`, `tests/migration/sharedLists.test.ts` en `tests/migration/migrationFunctions.test.ts` rood, tot B ze toevoegt.
- `services/faces/tests/`: pytest voor A12 (`test_config.py`, `test_orientation.py`, `test_recognize.py`), met de drie testfoto's.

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
10. Kenmerken van een gezicht zonder lid bestaan hooguit 30 dagen na de eerste verwerking van zijn foto, en nooit na een nieuwe ronde of na "geen lid".
11. Automatisch staat een lid alleen op een foto in een groep waar hij nu lid van is.
12. Een groepje splitst of voegt nooit samen; de oprichter ziet en raakt alleen zijn deel.

### A-keuzes

1. YuNet + SFace (A2).
2. Apple `container` met een LaunchAgent, en Colima als terugval (A3).
3. Indelen in Convex, tegen referenties met de hand (A4).
4. *Groot* met de stand uit de DB (A5).
5. De getallen van A13.
6. ~~Alle leden met toestemming zijn kandidaat~~: omgedraaid door besluit 13. Een automatische toewijzing telt alleen zolang de foto in een groep van het lid staat (A4.3).
7. Een oprichter kan een beslissing van het lid zelf niet wijzigen, in beide richtingen (`MEMBER_DECIDED`). Besluit 8 noemt alleen weghalen. Het "laatste woord" lees ik ook voor "ik sta hierop".
8. Tussen twee oprichters geldt de laatste beslissing.
9. Uit een groep gaan, een groep weg of uit een album halen wist geen beslissing met de hand (A10); een automatische toewijzing telt dan niet meer als de foto niet meer in een groep van het lid staat (besluit 13).
10. De controle in MON1 alleen met `FACES_SECRET` op de deployment (A1.7).
11. `photosOf` geeft `[]` voor elk lid dat de caller niet mag zien, zonder toestemming of onbekend. Geen weigering, zodat er geen verschil te zien is.
12. Een groepje is open zolang een gezicht erin kenmerken heeft. Een nieuw gezicht gaat naar het groepje met het meest gelijkende gezicht boven de drempel (A4 Groepjes 1).
13. Een nieuwe ronde (ook draaien binnen de 30 dagen) haalt een gezicht zonder lid uit zijn groepje; alleen "geen lid" en beslissingen met de hand gaan mee naar dezelfde plek. Dat volgt besluit 11 letterlijk ("alleen bij de eerste verwerking").
14. Toewijzen per groepje slaat een foto over waar het lid zelf al over besliste, of waar het lid al op een ander gezicht staat; dat is geen weigering.
15. Een onbekend of verlopen groepje geeft 0, geen weigering (A8).
16. FC2 draait elk uur; MON1 meldt kenmerken zonder lid die ouder zijn dan 31 dagen, ook zonder `FACES_SECRET`.
17. Toestemming aanzetten terwijl het wissen van FC1 nog loopt: weigeren (`CONSENT_WIPING`), niet het wissen in de tijd begrenzen. Wissen in stappen blijft nodig bij veel rijen; een weigering is eenvoudig te testen en laat geen half gewist lid achter. Het wissen duurt hooguit enkele seconden.
18. Kenmerken van een automatisch toegewezen gezicht dat buiten de kring van zijn lid valt (het lid uit de groep, de foto uit het album, de groep weg) gaan weg, zoals bij een gezicht dat zijn lid verliest (besluit 17).
19. Een claim op een gezicht van een ander lid geeft `MEMBER_DECIDED`, ook als de caller dat andere lid niet mag zien (dan ziet hij het gezicht zonder lid). Dat verraadt alleen "dit gezicht is van iemand", wat besluit 19 voor de oprichter al accepteert.
20. Besluit 20: de schakelaar is `groups.faceRecognition` (leeg is uit), gezet met `groups.setFaceRecognition`. Bestaande data krijgt geen migratie: het vangnet in FC2 wist binnen het uur wat niet meer mag, de beslissingen met de hand blijven slapend tot de schakelaar aan gaat (A10).
21. Met de schakelaar uit toont `onPhoto` gezichten alleen als de foto in een groep met de schakelaar aan staat waar de caller zelf lid van is. Anders zou een lid van groep H op een gedeelde foto zien dat een andere groep het aan heeft.

### Vragen voor Wouter (vóór B)

Geen. Open vraag 1 en A-keuze 6 en 7 zijn beslist (besluit 9–13).
