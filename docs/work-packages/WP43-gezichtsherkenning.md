# WP43: Gezichtsherkenning (service)

> Draft van regie, 2026-11-26. A vult onderaan aan.

## Productdoel

Alle foto's krijgen automatisch een indeling op gezicht. Daarna is met een naam (bv. "Kleiterp") op te vragen in welke foto's die persoon staat. Wie geen toestemming geeft, wordt niet herkend.

Dit WP levert de service en de backend. De schermen (koppelen door de oprichter, toestemming en correctie door het lid, filteren) komen in een volgend WP. Tot dan is het resultaat te zien op dev, met een testfunctie.

## Besluiten (Wouter, 2026-11-25/26)

1. Open source, geen betaalde dienst. Ook geen Cloudflare Containers: dat kost €4,50 per maand.
2. De service draait op de Macserver. Valt die uit, dan blijft de app werken. Alleen nieuwe foto's worden dan (nog) niet herkend.
3. De service start na een herstart van de server vanzelf weer.
4. De service is portable: verhuizen naar een laptop, AWS of Cloudflare kost hooguit een middag. Er gaan geen gegevens mee.
5. Alleen leden van de app die toestemming gaven, worden herkend. Niet-leden worden nooit herkend.
6. De oprichter van een groep koppelt een groep gezichten aan een lid van die groep. Een naam is altijd een lid, nooit vrije tekst.
7. Dat lid ziet de koppeling en beslist zelf: toestemming geven of weigeren. Pas na toestemming is het lid in het filter te vinden.
8. Een lid met toestemming corrigeert zelf per foto: "ik sta op deze foto" of "ik sta niet op deze foto". De oprichter kan de indeling ook corrigeren. Over zichzelf heeft het lid het laatste woord. Een correctie blijft staan; een volgende run zet hem niet terug.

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
13. Toestemming is per lid en staat standaard uit. Een koppeling zonder toestemming ziet alleen de oprichter en het lid zelf. Weigert het lid, of reageert het niet binnen een vaste termijn (A stelt die voor), dan verdwijnen de koppeling en de gezichtskenmerken. Trekt een lid de toestemming later in, dan verdwijnen zijn gekoppelde gezichtskenmerken en zijn koppelingen meteen.
14. Een filter op een naam geeft alleen foto's waar de vrager nu toegang toe heeft (dezelfde regel als de albums). Een naam of een gezicht verraadt niets over een groep waar de vrager geen lid van is.
15. Koppelen kan alleen de oprichter van de groep, en alleen aan een lid van die groep. Toestemming geven en "ik sta (niet) op deze foto" kan alleen het lid zelf. Elke andere vrager krijgt een weigering die niets verraadt.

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

1. **Gezichten zonder koppeling.** Om een gezicht in te delen, moet de service het eerst verwerken, ook als het van een niet-lid is. A werkt uit wat er bewaard mag worden van een groep gezichten die (nog) niet gekoppeld is, en hoe lang. Bijvoorbeeld: alleen tot de oprichter een keuze maakt, en hooguit een vaste termijn. Wouter kiest.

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

- Tests: de HTTP-routes (geheim, weigeringen, alleen te verwerken foto's), de cascades (foto weg, gedraaid, account weg, toestemming ingetrokken), resultaat voor een verwijderde foto, toegangsregel van het filter, koppelen alleen door de oprichter, toestemming en correctie alleen door het lid zelf, het laatste woord van het lid, een koppeling die verloopt zonder toestemming, een correctie die een volgende run overleeft, de melding in WP10.
- Service: een test op een paar vaste testfoto's (geen foto's van leden in de repo) dat dezelfde persoon in dezelfde groep valt.
- Empirische gate op dev, door Wouter:
  1. Backfill op dev; met de testfunctie de foto's van één persoon opvragen en steekproefsgewijs nalopen.
  2. Herstart de Macserver. Na inloggen draait de volgende run vanzelf en verwerkt een foto die tijdens de uitval is geüpload.
  3. Draai dezelfde image één keer op de laptop tegen dev, met alleen de omgevingsvariabelen. Die run gaat verder waar de server stopte.
  4. Zet de service twee dagen uit (of zet de klok van de controle vooruit): de webmaster krijgt de melding.

---

## Spec-criticus aanvullingen (A vult in)

(Leeg in draft.)
