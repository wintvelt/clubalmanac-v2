# WP52: Toestemming gezichtsherkenning voor de huidige leden van een groep

> Draft van regie, 2026-11-30. A vult onderaan aan. Besluit Wouter 2026-11-30.

## Productdoel

De huidige leden van Blob bibliotheek, die buiten de app akkoord gaven, worden herkend zonder dat ze zelf toestemming hoeven aan te zetten. Wie niet wil, zet het zelf uit in zijn profiel (opt-out). Wie later lid wordt, geeft zelf toestemming (opt-in, zoals in WP43).

## Besluiten (Wouter, 2026-11-30)

1. Het geldt voor Blob bibliotheek, op dev en op prod.
2. Alleen voor de leden van dit moment. Een lid dat later binnenkomt, krijgt geen toestemming vanzelf (WP43 besluit 6 blijft voor hen gelden).
3. De toestemming is dezelfde als die het lid zelf aanzet (WP43 besluit 6: algemeen, niet per groep). Het lid kan hem uitzetten; dan geldt FC1 van WP43.

## Invarianten

1. Eén interne functie (niet aan te roepen vanuit de app) zet voor alle huidige leden van één groep de toestemming aan. De operator roept hem aan met de deploy-rechten (`npx convex run`), op dev en op prod.
2. Bij elke toestemming die zo ontstaat, staat de bron: dat de oprichter hem vastlegde namens het lid na akkoord buiten de app, met de tekst die de operator meegeeft en de tijd. Een toestemming die het lid zelf aanzette, heeft geen bron of een eigen bron.
3. Een lid dat al toestemming heeft, blijft ongewijzigd. Een lid bij wie het wissen nog loopt (`wiping`, WP43 A-keuze 17), krijgt geen toestemming: die heeft net "nee" gezegd.
4. Idempotent: twee keer draaien geeft geen dubbele rijen en verandert niets. Het antwoord telt per uitkomst (aangezet, had al, overgeslagen tijdens wissen), zonder namen of e-mail.
5. Alleen leden van de groep op het moment van draaien. Een uitnodiging die nog openstaat, telt niet.
6. Na het aanzetten gebeurt hetzelfde als wanneer het lid het zelf aanzet (kring, groepjes, besluit 15 en 20 van WP43).
7. Geen nieuwe weg om toestemming aan te zetten voor een ander lid vanuit de app.

## Scope

- **In scope:** de interne functie, het veld voor de bron op `faceConsents`, tests, de regel in het runbook van gezichtsherkenning (dev en prod, met het commando).
- **Bewust niet:** opt-out als vaste instelling per groep, schermen (WP50), de service op prod aanzetten.

## Risico-assessment

- **security/privacy:** medium. Toestemming voor bijzondere persoonsgegevens namens een ander; daarom alleen intern, met bron, en alleen huidige leden.
- **ops:** laag. Eén keer draaien per deployment.
- **external deps:** laag.
- **multi-user/concurrency:** laag. Een lid dat tegelijk zelf uitzet: invariant 3.
- **data/schema-evolutie:** laag. Een optioneel veld.
- **ops-runbook-impact:** het commando en de tekst voor de bron in `docs/runbooks/gezichtsherkenning.md`. Prod alleen nadat de backend van WP43 op prod staat.

## Acceptance

- Tests voor invarianten 1–7.
- Gate: op dev draaien voor Blob bibliotheek; de telling klopt met het aantal leden; een tweede keer verandert niets.

---

## Spec-criticus aanvullingen (A vult in)

(Leeg in draft.)
