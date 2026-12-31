# Perearsti teatmik

Kiirotsing perearsti töös vajalike koodide, piirhindade, fondide, sõeluuringute, haigus- ja hoolduslehtede, tervisetõendite, vaktsineerimise, retseptide, e-konsultatsiooni, patsiendi hüvitiste, abivahendite ja juhi tervisenõuete kohta, lisaks koolivaheajad, patsiendi küsimustike ja päevikute otselingid, koloskoopia ja gastroskoopia ettevalmistusjuhendid ning kõigi kinnitatud ravijuhendite otselingid koos valitud lisadega. Näitab ka, mis allikates viimasel ajal muutus või peagi muutub. Töötab brauseris ja pärast esimest avamist ka võrguta.

Avalehe kohal on vahelehed: „Avaleht“ (kõik), „Uus 2027“ (kõigi 2027. aasta muudatuste kokkuvõte teemade kaupa failist `build/uus2027.json`, tähtsamad ees, ja 2027. aastal jõustuvate redaktsioonide loend, mis täieneb ise), „Rahastus“ (fondid, pearaha ja lisatasud, kvaliteedisüsteem, sõeluuringud, loetelu ja metoodika muudatused), „Seadused ja nõuded“ (igapäevatöö reeglid, abivahendid, meditsiiniseadmed, teiste aktide muudatused), „Küsimustikud ja infolehed“ (teemakaardirühmad „Küsimustikud ja päevikud“ ja „Infolehed patsiendile“, kasulikud lingid) ning „Ravijuhendid“ (lisa pildina, tabeli või kokkuvõttega juhendid, kõik ravijuhendid ja käsitlusjuhendid nimekirjana, valitud tegevusjuhendid väljastpoolt ravijuhend.ee-d, patsiendijuhendid ja antimikroobse ravi rakendus). Vaheleht määrab, mida näidatakse ilma otsinguta ja millised kategooriakiibid on reas; otsing otsib alati kõigist andmetest. Vahelehe saab avada aadressiga `?tab=uus`, `?tab=rahastus`, `?tab=noud`, `?tab=kys` või `?tab=rj`. Kitsal ekraanil (alla 390 px) keritakse vahelehtede rida külgsuunas ja valitud vaheleht keritakse nähtavale. Vahelehtede seadistus on `app.js` konstantides `TABS`, `TAB_CHIPS`, `KYS_GROUPS` ja `RAHASTUS_SRC`.

**Rakendus:** https://immot1-max.github.io/perearsti-teatmik/

## Telefonivaade

Kuni 640 piksli laiusel ekraanil avab „Filtrid“ kategooriad ja fondid. „Ainult perearstiabi“ jääb avalehel ja rahastuse vahelehel kohe nähtavaks. Valitud filtri nime kõrval olev × eemaldab filtri ja säilitab otsingusõnad. Enter sulgeb pärast otsimist ekraaniklaviatuuri.

Lemmikutele järgnevad neli kiirvalikut, kuni kaks lähenevat ja kaks viimast jõustunud muudatust ning lahtivõetavad teemad. „Kõik muudatused“ avab täisloendi. Andmete seisu ja allikad leiab teemade alt.

## Minu lemmikud

Tärn lisab kirje avalehe algusse või eemaldab selle sealt. Tärn on teenuste, analüüside, teemakaartide, ravijuhendite, kvaliteedisüsteemi jaotiste, sõeluuringute, sätete, abivahendite ja meditsiiniseadmete juures. Esmalt kuvatakse kuni kuus viimati lisatud lemmikut. Nupp „Näita kõiki“ avab ülejäänud.

Valikud salvestatakse selles brauseriprofiilis (`localStorage`, võti `teatmik-favorites-v1`). Sama profiili teised kasutajad näevad neid samuti. Seadmete vahel sünkroonimist ei ole. Kui salvestamine on blokeeritud, töötab valik kuni lehe uuesti laadimiseni. Salvestatakse kirje tunnus, analüüsi puhul ka proovimaterjal. Andmeuuenduse järel võetakse nimetus ja hind uuest andmefailist. Puuduva tunnusega kirjet ei asendata teisega.

## Mis seal on

| Allikas | Mida sealt võetakse |
|---|---|
| Tervisekassa tervishoiuteenuste loetelu | Kõik koodid ja piirhinnad, rakendamise tingimused, perearstiabi peatükk |
| Tasu maksmise kohustuse ülevõtmise kord ja metoodika | § 6 fondid (uuringufond kuni 37%, tegevusfond raviarvega lisaks, teraapiafond kuni 13%, mida tasutakse ainult siis, kui teenust osutab perearsti enda äriühing või FIE, § 6 lg 9), perearstiabi peatükk (§ 4–8¹); lisa „Teenuste standardkulu komponendid“ (iga koodi ressursid, sh arsti minutid) ja e-konsultatsiooni saatekirja nõuete lisad erialade kaupa |
| Abivahendite loetelu, tõendi ja kaardi andmed | Määruse tekst ja lisa (abivahendite loetelu) |
| Mootorsõidukijuhi tervisekontroll ja tervisenõuded | Kogu määruse tekst |
| Metoodika § 8 ja Tervisekassa kvaliteedisüsteemi leht | Kvaliteedisüsteemi kriteeriumid, koodid, punktid ja lisapädevuste koodiloetelud; Tervisekassa uusimad juhendid |
| Tervisekassa meditsiiniseadmete loetelu (tervise- ja tööministri määrus nr 86) | 64 rühma: hüvitamise tingimused (§ 4–63⁴), alarühmad ja tooted koos piirhindadega; rühmakoodid 9MS failist `build/ms_ryhmakoodid.json` |
| SYNLABi hinnakiri (tervishoiuteenuse pakkujale) | Analüüsi nimi, lühend, Tervisekassa kood ja hind; analüüsilt koodini ja koodilt analüüsideni |
| Terviseportaal: vähi sõeluuringud | Rinna-, emakakaela- ja soolevähi sõeluuringu vanus, intervall ja jooksva aasta sünniaastad; koodid ja raviarve info failist `build/soeluuringud.json` |
| Tervisekassa: kopsuvähi sõeluuring | Tegevusjuhendi link ja lehe uuendamise kuupäev; sihtrühm ja kodeerimine failist `build/soeluuringud.json` |
| Riigi Teataja: töövõimetus | Ravikindlustuse seadus § 50–62, TTOS § 12², 12⁴, 12⁵, töövõimetuslehe määrus |
| Riigi Teataja: tervisetõendid | Relvaseadus § 35, 35¹ ja relvaloa tervisekontrolli määrus, abipolitseiniku seadus § 6 ja määrus, Kaitseliidu seadus § 28, kaitseväe tervisehindamise määrus, NETS § 13; päästeseadus § 9, 33, 34, vabatahtliku päästja ja abidemineerija kutsesobivuse määrus § 10, 11, 17 ning päästeteenistujate kutsesobivuse määrus § 13, 14, 18 (I grupi tervisenõuded ja tervisekontrolli tegija) |
| Riigi Teataja: nakkushaigused ja vaktsineerimine | Nakkushaiguste määrus, TIS-i põhimäärus § 5, NETS § 8, 10, 21, immuniseerimiskava koos lisadega, immuniseerimise korraldus |
| Riigi Teataja: töökorraldus ja nimistu | Perearstiabi töökorralduse määrus (nr 14), nimistu määrus (nr 47), TTKS § 4³, 7, 8, 8¹, 35 |
| Riigi Teataja: tervishoiuteenuse osutamisel osalejad | Määrus „Tervishoiuteenuse osutamisel osalevad isikud ja tervise infosüsteemile juurdepääsu ulatus“ § 2, 3 (arst-resident, abiarst, juurdepääs TIS-ile) |
| Riigi Teataja: ravimid ja hüvitised | Ravimite väljakirjutamise määrus § 2 (pereõe retseptiõigus, kogused, korduvretsept, bensodiasepiinid), RaKS § 29, 33, 33¹, 41, 42, 44, 49¹, 69, 70, 72; tervishoiuteenuste loetelu § 77 ja § 80 (hambaravi- ja proteesihüvitis) |
| Riigi Teataja: meremehe tervisenõuded | Meremehe ja mereõppeasutusse õppima asuja tervisenõuete määrus § 5, 6, 7, 12, 13 |
| Riigi Teataja: koolivaheajad | Haridus- ja teadusministri määrused nr 45 (2026/2027) ja nr 36 (2027/2028–2029/2030, jõustub 01.09.2027); tabel teemakaardil „Koolivaheajad“, ülevaatuse meeldetuletus 01.09.2027 |
| Küsimustikud, päevikud ja patsiendi infolehed | Otselingid ja kasutusreeglid: EEK-2 ja Peaasi enesetundetest, SNAP-IV-26, unepäevik ja uneküsimustikud (Epworth, STOP-BANG, ISI, PSQI), peavalupäevik ja testid, urineerimispäevikud ja IPSS, AUDIT ja nikotiinisõltuvuse test; rühmas „Infolehed patsiendile“ koloskoopia ja gastroskoopia ettevalmistusjuhendid haiglate kaupa (Kliinikum, ITK, Medicum, Tervisekassa, Regionaalhaigla, LTKH) koos dieedi erinevustega; eesti, vene ja inglise keeles, kui olemas. Linkide kättesaadavust kontrollitakse igal kuul |
| Haiglate perearstilehed ja Tervisekassa kontaktitabel | Kaart „Haiglad perearstile“: PERH, ITK, LTKH, Kliinikumi, IVKH, Pärnu, Viljandi, Narva Haigla, HNRK, Tallinna Lastehaigla, Rakvere Haigla, Confido ja Meliva perearstile mõeldud lehed ja kontaktid, Tervisekassa lehe „Erialapõhised tingimused ja nõuded“ e-konsultatsiooni kontaktisikud ning ülejäänud haiglavõrgu haiglate üldkontaktid (käsitsi kontrollitud 26.11.2026). Lehtede kättesaadavust ja uuendamise kuupäeva kontrollitakse igal kuul; kontaktid uuenevad käsitsi |
| Tervisekassa: hüvitiste võrdlustabel | Haigus- ja hoolduslehe põhjused, kes maksab, määr, kestus ja päevane ülempiir (loetakse igal kontrollil) |
| Perearstiabi lepingu lisad ja kodeerimisjuhendid 2027 | Kaart „Leping 2027“: teenuse osutaja tunnuse kontroll koodide kaupa, pearahasiseste koodide kodeerimine, lahangu arve, lisatasude kord. Koodid, mida Torus veel ei ole (9055–9057), on failis `build/lepingu_koodid.json` |
| Toru (Tervisekassa) | Hinna kehtivuse algus, eelmine hind, koodid, mida loetelu tabelites ei ole |
| Sotsiaalkindlustusamet | Lingid juhenditele ja vormidele |
| ravijuhend.ee | Kõik RJNK kinnitatud ravijuhendid ja käsitlusjuhendid: kood, kinnitamise ja avaldamise kuupäev, erialad, võtmesõnad (otsingus sünonüümid), lisade otselingid, kogu juhendi PDF ja patsiendijuhend; valitud lisad pildina |
| Tegevusjuhendid väljaspool ravijuhend.ee-d | „Lähisuhtevägivalla käsitlus perearstiabis“ (IMPACT, TÜ tõenduspõhise praktika keskus, versioon 2.0, 16.10.2026, justdigi.ee): lisade otselingid, lisa 1 (käsitlusalgoritm) ja lisa 2 (edasise abi korraldus) pildina, käsitsi kokkuvõte koos kontrollitud õigusviidetega |

## RHK-10 otsing

Üldotsing näitab kuni kolme vastet. Filtriga „RHK-10“ saab otsida ainult loendist, näiteks `E11`, `E119`, `E11.9`, `astma` või `krooniline neeruhaigus`. „Kopeeri“ kopeerib ainult koodi. Kolmekohaline kood võib olla täpsemate alamkoodidega rühm. Otsing ei kontrolli diagnoosikoodi sobivust raviarvele.

Allikas on [TEHIKu RHK-10 versioon 11.0.0](https://teabekeskus.tehik.ee/et/loendid/rhk10/11.0.0). 37 205 nimetust ja koodi laaditakse eraldi failist `data/rhk.json` esimesel vajadusel. Otsing toimub seadmes. Võrguühenduseta kasutamiseks ava esmalt mõni RHK-10 otsing võrgus, kui brauseris on teatmiku teenindustöötaja aktiivne.

Loendil on eraldi versioon. Uuendamiseks kontrolli [TEHIKu versioone](https://teabekeskus.tehik.ee/et/loendid/rhk10), muuda eraldi harus versiooni ja terviklikkuse kontrolle failides `build/rhk.py` ja `app.js` ning uuenda teste ja vahemälu versiooni. Käivita `python build/rhk.py` või töövoog „RHK-10 loend“ selles harus. Kontrolli erinevusi enne liitmist. Päevane õigusaktide kontroll RHK-10 loendit ei muuda.

## E-konsultatsiooni kontrollnimekiri

Otsi näiteks „kardioloog e-konsultatsioon“ või vali e-konsultatsiooni teemakaardil eriala. Kaart näitab suunajat, metoodika lisa linki ning õigusaktide viimase kontrolli kuupäeva. Märkeruudud on abiks saatekirja ülevaatamisel. Neid ei salvestata ega saadeta. Eriala vahetus või kaardi sulgemine kustutab märked.

„Kopeeri saatekirja põhi“ kopeerib tühjad väljad valitud eriala jaoks. Patsiendi andmed lisa alles terviseinfosüsteemis. Põhja väljad on töövahend ja üksikud näited võivad olla asjakohased ainult osal juhtudest. Suunamise täpsed nõuded, uuringute tähtajad ja erandid kontrolli alati lingitud lisast.

Ehitaja eraldab metoodika XML-is olevatest PDF-idest suunamise tingimused ja saatekirja nõuded enne eriarsti vastuse osa. Väljavõte on seotud lisa täpse URL-iga. Kui lisa struktuuri ei tunta ära, andmefail on varasem või redaktsiooni tähtaeg on möödas, kuvab kaart hoiatusega meelespea ja PDF-i lingi. Redaktsiooni vahetumisel kontrolli ka lühikesi erialapõhiseid välju (`EK_FIELDS`). Reaalsete lisade lisatest kasutab ehitaja XML-vahemälu või Riigi Teataja võrguühendust (`TEST_RT_LISAD=1 pytest tests/test_ekons_live.py`).

## Mis muutus

Teenuse otsingureal kuvatakse lähim avaldatud muudatus, avatud kaardil kõik teadaolevad tulevased muudatused kuupäevade ja viidetega. Fondist eemaldamine ja teise fondi lisamine sama redaktsiooni piires on üks üleminek. Kehtiv hind ja fond tulevad endiselt praegusest andmefailist. Jõustumiskuupäeva saabudes palub vana andmefail kontrollida algallikat. Täpne koodiotsing näitab ka avaldatud muudatust, mille kohta kehtivat teenusekaarti veel pole.

Vaade „Mis muutus (seadused ja määrused)“ (avalehel ja kategooriana) võrdleb iga jälgitava seaduse ja määruse viimase 12 kuu jooksul jõustunud ja Riigi Teatajas juba avaldatud tulevasi redaktsioone eelmisega (`build/muutused.py`):

- tervishoiuteenuste loetelu: uued ja kadunud koodid, hinna- ja nimetuse muutused (linnuke „Ainult perearstiabi“ kehtib ka siin);
- tervishoiuteenuste loetelu: tabeli tingimuste veerg (alates 03.01.2027) on koodi kirjes reeglina; määruse tagasiulatuv rakendamine on kirjes märgitud;
- metoodika: fondidesse lisandunud ja neist välja jäänud koodid ning muutunud sätted (§ 8 koos tabelitega);
- abivahendite ja meditsiiniseadmete loetelu: muudetud, uued ja kadunud read;
- teised aktid: jälgitavate paragrahvide muutunud lõiked, varasem ja uus sõnastus koos esile tõstetud muutustega;
- kõigil aktidel: uued, muudetud ja kehtetuks tunnistatud lisad.

Tervishoiuteenuste loetelu antakse aasta jooksul välja uue aktina; eelmise akti grupp on failis `build/sources.json` väljal `eelmised` ja skript lisab selle automaatselt, kui akt asendatakse.

## Mis on hinnas

Teenuse koodi juures on plokk „Mis on hinnas“: metoodika lisa „Teenuste standardkulu komponendid“ (2026. aastal lisa 3) järgi iga ressurss (personal minutites, ruumid, seadmed, materjalid, muud kulud), selle keskmine maht ja ühiku maksumus. Ülal on kokku arsti aeg minutites. Komponentide summa võib piirhinnast veidi erineda. Lisa PDF (üle 300 lehekülje) parsitakse `build/met_lisad.py` abil ja tulemus hoitakse vahemälus redaktsiooni ID järgi.

## Tagasiside

Otsingutulemuste all saab anda tagasisidet. Teemakaardil on lisaks link „Teata ebatäpsusest GitHubis“. Vormi eeltäidetakse ainult avaliku kaardi tunnus. GitHubi teated on avalikud. Ilma kontota saab kopeerida tagasiside põhja ja edastada selle autorile ise. Ära sisesta patsiendiandmeid otsingusse ega tagasisidesse.

## Kuidas andmed uuenevad

GitHub Actions käivitab kontrolli iga päev kell 01.17 UTC ehk Eesti aja järgi talvel kell 03.17 ja suvel kell 04.17 (`.github/workflows/uuenda.yml`). Skript `build/build.py` küsib Riigi Teataja avalikust liidesest iga akti kehtiva redaktsiooni. Kui midagi on muutunud, ehitab ta `data/data.json` uuesti, salvestab selle ja avab selles repos *issue*, kus on muudatuste kokkuvõte (GitHub saadab selle kohta e-kirja). Kontrolli saab käivitada ka käsitsi: Actions → Andmete kontroll → Run workflow.

Kui midagi ei muutunud, salvestab kontroll ainult oma kuupäeva (`data/version.json`, väli `checked`). Rakenduse avalehe jaotises „Andmete seis“ on seetõttu kaks kuupäeva: millal andmed viimati muutusid ja millal neid viimati kontrolliti. Päises on seadmes avatud versiooni kontrollikuupäev. Kui viimasest kontrollist on möödas üle seitsme päeva, ilmub hoiatus kõigis vaadetes. Kui andmefailis märgitud redaktsiooni lõpp on möödas või uue redaktsiooni algus on käes, ilmub hoiatus kohe Eesti kuupäeva järgi. See toimib ka võrguta ja juhul, kui GitHubi töö hilineb.

Enne avaldamist läbivad uued andmed kaks kontrolli. Avaldamise värav võrdleb uut andmefaili eelmisega: kui teenuseid, fonde, sätteid, hindu või muud sisu on märgatavalt vähem (tavaliselt tähendab see, et allika kuju muutus ja skript ei leia enam osa andmeid), jäävad avaldatud andmed alles ja repos avatakse veateade. Kui kahanemine on tegelik, käivita kontroll käsitsi ja märgi „Luba andmete kahanemine“. Seejärel käivitatakse rakendus uute andmetega testkeskkonnas (`tests/smoke.js`); kui mõni vaade ei avane, andmeid ei avaldata.

Tervishoiuteenuste loetelu antakse aasta jooksul välja uue aktina (2026. aastal 01.01, 01.04 ja 01.07). Skript tuvastab, kui akt on kehtetuks tunnistatud, ja liigub asendava akti juurde.

Rakendus kontrollib iga avamise ajal, kas uuem andmeversioon on olemas, ja laeb selle alla. Uuenduse korral kontrollitakse versiooni tunnust ja ehitusaega enne kuupäeva salvestamist. Võrguta kasutatakse viimati laaditud andmeid. Avatud rakendus kontrollib uut versiooni ka päeva vahetumisel ja üldjuhul kuue tunni järel. Kui uuendus jäi pooleli või mõni redaktsioon on aegunud, korratakse kontrolli 15 minuti järel.

### Uue redaktsiooni jõustumine

- **Eelproov** (`build/eelproov.py`): kui andmed muutusid, ehitab töövoog need ajutises kaustas ka järgmise jõustumispäeva seisuga ja kontrollib väravat ning rakendust. Tulemus on teate „Teatmiku andmed uuenesid“ lõpus; vea korral avaneb eraldi teade „Teatmiku eelproov leidis vea“. Käsitsi: `python build/eelproov.py --kuupaev 2027-01-01`.
- **Asendusakt:** teenuste loetelu antakse tavaliselt välja uue määrusena. Ehitaja leiab selle vana akti kehtetuks tunnistamise märke kaudu juba enne jõustumist, näitab muutusi vaates „Mis muutus“ ja hoiab teksti vahemälus, et Riigi Teataja tõrge jõustumise päeval ehitust ei peataks.
- **Viited loetelule:** teemakaartide viited on kirjutatud redaktsiooni `viitealus` järgi (`build/sources.json`). Uues loetelus otsitakse paragrahvile ja lõikele vaste sisu järgi. Kui aruanne teatab nihkest, kontrolli viited üle, paranda need failis `build/teemad.json` ja uuenda `viitealus`.
- **Põhikoodide kontroll** on aruande alguses: fondi ja SYNLABi koodid, mida loetelus ei ole, aegunud redaktsioonid ning loetelust vanem Toru.
- **Allika väli `jargmine`** (`build/teemad.json`): ette avaldatud uue aasta fail, mis võetakse kasutusele oma kuupäevast.

## Toru uuendamine

Toru toorfaili repos ei hoita, sest repo on avalik. Repos on ainult sellest tehtud väljavõte `build/toru/toru_valjavote.json` (kood, nimetus, hind, kehtivus ja liik kolme viimase perioodi kohta). Uue Toru faili saab lisada kahel viisil:

1. Anna fail Claude'ile, mis teeb uue väljavõtte.
2. Kui Toru fail on avalik, laadi see GitHubis kausta `build/toru/` (Add file → Upload files). Kui kaustas on mitu faili, valitakse see, mille hinnaread on kõige uuemad.

## Kvaliteedisüsteem

Kriteeriumid, koodid, punktid ja koefitsiendid loetakse automaatselt metoodika § 8 tabelitest, nii et need uuenevad koos määrusega. Tervisekassa juhendites olevad lisaselgitused (vanused, kodeerimisreeglid, lisapädevuse lävendid) on failis `build/ks_notes.json`. Kontroll vaatab iga kuu ka Tervisekassa kvaliteedisüsteemi lehte. Kui seal ilmuvad uue aasta juhendid, märgib ta selle teavitusse ja `ks_notes.json` tuleb üle vaadata.

## Sõeluuringud

Igal kontrollil loetakse terviseportaali lehelt https://www.terviseportaal.ee/haiguste-ennetus/soeluuringud iga programmi vanusevahemik, intervall ja kutsutavad sünniaastad. Skript kontrollib, et sünniaastatest arvutatud vanused klapivad lehel nimetatud vanusega, et sünniaastate vahe vastab intervallile ja et alamlehe sünniaastad ühtivad koondlehega. Kui midagi ei klapi või lehte ei saa, jääb alles eelmine seis ja teavitusse tuleb märkus. Uue aasta sünniaastad jõuavad rakendusse järgmisel kuukontrollil pärast seda, kui terviseportaal need avaldab.

Rakenduses näitab sünniaasta otsing (nt „1966“), millise sõeluuringu sihtrühma inimene sel aastal kuulub.

## Igapäevatöö reeglid (teemakaardid)

Haigus- ja hooldusleht, töövõimetuslehe vormistamine, P21, tervisetõendid (relvaluba, meremees, abipolitseinik, Kaitseliit, kaitsevägi, toidukäitleja jt nakkushaiguste tõend), nakkushaiguse teatis, vaktsineerimine, töökorraldus, nimistu, PADI, perearsti, erialata arsti ja pereõe õigused, retseptid ja ravimisoodustus, e-konsultatsioon, patsiendi hüvitised ja omaosalus, tasuta (elupuhune) hambaravi ja kõrgendatud hambaravihüvitis, tervishoiutöötajate töötasu alammäärad (kollektiivleping 2025–2026) ning peremeditsiini residentuur, 6. kursuse kliiniline praktika ja abiarst (kava, palk, tööaeg, puhkus ja lisapuhkus, juhendamine, praktikapäevik). Kaardid võivad viidata seotud kaartidele (väli `seotud`). Väli `koodid` seob kaardi teenuse koodidega: koodi kirjes on siis plokk „Kriteeriumid ja kasutamine“ kaardi nende ridadega, mille `koodid` sisaldab seda koodi, ja kaardis nimetatud sätete lõiked (nt tervishoiuteenuste loetelu § 77 lg 20) on koodi „Tingimuste ja seotud sätete“ all ka siis, kui lõige koodi ise ei nimeta; `pa: true` lisab koodid „Ainult perearstiabi“ valikusse ja `koodi_liik` nimetab 0-eurose koodi liigi (nt pearahasisene). Nii on seotud tasuta (elupuhune) hambaravi 9072 ja kõrgendatud hambaravihüvitis 9071 (kaart „Tasuta hambaravi“, alus tervishoiuteenuste loetelu § 77 lg 15–22 ja perearstiabi rahastamise lepingu lisatingimuste jaotis 3). Kokkuvõtted on failis `build/teemad.json`; need põhinevad Tommi allikaregistril (15.10.2026) ja on üle kontrollitud aktide kehtivast tekstist.

Avalehel on kaardid seitsmes värviga eristatud rühmas: töövõimetus; tervisetõendid (esimesena juhi tervisetõend eraldi 1. ja 2. grupi kohta, siis relvaluba, toidukäitleja jt, Kaitseliit, abipolitseinik, kaitsevägi, meremees; sama värv kui juhi tervisenõuetel); nakkushaigused ja vaktsineerimine; ravimid, suunamine ja hüvitised; haiglad (haiglate perearstilehed, Tervisekassa e-konsultatsiooni kontaktisikute tabel ja muud kontaktid, HNRK-sse suunamine); töökorraldus ja nimistu; residendid, praktikandid ja abiarstid (allikad: TÜ residentuuri eeskiri, programm ja KKK, kliinilise praktika päevik, kollektiivleping, määrus nr 71 muudatus RT I, 25.03.2026, 1, TTKS § 4³ ja määrus „Tervishoiuteenuse osutamisel osalevad isikud ja tervise infosüsteemile juurdepääsu ulatus“, EAÜS ja Eesti Arst). Rühmade ja kaartide järjekord tuleb failist `build/teemad.json`.

Iga punkti juures on viide sättele (avaneb rakenduses) või allikale. Automaatne kontroll teeb igal kuul kolm asja:

1. Iga punkti `kontroll`-lõik peab kehtivas sättes alles olema. Kui akt muutub ja lõik kaob, märgitakse punkt rakenduses „allika tekst muutunud“ ja teavitusse tuleb märkus.
2. Tervisekassa hüvitiste võrdlustabel, päevane ülempiir, immuniseerimiskava lisad ja töövõimetuslehe põhjuse koodid loetakse otse allikast.
3. Tervisekassa ja Terviseameti lehtede „Viimati uuendatud“ kuupäev ja PDF-ide sisu jälgitakse; muutusest tuleb teavitus koos soovitusega teemakaart üle vaadata. Kaardil võib olla ka ülevaatuse kuupäev (väli `ule`, nt töötasu alammäärade kaardil 01.01.2027, kui kollektiivleping lõpeb); sellest alates tuleb teavitusse meeldetuletus.

Allikate omavahelised vastuolud on kaardil „Erinevused allikates“ all (nt õe õigused töövõimetuslehel, perearsti vahetuse kuupäev, P21 juhendi 15./16. päev, Tervisekassa aegunud patsiendilehed).

## Ravijuhendid

Skript `build/ravijuhendid.py` loeb igal kontrollil ravijuhend.ee loendist (sama JSON, mida kasutab leht https://ravijuhend.ee/tervishoiuvarav/juhendid) kõik RJNK kinnitatud ravijuhendid ja käsitlusjuhendid ning iga juhendi lehelt koodi, kinnitamise ja avaldamise kuupäeva, erialad, võtmesõnad, lisad, kogu juhendi PDF-i ja patsiendijuhendi lingi. Patsiendijuhendid on eraldi kirjena ainult üldlingina.

Failis `build/ravijuhendid.json` on:

- `eelvaade`: millised lisad näidatakse juhendi kirjes kohe pildina (lisa number ja kontrollsõna pealkirjas). Pilt tehakse lisa PDF-ist; kui lisal PDF-i pole, otsitakse lisa leheküljed kogu juhendi PDF-ist ja viimase võimalusena võetakse juhendi lehe pildid. Pildid on kaustas `lisad/` ja tehakse uuesti ainult siis, kui allika räsi muutus. Kui lisade numeratsioon muutub, otsitakse sama kontrollsõnaga lisa ja aruandesse tuleb märkus.
- `syn`, `sn`, `ks`, `seotud`, `lingid`: lisasünonüümid, avalehe lühinimi, seos kvaliteedisüsteemi jaotisega, seotud teemakaardid ja lisalingid (nt TÜ Kliinikumi antimikroobse ravi rakendus infektsioonide juhendites).
- `kasitsi`: käsitsi lisatud sisu, mida automaatkontroll ei uuenda (Medicumi majasisesed vererõhu ja SCORE2 riskitabelid kõrgvererõhktõve juhendi juures). Kui juhendist ilmub uus versioon, tuleb aruandesse meeldetuletus see üle vaadata.
- `valised`: juhendid, mida ravijuhend.ee-s ei ole (praegu lähisuhtevägivalla tegevusjuhend justdigi.ee-s). Allikas on PDF; lisad leitakse PDF-ist (leht, mille esimene rida on „Lisa N. …“) ja eelvaated tehakse samadest lehtedest. `kasitsi_sha` on PDF-i räsi, mille järgi käsitsi kokkuvõte tehti, ja `kontroll` on tekstilõigud, mis peavad juhendis alles olema; muutusest tuleb aruandesse meeldetuletus. Kui PDF-i ei saa (nt juhend viidi uuele aadressile), jääb alles eelmine seis ja aruandesse tuleb hoiatus.

Uued ja kadunud juhendid, uued versioonid (kood või kinnitamise kuupäev muutus), muutunud lisad ja eelvaated on aruandes jaotises „Ravijuhendid“. Kui ravijuhend.ee pole kättesaadav, jääb alles eelmine seis.

## Otsing ja sünonüümid

Otsing töötab brauseris. Levinud sõnavormid ja lühendid on failis `app.js` loendis `FORMS`. Kui täisvastet ei leidu, võib rakendus näidata kuni kaheksat ühe puuduva sõnaga osalist vastet. Numbrit sisaldavat otsisõna ei jäeta välja. Üksiku sõna kirjavea korral pakutakse valimiseks lähedasi nimetusi ja sünonüüme. Teemakaartide väljavõtted pärinevad põhireeglitest. Pika reegli puhul kuvatakse ainult pealkiri.

`build/synonyms.json` seob argisõnad ametlike nimetustega, nt „holter“ → 6371 „EKG monitooring 24 tundi“. Faili saab GitHubis otse muuta; pärast salvestamist ehitatakse andmed automaatselt uuesti.

## Ainult perearstiabi

Vaikimisi näidatakse teenustest ainult neid, mis kuuluvad perearsti fondidesse, kvaliteedisüsteemi või perearstiabi peatükki (üle 400 koodi). Linnukese eemaldamisel on nähtavad kõik koodid, ka operatsioonid ja haiglateenused. Täpse koodi otsing näitab koodi alati.

## Lingid ja tagasi liikumine

Jagada saab vahelehte (`?tab=`) ja täisvaates kirjet (`?k=j:haigusleht` või `?k=s:6417`). Otsingutekst püsib ainult avatud lehe mälus, kust tagasi- ja edasinupp selle taastavad. Lehe uuesti laadimisel otsing kaob. Vanad `?q=` lingid töötavad endiselt ja parameeter eemaldatakse avamisel. Ära jaga otsingutekstiga linke, sest esmasel avamisel võib päring jõuda veebiserverisse.

## Testid

Rakendus ise ei vaja ehitustööriistu. Testid on kaustas `tests/` ja GitHub Actions käivitab need iga koodimuudatuse järel (`.github/workflows/testid.yml`):

- `pytest tests`: ehitaja ühiktestid (avaldamise värav, kontrolli kuupäev, kuupäevad, tabelite lugemine). Sõltuvused: `pip install -r build/requirements.txt pytest`.
- `node tests/smoke.js`: rakendus jsdom-is päris andmefailiga (vahelehed, otsing, iga kategooria kirjed, kõik teemakaardid, tagasi liikumine, otselingid, andmete uuenemine). Enne esimest korda `npm ci --prefix tests`.
- `node tests/sw.test.js`: teenindustöötaja vahemäluloogika.

Ehitaja sõltuvused on kindlate versioonidega failis `build/requirements.txt`, sest PDF-ide lugemine sõltub teegi versioonist.

## Autor

Idee ja sisu: Tommi Ründal, perearst (Medicum Perearstikeskus). Rakendus on ehitatud Claude'i (Anthropic) abil. Isiklik projekt, mitte Tervisekassa ega Medicumi ametlik tööriist.

## Vastutus

Õiguslikult kehtib alati Riigi Teatajas avaldatud tekst. Rakendus on abivahend kiireks otsinguks ja viitab igal kirjel algallikale.
