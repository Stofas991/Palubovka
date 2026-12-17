"""Uloží referenční výřezy košů haly z videa (jednorázově na halu).

  python scripts/hala_reference.py [--pridat] VIDEO SLUG "t,kos,cx,cy,w" ...
Souřadnice jsou v obraze 1920x1080. Výsledek: haly/SLUG/ref.json + výřezy PNG.
--pridat doplní reference k existujícím (jiný úhel kamery); VIDEO může být
i složka se snímky pojmenovanými "<t>.png".
"""
import json, os, sys
import cv2

args = sys.argv[1:]
pridat = "--pridat" in args
video, slug, *refs = [a for a in args if a != "--pridat"]
out = os.path.join(os.path.dirname(__file__), "..", "haly", slug)
os.makedirs(out, exist_ok=True)
cap = None if os.path.isdir(video) else cv2.VideoCapture(video)
items = []
if pridat and os.path.exists(os.path.join(out, "ref.json")):
    items = json.load(open(os.path.join(out, "ref.json")))["reference"]
zacatek = len(items)
for i, r in enumerate(refs, start=zacatek):
    ts, kos, cx, cy, w = r.split(",")
    t, cx, cy, w = float(ts), float(cx), float(cy), float(w)
    if cap is None:
        im = cv2.imread(os.path.join(video, ts + ".png"))
        ok = im is not None
    else:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, im = cap.read()
    assert ok, f"nelze načíst {t}"
    f = im.shape[1] / 1920
    g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    x1, y1 = max(0, int((cx - 4 * w) * f)), max(0, int((cy - 5.2 * w) * f))
    x2, y2 = min(g.shape[1], int((cx + 4 * w) * f)), min(g.shape[0], int((cy + 3.6 * w) * f))
    name = f"{kos}{i + 1}.png"
    cv2.imwrite(os.path.join(out, name), cv2.resize(g[y1:y2, x1:x2], None, fx=1 / f, fy=1 / f))
    items.append({"kos": kos, "soubor": name, "x": round(x1 / f, 1), "y": round(y1 / f, 1), "c": [cx, cy], "w": w})
json.dump({"reference": items}, open(os.path.join(out, "ref.json"), "w"), ensure_ascii=False, indent=1)
print("uloženo", len(items) - zacatek, "nových,", len(items), "referencí do", out)
