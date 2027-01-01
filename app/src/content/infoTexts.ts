import type { InfoSlug } from "../lib/infoPages";

// WP15b: de teksten van de Info-pagina's, letterlijk uit
// docs/work-packages/WP15b-info-teksten.md. Wouter keurt ze goed bij de gate.
// Geen user-gegevens: de pagina's zijn ook uitgelogd te lezen (invariant 11).

export type InfoBlock =
  | { kind: "heading"; text: string }
  // `lead`: de schuingedrukte aanloop van een alinea ("Verantwoordelijke.").
  // `link`: een link achter de tekst.
  | { kind: "paragraph"; text: string; lead?: string; link?: { text: string; url: string } }
  | { kind: "bullets"; items: readonly string[] };

const ABOUT: readonly InfoBlock[] = [
  { kind: "heading", text: "Over deze app" },
  {
    kind: "paragraph",
    text: "Deze app is voor de jaarclub. Voor alle foto's die we in de loop der jaren hebben gemaakt. Een deel is gedigitaliseerd en online gedeeld. Een deel ligt nog op zolders.",
  },
  {
    kind: "paragraph",
    text: "De app blijft bestaan zolang hij in de App Store en Google Play staat.",
  },
  {
    kind: "paragraph",
    text: "De bedoeling is dat de app gratis blijft, maar zonder garanties (zoals in het leven).",
  },
  { kind: "heading", text: "Over de maker" },
  {
    kind: "paragraph",
    text: "Wouter heeft deze app gemaakt. Altijd al een beetje een nerd geweest. Een uit de hand gelopen hobby eigenlijk, net als het penningmeesterschap van de jaarclub.",
  },
  {
    kind: "paragraph",
    text: "Zolang Wouter penningmeester is en bij zinnen blijft, krijgt de app zo nu en dan een update.",
  },
];

const PRIVACY: readonly InfoBlock[] = [
  { kind: "heading", text: "Samenvatting" },
  { kind: "paragraph", text: "Om lid te worden deel je wat gegevens met ons:" },
  {
    kind: "bullets",
    items: [
      "je e-mailadres, om in te loggen",
      "je naam, zodat leden weten wie je bent",
      "de groepen en albums die je maakt",
      "de foto's die je deelt, met de plaats waar ze zijn gemaakt als je toestel die opslaat",
      "als je gezichtsherkenning aanzet: de kenmerken van je gezicht, om je op foto's te herkennen",
      "als je meldingen aanzet: het adres van je telefoon om ze te ontvangen",
    ],
  },
  {
    kind: "paragraph",
    text: "Je naam en je foto's zien alleen jij, de andere leden van je groepen, en de beheerder van de app (Wouter). Je e-mailadres ziet alleen jij en de beheerder. Verder deelt niemand je gegevens.",
  },
  { kind: "paragraph", text: "Verwijder je je account (op Profiel), dan worden al je gegevens verwijderd." },
  { kind: "heading", text: "De officiële versie" },
  {
    kind: "paragraph",
    lead: "Verantwoordelijke.",
    text: "Inc Management (Pelikaanweg 6, 3762 VB Soest) is verantwoordelijk voor de verwerking van persoonsgegevens zoals beschreven in deze verklaring. Wouter In 't Velt is de functionaris gegevensbescherming. Hij is te bereiken via wouter@clubalmanac.com.",
  },
  { kind: "paragraph", lead: "Welke gegevens.", text: "" },
  {
    kind: "bullets",
    items: [
      "Naam: zoals je hem opgeeft, zodat andere leden je herkennen.",
      "E-mailadres: om in te loggen met een code per e-mail, en om je berichten te sturen, zoals een uitnodiging.",
      "Foto's: die je deelt in de groepen waar je lid van bent.",
      "Locatie van foto's: de GPS-gegevens die je toestel in een foto opslaat, en de plaatsnaam die we daaruit afleiden.",
      "Gebruik: wanneer je de app voor het laatst opende.",
      "Gezichtskenmerken: alleen als je gezichtsherkenning aanzet. Zie Gezichtsherkenning.",
      "Meldingen: alleen als je ze aanzet. Het adres van je telefoon voor meldingen (push-token), en wanneer je de app daar voor het laatst opende. Zie Meldingen.",
    ],
  },
  {
    kind: "paragraph",
    lead: "Kinderen.",
    text: "De app is niet bedoeld voor kinderen jonger dan 16 jaar zonder toestemming van een ouder of voogd. Denk je dat we zonder die toestemming gegevens van een minderjarige hebben, mail ons dan. Dan verwijderen we ze.",
  },
  {
    kind: "paragraph",
    lead: "Waarvoor.",
    text: "Om je een account te geven, je te laten inloggen, je foto's met je groepen te delen, je te mailen als dat voor de app nodig is, je berichten van je groep te sturen als je meldingen aanzet, en je op foto's te herkennen als je dat aanzet. Er zijn geen advertenties, geen tracking en geen geautomatiseerde besluiten over personen.",
  },
  {
    kind: "paragraph",
    lead: "Gezichtsherkenning.",
    text: "Gezichtsherkenning staat uit. Pas als jij het aanzet op Profiel, en de oprichter het aanzet voor een groep, zoekt de app op de foto's van die groep naar gezichten. Per gezicht berekent de app een reeks getallen: de kenmerken. Daarmee herkent de app je op andere foto's. Kenmerken zijn biometrische gegevens. We verwerken ze alleen met jouw uitdrukkelijke toestemming. Leden van je groepen zien op welke foto's je staat.",
  },
  {
    kind: "paragraph",
    text: "Ook gezichten van mensen die (nog) geen toestemming gaven, worden gevonden. Hun kenmerken bewaren we hooguit 30 dagen, zodat de oprichter een gezicht aan een lid kan toewijzen. Daarna wissen we ze. Is iemand geen lid, dan wissen we de kenmerken meteen.",
  },
  {
    kind: "paragraph",
    text: "Zet je gezichtsherkenning uit, dan wist de app meteen wat hij van je gezicht weet. Het berekenen gebeurt op een eigen server van de beheerder in Nederland. De foto wordt daar niet bewaard. De kenmerken staan bij Convex in Dublin.",
  },
  {
    kind: "paragraph",
    lead: "Meldingen.",
    text: "Meldingen staan uit tot je ze aanzet. Daarna kan de oprichter van je groep je een bericht sturen. De titel, de tekst en soms een foto gaan via Expo en via Apple (iPhone) of Google (Android) naar je telefoon, en staan ook op een vergrendeld scherm. De oprichter ziet hoeveel leden meldingen aan hebben, niet wie. Zet je meldingen uit of log je uit, dan wissen we het adres. Gebruik je de app 180 dagen niet, dan ook. Berichten bewaren we een jaar.",
  },
  {
    kind: "paragraph",
    lead: "Hoe lang.",
    text: "Zolang je account bestaat. Verwijder je je account op Profiel, dan verwijderen we al je gegevens en je login, meestal binnen een paar minuten.",
  },
  {
    kind: "paragraph",
    lead: "Wie verwerkt je gegevens voor ons.",
    text: "Met deze bedrijven is er een verwerkersovereenkomst of gelden hun standaardvoorwaarden voor verwerkers:",
  },
  {
    kind: "bullets",
    items: [
      "Convex: opslag van alle gegevens en foto's, op servers in Dublin (Ierland, EU).",
      "Clerk: inloggen. Clerk bewaart je e-mailadres en je inlogsessies. Clerk is een Amerikaans bedrijf. De doorgifte buiten de EU valt onder het EU-VS Data Privacy Framework.",
      "Mailjet: het versturen van e-mail, vanuit Frankrijk (EU).",
      "Geoapify: zet de GPS-gegevens van een foto om in een plaatsnaam. Alleen de coördinaten gaan erheen, niet je naam of e-mailadres. Geoapify zit in Cyprus (EU) en gebruikt servers in de EU.",
      "Expo: geeft meldingen door aan Apple en Google. Expo krijgt het adres van je telefoon en het bericht, niet je naam of e-mailadres. Expo is een Amerikaans bedrijf. De doorgifte valt onder het EU-VS Data Privacy Framework.",
      "Apple en Google: bezorgen de melding op je telefoon.",
    ],
  },
  {
    kind: "paragraph",
    lead: "Plaatsnamen.",
    text: "© OpenStreetMap-bijdragers.",
    // Voorwaarde van het gratis plan: deze vermelding, met een link.
    link: { text: "Powered by Geoapify", url: "https://www.geoapify.com/" },
  },
  {
    kind: "paragraph",
    lead: "Kaart.",
    text: "De albumkaart haalt de kaart op bij Apple Kaarten (op de iPhone), Google Maps (op Android) of OpenStreetMap (in de webapp). Uit welke stukken kaart er worden opgevraagd, is af te leiden waar de foto's ongeveer liggen. Je naam en e-mailadres gaan niet mee.",
  },
  {
    kind: "paragraph",
    lead: "Cookies.",
    text: "De app gebruikt geen trackers en geen cookies; in de webapp zet Clerk alleen de cookies die nodig zijn om ingelogd te blijven.",
  },
  {
    kind: "paragraph",
    lead: "Inzien, aanpassen of verwijderen.",
    text: "Je hebt het recht je gegevens in te zien, te laten aanpassen of te laten verwijderen. Je naam pas je zelf aan op Profiel. Voor de rest, en voor bezwaar of het overdragen van je gegevens, mail je wouter@clubalmanac.com. We reageren binnen vier weken.",
  },
  {
    kind: "paragraph",
    text: "Je kunt ook een klacht indienen bij de Autoriteit Persoonsgegevens (autoriteitpersoonsgegevens.nl).",
  },
  {
    kind: "paragraph",
    lead: "Beveiliging.",
    text: "We nemen passende maatregelen tegen misbruik, verlies en onbevoegde toegang. Denk je dat er toch iets mis is, mail ons dan.",
  },
];

const TERMS: readonly InfoBlock[] = [
  { kind: "heading", text: "De kleine lettertjes" },
  {
    kind: "paragraph",
    text: "Aan elke verbintenis in het leven zitten helaas voorwaarden vast. Het liefst maken we geen regeltjes, maar er zijn wetten waar iedereen aan moet voldoen. Voordeel: dan is duidelijk wat de afspraken zijn. En nee, hierover valt niet te onderhandelen.",
  },
  { kind: "paragraph", text: "Als je lid wordt van clubalmanac, ga je akkoord met het volgende:" },
  {
    kind: "bullets",
    items: [
      "Je naam en je profielfoto zijn zichtbaar voor de andere leden van je groepen. Je e-mailadres niet.",
      "De foto's die je deelt, blijven van jou.",
      "Je maakt geen inbreuk op de privacy van andere leden.",
    ],
  },
  { kind: "paragraph", text: "Je bent zelf verantwoordelijk voor de foto's die je deelt. Dat betekent:" },
  {
    kind: "bullets",
    items: [
      "Jij hebt de rechten op de foto's, of je mag ze van de eigenaar delen.",
      "Anderen op de foto zijn het eens met wat erop staat. Zo niet, dan kunnen ze jou daarop aanspreken.",
      "De foto's hebben geen illegale of verwerpelijke inhoud.",
    ],
  },
  { kind: "paragraph", text: "Clubalmanac belooft:" },
  {
    kind: "bullets",
    items: [
      "De app zo veel mogelijk in de lucht te houden, en te zorgen dat hij fatsoenlijk werkt.",
      "Je foto's en gegevens veilig op te slaan.",
      "Je foto's en gegevens alleen toegankelijk te maken voor jou en de leden van je groepen.",
      "Dat je op elk moment je account kunt opheffen, en dat dan al je gegevens worden verwijderd.",
      "Dat de app gratis is.",
    ],
  },
  {
    kind: "paragraph",
    text: "Dat is geen garantie. Het kan zijn dat de app een keer niet werkt. We doen ons best, maar je kunt er geen rechten aan ontlenen.",
  },
  { kind: "paragraph", text: "Clubalmanac houdt het recht om:" },
  {
    kind: "bullets",
    items: [
      "Een bedrag voor het lidmaatschap te gaan vragen. Clubalmanac kost geld, en alleen de zon is altijd gratis. Je krijgt dan een redelijke termijn om te beslissen, en je kunt altijd zonder verplichtingen opzeggen.",
      "De werking van de app te veranderen, of er in het ergste geval mee te stoppen. Ook dan krijg je een redelijke termijn.",
      "Je te weren als je je misdraagt, bijvoorbeeld als je je niet aan deze afspraken houdt. Je krijgt dat vooraf te horen, en een redelijke termijn om je spullen op te ruimen. Beroep is niet mogelijk.",
    ],
  },
];

export const INFO_TEXTS: Record<InfoSlug, readonly InfoBlock[]> = {
  over: ABOUT,
  privacy: PRIVACY,
  voorwaarden: TERMS,
};
