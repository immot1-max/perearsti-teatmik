"""Metoodika lisad: teenuste standardkulu komponendid (lisa „Teenuste standardkulu
komponendid“) ja e-konsultatsiooni saatekirja nõuete lisad erialade kaupa.

Lisa PDF-id on metoodika XML-is base64-na. Parsimine on aeglane (standardkulu lisa
on üle 300 lehekülje), seega tulemus hoitakse vahemälus redaktsiooni ID järgi.
"""
import base64
import io
import json
import os
import re

import pdfplumber

VERSION = 4

# Standardkulu tabeli veergude vasakud piirid (pt). Lisa kuju on muutunud, veerud valitakse päise järgi:
# kuni 31.12.2026: teenuse kood 20, ressursi kood 78, nimi 153, keskmine maht 267, ühiku maksumus 337, mõõtühik 396, optimaalne maht 466;
# alates 01.01.2027 (määrus nr 53, 09.12.2026): kood 20, ressursi kood 82, nimi 163, kogus (parem serv 356), ühiku hind (420),
# teenuse maksumus ehk kogus korda hind (495), mõõtühik 498.
COLS_2026 = [("c", 0), ("r", 75), ("n", 150), ("m", 265), ("p", 335), ("u", 395), ("o", 460)]
COLS_2027 = [("c", 0), ("r", 78), ("n", 158), ("m", 283), ("p", 357), ("t", 421), ("u", 496.5)]
NUM = re.compile(r"^\d[\d ]*,\d+$")


def _right_chain(chars):
    """Numbri märgid veeru paremast servast vasakule: iga järgmine märk lõpeb seal, kus eelmine algab.
    Vaja siis, kui pika nime lõpp on trükitud numbri peale (nt nime lõpunumber 2 ja kogus 1,00 → „1,020“)."""
    rest = sorted(chars, key=lambda c: c["x1"], reverse=True)
    out = rest[:1]
    for ch in rest[1:]:
        if abs(ch["x1"] - out[-1]["x0"]) <= 0.3:
            out.append(ch)
    return out[::-1]


def kulu_cols(first_page_text):
    """Tabeli kuju esimese lehe päise järgi. Tundmatu päise korral None: valede veergudega lugemine
    annaks vaikselt valed kogused, seega jäetakse andmed pigem lugemata ja teade läheb aruandesse."""
    t = " ".join(first_page_text.split())
    if "Ressursi kogus" in t and "Teenuse maksumus" in t:
        return COLS_2027
    if re.search(r"keskmine maht\s+maksumus", t) and "optimaalne maht" in t:
        return COLS_2026
    return None


def _col(x0, spec):
    k = spec[0][0]
    for name, left in spec:
        if x0 >= left - 0.5:
            k = name
    return k


def _join(chars):
    """Märgid sõnadeks: tühik, kui kahe märgi vahel on vahe."""
    out, prev = "", None
    for ch in sorted(chars, key=lambda c: c["x0"]):
        if prev is not None and ch["x0"] - prev["x1"] > 1.0:
            out += " "
        out += ch["text"]
        prev = ch
    return out.strip()


def parse_kulu_pdf(pdf, spec=COLS_2026):
    """Tagastab (read, vigased): read = [kood, ressursi kood, nimi, maht, ühikuhind, mõõtühik, maksumus].
    Maksumus on ainult uuel kujul (muidu None). Seal kontrollitakse, et kogus korda hind annaks ümardamise
    täpsusega maksumuse; kui ei anna, on rida valesti loetud."""
    rows, bad = [], []
    nums = [k for k, _ in spec if k in ("m", "p", "t")]
    for page in pdf.pages:
        lines = {}
        for ch in page.chars:
            if not ch["text"].strip():
                continue
            lines.setdefault(round(ch["top"]), []).append(ch)
        # read, mille top erineb 1 pt võrra, liidetakse
        keys = sorted(lines)
        merged = []
        for k in keys:
            if merged and k - merged[-1][0] <= 1:
                merged[-1][1].extend(lines[k])
            else:
                merged.append([k, list(lines[k])])
        for _, chars in merged:
            cols = {k: [] for k, _ in spec}
            for ch in chars:
                k = _col(ch["x0"], spec)
                # Pikk nimi valgub üle mahu ja hinna veergu: sealsed tähed kuuluvad nimele.
                if k in nums and not re.match(r"[\d,]", ch["text"]):
                    k = "n"
                cols[k].append(ch)
            # Mahu ja hinna veerus on väärtus parempoolseim arv; muud numbrid on nime osa (nt „70–150 TÜ“).
            for k in nums:
                toks, cur, prev = [], [], None
                for ch in sorted(cols[k], key=lambda c: c["x0"]):
                    if prev is not None and ch["x0"] - prev["x1"] > 1.0:
                        toks.append(cur)
                        cur = []
                    cur.append(ch)
                    prev = ch
                if cur:
                    toks.append(cur)
                val = next((t for t in reversed(toks) if NUM.match("".join(c["text"] for c in t))), None)
                for t in toks:
                    if t is not val:
                        cols["n"].extend(t)
                cols[k] = val or []
            vals = {k: _join(v) for k, v in cols.items()}
            code, res = vals["c"], vals["r"]
            if not re.fullmatch(r"[0-9A-Z]{3,8}", code or "") or not res or not re.match(r"^[A-Za-z]", res):
                continue
            m, p = vals["m"].replace(" ", ""), vals["p"].replace(" ", "")
            if not (NUM.match(m) and NUM.match(p)):
                bad.append([code, res, vals["n"], vals["m"], vals["p"]])
                continue
            mv, pv, tv = float(m.replace(",", ".")), float(p.replace(",", ".")), None
            if "t" in nums:
                t = vals["t"].replace(" ", "")
                tv = float(t.replace(",", ".")) if NUM.match(t) else None

                def fits(q):
                    # Kogus, hind ja maksumus on PDF-is ümardatud kahe kohani.
                    return tv is not None and abs(q * pv - tv) <= 0.005 * (q + pv) + 0.011

                if not fits(mv):
                    alt = "".join(c["text"] for c in _right_chain(cols["m"]))
                    if NUM.match(alt) and fits(float(alt.replace(",", "."))):
                        mv = float(alt.replace(",", "."))
                if not fits(mv):
                    bad.append([code, res, vals["n"], vals["m"], vals["p"] + " / " + vals["t"]])
                    continue
            rows.append([code, res, vals["n"], mv, pv, vals["u"], tv])
    return rows, bad


def ekons_info(title):
    """E-konsultatsiooni lisa pealkirjast: (kellele, saatja, märkus)."""
    t = " ".join(title.split())
    if not re.search(r"E-?\s?konsultatsiooni saatekirja|E-saatekirja", t, re.I):
        return None
    who = re.search(r"nõuded\s+(\S+(?:\s\S+)?)\s+poolt", t)
    m = re.search(r"suunamisel\s+(.+?)\s+e-\s?konsult", t)
    if not m:
        return None
    to = m.group(1).replace("pea-ja", "pea- ja")
    sender = (who.group(1) if who else "").lower()
    sender = {"perearsti": "perearst", "arsti": "arst", "eriõe": "eriõde", "hambaarsti": "hambaarst"}.get(sender, sender)
    if to == "erialadevahelisele":
        return ("Erialadevaheline (eriarstilt eriarstile)", "eriarst", "")
    note = ""
    if re.search(r"lapse kuni 15", t):
        note = "laps kuni 15 a (k.a)"
    elif re.search(r"täiskasvanud \(alates 16", t):
        note = "täiskasvanu alates 16 a"
    return (to[0].upper() + to[1:] + " e-konsultatsioon", sender, note)


def ekons_parts(text):
    """Eralda lisa suunamistingimused ja saatekirja punktid, mitte eriarsti vastuse nõuded.

    Säilita alamtingimused koos ülemise punktiga. Tundmatu struktuuri puhul
    jääb kasutajale PDF ning väljavõtet ei esitata täieliku loendina.
    """
    s = " ".join(text.replace("\u00ad", "").replace("\uf0b7", "•").split())
    if "(cid:" in s or "\ufffd" in s:
        return None
    # Töötervishoius on tingimuste jaotisi kolm. Ortodontia B käsitleb
    # suunamist, seega ei tohi B-d automaatselt nimetada välistusteks.
    titles = list(re.finditer(r"\b([A-D])\.\s*(?=Patsien|Täiskasvan|Alla |E-konsult|Töötervishoiu|Määruse)", s, re.I))
    if "".join(m[1].upper() for m in titles) not in ("ABC", "ABCD"):
        return None
    if not s[titles[-1].end():].lower().startswith("määruse"):
        return None
    sections = [s[a.start():b.start()].strip() for a, b in zip(titles, titles[1:])]
    content = s[titles[-1].end():]
    start = re.search(r"\b1\.\s*Saatekirjal(?:e)?\s+[^:]{1,140}:", content, re.I)
    end = re.search(r"\b[23]\.\s*E-\s*konsultatsiooni vastuse", content, re.I)
    if not start or not end or start.end() >= end.start():
        return None
    req = content[start.end():end.start()].strip()
    if not re.search(r"\b(?:1\.1[. ]|1\))", req):
        return None
    # Fotode nõuded võivad olla eraldi punktis 2. Ära tükelda
    # tingimuslikke alaloendeid (nt 1.1.1) ega nummerda neid ümber.
    pattern = r"(?<!\S)(?=\d+\)\s*)" if req.startswith("1)") else r"(?<!\S)(?=1\.\d+(?:\.(?!\d)|\s)|2\.\s*Saatekirjale)"
    fields = [part.strip() for part in re.split(pattern, req) if part.strip()]
    return {"conditions": sections, "fields": fields}


def lisad_info(xml, met_id, cache_dir, aktilisa_url):
    p = os.path.join(cache_dir, f"metlisad_{met_id}_v{VERSION}.json") if cache_dir else None
    if p and os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    lisad, kulu, ekons, warn = [], None, [], []
    checklists = {}
    for name, b64 in re.findall(r'<fail[^>]*failNimi="([^"]+\.pdf)"[^>]*>([A-Za-z0-9+/=\s]+)</fail>', xml, re.I):
        mnr = re.search(r"lisa[_\s-]*(\d+)", name, re.I)
        nr = int(mnr.group(1)) if mnr else None
        try:
            pdf = pdfplumber.open(io.BytesIO(base64.b64decode(re.sub(r"\s", "", b64))))
            first = pdf.pages[0].extract_text() or ""
        except Exception as e:  # noqa: BLE001
            warn.append(f"Metoodika {name}: PDF-i ei saanud lugeda ({e})")
            continue
        flat = " ".join(first.split())
        son = re.search(r"\(([^()]*?määruse nr \d+ sõnastuses)\)", flat)
        url = aktilisa_url(met_id, name)
        lisad.append({"nr": nr, "f": name, "u": url, "son": son.group(1) if son else None})
        if re.search(r"Teenuste standardkulu komponendid", flat):
            spec = kulu_cols(first)
            if not spec:
                warn.append(f"Standardkulu lisa {nr}: tabeli päis on muutunud, andmeid ei loetud (build/met_lisad.py, kulu_cols).")
                continue
            rows, bad = parse_kulu_pdf(pdf, spec)
            res, codes = {}, {}
            for code, rc, rn, m, pr, unit, total in rows:
                if rc not in res:
                    res[rc] = [rn, unit]
                codes.setdefault(code, []).append([rc, m, pr] if total is None else [rc, m, pr, total])
            badc = sorted({b[0] for b in bad})
            kulu = {"lisa": nr, "u": url, "son": son.group(1) if son else None, "res": res, "c": codes, "vigased": badc}
            if bad:
                warn.append(f"Standardkulu lisa: {len(bad)} rida ei õnnestunud lugeda (koodid {', '.join(badc[:15])}{'…' if len(badc) > 15 else ''}).")
            print(f"[kulu] {len(rows)} rida, {len(codes)} teenust, {len(bad)} vigast", flush=True)
        else:
            info = ekons_info(flat[:900])
            if info:
                ekons.append([info[0], info[1], info[2], nr, url])
                try:
                    parts = ekons_parts("\n".join([first] + [page.extract_text() or "" for page in pdf.pages[1:]]))
                except Exception:  # üks loetamatu lisa ei tohi kaotada teiste erialade viiteid
                    parts = None
                if parts:
                    checklists[url] = parts
                else:
                    warn.append(f"E-konsultatsiooni lisa {nr} ({info[0]}) vajab käsitsi kontrolli. Väljavõte jäeti ära.")
    out = {"lisad": lisad, "kulu": kulu, "checklists": checklists, "ekons": sorted(ekons, key=lambda x: x[0].lower()), "warn": warn}
    if p:
        os.makedirs(cache_dir, exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False)
    return out
