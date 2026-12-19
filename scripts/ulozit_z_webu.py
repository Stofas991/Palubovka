#!/usr/bin/env python3
"""Zapíše změny poslané z webu (fronta v R2 pod zive/fronta/) do data/akce.json a data/videa.json.

Položka fronty (zapisuje ji worker, POST /api/akce a /api/video):
    {"druh": "akce" | "video", "zapas": "553788", "body": "<text jako dřív v GitHub issue>", "cas": "2026-12-19T17:00:00.000Z"}
Text se zpracuje stejnými skripty jako dřív formuláře na GitHubu (ulozit_akce.py, pridat_video.py).

    python3 scripts/ulozit_z_webu.py zapsat    # zapíše všechny čekající změny
    python3 scripts/ulozit_z_webu.py uklidit   # po úspěšném commitu smaže zapsané položky
"""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pridat_video  # noqa: E402
import ulozit_akce  # noqa: E402

PREFIX = "zive/fronta/"
HOTOVO = Path(os.environ.get("RUNNER_TEMP", "/tmp")) / "palubovka-hotovo.json"


def s3():
    import boto3
    return boto3.client("s3", region_name="auto",
                        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
                        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
                        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"])


def out(**kv):
    with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a", encoding="utf-8") as f:
        for k, v in kv.items():
            f.write(f"{k}={v}\n")


def spustit(fn, body, **env):
    """Spustí main() starého skriptu s textem formuláře; vrátí (ok, zpráva)."""
    vystup = Path(os.environ.get("RUNNER_TEMP", "/tmp")) / "palubovka-sub-out"
    vystup.write_text("")
    stare = {k: os.environ.get(k) for k in ("ISSUE_BODY", "GITHUB_OUTPUT", *env)}
    os.environ.update({"ISSUE_BODY": body, "GITHUB_OUTPUT": str(vystup), **env})
    try:
        fn()
    except SystemExit:
        pass
    finally:
        for k, v in stare.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
    res = dict(line.split("=", 1) for line in vystup.read_text().splitlines() if "=" in line)
    return res.get("ok") == "true", res.get("error") or res.get("souhrn") or ""


def zapsat():
    c, b = s3(), os.environ["R2_BUCKET"]
    keys = sorted(o["Key"] for o in c.list_objects_v2(Bucket=b, Prefix=PREFIX).get("Contents", []))
    polozky = []
    for k in keys:
        try:
            polozky.append((k, json.loads(c.get_object(Bucket=b, Key=k)["Body"].read())))
        except Exception as e:  # noqa: BLE001
            print("nečitelná položka", k, e)
    polozky.sort(key=lambda x: x[1].get("cas", ""))
    hotovo, popis = [], []
    for k, p in polozky:
        druh, zapas = p.get("druh"), p.get("zapas")
        if druh == "akce":
            ok, msg = spustit(ulozit_akce.main, p.get("body", ""), ULOZENO=p.get("cas", ""))
        elif druh == "video":
            ok, msg = spustit(pridat_video.main, p.get("body", ""))
        else:
            ok, msg = False, "neznámý druh"
        print(f"{k}: {druh} {zapas} -> {'OK' if ok else 'CHYBA'} {msg}")
        hotovo.append(k)  # chybné položky by se neopravily samy, takže se taky odklidí
        if ok:
            popis.append(f"{druh} {zapas}")
    HOTOVO.write_text(json.dumps(hotovo))
    out(zmeny="true" if popis else "false", popis=", ".join(dict.fromkeys(popis)) or "-", hotovo="1" if hotovo else "")


def uklidit():
    if not HOTOVO.exists():
        return
    c, b = s3(), os.environ["R2_BUCKET"]
    for k in json.loads(HOTOVO.read_text()):
        c.delete_object(Bucket=b, Key=k)
        print("smazáno", k)


if __name__ == "__main__":
    {"zapsat": zapsat, "uklidit": uklidit}[sys.argv[1]]()
