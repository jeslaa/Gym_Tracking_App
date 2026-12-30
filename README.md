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

## Säkerhetsdrift (v116–v117)

**Deployordning:** Kör `sync-schema.sql` mot den befintliga D1-databasen före v116. Migrationen är additiv och kan köras igen; befintliga konton blir verifierade utan att pågående verifieringar ändras. Kontrollera sedan registrering, e-postverifiering, synk och lösenordsåterställning. Publicera inte v117 förrän krypteringsnyckeln är sparad.

### Krypterad synk

I Cloudflare, Worker **gymlogg-sync → Settings → Variables and Secrets**, lägg till **Secret** `SYNC_ENCRYPTION_KEY`, en slumpmässig 32-byte-nyckel kodad som standard-Base64 (generera lokalt och spara en säker kopia). Skriv aldrig nyckeln i en fil som pushas till GitHub. Behåll även de befintliga Brevo-inställningarna och DB-bindningen.

Nya synkblobbar skrivs som binära AES-256-GCM-poster med en unik 12-byte-nonce och autentiserad användar-ID/revision. Äldre JSON-rader kan läsas och krypteras nästa gång de skrivs. Felaktig nyckel eller manipulerad krypterad data orsakar ett synkfel i stället för att tolkas som tom data. Äldre Worker-versioner kan **inte** läsa krypterade poster: återställ aldrig till en Worker som saknar dekryptering när v117 väl har använts. Byt inte nyckeln utan en planerad och verifierad omkryptering.

### Daglig D1-backup med 30 dagars lagring

D1 Time Travel räcker som extra återställningsskydd, men Free har sju dagar. För 30 dagar använder Gymlogg en schemalagd, krypterad SQL-export till en privat R2-bucket. Ingen klient kan läsa backupfilerna; Worker har ingen HTTP-rutt för backup eller återställning.

1. Skapa privat Standard-bucket `gymlogg-backups` i R2 (ingen offentlig URL). Sätt en lifecycle-regel med prefix `gymlogg/` och expiration efter 30 dagar. R2 är kostnadsfritt inom de inkluderade användningsgränserna; kontrollera storage och fakturering vid tillväxt.
2. Skapa en Cloudflare API-token med D1 Edit för rätt konto, med minsta möjliga behörighet. Lägg den som Worker-secret `D1_EXPORT_API_TOKEN`. Lägg kontots identifierare i `D1_ACCOUNT_ID` och databasens identifierare i `D1_DATABASE_ID` (icke-hemliga variabler).
3. Bind R2-bucket som `BACKUP_BUCKET`. Lägg till Cron Trigger `0 3 * * *` (03:00 UTC). Behåll DB, `RESET_FROM_EMAIL`, workers_dev och observability. **Ersätt inte** det genererade Wrangler-byggkommandot. Om bygget genererar wrangler.toml ska R2-bindningen och Cron läggas till i dess befintliga konfiguration utan att ta bort andra fält. Lägg till, inte ersätt, eventuella befintliga triggers:

```toml
[[r2_buckets]]
binding = "BACKUP_BUCKET"
bucket_name = "gymlogg-backups"

[triggers]
crons = ["0 3 * * *"]
```

Lägg de två ID-variablerna i befintlig `[vars]`-sektion; behåll RESET_FROM_EMAIL. Secret-värden ska aldrig finnas i TOML.

4. Verifiera första Cron-körningen i Workers Logs och att dagens `gymlogg/YYYY-MM-DD.sql.aesgcm` finns i R2. Exporten använder D1:s konsekventa SQL-export (som tillfälligt kan pausa databasfrågor), väntar på att den blir klar, krypterar arkivet och skriver det till R2. Den raderar äldre kopior inom exakt detta prefix först efter att dagens kopia finns. Vid fel behålls tidigare kopior, körningen markeras misslyckad: kontrollera loggarna. Exporter över 32 MiB avbryts avsiktligt för att respektera gratis-Workerns minne; vid större databaser krävs en anpassad backupstrategi. Inget automatiskt återställningsanrop finns.

Källor: [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [D1 export API](https://developers.cloudflare.com/api/d1/methods/export/), [R2 lifecycle](https://developers.cloudflare.com/r2/buckets/object-lifecycles/), [R2-priser](https://developers.cloudflare.com/r2/pricing/).

### Verifiera en backup och planera återställning

Hämta en krypterad backup från den privata bucketen till en säker lokal katalog. Behåll datumet i filnamnet exakt. Läs in nyckeln utan att visa den eller lägga den i shellhistorik, exempelvis i Bash:

```bash
read -rs SYNC_ENCRYPTION_KEY
export SYNC_ENCRYPTION_KEY
node backup-decrypt.mjs YYYY-MM-DD.sql.aesgcm restore.sql
unset SYNC_ENCRYPTION_KEY
```

Testimportera bara till en **ny testdatabas**, kontrollera radantal, autentisering, schemat och dekrypterad synk. Verktyget skriver endast den autentiserade SQL-filen lokalt, aldrig till D1. SQL-filen innehåller känslig kontodata och måste skyddas och raderas efter test. Historiska backuper innehåller historiska kontorader fram till att kopian löper ut. Vid verklig återställning måste man förhindra att raderade konton återuppstår, återkalla alla gamla sessioner/återställnings- och verifieringslänkar och verifiera den nya databasen innan en separat, uttryckligt godkänd produktionsmigrering.
