# Progressionsanalys: underlag och beräkningar

Det här dokumentet beskriver progressionsgrafen på en övnings detaljsida. Att visa loggdata eller ändra ett filter skriver inte om historiska set. Från v163 skiljer vi på den enkla progressionsgrafen över loggad prestation (progressionChart) och strikt jämförbar statistik/rekord (buildAnalysis). Den befintliga prestationsformeln används; inga nya träningsfält eller mätvärden införs.

## Vilka pass och set ingår?

- Grafen avser **en övning**, vald period, passmall och registrerad historisk belastningstyp. Periodgränserna är inkluderande. Filtret Sedan ändring avgränsar dessutom från den valda utförandegränsens datum.
- Belastningstyp är frivillig. Standardgrafen visar den loggade utvecklingen även om typen saknas. Ingen historisk typ härleds eller sparas. Uttryckligen olika belastningssätt (extern vikt, kroppsvikt, assistans) ska inte blandas ihop som samma enhet. När belastningstyp väljs uttryckligen avgränsar filtret grafen.
- Passmall filtreras med stabilt mall-ID, inte namn. Alla pass inkluderar mallösa loggar i samma graf som övriga loggar för övningen. Val av en specifik mall inkluderar bara dess loggar. För kroppsvikts- och assistansövningar hålls olika registrerade extra-/assistansvikter isär.
- Set 1, Set 2 osv. väljer motsvarande faktiskt loggade setnummer. Samtliga set visar en serie per setnummer (inom samma övriga kontext). Specifik vikt kräver exakt matchning av sparad vikt. Dessa val filtrerar underlaget; andra, i sig giltiga set raderas inte och är inte automatiskt felaktiga.
- Bästa set väljer det högsta befintliga prestationsindexet för extern vikt, även när grafens mätvärde är vikt, reps eller RIR. Vid RIR-justerat index/uppskattat 1RM rankas setet med det RIR-justerade prestationsindexet. För kroppsvikt och assistans väljs flest reps inom varje enskild registrerad belastning; med RIR-justering används reps + RIR. Lika rankning behåller första matchande setet i loggens setordning. Bästa set betyder alltså inte nödvändigtvis högsta vikt eller flest reps över alla vikter. Undantag: vid total volym heter detta val Hela passet och summerar alla jämförbara, matchande set i passet.
- Vid RIR-justerad progression krävs individuell RIR på varje set som används. Oregistrerad RIR är aldrig 0; ett sparat 0 är giltigt. Övningsloggens eventuella äldre RIR på passnivå ersätter inte saknad set-RIR. Mätvärdet RIR utan justering använder endast faktiskt angivna värden.

## Täckning jämfört med förändring

Underlaget för grafen gäller urvalet ovan, inte hela träningsprogrammets pass. En logg med saknad frivillig belastningstyp behöver inte någon egen serie eller varning. Följande tabell beskriver den strikta jämförelsens interna täckning (buildAnalysis), inte den nya visningsgrafens underlag. Här är ett pass en loggning för den aktuella övningen. Motorn validerar först datum, övnings-ID och enskilda set (ändlig vikt ≥ 0 och positivt heltal reps); en logg behöver minst ett giltigt set.

I kodens `result.coverage` betyder:

| Fält | Betydelse |
| --- | --- |
| `totalWorkouts` | Giltiga passloggar i valt period-/mall-/belastningsurval, inklusive okänd historisk typ. |
| `comparableWorkouts` | Antal av dessa passloggar som ger minst en mätpunkt i grafunderlaget. |
| `selectedSets` | Set som matchar setnummer-/viktfiltret inom den valda kända belastningstypen, före mätvärdeskrav. |
| `comparableSets` | Matchande set som dessutom har ett giltigt värde för valt mätvärde och eventuell RIR-justering, före Bästa set-urvalet. |
| `eligibleSets` | Antal jämförbara set som faktiskt har valts till grafens mätpunkter. Hela passet räknar alla ingående set även om grafen har en summerad punkt per pass. |

Exempel: 8 jämförbara set i 4 pass, 4 valda set i läget Bästa set och ytterligare en passlogg med okänd belastningstyp ger **4 av 5 pass i grafen**. De fyra användbara men ej valda seten är inte ogiltiga. En passlogg kan sakna mätpunkt p.g.a. okänd belastningstyp, avsaknad av valt setnummer/vikt, saknad individuell RIR, inkompatibelt mätvärde eller annat saknat giltigt mätvärde. Om några men inte alla set i ett pass saknar ett tillämpligt värde kan passet fortfarande finnas i grafen. Motorns `excludedRir` avser saknad RIR vid RIR-justering; vid det rena RIR-mätvärdet räknas saknade värden som `excludedMetric`. Råa uteslutna loggar och deras orsaker kan visas i underlagsraden; de finns fortsatt i historiken.

## Exakt mätvärde

Formlerna i `analysis-engine.js` är oförändrade. Sätt `w` till faktiskt registrerad vikt i kg, `r` till reps, och `q` till individuell RIR **endast** när den tillämpliga RIR-justeringen är aktiv; annars används `r` utan justering.

| Mätvärde | Beräkning / enhet |
| --- | --- |
| Vikt | `w`, kg (faktiskt registrerad extern vikt, extra vikt eller assistans beroende på typ). |
| Repetitioner | `r`, reps. |
| Vikt + reps, extern vikt | `(w+1) × (1+r/30) − 1`, prestationsindex. Med RIR-justering ersätts `r` av `r+q`. Indexet är inte faktiskt lyft vikt eller 1RM. |
| Vikt + reps, kroppsvikt/assistans | `r`, eller `r+q` när RIR-justerad; jämför endast samma extra-/assistansbelastning. |
| Uppskattat 1RM | `w × (1+r/30)`, eller `w × (1+(r+q)/30)` med justering. Endast positiv extern vikt; uppskattningen är inte ett faktiskt lyft. |
| Volym | `w × r`, kg × reps, endast extern vikt. Hela passet summerar värdet för alla matchande set, vilket ger en punkt med antal ingående set i stället för en fiktiv vikt/reps/setnummer-kombination. Samtliga set visar separata serier. |
| RIR | Faktiskt registrerad individuell RIR. Saknad RIR utelämnas. |

Förändringen avser vald enhet och samma serie som huvudvärdet. Absolut skillnad är sista mätvärde minus första mätvärde. För Vikt + reps och Uppskattat 1RM visas procentuell skillnad `(sista−första)/första × 100` bara när första värdet är positivt; annars visas absolut skillnad. Formatering och avrundning sker i appen (kg-förändring till två decimaler, andra förändringar till en decimal) och den text som visas i fördjupningen måste vara identisk med grafens rubrikförändring. Exakta loggade vikt- och repsvärden, datum och setnummer för start- och slutpunkten visas som underlag; summerad volym visar i stället volym och antal set. En förändring på ett valt mätvärde säger inte i sig att en prestation blivit fysiologiskt bättre eller sämre.

## Utförandeförändringar och flera serier

Användarens daterade markeringar avgränsar jämförbarheten. En markering gäller från och med datumet, och flera markeringar samma dag skapar en gräns. Grafen kan visa flera utföranden men linjer och trendberäkningar går inte över gränsen. Aktivt utförande är den sista giltiga markeringen fram till det tidigaste av valt periodslut och dagens datum (eller utförandet före första markeringen). Om det saknas nya loggningar efter markeringen visas ingen påhittad förändring för det aktiva utförandet. Äldre punkter kan fortfarande visas i hela grafen.

I `phaseRenderAnalysis` i `app.js` väljs huvudserien bland de serier som har mätpunkter inom aktivt utförande:

1. Serien med senast daterade slutpunkt används.
2. Vid samma sista datum behålls första serien i motorns ordning (`analysis-engine.js` sorterar serier på etikett med språkanpassad numerisk sortering).
3. Inom serien följer mätpunkter datumordning och, vid samma datum, den ordning loggarna fick som indata till motorn. Datum utan klockslag kan inte bevisa en kronologisk ordning mellan flera pass på samma dag.
4. Rubrikens förändring beräknas från exakt `primary.points[0]` och `primary.points.at(-1)` om serien har minst två punkter. Med en punkt kan senaste resultat visas men ingen förändring; med noll punkter visas inget resultat i aktivt utförande.

Underlagsraden använder samma redan valda serie, start- och slutpunkter samt formaterade förändring som rubriken, inte en separat beräkning eller ett snitt av alla serier. Antalet pass bakom förändringen ska vara antalet distinkta logg-ID:n i denna serie, inte antalet set eller pass i hela grafen. Första och sista mätpunkt kan vara samma datum; det innebär inte automatiskt att mätvärdet är oförändrat. Om flera setnummer, belastningsnivåer eller registrerade utföranden finns i grafen, ska den aktuella seriens kontext framgå. Mallnamn hör till faktiskt vald logg eller uttryckligt filter, inte separata standardserier. `stats.first/last` gäller endast när det finns en enda aktiv serie och är därför inte ett alternativt underlag för rubriken.

Vid många punkter kan grafen förenklas visuellt. Rubrikens start/slut och underlag ska alltid bygga på hela den valda serien, inte på ett visuellt nedsamplat SVG-urval. Trendlinjen är ett rullande medelvärde av valt antal punkter inom respektive serie och ändrar inte den loggade start/slut-jämförelsen.

## Regressionstester

Både rena motortester och tester via verklig övningsvy behövs: vanlig extern vikt, flera set/mallar, filter och gränsdatum, en/ingen ny mätpunkt, okänd historisk typ, delvis saknad RIR och RIR = 0, summerad volym, kroppsvikt/assistans, identiska datum, datamängder som kräver visuell förenkling, svenska/engelska samt mobilbredder 320/360/390/430 px. Kontrollera att underlaget alltid förklarar exakt grafens rubriksiffra utan att ändra motor, sparade data, graf eller filter. Använd syntetiska träningsloggar; CI-rutinen finns i [.github/ci/README.md](.github/ci/README.md).

## Analysöversikt och favoritgenvägar (4.1)

Översikten använder befintliga favoritmarkeringar i Övningar, inte en separat lista eller ett nytt träningsfält. Kortet Övningsprogression visar högst tre favoriter, med senaste giltiga loggning i valt periodurval först; om inga favoriter finns används senast loggade övningar i urvalet. En favorit utan loggning i perioden får inte ett påhittat resultat. Alla övningar finns fortsatt på den grupperade, sökbara progressionssidan.

Översiktens förändring är en faktisk jämförelse mot senaste tidigare kompatibla prestation, **inte** grafens start-till-slut-förändring eller en styrkeprognos. Extern vikt jämförs vid samma repsantal när möjligt, annars reps vid samma faktiskt registrerade vikt. Historisk belastningstyp, passmall och utförande måste matcha; tidigare loggar kan ligga utanför valt datumintervall, vilket anges. Saknas en kompatibel tidigare prestation visas ingen jämförelse. Ett tryck på raden öppnar den befintliga övningsgrafen med dess egna valda filter.

Analysfilter är lokala inställningar, inte träningsdata eller nya molnsynkfält. Översiktens period och progressionens listfilter samt respektive övnings grafinställningar har egna tydligt synliga val. Relativa perioder återberäknas vid ny dag; ett giltigt anpassat intervall behåller sina datum. Inställningar som ännu inte applicerats i filterdialogen ska inte sparas.

## Historiskt: råvärdesvisningen i v162 (ersatt i standardgrafen v163)

Belastningstyp fortsätter vara frivillig. Avsaknad av registrerad typ får inte dölja en faktiskt loggad vikt eller repetition. `rawObservationChart` är en separat, läsbar visningsväg i analysmotorn. Den ritar registrerad vikt (eller reps vid valt repsmätvärde), utan prestationsindex, uppskattat 1RM, volym, trend eller rekordberäkning. Samma datum-, mall-, set-, vikt- och utförandeavgränsningar respekteras. Råserier hålls isär enligt historiskt registrerad belastningstyp, passmall och utförande; inget historiskt fält tilldelas i efterhand. För okänd belastningstyp och Bästa set används första matchande faktiskt loggade set, inte ett antaget bästa set. En mätpunkt visas som en punkt; flera lika värden i samma råkontext visas som en horisontell linje.

Den stora progressionens befintliga graf får visa råvärden automatiskt när ett grundmätvärde saknar jämförbara punkter men faktiskt loggade set finns. Om både jämförbara och ospecificerade loggar finns kan användaren växla till loggad vikt/reps utan att ändra filterinställningen. För explicit val av avancerat mätvärde förblir korrekt tomläge synligt när underlag saknas; råvyn kan väljas separat. Ett helt tomt filterurval kan återställas med ett uttryckligt tryck. Rådatavyn är märkt och visar separat täckning. Ingen rålinje används för rubrikens automatiska förändring, jämförbar statistik eller PR. Minigrafer använder också råvärden när en jämförbar trend saknas, med tydlig visuell skillnad.

Progression per set visar faktisk rep-skillnad (t.ex. +1 rep) vid samma loggade vikt och motsvarande setnummer, samma mall och utförande även om typ saknas. Skillnaden är neutral och märkt som loggad skillnad, inte säker prestationsjämförelse. Vid olika loggade vikter visas råvärden utan vilseledande differens. Bekräftat olika mallar, belastningstyper eller utföranden jämförs inte; befintlig strikt jämförelse med tidigare kompatibelt pass behålls om sådan finns. Träningsdata och historiska metadata, synk och backup förblir oförändrade.

## Enkel standardgraf (v163)

- Standardvärdet Vikt + reps visar loggad prestation med det befintliga prestationsindexet för extern/ej angiven belastning. Exakta kg och reps visas vid punkten; indexet är ett beräknat jämförelsevärde, inte lyft kg, faktiskt rekord eller säker fysiologisk styrkeökning. Separata vikt- och repsfilter är valfria.
- En logg ger en punkt, lika prestation ger en horisontell linje, fler reps vid samma vikt eller högre vikt vid samma reps ger högre index. Alla pass inkluderar även äldre mallösa loggar; specifikt mallval matchar exakt. Frivillig metadata skapar inte egna serier eller återkommande varningar.
- Daterade utförandeändringar avgränsar serierna. Explicit olika belastningssätt och olika kroppsvikts-/assistansbelastningar hanteras utan enhetsblandning. Avancerade mätvärden som kräver känd belastning eller faktiskt registrerad RIR får inte fabriceras från saknade värden.
- progressionChart är en separat visningsberäkning. buildAnalysis, historisk rekordberäkning och andra strikta jämförelser ändras inte. Ingen data skrivs om; synk och backup av träningsdata påverkas inte. Tidigare filter där en implicit belastningstyp hade sparats återgår en gång till Alla belastningstyper, eftersom tidigare version inte kunde skilja automatiskt och uttryckligt val. Övriga filter bevaras; från v163 sparas uttryckliga typval separat i den lokala profilens filterminne.
- Progression per set visar den närmaste användbara föregående loggens faktiska skillnad. I Alla pass kan en mallös logg jämföras med en mallkopplad när övrigt underlag stämmer, utan att tillskriva den någon mall. Två olika uttryckligt angivna mallar, olika kända belastningssätt och utförandegränser jämförs inte; vid valt mallfilter används exakt den valda mallen. Skillnader med ofullständig kontext är neutrala loggskillnader, inte bekräftade rekord.
