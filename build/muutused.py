"""„Mis muutus“: kahe järjestikuse redaktsiooni vahe.

Iga jälgitava akti kohta võrreldakse viimase aasta jooksul jõustunud ja juba avaldatud
tulevasi redaktsioone eelmisega. Tulemus on loetelu kirjetest, mille rakendus näitab
vaates „Mis muutus“. Redaktsiooni ID on muutumatu, seega korra arvutatud kirje võetakse
järgmisel ehitusel eelmisest andmefailist üle (kui VERSION pole muutunud).

Võrreldakse:
- tervishoiuteenuste loetelu: koodid (uued, kadunud, hinna- ja nimemuutused), sätete tekst ja koodide tingimused;
- metoodika: fondide koodid (lisandunud, välja jäänud) ning sätete tekst;
- abivahendite ja meditsiiniseadmete loetelu: lisa read;
- muud aktid: jälgitavate paragrahvide tekst;
- kõigil aktidel: lisad (uus, kehtetu, sisu muutunud).
"""
import difflib
import hashlib
import re

VERSION = 3  # 28.12.2026: pikast sättest jäetakse välja muutumata osa, mitte teksti lõpp
# Allika põhine versioon: kui mõne akti võrdlusloogika või jälgitavate sätete loetelu muutub, arvutatakse ainult selle kirjed uuesti.
# ttks, tis ja dokkord: 29.10.2026 lisandusid jälgitavad sätted (dokumenteerimise ja elulõpu tahteavalduse kaart).
# ttl: 31.12.2026 mitme koodi ühised lahtrid, tingimuste veerg ja tagasiulatuv rakendamine.
# meditsiiniseadmed: 28.12.2026 loetakse ka 8-kohalised tootekoodid ja tooteid võrreldakse rühma kaupa.
SRC_VERSION = {"metoodika": 4, "ttks": 5, "tis": 5, "dokkord": 4, "meditsiiniseadmed": 4, "ttl": 4}


def version(src):
    return SRC_VERSION.get(src, VERSION)


MAX_PARS = 40       # muutunud paragrahve ühe kirje kohta
MAX_LO = 6          # muutunud lõikeid paragrahvi kohta
TXT = 700           # kuni selle pikkusega lõige näidatakse tervikuna
MAX_TXT = 6000      # pikima näidatava lõike pikkus pärast muutumata osa väljajätmist
KONTEKST = 14       # mitu muutumata sõna jääb kummalegi poole muutust
UNSUP = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789")


def norm(s):
    return re.sub(r"\s+", " ", (s or "").replace("\u00a0", " ")).strip()


def cut(s):
    if s is None or len(s) <= MAX_TXT:
        return s
    return s[:MAX_TXT].rsplit(" ", 1)[0] + " … (tekst jätkub Riigi Teatajas)"


def _skip(words, head, tail):
    """Pikk muutumata lõik: algusest head ja lõpust tail sõna, vahele „…“ ja selle punkti number, kuhu lõpuosa kuulub."""
    if len(words) <= head + tail + 6:
        return words
    end = words[len(words) - tail:] if tail else []
    mid = words[head:len(words) - tail]
    mark = next((w for w in reversed(mid) if re.fullmatch(r"\d+[⁰¹²³⁴⁵⁶⁷⁸⁹]*\)", w)), None) if end else None
    return words[:head] + ["…"] + ([mark, "…"] if mark else []) + end


def shorten(a, b):
    """Lõike tekst enne ja pärast. Pikast tekstist jäetakse välja lõigud, mis ei muutunud (mõlemast ühed ja samad),
    nii et iga muutus on näha. Uus või kehtetu lõige näidatakse tervikuna."""
    if not a or not b or max(len(a), len(b)) <= TXT:
        return cut(a), cut(b)
    wa, wb = a.split(), b.split()
    oa, ob = [], []
    ops = difflib.SequenceMatcher(None, wa, wb, autojunk=False).get_opcodes()
    for i, (op, a1, a2, b1, b2) in enumerate(ops):
        if op == "equal":
            same = _skip(wa[a1:a2], KONTEKST, 0 if i == len(ops) - 1 else KONTEKST)
            oa += same
            ob += same
        else:
            oa += wa[a1:a2]
            ob += wb[b1:b2]
    return cut(" ".join(oa)), cut(" ".join(ob))


def pair_first(la, lb):
    """Nummerdamata ainus lõige, mis sai uues tekstis numbri (1) (või vastupidi), on sama lõige."""
    if "-" in la and "-" not in lb and "(1)" in lb and "(1)" not in la:
        la = {("(1)" if k == "-" else k): v for k, v in la.items()}
    elif "-" in lb and "-" not in la and "(1)" in la and "(1)" not in lb:
        lb = {("(1)" if k == "-" else k): v for k, v in lb.items()}
    return la, lb


def par_key(nr):
    m = re.match(r"§\s*(\d+)(\S*)", nr or "")
    if not m:
        return (10 ** 6, nr or "")
    sup = m.group(2).translate(UNSUP)
    return (int(m.group(1)), int(sup) if sup.isdigit() else 0, nr)


def par_texts(pars, want=None, tables=False):
    """{paragrahv: {"n": pealkiri, "a": ankur, "lo": {lõige: tekst}}}"""
    out = {}
    for p in pars:
        if want and p["nr"] not in want:
            continue
        los = {}
        for lo in p["loiked"]:
            parts = []
            for b in lo["blocks"]:
                if b["t"] == "p":
                    parts.append(b["s"])
                elif tables:
                    parts.append(" | ".join(" / ".join(r) for r in b["rows"]))
            for pt in lo["punktid"]:
                parts.append(pt["nr"] + " " + " ".join(b.get("s", "") for b in pt["blocks"] if b["t"] == "p"))
                if tables:
                    parts += [" | ".join(" / ".join(r) for r in b["rows"]) for b in pt["blocks"] if b["t"] == "tbl"]
            t = norm(re.sub(r"\[RT[^\]]*\]|\./dyn=\d+&id=\d+|\./\.\./vaheleht\.html", "", norm(" ".join(parts))))
            if t:
                los[lo["nr"] or "-"] = t
        if los:
            out[p["nr"]] = {"n": p["pealkiri"], "a": p["id"], "lo": los}
    return out


def diff_pars(a, b, url_new, url_old):
    out = []
    for nr in sorted(set(a) | set(b), key=par_key):
        pa, pb = a.get(nr), b.get(nr)
        if pa and pb and pa["lo"] == pb["lo"]:
            continue
        la, lb = pair_first((pa or {}).get("lo", {}), (pb or {}).get("lo", {}))
        keys = list(dict.fromkeys(list(lb) + list(la)))
        los = [[("" if k == "-" else k), *shorten(la.get(k), lb.get(k))] for k in keys if la.get(k) != lb.get(k)]
        e = {"par": nr, "n": (pb or pa)["n"], "u": (url_new + "#" + pb["a"]) if pb else (url_old + "#" + pa["a"]),
             "lo": los[:MAX_LO]}
        if len(los) > MAX_LO:
            e["veel"] = len(los) - MAX_LO
        if pa is None:
            e["uus"] = True
        if pb is None:
            e["kehtetu"] = True
        out.append(e)
    return out


def lisa_key(name):
    m = re.search(r"lisa[_\s-]*(\d+)", name, re.I)
    return f"Lisa {int(m.group(1))}" if m else name


def lisa_hashes(xml):
    out = {}
    for name, b64 in re.findall(r'<fail[^>]*failNimi="([^"]+)"[^>]*>([A-Za-z0-9+/=\s]*)</fail>', xml):
        out[lisa_key(name)] = (name, hashlib.sha1(re.sub(r"\s", "", b64).encode()).hexdigest()[:12])
    return out


def diff_lisad(xa, xb, B, id_b, id_a):
    ha, hb = lisa_hashes(xa), lisa_hashes(xb)
    out = []
    for k in sorted(set(ha) | set(hb), key=lambda s: (0, int(s.split()[1])) if re.fullmatch(r"Lisa \d+", s) else (1, s)):
        a, b = ha.get(k), hb.get(k)
        if a and b and a[1] == b[1]:
            continue
        if b:
            out.append([k, "uus" if not a else "muudetud", B.aktilisa_url(id_b, b[0])])
        else:
            out.append([k, "kehtetu", B.aktilisa_url(id_a, a[0])])
    return out


# ----------------------------------------------------------------- aktipõhised hetkeseisud

def ttl_codes(B, pars):
    out = {}
    for par in pars:
        for lo in par["loiked"]:
            for b in lo["blocks"]:
                if b["t"] != "tbl":
                    continue
                for e in B.table_entries(b["rows"]):
                    for c in e["codes"]:
                        if c not in out:
                            pr = list(e["prices"].values())
                            out[c] = [e["name"], pr[0] if pr else None]
    return out


def ttl_tingimused(B, pars):
    """{paragrahv: {"(lõige) koodid": tingimuste lahtri tekst}}; enne 03.01.2027 oli tingimuste veerg ainult mõnel tabelil."""
    out = {}
    for par in pars:
        for lo in par["loiked"]:
            cells = {}
            for b in lo["blocks"]:
                for e in B.table_entries(b["rows"]) if b["t"] == "tbl" else []:
                    if e["cond"]:
                        cells.setdefault(e["cond"], []).extend(e["codes"])
            for txt, codes in cells.items():
                for c in codes:
                    out.setdefault(par["nr"], {})[f'{lo["nr"]} {c}'.strip()] = norm(txt)
    return out


KUUD = ["jaanuarist", "veebruarist", "märtsist", "aprillist", "maist", "juunist", "juulist", "augustist", "septembrist", "oktoobrist", "novembrist", "detsembrist"]


def tagasiulatuv(texts):
    """Kuupäev, millest alates määrust tervikuna tagasiulatuvalt rakendatakse, või None."""
    for p in texts.values():
        for t in p["lo"].values():
            m = re.search(r"^Määrust rakendatakse tagasiulatuvalt alates (\d{1,2})\. (\w+) (\d{4})", t)
            if m and m.group(2) in KUUD:
                return f"{m.group(3)}-{KUUD.index(m.group(2)) + 1:02d}-{int(m.group(1)):02d}"
    return None


def met_funds(B, pars):
    """Fondid rolli järgi: suurema protsendiga fond on uuringufond, väiksemaga teraapiafond,
    raviarvega lisaks tasutav on tegevusfond. Tagastab ({roll: {kood: nimi}}, {roll: protsent}).
    Protsent võib redaktsiooniti muutuda (nt 39% → 37%), roll jääb samaks."""
    funds, pcts = {}, {}
    for par in pars:
        if not par["ptk"].startswith("2."):
            continue
        for lo in par["loiked"]:
            txt = B.loige_text(lo)
            tbls = [b for b in lo["blocks"] if b["t"] == "tbl"]
            if not tbls:
                continue
            mp = re.search(r"kuni (\d+)\s*% perearsti nimistule pearahadeks arvestatud summast", txt)
            if mp:
                key = f"pct{mp.group(1)}"
            elif "raviarve" in txt and "täiendavalt" in txt:
                key = "lisaks"
            else:
                continue
            s = funds.setdefault(key, {})
            for b in tbls:
                for e in B.table_entries(b["rows"]):
                    for c in e["codes"]:
                        s.setdefault(c, e["name"])
    pk = sorted((int(k[3:]) for k in funds if k.startswith("pct")), reverse=True)
    roles = {}
    for i, v in enumerate(pk):
        role = "uuring" if i == 0 else "teraapia" if i == 1 else f"pct{v}"
        roles[role] = funds[f"pct{v}"]
        pcts[role] = v
    if "lisaks" in funds:
        roles["lisaks"] = funds["lisaks"]
    return roles, pcts


def ms_products(B, xml):
    """{kood: {"n": nimi, "g": {rühm: [Tervisekassa piirhind, määr]}}}; üks toode võib olla mitmes rühmas eri määraga."""
    out = {}
    for g, _sub, c, n, _pakend, tk, pct in B.ms_lisa_read(xml)[1]:
        out.setdefault(c, {"n": n, "g": {}})["g"][g] = [tk, pct]
    return out


def ms_renamed(ma, mb):
    """{vana rühm: uus nimetus}: kadunud rühm, mille toodetest vähemalt pool on ühes ja samas uues rühmas."""
    ga, gb = {}, {}
    for src, out in ((ma, ga), (mb, gb)):
        for c, x in src.items():
            for g in x["g"]:
                out.setdefault(g, set()).add(c)
    ren = {}
    for g in ga:
        if g in gb:
            continue
        best = max((h for h in gb if h not in ga), key=lambda h: len(ga[g] & gb[h]), default=None)
        if best and 2 * len(ga[g] & gb[best]) >= len(ga[g]):
            ren[g] = best
    return ren


def diff_ms(ma, mb):
    ren = ms_renamed(ma, mb)
    ms = {"uus": [[c, x["n"], " + ".join(x["g"])] for c, x in mb.items() if c not in ma],
          "kadunud": [[c, x["n"], " + ".join(x["g"])] for c, x in ma.items() if c not in mb],
          "hind": [], "pct": [], "ryhm": []}
    for c, x in mb.items():
        if c not in ma:
            continue
        old, new = {ren.get(g, g): v for g, v in ma[c]["g"].items()}, x["g"]
        pairs = [(old[g], new[g]) for g in new if g in old]
        if not pairs and len(old) == len(new) == 1:  # toode läks ühest rühmast teise
            pairs = [(*old.values(), *new.values())]
        for i, k in ((0, "hind"), (1, "pct")):
            for v in dict.fromkeys((a[i], b[i]) for a, b in pairs if a[i] != b[i]):
                ms[k].append([c, x["n"], *v])
        if set(old) != set(new):
            ms["ryhm"].append([c, x["n"], [[g, v[1]] for g, v in old.items()], [[g, v[1]] for g, v in new.items()]])
    return ms


# ----------------------------------------------------------------- ühe paari vahe

def diff_pair(B, key, cfg, a, b, xa, xb):
    """a, b: {"id", "alates"}; xa, xb: XML. Tagastab kirje või None, kui sisulist muutust ei leitud."""
    url_a, url_b = B.RT + a["id"], B.RT + b["id"]
    pa, _ = B.walk_act(xa)
    pb, _ = B.walk_act(xb)
    e = {"v": version(key), "k": f'{key}:{a["id"]}:{b["id"]}', "src": key, "id": b["id"], "eid": a["id"],
         "alates": b["alates"], "ealates": a["alates"], "u": url_b, "eu": url_a}
    if key == "ttl":
        ca, cb = ttl_codes(B, pa), ttl_codes(B, pb)
        kood = {
            "uus": [[c, cb[c][0], cb[c][1]] for c in cb if c not in ca],
            "kadunud": [[c, ca[c][0], ca[c][1]] for c in ca if c not in cb],
            "hind": [[c, ca[c][1], cb[c][1]] for c in cb if c in ca and ca[c][1] != cb[c][1]],
            "nimi": [[c, ca[c][0], cb[c][0]] for c in cb if c in ca and norm(ca[c][0]) != norm(cb[c][0])],
        }
        if any(kood.values()):
            e["kood"] = kood
        ta, tb = par_texts(pa), par_texts(pb)
        tagasi = tagasiulatuv(tb)
        if tagasi and tagasi < b["alates"]:
            e["tagasi"] = tagasi
        ca, cb = ttl_tingimused(B, pa), ttl_tingimused(B, pb)
        na, nb = (sum(len(x) for x in c.values()) for c in (ca, cb))
        if min(na, nb) * 4 < max(na, nb):
            # Tingimused kolisid lõigetest tabelisse koodi juurde: lõigete numbripõhine võrdlus näitaks kolinud teksti kehtetuna.
            e["ymber"] = True
            e["pars"] = []
        else:
            for texts, cond in ((ta, ca), (tb, cb)):
                for nr, cells in cond.items():
                    if nr in texts:
                        texts[nr]["lo"].update(cells)
            e["pars"] = diff_pars(ta, tb, url_b, url_a)
    elif key == "metoodika":
        (fa, pcta), (fb, pctb) = met_funds(B, pa), met_funds(B, pb)
        fond = []
        for fk in sorted(set(fa) | set(fb)):
            sa, sb = fa.get(fk, {}), fb.get(fk, {})
            fond += [[fk, "+", c, sb[c]] for c in sb if c not in sa]
            fond += [[fk, "-", c, sa[c]] for c in sa if c not in sb]
        if fond:
            e["fond"] = fond
        fp = {k: [pcta.get(k), pctb.get(k)] for k in set(pcta) | set(pctb) if pcta.get(k) != pctb.get(k)}
        if fp:
            e["fondPct"] = fp
        # § 8 (kvaliteedisüsteem) koos tabelitega, muu tekst ilma fonditabeliteta
        ta = par_texts(pa)
        tb = par_texts(pb)
        ka = par_texts([p for p in pa if p["nr"] == "§ 8"], tables=True)
        kb = par_texts([p for p in pb if p["nr"] == "§ 8"], tables=True)
        ta.update(ka)
        tb.update(kb)
        e["pars"] = diff_pars(ta, tb, url_b, url_a)
    elif key == "abivahendid":
        ia = {x["c"]: x for x in B.parse_abivahendid(xa)[0]}
        ib = {x["c"]: x for x in B.parse_abivahendid(xb)[0]}
        ch = []
        for c in ib:
            if c in ia and ia[c]["v"] != ib[c]["v"]:
                fields = sorted({k for k in set(ia[c]["v"]) | set(ib[c]["v"]) if ia[c]["v"].get(k) != ib[c]["v"].get(k)}, key=int)
                ch.append([c, ib[c]["n"], fields])
        abiv = {"uus": [[c, ib[c]["n"]] for c in ib if c not in ia],
                "kadunud": [[c, ia[c]["n"]] for c in ia if c not in ib], "muut": ch}
        if any(abiv.values()):
            e["abiv"] = abiv
        e["pars"] = diff_pars(par_texts(pa, tables=True), par_texts(pb, tables=True), url_b, url_a)
    elif key == "meditsiiniseadmed":
        ms = diff_ms(ms_products(B, xa), ms_products(B, xb))
        if any(ms.values()):
            e["ms"] = ms
        e["pars"] = diff_pars(par_texts(pa, tables=True), par_texts(pb, tables=True), url_b, url_a)
    else:
        want = cfg.get("par")
        e["pars"] = diff_pars(par_texts(pa, want, tables=True), par_texts(pb, want, tables=True), url_b, url_a)
    if len(e["pars"]) > MAX_PARS:
        e["parsVeel"] = len(e["pars"]) - MAX_PARS
        e["pars"] = e["pars"][:MAX_PARS]
    if not e["pars"]:
        del e["pars"]
    lis = diff_lisad(xa, xb, B, b["id"], a["id"])
    if lis:
        e["lisad"] = lis
    if not any(k in e for k in ("kood", "fond", "fondPct", "abiv", "ms", "pars", "lisad")):
        return None
    return e


def compute(B, sources_cfg, sources, chains, cache, prev_list, today, days=365, incomplete=()):
    """Arvutab kõik kirjed. chains[key] = sisuga redaktsioonid kuupäeva järgi (ka tulevased).
    incomplete: aktid, mille ahel jäi Riigi Teataja tõrke tõttu poolikuks; nende eelmised kirjed võetakse üle."""
    import datetime as dt
    cutoff = (today - dt.timedelta(days=days)).isoformat()
    prev = {x["k"]: x for x in (prev_list or []) if x.get("v") == version(x.get("src"))}
    out, warn = [], []
    for key, cfg in sources_cfg.items():
        chain = chains.get(key) or []
        for i in range(1, len(chain)):
            a, b = chain[i - 1], chain[i]
            if not b["alates"] or b["alates"] < cutoff:
                continue
            k = f'{key}:{a["id"]}:{b["id"]}'
            if k in prev:
                out.append(prev[k])
                continue
            try:
                xa, xb = B.fetch_xml(a["id"], cache), B.fetch_xml(b["id"], cache)
                e = diff_pair(B, key, cfg, a, b, xa, xb)
            except Exception as ex:  # noqa: BLE001
                warn.append(f'{sources[key].get("lyh") or key} {a["id"]}→{b["id"]}: võrdlus ebaõnnestus ({str(ex)[:120]})')
                continue
            if e is None:
                e = {"v": version(key), "k": k, "src": key, "id": b["id"], "eid": a["id"], "alates": b["alates"], "ealates": a["alates"],
                     "u": B.RT + b["id"], "eu": B.RT + a["id"], "tyhi": True}
            out.append(e)
            print(f"[muutus] {key} {a['alates']} → {b['alates']}", flush=True)
    have = {e["k"] for e in out}
    for x in prev_list or []:
        if x.get("src") in incomplete and x["k"] not in have and (x.get("alates") or "") >= cutoff:
            out.append(x)
            have.add(x["k"])
    # sama kuupäeva kirjed allikate järjekorras (üle võetud kirjed lisati lõppu)
    order = {k: i for i, k in enumerate(sources_cfg)}
    out.sort(key=lambda x: order.get(x["src"], len(order)))
    for e in out:
        s = sources.get(e["src"]) or {}
        e["n"] = s.get("nimi") or e["src"]
        e["lyh"] = s.get("lyh") or e["n"]
        e["tul"] = e["alates"] > today.isoformat()
    out.sort(key=lambda x: x["alates"], reverse=True)
    return out, warn
