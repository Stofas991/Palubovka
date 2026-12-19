"""Zapíše potvrzené akce z videa (GitHub issue „Akce: …“) do data/akce.json.

Tělo issue (vytváří ho web tlačítkem „Uložit na web“):
    <!-- palubovka-akce -->
    Zápas: 553788
    Akce (čas_část_výsledek_tým_hráč_body_typ_ai_koš):
    75.1_0_d_10506_19504_2_-_d_R
Výsledek: d = koš, n = nedáno, x = není střela, - = zatím nepotvrzeno.
AI: d / n / q (nejisté) / k (míč u koše) / z (AI vyřadila) / - (přidáno ručně).
"""
import datetime as dt
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AKCE = ROOT / "data" / "akce.json"
STAV = {"d": "dano", "n": "nedano", "x": "neni", "q": "q"}  # q = začátek čtvrtiny (body = číslo čtvrtiny)
AI = {"d": "dano", "n": "nedano", "q": "nejiste", "k": "kandidat", "z": "nic"}
LINE = re.compile(r"^(\d+(?:\.\d+)?)_(\d+)_([dnxq-])_(\d+|-)_(\d+|-)_([1-5-])_(TH|-)_([dnqkz-])_([A-Za-z]|-)$")


def out(**kv):
    with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a", encoding="utf-8") as f:
        for k, v in kv.items():
            f.write(f"{k}={v}\n")


def fail(msg):
    print("CHYBA:", msg)
    out(ok="false", error=msg.replace("\n", " "))
    sys.exit(0)


def parse(body, liga):
    m = re.search(r"Zápas:\s*(\d+)", body)
    if not m:
        fail("chybí řádek „Zápas: <číslo>“")
    gid = m.group(1)
    game = next((g for g in liga["zapasy"] if g["id"] == gid), None)
    if not game:
        fail(f"zápas {gid} není v rozpisu soutěže")
    teams = {game["domaci"]["id"], game["hoste"]["id"]}
    box_path = ROOT / "data" / "zapasy" / f"{gid}.json"
    players = {}
    if box_path.exists():
        players = {p["hrac_id"]: p["tym"] for p in json.loads(box_path.read_text(encoding="utf-8"))["hraci"]}
    akce = []
    for raw in body.splitlines():
        raw = raw.strip()
        if not raw or not raw[0].isdigit():
            continue
        lm = LINE.match(raw)
        if not lm:
            fail(f"nesrozumitelný řádek akce: {raw[:60]}")
        t, v, st, tym, hrac, body_, typ, ai, kos = lm.groups()
        a = {"t": round(float(t), 1), "v": int(v)}
        if st != "-":
            a["stav"] = STAV[st]
        if tym != "-":
            if tym not in teams:
                fail(f"tým {tym} v zápase {gid} nehrál")
            a["tym"] = tym
        if hrac != "-":
            if players and hrac not in players:
                fail(f"hráč {hrac} v zápase {gid} nehrál")
            a["hrac"] = hrac
            a.setdefault("tym", players.get(hrac, tym))
        if body_ != "-":
            a["body"] = int(body_)
        if typ != "-":
            a["typ"] = typ
        if ai != "-":
            a["ai"] = AI[ai]
        if kos != "-":
            a["kos"] = kos
        akce.append(a)
    if not akce:
        fail("v textu nejsou žádné akce")
    if len(akce) > 2000:
        fail("příliš mnoho akcí")
    akce.sort(key=lambda a: (a["v"], a["t"]))
    return gid, akce


def main():
    body = os.environ.get("ISSUE_BODY", "")
    liga = json.loads((ROOT / "data" / "liga.json").read_text(encoding="utf-8"))
    gid, akce = parse(body, liga)
    data = json.loads(AKCE.read_text(encoding="utf-8")) if AKCE.exists() else {}
    entry = data.get(gid, {})
    entry["akce"] = akce
    entry["upraveno"] = dt.date.today().isoformat()
    if os.environ.get("ULOZENO"):  # čas uložení na webu (worker) – web podle něj pozná, co je novější
        entry["ulozeno"] = os.environ["ULOZENO"]
    entry["potvrzeno"] = all("stav" in a for a in akce)
    data[gid] = entry
    AKCE.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    hotovo = sum(1 for a in akce if "stav" in a)
    kose = sum(1 for a in akce if a.get("stav") == "dano")
    print(f"zápas {gid}: {len(akce)} akcí, potvrzeno {hotovo}, košů {kose}")
    out(ok="true", zapas=gid, souhrn=f"{hotovo} z {len(akce)} akcí potvrzeno, {kose} košů")


if __name__ == "__main__":
    main()
