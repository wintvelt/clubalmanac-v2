# WP60: Pushberichten in de app

> Draft van regie, 2027-01-01. Bouwt op [WP59](./WP59-pushberichten.md) (backend, in main). Het contract en de regels voor de app staan daar in §A2, §A3 en §A11. Alleen `app/` en docs; geen `convex/`. A vult onderaan aan.

## Productdoel

De oprichter van een groep stuurt vanuit de app een kort bericht naar de leden. Een lid zet meldingen aan met één tik, krijgt het bericht op zijn telefoon, en komt met een tik op de melding meteen bij de film, het album of het evenement.

Ontwerp: acht schermen, goedgekeurd door Wouter op 2027-01-01. Plaatje: `/Users/macserver/Code/clubalmanac-v2/builds/push-schermen.png`, bron: `push-mockup.html` in dezelfde map (niet in git: er zit clubbeeld in).

## Besluiten (Wouter, 2027-01-01)

1. Een eenmalige pop-up op Home vraagt of je meldingen wilt. "Aanzetten" zet ze meteen aan, zonder omweg langs Instellingen. Later kan het met een schakelaar in Instellingen.
2. De oprichter staat in Leden apart bovenaan, met de gele sleutel. Daaronder Admins en Leden, zoals nu.
3. Meesturen kan alleen de omslag van de gekozen film, trailer of het gekozen album; niet bij een evenement of de groep.
4. Een evenement is een afrekening in de tab Geld.
5. In Instellingen komt een knop die de meldingen op je andere telefoons stopt en die toestellen uitlogt, ook een iPad of de webapp. De app zegt dat vooraf.
6. Geen uitlegtekst op de schermen.

## Schermen

1. **Leden**: bovenaan "Bericht sturen" met de sleutel, alleen voor de oprichter, boven "Gezichten indelen". Dan het aantal leden, **Oprichter**, **Admins**, **Leden**. Elke kop alleen als er iemand onder staat.
2. **Bericht sturen**: titel, bericht, "Tik opent", "Foto meesturen" (alleen als het doel een omslag heeft; staat dan aan), hoeveel leden het krijgen, "Proef naar mijn telefoon", "Versturen", "Eerdere berichten". Versturen vraagt eerst een bevestiging met het aantal leden.
3. **Tik opent**: de groep, films en trailers, evenementen, albums. Het nieuwste eerst en kort; "Alle films" en "Alle albums" voor de rest.
4. **Eerdere berichten**: titel, tijd, doel en uitkomst, live.
5. **De melding** op de telefoon, met de foto: op Android vanzelf, op iOS met een Notification Service Extension.
6. **Pop-up op Home**: "Meldingen van je club?", "Aanzetten", "Niet nu".
7. De vraag van het systeem, alleen na "Aanzetten".
8. **Instellingen**: schakelaar "Meldingen" bovenaan, en de knop uit besluit 5 (alleen als er iets te stoppen is).

## Invarianten

1. Wie geen oprichter is, ziet niets over berichten sturen. De backend blijft de poort.
2. De pop-up komt hooguit één keer per account op een toestel, en niet als de meldingen al aan staan of het systeem ze al weigert. Hij komt nooit over een melding, een link of een andere taak heen.
3. De schakelaar toont de waarheid: aan betekent dat deze telefoon echt is aangemeld en het systeem meldingen toestaat. Weigert het systeem, dan brengt de schakelaar je naar de instellingen van de telefoon.
4. Na uitloggen krijgt deze telefoon niets meer voor het oude account, ook als het uitloggen zonder internet gebeurde of de app daarna is afgesloten. Uitloggen zelf wacht daar niet eindeloos op.
5. Een sessie die vanzelf afliep, is geen uitloggen: de meldingen blijven.
6. Een tik op een melding opent het juiste scherm: met de app open, op de achtergrond en afgesloten, één keer per tik. Ben je uitgelogd, dan eerst inloggen en dan door. Is het doel weg of ben je geen lid meer, dan een gewone "niet gevonden", geen fout en geen leeg scherm.
7. Wat in een melding zit, is niet te vertrouwen: de app maakt zelf het pad uit soort en id, en opent nooit een link uit het bericht.
8. Twee keer tikken, een trage verbinding of een herhaling geeft één bericht. Na een mislukte verbinding weet de oprichter of het bericht weg is, en zijn tekst is er nog.
9. De uitkomst liegt niet: "verstuurd" is niet "gelezen", onbekend is niet gelukt, en mislukt is zichtbaar.
10. Elke weigering van de backend geeft een korte melding in gewone taal.
11. De knop uit besluit 5 stopt nooit de telefoon waarop je hem indrukt, en laat geen half werk achter zonder dat je het ziet.
12. Geen push-token of aanmeld-id in logs, foutmeldingen of onversleutelde opslag.
13. Een build zonder Firebase-gegevens start gewoon, zonder meldingen. Een Android-build voor de leden zonder die gegevens stopt tijdens het bouwen, zoals bij de kaartsleutel (`app/app.config.ts`).
14. Een oudere app (2.0.5) blijft werken. Deze app tegen een backend zonder WP59 hoeft niet te werken: eerst prod-backend, dan de app.

## Scope

- **In**: iOS en Android; de schermen hierboven; de extensie voor de foto op iOS; de Firebase-instelling in de app-config; de privacytekst in de app (welke gegevens, via Expo, Apple en Google); pure logica met tests.
- **Niet**: de webapp, behalve dat de oprichter ook daar apart staat in Leden; geluid of meldingen per groep kiezen; een badge-teller; automatische berichten; plannen; antwoorden.
- Versie 2.0.6.

## Risico-assessment

- **security/privacy: midden.** Een push-token is een apparaatgegeven; een verkeerde koppeling geeft clubberichten op andermans scherm.
- **ops: hoog.** Een melding die niet komt, valt niemand op. Certificaten, Firebase en de extensie zijn alleen op een echt toestel te bewijzen.
- **external deps: midden.** Expo, Apple, Google, Clerk.
- **multi-user/concurrency: midden.** In- en uitloggen, tegelijk aanmelden, koude start door een tik.
- **data/schema: laag.** Geen schema.

Aanpak: A, B, audit en een red-team op invariant 2 tot en met 8, 11 en 12. Daarna de gate met Wouter.

## Gate (Wouter, op dev, iPhone en Android)

Proef en bericht met en zonder foto; een tik met de app open, op de achtergrond en afgesloten, naar elk soort doel; uitloggen met en zonder internet; een ander account op dezelfde telefoon; de knop voor andere telefoons; een sessie intrekken in Clerk; Android uit, vijf berichten, weer aan; grote letters en donker.

## Wat Wouter vooraf doet (regie geeft de stappen)

- Firebase-project voor Android; de sleutel bij Expo en `google-services.json` als bestand in de EAS-omgevingen (niet in git).
- In Clerk de events `session.removed` en `session.revoked` aan, op dev en later op prod.
- De eerste iOS-build met de extensie vraagt één keer een Apple-login.

## Spec-criticus aanvullingen (A vult in)
