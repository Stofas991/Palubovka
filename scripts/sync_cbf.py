#!/usr/bin/env python3
"""Stáhne rozpis, výsledky, tabulku a statistiky hráčů z veřejných XML exportů ČBF.

Výstup:
  data/liga.json            – rozpis + tabulka (malý soubor, načítá se hned)
  data/zapasy/<id>.json     – statistiky hráčů pro odehrané zápasy
  data/kalendar/<tym>.ics   – rozpis zápasů týmu pro kalendář v telefonu (odběr přes webcal://)

Spuštění:  python3 scripts/sync_cbf.py
           python3 scripts/sync_cbf.py --po-zapase   rychlá kontrola: stáhne jen tehdy,
              když náš zápas už skončil, ale výsledek nebo statistiky ještě chybí
Používá jen standardní knihovnu Pythonu.
"""
import datetime as dt
import json
import pathlib
import time
import urllib.request
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
GAMES_DIR = DATA / "zapasy"
CONFIG = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))

XML = "https://www.cbf.cz/xml/"
API = "https://www.cbf.cz/xml/api/"
UA = "basket-liga-sync/1.0 (+https://github.com)"

# Statistiky hráčů znovu stahujeme ještě tolik dní po zápase (zápis se může opravit).
REFRESH_DAYS = 14


def fetch(url: str, tries: int = 4) -> bytes:
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise
            print(f"  chyba {e!r}, zkouším znovu…")
            time.sleep(2 ** i)
    raise RuntimeError("unreachable")


def text(el, path, default=None):
    v = el.findtext(path)
    return v.strip() if v and v.strip() else default


def as_int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def parse_schedule(xml_bytes: bytes):
    root = ET.fromstring(xml_bytes)
    games = []
    for g in root.findall("game"):
        teams = {t.get("guest"): t for t in g.findall("team")}
        home, guest = teams.get("0"), teams.get("1")
        a = as_int(text(g, "result/score/a"))
        b = as_int(text(g, "result/score/b"))
        played = (a + b) > 0
        gtime = text(g, "gtime")
        partials = []
        for p in g.findall("result/partials/partial"):
            partials.append([as_int(text(p, "a")), as_int(text(p, "b"))])
        games.append({
            "id": text(g, "id"),
            "kolo": as_int(text(g, "round")),
            "datum": text(g, "gdate"),
            "cas": None if (not gtime or gtime.startswith("00:00")) else gtime[:5],
            "hala": text(g, "place"),
            "mesto": text(g, "city"),
            "domaci": {"id": text(home, "id"), "nazev": text(home, "name")},
            "hoste": {"id": text(guest, "id"), "nazev": text(guest, "name")},
            "skore": [a, b] if played else None,
            "ctvrtiny": partials if played else [],  # kumulativní stav po 1.–3. čtvrtině
            "live": text(g, "result/urllive"),
        })
    games.sort(key=lambda x: (x["datum"] or "", x["cas"] or "", x["id"]))
    return games


def parse_table(xml_bytes: bytes):
    root = ET.fromstring(xml_bytes)
    rows = []
    for t in root.findall("team"):
        rows.append({
            "poradi": as_int(text(t, "pos")),
            "id": text(t, "id"),
            "nazev": text(t, "name"),
            "z": as_int(text(t, "gp")),
            "v": as_int(text(t, "gw")),
            "p": as_int(text(t, "gl")),
            "dal": as_int(text(t, "sp")),
            "dostal": as_int(text(t, "sm")),
            "body": as_int(text(t, "pt")),
        })
    return rows


def parse_box(js: dict):
    """Zredukuje detail zápasu z API ČBF na to, co web potřebuje (bez kontaktů apod.)."""
    info = (js.get("gameInfo") or [{}])[0]
    players = []
    for p in js.get("playerStats") or []:
        n = lambda k: as_int(p.get(k))  # noqa: E731
        players.append({
            "tym": p.get("IDteam"),
            "cislo": p.get("number"),
            "jmeno": f"{p.get('first_name') or ''} {p.get('last_name') or ''}".strip(),
            "hrac_id": p.get("groupby"),
            "body": n("PTS"),
            "tri": n("ZS3P"),
            "dva": n("ZS2DP") + n("ZS2KP") + n("ZS2PP"),
            "tv": n("ZS1P"),
            "tv_pokusy": n("ZS1P") + n("ZS1M"),
            "fauly": n("ZPF"),
            "zakladni": p.get("STARTER") == "1",
        })
    players.sort(key=lambda x: (-x["body"], x["jmeno"]))
    return {
        "id": info.get("IDgame"),
        "ulice": info.get("street"),
        "gps": [info.get("lat"), info.get("lon")] if info.get("lat") else None,
        "rozhodci": [x for x in (
            " ".join(filter(None, [info.get("u1n1"), info.get("u1n2")])),
            " ".join(filter(None, [info.get("u2n1"), info.get("u2n2")])),
            " ".join(filter(None, [info.get("u3n1"), info.get("u3n2")])),
        ) if x],
        "hraci": players,
    }


def write_json(path: pathlib.Path, obj) -> bool:
    if path.name == "hraci.json":  # velký soubor: bez odsazení, každý řádek statistik zvlášť
        rows = ",\n".join(json.dumps(r, ensure_ascii=False) for r in obj["radky"])
        new = ('{"hraci": ' + json.dumps(obj["hraci"], ensure_ascii=False) + ',\n"radky": [\n' + rows + "\n]}\n")
    else:
        new = json.dumps(obj, ensure_ascii=False, indent=1, sort_keys=False) + "\n"
    if path.exists() and path.read_text(encoding="utf-8") == new:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(new, encoding="utf-8")
    return True


def build_players(games) -> int:
    """Sloučí statistiky ze všech zápasů do jednoho souboru data/hraci.json (pro žebříčky a profily).

    radky: [zápas, hráč, tým, body, trojky, dvojky, TH dané, TH pokusy, fauly, základ 0/1]
    """
    hraci, radky = {}, []
    for g in games:  # chronologicky
        path = GAMES_DIR / f"{g['id']}.json"
        if not g["skore"] or not path.exists():
            continue
        box = json.loads(path.read_text(encoding="utf-8"))
        for p in box["hraci"]:
            pid = p.get("hrac_id") or p["jmeno"]
            hraci[pid] = {"jmeno": p["jmeno"], "tym": p["tym"], "cislo": p.get("cislo")}
            radky.append([g["id"], pid, p["tym"], p["body"], p["tri"], p["dva"],
                          p["tv"], p["tv_pokusy"], p["fauly"], 1 if p.get("zakladni") else 0])
    return int(write_json(DATA / "hraci.json", {"hraci": hraci, "radky": radky}))


# ---------- kalendář (iCalendar) ----------
WEB = "https://palubovka.cz/"
VTIMEZONE = """BEGIN:VTIMEZONE
TZID:Europe/Prague
BEGIN:DAYLIGHT
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
TZNAME:CEST
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
TZNAME:CET
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE"""


def ics_text(v: str) -> str:
    return str(v).replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def ics_fold(line: str) -> str:
    """Řádky iCalendaru mají mít nejvýš 75 bajtů; delší se zalomí (pokračování začíná mezerou)."""
    out, cur = [], b""
    for ch in line:
        b = ch.encode("utf-8")
        if len(cur) + len(b) > (75 if not out else 74):
            out.append(cur.decode("utf-8"))
            cur = b""
        cur += b
    out.append(cur.decode("utf-8"))
    return "\r\n ".join(out)


def build_calendars(liga) -> int:
    """Pro každý tým soubor data/kalendar/<id>.ics se všemi jeho zápasy sezóny.

    Obsah se mění jen při změně rozpisu nebo výsledku (DTSTAMP je odvozený z data
    zápasu), aby každá synchronizace nevytvářela zbytečný commit.
    """
    changed = 0
    for t in liga["tabulka"]:
        tid = t["id"]
        lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//palubovka.cz//rozpis//CS", "CALSCALE:GREGORIAN",
                 "METHOD:PUBLISH", f"X-WR-CALNAME:{ics_text(t['nazev'])} – zápasy",
                 "X-WR-TIMEZONE:Europe/Prague", "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
                 "X-PUBLISHED-TTL:PT6H", *VTIMEZONE.split("\n")]
        for g in liga["zapasy"]:
            if tid not in (g["domaci"]["id"], g["hoste"]["id"]) or not g.get("datum"):
                continue
            d = g["datum"].replace("-", "")
            nazev = f"{g['domaci']['nazev']} – {g['hoste']['nazev']}"
            if g.get("skore"):
                nazev += f" ({g['skore'][0]}:{g['skore'][1]})"
            misto = ", ".join(x for x in (g.get("hala"), g.get("mesto")) if x)
            popis = f"{liga['nazev']}, {g.get('kolo')}. kolo\nDetail, výsledek a video: {WEB}#/zapas/{g['id']}"
            ev = ["BEGIN:VEVENT", f"UID:zapas-{g['id']}@palubovka.cz", f"DTSTAMP:{d}T000000Z"]
            if g.get("cas"):
                h, m = g["cas"].split(":")[:2]
                zac = dt.datetime.fromisoformat(g["datum"]).replace(hour=int(h), minute=int(m))
                kon = zac + dt.timedelta(hours=2)
                ev += [f"DTSTART;TZID=Europe/Prague:{zac:%Y%m%dT%H%M%S}", f"DTEND;TZID=Europe/Prague:{kon:%Y%m%dT%H%M%S}"]
            else:  # čas ještě není známý: celodenní událost
                dalsi = (dt.date.fromisoformat(g["datum"]) + dt.timedelta(days=1)).strftime("%Y%m%d")
                ev += [f"DTSTART;VALUE=DATE:{d}", f"DTEND;VALUE=DATE:{dalsi}"]
                popis = "Čas začátku zatím není zveřejněný.\n" + popis
            ev += [f"SUMMARY:🏀 {ics_text(nazev)}", f"DESCRIPTION:{ics_text(popis)}", f"URL:{WEB}#/zapas/{g['id']}"]
            if misto:
                ev.append(f"LOCATION:{ics_text(misto)}")
            ev.append("END:VEVENT")
            lines += ev
        lines.append("END:VCALENDAR")
        body = "\r\n".join(ics_fold(x) for x in lines) + "\r\n"
        path = DATA / "kalendar" / f"{tid}.ics"
        if path.exists() and path.read_bytes() == body.encode("utf-8"):
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body.encode("utf-8"))
        changed += 1
    return changed


# Po zápase našeho týmu se zkouší stahovat často (každých 15 min), dokud ČBF výsledek
# a statistiky nezveřejní – od konce zápasu (začátek + KONEC_MIN) nejdéle CEKAT_H hodin.
KONEC_MIN = 100
CEKAT_H = 48


def ceka_na_vysledek() -> list:
    """Zápasy našeho týmu, které už skončily, ale chybí výsledek nebo statistiky hráčů."""
    path = DATA / "liga.json"
    if not path.exists():
        return ["?"]
    liga = json.loads(path.read_text(encoding="utf-8"))
    tym = CONFIG.get("vychozi_tym")
    try:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo("Europe/Prague")
    except Exception:  # noqa: BLE001
        tz = dt.timezone(dt.timedelta(hours=1))
    ted = dt.datetime.now(tz)
    out = []
    for g in liga.get("zapasy", []):
        if tym and tym not in (g["domaci"]["id"], g["hoste"]["id"]):
            continue
        if not g.get("datum"):
            continue
        h, m = (g.get("cas") or "20:00").split(":")[:2]
        zacatek = dt.datetime.fromisoformat(g["datum"]).replace(hour=int(h), minute=int(m), tzinfo=tz)
        konec = zacatek + dt.timedelta(minutes=KONEC_MIN)
        if not (konec <= ted <= konec + dt.timedelta(hours=CEKAT_H)):
            continue
        if not g.get("skore") or not (GAMES_DIR / f"{g['id']}.json").exists():
            out.append(g["id"])
    return out


def main():
    import sys
    jen = None  # při rychlé kontrole se statistiky stahují jen u čekajících zápasů
    if "--po-zapase" in sys.argv:
        ceka = ceka_na_vysledek()
        if not ceka:
            print("Žádný náš zápas nečeká na výsledek – nic nestahuji.")
            return
        print(f"Čeká na výsledek / statistiky: {', '.join(ceka)} – stahuji.")
        jen = set(ceka)
    phase = CONFIG["faze"]
    print(f"Stahuji rozpis fáze {phase}…")
    games = parse_schedule(fetch(f"{XML}sched.php?p={phase}"))
    print(f"  {len(games)} zápasů")
    table = parse_table(fetch(f"{XML}table.php?p={phase}"))

    today = dt.date.today()
    changed = 0
    for g in games:
        if not g["skore"]:
            continue
        if jen is not None and g["id"] not in jen:
            continue
        path = GAMES_DIR / f"{g['id']}.json"
        age = (today - dt.date.fromisoformat(g["datum"])).days if g["datum"] else 999
        if path.exists() and age > REFRESH_DAYS:
            continue
        print(f"  statistiky zápasu {g['id']}")
        box = parse_box(json.loads(fetch(f"{API}game.php?json=1&game={g['id']}")))
        changed += write_json(path, box)
        time.sleep(0.3)

    changed += build_players(games)

    liga = {
        "nazev": CONFIG["nazev"],
        "kategorie": CONFIG.get("kategorie"),
        "sezona": CONFIG.get("sezona"),
        "soutez": CONFIG["soutez"],
        "faze": phase,
        "zapasy": games,
        "tabulka": table,
    }
    old = DATA / "liga.json"
    prev = json.loads(old.read_text(encoding="utf-8")) if old.exists() else {}
    prev.pop("aktualizovano", None)
    if prev != liga:
        liga["aktualizovano"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes")
        write_json(old, liga)
        changed += 1
    changed += build_calendars(liga)
    print(f"Hotovo, změněných souborů: {changed}")


if __name__ == "__main__":
    main()
