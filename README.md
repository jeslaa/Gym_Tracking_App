# Gymlogg

En PWA för Android/Chrome där du trackar dina gymövningar med set, reps och vikt och följer progressionen över tid.

## Funktioner
- Stoppur som egen flik med varvtider
- Snabblogga från övningskort och redigera övningar/pass med ångra vid radering
- Översikt med alla övningar och mini-progression; tryck på en övning för detaljvy
- Muskelgrupper via bottennavigation: Bröst, Rygg, Ben, Axlar, Armar, Mage och Övrigt, med övningarna under varje grupptitel
- Mjuk linje-/areachart för progression per övning
- Modernt, stilrent mobil-UI med snabb loggning
- Snabbval för vanliga övningar, set förifyllda från förra passet och +/- för reps/vikt
- Logga övning, set, reps och vikt
- Se historik per övning
- Progression över tid (graf/bar)
- Gratis gästläge utan konto; träningsdata sparas lokalt. Konto är valfritt för molnsynk och fungerar även offline med en giltig sparad session.
- Uppdatering direkt i appen när en ny version finns
- Export/import som backup

## Viktigt: hosting krävs för installation
Den hostade versionen finns på https://jeslaa.github.io/Gym_Tracking_App/. För att installera en egen kopia som PWA på mobilen måste mappen ligga på en HTTPS-adress (service workers och installation kräver HTTPS, utom på `localhost`).

## Deploya mappen
Lägg upp hela den här mappen (`gym-pwa/`) hos valfri statisk host, t.ex.:
- **Netlify Drop:** dra och släpp mappen på app.netlify.com/drop
- **GitHub Pages:** pusha mappen till ett repo och aktivera Pages
- **Vercel:** importera mappen/repot och deploya

Kontrollera att `index.html`, `manifest.webmanifest`, `sw.js` och ikonerna ligger i roten av den publicerade adressen.

## Installera på Android (Chrome)
1. Öppna den publicerade HTTPS-adressen i Chrome på mobilen.
2. Tryck på menyn (⋮) och välj **Installera app** (eller **Lägg till på startskärmen**).
3. Bekräfta — Gymlogg hamnar som egen app på hemskärmen.

## Uppdatera appen
Appen söker automatiskt efter nya versioner. När en uppdatering finns visas bannern **Ny version tillgänglig** — tryck på **Uppdatera nu** så laddas appen om med den nya versionen. Du kan också söka manuellt med **Sök uppdatering** under **Säkerhetskopiera**. Din träningsdata ligger kvar lokalt på mobilen vid uppdatering.

Första övergången till den här versionshanteringen kan kräva en manuell omladdning eller att du stänger och öppnar appen en gång. Därefter sköts uppdateringar direkt i appen.

## Data och backup
Träningsdata lagras lokalt på mobilen. Du kan använda appen gratis utan konto; registrering och inloggning är valfritt för att synka mellan enheter. Registrering, inloggning och synk kräver uppkoppling. En giltig sparad session fungerar offline. Utloggning eller utgången session tar inte bort lokal träningsdata. På en enhet med ett befintligt konto får gäster en separat lokal profil så att kontots data inte visas. Export/import finns som backup även i gästläget.

## Testa lokalt
```bash
cd gym-pwa
python3 -m http.server 8000
```
Öppna sedan http://localhost:8000 i webbläsaren.

## Garmin-översikt (Forerunner 165)

Gymlogg hämtar Garmin-data via en privat Cloudflare Worker-proxy, eftersom Garmin Personal API inte tillåter direkta webbläsaranrop från GitHub Pages och API-nyckeln aldrig ska ligga i appen.

1. Skapa en Personal API-nyckel i Garmin Connect Web under Settings → Personal API Key. Spara den som ett lösenord; den visas bara en gång.
2. Skapa en Cloudflare Worker och klistra in `garmin-worker.js`.
3. Lägg till Worker-secrets: `GARMIN_API_KEY` (Garmin-nyckeln) och `APP_TOKEN` (en egen lång slumpsträng).
4. Deploya workern och kopiera dess HTTPS-adress.
5. I Gymlogg: öppna Garmin-fliken, klistra in proxy-adressen och samma `APP_TOKEN`, spara och tryck Uppdatera Garmin.

Data uppdateras efter att klockan synkat till Garmin Connect. Gymlogg cachar senaste översikten lokalt och auto-uppdaterar om den är äldre än 6 timmar.

## Designsystem

Se [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md) för de gemensamma designvariablerna, semantiska knappklasserna och mobilkraven. Bevara den mörka visuella identiteten och använd gemensamma komponenter för nya UI-ändringar.

## Progressionsanalys

Se [ANALYSIS.md](ANALYSIS.md) för hur grafens urval, jämförbarhet, mätvärden och förändringsunderlag beräknas.
