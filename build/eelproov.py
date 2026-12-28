"""Eelproov: kas andmed ehituvad ja lähevad avaldamise väravast läbi ka järgmisel jõustumispäeval?

Ehitab andmed repo ajutises koopias nii, nagu oleks juba avaldatud tulevaste redaktsioonide jõustumise
päev käes. Avaldatud andmeid (data/) ei muudeta. Nii tuleb uue lisa muutunud tabelikuju, kadunud kood või
asendusakti viga välja päevi enne jõustumist, mitte jõustumise hommikul.

    python build/eelproov.py                      järgmine teadaolev jõustumispäev (kuni 45 päeva ette)
    python build/eelproov.py --kuupaev 2027-01-01

Riigi Teatajast küsitakse ainult redaktsioonide loendid (tekstid on vahemälus), muud allikad võetakse
avaldatud andmefailist. Tulemus: build/eelproov.md ja GITHUB_OUTPUT väli eelproov=korras|viga|puudub.
"""
import argparse
import datetime as dt
import importlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import traceback
import types

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(HERE, "eelproov.md")
RT = "https://www.riigiteataja.ee/akt/"


def next_date(sources, today, days):
    """Lähim päev, millal mõni jälgitav akt muutub, kui see on kuni days päeva kaugusel."""
    limit = (dt.date.fromisoformat(today) + dt.timedelta(days=days)).isoformat()
    dates = sorted({f["alates"] for s in sources.values() for f in s.get("tulevased") or [] if today < f["alates"] <= limit})
    return dates[0] if dates else None


def as_of(red, day, to_local):
    """Redaktsioonide loend nii, nagu Riigi Teataja annaks selle antud päeval."""
    red = json.loads(json.dumps(red))
    due = sorted((to_local(r["kehtivuseAlgus"]), int(r["id"])) for r in red["redaktsioonid"]
                 if r.get("kehtivuseAlgus") and to_local(r["kehtivuseAlgus"]) <= day)
    if due:
        red["kehtivRedaktsioon"] = due[-1][1]
    return red


def load_builder(copy, prev, day):
    """Ehitaja ajutisest koopiast; kuupäev ja Riigi Teataja seis on antud päeva omad, muud allikad eelmisest andmefailist."""
    sys.path.insert(0, os.path.join(copy, "build"))
    for name in ("build", "muutused", "met_lisad", "msa_avaandmed", "ravijuhendid", "rta_reeglid"):
        sys.modules.pop(name, None)
    B = importlib.import_module("build")
    meta, items = prev["meta"], prev["items"]
    B.TODAY = dt.date.fromisoformat(day)
    fetch = B.api_json
    B.api_json = lambda path: as_of(fetch(path), day, B.utc_to_local_date) if path.endswith("/redaktsioonid") else fetch(path)
    B.tk_ks_docs = lambda *_a, **_k: meta.get("tk")
    B.synlab_labs = lambda *_a, **_k: ([x for x in items if x["t"] == "b"], meta.get("synlab") or {})
    B.soeluuringud = lambda *_a, **_k: ([x for x in items if x["t"] == "v"], meta["soel"])
    B.tk_huvitised = lambda *_a, **_k: (meta.get("huvitised"), [])
    B.watch_sources = lambda *_a, **_k: meta.get("jalgimine") or {}
    B.msa_avaandmed.VORK = False  # avaandmete failid võetakse äsjase ehituse vahemälust
    B.ravijuhendid.collect = lambda *_a, **_k: ([x for x in items if x["t"] == "g"], meta.get("rj") or {})
    B.rta_reeglid.check = lambda *_a, **_k: dict(meta.get("rta") or {})
    return B


def smoke(copy, day):
    """Rakenduse suitsutest proovi andmete ja kuupäevaga. None, kui testi ei saa käivitada (npm ci tegemata)."""
    if not os.path.isdir(os.path.join(copy, "tests", "node_modules")) or not shutil.which("node"):
        return None
    r = subprocess.run(["node", "tests/smoke.js"], cwd=copy, capture_output=True, text=True, timeout=600,
                       env=dict(os.environ, TEATMIK_PAEV=day), check=False)
    if r.returncode == 0:
        return []
    bad = [ln for ln in r.stdout.splitlines() if ln.startswith("VIGA")] or (r.stdout + r.stderr).strip().splitlines()[-5:]
    return [f"suitsutest: {ln.strip()[:300]}" for ln in bad[:15]]


def section(report, start):
    """Aruande jaotis pealkirja alguse järgi."""
    m = re.search(rf"^## {re.escape(start)}.*?(?=^## |\Z)", report, flags=re.S | re.M)
    return m.group(0).strip() if m else ""


def run(day, prev):
    problems, report = [], ""
    with tempfile.TemporaryDirectory(prefix="eelproov-") as tmp:
        copy = os.path.join(tmp, "repo")
        shutil.copytree(ROOT, copy, ignore=shutil.ignore_patterns(".git", "node_modules", "cache", "__pycache__", "*_viga.md", "eelproov.md"))
        os.makedirs(os.path.join(HERE, "cache"), exist_ok=True)
        os.symlink(os.path.join(HERE, "cache"), os.path.join(copy, "build", "cache"))
        nm = os.path.join(ROOT, "tests", "node_modules")
        if os.path.isdir(nm):
            os.symlink(nm, os.path.join(copy, "tests", "node_modules"))
        env_out = os.environ.pop("GITHUB_OUTPUT", None)  # proovi ehitus ei tohi töövoo väljundit muuta
        try:
            B = load_builder(copy, prev, day)
            B.build(types.SimpleNamespace(force=True, luba_kahanemine=False))
        except SystemExit:
            note = os.path.join(copy, "build", "varav_viga.md")
            text = open(note, encoding="utf-8").read() if os.path.exists(note) else ""
            problems += [f"avaldamise värav: {ln[2:]}" for ln in text.splitlines() if ln.startswith("- ")] or ["avaldamise värav peatas ehituse"]
        except Exception as e:  # noqa: BLE001
            print(traceback.format_exc(), flush=True)
            problems.append(f"ehitus katkes: {type(e).__name__}: {str(e)[:400]}")
        finally:
            if env_out is not None:
                os.environ["GITHUB_OUTPUT"] = env_out
        if not problems:
            with open(os.path.join(copy, "build", "report.md"), encoding="utf-8") as f:
                report = f.read()
            problems += smoke(copy, day) or []
            keep = os.environ.get("EELPROOV_ALLES")  # kohalikuks vaatamiseks: proovi andmefaili koopia
            if keep:
                shutil.copytree(os.path.join(copy, "data"), keep, dirs_exist_ok=True)
    return problems, report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kuupaev", help="AAAA-KK-PP; vaikimisi järgmine teadaolev jõustumispäev")
    ap.add_argument("--paevi", type=int, default=45, help="kui kaugele ette vaadata (päeva)")
    args = ap.parse_args()
    with open(os.path.join(ROOT, "data", "data.json"), encoding="utf-8") as f:
        prev = json.load(f)
    from zoneinfo import ZoneInfo
    today = dt.datetime.now(ZoneInfo("Europe/Tallinn")).date().isoformat()
    day = args.kuupaev or next_date(prev["meta"]["sources"], today, args.paevi)
    if os.path.exists(OUT):
        os.remove(OUT)
    state = "puudub"
    if not day:
        print(f"Eelproov: {args.paevi} päeva jooksul ei jõustu ühtki jälgitava akti redaktsiooni.")
    else:
        problems, report = run(day, prev)
        state = "viga" if problems else "korras"
        d = ".".join(reversed(day.split("-")))
        lines = [f"# Eelproov: andmed seisuga {d}", ""]
        if problems:
            lines += [f"**Kui midagi ei muudeta, jääb avaldamine {d} pooleli** ja leht näitab vanu andmeid koos hoiatusega.", ""]
            lines += [f"- {p}" for p in problems]
        else:
            lines += [f"Ehitus, avaldamise värav ja rakenduse suitsutest lähevad {d} läbi."]
        for start in ("Riigi Teataja ei vastanud", "Põhikoodide kontroll", "Meditsiiniseadmete võrdlus", "Igapäevatöö teemakaardid", "Teenused:"):
            part = section(report, start)
            if part:
                rows = part.splitlines()
                if start.startswith("Igapäevatöö"):  # ainult kaardid, mille tekst või viited vajavad sel päeval ülevaatust
                    rows = [rows[0], *([r for r in rows if r.startswith("- NB:")] or ["- Kõik tekstikontrollid läbitud."])]
                lines += ["", *rows[:25], *([f"- … ja veel {len(rows) - 25} rida"] if len(rows) > 25 else [])]
        with open(OUT, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        print("\n".join(lines))
    gh = os.environ.get("GITHUB_OUTPUT")
    if gh:
        with open(gh, "a", encoding="utf-8") as f:
            f.write(f"eelproov={state}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
