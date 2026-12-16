# Nahrávání videí a automatické hledání akcí

Jak to funguje:

1. Na webu **Videa → Nahrát video ze zápasu** (nebo tlačítko **Nahrát video** u zápasu) vybereš
   části videa z telefonu a dáš **Nahrát a zpracovat**. PIN týmu stačí zadat jednou – nebo
   otevřít odkaz `https://palubovka.cz/#/nahrat/pin-<PIN>`, který ho v telefonu uloží sám.
2. Video se nahraje do úložiště Cloudflare R2. Nahrává se po kouscích, takže když vypadne
   signál, stačí vybrat stejná videa znovu a nahrávání naváže.
3. GitHub Action **Zpracovat video** části spojí do jednoho záznamu (1080p, H.264) a najde
   v něm koše. Potom:
   - Claude Haiku projde výřezy okolí obou košů (4 snímky za sekundu) a označí chvíle,
     kdy je míč u obroučky.
   - Dáno/nedáno AI neposuzuje, to posoudíte sami (je to levnější).
   - Do úložiště se uloží i výřezy okolí košů z celého zápasu a detail každé označené chvíle
     (`trenink/<zápas>/…`, asi 50–70 MB na zápas). Spolu s vašimi potvrzeními z nich jde
     AI později doučit, i když se samotné video smaže.
4. U zápasu se objeví video a tlačítko **Potvrdit akce**. Video skočí na každou označenou chvíli,
   vy dáte Koš / Nedáno / Není střela, kliknete na číslo hráče a nakonec **Uložit na web**.

Zpracování trvá zhruba tak dlouho jako samotný záznam (hodinové video přibližně hodinu).
AI stojí přibližně **1–3 Kč za zápas**.
Přesná částka je vidět v souhrnu běhu Action.

## Nastavení

Už je hotové (Cloudflare účet apokryf.cz):

- úložiště R2 `palubovka-videa`,
- Worker `https://palubovka-video.palubovka-bilovice.workers.dev`,
- PIN pro nahrávání (mění se ve Workeru jako secret `PIN`).

Zbývá vložit do GitHubu: **Settings → Secrets and variables → Actions → New repository secret**.

| Název | Kde ho vzít |
|---|---|
| `ANTHROPIC_API_KEY` | console.anthropic.com → API Keys (a dobít pár dolarů v Billing) |
| `R2_ACCESS_KEY_ID` | Cloudflare → R2 → Manage API tokens → Create API token, oprávnění „Object Read & Write“ pro bucket `palubovka-videa` |
| `R2_SECRET_ACCESS_KEY` | tamtéž (zobrazí se jen jednou) |

Spoluhráče, kteří budou potvrzovat akce, pozvi přes **Settings → Collaborators**.

## Hlídání místa a útraty

- Hotová videa a výřezy smí zabrat nejvýš **9 GB** (zdarma je 10 GB). Když by se nové video
  nevešlo, web nahrávání odmítne a napíše, že je potřeba smazat starší videa. Stav místa je
  vidět přímo na stránce nahrávání.
- Nedokončená nahrávání se samy zruší po 3 dnech a nezpracované části se smažou po 14 dnech.
- Cloudflare pošle e-mail na gloskrystof@gmail.com, kdyby útrata za měsíc dosáhla 1 $.
- Za AI: v console.anthropic.com → Billing jde nastavit měsíční limit a vypnout automatické dobíjení.

## Když něco nejde

- **Nahrávání hlásí „Špatný PIN“.** PIN je uložený ve Workeru (Cloudflare → Workers →
  palubovka-video → Settings → Variables → `PIN`).
- **Zpracování se nespustilo.** Fronta se kontroluje každých 5 minut (GitHub to občas o pár minut zdrží). Nepovede-li se zpracování
  třikrát, zápas z fronty vypadne.
  Jinak jde zpracování spustit i ručně: **Actions → Zpracovat video → Run workflow**,
  s číslem zápasu a klíči souborů `syrove/…`.
- **Hala, kde jsme ještě nehráli.** AI si koše v nové hale označí sama a uloží je do `haly/`.
  Náhled je v `haly/<hala>/nahled.jpg`, tak se podívej, jestli kroužky sedí na obroučkách.
  Když nesedí, napiš a přeznačí se ručně (`scripts/hala_reference.py`).
- **Chceme, aby AI rovnou tipovala dáno/nedáno.** V **Settings → Secrets and variables → Actions → Variables**
  přidej `OVEROVAT` = `1`. Každou chvíli pak navíc posoudí Claude Opus. Stojí to asi 20–50 Kč za zápas,
  strop hlídá proměnná `ROZPOCET_KC` (výchozí 50).
