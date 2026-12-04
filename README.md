# 🌌 EDH Playgroup

Een zelf-gehoste, mobielvriendelijke webapplicatie voor het bijhouden van Magic: The Gathering Commander (EDH) potjes, decks, wincondities en uitgebreide statistieken.

## Frontend-indeling

- `templates/index.html` bevat de HTML-weergave.
- `static/css/style.css` bevat de styling.
- `static/js/state.js` en `static/js/shared-ui.js` leveren gedeelde status en weergavehulpen.
- `static/js/decks.js`, `static/js/games.js`, `static/js/stats.js`, `static/js/votes.js`, `static/js/random-deck-picker.js` en `static/js/auth.js` bevatten de bijbehorende features.
- `static/js/bootstrap.js` start de app nadat de andere scripts geladen zijn.

De scripts worden als klassieke scripts in vaste volgorde geladen, zodat bestaande inline HTML-handlers blijven werken. De Docker-image neemt de CSS, iconen, background en JavaScript-bestanden expliciet op; Docker Compose blijft alleen de database persistent mounten.

Een nieuw deck start op powerlevel 2 en de eigenaar kan dit bij registratie aanpassen. In de Vote-tab kiest een speler eerst een deckeigenaar en ziet daarna alleen diens actieve decks. Iedere stem wordt toegevoegd aan een append-only logfile; voor het huidige powerlevel telt per niet-eigenaar alleen diens nieuwste stem mee. Het zichtbare powerlevel is het gemiddelde van die stemmen, naar boven afgerond. Zolang er geen stemmen zijn, blijft het ingestelde deckpowerlevel staan. In de persoonlijke statistieken toont de tegel per deck het huidige powerlevel en de nieuwste stemmen. Ook toont hij het gemiddelde van ieders nieuwste stem over alle decks van de geselecteerde speler. Klik op een commander om de volledige stemgeschiedenis in een grafiek te bekijken.

## Vereisten op de Host Server
- Een standaard Linux-server (of Windows/macOS met Docker Desktop).
- **Docker Engine** (v20.10+) en **Docker Compose** (v2.0+).
- Er zijn **geen** lokale Python-, pip- of database-installaties nodig op de host.

---

## Snelstart (Nieuwe Installatie)

1. **Kopieer het `.env.example` bestand naar `.env`:**
   ```bash
   cp .env.example .env
   ```
2. **Open `.env` en stel zelf een sterk `INITIAL_PASSWORD` in.** Dit wordt gebruikt als pod-wachtwoord om persoonlijke accounts aan te maken of te herstellen. Voor bestaande databases worden accounts aangemaakt voor alle geregistreerde deckeigenaren; iedereen logt eerst in met `edh1234` en stelt daarna een eigen wachtwoord in. Het pod-wachtwoord is nodig voor een wachtwoordreset en voor het toevoegen van nieuwe accounts.
3. **Start de applicatie:**
   ```bash
   docker compose up -d
