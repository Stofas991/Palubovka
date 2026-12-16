#!/usr/bin/env python3
"""Zpracuje text formuláře „Přidat video“ (z proměnné ISSUE_BODY) a zapíše ho do data/videa.json.

Lze spustit i ručně:  ISSUE_BODY="$(cat issue.md)" python3 scripts/pridat_video.py
"""
import json
import os
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
VIDEA = ROOT / "data" / "videa.json"
LIGA = ROOT / "data" / "liga.json"

YT_RE = re.compile(r"(?:youtu\.be/|[?&]v=|/embed/|/shorts/|/live/)([\w-]{11})")
TIME_RE = re.compile(r"^(?:(\d+)\s*/\s*)?(\d{1,2}(?::\d{2}){1,2})\s+(.*)$")


def output(**kw):
    path = os.environ.get("GITHUB_OUTPUT")
    for k, v in kw.items():
        line = f"{k}={str(v).replace(chr(10), ' ')}"
        print(line)
        if path:
            with open(path, "a", encoding="utf-8") as f:
                f.write(line + "\n")


def sections(body: str) -> dict:
    parts = re.split(r"^###\s+(.+?)\s*$", body, flags=re.M)
    out = {}
    for i in range(1, len(parts) - 1, 2):
        val = parts[i + 1].strip()
        out[parts[i].strip().lower()] = "" if val == "_No response_" else val
    return out


def pick(sec: dict, prefix: str) -> str:
    return next((v for k, v in sec.items() if k.startswith(prefix)), "")


def main():
    sec = sections(os.environ.get("ISSUE_BODY", ""))
    m = re.search(r"(\d{5,8})", pick(sec, "zápas"))
    if not m:
        return output(ok="false", error="chybí číslo zápasu")
    game_id = m.group(1)
    liga = json.loads(LIGA.read_text(encoding="utf-8"))
    if not any(g["id"] == game_id for g in liga["zapasy"]):
        return output(ok="false", error=f"zápas {game_id} v rozpisu není")

    videos = []
    for line in pick(sec, "videa").splitlines():
        ym = YT_RE.search(line)
        if not ym:
            continue
        # název části = text za odkazem (oddělený mezerou)
        after = line[ym.end():]
        title = after.split(maxsplit=1)[1].strip() if len(after.split(maxsplit=1)) > 1 else ""
        if after[:1].isspace():
            title = after.strip()
        videos.append({"youtube": f"https://youtu.be/{ym.group(1)}", "nazev": title or f"Část {len(videos) + 1}"})
    if not videos:
        return output(ok="false", error="nenašel jsem žádný odkaz na YouTube")

    events = []
    for line in pick(sec, "časové").splitlines():
        tm = TIME_RE.match(line.strip().lstrip("-• "))
        if not tm:
            continue
        part, cas, txt = tm.groups()
        hrac = None
        if " – " in txt or " - " in txt:
            txt, hrac = re.split(r"\s[–-]\s", txt, maxsplit=1)
        ev = {"video": max(0, int(part) - 1) if part else 0, "cas": cas, "text": txt.strip()}
        if hrac:
            ev["hrac"] = hrac.strip()
        events.append(ev)

    data = json.loads(VIDEA.read_text(encoding="utf-8")) if VIDEA.exists() else {}
    entry = data.get(game_id, {"videa": [], "udalosti": []})
    if pick(sec, "když už").startswith("Nahradit"):
        entry = {"videa": [], "udalosti": []}
    offset = len(entry["videa"])
    known = {v.get("youtube") for v in entry["videa"]}
    entry["videa"] += [v for v in videos if v["youtube"] not in known]
    for ev in events:
        ev["video"] += offset
    entry.setdefault("udalosti", []).extend(events)
    data[game_id] = entry
    VIDEA.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    output(ok="true", zapas=game_id)


if __name__ == "__main__":
    sys.exit(main())
