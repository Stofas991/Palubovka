# Basket liga – zápasy a videa

Mobilní web s rozpisem, výsledky, tabulkou a **videi ze zápasů** naší ligy
(1. Brněnská liga mužů 2026/27). Rozpis a statistiky se samy stahují ze
svazu (ČBF / cz.basketball), videa jsou neveřejná na YouTube.

- Web běží zdarma na GitHub Pages, nepotřebuje žádný server.
- Na telefonu jde přes „Přidat na plochu“ používat jako aplikace.
- Data se ze svazu stahují 2× denně (ráno a večer), ručně přes *Actions → Synchronizace s ČBF → Run workflow*.

## Jak přidat video k zápasu

1. Nahraj záznam na YouTube jako **Neveřejné** (*Unlisted*). Více kousků můžeš nahrát
   jako samostatná videa, nebo je předem spojit (viz níže).
2. Na webu otevři zápas a klikni na **＋ Přidat video**. Otevře se formulář na GitHubu,
   kde je zápas už vyplněný.
3. Vlož odkazy (každý na nový řádek, za odkaz můžeš napsat název, třeba `1. poločas`).
   Volitelně přidej časové značky, např. `12:34 trojka – Novák`.
4. Odešli formulář. Do pár minut je video na webu a formulář se sám uzavře.

Formulář zpracuje jen lidi s přístupem k repozitáři. Spoluhráče přidáš v
*Settings → Collaborators*. Případně jde upravit přímo soubor `data/videa.json`.

## Spojení kousků videa z telefonu

```
python3 nastroje/spoj_videa.py SLOZKA_S_VIDEI
```

Kousky spojí bez přepočítávání: je to rychlé a bez ztráty kvality. Potřebuje `ffmpeg`.

## Jednorázové nastavení (po vytvoření repozitáře)

1. *Settings → Pages → Build and deployment → Source:* **GitHub Actions**.
2. *Settings → Actions → General → Workflow permissions:* **Read and write permissions**.
3. V `config.json` vyplň `github_repo` (např. `muj-ucet/basket-liga`), aby fungovalo tlačítko „Přidat video“.
4. Web pak běží na `https://<muj-ucet>.github.io/basket-liga/`.

## Jiná soutěž / další sezóna

V `config.json` změň `soutez` a `faze`. Obě čísla jsou v adrese soutěže na cz.basketball:
`https://cz.basketball/soutez/<soutez>?p=<faze>`. Pak spusť synchronizaci.

## Struktura

| Soubor | K čemu |
|---|---|
| `index.html`, `app.js`, `style.css` | samotný web (bez build kroku) |
| `scripts/sync_cbf.py` | stažení dat z veřejných XML exportů ČBF |
| `scripts/pridat_video.py` | zpracování formuláře „Přidat video“ |
| `data/liga.json` | rozpis + tabulka (generuje se) |
| `data/zapasy/*.json` | statistiky hráčů v zápasech (generuje se) |
| `data/videa.json` | videa a časové značky (ruční / z formuláře) |
| `.github/workflows/` | synchronizace, přidávání videí, nasazení |

Lokální náhled: `python3 -m http.server` a otevřít `http://localhost:8000`.
