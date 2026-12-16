# Nahrávání videí a automatické hledání akcí

Jak to funguje:

1. Na webu **Videa → Nahrát video ze zápasu** (nebo tlačítko **Nahrát video** u zápasu) vybereš
   části videa z telefonu. Zadáš PIN týmu a dáš **Nahrát a zpracovat**.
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

## Jednorázové nastavení (cca 20 minut)

### 1. Cloudflare (úložiště videí, zdarma do 10 GB)

1. Založ účet na **dash.cloudflare.com**.
2. Vlevo klikni na **R2 Object Storage** a zapni ho. Chce to kartu, ale do 10 GB se nic neplatí.
   Hodinový zápas zabere asi 1,5–2 GB a každých dalších 10 GB stojí asi 4 Kč měsíčně.
3. Vlevo otevři **Workers & Pages**. Při prvním otevření tě to požádá o zvolení
   subdomény `*.workers.dev`. Zvol si třeba `palubovka`.
4. Pravý horní roh → profil → **My Profile** → **API Tokens** → **Create Token**.
   - Použij šablonu **Edit Cloudflare Workers**.
   - Přidej oprávnění **Account → Workers R2 Storage → Edit**.
   - Token ulož, budeš ho potřebovat do GitHubu (`CLOUDFLARE_API_TOKEN`).
5. Zjisti **Account ID**: je vidět vpravo na úvodní stránce účtu, případně v adrese
   `dash.cloudflare.com/<ACCOUNT_ID>/…`.
6. **R2 → Manage API tokens → Create API token**.
   - Oprávnění **Object Read & Write**, jen pro bucket `palubovka-videa`.
   - Pokud bucket ještě neexistuje, nejdřív spusť krok 4 níže a token vytvoř až potom.
   - Ulož si **Access Key ID** a **Secret Access Key**.

### 2. Klíč pro Claude API

1. Přihlas se na **console.anthropic.com**.
2. Otevři **Billing** a dobij kredit, stačí $5–10, vydrží na desítky zápasů.
3. V sekci **API Keys** dej **Create Key**.

### 3. GitHub token, kterým web spouští zpracování

Na GitHubu otevři **Settings → Developer settings → Fine-grained tokens → Generate new token**:

- Repository access: jen `Stofas991/Palubovka`.
- Permissions: **Contents: Read and write**.
- Expiration: nejdelší možná. Po vypršení stačí vytvořit nový a přepsat secret.

### 4. Vložit vše do GitHubu

Otevři repozitář → **Settings → Secrets and variables → Actions → New repository secret**
a přidej tyto secrets:

| Název | Hodnota |
|---|---|
| `CLOUDFLARE_API_TOKEN` | token z kroku 1.4 |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID z kroku 1.5 |
| `R2_ACCESS_KEY_ID` | z kroku 1.6 |
| `R2_SECRET_ACCESS_KEY` | z kroku 1.6 |
| `ANTHROPIC_API_KEY` | klíč z kroku 2 |
| `DISPATCH_TOKEN` | token z kroku 3 |
| `NAHRAVANI_PIN` | PIN pro tým, ideálně aspoň 8 znaků |

Pak otevři **Actions → Nasadit nahrávání videí → Run workflow**. Tím se stane tohle:

- vytvoří se bucket,
- nasadí se Worker,
- jeho adresa se sama zapíše do `config.json`,
- na webu se objeví **Nahrát video**.

R2 token z kroku 1.6 jde vytvořit až po tomto běhu, protože až teď bucket existuje.

### 5. Potvrzování akcí

Ukládat potvrzené akce může jen ten, kdo má přístup k repozitáři. Spoluhráče, kteří budou
klikat, pozvi přes **Settings → Collaborators** (stačí jim účet na GitHubu).

## Když něco nejde

- **Nahrávání hlásí „Špatný PIN“.** Zkontroluj secret `NAHRAVANI_PIN` a znovu spusť
  „Nasadit nahrávání videí“.
- **Zpracování se nespustilo.** Na stránce nahrávání je tlačítko „Zkusit spustit znovu“.
  Jinak jde zpracování spustit i ručně: **Actions → Zpracovat video → Run workflow**,
  s číslem zápasu a klíči souborů `syrove/…`.
- **Hala, kde jsme ještě nehráli.** AI si koše v nové hale označí sama a uloží je do `haly/`.
  Náhled je v `haly/<hala>/nahled.jpg`, tak se podívej, jestli kroužky sedí na obroučkách.
  Když nesedí, napiš a přeznačí se ručně (`scripts/hala_reference.py`).
- **Chceme, aby AI rovnou tipovala dáno/nedáno.** V **Settings → Secrets and variables → Actions → Variables**
  přidej `OVEROVAT` = `1`. Každou chvíli pak navíc posoudí Claude Opus. Stojí to asi 20–50 Kč za zápas,
  strop hlídá proměnná `ROZPOCET_KC` (výchozí 50).
