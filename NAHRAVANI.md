# Nahrávání videí a automatické hledání akcí

## Celý proces v kostce

```
telefon ──nahrání──▶ úložiště (Cloudflare R2) ──spustí──▶ GitHub: 6 počítačů souběžně
                                                              │  každý převede 1/6 zápasu
                                                              │  a najde v ní koše
                                                              ▼
web ◀──zápis── slepení úseků ─▶ AI (Claude Haiku) označí chvíle s míčem u koše
 │
 └─▶ tým u zápasu klikne „Potvrdit akce“: dáno / nedáno / není střela + číslo hráče
```

1. **Nahrání (telefon).** Na webu **Videa → Nahrát video ze zápasu** (nebo **Nahrát video** u zápasu)
   vybereš všechny části videa, zkontroluješ pořadí a dáš **Nahrát a zpracovat**.
   - PIN týmu stačí zadat jednou, nebo otevřít odkaz `https://palubovka.cz/#/nahrat/pin-<PIN>`,
     který ho v telefonu uloží sám. Odkaz neposílej nikam veřejně.
   - Nahrává se po kouscích po 50 MB. Když vypadne signál, vyber stejná videa znovu a nahrávání naváže.
   - **Pořadí částí:** stránka u každé části ukáže, kdy byla natočená (čte to z videa, Android
     i iPhone to tam ukládají), a sama je podle toho seřadí. Mezery mezi částmi vypíše, a když se
     dvě části časově překrývají (dva telefony točily současně), upozorní, protože takové záběry
     za sebe nepatří. Šipkami ↑↓ jde pořadí upravit. Video poslané přes WhatsApp čas natočení
     ztratí, proto posílat originál (AirDrop, kabel, Google Fotky v původní kvalitě).
2. **Spuštění (hned).** Po nahrání Worker zapíše zápas do fronty a rovnou spustí zpracování na GitHubu
   (secret `GH_TOKEN` ve Workeru). Kdyby to selhalo, fronta se kontroluje každých 5 minut.
3. **Zpracování (GitHub Actions, workflow „Zpracovat video“).**
   - **6 úseků souběžně:** každý počítač si stáhne jen části, které do jeho šestiny zápasu zasahují.
     Převede je na 1080p H.264 (vhodné pro přehrávání na webu) a pomocí uložených snímků
     haly (`haly/<hala>/`) najde v obraze oba koše. Pak připraví výřezy okolí košů (4 snímky za sekundu).
   - **Spojení:** úseky se slepí bez dalšího převodu (pár sekund). Části z různých telefonů
     (jiný formát) se převedou na společný formát.
   - **AI:** Claude Haiku projde výřezy a označí chvíle, kdy je míč u obroučky. Pak Claude Sonnet
     každou chvíli zkontroluje na detailu (8 snímků/s) a odhadne dáno/nedáno. Chvíle, které podle
     něj nejsou střela, se nezahazují: při potvrzování se přeskakují a jde je projít tlačítkem
     „Projít i ty“ (hodí se, když nesedí body s oficiální statistikou).
     Ověřeno na 388 ručně posouzených chvílích: vyřadí ~91 % planých, ponechá ~79 % střel
     (zbytek je mezi vyřazenými). Vypnout jde proměnnou `KONTROLA_AI=0`.
   - **Uložení:** hotové video jde do R2 (`zapasy/…`), výřezy pro budoucí doučení AI do `trenink/…`.
     Video a označené chvíle se zapíšou na web. Při novém zpracování (doplněné části, lepší
     reference košů) zůstanou už prošlé akce a přidají se jen nově nalezené chvíle.
4. **Potvrzení (tým).** U zápasu se objeví video a **Potvrdit akce**. Video skáče po označených
   chvílích, vy dáte Koš / Nedáno / Není střela, kliknete na hráče a **Uložit na web**.

### Doplnění částí později (např. video od dalšího člověka)

Nahrané části z telefonu zůstávají v úložišti **3 dny**. Když u zápasu otevřeš nahrávání znovu,
dřívější části se ukážou v seznamu jako „už nahráno“. Přidáš k nim jen nové, šipkami je seřadíš podle času
a dáš **Nahrát a zpracovat**. Video se pak spojí znovu celé (znovu se nahrávají jen nové části).

- Už potvrzené akce se přepočítají na časy v novém videu a zůstanou potvrzené.
- AI označí nové chvíle jen v doplněných částech.
- Starší verze videa se z úložiště smaže.

Když se k zápasu nahraje úplně jiné video (bez dřívějších částí), starší se nahradí a dříve
potvrzené akce se odloží do archivu. Je potřeba je pak potvrdit znovu.

## Čas

| | dřív (1 počítač) | teď (6 souběžně) |
|---|---|---|
| zápas ~80 min záznamu | ~60–70 min | **~15–20 min** (odhad) |
| zkušební video 7 min | ~6 min | 5 min (změřeno) |

K tomu se přičítá nahrávání z telefonu, které závisí na připojení (záznam zápasu má
z telefonu typicky 3–8 GB). Na Wi-Fi to bývá 5–15 minut.

Kvalita videa ani přesnost hledání se rozdělením nezměnily. Hledání košů se navíc lépe
přizpůsobí, když telefon během zápasu přiblíží nebo oddálí záběr.

## Cena

| Co | Cena za zápas | Proč |
|---|---|---|
| GitHub Actions (převod, hledání košů) | **0 Kč** | veřejný repozitář má výpočet zdarma |
| Cloudflare R2 (úložiště, přehrávání) | **0 Kč** | do 10 GB zdarma, stahování (přehrávání) zdarma |
| AI: Claude Haiku (označení chvil) | **~1–3 Kč** | zkouška: 7 min za 0,2 Kč |
| AI: Claude Sonnet (kontrola chvil, dáno/nedáno) | **~20 Kč** | strop `ROZPOCET_KC` (50 Kč) |

Rozdělení na 6 souběžných počítačů cenu nemění: AI dostane stejné výřezy, jen dřív.
Přesná částka za AI je vždy v souhrnu běhu na GitHubu (Actions → Zpracovat video → běh → Souhrn).

## Úložiště a hlídání útraty

- Hotová videa a výřezy smí zabrat nejvýš **100 GB** (zdarma je 10 GB, nad to 0,015 $ za GB měsíčně,
  tj. při plném limitu asi 31 Kč měsíčně). Každý zápas se uloží ve dvou verzích: plné 1080p ve vyšší
  kvalitě (~3 GB) a úsporné 720p pro pomalý internet (~1 GB; v přehrávači přepínač HD/SD), tedy
  asi 4 GB na zápas – vejde se celá sezóna. Po sezóně se videa přesunou do archivu.
  (Úspornou verzi jde vypnout v scripts/zpracuj_video.py, WEB_MENSI = False.) Když by se nové video
  nevešlo, web nahrávání odmítne a napíše, že je potřeba smazat starší videa. Stav místa je vidět na stránce nahrávání.
- Nedokončená nahrávání se samy zruší po 3 dnech. Nahrané části z telefonu se smažou po 3 dnech
  (do té doby k nim jde doplňovat). Smazání hotového videa ani výřezů to neovlivní.
- Cloudflare pošle e-mail (na adresu účtu), kdyby útrata za měsíc dosáhla 1 $.
- AI: v console.anthropic.com → Billing jde nastavit měsíční limit a vypnout automatické dobíjení.

## Kde co je

| Co | Kde |
|---|---|
| nahrávací stránka | `app.js` → `pageUpload` |
| Worker (nahrávání, fronta, přehrávání) | `worker/src/index.js`, Cloudflare účet apokryf.cz, `palubovka-video` |
| tajné hodnoty Workeru | Cloudflare → Workers → palubovka-video → Settings → Variables: `PIN`, `GH_TOKEN` |
| zpracování | `.github/workflows/zpracovat-video.yml` + `scripts/zpracuj_video.py` |
| snímky košů v halách | `haly/<hala>/` (`scripts/hala_reference.py`) |
| tajné hodnoty GitHubu | Settings → Secrets → Actions: `ANTHROPIC_API_KEY`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` |
| volitelné nastavení | Settings → Variables → Actions: `KONTROLA_AI`, `ROZPOCET_KC`, `MODEL_HLEDANI`, `MODEL_KONTROLA` |

Spoluhráče, kteří budou potvrzovat akce, pozvi přes **Settings → Collaborators**.

## Když něco nejde

- **Nahrávání hlásí „Špatný PIN“.** Stránka si řekne o nový. PIN je ve Workeru jako `PIN`.
- **Zpracování se nespustilo.** Za 5 minut ho spustí kontrola fronty. Nepovede-li se zpracování
  třikrát, zápas z fronty vypadne. Ručně jde spustit přes **Actions → Zpracovat video → Run workflow**
  (prázdná pole = vezme se první video z fronty). Chyby jsou vidět v přehledu běhu.
- **Token pro okamžité spuštění vyprší.** Fine-grained token z GitHubu má platnost. Po vypršení
  vše funguje dál přes frontu (do 5 minut). Nový token vlož do Workeru jako `GH_TOKEN`
  (repo Stofas991/Palubovka, oprávnění Contents: Read and write).
- **Hala, kde jsme ještě nehráli.** AI si koše označí sama a uloží je do `haly/`. Náhled je
  v `haly/<hala>/nahled.jpg`, tak zkontroluj, jestli kroužky sedí na obroučkách. Poprvé v nové hale
  trvá zpracování déle, protože se koše hledají až po slepení na jednom počítači.
- **Chceme, aby AI rovnou tipovala dáno/nedáno.** Přidej proměnnou `OVEROVAT` = `1`.
  Strop útraty hlídá `ROZPOCET_KC` (výchozí 50).
