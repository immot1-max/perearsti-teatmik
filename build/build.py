#!/usr/bin/env python3
"""Perearsti teatmiku andmete ehitaja.

Laeb Riigi Teataja avalikust API-st kehtivad redaktsioonid, parsib need ja
kirjutab rakenduse jaoks faili data/data.json. Kui allikad pole eelmisest
korrast muutunud, ei tee midagi (vt --force).

Kasutus:
    python build/build.py                      # kontrolli ja ehita vajadusel
    python build/build.py --force              # ehita igal juhul
    python build/build.py --luba-kahanemine    # avalda ka siis, kui andmeid on eelmisest märgatavalt vähem (vt publish_gate)
"""
import argparse
import base64
import concurrent.futures
import datetime as dt
import glob
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

import openpyxl
import pdfplumber
from lxml import html as lhtml

import met_lisad
import msa_avaandmed
import muutused
import ravijuhendid
import rta_reeglid

BUILD_VERSION = "3"
API = "https://www.riigiteataja.ee/public-api/api/v1"
RT = "https://www.riigiteataja.ee/akt/"
NS = "{maarus_1_10.02.2010}"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SUP = str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")
# Kuupäevad Eesti aja järgi: töövoog jookseb UTC-s, kuid redaktsioonid jõustuvad Eesti südaööl.
TZ = ZoneInfo("Europe/Tallinn")
TODAY = dt.datetime.now(TZ).date()
# Fondide argikeelsed nimed (määruse tekstis neid ei ole)
FUND_NAMES = {"f37": "Uuringufond", "lisaks": "Tegevusfond", "f13": "Teraapiafond"}
# Kui fondil on täpsustus, asendab see pealkirjas protsendi (protsent on siis rakenduse selgitusreal).
# Ametid loetakse fondi tabelist: 01.01.2027 läksid psühholoogi koodid teraapiafondist tegevusfondi.
FUND_SUB = {"f13": "keskuse enda "}
FUND_WHO = [("füsioteraap", "füsioterapeut"), ("psühho", "psühholoog"), ("logopeed", "logopeed")]
FUND_WHAT = [("füsioteraap", "füsioteraapia"), ("massaaž", "massaaž"), ("psühholoog", "psühholoog"), ("psühhoteraap", "psühhoteraapia"),
             ("logopeed", "logopeed")]


def fund_words(names, table):
    """Fondi teenuste nimedest leitud ametid või teenused (tabeli järjekorras)."""
    low = " | ".join(names).lower()
    return [word for stem, word in table if stem in low]


# ----------------------------------------------------------------- võrk

_last_call = {}


# Riigi Teataja päringute vahe sekundites. GitHubi serveritele vastab RT juba paarikümne kiire päringu
# järel 429-ga (03.11.2026), seepärast seab töövoog selle suuremaks (keskkonnamuutuja RT_VAHE).
RT_SPACING = float(os.environ.get("RT_VAHE") or 1.5)


_t0 = {"start": time.time(), "last": time.time()}


def phase(name):
    """Ehituse etapi algus logisse koos eelmise etapi kestuse ja kogu ajaga (aeglase koha leidmiseks)."""
    now = time.time()
    print(f"[aeg] {name} (eelmine etapp {now - _t0['last']:.0f} s, kokku {now - _t0['start']:.0f} s)", flush=True)
    _t0["last"] = now


def http_get(url, timeout=300, tries=6, headers=None, fail_429=False):
    """GET koos ettevaatliku tempoga: sama hosti päringute vahel vähemalt 0,6 s (Riigi Teatajal RT_SPACING);
    vastuse 429 (liiga palju päringuid) korral oodatakse Retry-After või kasvava pausi võrra,
    fail_429=True korral loobutakse kohe. Üle 20 s kestnud päring märgitakse logisse."""
    t = time.time()
    try:
        return _http_get(url, timeout, tries, headers, fail_429)
    finally:
        if time.time() - t > 20:
            print(f"[aeglane] {time.time() - t:.0f} s: {url[:150]}", flush=True)


def _http_get(url, timeout, tries, headers, fail_429=False):
    host = urllib.parse.urlsplit(url).netloc
    last, ra = None, None
    for i in range(tries):
        wait = (RT_SPACING if "riigiteataja" in host else 0.6) - (time.time() - _last_call.get(host, 0))
        if wait > 0:
            time.sleep(wait)
        _last_call[host] = time.time()
        try:
            req = urllib.request.Request(url, headers=dict({"User-Agent": "perearsti-teatmik/1 (+github pages)"}, **(headers or {})))
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = e
            if e.code == 404:
                break
            ra = e.headers.get("Retry-After") if e.headers else None
            if e.code == 429 and fail_429:
                break
            pause = int(ra) if ra and ra.isdigit() else (20 * (i + 1) if e.code == 429 else 3 * (i + 1))
            time.sleep(min(pause, 120))
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(3 * (i + 1))
    raise RuntimeError(f"Päring ebaõnnestus: {url}: {last}" + (f" (Retry-After: {ra})" if ra else ""))


# Riigi Teataja päringute kaitse. Kui RT mitu päringut järjest ei vasta või ajaline eelarve
# saab otsa, edasisi RT päringuid ei tehta: aktid võetakse eelmisest andmefailist (build, fallback_source)
# ja vahemälust, et ehitus ei veniks töövoo ajapiirini ega katkeks ühe akti pärast.
RT_TRIES = 4
RT_BUDGET = 20 * 60  # sekundit esimesest RT päringust
RT_FAIL_STOP = 3
_rt = {"start": None, "fails": 0, "stop": None}


def rt_get(url, timeout):
    if not _rt["stop"]:
        if _rt["start"] is None:
            _rt["start"] = time.time()
        elif time.time() - _rt["start"] > RT_BUDGET:
            _rt["stop"] = f"ajaline eelarve {RT_BUDGET // 60} min täis"
    if _rt["stop"]:
        raise RuntimeError(f"Riigi Teataja päringud peatatud: {_rt['stop']}")
    try:
        data = http_get(url, timeout=timeout, tries=RT_TRIES)
    except Exception:
        _rt["fails"] += 1
        if _rt["fails"] >= RT_FAIL_STOP:
            _rt["stop"] = f"{RT_FAIL_STOP} päringut järjest ebaõnnestus"
        raise
    _rt["fails"] = 0
    return data


def api_json(path):
    return json.loads(rt_get(API + path, timeout=60))


def api_meta(akt_id, cache_dir):
    """Redaktsiooni metaandmed. Kehtiva akti andmed hoitakse vahemälus kuni 20 päeva
    (kehtetuks tunnistamisel tekib uus redaktsioon uue ID-ga), et Riigi Teatajat mitte koormata."""
    p = os.path.join(cache_dir, f"{akt_id}.meta.json") if cache_dir else None
    if p and os.path.exists(p) and time.time() - os.path.getmtime(p) < 20 * 86400:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    meta = api_json(f"/akt/{akt_id}")
    if p:
        os.makedirs(cache_dir, exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False)
    return meta


def fetch_xml(akt_id, cache_dir):
    """Redaktsiooni ID on muutumatu, seega võib vahemälu kasutada."""
    p = os.path.join(cache_dir, f"{akt_id}.xml") if cache_dir else None
    if p and os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            return f.read()
    data = rt_get(f"{API}/akt/{akt_id}/xml", timeout=180).decode("utf-8")
    if p:
        os.makedirs(cache_dir, exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(data)
    return data


def utc_to_local_date(s):
    """Riigi Teataja ajatempel (UTC, nt 2026-06-30T21:00:00Z) Eesti kuupäevaks (2026-07-01)."""
    if not s:
        return None
    d = dt.datetime.strptime(s[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=dt.timezone.utc)
    return d.astimezone(TZ).date().isoformat()


def content_chain(red):
    """Grupi sisuga redaktsioonid (mitte kehtetuks tunnistamise märge) jõustumise järjekorras."""
    out = [{"id": str(r["id"]), "alates": utc_to_local_date(r["kehtivuseAlgus"])} for r in red["redaktsioonid"]
           if not r.get("kehtivKehtetus")]
    return sorted(out, key=lambda x: x["alates"] or "")


def repeal_note(xml):
    """Kehtetuks tunnistamise märge: (kas akt on märkega tühjaks tehtud, asendava või tühistava akti ID või None).
    Loetakse XML-i struktuurist: Riigi Teataja lisab elementidele mõnikord id-atribuudi (nt 126032026016) ja mõnikord mitte."""
    root = ET.fromstring(strip_files(xml))
    kids = {el.tag.rsplit("}", 1)[-1]: el for el in root}
    mark, body = kids.get("muutmismarge"), kids.get("sisu")
    if mark is None or "kehtetu" not in "".join(mark.itertext()).lower() or (body is not None and "".join(body.itertext()).strip()):
        return False, None
    ref = next((el.text for el in mark.iter() if el.tag.rsplit("}", 1)[-1] == "aktViide" and (el.text or "").strip().isdigit()), None)
    return True, ref and ref.strip()


def _title_words(t):
    return {w for w in re.findall(r"[a-zõäöüšž]{4,}", (t or "").lower())}


def replacement_act(marker_id, old_meta, cache_dir):
    """Kehtetuks tunnistamise märke järgi akti asendaja (grupi ID, redaktsioonide ahel) või None.
    Märge viitab aktile, millega vana akt kehtetuks tunnistati. Tervishoiuteenuste loetelu puhul on see uus loetelu ise,
    kuid mõne määruse tunnistab kehtetuks hoopis seadus (nt immuniseerimiskava 01.01.2028). Seetõttu loetakse asendajaks
    ainult sama liiki akt, mille pealkiri kattub vähemalt poole ulatuses."""
    _, new_id = repeal_note(fetch_xml(marker_id, cache_dir))
    if not new_id:
        return None
    meta = api_meta(new_id, cache_dir)
    wa = _title_words((old_meta.get("aktiParameetrid") or {}).get("pealkiri"))
    wb = _title_words((meta.get("aktiParameetrid") or {}).get("pealkiri"))
    if meta.get("dokumentliik") != old_meta.get("dokumentliik") or not wa or len(wa & wb) < 0.5 * max(len(wa), len(wb)):
        return None
    gid = meta["grupiId"]
    return gid, content_chain(api_json(f"/akt/{gid}/redaktsioonid"))


def resolve_current(grupi_id, cache_dir, depth=0, pre=None, prev_src=None):
    """Leiab grupi kehtiva redaktsiooni. Kui akt on kehtetuks tunnistatud ja
    asendatud uue aktiga (nagu tervishoiuteenuste loeteluga juhtub), järgib
    kehtetuks tunnistamise märget uue aktini. info["_chain"] on sisuga redaktsioonide
    ahel koos asendatud akti(de) redaktsioonidega (muudatuste vaate jaoks).
    Avaldatud, kuid veel jõustumata kehtetuks tunnistamise korral lisatakse asendusakti redaktsioonid
    juba ette väljale „tulevased“ (koos grupi ID-ga) ja ahelasse: „Mis muutus“ näitab muutust ette ning
    asendusakti tekst on jõustumise päeval vahemälus. Kui asendajat ei ole, on tulevasel kirjel „kehtetu“.
    prev_src: eelmise ehituse meta.sources kirje; kui kehtiv redaktsioon on sama, võetakse
    pealkiri ja kehtivus sealt (üks RT päring vähem)."""
    if depth > 4:
        raise RuntimeError("Liiga pikk asendusaktide ahel")
    red = api_json(f"/akt/{grupi_id}/redaktsioonid")
    chain = (pre or []) + content_chain(red)
    kid = red["kehtivRedaktsioon"]
    today = TODAY.isoformat()
    future = [x for x in content_chain(red) if (x["alates"] or "") > today]
    for r in red["redaktsioonid"]:
        start = utc_to_local_date(r["kehtivuseAlgus"])
        if not r.get("kehtivKehtetus") or not start or start <= today:
            continue
        rep_act = None
        try:
            rep_act = replacement_act(str(r["id"]), api_meta(kid, cache_dir), cache_dir)
        except Exception as e:  # noqa: BLE001
            print(f"[hoiatus] grupp {grupi_id}: asendusakti eelvaadet ei saanud: {e}", flush=True)
        new = [dict(x, grupiId=rep_act[0]) for x in rep_act[1] if (x["alates"] or "") > today] if rep_act else []
        if new:
            future += new
            chain = chain + new
        else:
            future.append({"id": str(r["id"]), "alates": start, "kehtetu": True})
    future.sort(key=lambda x: x["alates"])
    if (prev_src and depth == 0 and str(prev_src.get("id")) == str(kid) and str(prev_src.get("grupiId")) == str(grupi_id)
            and prev_src.get("pealkiri")):
        # Sama redaktsioon kui eelmisel ehitusel: kehtetuks tunnistamine looks uue redaktsiooni, seega akt kehtib.
        # Kehtivuse lõpp: järgmise avaldatud redaktsiooni jõustumisele eelnev päev, muidu eelmine väärtus.
        kuni = (dt.date.fromisoformat(future[0]["alates"]) - dt.timedelta(days=1)).isoformat() if future else prev_src.get("kuni")
        return {
            "grupiId": grupi_id,
            "id": str(kid),
            "pealkiri": prev_src["pealkiri"],
            "alates": prev_src.get("alates"),
            "kuni": kuni,
            "tulevased": future,
            "url": RT + str(kid),
            "_chain": chain,
        }, fetch_xml(kid, cache_dir)
    meta = api_meta(kid, cache_dir)
    xml = fetch_xml(kid, cache_dir)
    # Kehtetuse tunnus on kolmes kohas: redaktsioonide loendis, metaandmetes ja XML-is. Piisab ühest.
    is_repealed = (any(str(r["id"]) == str(kid) and r.get("kehtivKehtetus") for r in red["redaktsioonid"])
                   or meta.get("aktiStaatus") == "KEHTETU" or repeal_note(xml)[0])
    if is_repealed:
        last = content_chain(red)[-1:]
        rep_act = replacement_act(str(kid), api_meta(last[0]["id"], cache_dir) if last else meta, cache_dir)
        if rep_act:
            return resolve_current(rep_act[0], cache_dir, depth + 1, pre=chain)
        if last:
            # Akt on kehtetu ja asendajat ei ole: jääb viimane sisuga redaktsioon koos kehtivuse lõpuga (rakendus hoiatab).
            print(f"[hoiatus] grupp {grupi_id}: akt on kehtetu, sama nimega asendusakti ei ole", flush=True)
            end = utc_to_local_date(meta["aktiParameetrid"].get("kehtivuseAlgus")) or today
            return {
                "grupiId": grupi_id,
                "id": last[0]["id"],
                "pealkiri": meta["aktiParameetrid"]["pealkiri"],
                "alates": last[0]["alates"],
                "kuni": (dt.date.fromisoformat(end) - dt.timedelta(days=1)).isoformat(),
                "tulevased": future,
                "url": RT + last[0]["id"],
                "kehtetu": True,
                "_chain": chain,
            }, fetch_xml(last[0]["id"], cache_dir)
    ap = meta["aktiParameetrid"]
    return {
        "grupiId": grupi_id,
        "id": str(kid),
        "pealkiri": ap["pealkiri"],
        "alates": utc_to_local_date(ap.get("kehtivuseAlgus")),
        "kuni": utc_to_local_date(ap.get("kehtivuseLopp")),
        "tulevased": future,
        "url": RT + str(kid),
        "_chain": chain,
    }, xml


def fallback_source(ps, cache_dir):
    """Riigi Teataja tõrke korral akti eelmise ehituse andmed (meta.sources) ja tekst vahemälust.
    Kui eelmise ehituse tulevane redaktsioon on vahepeal jõustunud, võetakse see kehtivaks.
    Kui teksti ei ole vahemälus ega saa ka kätte, tõstab vea."""
    info = {k: ps.get(k) for k in ("grupiId", "id", "pealkiri", "alates", "kuni", "tulevased", "url")}
    today = TODAY.isoformat()
    fut = info.get("tulevased") or []
    # Kehtetuks tunnistamise märge on ilma sisuta: selle järgi ei tohi andmeid tühjaks teha.
    due = [f for f in fut if f.get("alates") and f["alates"] <= today and not f.get("kehtetu")]
    if due:
        rest = [f for f in fut if (f.get("alates") or "") > today]
        info.update(id=due[-1]["id"], alates=due[-1]["alates"], url=RT + due[-1]["id"], tulevased=rest,
                    grupiId=due[-1].get("grupiId") or info["grupiId"],
                    kuni=(dt.date.fromisoformat(rest[0]["alates"]) - dt.timedelta(days=1)).isoformat() if rest else None)
    return info, fetch_xml(info["id"], cache_dir)


# ----------------------------------------------------------------- XML tekst

def strip_files(xml):
    return re.sub(r"(<fail[^>]*>)[A-Za-z0-9+/=\s]{200,}(</fail>)", r"\1\2", xml)


def kuvatav(el):
    s = el.findtext(NS + "kuvatavNr") or ""
    s = re.sub(r"<sup>(\d+)</sup>", lambda m: m.group(1).translate(SUP), s)
    return re.sub(r"<[^>]+>", "", s).strip()


def text_of(el):
    parts = []

    def rec(e):
        tag = e.tag.replace(NS, "")
        if tag in ("muutmismarge", "kuvatavNr", "loigeNr", "alampunktNr", "paragrahvNr", "viideURID", "viideURI", "veaparandus"):
            return
        if tag == "sup":
            parts.append((e.text or "").translate(SUP))
        elif tag == "HTMLKonteiner":
            return
        else:
            parts.append(e.text or "")
        for c in e:
            rec(c)
            parts.append(c.tail or "")

    rec(el)
    # Riigi Teataja tekstis esineb vahel tühiku asemel märgikood „(160)“ (NBSP).
    return re.sub(r"\s+", " ", "".join(parts).replace("(160)", " ")).strip()


def parse_html_table(s):
    """HTML-tabel ridadeks. Mitme rea peale ühendatud lahter (rowspan) korratakse igal real, mida see katab:
    tervishoiuteenuste loetelus (alates 03.01.2027) on nii märgitud mitme koodi ühised tingimused.
    colspan'i ei laiendata, sest terve rea laiune lahter on alapealkiri. Lahtri lõigud eraldab reavahetus."""
    try:
        doc = lhtml.fromstring(s)
    except Exception:  # noqa: BLE001
        return []
    rows, pending = [], {}
    for tr in doc.iter("tr"):
        cells = []
        own = False  # kas real on ka oma sisu, mitte ainult ülemise rea ühine lahter
        tds = [td for td in tr if td.tag in ("td", "th")]
        while tds or len(cells) in pending:
            col = len(cells)
            if col in pending:
                left, txt = pending.pop(col)
                cells.append(txt)
                if left > 1:
                    pending[col] = (left - 1, txt)
                continue
            td = tds.pop(0)
            for br in td.iter("br"):
                br.tail = " " + (br.tail or "")
            for sup in td.iter("sup"):
                sup.text = (sup.text or "").translate(SUP)
            for el in td.iter("p", "li"):
                el.tail = "\n" + (el.tail or "")
            txt = "\n".join(t for t in (re.sub(r"\s+", " ", x).strip() for x in td.text_content().split("\n")) if t)
            span = td.get("rowspan") or ""
            if span.isdigit() and int(span) > 1:
                pending[col] = (int(span) - 1, txt)
            own = own or bool(txt)
            cells.append(txt)
        if own:
            rows.append(cells)
    return rows


def block_list(container):
    """Lõike, alampunkti või paragrahvi sisu plokkideks: tekst ja tabelid."""
    blocks = []
    for st in container.findall(NS + "sisuTekst"):
        hk = st.find(NS + "HTMLKonteiner")
        if hk is not None:
            pre = text_of(st)
            if pre:
                blocks.append({"t": "p", "s": pre})
        if hk is not None and hk.text:
            rows = parse_html_table(hk.text)
            if rows:
                blocks.append({"t": "tbl", "rows": rows, "html": hk.text})
            else:
                txt = re.sub(r"\s+", " ", lhtml.fromstring(hk.text).text_content()).strip() if hk.text.strip() else ""
                if txt:
                    blocks.append({"t": "p", "s": txt})
        else:
            txt = text_of(st)
            if txt:
                blocks.append({"t": "p", "s": txt})
    return blocks


def walk_act(xml):
    """Tagastab paragrahvide loendi koos peatükkide ja lõigetega."""
    # Seaduste skeem (tyviseadus) kasutab samu elementide nimesid teises nimeruumis.
    xml = re.sub(r'xmlns="tyviseadus_1_10\.02\.2010"', 'xmlns="maarus_1_10.02.2010"', xml, count=1)
    root = ET.fromstring(strip_files(xml).encode("utf-8"))
    out = []

    def title(el, name):  # pealkiri võib olla rasvase kirja sees (<b>), siis on elemendi enda tekst tühi
        t = el.find(NS + name)
        return re.sub(r"\s+", " ", "".join(t.itertext())).strip() if t is not None else ""

    def visit(el, ctx):
        tag = el.tag.replace(NS, "")
        if tag == "peatykk":
            ctx = dict(ctx, ptk=f'{el.findtext(NS + "peatykkNr")}. ptk {title(el, "peatykkPealkiri")}'.strip())
        if tag == "jagu":
            ctx = dict(ctx, jagu=f'{el.findtext(NS + "jaguNr")}. jagu {title(el, "jaguPealkiri")}'.strip())
        if tag == "paragrahv":
            par = {
                "id": el.get("id"),
                "nr": kuvatav(el).rstrip("."),
                "pealkiri": title(el, "paragrahvPealkiri"),
                "ptk": ctx.get("ptk", ""),
                "loiked": [],
            }
            direct = block_list(el)
            if direct:
                par["loiked"].append({"id": el.get("id"), "nr": "", "blocks": direct, "punktid": []})
            for lg in el.findall(NS + "loige"):
                lo = {"id": lg.get("id") or el.get("id"), "nr": kuvatav(lg), "blocks": block_list(lg), "punktid": []}
                for ap in lg.findall(NS + "alampunkt"):
                    b = block_list(ap)
                    if b:
                        lo["punktid"].append({"nr": kuvatav(ap), "blocks": b})
                if lo["blocks"] or lo["punktid"]:
                    out_txt = " ".join(x.get("s", "") for x in lo["blocks"])
                    if re.fullmatch(r"\s*[Kk]ehtetu.*", out_txt or "") and not lo["punktid"]:
                        continue
                    par["loiked"].append(lo)
            if par["loiked"]:
                out.append(par)
            return
        for c in el:
            visit(c, ctx)

    visit(root, {})
    meta = {
        "valjaandja": root.findtext(f"{NS}metaandmed/{NS}valjaandja"),
        "aktikuupaev": root.findtext(f"{NS}metaandmed/{NS}vastuvoetud/{NS}aktikuupaev"),
        "aktiNr": root.findtext(f"{NS}metaandmed/{NS}vastuvoetud/{NS}aktiNr"),
    }
    return out, meta


def loige_text(lo):
    parts = []
    for b in lo["blocks"]:
        if b["t"] == "p":
            parts.append(b["s"])
    for p in lo["punktid"]:
        parts.append(p["nr"] + " " + " ".join(b.get("s", "") for b in p["blocks"]))
    return " ".join(parts)


# ----------------------------------------------------------------- tabelid

CODE_RE = re.compile(r"^(?=[0-9A-Z]*\d)[0-9A-Z]{3,8}$")


def parse_price(s):
    s = (s or "").replace("\u00a0", " ").strip()
    m = re.fullmatch(r"(\d{1,3}(?: \d{3})*|\d+)(?:,(\d+))?", s)
    if not m:
        return None
    return float(m.group(1).replace(" ", "") + "." + (m.group(2) or "0"))


def split_codes(s):
    codes = [c.strip() for c in re.split(r"[,;]|\s+ja\s+|\s+või\s+|\s+", s or "") if c.strip()]
    return [c for c in codes if CODE_RE.match(c)]


def table_entries(rows):
    """Leiab tabelist (nimetus, koodid, hinnad, alapealkiri, tärn)."""
    hdr_i = None
    for i, r in enumerate(rows[:4]):
        if any(re.search(r"\bkood\b", c, re.I) for c in r):
            hdr_i = i
            break
    if hdr_i is None:
        return []
    hdr = rows[hdr_i]
    code_col = next(i for i, c in enumerate(hdr) if re.search(r"\bkood\b", c, re.I))
    price_cols = [i for i, c in enumerate(hdr) if i != code_col and re.search(r"piirhind|eurodes|hind", c, re.I)]
    name_col = next((i for i in range(len(hdr)) if i != code_col and i not in price_cols), 0)
    cond_col = next((i for i, c in enumerate(hdr) if i not in (code_col, name_col, *price_cols) and re.search(r"tingimus|kirjeldus", c, re.I)), None)
    out, sub = [], ""
    for r in rows[hdr_i + 1:]:
        if len(r) != len(hdr):
            if len(r) == 1 or (r and not any(r[1:])):
                sub = r[0]
            continue
        codes = split_codes(r[code_col])
        if not codes:
            if r[name_col] and not any(r[i] for i in range(len(r)) if i != name_col):
                sub = r[name_col]
            continue
        name = r[name_col]
        star = name.endswith("*")
        prices = {}
        for pc in price_cols:
            pv = parse_price(r[pc])
            if pv is not None:
                prices[hdr[pc]] = pv
        out.append({"name": name.rstrip("*").strip(), "codes": codes, "prices": prices, "sub": sub, "star": star,
                    "cond": re.sub(r"(?:\n\d+\.)+$", "", r[cond_col].strip()) if cond_col is not None else ""})
    return out


def viidatud_koodid(txt, par_nr, lo_codes):
    """Koodid, mille kohta lõige käib ka siis, kui ta neid ei nimeta: „Lõikes 3 nimetatud tervishoiuteenused …“ või
    „käesolevas paragrahvis nimetatud …“ lause alguses. Väga suure tabeli (nt hambaravi, DRG) üldtingimust koodidele ei lisata."""
    head = txt[:90]
    m = re.search(r"[Ll]õi(?:kes|getes) ([\d, –]+(?: ja \d+)?) (?:nimetatud|sätestatud|loetletud)", head)
    if m:
        nrs = re.findall(r"\d+", m.group(1))
    elif re.search(r"käesolevas paragrahvis nimetatud", head, re.I) or head.startswith("Pearaha ja nimistuülest teenusekorralduse lisakomponenti makstakse"):
        nrs = [n for p, n in lo_codes if p == par_nr]
    else:
        return []
    codes = list(dict.fromkeys(c for n in nrs for c in lo_codes.get((par_nr, n), [])))
    return codes if len(codes) <= 40 else []


# ----------------------------------------------------------------- kvaliteedisüsteem

TK_KS_PAGE = "https://tervisekassa.ee/partnerile/raviasutusele/perearstile/perearsti-kvaliteedisusteem"
KS_KEYS = [
    (r"0.18|laste", "laste"), (r"diabeet", "diabeet"), (r"hüpertoon", "hypertoonia"), (r"infarkt", "infarkt"),
    (r"^indikaator", "jalgimine"), (r"erialane pädevus", "padevus"), (r"günekol", "gunekoloogia"),
    (r"kirurg", "kirurgia"), (r"e-konsult", "ekons"), (r"jämesoole", "jvs"),
]


def html_grid(s):
    """HTML-tabel ruudustikuks; rowspan'i jätkulahtrid on None, colspan'i täited ''."""
    doc = lhtml.fromstring(s)
    rows, pending = [], {}
    for tr in doc.iter("tr"):
        cells = [td for td in tr if td.tag in ("td", "th")]
        row, col, ci = [], 0, 0
        while ci < len(cells) or col in pending:
            if col in pending:
                rem = pending[col]
                row.append(None)
                if rem <= 1:
                    del pending[col]
                else:
                    pending[col] = rem - 1
                col += 1
                continue
            td = cells[ci]
            ci += 1
            txt = re.sub(r"\s+", " ", td.text_content().replace("\u00a0", " ")).strip()
            rs, cs = int(td.get("rowspan", 1) or 1), int(td.get("colspan", 1) or 1)
            row.append(txt)
            for k in range(1, cs):
                row.append("")
            if rs > 1:
                for k in range(cs):
                    pending[col + k] = rs - 1
            col += cs
        rows.append(row)
    return rows


def is_code_cell(c):
    if not c:
        return False
    codes = split_codes(c)
    rest = re.sub(r"[0-9A-Z]{3,8}|ja/või|ja|või|,|\s", "", c)
    return bool(codes) and rest == ""


def parse_ks(met_pars, met, ks_notes):
    par = next((p for p in met_pars if p["pealkiri"].startswith("Lisatasu tasumine perearstile")), None)
    if not par:
        return [], None
    kinds = [("Haigusi ennetava", "ennetus"), ("Krooniliste haigete", "krooniline"), ("Jälgimise indikaatorid", "jalgimine"),
             ("Erialase lisapädevuse", "lisapadevus"), ("Sõeluuringutega", "soeluuring")]
    sections = []
    for lo in par["loiked"]:
        intro = next((b["s"] for b in lo["blocks"] if b["t"] == "p"), "")
        kind = next((k for t, k in kinds if intro.startswith(t)), None)
        tbls = [b for b in lo["blocks"] if b["t"] == "tbl"]
        if not kind or not tbls:
            continue
        cur, total = None, None
        for tb in tbls:
            for row in html_grid(tb["html"]):
                vals = [c for c in row if c]
                if not vals:
                    continue
                if any((c or "").strip().upper() == "KOOD" for c in row):
                    cur = {"title": vals[0], "vl": vals[-1].capitalize(), "kind": kind, "lg": lo["nr"], "a": lo["id"], "rows": [], "sub": "", "last": ""}
                    sections.append(cur)
                    continue
                if re.match(r"^kokku$", vals[0], re.I):
                    total = vals[-1]
                    continue
                if cur is None:
                    continue
                ci = next((i for i, c in enumerate(row) if is_code_cell(c)), None)
                v = row[-1] if row[-1] and re.fullmatch(r"\d+(,\d+)?", row[-1]) else ""
                end = ci if ci is not None else (len(row) - 1 if v else len(row))
                texts = [(i, c) for i, c in enumerate(row[:end]) if c]
                lead_cont = row[0] is None or row[0] == ""
                if len(texts) >= 2:
                    cur["sub"] = texts[0][1]
                    desc = " ".join(c for _, c in texts[1:])
                elif texts:
                    desc = texts[0][1]
                    if not lead_cont or texts[0][0] == 0:
                        cur["sub"] = ""
                else:
                    desc = cur["last"]
                codes = list(dict.fromkeys(split_codes(row[ci]))) if ci is not None else []
                cur["rows"].append({"s": cur["sub"] or None, "d": desc, "c": codes, "v": v or None})
                cur["last"] = desc
        if total:
            for sec in sections:
                if sec["kind"] == kind and sec["lg"] == lo["nr"]:
                    sec["kokku"] = total
    out = []
    for sec in sections:
        key = next((k for pat, k in KS_KEYS if re.search(pat, sec["title"], re.I)), None) or re.sub(r"[^a-z0-9]+", "-", norm_ascii(sec["title"])).strip("-")
        note = ks_notes.get(key, {})
        out.append({
            "t": "q", "k": key, "cat": sec["kind"], "n": note.get("n", sec["title"]), "sn": note.get("sn", sec["title"]),
            "title": sec["title"], "vl": sec["vl"], "par": f'{par["nr"]} {sec["lg"]}', "url": met["url"] + "#" + sec["a"],
            "rows": sec["rows"], "kokku": sec.get("kokku"), "notes": note.get("notes"), "syn": list(note.get("syn", [])),
            "known": key in ks_notes,
        })
    ov = ks_notes.get("ylevaade", {})
    overview = {"t": "q", "k": "ylevaade", "cat": "ylevaade", "n": ov.get("n", "Perearsti kvaliteedisüsteem"), "sn": ov.get("sn", "Kvaliteedisüsteem"),
                "par": par["nr"], "url": met["url"] + "#" + par["id"], "notes": ov.get("notes"), "syn": list(ov.get("syn", [])), "rows": []}
    return out, overview


def norm_ascii(s):
    import unicodedata
    return unicodedata.normalize("NFD", s.lower()).encode("ascii", "ignore").decode()


def tk_ks_docs(prev_meta):
    """Tervisekassa kvaliteedisüsteemi lehelt iga dokumendiliigi uusim aasta."""
    cats = [("ind", r"indikaatorite kirjeldused", "Indikaatorite kirjeldused"),
            ("juhis", r"rakendusjuhis|krooniliste haigete jälgimise tulemusliku töö ja erialase", "Lisatasude rakendusjuhis"),
            ("atc", r"atc koodide", "ATC koodide loendid"),
            ("audit", r"auditeerimise indikaatorid", "Auditeerimise indikaatorid (keskuse juhtimine)"),
            ("tulemused", r"kvaliteedisüsteemis saavutatud tulemused", "Saavutatud tulemused ja lisatasud"),
            ("kkk", r"^kkk$", "Kvaliteedisüsteemi KKK")]
    try:
        page = http_get(TK_KS_PAGE, timeout=60, tries=2).decode("utf-8", "replace")
    except Exception as e:  # noqa: BLE001
        print(f"[hoiatus] Tervisekassa KS lehte ei saanud: {e}")
        return (prev_meta or {}).get("tk")
    page = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", page, flags=re.S)
    best = {}
    for href, inner in re.findall(r'<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', page, re.S):
        txt = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", inner)).strip()
        txt = lhtml.fromstring(f"<span>{txt}</span>").text_content() if txt else txt
        if not re.search(r"\.(pdf|xlsx|docx|xls)$", href, re.I):
            continue
        for k, pat, name in cats:
            if re.search(pat, txt, re.I):
                ym = re.search(r"(20\d\d)", txt) or re.search(r"(20\d\d)", href)
                year = int(ym.group(1)) if ym else 0
                url = href if href.startswith("http") else "https://tervisekassa.ee" + href
                if k not in best or year > best[k]["aasta"]:
                    best[k] = {"k": k, "n": name, "u": url, "aasta": year}
                break
    docs = [best[k] for k, _, _ in cats if k in best]
    return {"page": TK_KS_PAGE, "docs": docs}


# ----------------------------------------------------------------- SYNLAB

SYNLAB_URL = "https://synlab.ee/arstile/hinnakiri/?show=all"
SYNLAB_PAGE = "https://synlab.ee/arstile/hinnakiri/"


def synlab_labs(prev):
    """SYNLABi tervishoiuteenuse pakkuja hinnakiri: analüüs, lühend, TK kood, hind."""
    try:
        page = http_get(SYNLAB_URL, timeout=120, tries=2).decode("utf-8", "replace")
        doc = lhtml.fromstring(page)
        tbl = doc.xpath("//table")[0]
    except Exception as e:  # noqa: BLE001
        print(f"[hoiatus] SYNLABi hinnakirja ei saanud: {e}")
        if prev:
            return [x for x in prev["items"] if x["t"] == "b"], (prev["meta"].get("synlab") or {})
        return [], None
    title = (doc.findtext(".//title") or "").strip()
    m = re.search(r"\(al ([\d.]+)\)", title)
    cat, out = None, []
    for tr in tbl.iter("tr"):
        tds = [re.sub(r"\s+", " ", td.text_content().replace("\u00a0", " ")).strip().replace("ő", "õ").replace("Ő", "Õ") for td in tr if td.tag in ("td", "th")]
        if "table-heading" in (tr.get("class") or ""):
            cat = tds[0].strip(" *")
            continue
        if len(tds) < 6 or not tds[0] or (cat or "").upper().startswith("VETERINAARIA"):
            continue
        codes = [[c, int(x) if x else 1] for c, x in re.findall(r"\b(\d{4,5}[A-Z]?)\b(?:\s*x\s*(\d+))?", tds[4])]
        price = parse_price(tds[5].replace(".", ",")) if tds[5] else None
        out.append({"t": "b", "n": tds[0], "ab": tds[1] or None, "cat": cat, "mat": tds[3] or None, "tk": tds[4] or None,
                    "c": codes, "p": price, "aeg": (tds[6] if len(tds) > 6 else "") or None,
                    "vah": (tds[8] if len(tds) > 8 else "") or None})
    if len(out) < 200 and prev:
        print(f"[hoiatus] SYNLABi hinnakirjast leiti ainult {len(out)} rida; jätan eelmised andmed alles")
        return [x for x in prev["items"] if x["t"] == "b"], (prev["meta"].get("synlab") or {})
    return out, {"page": SYNLAB_PAGE, "seisuga": m.group(1) if m else None, "title": title, "count": len(out)}


# ----------------------------------------------------------------- sõeluuringud

SOEL_PAGE = "https://www.terviseportaal.ee/haiguste-ennetus/soeluuringud"
KVSU_PAGE = "https://tervisekassa.ee/kopsuvahi-soeluuring"
NUM_WORDS = {"ühe": 1, "kahe": 2, "kolme": 3, "nelja": 4, "viie": 5, "kuue": 6, "kümne": 10}
YEARS_RE = r"((?:(?:19|20)\d\d(?:\s*,\s*|\s+ja\s+)?)+)"


def page_text(url):
    raw = http_get(url, timeout=60, tries=2).decode("utf-8", "replace")
    doc = lhtml.fromstring(raw)
    for s in doc.xpath("//script|//style|//noscript"):
        s.drop_tree()
    return doc, re.sub(r"\s+", " ", doc.text_content().replace("\u00a0", " "))


def years_of(s):
    return [int(y) for y in re.findall(r"(?:19|20)\d\d", s)]


def soeluuringud(prev, cfg):
    """Vähi sõeluuringute sihtrühmad terviseportaalist (vanus, intervall, kutsutavad sünniaastad)
    ja püsiv lisainfo failist soeluuringud.json. Kui lehte ei saa või see ei parsi, jääb eelmine seis."""
    prev_v = {x["k"]: x for x in (prev or {}).get("items", []) if x["t"] == "v"}
    warn, items = [], []
    try:
        _, txt = page_text(SOEL_PAGE)
    except Exception as e:  # noqa: BLE001
        txt = None
        warn.append(f"Terviseportaali sõeluuringute lehte ei saanud ({e}); kasutan eelmist seisu.")
    for p in cfg["programmid"]:
        it = {"t": "v", "k": p["k"], "n": p["n"], "sn": p["sn"], "codes": p["codes"], "notes": p.get("notes", []),
              "syn": ["sõeluuring", "vähi sõeluuring", "skriining"] + p.get("syn", [])}
        for key in ("dg", "dgAllikas", "ks"):
            if p.get(key):
                it[key] = p[key]
        if p.get("staatiline"):
            it.update({"kes": p["kes"], "vanus": p["vanus"], "int": p.get("intervall"), "lyh": p.get("luhike"), "url": p["leht"], "src": "tervisekassa"})
            try:
                doc, ktxt = page_text(p["leht"])
                pdf = next((h for h in doc.xpath("//a/@href") if re.search(r"kopsuvahi.*juhend.*\.pdf$", h, re.I)), None)
                if pdf:
                    it["juhend"] = pdf if pdf.startswith("http") else "https://tervisekassa.ee" + pdf
                mu = re.search(r"Viimati uuendatud:\s*(\d\d)\.(\d\d)\.(\d\d)", ktxt)
                if mu:
                    it["uuendatud"] = f"20{mu.group(3)}-{mu.group(2)}-{mu.group(1)}"
            except Exception as e:  # noqa: BLE001
                old = prev_v.get(p["k"], {})
                for key in ("juhend", "uuendatud"):
                    if old.get(key):
                        it[key] = old[key]
                warn.append(f"Tervisekassa kopsuvähi sõeluuringu lehte ei saanud ({e}).")
            items.append(it)
            continue
        it.update({"url": p["alamleht"], "src": "terviseportaal"})
        stem = p["tyvi"]
        m_age = re.search(stem + r" sõeluuringule oodatakse kõiki (\d+)\s*[-–]\s*(\d+)[\s-]*aastaseid (.+?) iga (\S+) aasta järel", txt or "", re.I)
        m_yrs = re.search(r"(20\d\d)\. aastal on " + stem + r" sõeluuringule kutsutud (.+?) sünniaastatega\s*" + YEARS_RE, txt or "", re.I)
        if not (m_age and m_yrs):
            old = prev_v.get(p["k"])
            if txt is not None:
                warn.append(f"{p['n']}: terviseportaali tekst ei vastanud oodatud mustrile; kasutan eelmist seisu.")
            if old:
                for key in ("kes", "vanus", "int", "aasta", "sy", "osale", "kontroll"):
                    if key in old:
                        it[key] = old[key]
            items.append(it)
            continue
        lo, hi = int(m_age.group(1)), int(m_age.group(2))
        iw = m_age.group(4).lower()
        interval = NUM_WORDS.get(iw) or (int(iw) if iw.isdigit() else None)
        year = int(m_yrs.group(1))
        sy = sorted(set(years_of(m_yrs.group(3))))
        rest = (txt or "")[m_yrs.end():m_yrs.end() + 400]
        m_os = re.match(r"\s*\.?\s*([A-ZÕÄÖÜ][^.!?]*[.!?])", rest)
        it.update({"kes": m_yrs.group(2).strip(), "vanus": [lo, hi], "int": interval, "aasta": year, "sy": sy,
                   "osale": m_os.group(1).strip() if m_os else None, "kontroll": TODAY.isoformat()})
        ages = [year - y for y in sy]
        if ages and (min(ages) != lo or max(ages) != hi):
            warn.append(f"{p['n']}: {year}. aasta sünniaastate vanused ({min(ages)}–{max(ages)}) ei klapi lehel nimetatud vanusega {lo}–{hi}.")
        steps = {b - a for a, b in zip(sy, sy[1:])}
        if interval and steps and steps != {interval}:
            warn.append(f"{p['n']}: sünniaastate vahe {sorted(steps)} ei vasta intervallile {interval} a.")
        try:
            _, st = page_text(p["alamleht"])
            ms = re.search(r"(20\d\d)\. aastal [^.]*?sõeluuringule [^.]*?sünniaasta\w*\s*" + YEARS_RE, st)
            if ms and (int(ms.group(1)) != year or sorted(set(years_of(ms.group(2)))) != sy):
                warn.append(f"{p['n']}: alamlehe sünniaastad ({ms.group(1)}: {ms.group(2).strip()}) erinevad koondlehest.")
        except Exception:  # noqa: BLE001
            pass
        er = p.get("erinevus")
        if er and er.get("aasta") == year:
            it["erinevus"] = er["s"]
        items.append(it)
    meta = {"page": SOEL_PAGE, "yld": cfg["_meta"].get("yld", []), "warn": warn}
    return items, meta


# ----------------------------------------------------------------- teemakaardid

BASE_SOURCES = {"ttl", "metoodika", "abivahendid", "mootorsoidukijuht", "meditsiiniseadmed"}
TK_HUVITIS = "https://tervisekassa.ee/inimesele/huvitised/haigushuvitis"


def norm_ws(s):
    return re.sub(r"\s+", " ", (s or "").replace("\u00a0", " ")).strip().lower()


def act_lisad(xml, akt_id):
    """Akti XML-is olevad lisad (PDF jm) koos Riigi Teataja aadressiga."""
    out = []
    for name in dict.fromkeys(re.findall(r'<fail[^>]*failNimi="([^"]+)"', xml)):
        out.append({"n": name, "u": aktilisa_url(akt_id, name)})
    return out


def tk_huvitised(prev):
    """Tervisekassa hüvitiste võrdlustabel (põhjus, lehe liik, kes ja kui palju maksab, kestus) ja päevane ülempiir."""
    old = ((prev or {}).get("meta") or {}).get("huvitised")
    try:
        raw = http_get(TK_HUVITIS, timeout=60, tries=2).decode("utf-8", "replace")
        doc = lhtml.fromstring(raw)
    except Exception as e:  # noqa: BLE001
        print(f"[hoiatus] Tervisekassa hüvitiste lehte ei saanud: {e}")
        return old, [f"Tervisekassa hüvitiste lehte ei saanud ({e}); kasutan eelmist seisu."] if old else []

    def cell(td):
        ps = [norm_space(p.text_content()) for p in td.xpath(".//p")]
        ps = [p for p in ps if p]
        return ps or [norm_space(td.text_content())]

    rows = []
    for tr in doc.xpath("//table//tbody/tr"):
        tds = tr.xpath("./td")
        if len(tds) < 5:
            continue
        c = [cell(td) for td in tds[:5]]
        rows.append({"pohjus": c[0], "nr": [x for x in c[1] if x], "liik": " ".join(c[2]), "kord": c[3], "kestus": " ".join(c[4])})
    text = norm_space(doc.text_content())
    m = re.search(r"ülempiir ühes kalendripäevas (\d{4})\. aastal on ([\d\s]+,\d\d) eurot", text)
    upd = re.findall(r"Viimati uuendatud:\s*(\d\d)\.(\d\d)\.(\d\d)", text)
    if len(rows) < 8:
        return old, ["Tervisekassa hüvitiste võrdlustabelist leiti liiga vähe ridu; kasutan eelmist seisu."] if old else []
    return {"page": TK_HUVITIS, "rows": rows,
            "ylempiir": {"aasta": int(m.group(1)), "eur": m.group(2).replace(" ", "")} if m else (old or {}).get("ylempiir"),
            "uuendatud": [f"20{y}-{mo}-{d}" for d, mo, y in upd]}, []


def norm_space(s):
    return re.sub(r"\s+", " ", (s or "").replace("\u00a0", " ")).strip()


def tvl_pohjused(par_text):
    """Tööst vabastamise põhjuste koodid töövõimetuslehe määruse § 2 tekstist."""
    m = re.search(r"tööst vabastamise põhjus numbri ja sõnadega \((.*?)\);", par_text)
    if not m:
        return []
    out = []
    for part in m.group(1).split("; "):
        mm = re.match(r"(\d+)\.\s*(.+)", part.strip())
        if mm:
            out.append([mm.group(1), mm.group(2).strip()])
    return out


def imm_lisad(xml):
    """Immuniseerimiskava lisa 1 (laste ajakava) ja lisa 2 (gripi ja COVID-19 riskiseisundid) PDF-ist."""
    res, warn = {}, []
    name1, pdf1 = lisa_pdf(xml, "lisa1")
    if pdf1:
        txt = "\n".join((p.extract_text() or "") for p in pdf1.pages)
        body = txt.split("Vaktsiini tähis", 1)[-1].split("Tähiste seletused", 1)
        rows = []
        for line in body[0].split("\n"):
            line = line.strip()
            mm = re.match(r"^(.*(?:tundi|päeva|kuud|aasta|aastat|\(k\.a\)))\s+(\S.*)$", line)
            if mm:
                rows.append([mm.group(1), mm.group(2)])
        legend, notes = [], []
        if len(body) > 1:
            for line in body[1].split("\n"):
                line = line.strip()
                if not line:
                    continue
                if re.match(r"^[¹²³⁴⁵]", line):
                    notes.append(line)
                elif notes:
                    notes[-1] += " " + line
                elif " – " in line:
                    legend.append(line)
                elif legend:
                    legend[-1] += " " + line
        if len(rows) < 8:
            warn.append(f"Immuniseerimiskava lisa 1 ({name1}) ajakavast leiti ainult {len(rows)} rida.")
        res["imm1"] = {"lisa": name1, "rows": rows, "legend": legend, "notes": notes, "text": txt}
    name2, pdf2 = lisa_pdf(xml, "lisa2")
    if pdf2:
        txt = "\n".join((p.extract_text() or "") for p in pdf2.pages)
        parts = re.split(r"\n(?=Tabel \d+\.)", txt)
        tabs = []
        for p in parts[1:]:
            head, _, rest = p.partition("\n")
            # pealkiri võib jätkuda järgmisel real
            while rest and not re.match(r"Terviseseisund", rest) and len(head) < 400:
                nxt, _, rest = rest.partition("\n")
                head += " " + nxt
            tabs.append({"n": head.strip(), "s": rest.strip()})
        if len(tabs) < 3:
            warn.append(f"Immuniseerimiskava lisa 2 ({name2}) tabeleid leiti {len(tabs)}.")
        res["imm2"] = {"lisa": name2, "tabelid": tabs, "text": txt}
    return res, warn


def watch_sources(allikad, prev, state_path=None):
    """Jälgib teemakaartide allikaid: veebilehe „Viimati uuendatud“ kuupäev, PDF-i räsi ja kättesaadavus.

    Mitu riigi- ja ülikooli saiti vastab GitHubi serveritele paari päringu järel 429-ga (03.11.2026).
    Siis selle hosti ülejäänud allikaid sel korral ei kontrollita: need jäävad eelmise seisuga ja
    märgitakse „kontrollimata“ (see ei ole kättesaamatus). Viimase katse kuupäev hoitakse vahemälus
    (state_path) ja järgmisel korral proovitakse kõige kauem proovimata allikaid esimesena."""
    pw = ((prev or {}).get("meta") or {}).get("jalgimine") or {}
    seen = {}
    if state_path and os.path.exists(state_path):
        try:
            with open(state_path, encoding="utf-8") as f:
                seen = json.load(f)
        except Exception:  # noqa: BLE001
            seen = {}

    def was_429(viga):
        # Ka 03.11.2026 kirjed, kus viga oli pika aadressi tõttu kärbitud ilma veakoodita (kõik olid 429).
        return "429" in viga or "Too Many" in viga or bool(re.fullmatch(r"Päring ebaõnnestus: \S+", viga))

    def skipped(old):
        # Varasem päris viga (mitte 429) jääb alles, kuid kontrollide arv ei kasva.
        if old.get("ok") is False and not was_429(old.get("viga") or ""):
            return dict(old, kontrollimata=True)
        base = {k: v for k, v in old.items() if k not in ("ok", "viga", "vigu", "kontrollimata")}
        return dict(base, ok=True, kontrollimata=True)

    def host_run(items):
        out, blocked = [], False
        for key, a in items:
            url, old = a["u"], pw.get(key) or {}
            if blocked:
                out.append((key, skipped(old)))
                continue
            try:
                raw = http_get(url, timeout=45, tries=2, fail_429=True)
            except Exception as e:  # noqa: BLE001
                if "HTTP Error 429" in str(e):
                    blocked = True
                    seen[key] = TODAY.isoformat()  # proovitud: järgmisel korral pole see enam järjekorras esimene
                    out.append((key, skipped(old)))
                else:
                    out.append((key, dict(old, ok=False, viga=re.sub(r"^Päring ebaõnnestus: \S+: ", "", str(e))[:120], vigu=(old.get("vigu") or 0) + 1)))
                continue
            seen[key] = TODAY.isoformat()
            if url.lower().endswith(".pdf") or raw[:4] == b"%PDF":
                out.append((key, {"ok": True, "sha": hashlib.sha256(raw).hexdigest()[:16]}))
                continue
            t = raw.decode("utf-8", "replace")
            d = re.findall(r"(?:Viimati uuendatud|Uuendatud)[^0-9]{0,40}(\d\d)\.(\d\d)\.(\d{2,4})", re.sub(r"<[^>]+>", " ", t))
            dates = sorted({(y if len(y) == 4 else "20" + y) + f"-{mo}-{dd}" for dd, mo, y in d})
            out.append((key, {"ok": True, "uuendatud": dates[-1] if dates else None}))
        return out

    # Hostid paralleelselt, sama hosti lehed järjest (kõige kauem proovimata esimesena),
    # et üks aeglane või mittevastav sait ei venitaks kogu ehitust.
    by_host = {}
    for key, a in allikad.items():
        by_host.setdefault(urllib.parse.urlsplit(a["u"]).netloc, []).append((key, a))
    groups = [sorted(v, key=lambda x: seen.get(x[0], "")) for v in by_host.values()]
    res = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for part in ex.map(host_run, groups):
            res.update(part)
    if state_path:
        os.makedirs(os.path.dirname(state_path), exist_ok=True)
        with open(state_path, "w", encoding="utf-8") as f:
            json.dump({k: v for k, v in seen.items() if k in allikad}, f, ensure_ascii=False, indent=0)
    return {k: res[k] for k in allikad}


def build_teemad(cfg, sources, par_text, dyn, lisad, text_at=None):
    """Teemakaardid: read koos viidetega, tekstikontroll ja dünaamilised tabelid.
    Kaardi või rea väli „alates“ (tulevane kuupäev): viited ja tekstikontroll kasutavad sel päeval
    kehtima hakkavat, juba avaldatud redaktsiooni (text_at); kuupäeva saabudes kehtivat redaktsiooni."""
    items, warn = [], []
    allikad = cfg.get("allikad", {})

    def fut_text(src, at):
        return text_at(src, at) if (at and text_at) else None

    def ref(a, at=None):
        if isinstance(a, str):
            x = allikad.get(a)
            if not x:
                warn.append(f"Tundmatu allikas „{a}“")
                return None
            return {"n": x["n"], "u": x["u"], "k": a}
        src, par = a
        s = sources.get(src)
        if not s:
            warn.append(f"Tundmatu akt „{src}“")
            return None
        fx = fut_text(src, at)
        if fx:
            lyh = s.get("lyh") or s["nimi"]
            n = f'{lyh} {par} (alates {fmt_date(fx["alates"])})'
            if par.startswith("lisa"):
                li = next((x for x in fx["lisad"] if par.replace(" ", "") in x["n"].lower()), None)
                if not li:
                    warn.append(f"Viidatud lisa puudub tulevases redaktsioonis: {lyh} {par}")
                return {"src": src, "par": par, "n": n, "u": li["u"] if li else RT + fx["id"]}
            pid = fx["pt"].get(par, {}).get("id")
            if not pid:
                warn.append(f"Viidatud säte puudub tulevases redaktsioonis: {lyh} {par}")
            return {"src": src, "par": par, "n": n, "u": RT + fx["id"] + ("#" + pid if pid else "")}
        if par.startswith("lisa"):
            li = next((x for x in lisad.get(src, []) if par.replace(" ", "") in x["n"].lower()), None)
            return {"src": src, "par": par, "n": f'{s.get("lyh") or s["nimi"]} {par}', "u": li["u"] if li else s["url"]}
        pid = (par_text.get(src) or {}).get(par, {}).get("id")
        if not pid:
            warn.append(f"Viidatud säte puudub: {s.get('lyh')} {par}")
        return {"src": src, "par": par, "n": f'{s.get("lyh") or s["nimi"]} {par}', "u": s["url"] + ("#" + pid if pid else "")}

    def check(row, where, at=None):
        bad = []
        for src, par, needle in row.get("kontroll", []):
            fx = fut_text(src, at)
            if par.startswith("lisa"):
                hay = (dyn.get("imm1" if "1" in par else "imm2") or {}).get("text", "") if src == "immkava" else ""
            else:
                hay = ((fx["pt"] if fx else par_text.get(src)) or {}).get(par, {}).get("t", "")
            if norm_ws(needle) not in norm_ws(hay):
                bad.append(f'{(sources.get(src) or {}).get("lyh", src)} {par}: „{needle}“')
        if bad:
            warn.append(f"{where}: allika tekst on muutunud, vaata üle → " + "; ".join(bad))
        return bad

    hu = dyn.get("huvitised") or {}
    yl = hu.get("ylempiir")
    for t in cfg["teemad"]:
        it = {"t": "j", "k": t["k"], "n": t["n"], "sn": t.get("sn") or t["n"], "g": t["grupp"], "syn": t.get("syn", [])}
        if t.get("koodid"):
            it["kd"] = list(t["koodid"])
        if t.get("boost"):
            it["boost"] = t["boost"]
        # Kaardipõhine kontrollikuupäev (hiljem lisatud kaardid); muidu kehtib _meta.kontrollitud.
        if t.get("kontrollitud"):
            it["kk"] = t["kontrollitud"]
        # Kaart, mis kirjeldab tulevikus jõustuvat korda (viited avaldatud, veel jõustumata redaktsioonile).
        at = t.get("alates")
        if at and at > TODAY.isoformat():
            it["al"] = at
        # Ülevaatuse meeldetuletus (nt tähtajaline kollektiivleping): alates kuupäevast läheb hoiatus aruandesse.
        if t.get("ule") and TODAY.isoformat() >= t["ule"]["alates"]:
            warn.append(f'{t.get("sn") or t["n"]}: {t["ule"]["s"]}')
        for key in ("read", "erinevused"):
            out = []
            for r in t.get(key, []):
                s = r["s"]
                if "{ylempiir}" in s:
                    s = s.replace("{ylempiir}", f'{yl["aasta"]}. aastal on {yl["eur"]} eurot' if yl else "(vt Tervisekassa lehte)")
                rat = r.get("alates") or at
                row = {"s": s, "a": [x for x in (ref(a, rat) for a in r.get("allikas", [])) if x]}
                if r.get("p"):
                    row["p"] = r["p"]
                if r.get("koodid"):
                    row["kd"] = r["koodid"]
                if check(r, f'{t["sn"]} ({s[:50]}…)', rat):
                    row["muutus"] = True
                out.append(row)
            if out:
                it["r" if key == "read" else "e"] = out
        fut = [dict(f, a=[x for x in (ref(a, f["alates"]) for a in f.get("allikas", [])) if x]) for f in t.get("tulevik", []) if f["alates"] > TODAY.isoformat()]
        if fut:
            it["tul"] = [{"alates": f["alates"], "s": f["s"], "a": f["a"]} for f in fut]
        tabs = [dict(tb, a=[x for x in (ref(a, at) for a in tb.get("allikas", [])) if x]) for tb in t.get("tabelid", [])]
        for d in t.get("dyn", []):
            if d == "huvitised" and hu.get("rows"):
                tabs.insert(0, {"n": "Tervisekassa hüvitiste võrdlustabel: kõik põhjuse koodid, kes maksab ja kui kaua", "dyn": "huvitised", "rows": hu["rows"],
                                "a": [{"n": "Tervisekassa: haigushüvitis", "u": hu["page"]}], "uuendatud": hu.get("uuendatud"),
                                "kinni": d in (t.get("dyn_kinni") or [])})
            elif d == "pohjused":
                pr = tvl_pohjused((par_text.get("tvl") or {}).get("§ 2", {}).get("t", ""))
                if pr:
                    tabs.append({"n": "Tööst vabastamise põhjuse koodid", "pais": ["Kood", "Põhjus"], "read": pr, "a": [ref(["tvl", "§ 2"])]})
                else:
                    warn.append("Töövõimetuslehe põhjuse koode ei õnnestunud § 2-st lugeda.")
            elif d == "imm1" and dyn.get("imm1"):
                x = dyn["imm1"]
                tabs.insert(0, {"n": "Laste immuniseerimiskava (määruse lisa 1)", "pais": ["Vanus", "Vaktsiin"], "read": x["rows"],
                                "markus": "\n".join(x["notes"]), "legend": x["legend"], "a": [ref(["immkava", "lisa 1"])]})
            elif d == "imm2" and dyn.get("imm2"):
                for tb in dyn["imm2"]["tabelid"]:
                    tabs.append({"n": tb["n"], "tekst": tb["s"], "a": [ref(["immkava", "lisa 2"])]})
            elif d == "ekons":
                ek = dyn.get("ekons") or []
                if ek:
                    tabs.append({"n": "Saatekirja ja vastuse nõuded erialade kaupa (metoodika lisad)",
                                 "pais": ["E-konsultatsioon", "Saatja", "Nõuded"],
                                 "checklists": dyn.get("ekons_parts", {}),
                                 "read": [[n + (f", {note}" if note else ""), saatja, [f"Lisa {nr}", u]] for n, saatja, note, nr, u in ek],
                                 "markus": "Saatja on lisa pealkirjas nimetatud suunaja. Lisad loetakse kehtivast metoodikast igal andmekontrollil.",
                                 "a": [ref(["metoodika", "§ 6"])]})
                else:
                    warn.append("E-konsultatsiooni lisasid metoodikast ei leitud.")
        if tabs:
            it["tab"] = tabs
        if t.get("lisad"):
            it["lisad"] = lisad.get(t["lisad"], [])
        if t.get("lingid"):
            it["l"] = [x for x in (ref(a, at) for a in t["lingid"]) if x]
        if t.get("tabelid_lopus"):
            it["tl"] = True
        if t.get("seotud"):
            known = {x["k"] for x in cfg["teemad"]}
            bad = [k for k in t["seotud"] if k not in known]
            if bad:
                warn.append(f'{t["sn"]}: tundmatu seotud kaart {", ".join(bad)}')
            it["seotud"] = [k for k in t["seotud"] if k in known]
        items.append(it)
    return items, warn


def build_uus(cfg, allikad, *args):
    """Vaheleht „Uus 2027“ (build/uus2027.json): read ehitatakse ja kontrollitakse nagu teemakaartide read."""
    cards = [dict({k: v for k, v in g.items() if k in ("k", "n", "read", "ule")}, grupp="uus", sn=f'Uus {cfg["aasta"]}: {g["n"]}') for g in cfg["ryhmad"]]
    built, warn = build_teemad({"allikad": allikad, "teemad": cards}, *args)
    out = {"aasta": cfg["aasta"], "seis": cfg["kontrollitud"], "ryhmad": []}
    for g, it in zip(cfg["ryhmad"], built):
        rows = []
        for r, row in zip(g["read"], it["r"]):
            d = r.get("alates")
            if d:
                row["d"] = d
                if d > TODAY.isoformat():  # tulevane redaktsioon: link otse sinna, mitte kehtiva sätte juurde
                    row["a"] = [{"n": a["n"], "u": a["u"]} if "(alates " in a["n"] else a for a in row["a"]]
            for k in ("top", "kaart"):
                if r.get(k):
                    row[k] = r[k]
            rows.append(row)
        out["ryhmad"].append({"k": g["k"], "n": g["n"], "r": rows})
    known = {t for g in cfg["ryhmad"] for t in [r.get("kaart") for r in g["read"]] if t}
    return out, warn, known


def link_teema_codes(cfg, by_code, text_rules, rules, sources):
    """Teemakaardi väli „koodid“: koodikirjele kaardi viide (tm), vajadusel perearstiabi tunnus ja koodi liik,
    ning kaardis nimetatud sätete lõiked koodi tingimusteks (ka siis, kui lõige koodi ise ei nimeta)."""
    warn = []
    by_lo = {(s, p["nr"], (lo["nr"] or "").strip("()")): (p, lo, txt) for (s, p, lo, txt) in text_rules}
    by_url = {r["url"]: i for i, r in enumerate(rules)}
    for t in cfg["teemad"]:
        name = t.get("sn") or t["n"]
        for c, refs in (t.get("koodid") or {}).items():
            it = by_code.get(c)
            if it is None:
                warn.append(f"{name}: koodi {c} ei leitud loetelust ega Torust")
                continue
            tm = it.setdefault("tm", [])
            if t["k"] not in tm:
                tm.append(t["k"])
            if t.get("pa"):
                it["pa"] = True
            if t.get("koodi_liik") and it.get("p") in (0, 0.0, None):
                it["zl"] = t["koodi_liik"]
            for src_key, parnr, lg in refs:
                x = by_lo.get((src_key, parnr, str(lg)))
                if not x:
                    warn.append(f"{name}: koodi {c} sätet {src_key} {parnr} lg {lg} ei leitud kehtivast tekstist")
                    continue
                p, lo, txt = x
                url = sources[src_key]["url"] + "#" + lo["id"]
                ri = by_url.get(url)
                if ri is None:
                    rules.append({"src": src_key, "par": f'{p["nr"]} {lo["nr"]}'.strip(), "s": txt, "url": url})
                    ri = by_url[url] = len(rules) - 1
                rl = it.setdefault("r", [])
                if ri not in rl:
                    rl.append(ri)
    return warn


# ----------------------------------------------------------------- meditsiiniseadmed

def lisa_pdf(xml, pattern=r"lisa"):
    m = re.search(r'<fail[^>]*failNimi="([^"]*' + pattern + r'[^"]*\.pdf)"[^>]*>([A-Za-z0-9+/=\s]+)</fail>', xml, re.I)
    if not m:
        return None, None
    return m.group(1), pdfplumber.open(io.BytesIO(base64.b64decode(re.sub(r"\s", "", m.group(2)))))


# Meditsiiniseadme kood lisas: kuni 2026. aastani 7-kohaline, 01.01.2027 lisast alates on uutel toodetel 8 kohta (nt 80070072).
MS_KOOD = re.compile(r"\d{7,8}")


_ms_lisa = {}


def ms_lisa_read(xml):
    """Meditsiiniseadmete lisa tabel: (faili nimi, read, tundmatu kujuga koodid). Rida: [rühm, alarühm, kood, nimi,
    müügipakendi piirhind, Tervisekassa piirhind, määr]. Kasutavad nii loetelu kui ka „Mis muutus“ (muutused.py)."""
    key = hashlib.sha1(xml.encode("utf-8")).hexdigest()
    if key not in _ms_lisa:
        name, pdf = lisa_pdf(xml)
        rows, odd = [], []
        for page in pdf.pages if pdf else []:
            for tb in page.extract_tables():
                for r in tb:
                    r = [re.sub(r"\s+", " ", (c or "")).strip() for c in r]
                    if len(r) < 7:
                        continue
                    if MS_KOOD.fullmatch(r[2]):
                        rows.append([*r[:4], parse_price(r[4]), parse_price(r[5]), int(r[6]) if r[6].isdigit() else None])
                    elif re.search(r"\d", r[2]):
                        odd.append(r[2])
        _ms_lisa[key] = (name, rows, odd)
    return _ms_lisa[key]


def parse_meditsiiniseadmed(xml, src, codes_map):
    pars, _ = walk_act(xml)
    lisa_name, products, _odd = ms_lisa_read(xml)
    nmap = {norm_ascii(k): v for k, v in codes_map.items() if not k.startswith("_")}
    groups = {}
    for r in products:
        groups.setdefault(r[0], []).append(r)
    items, unmapped = [], []
    group_pars = [p for p in pars if p["pealkiri"].strip() and not re.match(r"(Üldsätted|Tervisekassa poolt tasu|Kindlustatud isiku omaosaluse|Tasu maksmise kohustuse ülevõtmise kord|Määruse)", p["pealkiri"])]
    for gname, rows in groups.items():
        gn = norm_ascii(gname)
        par = next((p for p in group_pars if norm_ascii(p["pealkiri"].strip()) == gn), None) or \
            next((p for p in group_pars if gn.startswith(norm_ascii(p["pealkiri"].strip()))), None)
        code = nmap.get(gn)
        if not code:
            unmapped.append(gname)
        subs, pr = [], []
        for r in rows:
            if r[1] not in subs:
                subs.append(r[1])
            pr.append([r[2], r[3], subs.index(r[1]), r[4], r[5], r[6]])
        sub_info = []
        for i, sname in enumerate(subs):
            sp = [x for x in pr if x[2] == i]
            tkp = [x[4] for x in sp if x[4] is not None]
            sub_info.append([sname, len(sp), min(tkp) if tkp else None, max(tkp) if tkp else None, sorted({x[5] for x in sp if x[5] is not None})])
        pcts = sorted({x[5] for x in pr if x[5] is not None})
        item = {"t": "m", "n": gname, "c": code, "subs": sub_info, "pr": pr, "pct": pcts}
        if par:
            sate = make_sate("meditsiiniseadmed", src, par)
            item.update({"par": par["nr"], "url": sate["url"], "b": sate["b"]})
        items.append(item)
    general = [make_sate("meditsiiniseadmed", src, p) for p in pars if p not in group_pars]
    return items, general, lisa_name, unmapped


# ----------------------------------------------------------------- ehitus

# ----------------------------------------------------------------- viited uues aktis

def _words(t):
    # Ka lühikesed arvud: „omaosaluse määr on 50%“ ja „… 12,5%“ erinevad ainult nende poolest.
    return set(re.findall(r"[a-zõäöüšž]{3,}|\d+(?:,\d+)?", (t or "").lower()))


def _similar(a, b):
    return len(a & b) / max(1, len(a | b))


def ref_map(old_pars, new_pars):
    """Vastavus „vana § (ja lõige) → uus § (ja lõige)“ sisu järgi. Teenuste loetelu antakse välja uue aktina, mille
    paragrahvid võivad nihkuda või jaguneda (2027. aasta lepingu lisa 2: § 77 lg 17 → § 78 lg 8, lg 20–22 → § 78 lg 11–13),
    teemakaartide viited on aga kirjutatud kindla redaktsiooni järgi. Võti on "§ 77" või ("§ 77", "17"); puuduv võti
    tähendab, et vastet ei leitud. Lõiget otsitakse kogu aktist, sest see võib olla läinud teise paragrahvi."""
    new = [(p["nr"], norm_ws(p["pealkiri"]).lower(), _words(" ".join(loige_text(lo) for lo in p["loiked"]))) for p in new_pars]
    cand = [(p["nr"], lo["nr"].strip("()"), _words(loige_text(lo))) for p in new_pars for lo in p["loiked"] if lo["nr"]]
    out = {}
    for p in old_pars:
        title = norm_ws(p["pealkiri"]).lower()
        words = _words(" ".join(loige_text(lo) for lo in p["loiked"]))
        same = [x for x in new if title and x[1] == title]
        best = max(same or new, key=lambda x: (_similar(words, x[2]), x[0] == p["nr"]), default=None)
        if best is not None and (same or _similar(words, best[2]) >= 0.5):
            out[p["nr"]] = best[0]
        for lo in p["loiked"]:
            nr, lw = (lo["nr"] or "").strip("()"), _words(loige_text(lo))
            hit = max(cand, key=lambda x: (_similar(lw, x[2]), x[0] == out.get(p["nr"]), x[1] == nr), default=None)
            if nr and hit and _similar(lw, hit[2]) >= 0.5:
                out[(p["nr"], nr)] = hit[:2]
    return out


def remap_card(card, src, rmap, find, lost):
    """Teemakaardi viited [src, "§ n"] uue akti numbritega. Paragrahvi jagunemisel otsustab kontrollitav tekst: viide läheb
    sinna, kus rea „kontroll“ lõik uues aktis asub (find); ilma kontrollita real kaardi enamuse või paragrahvi vaste järgi."""
    is_ref = lambda o: isinstance(o, list) and len(o) >= 2 and o[0] == src and str(o[1]).startswith("§")  # noqa: E731
    votes = {}

    def vote(where, old, new):
        where.setdefault(old, {})[new] = where.get(old, {}).get(new, 0) + 1

    def pick(old, *levels):
        for lv in levels:
            if lv.get(old):
                return max(lv[old], key=lv[old].get)
        if old not in rmap:
            lost.add(f"{src} {old}")
        return rmap.get(old, old)

    out = dict(card)
    if isinstance(card.get("koodid"), dict):
        kd = {}
        for code, refs in card["koodid"].items():
            kd[code] = []
            for r in refs:
                if is_ref(r) and len(r) > 2:
                    hit = rmap.get((r[1], str(r[2])))
                    if hit:
                        vote(votes, r[1], hit[0])
                        r = [src, *hit]
                    else:
                        lost.add(f"{src} {r[1]} lg {r[2]} ({code})")
                kd[code].append(r)
        out["koodid"] = kd
    groups = [k for k in ("read", "erinevused", "tulevik") if isinstance(card.get(k), list)]
    local = {}
    for g in groups:
        rows = []
        for n, row in enumerate(card[g]):
            row, mine = dict(row), {}
            if row.get("kontroll"):
                ctl = []
                for r in row["kontroll"]:
                    if is_ref(r):
                        new = find(r[2], rmap.get(r[1]))
                        if new:
                            vote(mine, r[1], new)
                            vote(votes, r[1], new)
                        r = [src, new or rmap.get(r[1], r[1]), *r[2:]]
                    ctl.append(r)
                row["kontroll"] = ctl
            local[(g, n)] = mine
            rows.append(row)
        out[g] = rows
    for g in groups:
        for n, row in enumerate(out[g]):
            if row.get("allikas"):
                row["allikas"] = [[src, pick(a[1], local[(g, n)], votes), *a[2:]] if is_ref(a) else a for a in row["allikas"]]
    return out


def make_sate(src_key, src, par, kind="säte"):
    blocks = []
    for lo in par["loiked"]:
        first = True
        for b in lo["blocks"]:
            if b["t"] == "p":
                blocks.append({"t": "p", "s": (lo["nr"] + " " if first and lo["nr"] else "") + b["s"]})
                first = False
            else:
                blocks.append({"t": "tbl", "rows": b["rows"]})
        for p in lo["punktid"]:
            txt = " ".join(b.get("s", "") for b in p["blocks"] if b["t"] == "p")
            blocks.append({"t": "li", "s": f'{p["nr"]} {txt}'.strip()})
            for b in p["blocks"]:
                if b["t"] == "tbl":
                    blocks.append({"t": "tbl", "rows": b["rows"]})
    return {
        "t": "l",
        "src": src_key,
        "par": par["nr"],
        "n": par["pealkiri"],
        "ptk": par["ptk"],
        "a": par["id"],
        "url": src["url"] + "#" + par["id"],
        "b": blocks,
    }


def build(args):
    cache = os.path.join(HERE, "cache")
    with open(os.path.join(HERE, "sources.json"), encoding="utf-8") as f:
        sources_cfg = json.load(f)

    out_path = os.path.join(ROOT, "data", "data.json")
    prev = None
    if os.path.exists(out_path):
        with open(out_path, encoding="utf-8") as f:
            prev = json.load(f)

    phase("Riigi Teataja")
    # 1. kehtivad redaktsioonid
    sources, xmls, chains = {}, {}, {}
    incomplete = set()  # aktid, mille redaktsioonide ahel jäi poolikuks: „Mis muutus“ kirjed võetakse eelmisest andmefailist

    prev_sources = ((prev or {}).get("meta") or {}).get("sources") or {}

    def take(key, cfg):
        old_gid = cfg["grupiId"]
        info, xml = resolve_current(cfg["grupiId"], cache, prev_src=prev_sources.get(key))
        chain = info.pop("_chain")
        if not cfg.get("eelmised"):
            # Asendusakti võrreldakse ette ainult aktil, mida asendataksegi sama ülesehitusega uue aktiga (loetelu).
            # Uue seaduse paragrahvid on teise numeratsiooniga (nt NETS 01.01.2028), lõikude vahe oleks eksitav.
            chain = [x for x in chain if not x.get("grupiId")]
        info["nimi"] = cfg["nimi"]
        if cfg.get("lyh"):
            info["lyh"] = cfg["lyh"]
        if str(info["grupiId"]) != str(old_gid):
            cfg["grupiId"] = info["grupiId"]
            # asendatud akti grupp jääb muudatuste vaate jaoks meelde
            cfg["eelmised"] = list(dict.fromkeys((cfg.get("eelmised") or []) + [old_gid]))
            print(f"[info] {key}: akt asendati, uus grupi ID {info['grupiId']}")
        else:
            # varem asendatud aktide redaktsioonid ahela algusesse
            pre = []
            for g in cfg.get("eelmised") or []:
                try:
                    pre += content_chain(api_json(f"/akt/{g}/redaktsioonid"))
                except Exception as e:  # noqa: BLE001
                    incomplete.add(key)
                    print(f"[hoiatus] {key}: eelmise grupi {g} redaktsioone ei saanud: {e}")
            known = {x["id"] for x in chain}
            chain = sorted([x for x in pre if x["id"] not in known], key=lambda x: x["alates"] or "") + chain
        sources[key], xmls[key], chains[key] = info, xml, chain

    rt_fail = {}
    for key, cfg in sources_cfg.items():
        print(f"[RT] {key}", flush=True)
        try:
            take(key, cfg)
        except Exception as e:  # noqa: BLE001
            rt_fail[key] = str(e)
            print(f"[hoiatus] {key}: Riigi Teataja päring ebaõnnestus: {e}", flush=True)
    if rt_fail and not _rt["stop"]:
        time.sleep(60)
        for key in list(rt_fail):
            print(f"[RT] {key} (uus katse)", flush=True)
            try:
                take(key, sources_cfg[key])
                del rt_fail[key]
            except Exception as e:  # noqa: BLE001
                rt_fail[key] = str(e)
    # Ebaõnnestunud aktid eelmisest andmefailist ja vahemälust; kui ka see ei õnnestu, ehitust ei tehta.
    rt_warn = []
    for key, err in rt_fail.items():
        cfg = sources_cfg[key]
        ps = ((prev or {}).get("meta") or {}).get("sources", {}).get(key)
        try:
            if not ps:
                raise RuntimeError("eelmist seisu ei ole")
            info, xml = fallback_source(ps, cache)
        except Exception as e:  # noqa: BLE001
            fatal = (f"{cfg.get('lyh') or cfg['nimi']}: Riigi Teataja ei vastanud ja eelmist seisu ei saanud kasutada, "
                     f"sest redaktsiooni teksti ei ole vahemälus ({str(e)[:160]}). Viga: {err[:200]}")
            write_rt_note(rt_warn + [fatal], fatal=True)
            raise RuntimeError(f"{fatal} Andmeid ei uuendatud.") from None
        info["nimi"] = cfg["nimi"]
        if cfg.get("lyh"):
            info["lyh"] = cfg["lyh"]
        sources[key], xmls[key], chains[key] = info, xml, []
        incomplete.add(key)
        msg = f"{info.get('lyh') or info['nimi']}: Riigi Teataja ei vastanud, kasutati eelmist seisu ({info['id']}). Viga: {err[:200]}"
        rt_warn.append(msg)
        print(f"[hoiatus] {msg}", flush=True)
    sources = {k: sources[k] for k in sources_cfg}
    phase("tulevased redaktsioonid vahemällu")
    # Avaldatud tulevaste redaktsioonide tekst vahemällu (üks kord ID kohta), et pärast nende jõustumist
    # saaks Riigi Teataja tõrke korral kasutada juba kehtima hakanud redaktsiooni (fallback_source).
    for key, info in sources.items():
        for f in info.get("tulevased") or []:
            if _rt["stop"]:
                break
            try:
                fetch_xml(f["id"], cache)
            except Exception as e:  # noqa: BLE001
                print(f"[hoiatus] {key}: tulevase redaktsiooni {f['id']} teksti ei saanud vahemällu: {e}", flush=True)
    if _rt["stop"]:
        print(f"[hoiatus] Riigi Teataja päringud peatati: {_rt['stop']}", flush=True)

    toru_dir = os.path.join(HERE, "toru")
    aux_hash = hashlib.sha256()
    # Sõrmejälge mõjutab kogu ehitaja kood, seadistus ja sõltuvuste versioonid (build/*.py, build/*.json, requirements.txt), et uut moodulit või seadistusfaili
    # ei peaks siia eraldi lisama. sources.json-ist läheb räsisse ainult seadistus (nimi, lühend, jälgitavad sätted):
    # grupi ID ja asendatud grupid kirjutab ehitaja ise ning need kajastuvad sõrmejäljes redaktsiooni ID kaudu.
    for fn in sorted(glob.glob(os.path.join(HERE, "*.py")) + glob.glob(os.path.join(HERE, "*.json")) + glob.glob(os.path.join(HERE, "requirements.txt"))):
        if os.path.basename(fn) == "sources.json":
            continue
        aux_hash.update(os.path.basename(fn).encode())
        with open(fn, "rb") as f:
            aux_hash.update(f.read())
    aux_hash.update(json.dumps({k: [v.get("nimi"), v.get("lyh"), v.get("par")] for k, v in sorted(sources_cfg.items())},
                               ensure_ascii=False).encode())
    phase("Toru")
    toru_loaded = load_toru_rows(toru_dir)  # xlsx olemasolul uuendab väljavõtet
    ex_path = os.path.join(toru_dir, "toru_valjavote.json")
    if os.path.exists(ex_path):
        with open(ex_path, "rb") as f:
            aux_hash.update(f.read())

    phase("Tervisekassa kvaliteedisüsteem")
    tk = tk_ks_docs(prev["meta"] if prev else None)
    if tk:
        aux_hash.update(json.dumps(tk["docs"], sort_keys=True).encode())
    phase("SYNLAB")
    labs, synlab_meta = synlab_labs(prev)
    aux_hash.update(json.dumps([[x["n"], x["ab"], x["tk"], x["p"]] for x in labs], ensure_ascii=False).encode())
    with open(os.path.join(HERE, "soeluuringud.json"), encoding="utf-8") as f:
        soel_cfg = json.load(f)
    phase("sõeluuringud")
    soel_items, soel_meta = soeluuringud(prev, soel_cfg)
    aux_hash.update(json.dumps([[x["k"], x.get("aasta"), x.get("sy"), x.get("vanus"), x.get("int"), x.get("kes"), x.get("osale"), x.get("juhend")]
                                for x in soel_items] + [soel_meta["warn"]], ensure_ascii=False).encode())
    with open(os.path.join(HERE, "teemad.json"), encoding="utf-8") as f:
        teemad_cfg = json.load(f)
    with open(os.path.join(HERE, "lepingu_koodid.json"), encoding="utf-8") as f:
        lepingu_cfg = json.load(f)
    with open(os.path.join(HERE, "uus2027.json"), encoding="utf-8") as f:
        uus_cfg = json.load(f)
    aux_hash.update(json.dumps(lepingu_cfg, ensure_ascii=False, sort_keys=True).encode())
    # Allika „jargmine“: uue aasta fail, mille Tervisekassa avaldas ette (nt lepingu lisad); kehtib alates oma kuupäevast.
    for a in teemad_cfg.get("allikad", {}).values():
        nxt = a.pop("jargmine", None)
        if nxt and nxt["alates"] <= TODAY.isoformat():
            a.update(n=nxt["n"], u=nxt["u"])
    phase("Tervisekassa hüvitised")
    huvitised, hu_warn = tk_huvitised(prev)
    if huvitised:
        aux_hash.update(json.dumps([huvitised["rows"], huvitised.get("ylempiir")], ensure_ascii=False, sort_keys=True).encode())
    phase(f"teemakaartide allikad ({len(teemad_cfg.get('allikad', {}))})")
    jalgimine = watch_sources(teemad_cfg.get("allikad", {}), prev, os.path.join(cache, "jalgimine_kontrollitud.json"))
    # Ravijuhendid (ravijuhend.ee): loend, juhendite lehed ja valitud lisade eelvaated (pildid kaustas lisad/).
    with open(os.path.join(HERE, "ravijuhendid.json"), encoding="utf-8") as f:
        rj_cfg = json.load(f)
    for fn in rj_cfg.get("kasitsi_failid", []):  # suured käsitsi plokid eraldi failis (nt EHAS-i toimeainete register)
        with open(os.path.join(HERE, fn), encoding="utf-8") as f:
            rj_cfg.setdefault("kasitsi", {}).update(json.load(f))
    phase("ravijuhend.ee")
    print("[ravijuhend.ee] loend ja juhendid", flush=True)
    rj_items, rj_meta = ravijuhendid.collect(http_get, rj_cfg, [x for x in (prev or {}).get("items", []) if x["t"] == "g"],
                                             ROOT, TODAY.isoformat())
    aux_hash.update(ravijuhendid.fingerprint(rj_items).encode())
    # Tervisekassa raviarvete automaatkontrolli reeglid (IT-juhendite lehe xlsx) perearstiabi koodide juurde.
    with open(os.path.join(HERE, "rta_reeglid.json"), encoding="utf-8") as f:
        rta_cfg = json.load(f)
    phase("raviarvete reeglid")
    rta_meta = rta_reeglid.check(http_get, rta_cfg, ((prev or {}).get("meta") or {}).get("rta"), TODAY.isoformat())
    aux_hash.update(rta_reeglid.fingerprint(rta_cfg, rta_meta).encode())
    # Meditsiiniseadmete avaandmed: uue loetelu avaldamine käivitab ehituse ja sellega võrdluse.
    msa_lists = []
    if "meditsiiniseadmed" in sources:
        phase("meditsiiniseadmete avaandmete loetelud")
        s = sources["meditsiiniseadmed"]
        eelmised = (((prev or {}).get("meta") or {}).get("msVordlus") or {}).get("loetelud")
        msa_lists = msa_avaandmed.valik(msa_avaandmed.loetelud(eelmised), [s["alates"]] + [x["alates"] for x in s["tulevased"]])
        aux_hash.update(json.dumps(msa_lists).encode())
    # Ülevaatuse kuupäeva saabumine (teemakaardi väli „ule“) käivitab ehituse, et hoiatus jõuaks aruandesse.
    aux_hash.update(json.dumps(sorted(t["k"] for t in teemad_cfg["teemad"] if t.get("ule") and TODAY.isoformat() >= t["ule"]["alates"])).encode())
    # Sõrmejälge mõjutab sisu muutus ja püsiv (vähemalt kaks järjestikust) kättesaamatus, mitte ühekordne võrgutõrge.
    aux_hash.update(json.dumps({k: [v.get("uuendatud"), v.get("sha"), (v.get("vigu") or 0) >= 2] for k, v in sorted(jalgimine.items())},
                               ensure_ascii=False).encode())
    fingerprint = "|".join([BUILD_VERSION] + [f"{k}:{v['id']}:{','.join(x['id'] for x in v['tulevased'])}" for k, v in sorted(sources.items())] + [aux_hash.hexdigest()[:16]])
    phase("võrdlus eelmise ehitusega")
    write_rt_note(rt_warn)
    if prev and prev["meta"].get("fingerprint") == fingerprint and not args.force:
        print("Muudatusi ei ole." + (" Riigi Teataja tõrke tõttu jäi osa akte kontrollimata (build/rt_viga.md)." if rt_warn else ""))
        checked = write_version(prev["meta"].get("built"), fingerprint, complete=not rt_warn)
        write_output(changed=False, rt=bool(rt_warn), checked=checked)
        return

    with open(os.path.join(HERE, "sources.json"), "w", encoding="utf-8") as f:
        json.dump(sources_cfg, f, ensure_ascii=False, indent=2)
        f.write("\n")

    items, rules = [], []
    by_code = {}

    phase("andmete koostamine")
    # 2. tervishoiuteenuste loetelu
    ttl = sources["ttl"]
    ttl_pars, _ = walk_act(xmls["ttl"])
    text_rules = []  # (src, par, lõige, tekst)
    table_rules = {}  # (paragrahv, lõige, tingimuste lahtri tekst): koodid, mille real lahter on
    for par in ttl_pars:
        for lo in par["loiked"]:
            has_tbl = False
            for b in lo["blocks"]:
                if b["t"] != "tbl":
                    continue
                for e in table_entries(b["rows"]):
                    has_tbl = True
                    for code in e["codes"]:
                        if e["cond"]:
                            table_rules.setdefault((par["nr"], lo["nr"], lo["id"], e["cond"]), []).append(code)
                        if code in by_code:
                            by_code[code].setdefault("muud", []).append({"par": par["nr"], "a": lo["id"]})
                            continue
                        price_items = list(e["prices"].items())
                        it = {
                            "t": "s",
                            "c": code,
                            "n": e["name"],
                            "p": price_items[0][1] if price_items else None,
                            "pl": [[k, v] for k, v in price_items[1:]] or None,
                            "par": par["nr"],
                            "pt": par["pealkiri"],
                            "ptk": par["ptk"],
                            "sub": e["sub"] or None,
                            "url": ttl["url"] + "#" + lo["id"],
                            "src": "ttl",
                        }
                        by_code[code] = it
                        items.append(it)
            txt = loige_text(lo)
            if txt and not has_tbl:
                text_rules.append(("ttl", par, lo, txt))
            elif txt and has_tbl:
                # tabeliga lõike tekst on tavaliselt sissejuhatus; reeglid tulevad eraldi lõigetes
                pass
    # perearstiabi peatükk ja üldsätted ka sätetena
    for par in ttl_pars:
        if par["ptk"].startswith(("1.", "2.")):
            items.append(make_sate("ttl", ttl, par))

    # 3. metoodika (perearstiabi peatükk) + fondid
    met = sources["metoodika"]
    met_pars, _ = walk_act(xmls["metoodika"])
    funds = []
    star_first = None  # uuringufondi võti (esimene protsendiga fond)
    for par in met_pars:
        if not par["ptk"].startswith("2."):
            continue
        items.append(make_sate("metoodika", met, par))
        for lo in par["loiked"]:
            txt = loige_text(lo)
            tbls = [b for b in lo["blocks"] if b["t"] == "tbl"]
            fund_key = None
            mp = re.search(r"kuni (\d+)\s*% perearsti nimistule pearahadeks arvestatud summast", txt)
            if mp and tbls:
                fund_key = f"f{mp.group(1)}"
                star_first = star_first or fund_key
                label = f"Kuni {mp.group(1)}% pearahast"
                if fund_key in FUND_NAMES:
                    who = fund_words([e["name"] for b in tbls for e in table_entries(b["rows"])], FUND_WHO) if fund_key in FUND_SUB else []
                    label = f"{FUND_NAMES[fund_key]} · {FUND_SUB[fund_key] + ', '.join(who) if who else f'kuni {mp.group(1)}% pearahast'}"
            elif tbls and "raviarve" in txt and "täiendavalt" in txt:
                fund_key = "lisaks"
                label = f"{FUND_NAMES['lisaks']} · raviarvega lisaks pearahale"
            # Pearaha arvel tasutavad laboriuuringud (metoodika § 5 lg 3, nt glükoos 66101): mitte fond, vaid pearaha sees.
            if not fund_key and tbls and re.search(r"\bpearaha arvel\b", txt):
                ph = {"par": f'{par["nr"]} {lo["nr"]}'.strip(), "url": met["url"] + "#" + lo["id"]}
                for b in tbls:
                    for e in table_entries(b["rows"]):
                        for c in e["codes"]:
                            if c in by_code:
                                by_code[c]["ph"] = ph
            if fund_key:
                codes, names = [], []
                for b in tbls:
                    for e in table_entries(b["rows"]):
                        names.append(e["name"])
                        for c in e["codes"]:
                            codes.append(c)
                            it = by_code.get(c)
                            if it is None:
                                it = {"t": "s", "c": c, "n": e["name"], "p": None, "src": "metoodika", "url": met["url"] + "#" + lo["id"]}
                                by_code[c] = it
                                items.append(it)
                            fl = it.setdefault("f", [])
                            if fund_key not in fl:
                                fl.append(fund_key)
                            if e["star"]:
                                # Tärn tähendab eri lõigetes eri tingimust (§ 6 lg 1⁴ ja 5³), seega märgitakse, millise fondi tabelis ta on.
                                # „fn“ jääb ainult uuringufondile: vahemälus olev vanem rakendus näitab selle järgi lg 1⁴ teksti.
                                it.setdefault("st", []).append(fund_key)
                                if star_first and fund_key == star_first:
                                    it["fn"] = "tärn"
                funds.append({
                    "t": "f",
                    "k": fund_key,
                    "n": label,
                    "par": f'{par["nr"]} {lo["nr"]}'.strip(),
                    "s": re.sub(r"\s*RT I \d{4}-\d\d-\d\d.*$", "", lo["blocks"][0]["s"]) if lo["blocks"] and lo["blocks"][0]["t"] == "p" else txt[:400],
                    "url": met["url"] + "#" + lo["id"],
                    "cnt": len(codes),
                    "pct": int(mp.group(1)) if fund_key != "lisaks" else None,
                    "sis": fund_words(names, FUND_WHAT) if fund_key in FUND_SUB else None,
                })
            elif txt:
                text_rules.append(("metoodika", par, lo, txt))
    # tärni tingimus
    # Tärni tingimus fondi järgi: „lõikes 5 tärniga (*) tähistatud …“ → § 6 (5) fond.
    star_rules = {}
    for (s, p, lo, t) in text_rules:
        ms = re.search(r"lõikes (\S+) tärniga", t) if s == "metoodika" else None
        for fd in funds if ms else []:
            if fd["par"] == f'{p["nr"]} ({ms.group(1)})':
                star_rules[fd["k"]] = {"s": t, "par": f'{p["nr"]} {lo["nr"]}'.strip(), "url": met["url"] + "#" + lo["id"]}
    star_rule = (star_rules.get(star_first) or {}).get("s")
    # Fondi tasumise tingimus (praegu § 6 lg 9): teenust peab osutama perearstiabi osutaja ise, mille kaudu perearst tegutseb.
    fund_warn = [f'Metoodika tabelis on tärniga koode, aga tärni tingimust ei leitud (fond {k}); kontrolli § 6.'
                 for k in sorted({k for x in items if x["t"] == "s" for k in x.get("st") or []} - set(star_rules))]
    for (s, p, lo, t) in text_rules:
        mc = re.search(r"lõike(?:s|tes) (\S+?) nimetatud", t) if s == "metoodika" and "mille kaudu perearst tegutseb" in t else None
        if mc:
            for fd in funds:
                if fd["par"] == f'{p["nr"]} ({mc.group(1)})':
                    fd["cond"] = {"par": f'{p["nr"]} {lo["nr"]}'.strip(), "url": met["url"] + "#" + lo["id"]}
    for fd in funds:
        if fd["k"] in FUND_SUB and not fd.get("cond"):
            fund_warn.append(f'{fd["n"]}: metoodikast ei leitud enam tingimust, et teenust osutab perearstiabi osutaja ise (oli § 6 lg 9). Vaata fondi pealkiri ja selgitus üle.')

    # 4. reeglid koodide juurde
    lo_codes = {}  # loetelu (paragrahv, lõike number): selle lõike tabeli koodid
    for par in ttl_pars:
        for lo in par["loiked"]:
            for b in lo["blocks"]:
                for e in table_entries(b["rows"]) if b["t"] == "tbl" else []:
                    lo_codes.setdefault((par["nr"], lo["nr"].strip("()")), []).extend(e["codes"])
    for (src_key, par, lo, txt) in text_rules:
        viidatud = [c for c in viidatud_koodid(txt, par["nr"], lo_codes) if c in by_code] if src_key == "ttl" else []
        if not viidatud and not re.search(r"kood", txt, re.I):
            continue
        cand = re.findall(r"\b[0-9A-Z]{3,8}\b", txt)
        for a, b in re.findall(r"\b(\d{4,5})\s*[–-]\s*(\d{4,5})\b", txt):
            if 0 < int(b) - int(a) <= 60 and len(a) == len(b):
                cand += [str(n) for n in range(int(a), int(b) + 1)]
        found = [c for c in dict.fromkeys(cand) if c in by_code and CODE_RE.match(c)]
        if len(found) > 15:
            found = []
        found = list(dict.fromkeys(found + viidatud))
        if not found:
            continue
        ri = len(rules)
        rules.append({
            "src": src_key,
            "par": f'{par["nr"]} {lo["nr"]}'.strip(),
            "s": txt,
            "url": sources[src_key]["url"] + "#" + lo["id"],
        })
        for c in found:
            by_code[c].setdefault("r", []).append(ri)
    # Loetelu tabeli tingimuste veerg (alates 03.01.2027). „kd“ on koodid, mille kohta tingimus käib; koodile, mida
    # tekst ainult nimetab (nt „ei rakendata koos koodiga …“), lisatakse sama reegel ja rakendus näitab, kelle tingimus see on.
    for (nr, lnr, anchor, txt), own in table_rules.items():
        ri = len(rules)
        rules.append({"src": "ttl", "par": f"{nr} {lnr}".strip(), "s": txt, "url": ttl["url"] + "#" + anchor, "kd": own})
        named = [c for c in dict.fromkeys(re.findall(r"\b[0-9A-Z]{3,8}\b", txt)) if c in by_code and CODE_RE.match(c) and c not in own]
        for c in own + (named if len(named) <= 15 else []):
            by_code[c].setdefault("r", []).append(ri)

    # 5. Toru
    newer, ended = toru_age(toru_loaded[1], chains["ttl"], ttl["alates"], by_code, prev, cache)
    toru_meta = merge_toru(toru_loaded, by_code, items, newer, ended)
    merge_lepingu_koodid(lepingu_cfg, by_code, items)

    # 5b. kvaliteedisüsteem (metoodika § 8) ja lisapädevused
    with open(os.path.join(HERE, "ks_notes.json"), encoding="utf-8") as f:
        ks_notes = json.load(f)
    ks_items, ks_overview = parse_ks(met_pars, met, ks_notes)
    for q in ks_items:
        for r in q["rows"]:
            for c in r["c"] + [c + suf for c in r["c"] for suf in ("K", "V") if c + suf in by_code]:
                it = by_code.get(c)
                if it is None:
                    it = {"t": "s", "c": c, "n": r["d"], "p": None, "src": "metoodika", "url": q["url"]}
                    by_code[c] = it
                    items.append(it)
                kl = it.setdefault("ks", [])
                if q["k"] not in kl:
                    kl.append(q["k"])
    if ks_overview:
        ks_overview["lisatasud"] = [[c, by_code[c]["n"], by_code[c].get("p")] for c in ["3061", "3069", "3062", "3083"] if c in by_code]
        ks_overview["docs"] = (tk or {}).get("docs", [])
        ks_overview["tkPage"] = TK_KS_PAGE
        items.append(ks_overview)
    items.extend(ks_items)

    # 5c. perearstiabi tunnus ja SYNLABi analüüsid
    for it in items:
        if it["t"] == "s" and (it.get("f") or it.get("ph") or it.get("ks") or (it.get("ptk") or "").startswith("2.")
                               or (it.get("tp") or {}).get("hk") == "PEREARSTIABI" or it.get("src") == "metoodika"):
            it["pa"] = True
    for lb in labs:
        for k in ("f", "ks", "miss", "ph"):
            lb.pop(k, None)
        fl, kl, miss = [], [], []
        for c, _x in lb["c"]:
            it = by_code.get(c)
            if it is None:
                miss.append(c)
                continue
            for f in it.get("f") or []:
                if f not in fl:
                    fl.append(f)
            for k in it.get("ks") or []:
                if k not in kl:
                    kl.append(k)
            if it.get("ph"):
                lb["ph"] = it["ph"]
        if fl:
            lb["f"] = fl
        if kl:
            lb["ks"] = kl
        if miss:
            lb["miss"] = miss
        items.append(lb)

    # 6. abivahendid
    abiv = sources["abivahendid"]
    ab_pars, _ = walk_act(xmls["abivahendid"])
    for par in ab_pars:
        items.append(make_sate("abivahendid", abiv, par))
    ab_items, ab_cols, lisa_name = parse_abivahendid(xmls["abivahendid"])
    abiv["lisa"] = lisa_name
    abiv["lisaUrl"] = aktilisa_url(abiv["id"], lisa_name) if lisa_name else None
    items.extend(ab_items)

    # 6b. meditsiiniseadmed
    ms_unmapped, ms_vordlus = [], None
    if "meditsiiniseadmed" in sources:
        msrc = sources["meditsiiniseadmed"]
        with open(os.path.join(HERE, "ms_ryhmakoodid.json"), encoding="utf-8") as f:
            ms_codes = json.load(f)
        ms_items, ms_general, ms_lisa, ms_unmapped = parse_meditsiiniseadmed(xmls["meditsiiniseadmed"], msrc, ms_codes)
        msrc["lisa"] = ms_lisa
        msrc["lisaUrl"] = aktilisa_url(msrc["id"], ms_lisa) if ms_lisa else None
        items.extend(ms_items)
        items.extend(ms_general)
        phase("meditsiiniseadmete võrdlus avaandmetega")
        reds, odd = [], {}
        for alates, akt in [(msrc["alates"], msrc["id"])] + [(x["alates"], x["id"]) for x in msrc["tulevased"] if not x.get("kehtetu")]:
            xml = xmls["meditsiiniseadmed"] if akt == msrc["id"] else fetch_xml(akt, cache)
            _, rows, bad = ms_lisa_read(xml)
            reds.append((alates, akt, rows))
            if bad:
                odd[akt] = bad
        ms_vordlus = {"loetelud": msa_lists, "u": msa_avaandmed.LEHT,
                      "tulemus": msa_avaandmed.kontroll(http_get, cache, msa_lists, reds, ms_codes)}
        for e in ms_vordlus["tulemus"]:
            if odd.get(e["id"]):
                e["tundmatud"] = [len(odd[e["id"]]), odd[e["id"]][:10]]

    # 7. mootorsõidukijuht
    mj = sources["mootorsoidukijuht"]
    mj_pars, _ = walk_act(xmls["mootorsoidukijuht"])
    for par in mj_pars:
        items.append(make_sate("mootorsoidukijuht", mj, par))

    # 7b. sõeluuringud
    items.extend(soel_items)

    # 7c. igapäevatöö teemade õigusaktid (sätted) ja teemakaardid
    par_text, lisad = {}, {}
    for key, cfg in sources_cfg.items():
        s = sources[key]
        pars, _ = walk_act(xmls[key])
        want = cfg.get("par")
        par_text[key] = {}
        for p in pars:
            if want and p["nr"] not in want:
                continue
            sate = make_sate(key, s, p)
            par_text[key][p["nr"]] = {"id": p["id"], "t": " ".join(b.get("s", "") or " ".join(" ".join(r) for r in b.get("rows", [])) for b in sate["b"])}
            if key not in BASE_SOURCES:
                items.append(sate)
        if want:
            missing_pars = [x for x in want if x not in par_text[key]]
            if missing_pars:
                print(f"[hoiatus] {key}: sätteid ei leitud: {missing_pars}")
        lisad[key] = act_lisad(xmls[key], s["id"])
        if key not in BASE_SOURCES and lisad[key]:
            s["lisad"] = lisad[key]
    dyn = {"huvitised": huvitised}
    imm, imm_warn = imm_lisad(xmls["immkava"]) if "immkava" in xmls else ({}, [])
    dyn.update(imm)
    # metoodika lisad: teenuste standardkulu komponendid ja e-konsultatsiooni nõuded erialade kaupa
    ml = met_lisad.lisad_info(xmls["metoodika"], met["id"], cache, aktilisa_url)
    dyn["ekons"] = ml.get("ekons")
    dyn["ekons_parts"] = ml.get("checklists", {})
    fut_cache, fut_warn = {}, []

    def text_at(src, date):
        """Teemakaardi välja „alates“ jaoks: sel kuupäeval kehtima hakkava, juba avaldatud
        redaktsiooni sätete tekst ja lisad. Kui kuupäev on käes, tulevast redaktsiooni pole
        või selle teksti ei saanud (Riigi Teataja tõrge), None."""
        if not date or date <= TODAY.isoformat():
            return None
        cand = [f for f in (sources.get(src) or {}).get("tulevased") or [] if f["alates"] <= date and not f.get("kehtetu")]
        if not cand:
            return None
        rid = cand[-1]["id"]
        if rid not in fut_cache:
            try:
                fxml = fetch_xml(rid, cache)
            except Exception as e:  # noqa: BLE001
                fut_cache[rid] = None
                fut_warn.append(f"{sources[src].get('lyh') or src}: tulevase redaktsiooni {rid} teksti ei saanud ({str(e)[:120]}); "
                                "kaardi kontroll tehti kehtiva teksti järgi")
                return None
            fpars, _ = walk_act(fxml)
            pt = {}
            for p in fpars:
                sate = make_sate(src, sources[src], p)
                pt[p["nr"]] = {"id": p["id"], "t": " ".join(b.get("s", "") or " ".join(" ".join(r) for r in b.get("rows", [])) for b in sate["b"])}
            fut_cache[rid] = {"id": rid, "alates": cand[-1]["alates"], "pt": pt, "lisad": act_lisad(fxml, rid)}
        return fut_cache[rid]

    # Loetelu viited on kirjutatud redaktsiooni „viitealus“ järgi (sources.json); uues aktis otsitakse neile vaste sisu järgi.
    ref_warn, ttl_refs = [], {}
    basis = sources_cfg["ttl"].get("viitealus")
    if basis and str(basis) != ttl["id"]:
        try:
            old_pars, _ = walk_act(fetch_xml(basis, cache))
            ttl_refs = ref_map(old_pars, ttl_pars)
            lost = set()
            texts = [(nr, norm_ws(p["t"])) for nr, p in par_text["ttl"].items()]

            def find(needle, prefer):
                hits = [nr for nr, t in texts if norm_ws(needle) in t]
                return prefer if prefer in hits else hits[0] if hits else None

            old_cards = {t["k"]: t for t in teemad_cfg["teemad"]}
            teemad_cfg = dict(teemad_cfg, teemad=[remap_card(t, "ttl", ttl_refs, find, lost) for t in teemad_cfg["teemad"]])
            moved = [t.get("sn") or t["n"] for t in teemad_cfg["teemad"] if t != old_cards[t["k"]]]
            if lost:
                ref_warn.append(f"Loetelu viited, millele uues redaktsioonis vastet ei leitud: {', '.join(sorted(lost))}; vaata teemakaardid üle.")
            if moved:
                ref_warn.append(f"Loetelu paragrahvid nihkusid; viited tõsteti sisu järgi ümber kaartidel: {', '.join(moved)}. Kontrolli need ja kaardi "
                                "tekstis nimetatud paragrahvid üle ning uuenda välja viitealus (build/sources.json).")
        except Exception as e:  # noqa: BLE001
            ref_warn.append(f"Loetelu viidete ümbertõstmine ei õnnestunud ({str(e)[:120]}); teemakaartide loetelu viited võivad olla vanad.")
    teema_items, teema_warn = build_teemad(teemad_cfg, sources, par_text, dyn, lisad, text_at)
    teema_warn = ref_warn + hu_warn + imm_warn + ml.get("warn", []) + fund_warn + fut_warn + teema_warn
    items.extend(teema_items)
    uus, uus_warn, uus_kaardid = build_uus(uus_cfg, teemad_cfg["allikad"], sources, par_text, dyn, lisad, text_at)
    teema_warn += uus_warn
    for g in (uus or {}).get("ryhmad") or []:
        for r in g["r"]:
            if r.get("kd"):  # kood, mis lisandub alles tulevase redaktsiooniga, saab nupuks siis, kui ta on loetelus
                r["kd"] = [c for c in r["kd"] if c in by_code]
    puudu = uus_kaardid - {t["k"] for t in teemad_cfg["teemad"]}
    if puudu:
        teema_warn.append(f"Uus {uus_cfg['aasta']}: tundmatu teemakaart {', '.join(sorted(puudu))}")
    teema_warn += link_teema_codes(teemad_cfg, by_code, text_rules, rules, sources)
    rta_rules, rta_missing = rta_reeglid.attach(rta_cfg, by_code)
    rta_meta["notes"] = list(rta_meta.get("notes") or []) + rta_missing

    phase("Mis muutus")
    # 7d. mis muutus: jõustunud (viimase aasta) ja avaldatud tulevaste redaktsioonide vahe
    muut, muut_warn = muutused.compute(sys.modules[__name__], sources_cfg, sources, chains, cache,
                                       (prev or {}).get("muutused"), TODAY, incomplete=incomplete)
    teema_warn += muut_warn

    # 8. fondid, ravijuhendid, lingid, sünonüümid
    items.extend(funds)
    items.extend(rj_items)
    with open(os.path.join(HERE, "links.json"), encoding="utf-8") as f:
        links = json.load(f)
    for ln in links:
        items.append(dict(ln, t="k"))
    for key, s in sources.items():
        items.append({"t": "k", "n": s["pealkiri"], "u": s["url"], "d": f'Riigi Teataja, kehtiv redaktsioon alates {fmt_date(s["alates"])}', "src": key})

    with open(os.path.join(HERE, "synonyms.json"), encoding="utf-8") as f:
        syn = json.load(f)
    missing = []
    for k, words in syn.items():
        if k.startswith("_"):
            continue
        if k.startswith("fond:"):
            targets = [x for x in items if x["t"] == "f" and x["k"] == k[5:]]
        elif k.startswith("fond-koodiga:"):  # fond, mille tabelis see kood praegu on
            targets = [x for x in items if x["t"] == "f" and x["k"] in ((by_code.get(k[13:]) or {}).get("f") or [])]
        elif k.startswith("sate:"):
            src_key, nr = k[5:].split(":", 1)
            if src_key == "ttl":
                nr = ttl_refs.get(nr, nr)
            targets = [x for x in items if x["t"] == "l" and x["src"] == src_key and x["par"] == nr]
        elif k.startswith("ms:"):
            key = norm_ascii(k[3:])
            targets = [x for x in items if x["t"] == "m" and (norm_ascii(x["n"]) == key or (x.get("c") or "").lower() == key)]
        elif k.startswith("lab:"):
            targets = [x for x in items if x["t"] == "b" and (x.get("ab") or "").lower() == k[4:].lower()]
        elif k.startswith("link:"):
            targets = [x for x in items if x["t"] == "k" and x.get("id") == k[5:]]
        else:
            targets = [by_code[k]] if k in by_code else [x for x in items if x["t"] == "a" and x["c"] == k]
        if not targets:
            missing.append(k)
        for x in targets:
            # Ilma kordusteta: eelmisest andmefailist üle võetud kirjetel (nt SYNLAB, kui hinnakirja ei saanud) on sünonüümid juba olemas.
            x["syn"] = list(dict.fromkeys((x.get("syn") or []) + list(words)))

    meta = {
        "built": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "date": TODAY.isoformat(),
        "fingerprint": fingerprint,
        "sources": sources,
        "toru": toru_meta,
        "abivCols": ab_cols,
        "starRule": star_rule,
        "starRules": star_rules,
        "counts": {t: sum(1 for x in items if x["t"] == t) for t in ["s", "f", "l", "a", "k", "q", "b", "m", "v", "j", "g"]},
        "soel": soel_meta,
        "huvitised": huvitised,
        "jalgimine": jalgimine,
        "teemad": {"kontrollitud": teemad_cfg["_meta"].get("kontrollitud"), "warn": teema_warn,
                   "allikad": {k: v["n"] for k, v in teemad_cfg.get("allikad", {}).items()}},
        "msUnmapped": ms_unmapped,
        "msVordlus": ms_vordlus,
        "countsPa": sum(1 for x in items if x["t"] == "s" and x.get("pa")),
        "synlab": synlab_meta,
        "tk": tk,
        "ksNotes": ks_notes.get("_meta"),
        "rj": rj_meta,
        "rta": rta_meta,
        "rtWarn": rt_warn,
    }
    kulu = ml.get("kulu")
    if kulu:
        meta["kulu"] = {"lisa": kulu["lisa"], "u": kulu["u"], "son": kulu["son"], "vigased": kulu["vigased"]}
    data = {"meta": meta, "items": items, "rules": rules, "rta": rta_rules, "muutused": muut, "uus": uus,
            "kulu": {"res": kulu["res"], "c": kulu["c"]} if kulu else None}
    # Avaldamise värav: kui andmeid on eelmisest märgatavalt vähem (allika kuju muutus ja parser ei leia enam midagi),
    # jääb avaldatud seis alles ja ehitus katkeb veaga; töövoog avab selle kohta teate.
    gate = publish_gate(prev, data)
    write_gate_note(gate, allowed=args.luba_kahanemine)
    if gate:
        print("[värav] " + ("lubatud käsitsi: " if args.luba_kahanemine else "andmeid EI avaldata: ") + "; ".join(gate), flush=True)
        if not args.luba_kahanemine:
            raise SystemExit("Avaldamise värav: uued andmed erinevad eelmistest liiga palju (build/varav_viga.md). Andmeid ei uuendatud.")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    write_version(meta["built"], fingerprint, complete=not rt_warn)

    report = make_report(prev, data, missing)
    with open(os.path.join(HERE, "report.md"), "w", encoding="utf-8") as f:
        f.write(report)
    print(report)
    phase("valmis")
    write_output(changed=True, rt=bool(rt_warn), checked=True)


def write_output(changed, rt=False, checked=False):
    gh = os.environ.get("GITHUB_OUTPUT")
    if gh:
        with open(gh, "a") as f:
            f.write(f"changed={'true' if changed else 'false'}\n")
            f.write(f"rt={'true' if rt else 'false'}\n")
            f.write(f"checked={'true' if checked else 'false'}\n")


def write_version(built, fingerprint, complete=True):
    """data/version.json: andmete versioon (built, fingerprint) ja viimase täieliku kontrolli kuupäev (checked).
    checked uueneb ka siis, kui andmed ei muutunud, et rakendus saaks eristada „kontrolliti, kõik sama“ olukorrast
    „kontroll ei käi“. Kui Riigi Teataja jättis osa akte vastamata (complete=False), säilib kontrolliaeg ainult samal versioonil.
    Tagastab True, kui fail muutus."""
    p = os.path.join(ROOT, "data", "version.json")
    old = {}
    if os.path.exists(p):
        try:
            with open(p, encoding="utf-8") as f:
                old = json.load(f)
        except Exception:  # noqa: BLE001
            old = {}
    same_version = old.get("fingerprint") == fingerprint and old.get("built") == built
    previous_check = old.get("checked") if same_version else None
    new = {"built": built, "fingerprint": fingerprint, "checked": TODAY.isoformat() if complete else previous_check}
    if not new["checked"]:
        del new["checked"]
    if new == old:
        return False
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(new, f)
    return True


# Avaldamise värav. Iga näitaja: nimetus, väärtus ja suurim lubatud langus eelmise andmefailiga võrreldes.
# Üksikutel allikatel (SYNLAB, raviarve reeglid, hüvitised, ravijuhendite loend) on oma lävi juba lugemise juures;
# värav katab ülejäänu: akti tabeli päise, fondilõike sõnastuse, lisa PDF-i paigutuse või veebilehe märgistuse muutuse,
# mille järel parser midagi ei leia, kuid ehitus muidu õnnestub.
GATE_TYPES = {"s": "teenuseid", "f": "fonde", "l": "sätteid", "a": "abivahendeid", "k": "linke", "q": "kvaliteedisüsteemi jaotisi",
              "b": "laborianalüüse", "m": "meditsiiniseadmete rühmi", "v": "sõeluuringuid", "j": "teemakaarte", "g": "ravijuhendeid"}


def gate_metrics(data):
    items = data.get("items") or []
    by_t = {}
    for x in items:
        by_t.setdefault(x["t"], []).append(x)
    m = {label: (len(by_t.get(t, [])), 0.10) for t, label in GATE_TYPES.items()}
    sv = by_t.get("s", [])
    m["perearstiabi koode"] = (sum(1 for x in sv if x.get("pa")), 0.10)
    m["piirhinnaga teenuseid"] = (sum(1 for x in sv if x.get("p") is not None), 0.10)
    m["Toru andmetega teenuseid"] = (sum(1 for x in sv if x.get("tp")), 0.15)
    for f in by_t.get("f", []):
        m[f"fondi „{f['k']}“ koode"] = (f.get("cnt") or 0, 0.20)
    m["sätete tekstiplokke"] = (sum(len(x.get("b") or []) for x in by_t.get("l", [])), 0.20)
    m["teemakaartide ridu"] = (sum(len(x.get("r") or []) for x in by_t.get("j", [])), 0.20)
    m["meditsiiniseadmete tooteid"] = (sum(len(x.get("pr") or []) for x in by_t.get("m", [])), 0.15)
    m["ravijuhendite lisasid"] = (sum(len(x.get("lisad") or []) for x in by_t.get("g", [])), 0.30)
    m["koodidega seotud reegleid"] = (len(data.get("rules") or []), 0.20)
    m["standardkuluga koode"] = (len((data.get("kulu") or {}).get("c") or {}), 0.15)
    return m


def fund_keys(data):
    return sorted(x["k"] for x in data.get("items") or [] if x["t"] == "f")


def fund_codes(data):
    out = {}
    for x in data.get("items") or []:
        if x["t"] == "s":
            for f in x.get("f") or []:
                out.setdefault(f, set()).add(x["c"])
    return out


def publish_gate(prev, data):
    """Võrdleb uut andmefaili eelmisega ja tagastab probleemide loendi (tühi, kui avaldada võib)."""
    if not prev:
        return []
    out = []
    # Ühest fondist teise liikunud kood ei ole kadunud kood (01.01.2027: 15 psühholoogi koodi teraapiafondist tegevusfondi).
    fo, fn = fund_codes(prev), fund_codes(data)
    moved = {f"fondi „{k}“ koode": sum(1 for c in codes - fn.get(k, set()) if any(c in v for kk, v in fn.items() if kk != k))
             for k, codes in fo.items()}
    keys_changed = fund_keys(prev) != fund_keys(data)
    if keys_changed:
        out.append(f"fondide võtmed muutusid: enne {', '.join(fund_keys(prev)) or 'puudusid'}, nüüd {', '.join(fund_keys(data)) or 'puuduvad'} "
                   "(fondi protsent või lõike sõnastus muutus; rakenduse fondinimed, selgitused ja sünonüümid on võtmega seotud)")
    old, new = gate_metrics(prev), gate_metrics(data)
    for label, (a, drop) in old.items():
        if keys_changed and label.startswith("fondi „"):
            continue
        b = new.get(label, (0, drop))[0]
        mv = moved.get(label, 0)
        if a > 0 and b + mv < a * (1 - drop):
            out.append(f"{label}: enne {a}, nüüd {b}" + (f", teise fondi läks {mv}" if mv else "") + f" (lubatud langus kuni {drop:.0%})")
    return out


def write_gate_note(problems, allowed=False):
    """build/varav_viga.md: töövoo veateate sisu, kui värav ehituse peatas (failil pole muud rolli)."""
    p = os.path.join(HERE, "varav_viga.md")
    if not problems or allowed:
        if os.path.exists(p):
            os.remove(p)
        return
    lines = ["Uued andmed erinevad eelmistest rohkem, kui tavaline muudatus seletab, seega neid ei avaldatud "
             "(avalikul lehel on eelmise kontrolli seis). Tavaliselt tähendab see, et allika kuju muutus ja parser ei leia enam osa andmeid.", ""]
    lines += [f"- {x}" for x in problems]
    lines += ["", "Kui muutus on tegelik (nt akt tunnistati kehtetuks või seadistusest eemaldati sihilikult osa sisu), käivita töövoog "
              "käsitsi: Actions → Andmete kontroll → Run workflow, märgi „Luba andmete kahanemine“. "
              "Kohalikult: `python build/build.py --luba-kahanemine`."]
    with open(p, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def write_rt_note(rt_warn, fatal=False):
    """build/rt_viga.md: töövoo teavitus Riigi Teataja tõrkest (failil pole muud rolli)."""
    p = os.path.join(HERE, "rt_viga.md")
    if not rt_warn:
        if os.path.exists(p):
            os.remove(p)
        return
    if fatal:
        lines = ["Riigi Teataja ei vastanud ja vähemalt ühe akti puhul ei saanud eelmist seisu kasutada, "
                 "seega andmeid ei uuendatud (avaldatud andmed jäävad eelmise kontrolli seisu). "
                 "Selle käivituse jooksul alla laaditud tekst salvestatakse vahemällu ja järgmine käivitus saab seda kasutada.", ""]
    else:
        lines = ["Riigi Teataja ei vastanud osale päringutest. Nende aktide puhul kasutati eelmise ehituse seisu; "
                 "andmed on kehtivad eelmise kontrolli seisuga. Järgmine kontroll proovib uuesti.", ""]
    if _rt["stop"]:
        lines += [f"Päringud peatati: {_rt['stop']}.", ""]
    lines += [f"- {w}" for w in rt_warn]
    with open(p, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def fmt_date(iso):
    if not iso:
        return ""
    y, m, d = iso.split("-")
    return f"{d}.{m}.{y}"


def aktilisa_url(akt_id, fname):
    s = str(akt_id)
    return f"https://www.riigiteataja.ee/aktilisa/{s[0:4]}/{s[4:8]}/{s[8:12]}/{fname}"


# ----------------------------------------------------------------- Toru

def to_date(v):
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    if isinstance(v, str) and v.strip():
        for fmt in ("%d.%m.%Y", "%Y-%m-%d", "%d.%m.%Y %H:%M:%S"):
            try:
                return dt.datetime.strptime(v.strip(), fmt).date()
            except ValueError:
                pass
    return None


def load_toru_rows(toru_dir):
    """Toru read: xlsx-failist (kui olemas) või sellest tehtud väljavõttest.
    Toru toorfaili ei hoita avalikus repos; väljavõte sisaldab ainult koodi,
    nimetust, hinda, kehtivust ja liiki kolme viimase perioodi kohta."""
    xlsxs = sorted(glob.glob(os.path.join(toru_dir, "*.xlsx")))
    extract_path = os.path.join(toru_dir, "toru_valjavote.json")
    if xlsxs:
        best, best_max, best_hist = None, None, None
        for path in xlsxs:
            wb = openpyxl.load_workbook(path, read_only=True)
            hist, mx = {}, None
            for i, r in enumerate(wb["Teenused"].iter_rows(values_only=True)):
                if i == 0 or r[0] is None:
                    continue
                alg, kuni = to_date(r[5]), to_date(r[6])
                if alg and (mx is None or alg > mx):
                    mx = alg
                price = float(r[3]) if isinstance(r[3], (int, float)) else None
                hist.setdefault(str(r[0]).strip(), []).append((alg, kuni, price, (r[2] or "").strip(), r[8] or None))
            if best_max is None or (mx and mx > best_max):
                best, best_max, best_hist = path, mx, hist
        out = {"file": os.path.basename(best), "seisuga": best_max.isoformat() if best_max else None, "rows": {}}
        for code, rows in best_hist.items():
            rows = sorted(rows, key=lambda x: x[0] or dt.date.min)
            if rows[-1][1] is not None and rows[-1][1] < TODAY - dt.timedelta(days=400):
                continue
            out["rows"][code] = [[a.isoformat() if a else None, k.isoformat() if k else None, p, n, h] for a, k, p, n, h in rows[-3:]]
        with open(extract_path, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    if not os.path.exists(extract_path):
        return None, None, {}
    with open(extract_path, encoding="utf-8") as f:
        ex = json.load(f)
    hist = {c: [(to_date(a), to_date(k), p, n, h) for a, k, p, n, h in rows] for c, rows in ex["rows"].items()}
    return ex["file"], ex["seisuga"], hist


def merge_toru(loaded, by_code, items, newer=None, ended=()):
    """newer: pärast Toru seisu jõustunud loetelu redaktsioonide kuupäevad; ended: koodid, mis olid Toru seisu ajal
    loetelus, kuid mida kehtivas enam ei ole. Vana Toru järgi neid kehtivaks ei loeta ja hinnavahe ei ole siis vastuolu."""
    fname, seisuga, hist = loaded
    if not hist:
        return None
    newer = sorted(newer or [])
    added = mism = dropped = 0
    for code, rows in hist.items():
        if code in ended:
            dropped += 1
            continue
        rows.sort(key=lambda x: x[0] or dt.date.min)
        cur = [x for x in rows if x[0] and x[0] <= TODAY and (x[1] is None or x[1] >= TODAY)]
        if not cur:
            continue
        alg, kuni, price, name, hk = cur[-1]
        prev = [x for x in rows if x[0] and x[0] < alg]
        tp = {"p": price, "from": alg.isoformat(), "hk": hk}
        if prev:
            pa, pk, pp, pn, ph = prev[-1]
            if pp is not None and price is not None and pp != price:
                tp["prev"] = [pp, pa.isoformat()]
        it = by_code.get(code)
        if it is None:
            it = {"t": "s", "c": code, "n": name, "p": price, "src": "toru"}
            by_code[code] = it
            items.append(it)
            added += 1
        else:
            if it.get("p") is not None and tp["p"] is not None and abs(it["p"] - tp["p"]) > 0.001:
                if newer:
                    # Hind muutus pärast Toru seisu: Toru hind on eelmine hind. Muutumise päev on teada, kui vahepeal jõustus üks redaktsioon.
                    tp["prev"] = [tp["p"], tp["from"]]
                    tp["from"] = newer[0] if len(newer) == 1 else None
                else:
                    it["tmis"] = True
                    mism += 1
            if it.get("p") is None:
                it["p"] = tp["p"]
        it["tp"] = tp
    out = {"file": fname, "seisuga": seisuga, "ainultToru": added, "hinnaErinevusi": mism}
    if newer:
        out.update(vana=newer[-1], valjas=dropped)
    return out


def merge_lepingu_koodid(cfg, by_code, items):
    """Lepingu kodeerimisjuhendi pearahasisesed koodid, mida loetelus ega Torus (veel) ei ole."""
    for code, x in cfg["koodid"].items():
        if code in by_code:
            continue
        it = {"t": "s", "c": code, "n": x["n"], "p": 0.0, "src": "leping", "url": cfg["allikas"]["u"], "an": cfg["allikas"]["n"],
              "zl": "pearahasisene", "tp": {"p": 0.0, "from": x["alates"], "hk": "PEREARSTIABI"}}
        by_code[code] = it
        items.append(it)


def toru_age(seisuga, chain, ttl_from, by_code, prev, cache):
    """Kas loetelu on Torust uuem: (vahepeal jõustunud redaktsioonide kuupäevad, vahepeal loetelust kadunud koodid).
    Kui redaktsioonide ahelat ei saanud (Riigi Teataja tõrge), võrreldakse eelmise andmefailiga."""
    if not seisuga:
        return [], set()
    today = TODAY.isoformat()
    past = [x for x in chain or [] if x["alates"] and x["alates"] <= today]
    newer = [x["alates"] for x in past if x["alates"] > seisuga] or ([ttl_from] if ttl_from and ttl_from > seisuga else [])
    if not newer:
        return [], set()
    base = [x for x in past if x["alates"] <= seisuga]
    if base:
        pars, _ = walk_act(fetch_xml(base[-1]["id"], cache))
        before = set(muutused.ttl_codes(sys.modules[__name__], pars))
    else:
        before = {x["c"] for x in (prev or {}).get("items") or [] if x["t"] == "s" and x.get("src") == "ttl"}
    return newer, {c for c in before if (by_code.get(c) or {}).get("src") != "ttl"}


def critical_check(data):
    """Põhikoodide, fondide ja SYNLABi koodide kooskõla: read aruande algusesse (tühi = vastuolusid ei ole)."""
    items = data["items"]
    sv = {x["c"]: x for x in items if x["t"] == "s"}
    ns = data["meta"]["sources"]
    out = []
    lost = [x["c"] for x in sv.values() if x.get("f") and x.get("src") != "ttl"]
    if lost:
        out.append(f"Fondi koodid, mida kehtivas loetelus ei ole ({len(lost)}): {', '.join(sorted(lost)[:30])}")
    nop = [x["c"] for x in sv.values() if x.get("f") and x.get("src") == "ttl" and x.get("p") is None]
    if nop:
        out.append(f"Fondi koodid ilma piirhinnata ({len(nop)}): {', '.join(sorted(nop)[:30])}")
    orphan = [(x.get("ab") or x["n"], c) for x in items if x["t"] == "b" for c in x.get("miss") or []]
    if orphan:
        out.append(f"SYNLABi analüüsid, mille TK koodi kehtivas loetelus ega Torus ei ole ({len(orphan)}): "
                   + ", ".join(f"{a} ({c})" for a, c in orphan[:30]))
    t, m = ns.get("ttl") or {}, ns.get("metoodika") or {}
    if t.get("alates") and m.get("alates") and m["alates"] > t["alates"] and m["alates"].endswith("-01-01"):
        out.append(f"Metoodika kehtib alates {fmt_date(m['alates'])}, aga loetelu on veel redaktsioonist {fmt_date(t['alates'])}: "
                   "uus loetelu ei ole Riigi Teatajas avaldatud või ei jõudnud teatmikku.")
    for s in ns.values():
        if s.get("kuni") and s["kuni"] < data["meta"]["date"]:
            out.append(f"{s.get('lyh') or s['nimi']}: kasutusel on redaktsioon {s['id']}, mis kehtis kuni {fmt_date(s['kuni'])}")
    toru = data["meta"].get("toru") or {}
    if toru.get("vana"):
        out.append(f"Toru väljavõte ({toru['file']}) on loetelust vanem: lisa uus Toru fail kausta build/toru. "
                   f"Seni ei näidata kehtivana {toru.get('valjas', 0)} koodi, mis loetelust välja jäid.")
    return out


# ----------------------------------------------------------------- abivahendid

def clean_cell(s):
    s = (s or "").replace("\u00a0", " ")
    s = re.sub(r"([a-zõäöü])-\n([a-zõäöü])", r"\1\2", s)
    s = re.sub(r"\n\s*•", "\n•", s)
    s = re.sub(r"(?<!\n)\n(?!•)", " ", s)
    s = re.sub(r"[ \t]+", " ", s)
    return s.strip()


def parse_abivahendid(xml):
    m = re.search(r'<fail[^>]*failNimi="([^"]*lisa[^"]*\.pdf)"[^>]*>([A-Za-z0-9+/=\s]+)</fail>', xml, re.I)
    if not m:
        return [], [], None
    name = m.group(1)
    pdf = pdfplumber.open(io.BytesIO(base64.b64decode(re.sub(r"\s", "", m.group(2)))))
    header, rows = None, []
    for p in pdf.pages:
        for tb in p.extract_tables():
            for r in tb:
                r = [clean_cell(c) for c in r][:18]
                if header is None and r and "ISO" in r[0]:
                    header = r
                    continue
                if not r or not r[0]:
                    if rows and any(r[1:]):
                        for i, c in enumerate(r):
                            if c and i > 0:
                                rows[-1][i] = (rows[-1][i] + " " + c).strip()
                    continue
                if re.match(r"^\d\d(\.\d\d)*$", r[0]):
                    rows.append(r)
    codes = [r[0] for r in rows]
    by = {r[0]: r for r in rows}

    def parent(c):
        parts = c.split(".")
        for k in range(len(parts) - 1, 0, -1):
            pc = ".".join(parts[:k])
            if pc in by:
                return pc
        return None

    items = []
    has_child = {parent(c) for c in codes if parent(c)}
    for r in rows:
        c = r[0]
        chain, pc = [], parent(c)
        while pc:
            chain.append(pc)
            pc = parent(pc)
        vals, inh = {}, []
        for i in range(2, 18):
            v = r[i]
            if not v:
                for a in chain:
                    if by[a][i]:
                        v = by[a][i]
                        inh.append(i)
                        break
            if v:
                vals[str(i)] = v
        items.append({
            "t": "a",
            "c": c,
            "n": r[1],
            "g": [by[a][1] for a in reversed(chain)],
            "v": vals,
            "inh": inh or None,
            "grp": c in has_child or None,
        })
    cols = header[:18] if header else []
    return items, cols, name


# ----------------------------------------------------------------- aruanne

def ms_vordlus_read(v):
    """Aruande jaotis: meditsiiniseadmete lisa võrdlus andmekogu avaandmetega (msa_avaandmed.py)."""
    if not v:
        return []
    body, n = [], 0
    for e in v["tulemus"]:
        head = f"- Loetelu alates {fmt_date(e['alates'])} ({e['ridu']} rida): "
        notes = list(e.get("erinevused") or [])
        if e.get("tundmatud"):
            notes.insert(0, f"lisas {e['tundmatud'][0]} rida, mille kood on tundmatu kujuga ja jäi lugemata: {', '.join(e['tundmatud'][1])}")
        n += len(notes)
        if e.get("tegemata"):
            body.append(head + f"võrdlus tegemata, {e['tegemata']}.")
        elif not notes:
            body.append(head + "kõik koodid, hinnad, määrad ja rühmakoodid klapivad.")
        body += [head + x for x in notes]
    done = any("erinevused" in e for e in v["tulemus"])
    state = f"tähelepanekuid {n}" if n else ("korras" if done else "tegemata")
    return [f"## Meditsiiniseadmete võrdlus avaandmetega: {state}", *body, f"- Allikas: {v['u']}. Erinevuse korral kehtib Riigi Teataja.", ""]


def make_report(prev, data, missing):
    lines = [f"# Andmete uuendus {fmt_date(data['meta']['date'])}", ""]
    ns = data["meta"]["sources"]
    rtw = data["meta"].get("rtWarn") or []
    if rtw:
        lines.append("## Riigi Teataja ei vastanud: kasutati eelmist seisu")
        lines += [f"- {w}" for w in rtw]
        lines.append("")
    crit = critical_check(data)
    lines.append("## Põhikoodide kontroll: " + (f"tähelepanekuid {len(crit)}" if crit else "korras"))
    lines += [f"- {w}" for w in crit] or ["- Kõik fondide ja SYNLABi koodid on kehtivas loetelus, piirhinnad on olemas."]
    lines.append("")
    lines += ms_vordlus_read(data["meta"].get("msVordlus"))
    lines.append("## Allikad")
    for k, s in ns.items():
        old = prev["meta"]["sources"].get(k, {}).get("id") if prev else None
        mark = "" if old == s["id"] else (" **(uus redaktsioon)**" if old else "")
        fut = ""
        if s["tulevased"]:
            fut = "; " + ", ".join(f'{"kehtetu" if x.get("kehtetu") else "tulevikus jõustub:"} [{x["id"]}]({RT}{x["id"]}) alates {fmt_date(x["alates"])}'
                                   for x in s["tulevased"])
        lines.append(f'- {s["nimi"]}: [{s["id"]}]({s["url"]}) kehtib alates {fmt_date(s["alates"])}{mark}{fut}')
    sm = data["meta"].get("synlab")
    if sm:
        lines.append(f'- SYNLABi hinnakiri: {sm.get("count")} analüüsi, {sm.get("title") or ""}')
    t = data["meta"].get("toru")
    if t:
        lines.append(f'- Toru: {t["file"]} (viimane muudatus {fmt_date(t["seisuga"])}), hinnaerinevusi loeteluga: {t["hinnaErinevusi"]}')
    lines.append("")
    pk = {x["k"] for x in (prev or {}).get("muutused") or []}
    newm = [x for x in data.get("muutused") or [] if x["k"] not in pk]
    if newm:
        lines.append("## Mis muutus: uued kirjed")
        for x in newm:
            parts = []
            k = x.get("kood") or {}
            for lab, key in (("uut koodi", "uus"), ("kadunud koodi", "kadunud"), ("hinnamuutust", "hind")):
                if k.get(key):
                    parts.append(f"{len(k[key])} {lab}")
            if x.get("fondPct"):
                parts.append("fondi protsent: " + ", ".join(f"{k} {v[0]}% → {v[1]}%" for k, v in x["fondPct"].items()))
            if x.get("fond"):
                parts.append(f'{len(x["fond"])} fondimuutust')
            if x.get("abiv"):
                parts.append(f'{sum(len(v) for v in x["abiv"].values())} abivahendi muutust')
            if x.get("ms"):
                parts.append(f'{sum(len(v) for v in x["ms"].values())} meditsiiniseadme toote muutust')
            if x.get("pars"):
                parts.append(f'{len(x["pars"])} sätet')
            if x.get("lisad"):
                parts.append(f'{len(x["lisad"])} lisa')
            lines.append(f'- {x["lyh"]} {"jõustub" if x.get("tul") else "jõustus"} {fmt_date(x["alates"])}: {", ".join(parts) or "sisulist muutust ei leitud"}')
        lines.append("")
    if prev:
        po = {x["c"]: x for x in prev["items"] if x["t"] == "s"}
        no = {x["c"]: x for x in data["items"] if x["t"] == "s"}
        ch = [(c, po[c].get("p"), no[c].get("p"), no[c]["n"]) for c in no if c in po and po[c].get("p") != no[c].get("p")]
        add = [c for c in no if c not in po]
        rem = [c for c in po if c not in no]
        fch = [(c, po[c].get("f"), no[c].get("f")) for c in no if c in po and po[c].get("f") != no[c].get("f")]
        lines.append(f"## Teenused: {len(ch)} hinnamuutust, {len(add)} uut, {len(rem)} eemaldatud, {len(fch)} fondimuutust")
        for c, a, b, n in ch[:60]:
            lines.append(f"- {c} {n}: {a} → {b}")
        if len(ch) > 60:
            lines.append(f"- … ja veel {len(ch) - 60}")
        for c in add[:40]:
            lines.append(f"- uus: {c} {no[c]['n']}")
        for c in rem[:40]:
            lines.append(f"- eemaldatud: {c} {po[c]['n']}")
        for c, a, b in fch[:40]:
            lines.append(f"- fond {c} {no[c]['n']}: {a} → {b}")
        pa = {x["c"]: x for x in prev["items"] if x["t"] == "a"}
        na = {x["c"]: x for x in data["items"] if x["t"] == "a"}
        ach = [c for c in na if c in pa and pa[c]["v"] != na[c]["v"]]
        lines.append(f"## Abivahendid: {len(ach)} muudetud, {len(set(na) - set(pa))} uut, {len(set(pa) - set(na))} eemaldatud")
        lines.append("")
    kn = data["meta"].get("ksNotes") or {}
    tkd = (data["meta"].get("tk") or {}).get("docs", [])
    newest = max([d["aasta"] for d in tkd if d["k"] in ("ind", "juhis")] or [0])
    unknown = [q["title"] for q in data["items"] if q["t"] == "q" and q.get("known") is False]
    if newest and kn.get("aasta") and newest > kn["aasta"]:
        lines.append(f"## NB: Tervisekassa on avaldanud kvaliteedisüsteemi {newest}. aasta juhendid")
        lines.append(f"Märkused failis build/ks_notes.json põhinevad {kn['aasta']}. aasta juhenditel; vaata need üle.")
        lines.append("")
    sv = [x for x in data["items"] if x["t"] == "v"]
    if sv:
        pv = {x["k"]: x for x in (prev or {}).get("items", []) if x["t"] == "v"}
        lines.append("## Vähi sõeluuringud (terviseportaal)")
        for x in sv:
            if x.get("sy"):
                old = pv.get(x["k"])
                mark = " **(muutus)**" if old and (old.get("aasta"), old.get("sy")) != (x.get("aasta"), x.get("sy")) else ""
                lines.append(f'- {x["n"]} {x.get("aasta")}: {x["vanus"][0]}–{x["vanus"][1]} a, iga {x.get("int")} a; sünniaastad {", ".join(map(str, x["sy"]))}{mark}')
            elif x.get("juhend"):
                old = pv.get(x["k"]) or {}
                mark = " **(uus juhend)**" if old.get("juhend") and old.get("juhend") != x["juhend"] else ""
                lines.append(f'- {x["n"]}: [tegevusjuhend]({x["juhend"]}){mark}')
        for w in (data["meta"].get("soel") or {}).get("warn", []):
            lines.append(f"- NB: {w}")
        lines.append("")
    tm = data["meta"].get("teemad") or {}
    jw = data["meta"].get("jalgimine") or {}
    pj = ((prev or {}).get("meta") or {}).get("jalgimine") or {}
    hu = data["meta"].get("huvitised") or {}
    tlines = [f"- NB: {w}" for w in tm.get("warn", [])]
    for k, v in jw.items():
        o = pj.get(k)
        name = tm.get("allikad", {}).get(k, k)
        if not v.get("ok") and (v.get("vigu") or 0) >= 2:
            tlines.append(f"- Allikas pole juba mitu kontrolli kättesaadav: {name} ({v.get('viga', '')})")
        elif o and v.get("ok") and o.get("ok") and (o.get("uuendatud"), o.get("sha")) != (v.get("uuendatud"), v.get("sha")):
            tlines.append(f"- Allikas muutus: {name} (uuendatud {v.get('uuendatud') or 'PDF sisu'}); vaata teemakaart üle (build/teemad.json)")
    kk = [tm.get("allikad", {}).get(k, k) for k, v in jw.items() if v.get("kontrollimata")]
    if kk:
        tlines.append(f"- Kontrollimata {len(kk)} allikat (sait vastas „liiga palju päringuid“; järgmisel korral proovitakse kauem proovimata allikaid esimesena): "
                      + "; ".join(kk))
    po = ((prev or {}).get("meta") or {}).get("huvitised") or {}
    if po and po.get("rows") != hu.get("rows"):
        tlines.append("- Tervisekassa hüvitiste võrdlustabel muutus")
    if po and po.get("ylempiir") != hu.get("ylempiir"):
        tlines.append(f"- Hüvitise päevane ülempiir: {hu.get('ylempiir')}")
    lines.append("## Igapäevatöö teemakaardid")
    lines.extend(tlines or ["- Kõik teemakaartide tekstikontrollid läbitud."])
    lines.append("")
    rj = data["meta"].get("rj") or {}
    gi = [x for x in data["items"] if x["t"] == "g"]
    if gi or rj.get("warn") or rj.get("notes"):
        lines.append("## Ravijuhendid (ravijuhend.ee)")
        lines.append(f'- {sum(1 for x in gi if x.get("liik") == "ravijuhend")} ravijuhendit, {sum(1 for x in gi if x.get("liik") == "käsitlusjuhend")} käsitlusjuhendit, '
                     f'{sum(1 for x in gi if x.get("ext"))} muud juhendit (väljaspool ravijuhend.ee), '
                     f'{sum(len(x.get("pv", [])) for x in gi)} lisa eelvaadet')
        lines.extend(f"- {n}" for n in rj.get("notes", []))
        lines.extend(f"- NB: {w}" for w in rj.get("warn", []))
        lines.append("")
    rta = data["meta"].get("rta") or {}
    if rta:
        lines.append("## Raviarvete reeglid (Tervisekassa)")
        n_codes = sum(1 for x in data["items"] if x["t"] == "s" and x.get("ra"))
        if rta.get("kontrollimata"):
            lines.append(f'- Faili ei saanud kätte, kasutati eelmist seisu ({rta.get("fail") or "fail teadmata"}); reeglid on seadistusest.')
        else:
            pf = ((prev or {}).get("meta") or {}).get("rta") or {}
            mark = " **(uus fail)**" if pf.get("fail") and pf.get("fail") != rta.get("fail") else ""
            lines.append(f'- [{rta.get("fail")}]({rta.get("u")}){mark}: {rta.get("count")} reeglit, teatmikus {rta.get("pa")} reeglit {n_codes} koodi juures.')
        lines.extend(f"- {n}" for n in rta.get("notes", []))
        lines.extend(f"- NB: {w}" for w in rta.get("warn", []))
        lines.append("")
    if data["meta"].get("msUnmapped"):
        lines.append("## Meditsiiniseadme rühmad, millel puudub 9MS kood")
        lines.append(", ".join(data["meta"]["msUnmapped"]) + " (lisa kood faili build/ms_ryhmakoodid.json)")
        lines.append("")
    if unknown:
        lines.append("## Uued kvaliteedisüsteemi jaotised metoodika § 8-s (märkused puuduvad)")
        lines.append(", ".join(unknown))
        lines.append("")
    if prev:
        pq = {q["k"]: q for q in prev["items"] if q["t"] == "q"}
        for q in data["items"]:
            if q["t"] == "q" and q["k"] in pq and pq[q["k"]].get("rows") != q.get("rows"):
                lines.append(f"- Kvaliteedisüsteem muutus: {q['n']}")
        pdocs = {d["u"] for d in ((prev["meta"].get("tk") or {}).get("docs", []))}
        for d in tkd:
            if pdocs and d["u"] not in pdocs:
                lines.append(f"- Tervisekassa uus dokument: [{d['n']} {d['aasta']}]({d['u']})")
    if missing:
        lines.append("## Sünonüümide sihid, mida ei leitud")
        lines.append(", ".join(missing))
    c = data["meta"]["counts"]
    lines.append("")
    lines.append(f"Kokku: {c['s']} teenust, {c.get('m', 0)} meditsiiniseadmete rühma, {c.get('b', 0)} SYNLABi analüüsi, {c['a']} abivahendit, {c['l']} sätet, {c['f']} fondi, {c.get('q', 0)} kvaliteedisüsteemi jaotist, {c.get('v', 0)} sõeluuringut, {c.get('j', 0)} teemakaarti, {c.get('g', 0)} ravijuhendit, {c['k']} linki.")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="ehita ka siis, kui allikad ei ole muutunud")
    ap.add_argument("--luba-kahanemine", action="store_true", default=os.environ.get("LUBA_KAHANEMINE") in ("1", "true"),
                    help="avalda andmed ka siis, kui neid on eelmisest märgatavalt vähem (avaldamise värav)")
    build(ap.parse_args())
