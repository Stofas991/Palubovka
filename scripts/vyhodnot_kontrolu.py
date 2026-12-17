#!/usr/bin/env python3
"""Změří, jak dobře druhá kontrola (silnější model na detailních výřezech) pozná skutečné střely.

Vezme uložené výřezy chvil z R2 (trenink/<zápas>/<video>/), ručně potvrzené štítky
(nastroje/vyhodnoceni/<zápas>-stitky.json) a pro každý model ze zadání
(nastroje/vyhodnoceni/zadani.json) spočítá:
  - kolik skutečných střel by kontrola nechala (nesmí jich ztratit moc),
  - kolik planých poplachů by vyřadila,
  - jak často trefí dáno/nedáno,
  - kolik to stálo.
Výsledek zapíše do nastroje/vyhodnoceni/vysledky.json a do přehledu běhu.
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("ROZPOCET_KC", "200")
import zpracuj_video as z  # noqa: E402

ROOT = z.ROOT
VYH = os.path.join(ROOT, "nastroje", "vyhodnoceni")


def main():
    zad = json.load(open(os.path.join(VYH, "zadani.json")))
    st = json.load(open(os.path.join(VYH, f"{zad['zapas']}-stitky.json")))
    prefix = f"trenink/{st['zapas']}/{st['video']}"
    prace = "prace-vyhodnoceni"
    os.makedirs(os.path.join(prace, "detail"), exist_ok=True)
    s3, b = z.r2(), os.environ["R2_BUCKET"]
    ip = os.path.join(prace, "index.json")
    s3.download_file(b, f"{prefix}/index.json", ip)
    ix = json.load(open(ip))
    kand = []
    for c in ix["chvile"]:
        lab = next((x for x in st["stitky"] if x["kos"] == c["kos"] and abs(x["t"] - c["t"]) < 0.15), None)
        if not lab:
            continue
        p = os.path.join(prace, c["soubor"])
        if not os.path.exists(p):
            s3.download_file(b, f"{prefix}/{c['soubor']}", p)
        kand.append({"soubor": p, "kos": c["kos"], "od": c["od"], "do": c["do"], "casy": c["casy"], "t": c["t"], "stav": lab["stav"]})
    if zad.get("limit"):
        kand = kand[: zad["limit"]]
    n_s = sum(1 for k in kand if k["stav"] != "neni")
    z.log(f"chvil: {len(kand)}, z toho skutečných střel {n_s}, planých {len(kand) - n_s}")

    vysledky = []
    if os.path.exists(os.path.join(VYH, "vysledky.json")):
        vysledky = json.load(open(os.path.join(VYH, "vysledky.json")))
    for m in zad["modely"]:
        z.MODEL_KONTROLA, z.USILI_KONTROLA = m["model"], m.get("usili") or "low"
        if m.get("system"):
            z.SYS_KONTROLA = m["system"]
        z.utrata.clear()
        t0 = time.time()
        vysl = z.kontroluj([dict(k) for k in kand], po=zad.get("po", 6))
        pos = {(k["kos"], k["t"]): x for k, x in vysl}
        tp = fn = fp = tn = 0
        dano_ok = dano_n = 0
        chyby = []
        for k in kand:
            x = pos.get((k["kos"], k["t"]))
            pred = bool(x and x["strela"])
            real = k["stav"] != "neni"
            tp += pred and real; fn += (not pred) and real; fp += pred and not real; tn += (not pred) and not real
            if real and pred and x["vysledek"] != "nejiste":
                dano_n += 1
                dano_ok += (x["vysledek"] == "dano") == (k["stav"] == "dano")
            if pred != real:
                chyby.append({"t": k["t"], "kos": k["kos"], "stav": k["stav"], "ai": x["vysledek"] if x else None, "strela": pred,
                              "soubor": os.path.basename(k["soubor"])})
        cena = z.cena_usd()
        r = {"model": m["model"], "usili": z.USILI_KONTROLA, "vlastni_prompt": bool(m.get("system")), "chvil": len(kand),
             "strel_zachyceno": tp, "strel_ztraceno": fn, "planych_vyrazeno": tn, "planych_zustalo": fp,
             "dano_nedano_spravne": f"{dano_ok}/{dano_n}", "cena_kc": round(cena * z.KURZ, 1),
             "minut": round((time.time() - t0) / 60, 1), "chyby": chyby, "kdy": time.strftime("%Y-%m-%d %H:%M")}
        vysledky.append(r)
        msg = (f"{m['model']} ({r['usili']}): střely {tp}/{tp + fn} zachyceno, plané vyřazeno {tn}/{tn + fp}, "
               f"dáno/nedáno {dano_ok}/{dano_n}, {r['cena_kc']} Kč, {r['minut']} min")
        z.log(msg)
        print(f"::notice title=Vyhodnocení::{msg}", flush=True)
        json.dump(vysledky, open(os.path.join(VYH, "vysledky.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
