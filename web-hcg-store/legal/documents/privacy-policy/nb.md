---
id: privacy-policy
language: nb
title: Personvernerklæring for HCG Store og HCG LifeOS
version: 0.2.0
status: draft
phase: first-party-launch
category: privacy-gdpr
audience: consumer
acceptance: notification
products: [hcg.store, hcg.lifeos]
jurisdictions: [NO, EEA]
summary: Hvilke personopplysninger HCG Store og HCG LifeOS behandler, hvorfor, med hvilket rettslig grunnlag og hvor lenge, hvem som får dem, og hvordan du bruker rettighetene dine eller klager til Datatilsynet.
---

> **UTKAST — ikke gjeldende. Til gjennomgang av grunnleggeren og kvalifisert advokat.**

# Personvernerklæring for HCG Store og HCG LifeOS

Versjon 0.1.0 (utkast). Ikke gjeldende.

Her forklarer vi hva som faktisk skjer med personopplysninger i HCG Store (store.hakmicapitalgroup.com) og i
macOS-appen HCG LifeOS. Erklæringen bygger på en gjennomgang av selve programvaren, ikke på hvordan vi skulle ønske at
den virket. Der noe ennå ikke er bestemt, står det tydelig.

## 1. Behandlingsansvarlig

Behandlingsansvarlig er:

**HAKMI CAPITAL GROUP**
Enkeltpersonforetak. Innehaveren hefter personlig, og foretaket er ikke en egen juridisk person.
Organisasjonsnummer 936 378 625
Jerpefaret 4B, 0788 Oslo
[[FOUNDER: avgjør om innehaverens navn skal stå i selgeropplysningene]]

Kontakt for personvern: [[FOUNDER: kontaktadresse for personvern]]

HCG Payments, som tar seg av betalingen i butikken, og HCG Connect, som håndterer HCG-kontoer, er interne tjenester i
HAKMI CAPITAL GROUP. De er ikke egne selskaper, så det er samme behandlingsansvarlige.

## 2. Å lese erklæringen er ikke samtykke

Denne erklæringen er informasjon til deg, ikke en avtale. At du leser den, blar forbi den eller krysser av for at du
har sett den, betyr ikke at du samtykker til noe, og vi behandler det heller ikke som samtykke. Hvert formål nedenfor
har sitt eget rettslige grunnlag, og ingenting av det vi beskriver her bygger på samtykke i dag. Skulle vi senere
ønske å bygge på samtykke, spør vi deg om det særskilt, og du kan trekke samtykket tilbake like enkelt som du ga det.

## 3. Hva erklæringen gjelder

- Besøk i HCG Store og gratis nedlastinger uten konto.
- Innlogging i butikken med HCG Connect-konto, biblioteket ditt og nedlastinger.
- Kjøp uten konto («gjestekjøp»), betaling, lisensen du får, og nedlasting etter kjøpet.
- Å hente fram et kjøp igjen i en annen nettleser («gjenoppretting»).
- Å knytte et gjestekjøp til en HCG Connect-konto hvis du selv vil («overta kjøpet»).
- Refusjon, tapte betalingstvister og tilbakekalling av lisenser.
- Personvernhenvendelser, sikkerhet, logger og sikkerhetskopier.
- Appen HCG LifeOS, også den valgfrie innloggingen og synkroniseringen.

Erklæringen gjelder ikke sider og tjenester som andre driver, som betalingssiden til Stripe. De har egne erklæringer.

Gjestekjøp og betaling er ikke åpnet ennå, og butikken kjører dem bare i testmodus. Her beskriver vi hvordan de skal
fungere når de åpner.

## 4. Formål og rettslig grunnlag

| Hva vi gjør | Hvilke opplysninger | Rettslig grunnlag (personvernforordningen) |
| --- | --- | --- |
| Viser nettstedet og beskytter det mot misbruk | IP-adressen din og enkle opplysninger om forespørselen, som serveren holder kortvarig i minnet for å begrense hvor mange forespørsler én adresse kan sende | Berettiget interesse (art. 6 nr. 1 bokstav f): å holde tjenesten tilgjengelig og trygg |
| Holder deg innlogget | HCG-konto-ID, e-postadresse, navn, en hashet øktreferanse og påloggingsnøklene vi får fra HCG Connect (lagret kryptert) | Avtale (art. 6 nr. 1 bokstav b): du har bedt om å bruke butikken med kontoen din |
| Sikkerhetslogg for innlogging | Tidspunkt, type og utfall for innloggingshendelser, og konto-ID-en din | Berettiget interesse (bokstav f): å oppdage og stanse misbruk av kontoer |
| Viser biblioteket ditt og avgjør hva du kan laste ned | Konto-ID, svaret fra HCG Connect om hva du har tilgang til, kortvarige nedlastingstillatelser | Avtale (bokstav b) |
| Tar imot et gjestekjøp | E-postadressen din (kryptert, og en nøkkelbasert hash så vi kan finne den igjen), ordredetaljer, pris, hvilken vilkårsversjon du godtok og når du ba om levering med en gang | Avtale (bokstav b) |
| Betaling | Ordrereferanse, beløp og e-postadresse, som går via HCG Payments til Stripe slik at du kan betale | Avtale (bokstav b) |
| Regnskap for salget | Ordre, beløp, dato, betalings- og refusjonsresultat | Rettslig forpliktelse (bokstav c) etter bokføringsloven |
| Utsteder lisensen og lar deg laste ned | Lisens-ID, ordrereferanse, produkt og utgave; en informasjonskapsel i nettleseren du kjøpte med; kortvarige nedlastingstillatelser | Avtale (bokstav b) |
| Gjenoppretter et kjøp | En nøkkelbasert hash av e-postadressen du skriver inn, en engangskode (bare lagret som hash), antall forsøk og tidspunkter | Avtale (bokstav b) for kjøpere; berettiget interesse (bokstav f) for adresser uten kjøp, slik at svaret aldri avslører om et kjøp finnes |
| Knytter et gjestekjøp til HCG Connect | Konto-ID-en din koblet til kjøpet, tidspunktet og hvilken versjon av forklaringen du bekreftet | Avtale (bokstav b): det er et steg du selv ber om [[COUNSEL: bekreft at bekreftelsen ved overtakelse ikke brukes som samtykke etter art. 6 nr. 1 bokstav a]] |
| Refusjon, betalingstvister og tilbakekalling | Ordrestatus, refundert beløp, status i tvisten, lisensstatus | Avtale (bokstav b); rettslig forpliktelse for regnskapet (bokstav c); berettiget interesse i å forsvare oss mot uberettigede tilbakeføringer (bokstav f) |
| Dokumentasjon av hva du godtok og fikk vite | Dokumentene, versjonene og erklæringene som ble vist i kassen, og eventuell angremelding | Rettslig forpliktelse (bokstav c) og berettiget interesse i å kunne vise hva som ble avtalt (bokstav f) |
| Svarer på personvernhenvendelser | Henvendelsen, svarene våre og hvem som behandlet saken | Rettslig forpliktelse (bokstav c, jf. art. 12 til 22) |
| Feillogger | Feilmeldinger fra serveren. Butikken fører ingen logg over forespørsler og logger verken IP- eller e-postadresser | Berettiget interesse (bokstav f): å drifte tjenesten |
| Sikkerhetskopier | En kopi av butikkens database, der krypterte verdier forblir kryptert | Berettiget interesse (bokstav f): å kunne gjenopprette tjenesten etter feil |
| Synkronisering i HCG LifeOS (valgfritt) | Se punkt 9 | Avtale (bokstav b) |

Vi bruker ikke analyseverktøy, reklame, sporingspiksler, programtillegg fra sosiale medier eller profilering.
Butikken henter ingen skript eller skrifttyper fra andre. Vi selger ikke personopplysninger og bruker dem ikke til å
trene KI-modeller.

Når vi bygger på berettiget interesse, har vi veid den opp mot dine interesser, og du kan protestere (punkt 12).

## 5. Kjøp uten konto

Du kan kjøpe med bare en e-postadresse. Du trenger ingen HCG Connect-konto, og vi spør ikke etter navn, postadresse,
telefonnummer eller fødselsdato. Kortopplysningene går til Stripe og aldri til oss.

Når du starter et kjøp, lagrer vi e-postadressen kryptert og oppretter en ordre. Når Stripe har bekreftet betalingen,
utsteder butikken lisensen og viser den på kvitteringssiden. Nettleseren du kjøpte med, får en kjøpskapsel som gir
tilgang til ordren, lisensen og nedlastingene i 14 dager.

Lisensnøkkelen er signert av oss og kontrolleres av appen på din egen Mac uten at den kontakter oss. Navnet og
e-postadressen din står ikke i den. Den inneholder derimot en lisens-ID og ordrereferansen, og dem kan vi koble til
ordren. Derfor regner vi lisensen som en personopplysning om deg. Den inneholder også tidspunktet da betalingen ble
bekreftet, og for en Founding Player-lisens Founding Player-nøklene.

Når Mac-en er tilkoblet nettet og har en lisens, kan LifeOS laste ned vår offentlige liste over tilbakekalte lisenser,
høyst én gang i døgnet. Forespørselen inneholder ingen informasjonskapsel, lisens-ID eller annen identifikator; som alle
forespørsler på internett viser den IP-adressen din til serveren vår.

Vi har tenkt å sende kvittering og andre ordremeldinger på e-post. [[FOUNDER: oppgi hvilken e-postleverandør som
skal brukes og hvor den behandler data; ingen leverandør er satt opp, og butikken kan ikke sende e-post i dag]]

## 6. Når du skal hente fram et kjøp igjen

Har du mistet kjøpskapselen, for eksempel fordi du bruker en annen nettleser, kan du skrive inn e-postadressen du
kjøpte med. Finnes det et kjøp, sender vi en engangskode på åtte sifre til den adressen. Koden gjelder i 15 minutter,
og du har fem forsøk. Butikken svarer alltid likt, enten adressen har et kjøp eller ikke, så ingen kan bruke skjemaet
til å finne ut hva andre har kjøpt. Når koden er godkjent, får nettleseren en gjenopprettingskapsel som varer i 30
minutter.

For at dette skal virke, lagrer vi en nøkkelbasert hash av alle adresser som skrives inn i skjemaet, også når det ikke
finnes noe kjøp. Selve adressen og koden lagres aldri i lesbar form.

## 7. Å knytte et kjøp til en HCG Connect-konto (valgfritt)

Dette er frivillig. Er du logget inn i HCG Connect, kan du overta et gjestekjøp til kontoen din. Vi registrerer
konto-ID-en din på kjøpet, tidspunktet og hvilken versjon av forklaringen du bekreftet, og lisensen legges inn på
kontoen din i HCGs sentrale lisenstjeneste. Deretter er det den sentrale lisenstjenesten som avgjør om tilgangen din
er gyldig. Før overtakelsen er det butikkens egen gjestelisensiering som gjør det.

Overtar du aldri kjøpet, er det ikke koblet til noen HCG-konto.

## 8. Refusjon, tvister og tilbakekalling

Refusjoner gjøres av HCG, ikke i butikken. Etter full refusjon, eller hvis en tvist om kortbetalingen avgjøres i vår
disfavør, tilbakekaller butikken lisensen. Lisens-ID-en føres da på en signert liste over tilbakekalte lisenser, og
har du overtatt kjøpet til kontoen din, fjernes lisensen også derfra. Delvis refusjon fjerner ikke tilgangen.

Tilbakekalling **sletter, krypterer eller låser aldri dine egne data**. Oppdragene, framgangen og sikkerhetskopiene
dine i HCG LifeOS blir liggende på Mac-en din, og du kan fortsatt lese og eksportere dem. Appen kan slutte å tilby
funksjonene som lisensen låste opp.

Listen over tilbakekalte lisenser inneholder bare lisens-ID-er, ikke navn eller e-postadresser.

## 9. HCG LifeOS

HCG LifeOS lagrer det du lager på din egen Mac, i appens avlukke («sandbox») i macOS. Uten den valgfrie innloggingen
sender appen ingenting til HCG eller andre. Den har ingen analyse, ingen krasjrapportering, ingen reklame, ingen
KI-funksjoner og ingen automatisk sjekk etter oppdateringer. HCG kan ikke se dataene du har lokalt.

To funksjoner kan sende data, og begge er av til du slår dem på:

- **Innlogging og synkronisering med HCG Connect.** Innloggingen skjer i nettleseren på Mac-en, og økten lagres i
  nøkkelringen i macOS. Logger du inn og bruker synkronisering, sender appen oppdragene dine til HCG: titler,
  notater, beskrivelser, datoer, status og andre detaljer du har lagt inn, sammen med en tilfeldig enhets-ID og
  maskinnavnet til Mac-en. Innlogging og synkronisering er bare tilgjengelig når HCG har satt det opp for
  installasjonen din. Å logge ut eller koble fra sletter ikke det som allerede er sendt, men du kan be oss slette det
  (punkt 12). [[FOUNDER: bestem hvor lenge synkroniserte data skal lagres, og legg til sletting]]
- **Lokal deling.** Du kan dele utvalgte oppdrag med enheter i ditt eget nettverk. Det er da Mac-en din som sender
  dem, og ingenting går via HCG. Notater deles bare hvis du velger å ta dem med.

I oppdragene kan du skrive hva du vil, også opplysninger om helsen din. HCG LifeOS ber ikke om helseopplysninger og
leser ikke fra Apple Helse. Skriver du helseopplysninger og slår på synkronisering, er det en særlig kategori av
personopplysninger. [[COUNSEL: avgjør grunnlaget etter art. 9 nr. 2 for synkronisert innhold som kan inneholde
helseopplysninger, for eksempel uttrykkelig samtykke når synkronisering slås på, eller at slikt innhold holdes utenfor]]

Du kan eksportere dataene fra appen, og du sletter dem ved å slette dem i appen eller fjerne appen med tilhørende data.

## 10. Hvem som får opplysningene

| Mottaker | Rolle | Hva de får | Hvor |
| --- | --- | --- | --- |
| Fly.io | Databehandler: drifter butikken | Alt butikken lagrer, og sikkerhetskopiene | Servere i Stockholm; Fly.io er et amerikansk selskap |
| Supabase | Databehandler: drifter HCG Connect-kontoer, sentral lisensiering og synkronisering for LifeOS | Kontoopplysninger, lisenser knyttet til kontoer, synkroniserte oppdrag | [[FOUNDER: region for Supabase-prosjektet og hvem som er avtalepart]] |
| Stripe | [[COUNSEL: selvstendig behandlingsansvarlig for betaling og svindelforebygging, eller databehandler]] | E-postadresse, ordrereferanse, beløp og kortopplysningene du gir direkte til Stripe | [[COUNSEL: hvilket Stripe-selskap som er avtalepart, og overføringsgrunnlag]] |
| E-postleverandør | Databehandler | E-postadressen din og meldingen | [[FOUNDER: ikke valgt ennå]] |
| GitHub | Databehandler for kildekode og utgivelsesfiler | Ingen kundedata fra butikken | — |
| Offentlige myndigheter, domstoler, revisor | Selvstendige mottakere | Bare det loven krever | Norge |

Databehandleravtaler: [[COUNSEL: bekreft status for databehandleravtale med hver databehandler]]

Noen av disse selskapene holder til i USA. Når personopplysninger kan bli tilgjengelige utenfor EØS, bygger vi på
[[COUNSEL: overføringsgrunnlag for hver mottaker, for eksempel EU–US Data Privacy Framework eller EUs
standardpersonvernbestemmelser]].

## 11. Hvor lenge vi lagrer

| Opplysninger | Lagringstid |
| --- | --- |
| Regnskapsopplysninger om betalte ordrer, betalinger og refusjoner | [[COUNSEL: bekreft lagringstiden etter bokføringsloven og hvilke felt den omfatter]] |
| E-postadressen på en betalt ordre | [[COUNSEL: om kjøperens e-post er del av regnskapsdokumentasjonen]]; ellers så lenge du kan trenge gjenoppretting, deretter slettes den |
| Ubetalte, utløpte eller avbrutte ordrer | [[FOUNDER: bestem en kort frist]] |
| Gjenopprettingsforsøk, kjøps- og gjenopprettingsøkter, nedlastingstillatelser | [[FOUNDER: bestem en kort frist]] |
| Økter i butikken og sikkerhetslogg for innlogging | [[FOUNDER: bestem]] |
| Dokumentasjon av vilkår du godtok, og angremeldinger | [[COUNSEL: foreldelsesfrist for krav]] |
| Sikkerhetskopier | De 14 nyeste daglige kopiene, og øyeblikkskopier av lagringen i 14 dager |
| IP-adresser for begrensning av forespørsler | Bare i serverens minne, aldri skrevet til disk [[FOUNDER: legg inn en fast tidsgrense]] |
| HCG LifeOS-data på Mac-en din | Til du sletter dem |
| Synkroniserte HCG LifeOS-data | [[FOUNDER: bestem]] |

Butikken sletter ennå ikke disse opplysningene automatisk. Reglene for sletting må være på plass før gjestekjøp åpnes.

## 12. Rettighetene dine

Du har rett til å

- få innsyn i opplysningene vi har om deg og vite hvordan vi bruker dem,
- få rettet feil,
- få slettet opplysninger når vi ikke lenger trenger dem eller mangler rettslig grunnlag,
- få begrenset behandlingen mens et spørsmål blir avklart,
- få utlevert opplysninger du har gitt oss, i et maskinlesbart format, og få dem overført,
- protestere mot behandling som bygger på berettiget interesse,
- klage til tilsynsmyndigheten.

Enkelte opplysninger kan vi ikke slette så lenge loven pålegger oss å oppbevare dem, for eksempel regnskapsopplysninger.
Da bruker vi dem bare til det formålet. Sletter vi e-postadressen din, kan vi ikke lenger hjelpe deg å hente fram
kjøpet, men lisensen du allerede har, virker fortsatt. Sletting fører aldri til at en lisens trekkes tilbake.

Sletter du HCG Connect-kontoen din, slettes ikke regnskapsopplysningene om kjøpene dine.

**Slik tar du kontakt:** skriv til [[FOUNDER: kontaktadresse for personvern]]. Har du kjøpt som gjest, ber vi deg vise
at du har tilgang til e-postadressen du kjøpte med, for eksempel med en engangskode. [[FOUNDER: bestem framgangsmåten
for gjester; det finnes ikke noe skjema for dem ennå]] Vi svarer innen en måned. Er saken komplisert, kan fristen
forlenges med inntil to måneder til, og da får du vite hvorfor innen den første måneden.

## 13. Klage

Mener du at vi behandler opplysningene dine i strid med regelverket, kan du klage til Datatilsynet
(www.datatilsynet.no). Bor du i et annet EØS-land, kan du også klage til tilsynsmyndigheten der. Vi setter pris på å
få rette opp feil først, men du trenger ikke kontakte oss før du klager.

## 14. Sikkerhet

E-postadresser og påloggingsnøkler er kryptert i databasen. Koder og øktnøkler lagres bare som hash. Lisenser og
betalingsmeldinger er signert, informasjonskapslene kan ikke leses av skript, antall forsøk er begrenset, og butikken
er bare tilgjengelig over HTTPS. Ingen systemer er helt sikre. Skjer det et sikkerhetsbrudd som sannsynligvis kan
skade deg, varsler vi deg og Datatilsynet slik loven krever.

## 15. Automatiserte avgjørelser

Vi tar ikke avgjørelser om deg som bare bygger på automatisert behandling og har rettsvirkning eller tilsvarende
betydelig virkning. Tilbakekalling etter full refusjon eller tapt tvist følger av refusjonen eller utfallet av
tvisten, som et menneske har bestemt. [[COUNSEL: bekreft, også for Stripes svindelkontroll]]

## 16. Barn

[[FOUNDER: bestem aldersgrensen for kjøp og for HCG Connect-kontoer]]

## 17. Endringer

Endringer i erklæringen publiseres på denne siden med nytt versjonsnummer og ny dato. Har en endring betydning for
hvordan vi bruker opplysninger du allerede har gitt oss, sier vi fra før den trer i kraft.
