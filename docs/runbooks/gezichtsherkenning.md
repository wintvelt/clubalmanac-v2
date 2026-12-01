# Gezichtsherkenning: de service (WP43)

De service draait als container op de Macserver, elke 15 minuten één run. Hij haalt foto's op die verwerkt moeten worden en stuurt per foto de gezichten terug naar Convex. Op de host staat niets dat bewaard moet blijven. Valt de server uit, dan blijft de app werken; alleen nieuwe foto's worden dan niet herkend. Spec: [WP43](../work-packages/WP43-gezichtsherkenning.md) §A2, §A3, §A12. Het geheim op de deployment: [external-services.md](../conventions/external-services.md#gezichtsherkenning-wp43).

Code in `services/faces/`:
- `faces_service/`: het Python-pakket (`python -m faces_service`, één run).
- `Containerfile`: de image, met de modellen op sha256. De tests draaien bij elke build; een rode test breekt de build.
- `run-faces.sh`: het startscript voor launchd. De installatie kopieert het naar `~/.local/bin/clubalmanac-faces.sh`; de LaunchAgent draait die kopie, niet de repo (A3).
- `launchd/com.clubalmanac.faces.plist.example`: de LaunchAgent.
- `fetch_models.sh`: de modellen lokaal ophalen (voor de tests zonder image).

## Installeren op de Macserver (eenmalig)

Alles als gebruiker `macserver`, in een terminal (SSH of Scherm delen). Eerst dev, prod pas na de gate.

1. Installeer Apple `container` (Apple silicon, macOS 26 of hoger): het `.pkg` van de nieuwste release op github.com/apple/container. Daarna:
   ```sh
   container system start
   container --version
   ```
   Zet de versie in external-services.md (§Gezichtsherkenning, "geteste versie").
2. Bouw de image en kopieer het startscript, vanuit een checkout van `main` naar keuze. Een eigen worktree houdt dat los van het werk in `~/Code/clubalmanac-v2` (de eerste keer `git -C ~/Code/clubalmanac-v2 worktree add ~/Code/clubalmanac-main main`). De build duurt een paar minuten; de tests draaien mee:
   ```sh
   cd ~/Code/clubalmanac-main && git pull
   container build -t clubalmanac-faces:latest -f services/faces/Containerfile services/faces
   mkdir -p ~/.local/bin
   install -m 755 services/faces/run-faces.sh ~/.local/bin/clubalmanac-faces.sh
   ```
   Daarna draait de service van de image en van `~/.local/bin/clubalmanac-faces.sh`; welke branch een checkout heeft, maakt niet meer uit.
3. Maak het geheim en zet het op de deployment:
   ```sh
   openssl rand -hex 32
   ```
   Dashboard → dev → Settings → Environment Variables → `FACES_SECRET` = die waarde.
4. Zet de twee instellingen op de host, alleen leesbaar voor jou:
   ```sh
   mkdir -p ~/.config/clubalmanac
   printf 'CONVEX_SITE_URL=https://<deployment>.eu-west-1.convex.site\nFACES_SECRET=<de waarde>\n' > ~/.config/clubalmanac/faces.env
   chmod 600 ~/.config/clubalmanac/faces.env
   ```
   Het adres is de *site*-URL (`.convex.site`), niet `.convex.cloud`.
5. Eén run met de hand (de eerste doet de backfill, A14: 10 tot 30 minuten op dev):
   ```sh
   ~/.local/bin/clubalmanac-faces.sh
   npx convex run faces:status
   ```
6. De LaunchAgent aanzetten:
   ```sh
   cp ~/Code/clubalmanac-main/services/faces/launchd/com.clubalmanac.faces.plist.example ~/Library/LaunchAgents/com.clubalmanac.faces.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.clubalmanac.faces.plist
   launchctl print gui/$(id -u)/com.clubalmanac.faces | grep -E 'state|last exit'
   ```
   De log staat in `~/Library/Logs/clubalmanac-faces.log`: per run het aantal foto's, gezichten en fouten.

**Na een herstart:** FileVault ontgrendelen via Scherm delen is inloggen. Dan laadt de LaunchAgent, en `RunAtLoad` start meteen een run; het startscript start zelf de dienst van `container`. Geen tweede handeling.

**Lukt `container` niet** (gate-stap 2): Colima als terugval. `brew install colima docker`, `brew services start colima`, de image bouwen met `docker build`, en in de plist onder `EnvironmentVariables` `FACES_RUNTIME` = `docker` toevoegen.

## Prod naast dev

Dezelfde image en hetzelfde startscript, met een tweede instellingenbestand en een tweede LaunchAgent. De runs van dev en prod delen de lock van het startscript: loopt de ene, dan slaat de andere één keer over en probeert het 15 minuten later opnieuw. Voorwaarde: de backend van WP43, WP52, WP53, WP54 en WP55 staat op prod.

1. Maak het geheim, zet het op prod en in het bestand op de host. Het geheim komt niet in beeld:
   ```sh
   cd ~/Code/clubalmanac-v2-release && S=$(openssl rand -hex 32) && (umask 077 && printf 'CONVEX_SITE_URL=https://deafening-shark-296.eu-west-1.convex.site\nFACES_SECRET=%s\n' "$S" > ~/.config/clubalmanac/faces-prod.env) && CONVEX_DEPLOYMENT=dev:glorious-pheasant-759 npx convex env set FACES_SECRET "$S" --prod; unset S
   ```
   Vanaf nu meldt MON1 op prod het als er 48 uur geen geslaagde run was.
2. Eén run met de hand. Zolang de schakelaar overal uit staat, krijgt hij niets; hij toont alleen dat het geheim klopt:
   ```sh
   cd ~ && FACES_ENV_FILE=~/.config/clubalmanac/faces-prod.env ~/.local/bin/clubalmanac-faces.sh
   ```
   Verwacht: `run klaar (exitcode 0)`.
3. De LaunchAgent voor prod:
   ```sh
   cd ~/Code/clubalmanac-v2-release && P=~/Library/LaunchAgents/com.clubalmanac.faces-prod.plist && sed -e 's/com\.clubalmanac\.faces</com.clubalmanac.faces-prod</' -e 's/clubalmanac-faces\.log/clubalmanac-faces-prod.log/g' services/faces/launchd/com.clubalmanac.faces.plist.example > $P && plutil -insert EnvironmentVariables.FACES_ENV_FILE -string $HOME/.config/clubalmanac/faces-prod.env $P && launchctl bootstrap gui/$(id -u) $P && launchctl print gui/$(id -u)/com.clubalmanac.faces-prod | grep -E 'state|last exit'
   ```
   De log staat in `~/Library/Logs/clubalmanac-faces-prod.log`.
4. Toestemming voor de huidige leden van Blob bibliotheek (WP52, hierboven), met het id van de groep uit het dashboard van prod.
5. De schakelaar aan in Blob bibliotheek: als oprichter in de app (2.0.4 of later) via het potlood naast de groepsnaam → Gezichtsherkenning. De volgende run doet een volledige ronde over de foto's van de groep (±1500 foto's, 15 tot 45 minuten, ±€0,20).

**Stoppen op prod:** `launchctl bootout gui/$(id -u)/com.clubalmanac.faces-prod`, daarna `FACES_SECRET` van prod halen.

## Eerste deploy met de schakelaar per groep (besluit 20)

Na die deploy staat gezichtsherkenning in elke groep uit. Op een deployment met bestaande gezichten (dev, en prod als daar al iets staat), direct na de deploy en vóór 04:15 UTC:
1. Zet de schakelaar aan in elke groep waarvan de groepjes moeten blijven (het commando staat bij de steekproef). Om 04:15 UTC wist het vangnet (FG3) de kenmerken van automatische toewijzingen en groepjes in groepen die dan nog uit staan; de beslissingen met de hand blijven.
2. Zet je hem later aan, dan zijn die groepjes weg en geeft het aanzetten een volledige ronde over de foto's van de groep: prod ±1500 foto's (±0,5 GB, ±€0,20, 15 tot 45 minuten), dev ±1063.
3. Staan er bij de controle van 04:20 nog kenmerken bij een groep die uit staat, dan komt er om 04:30 één keer een mail met een regel over `gezichtskenmerken` en de schakelaar. Na deze deploy is dat verwacht.

## Toestemming voor de huidige leden (WP52)

De leden van Blob bibliotheek gaven buiten de app akkoord. Deze stap zet hun toestemming aan, met als bron dat de oprichter het vastlegde. Wie later lid wordt, zet het zelf aan; wie niet wil, zet het uit in zijn profiel.

- **Wanneer:** één keer per deployment. Op prod pas als de backend van WP43 daar staat.
- **Het id van de groep:** Convex-dashboard → Data → tabel `groups` → "Blob bibliotheek" → `_id`. Het id verschilt per deployment: zoek het voor prod op in het dashboard van prod (het id van dev geeft op prod `GROUP_NOT_FOUND`).
- **Dev:**
  ```sh
  npx convex run faces:grantConsentForGroup '{"groupId":"<id>","source":"Akkoord buiten de app, vastgelegd door <oprichter> op <datum>"}'
  ```
- **Prod:** hetzelfde commando met `--prod` erachter.
- **Na een migratie-reset op dev:** de reset leegt `faceConsents`; draai deze stap dan opnieuw.
- **Controle:** het antwoord geeft `granted`, `already`, `skippedWiping` en `skippedDeleting`; samen is dat het aantal leden van de groep. Een tweede keer geeft `granted: 0`.

## Samenvatting van de groepjes opbouwen (WP53)

Het scherm "Gezichten indelen" leest een samenvatting per groepje (`clusterSummaries`). Die wordt bijgehouden bij elke wijziging; voor data van vóór WP53 bouw je hem één keer op:
- **Dev**, direct na de deploy van WP53:
  ```sh
  npx convex run faces:rebuildClusterSummaries '{}'
  ```
- **Prod:** hetzelfde met `--prod`, ook als daar nog geen groepjes zijn (dan doet hij niets).
- Elke dag om 04:00 UTC vergelijkt `faces:checkClusterSummaries` de samenvattingen met een herberekening, in stappen; een verschil telt pas als het 5 minuten later nog is. MON1 meldt de uitkomst.
- Na een groepje toewijzen in de app staat het lid meteen op de foto's; het herindelen loopt daarna als keten van stappen (`faces:classifyPhotos`, in het dashboard onder Scheduled functions). Een groot groepje is na een paar seconden klaar. Bij "groepjes: samenvatting wijkt af in groep …" herstelt hetzelfde commando het, voor één groep met `'{"groupId":"<id>"}'`.
- Meldt MON1 "groepjes: controle van de samenvatting liep niet in 48 uur", kijk dan in het dashboard (Scheduled functions, Logs) of `faces:checkClusterSummaries` faalt. Met de hand draaien: `npx convex run faces:checkClusterSummaries '{}'`.

## Toewijzen: het werk op de achtergrond (WP56)

Na een toewijzing in de app (een gezicht, "staat erop", "staat er niet op", een groepje) ziet de app het meteen. Daarna loopt in het dashboard (Scheduled functions en Logs):
1. `faces:classifyPhotos`: deelt de foto van de toewijzing opnieuw in; bij een groepje een keten van stappen van hooguit 10 foto's.
2. `faces:reassessUser`: kijkt welke referenties van het lid in of uit zijn nieuwste 50 gingen. Niets veranderd: klaar.
3. Een referentie erbij: `faces:lookalikes` zoekt de gezichten die erop lijken en deelt alleen die foto's opnieuw in (`faces:reassessSome`, in stappen). Daarbij roept hij in de logs `faces:referenceVectors`, `faces:lookalikePhotos` en, als een zoekvraag vol zit, `faces:scanLookalikes` aan. Een referentie weg: alleen de foto's waar het lid automatisch op staat.
4. Een nieuwe referentie geeft ook `faces:markRound`: foto's met een vergeten gezicht gaan opnieuw door de service, hooguit één ronde per 24 uur.

- **Klaar:** onder Scheduled functions staat niets meer met deze namen, en ze staan groen in de logs.
- **Normaal**, bij twee keer prod: per toewijzing hooguit 10 aanroepen, binnen een minuut klaar. Een lid met honderden foto's: hooguit 20. Tien groepjes kort na elkaar: hooguit 40 aan één lid, hooguit 100 aan tien leden.
- **Eerste keer na de deploy:** `faceJobs` kent de vorige referenties van een lid nog niet. De eerste beoordeling per lid zoekt dan bij al zijn referenties; daarna alleen bij wat verandert.
- **Foto's van …:** `faces:photosOfPage` geeft pagina's van hooguit 100; `faces:photosOf` (app 2.0.4) geeft alleen de nieuwste 100.
- **Faalt `faces:reassessSome` of `faces:lookalikes`** (rood in de logs): de beoordeling van dat lid gaat niet verloren, de volgende ziet het hele verschil nog. Start hem zelf met `npx convex run faces:reassessUser '{"userId":"<id>","rescan":false}'` (met `--prod` voor prod).
- **Faalt `faces:classifyPhotos`:** een gezicht dat zijn lid verloor, houdt dan zijn kenmerken. De cron "faces forget" (elk uur) start het indelen opnieuw. Meldt MON1 "opnieuw indelen: N gezicht(en) wachten er al langer dan 2 uur op (faces:classifyPhotos)", dan faalde ook dat herstel: kijk in de logs naar `faces:classifyPhotos` en draai daarna `npx convex run faces:classifyPhotos '{}'` (met `--prod` voor prod).

## Kenmerken buiten de schakelaar: de controle (WP55)

Elke dag om 04:20 UTC, na het vangnet (04:15), telt `faces:checkSwitchedOff` in stappen de gezichten met kenmerken op foto's in geen groep met de schakelaar aan. MON1 (04:30) leest alleen de uitkomst.
- **"gezichtskenmerken: N gezicht(en) … (faces:sweepSwitchedOff)":** het vangnet liet ze staan. Kijk in het dashboard of `faces:sweepSwitchedOff` faalt.
- **"schakelaar: controle op kenmerken liep niet in 48 uur":** kijk in het dashboard (Scheduled functions, Logs) of `faces:checkSwitchedOff` of het vangnet faalt.
- **Met de hand:** `npx convex run faces:checkSwitchedOff '{}'`, voor prod met `--prod`.
- Is de controle om 04:30 nog niet klaar, dan meldt MON1 de vorige.

De verwijzingen (alle tabellen, niet alleen die van de gezichten) controleert `monitoring:checkReferences` om 03:45 UTC op dezelfde manier; zie [external-services](../conventions/external-services.md) bij Mailjet, WP10.

## Bijwerken

Na een wijziging in `services/faces/` die op `main` staat: stap 2 opnieuw (pull, image bouwen, startscript kopiëren). De volgende run gebruikt de nieuwe image en het nieuwe script. Zonder die stap verandert er niets, ook niet als een checkout van branch wisselt.

## Geheim roteren

Nieuwe waarde met `openssl rand -hex 32`, op de deployment én in `~/.config/clubalmanac/faces.env`. Een lopende run krijgt 403 en stopt; de volgende gaat verder.

## Stoppen

```sh
launchctl bootout gui/$(id -u)/com.clubalmanac.faces
```
Daarna `FACES_SECRET` van de deployment halen, anders meldt MON1 na 48 uur dat er geen run was. Gezichten en beslissingen blijven staan.

## De steekproef (gate-stap 1)

Eerst de schakelaar aan in de groep van de gate (besluit 20): standaard staat gezichtsherkenning in elke groep uit, en dan krijgt de service niets. Zolang de app hem nog niet toont, als de oprichter van die groep (zijn Clerk-id staat in `users.subject`):
```sh
npx convex run groups:setFaceRecognition '{"groupId":"<groep-id>","on":true}' --identity '{"subject":"<Clerk-id van de oprichter>"}'
```
De volgende run verwerkt dan de foto's van die groep.

Alleen op dev; het script weigert met een prod-sleutel. Draai het in een checkout met `.env.local` voor dev en `node_modules` (bv. `~/Code/clubalmanac-v2`). Het schrijft *groot* van de nieuwste foto's van één lid (hooguit 10 per keer), rechtop met het vak van zijn gezicht, naar `scripts/.data/wp43/<lid-id>/`.

Let op: gezichten die vóór deze deploy met de hand zijn aangewezen, tellen niet als voorbeeld; ze hebben geen oordeel van A4.1 (R4). Wijs ze na de deploy opnieuw aan als ze moeten meetellen.
```sh
cd ~/Code/clubalmanac-v2/services/faces && python3 -m venv .venv && .venv/bin/pip install --require-hashes -r requirements-dev.txt
cd ~/Code/clubalmanac-v2 && services/faces/.venv/bin/python scripts/wp43/steekproef.py <lid-id> 10
```
Het script haalt de bytes via de interne action `faces:sample`; er is geen storage-link. Gooi de map weg zodra je hebt nagelopen, het zijn foto's van een lid:
```sh
rm -rf ~/Code/clubalmanac-v2/scripts/.data/wp43
```

## Verhuizen

Er gaan geen gegevens mee: een nieuwe host start leeg en gaat verder waar de vorige stopte. Er draait er nooit meer dan één tegelijk (Convex geeft 409), dus de oude mag tijdens de verhuizing blijven lopen. Zet de oude daarna uit (Stoppen, zonder het geheim weg te halen).

**Laptop (Mac of Linux).** Repo clonen, de image bouwen met `container build` of `docker build` (zelfde opdracht als stap 2), het instellingenbestand van stap 4 aanmaken, en één run met:
```sh
container run --rm --env-file ~/.config/clubalmanac/faces.env clubalmanac-faces:latest
```
Elke 15 minuten: de LaunchAgent van stap 6 (pad in de plist aanpassen), of op Linux een cron-regel `*/15 * * * *` met dezelfde opdracht (`docker run`).

**AWS.** Op de laptop (de server heeft geen AWS-inlog):
1. Bouw voor x86: `docker build --platform linux/amd64 -t clubalmanac-faces -f services/faces/Containerfile services/faces`, en push naar een ECR-repository.
2. Zet `FACES_SECRET` in Secrets Manager en maak een ECS Fargate task definition (0,5 vCPU, 1 GB) met de image, `CONVEX_SITE_URL` als omgevingsvariabele en `FACES_SECRET` uit Secrets Manager.
3. Een EventBridge Scheduler-regel `rate(15 minutes)` die de task start (Fargate, publiek subnet met een publiek IP voor de verbinding naar Convex).

**Cloudflare** (Cloudflare Containers, betaald: zie besluit 1).
1. Bouw voor `linux/amd64` en zet de image in de registry van Cloudflare (`wrangler containers push`).
2. Een Worker met een Container-binding en een Cron Trigger `*/15 * * * *` die bij elke trigger één container start en wacht tot hij stopt.
3. `wrangler secret put FACES_SECRET` en `CONVEX_SITE_URL` als var; de Worker geeft beide als omgevingsvariabele aan de container.
