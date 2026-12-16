#!/usr/bin/env python3
"""Spojí víc kousků videa z telefonu do jednoho souboru – bez ztráty kvality a během pár vteřin.

Potřebuje ffmpeg (https://ffmpeg.org/download.html; na Macu `brew install ffmpeg`,
na Windows `winget install ffmpeg`).

Použití:
  python3 spoj_videa.py SLOZKA_S_VIDEI            -> SLOZKA_S_VIDEI/spojeno.mp4
  python3 spoj_videa.py a.mp4 b.mp4 c.mp4 -o zapas.mp4

Kousky se řadí podle názvu souboru (telefony je pojmenovávají podle času, takže to sedí).
Funguje, když jsou všechny kousky natočené stejným telefonem ve stejném nastavení.
"""
import argparse
import pathlib
import shutil
import subprocess
import sys
import tempfile

EXT = {".mp4", ".mov", ".m4v", ".MP4", ".MOV", ".M4V"}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("vstup", nargs="+", help="složka s videi nebo jednotlivé soubory")
    ap.add_argument("-o", "--vystup", help="výstupní soubor (výchozí spojeno.mp4)")
    a = ap.parse_args()

    if not shutil.which("ffmpeg"):
        sys.exit("Chybí ffmpeg – nainstaluj ho (viz začátek tohoto souboru).")

    files = []
    for v in a.vstup:
        p = pathlib.Path(v)
        files += sorted(x for x in p.iterdir() if x.suffix in EXT and x.stem != "spojeno") if p.is_dir() else [p]
    if len(files) < 2:
        sys.exit("Potřebuju aspoň dva soubory.")
    out = pathlib.Path(a.vystup) if a.vystup else (pathlib.Path(a.vstup[0]) if pathlib.Path(a.vstup[0]).is_dir() else files[0].parent) / "spojeno.mp4"

    print("Spojuji v tomto pořadí:")
    for f in files:
        print("  ", f.name)
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as lst:
        for f in files:
            lst.write("file '" + str(f.resolve()).replace("'", "'\\''") + "'\n")
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0",
                    "-i", lst.name, "-c", "copy", "-movflags", "+faststart", str(out)], check=True)
    pathlib.Path(lst.name).unlink(missing_ok=True)
    print(f"Hotovo: {out}  ({out.stat().st_size / 1e9:.2f} GB) – teď ho stačí nahrát na YouTube.")


if __name__ == "__main__":
    main()
