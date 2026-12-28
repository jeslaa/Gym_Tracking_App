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
- Fungerar offline efter första besöket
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
All data lagras lokalt på mobilen (i webbläsarens lagring), inte på någon server. Rensar du webbläsardata eller byter mobil försvinner loggen om du inte först exporterat en backup via appens export/import.

## Testa lokalt
```bash
cd gym-pwa
python3 -m http.server 8000
```
Öppna sedan http://localhost:8000 i webbläsaren.
