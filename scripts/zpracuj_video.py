"""Zpracování videa ze zápasu: spojení částí, nalezení střel na koš (AI), zápis na web.

Spouští GitHub Action „Zpracovat video“ (po nahrání z webu). Kroky:
  1. stáhne nahrané části z R2 a spojí je do jednoho MP4 (H.264, 1080p)
  2. nahraje výsledek zpět do R2 (to pak hraje web)
  3. v každém snímku najde herní koše podle referenčních výřezů haly
     (haly/<hala>/; neznámou halu si jednou označí AI sama)
  4. výřezy okolí košů (4 snímky/s) poskládá do listů a levný model
     (Claude Haiku) na nich hledá okamžiky, kdy je míč u obroučky
  5. každého kandidáta podrobně (8 snímků/s) posoudí Claude Opus:
     je to střela? dáno / nedáno?
  6. zapíše výsledek do data/videa.json a data/akce.json
     (akce čekají na potvrzení týmem – „Potvrdit akce“ u zápasu)

Lokální test bez R2 a bez AI:
  python scripts/zpracuj_video.py --zapas 553788 --soubory a.mp4 b.mp4 --bez-ai --bez-r2
"""
import argparse, base64, concurrent.futures as cf, datetime, json, math, os, re, subprocess, sys, time, unicodedata

import cv2
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
MODEL_HLEDANI = (os.environ.get("MODEL_HLEDANI") or "claude-haiku-5-5")   # projde všechny listy (levný)
MODEL_KONTROLA = (os.environ.get("MODEL_KONTROLA") or "claude-sonnet-5-5")  # posoudí kandidáty (vyhodnoceno 12/2026)
# 1 = každou chvíli navíc posoudí přesný model (dáno/nedáno); 0 = jen označit, posoudí tým
OVEROVAT = (os.environ.get("OVEROVAT") or "1") == "1"
USILI_KONTROLA = (os.environ.get("USILI_KONTROLA") or "low")
KURZ = float((os.environ.get("KURZ_USD_CZK") or "23"))
ROZPOCET_KC = float((os.environ.get("ROZPOCET_KC") or "50"))  # strop na zápas; zbytek kandidátů zůstane neověřený
CENY = {  # USD za milion tokenů (vstup, výstup)
    "claude-haiku-5-5": (0.10, 0.50), "claude-sonnet-5-5": (2.0, 10.0),
    "claude-opus-5-5": (4.0, 20.0), "claude-fable-5-2": (8.0, 40.0),
}
FPS_LOK = 5     # kolikrát za sekundu hledat koše
FPS_LIST = 4    # snímků/s v přehledových listech
FPS_DET = 8     # snímků/s při kontrole kandidáta
TS, COLS, ROWS = 128, 12, 6
utrata = {}


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


_varovani = [0]


def varuj(*a):
    """Varování viditelné v přehledu běhu na GitHubu (nejvýš 8)."""
    log(*a)
    _varovani[0] += 1
    if _varovani[0] <= 8:
        print("::warning title=AI::" + " ".join(str(x) for x in a).replace("\n", " ")[:500], flush=True)


def slug(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-") or "neznama"


# ---------- R2 ----------
def r2():
    import boto3
    return boto3.client(
        "s3", region_name="auto",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"], aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
    )


# ---------- 1. spojení ----------
WEB_VYSKA = 720  # rozlišení úsporné verze (pro pomalý internet, v přehrávači volba „SD“)
WEB_MENSI = True  # vedle plného 1080p se uloží i úsporná verze


def verze_web(video):
    """Cesta k menší verzi pro web (vedle plné), pokud existuje."""
    p = video[:-4] + f"-{WEB_VYSKA}.mp4"
    return p if os.path.exists(p) else video


def spoj(vstupy, vystup, od=0.0, trvani=None, web=WEB_MENSI):
    """Spojí části do jednoho MP4 (H.264, max 1080p, rychlé přetáčení na webu).
    S od/trvani převede jen úsek (pro souběžné zpracování po částech)."""
    seznam = vystup + ".txt"
    with open(seznam, "w") as f:
        for p in vstupy:
            f.write("file '%s'\n" % os.path.abspath(p).replace("'", "'\\''"))
    delky = [delka_souboru(p) for p in vstupy]
    log("části:", ", ".join(f"{d / 60:.1f} min" for d in delky))
    vyber_in = ["-ss", f"{od:.3f}"] if od > 0 else []
    vyber_out = ["-t", f"{trvani:.3f}"] if trvani else []
    # concat demuxer předpokládá stejné parametry částí (z jednoho telefonu ano);
    # jinak se použije pomalejší concat filtr
    zaklad = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "warning", "-stats"]
    # klíčový snímek každé 2 s: skok na akci (přetočení) je na webu rychlejší
    kod = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", "7000k", "-bufsize", "14000k", "-g", "60", "-pix_fmt", "yuv420p", "-r", "30",
           "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart"]
    scale = "scale=-2:'min(1080,ih)'"
    # menší verze pro web vzniká ve stejném běhu ffmpeg (video se dekóduje jen jednou)
    male = vystup[:-4] + f"-{WEB_VYSKA}.mp4" if web else None
    kod_m = [x for x in kod]
    kod_m[kod_m.index("-crf") + 1] = "24"
    kod_m[kod_m.index("-maxrate") + 1] = "2500k"
    kod_m[kod_m.index("-bufsize") + 1] = "5000k"
    mensi = f"scale=-2:'min({WEB_VYSKA},ih)'"
    # části z různých telefonů (např. Android + iPhone) mají jiný kodek/rozlišení/fps:
    # rychlé spojení by je slepilo špatně, rovnou se použije concat filtr
    druhy = {parametry(p) for p in vstupy}
    if len(druhy) > 1:
        log("části mají různý formát:", "; ".join(sorted(druhy)))
        r = subprocess.CompletedProcess([], 1)
    else:
        vstup = zaklad + vyber_in + ["-f", "concat", "-safe", "0", "-i", seznam]
        if male:
            r = subprocess.run(vstup + ["-filter_complex", f"[0:v]{scale},split=2[v1][v2];[v2]{mensi}[v3]",
                                        "-map", "[v1]", "-map", "0:a?"] + kod + vyber_out + [vystup]
                               + ["-map", "[v3]", "-map", "0:a?"] + kod_m + vyber_out + [male])
        else:
            r = subprocess.run(vstup + ["-vf", scale] + kod + vyber_out + [vystup])
    if r.returncode != 0:
        log("spojuji přes concat filtr (pomalejší, zvládne různé formáty)")
        ins = sum([["-i", p] for p in vstupy], [])
        n = len(vstupy)
        flt = "".join(f"[{i}:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30[v{i}];[{i}:a]aresample=48000[a{i}];" for i in range(n))
        flt += "".join(f"[v{i}][a{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=1[v][a]"
        vyber = (["-ss", f"{od:.3f}"] if od > 0 else []) + vyber_out
        if male:
            flt += f";[v]split=2[v1][v2];[v2]{mensi}[v3];[a]asplit=2[a1][a2]"
            subprocess.run(zaklad + ins + ["-filter_complex", flt, "-map", "[v1]", "-map", "[a1]"] + kod + vyber + [vystup]
                           + ["-map", "[v3]", "-map", "[a2]"] + kod_m + vyber + [male], check=True)
        else:
            subprocess.run(zaklad + ins + ["-filter_complex", flt, "-map", "[v]", "-map", "[a]"] + kod + vyber + [vystup], check=True)
    return delky


def parametry(p):
    """Kodek, rozlišení, fps, pixel formát a otočení videa + vzorkování zvuku (pro kontrolu, jestli jdou části spojit rychle)."""
    o = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
                                            "stream=codec_type,codec_name,width,height,r_frame_rate,pix_fmt,sample_rate:stream_side_data=rotation",
                                            "-of", "json", p]))
    v = next((x for x in o.get("streams", []) if x.get("codec_type") == "video"), {})
    a = next((x for x in o.get("streams", []) if x.get("codec_type") == "audio"), {})
    rot = next((d.get("rotation") for d in v.get("side_data_list", []) if "rotation" in d), 0)
    return f"{v.get('codec_name')} {v.get('width')}x{v.get('height')} {v.get('r_frame_rate')} {v.get('pix_fmt')} rot{rot} {a.get('codec_name')} {a.get('sample_rate')}"


def delka_souboru(p):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p]).strip() or 0)


# ---------- 3. koše ----------
SIFT = None


def sift():
    global SIFT
    if SIFT is None:
        SIFT = cv2.SIFT_create(nfeatures=4000)
    return SIFT


S = 0.5  # pracovní měřítko pro hledání (vůči 1920x1080)


def nacti_sablony(ref_dir):
    ref = json.load(open(os.path.join(ref_dir, "ref.json")))
    out = []
    for r in ref["reference"]:
        g = cv2.imread(os.path.join(ref_dir, r["soubor"]), cv2.IMREAD_GRAYSCALE)
        g = cv2.resize(g, None, fx=S, fy=S)
        kp, des = sift().detectAndCompute(g, None)
        if des is None or len(kp) < 15:
            continue
        pts = np.float32([[k.pt[0] + r["x"] * S, k.pt[1] + r["y"] * S] for k in kp])
        out.append({"kos": r["kos"], "pts": pts, "des": des, "c": (r["c"][0] * S, r["c"][1] * S), "w": r["w"] * S,
                    "min": r.get("min_inl", 10)})
    return out


def najdi_kose(g, tmpls, bf):
    """g = šedý snímek v měřítku S (960x540). Vrací {kos: [cx, cy, w, inl]} v 1920x1080."""
    kp, des = sift().detectAndCompute(g, None)
    found = {}
    if des is None or len(kp) < 20:
        return found
    fpts = np.float32([k.pt for k in kp])
    for tp in tmpls:
        m = bf.knnMatch(tp["des"], des, k=2)
        good = [a for a, b in (x for x in m if len(x) == 2) if a.distance < 0.75 * b.distance]
        if len(good) < 12:
            continue
        src = tp["pts"][[a.queryIdx for a in good]]
        dst = fpts[[a.trainIdx for a in good]]
        H, mask = cv2.findHomography(src, dst, cv2.RANSAC, 4.0)
        if H is None or int(mask.sum()) < tp.get("min", 10):
            continue
        inl = int(mask.sum())
        c = cv2.perspectiveTransform(np.float32([[tp["c"], (tp["c"][0] + tp["w"], tp["c"][1])]]), H)[0]
        w = float(np.hypot(*(c[1] - c[0])))
        if not (0.3 * tp["w"] < w < 3 * tp["w"]):
            continue
        cx, cy = float(c[0][0]) / S, float(c[0][1]) / S
        if not (-50 < cx < 1970 and -50 < cy < 1130):
            continue
        if tp["kos"] not in found or found[tp["kos"]][3] < inl:
            found[tp["kos"]] = [round(cx, 1), round(cy, 1), round(w / S, 1), inl]
    return found


def _lok_usek(args):
    video, ref_dir, t0, t1 = args
    tmpls = nacti_sablony(ref_dir)
    bf = cv2.BFMatcher()
    cap = cv2.VideoCapture(video)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    step = max(1, round(fps / FPS_LOK))
    i = int(round(t0 * fps / step)) * step
    cap.set(cv2.CAP_PROP_POS_FRAMES, i)
    res = {}
    while i / fps < t1:
        if not cap.grab():
            break
        if i % step == 0:
            _, im = cap.retrieve()
            g = cv2.cvtColor(cv2.resize(im, (960, 540)), cv2.COLOR_BGR2GRAY)
            res[round(i / fps, 3)] = najdi_kose(g, tmpls, bf)
        i += 1
    return res


def filtruj_velikost(res, okno=45.0):
    """Odfiltruje zjevné omyly: velikost obroučky musí sedět s obvyklou v okolí
    (±okno s). Místní medián, protože kamera může během zápasu změnit místo."""
    for k in sorted({k for v in res.values() for k in v}):
        ts = np.array(sorted(t for t, v in res.items() if k in v))
        ws = np.array([res[t][k][2] for t in ts])
        spatne = []
        for t, w in zip(ts, ws):
            a, b = np.searchsorted(ts, t - okno), np.searchsorted(ts, t + okno)
            med = float(np.median(ws[a:b]))
            if not (0.6 * med < w < 1.7 * med and res[t][k][3] >= 14):
                spatne.append(t)
        for t in spatne:
            del res[t][k]


def lokalizuj(video, ref_dir, delka, procesu):
    useky = [(video, ref_dir, delka * k / procesu, delka * (k + 1) / procesu) for k in range(procesu)]
    res = {}
    with cf.ProcessPoolExecutor(procesu) as ex:
        for r in ex.map(_lok_usek, useky):
            res.update(r)
    filtruj_velikost(res)
    n = len(res)
    for k in sorted({k for v in res.values() for k in v}):
        log(f"koš {k} nalezen v {sum(1 for v in res.values() if k in v)} z {n} snímků")
    return res


def poloha(loc_t, loc, t, kos):
    """Poloha koše v čase t (lineární interpolace mezi nejbližšími nálezy)."""
    j = int(np.searchsorted(loc_t, t))
    cand = [x for x in (j - 1, j) if 0 <= x < len(loc_t) and kos in loc[loc_t[x]]]
    if not cand:
        return None
    a, b = (loc[loc_t[x]][kos] for x in cand) if len(cand) == 2 else (None, None)
    if a and loc_t[cand[1]] - loc_t[cand[0]] < 0.5 and math.hypot(a[0] - b[0], a[1] - b[1]) < 2 * a[2]:
        u = (t - loc_t[cand[0]]) / max(1e-6, loc_t[cand[1]] - loc_t[cand[0]])
        return [a[i] + (b[i] - a[i]) * u for i in range(3)]
    x = min(cand, key=lambda x: abs(loc_t[x] - t))
    return loc[loc_t[x]][kos][:3] if abs(loc_t[x] - t) < 0.25 else None


def vyrez(im, p, ts):
    """Čtvercový výřez okolí obroučky (obroučka v horní třetině, pod ní síťka)."""
    f = im.shape[1] / 1920
    cx, cy, w = p[0] * f, p[1] * f, max(p[2], 30) * f
    s = int(4.5 * w)
    x1, y1 = int(cx - s / 2), int(cy - s / 2 + 0.2 * w)
    pad = cv2.copyMakeBorder(im, s, s, s, s, cv2.BORDER_CONSTANT)
    return cv2.resize(pad[y1 + s:y1 + 2 * s, x1 + s:x1 + 2 * s], (ts, ts))


def popis(tile, text, scale=0.45):
    cv2.rectangle(tile, (0, 0), (int(len(text) * 9 * scale / 0.45) + 4, int(16 * scale / 0.45)), (0, 0, 0), -1)
    cv2.putText(tile, text, (2, int(12 * scale / 0.45)), cv2.FONT_HERSHEY_SIMPLEX, scale, (0, 255, 255), 1, cv2.LINE_AA)


def mrizka(tiles, cols, ts):
    while len(tiles) % cols:
        tiles.append(np.zeros((ts, ts, 3), np.uint8))
    return np.vstack([np.hstack(tiles[r:r + cols]) for r in range(0, len(tiles), cols)])


# ---------- 4. přehledové listy ----------
def listy(video, loc, outdir, predpona="l"):
    os.makedirs(outdir, exist_ok=True)
    loc_t = np.array(sorted(loc))
    kose = sorted({k for v in loc.values() for k in v})
    cap = cv2.VideoCapture(video)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    step = max(1, round(fps / FPS_LIST))
    sheets, tiles, meta, i = [], [], [], 0

    def flush():
        nonlocal tiles, meta
        if not tiles:
            return
        p = os.path.join(outdir, f"{predpona}_{len(sheets):03d}.jpg")
        cv2.imwrite(p, mrizka(tiles, COLS, TS), [cv2.IMWRITE_JPEG_QUALITY, 85])
        sheets.append({"soubor": p, "dlazdice": meta})
        tiles, meta = [], []

    while cap.grab():
        if i % step == 0:
            t = i / fps
            im = None
            for k in kose:
                p = poloha(loc_t, loc, t, k)
                if p is None:
                    continue
                if im is None:
                    _, im = cap.retrieve()
                c = vyrez(im, p, TS)
                popis(c, f"{len(tiles) + 1}")
                tiles.append(c)
                meta.append({"t": round(t, 2), "kos": k})
                if len(tiles) >= COLS * ROWS:
                    flush()
        i += 1
    flush()
    log("přehledových listů:", len(sheets))
    return sheets


# ---------- AI ----------
_client = None


def client():
    global _client
    if _client is None:
        import anthropic
        _client = anthropic.Anthropic(max_retries=4)
    return _client


def img_block(path):
    return {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.standard_b64encode(open(path, "rb").read()).decode()}}


def zeptej(model, content, schema, system, max_tokens=8000, effort=None):
    kw = dict(model=model, max_tokens=max_tokens, system=system,
              messages=[{"role": "user", "content": content}],
              output_config={"format": {"type": "json_schema", "schema": schema}, **({"effort": effort} if effort else {})})
    if not model.startswith("claude-haiku"):
        # když bezpečnostní filtr dotaz odmítne, zkusí ho server na záložním modelu
        kw.update(betas=["server-side-fallback-2026-07-01"], fallbacks="default")
    import anthropic
    try:
        r = client().beta.messages.create(**kw)
    except (anthropic.AuthenticationError, anthropic.PermissionDeniedError):
        raise  # špatný klíč – nemá smysl zkoušet dál
    except anthropic.BadRequestError as e:
        varuj("chybný dotaz:", e.message)
        return None
    except anthropic.APIStatusError as e:
        varuj("chyba API", e.status_code, e.message)
        return None
    except anthropic.APIConnectionError:
        varuj("výpadek spojení s API")
        return None
    u = utrata.setdefault(model, [0, 0])
    u[0] += (r.usage.input_tokens or 0) + (r.usage.cache_read_input_tokens or 0) + (r.usage.cache_creation_input_tokens or 0)
    u[1] += r.usage.output_tokens or 0
    if r.stop_reason in ("refusal", "max_tokens"):
        varuj("odpověď nepoužitelná:", r.stop_reason)
        return None
    text = next((b.text for b in r.content if b.type == "text"), "")
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        varuj("nečitelná odpověď")
        return None


SYS_HLEDANI = (
    "Prohlížíš výřezy z amatérského basketbalového zápasu natáčeného z ochozu. Každá očíslovaná dlaždice "
    "je výřez okolí jedné obroučky (obroučka je zhruba v horní třetině dlaždice, pod ní síťka) v jednom "
    "okamžiku; dlaždice jdou po řadách v časovém pořadí, 4 za sekundu. Hledáš okamžiky, kdy míč přilétá "
    "k obroučce: míč těsně nad obroučkou, na obroučce, na desce u obroučky, v síťce nebo propadá síťkou, "
    "nebo se síťka zjevně rozhoupe po průchodu míče. Ignoruj míč daleko od obroučky, hráče bez míče a "
    "dlaždice, kde obroučka není vidět. Raději zahrň nejistý případ, než abys střelu vynechal."
)
SCHEMA_HLEDANI = {
    "type": "object",
    "properties": {"dlazdice": {"type": "array", "items": {"type": "integer"}, "description": "čísla dlaždic s míčem u obroučky"}},
    "required": ["dlazdice"], "additionalProperties": False,
}


def hledej(sheets):
    if not sheets:
        return []
    hity = []

    def jeden(sh):
        r = zeptej(MODEL_HLEDANI, [img_block(sh["soubor"]), {"type": "text", "text": f"Dlaždice 1–{len(sh['dlazdice'])}. Které ukazují míč u obroučky?"}],
                   SCHEMA_HLEDANI, SYS_HLEDANI, max_tokens=4000)
        out = []
        for n in (r or {}).get("dlazdice", []):
            if 1 <= n <= len(sh["dlazdice"]):
                out.append(sh["dlazdice"][n - 1])
        return out

    with cf.ThreadPoolExecutor(6) as ex:
        for i, o in enumerate(ex.map(jeden, sheets)):
            hity += o
            if i % 20 == 0:
                log(f"list {i + 1}/{len(sheets)}: zatím {len(hity)} dlaždic s míčem u koše")
    return hity


def shluky(hity, mezera=1.5, max_delka=4.0):
    out = []
    for k in sorted({h["kos"] for h in hity}):
        ts = sorted(h["t"] for h in hity if h["kos"] == k)
        cur = None
        for t in ts:
            if cur and t - cur[-1] <= mezera and t - cur[0] <= max_delka:
                cur.append(t)
            else:
                if cur:
                    out.append({"kos": k, "od": cur[0], "do": cur[-1]})
                cur = [t]
        if cur:
            out.append({"kos": k, "od": cur[0], "do": cur[-1]})
    return sorted(out, key=lambda x: x["od"])


def cena_usd():
    return sum(CENY.get(m, (5, 25))[0] * u[0] / 1e6 + CENY.get(m, (5, 25))[1] * u[1] / 1e6 for m, u in utrata.items())


def detail_listy(video, loc, kandidati, outdir, kvalita=88):
    """Pro každého kandidáta list 8 snímků/s od 1 s před do 1,5 s po."""
    os.makedirs(outdir, exist_ok=True)
    loc_t = np.array(sorted(loc))
    cap = cv2.VideoCapture(video)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    step = max(1, round(fps / FPS_DET))
    dts = 144
    for n, k in enumerate(kandidati):
        t0, t1 = max(0, k["od"] - 1.0), min(k["do"] + 1.5, k["od"] + 5.0)
        i = int(round(t0 * fps / step)) * step
        cap.set(cv2.CAP_PROP_POS_FRAMES, i)  # jeden skok na kandidáta, dál se čte po sobě
        tiles, ts = [], []
        while i / fps <= t1 + 1e-6 and cap.grab():
            if i % step == 0:
                t = i / fps
                p = poloha(loc_t, loc, t, k["kos"])
                if p is not None:
                    _, im = cap.retrieve()
                    c = vyrez(im, p, dts)
                    popis(c, str(len(tiles) + 1), 0.5)
                    tiles.append(c)
                    ts.append(round(t, 2))
            i += 1
        k["soubor"] = os.path.join(outdir, f"k_{n:03d}.jpg")
        k["casy"] = ts
        if tiles:
            cv2.imwrite(k["soubor"], mrizka(tiles, 10, dts), [cv2.IMWRITE_JPEG_QUALITY, kvalita])
    return [k for k in kandidati if k.get("casy")]


def ulozit_trenink(prace, gid, video_key, sheets, kand, akce, loc, bez_r2):
    """Uloží výřezy (přehledové listy celého zápasu + detail každé označené chvíle) do R2
    pod trenink/<zápas>/<video>/. Podle nich a potvrzených akcí se dá AI později doučit,
    i když se samotné video smaže."""
    prefix = f"{'test/' if video_key.startswith('test/') else ''}trenink/{gid}/{os.path.basename(video_key).rsplit('.', 1)[0]}"
    index = {
        "zapas": gid, "video": video_key, "fps_listy": FPS_LIST, "fps_detail": FPS_DET,
        "listy": [{"soubor": os.path.basename(x["soubor"]), "dlazdice": x["dlazdice"]} for x in sheets],
        "chvile": [{"soubor": "detail/" + os.path.basename(k["soubor"]), "kos": k["kos"], "od": k["od"], "do": k["do"],
                    "casy": k["casy"], "t": a["t"]} for k, a in kand],
    }
    soubory = [(x["soubor"], f"listy/{os.path.basename(x['soubor'])}") for x in sheets]
    soubory += [(k["soubor"], f"detail/{os.path.basename(k['soubor'])}") for k, _ in kand]
    ip = os.path.join(prace, "trenink.json")
    json.dump(index, open(ip, "w"), ensure_ascii=False)
    kp = os.path.join(prace, "kose.json")
    soubory += [(ip, "index.json"), (kp, "kose.json")]
    velikost = sum(os.path.getsize(f) for f, _ in soubory if os.path.exists(f))
    if bez_r2:
        log(f"výřezy pro učení připraveny lokálně ({velikost / 1e6:.0f} MB)")
        return
    s3 = r2()
    with cf.ThreadPoolExecutor(8) as ex:
        list(ex.map(lambda x: s3.upload_file(x[0], os.environ["R2_BUCKET"], f"{prefix}/{x[1]}"), [x for x in soubory if os.path.exists(x[0])]))
    log(f"výřezy pro učení uloženy: {prefix} ({len(soubory)} souborů, {velikost / 1e6:.0f} MB)")


SYS_KONTROLA = (
    "Jsi pečlivý statistik amatérského basketbalu. Dostaneš sekvence výřezů okolí jedné obroučky "
    "(8 snímků za sekundu, dlaždice očíslované v časovém pořadí po řadách; obroučka je v horní třetině "
    "dlaždice, pod ní síťka). U každé sekvence rozhodni: (1) je to střela na tento koš (míč letí k obroučce "
    "a dotkne se obroučky/desky nebo jde přímo do koše)? Přihrávka, doskok bez střely nebo míč mimo "
    "není střela. (2) Pokud ano: dáno = míč propadl obroučkou shora dolů skrz síťku; nedáno = odrazil se "
    "ven; nejiste = nejde to poznat. (3) Číslo dlaždice, kde je míč u obroučky nejblíž. Rozhoduj podle "
    "míče, ne podle reakce hráčů."
)
SCHEMA_KONTROLA = {
    "type": "object",
    "properties": {"sekvence": {"type": "array", "items": {
        "type": "object",
        "properties": {
            "id": {"type": "integer"},
            "strela": {"type": "boolean"},
            "vysledek": {"type": "string", "enum": ["dano", "nedano", "nejiste"]},
            "dlazdice": {"type": "integer"},
        },
        "required": ["id", "strela", "vysledek", "dlazdice"], "additionalProperties": False}}},
    "required": ["sekvence"], "additionalProperties": False,
}


def kontroluj(kandidati, po=6):
    skupiny = [kandidati[i:i + po] for i in range(0, len(kandidati), po)]

    def jedna(sk):
        if cena_usd() * KURZ > ROZPOCET_KC:  # rozpočet vyčerpán: kandidáti zůstanou k ručnímu posouzení
            return [(k, {"id": 0, "strela": True, "vysledek": "nejiste", "dlazdice": len(k["casy"]) // 2}) for k in sk]
        content = []
        for j, k in enumerate(sk, 1):
            content += [{"type": "text", "text": f"Sekvence {j} ({len(k['casy'])} dlaždic):"}, img_block(k["soubor"])]
        content.append({"type": "text", "text": f"Posuď všech {len(sk)} sekvencí."})
        r = zeptej(MODEL_KONTROLA, content, SCHEMA_KONTROLA, SYS_KONTROLA, max_tokens=16000, effort=USILI_KONTROLA)
        out = []
        for x in (r or {}).get("sekvence", []):
            if 1 <= x["id"] <= len(sk):
                out.append((sk[x["id"] - 1], x))
        return out

    vysl = []
    with cf.ThreadPoolExecutor(4) as ex:
        for i, o in enumerate(ex.map(jedna, skupiny)):
            vysl += o
            log(f"kontrola {i + 1}/{len(skupiny)}")
    return vysl


def akce_z(vysl):
    """Akce z výsledků kontroly. Chvíle, které kontrola za střelu nepovažuje, se
    nezahazují: dostanou ai="nic" a web je při potvrzování přeskakuje (dají se projít)."""
    akce = []
    for k, x in vysl:
        i = min(max(1, x["dlazdice"]), len(k["casy"])) - 1
        akce.append({"t": round(k["casy"][i], 1), "v": 0, "kos": k["kos"], "ai": x["vysledek"] if x["strela"] else "nic"})
    akce.sort(key=lambda a: a["t"])
    out = []
    for a in akce:  # jedna střela nemá být dvakrát
        if out and out[-1]["kos"] == a["kos"] and a["t"] - out[-1]["t"] < 1.5:
            if out[-1]["ai"] == "nic" and a["ai"] != "nic":
                out[-1].update(t=a["t"], ai=a["ai"])
            elif a["ai"] == "dano":
                out[-1]["ai"] = "dano"
            continue
        out.append(a)
    return out


# ---------- automatické reference pro neznámou halu ----------
SCHEMA_KOSE = {
    "type": "object",
    "properties": {"kose": {"type": "array", "items": {
        "type": "object",
        "properties": {
            "konec": {"type": "string", "enum": ["levy", "pravy"]},
            "x": {"type": "number"}, "y": {"type": "number"}, "sirka": {"type": "number"},
        },
        "required": ["konec", "x", "y", "sirka"], "additionalProperties": False}}},
    "required": ["kose"], "additionalProperties": False,
}


def auto_reference(video, delka, ref_dir):
    os.makedirs(ref_dir, exist_ok=True)
    cap = cv2.VideoCapture(video)
    items, nahled = [], []
    for n, t in enumerate(np.linspace(delka * 0.05, delka * 0.95, 12)):
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, im = cap.read()
        if not ok:
            continue
        im = cv2.resize(im, (1920, 1080))
        p = os.path.join(ref_dir, f"_snimek{n}.jpg")
        cv2.imwrite(p, im, [cv2.IMWRITE_JPEG_QUALITY, 90])
        r = zeptej(MODEL_KONTROLA, [img_block(p), {"type": "text", "text":
            "Snímek 1920x1080 z basketbalového zápasu (kamera na ochozu). Najdi obroučky dvou košů HLAVNÍHO hřiště, "
            "na kterých se hraje zápas (na koncích hlavního hřiště). Ignoruj boční/tréninkové koše na příčných hřištích "
            "a vytažené koše. Pro každý viditelný uveď, na kterém konci hřiště je (levý/pravý z pohledu kamery), "
            "střed obroučky v pixelech (x, y) a šířku obroučky v pixelech. Žádný viditelný = prázdný seznam."}],
            SCHEMA_KOSE, "Odpovídej přesně podle schématu, souřadnice v pixelech obrázku.", max_tokens=8000, effort="medium")
        os.remove(p)
        for k in (r or {}).get("kose", []):
            cx, cy, w = k["x"], k["y"], max(18, min(150, k["sirka"]))
            if not (0 < cx < 1920 and 0 < cy < 1080):
                continue
            kos = "A" if k["konec"] == "levy" else "B"
            g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
            x1, y1 = max(0, int(cx - 4 * w)), max(0, int(cy - 5.2 * w))
            x2, y2 = min(1920, int(cx + 4 * w)), min(1080, int(cy + 3.6 * w))
            name = f"{kos}{len(items) + 1}.png"
            cv2.imwrite(os.path.join(ref_dir, name), g[y1:y2, x1:x2])
            items.append({"kos": kos, "soubor": name, "x": x1, "y": y1, "c": [cx, cy], "w": w, "t": round(float(t), 1)})
            cv2.circle(im, (int(cx), int(cy)), int(w / 2) + 4, (0, 255, 255), 3)
            cv2.putText(im, kos, (int(cx + w), int(cy)), cv2.FONT_HERSHEY_SIMPLEX, 1.5, (0, 255, 255), 3)
            nahled.append(cv2.resize(im[max(0, y1):y2, max(0, x1):x2], (240, 240)))
    json.dump({"reference": items, "auto": True}, open(os.path.join(ref_dir, "ref.json"), "w"), ensure_ascii=False, indent=1)
    if nahled:
        cv2.imwrite(os.path.join(ref_dir, "nahled.jpg"), mrizka(nahled, 6, 240))
    log(f"automatické reference: {len(items)} ({', '.join(sorted({i['kos'] for i in items}))})")
    return len(items)


# ---------- souběžné zpracování po úsecích ----------
def klice_casti(a):
    keys = [k for k in a.klice.split(",") if k]
    for k in keys:
        if not re.fullmatch(rf"syrove/{a.zapas}/[\w.-]+", k):
            sys.exit(f"podezřelý klíč {k}")
    if not keys:
        sys.exit("žádné části videa")
    return keys


def zpracuj_usek(a, g):
    """Jeden z N souběžných běhů: převede svůj úsek zápasu a najde v něm koše + připraví listy.
    Stáhne jen ty části videa, které do úseku zasahují."""
    k, n = (int(x) for x in a.usek.split("/"))
    os.makedirs(a.prace, exist_ok=True)
    lokal = {}
    if a.soubory:  # zkouška bez R2
        keys, delky = a.soubory, [delka_souboru(x) for x in a.soubory]
    else:
        keys, s3, b = klice_casti(a), r2(), os.environ["R2_BUCKET"]
        try:  # délky částí z hlavičky přímo v R2 (stahovat celé není potřeba)
            delky = [delka_souboru(s3.generate_presigned_url("get_object", Params={"Bucket": b, "Key": x}, ExpiresIn=3600)) for x in keys]
        except Exception as e:
            log("délky z R2 nezjištěny, stahuji vše:", repr(e))
            delky = None

    def stahni(i):
        if a.soubory:
            return keys[i]
        if i not in lokal:
            lokal[i] = os.path.join(a.prace, f"cast{i}.mp4")
            log("stahuji", keys[i])
            s3.download_file(b, keys[i], lokal[i])
        return lokal[i]
    if delky is None:
        delky = [delka_souboru(stahni(i)) for i in range(len(keys))]
    zac = [sum(delky[:i]) for i in range(len(keys))]
    D = sum(delky)
    t0, t1 = D * k / n, D * (k + 1) / n
    pouzit = [i for i in range(len(keys)) if zac[i] < t1 and zac[i] + delky[i] > t0] or [len(keys) - 1]
    with cf.ThreadPoolExecutor(4) as ex:
        casti = list(ex.map(stahni, pouzit))
    log(f"úsek {k + 1}/{n}: {t0 / 60:.1f}–{t1 / 60:.1f} min z {D / 60:.1f} min")
    video = os.path.join(a.prace, "usek.mp4")
    spoj(casti, video, od=t0 - zac[pouzit[0]], trvani=None if k == n - 1 else t1 - t0)
    for p in lokal.values():
        os.remove(p)
    delka = delka_souboru(video)
    info = {"k": k, "n": n, "delka": delka, "loc": None, "listy": [],
            "casti": [{"klic": x, "delka": round(d, 3)} for x, d in zip(keys, delky)]}
    hala = slug(f"{g.get('hala') or ''} {g.get('mesto') or ''}")
    ref_dir = os.path.join(ROOT, "haly", hala)
    if os.path.exists(os.path.join(ref_dir, "ref.json")):
        log("hledám koše v hale", hala)
        loc = lokalizuj(video, ref_dir, delka, os.cpu_count() or 2)
        sheets = listy(video, loc, os.path.join(a.prace, "listy"), predpona=f"l{k}")
        info["loc"] = {str(t): v for t, v in loc.items()}
        info["listy"] = [{"soubor": os.path.basename(x["soubor"]), "dlazdice": x["dlazdice"]} for x in sheets]
    else:
        log("hala", hala, "nemá reference – koše se najdou až po spojení")
    json.dump(info, open(os.path.join(a.prace, "usek.json"), "w"))


def spoj_useky(adr, prace):
    """Slepí převedené úseky bez nového převodu a sloučí jejich nálezy (časy posune)."""
    dirs = sorted((d for d in os.listdir(adr) if os.path.exists(os.path.join(adr, d, "usek.json"))),
                  key=lambda d: json.load(open(os.path.join(adr, d, "usek.json")))["k"])
    infos = [json.load(open(os.path.join(adr, d, "usek.json"))) for d in dirs]
    if not infos or len(infos) != infos[0]["n"]:
        sys.exit(f"chybí úseky: mám {len(infos)} z {infos[0]['n'] if infos else '?'}")
    video = os.path.join(prace, "zapas.mp4")
    seznam = video + ".txt"
    with open(seznam, "w") as f:
        for d in dirs:
            f.write("file '%s'\n" % os.path.abspath(os.path.join(adr, d, "usek.mp4")).replace("'", "'\\''"))
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "warning", "-f", "concat", "-safe", "0", "-i", seznam,
                    "-c", "copy", "-movflags", "+faststart", video], check=True)
    male = [os.path.join(adr, d, f"usek-{WEB_VYSKA}.mp4") for d in dirs]
    if all(os.path.exists(x) for x in male):
        with open(seznam, "w") as f:
            for x in male:
                f.write("file '%s'\n" % os.path.abspath(x).replace("'", "'\\''"))
        subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "warning", "-f", "concat", "-safe", "0", "-i", seznam,
                        "-c", "copy", "-movflags", "+faststart", video[:-4] + f"-{WEB_VYSKA}.mp4"], check=True)
    casti = infos[0].get("casti")
    if any(i["loc"] is None for i in infos):
        return video, None, None, casti
    loc, sheets, off = {}, [], 0.0
    for d, i in zip(dirs, infos):
        for t, v in i["loc"].items():
            loc[round(float(t) + off, 3)] = v
        for x in i["listy"]:
            sheets.append({"soubor": os.path.join(adr, d, "listy", x["soubor"]),
                           "dlazdice": [dict(m, t=round(m["t"] + off, 2)) for m in x["dlazdice"]]})
        off += i["delka"]
    log(f"spojeno {len(infos)} úseků, přehledových listů: {len(sheets)}")
    return video, loc, sheets, casti


# ---------- zápis na web ----------
def doplnene_akce(stare, stare_casti, nove_casti, nove_akce, odstup=3.0):
    """Při novém zpracování (doplněné části nebo lepší hledání košů) se už prošlé akce
    přepočítají na časy v novém videu (podle části, ve které byly). Neprošlé návrhy AI
    se nahradí novými; z nových se přidají jen ty, které nejsou do `odstup` s od
    prošlé akce na stejném koši."""
    if not (stare and stare.get("akce") and stare_casti and nove_casti):
        return nove_akce, 0
    zac = lambda cc: {c["klic"]: (sum(x["delka"] for x in cc[:i]), c["delka"]) for i, c in enumerate(cc)}
    zs, zn = zac(stare_casti), zac(nove_casti)
    prevzate = []
    for x in stare["akce"]:
        if x.get("ai") and not x.get("stav"):
            continue  # neprošlý návrh AI – nahradí ho nové hledání
        for k, (z, d) in zs.items():
            if z <= x["t"] < z + d + 0.5 and k in zn:
                prevzate.append(dict(x, t=round(zn[k][0] + x["t"] - z, 1)))
                break
    if not prevzate:
        return nove_akce, 0
    pridane = [x for x in nove_akce
               if not any(a.get("kos") == x.get("kos") and abs(a["t"] - x["t"]) < odstup for a in prevzate)]
    return sorted(prevzate + pridane, key=lambda x: x["t"]), len(prevzate)


def zapis(vysledek):
    gid = vysledek["zapas"]
    pv = os.path.join(ROOT, "data", "videa.json")
    pa = os.path.join(ROOT, "data", "akce.json")
    videa = json.load(open(pv)) if os.path.exists(pv) else {}
    akce = json.load(open(pa)) if os.path.exists(pa) else {}
    e = videa.get(gid) or {"videa": [], "udalosti": []}
    stare_casti = e.get("casti")
    hlavni = {"url": vysledek["url"], "nazev": "Celý zápas"}
    if vysledek.get("url_sd"):
        hlavni["nizsi"] = vysledek["url_sd"]  # úsporná verze pro pomalý internet
    e["videa"] = [hlavni] + [v for v in e.get("videa", []) if v.get("youtube")]
    if vysledek.get("casti"):
        e["casti"] = vysledek["casti"]
    videa[gid] = e
    if vysledek.get("akce") is not None:
        seznam, prevzato = doplnene_akce(akce.get(gid), stare_casti, vysledek.get("casti"), vysledek["akce"])
        nove = {"akce": seznam, "potvrzeno": False, "upraveno": datetime.date.today().isoformat(),
                "zdroj": f"AI ({vysledek['modely']})" + (f", převzato {prevzato} dřívějších akcí" if prevzato else "")}
        stare = akce.get(gid)
        if stare:  # předchozí (třeba už potvrzené) akce k jinému videu se nezahodí
            nove["archiv"] = (stare.pop("archiv", []) + [stare])[-3:]
        akce[gid] = nove
    json.dump(videa, open(pv, "w"), ensure_ascii=False, indent=1)
    json.dump(akce, open(pa, "w"), ensure_ascii=False, indent=1, sort_keys=True)
    log(f"zapsáno: {len(vysledek['akce'] or [])} akcí k zápasu {gid}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zapas", required=True)
    ap.add_argument("--klice", default="", help="klíče částí v R2 oddělené čárkou (v pořadí)")
    ap.add_argument("--soubory", nargs="*", help="místo R2: lokální soubory")
    ap.add_argument("--prace", default="prace")
    ap.add_argument("--bez-ai", action="store_true")
    ap.add_argument("--bez-r2", action="store_true")
    ap.add_argument("--test", action="store_true", help="zkušební běh: ukládá pod test/, na web nic")
    ap.add_argument("--zapsat", help="jen zapsat hotový výsledek (JSON) do data/")
    ap.add_argument("--hotove-video", help="přeskočit spojování (pro testy)")
    ap.add_argument("--usek", help="K/N: zpracovat jen K-tý z N úseků (souběžné běhy)")
    ap.add_argument("--useky", help="složka s hotovými úseky: slepit je a dokončit (AI, zápis)")
    a = ap.parse_args()
    if a.zapsat:
        return zapis(json.load(open(a.zapsat)))
    if not re.fullmatch(r"\d+", a.zapas):
        sys.exit("špatné číslo zápasu")
    liga = json.load(open(os.path.join(ROOT, "data", "liga.json")))
    g = next((z for z in liga["zapasy"] if z["id"] == a.zapas), None)
    if not g:
        sys.exit(f"zápas {a.zapas} není v data/liga.json")
    cfg = json.load(open(os.path.join(ROOT, "config.json")))
    os.makedirs(a.prace, exist_ok=True)
    t_start = float(os.environ.get("ZACATEK") or time.time())  # u souběžného běhu čas od začátku celého zpracování
    if a.usek:
        return zpracuj_usek(a, g)
    loc = sheets = casti_info = None

    # 1. stáhnout a spojit
    if a.useky:
        casti = []
        video, loc, sheets, casti_info = spoj_useky(a.useky, a.prace)
    elif a.soubory or a.hotove_video:
        casti = a.soubory or [a.hotove_video]
    else:
        s3, casti = r2(), []
        for i, k in enumerate(filter(None, a.klice.split(","))):
            if not re.fullmatch(rf"syrove/{a.zapas}/[\w.-]+", k):
                sys.exit(f"podezřelý klíč {k}")
            p = os.path.join(a.prace, f"cast{i}.mp4")
            log("stahuji", k)
            s3.download_file(os.environ["R2_BUCKET"], k, p)
            casti.append(p)
    if not casti and not a.useky:
        sys.exit("žádné části videa")
    if a.useky:
        pass
    elif a.hotove_video:
        video = a.hotove_video
    else:
        video = os.path.join(a.prace, "zapas.mp4")
        log("spojuji", len(casti), "částí")
        delky = spoj(casti, video)
        if not a.soubory:
            casti_info = [{"klic": x, "delka": round(d, 3)} for x, d in zip(filter(None, a.klice.split(",")), delky)]
    delka = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video]).strip())
    log(f"hotové video: {delka / 60:.1f} min, {os.path.getsize(video) / 1e9:.2f} GB")
    sd = verze_web(video)
    sd = sd if sd != video else None
    if sd:
        log(f"úsporná verze {WEB_VYSKA}p: {os.path.getsize(sd) / 1e9:.2f} GB")

    # 2. nahrát do R2
    key = f"{'test/' if a.test else ''}zapasy/{a.zapas}/zapas-{a.zapas}-{int(time.time())}.mp4"
    url = f"{cfg.get('video_api', '').rstrip('/')}/v/{key}"
    key_sd = key[:-4] + f"-{WEB_VYSKA}.mp4"
    url_sd = f"{cfg.get('video_api', '').rstrip('/')}/v/{key_sd}" if sd else None
    if not a.bez_r2:
        from boto3.s3.transfer import TransferConfig
        log("nahrávám do R2", key)
        r2().upload_file(video, os.environ["R2_BUCKET"], key, ExtraArgs={"ContentType": "video/mp4"},
                         Config=TransferConfig(multipart_chunksize=64 * 1024 * 1024, max_concurrency=8))
        if sd:
            log("nahrávám do R2", key_sd)
            r2().upload_file(sd, os.environ["R2_BUCKET"], key_sd, ExtraArgs={"ContentType": "video/mp4"},
                             Config=TransferConfig(multipart_chunksize=64 * 1024 * 1024, max_concurrency=8))

    # 3.–5. akce
    akce = None
    modely = f"{MODEL_HLEDANI} + {MODEL_KONTROLA}"
    try:
        if loc is None:
            hala = slug(f"{g.get('hala') or ''} {g.get('mesto') or ''}")
            ref_dir = os.path.join(ROOT, "haly", hala)
            if not os.path.exists(os.path.join(ref_dir, "ref.json")):
                if a.bez_ai:
                    raise RuntimeError(f"hala {hala} nemá reference a AI je vypnutá")
                log("neznámá hala", hala, "– koše označí AI")
                if not auto_reference(video, delka, ref_dir):
                    raise RuntimeError("AI nenašla koše")
            log("hledám koše v hale", hala)
            loc = lokalizuj(video, ref_dir, delka, os.cpu_count() or 2)
            sheets = listy(video, loc, os.path.join(a.prace, "listy"))
        json.dump(loc, open(os.path.join(a.prace, "kose.json"), "w"))
        if a.bez_ai:
            log("AI vypnutá – končím po přípravě listů")
        else:
            hity = hledej(sheets)
            print(f"::notice title=Hledání::{len(hity)} dlaždic s míčem u koše z {len(sheets)} listů", flush=True)
            kand = shluky(hity)
            log("kandidátů na střelu:", len(kand))
            if OVEROVAT:
                kand = detail_listy(video, loc, kand, a.prace)
                akce = akce_z(kontroluj(kand))
                log(f"střel: {len(akce)}, z toho asi dáno {sum(1 for x in akce if x['ai'] == 'dano')}")
            else:  # jen označit – dáno/nedáno posoudí tým sám
                kand = detail_listy(video, loc, kand, os.path.join(a.prace, "detail"), kvalita=80)
                akce = [{"t": round(k["od"] + min(1.0, (k["do"] - k["od"]) / 2), 1), "v": 0, "kos": k["kos"], "ai": "kandidat"} for k in kand]
                modely = MODEL_HLEDANI
                log(f"označeno chvil s míčem u koše: {len(akce)}")
            try:
                par = [(k, x) for k in kand for x in akce if x["kos"] == k["kos"] and k["od"] - 1 <= x["t"] <= k["do"] + 1.5]
                seen, par1 = set(), []
                for k, x in par:  # každá akce jednou
                    if id(x) not in seen:
                        seen.add(id(x)); par1.append((k, x))
                ulozit_trenink(a.prace, a.zapas, key, sheets, par1, akce, loc, a.bez_r2)
            except Exception as e:
                log("uložení výřezů selhalo:", repr(e))
    except Exception as e:  # video se má na web dostat i když hledání akcí selže
        varuj("hledání akcí selhalo:", repr(e))

    cena = cena_usd()
    souhrn = (f"Zápas {a.zapas}: video {delka / 60:.0f} min, akcí {len(akce) if akce is not None else '–'}, "
              f"AI cca {cena * KURZ:.1f} Kč (${cena:.2f}), trvalo {(time.time() - t_start) / 60:.0f} min")
    for m, u in utrata.items():
        souhrn += f"\n- {m}: {u[0]:,} vstupních / {u[1]:,} výstupních tokenů"
    log(souhrn)
    print("::notice title=Souhrn::" + souhrn.replace("\n", " · "), flush=True)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        open(os.environ["GITHUB_STEP_SUMMARY"], "a").write(souhrn + "\n")
    json.dump({"zapas": a.zapas, "url": url, "url_sd": url_sd, "akce": akce, "modely": modely, "souhrn": souhrn.splitlines()[0], "casti": casti_info},
              open(os.path.join(a.prace, "vysledek.json"), "w"), ensure_ascii=False)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # chyba viditelná i v přehledu běhu na GitHubu
        msg = f"{type(e).__name__}: {e}".replace("\n", " ")[:600]
        print(f"::error title=Zpracování videa selhalo::{msg}", flush=True)
        raise
