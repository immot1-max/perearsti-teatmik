"""Meditsiiniseadmete loetelu lisa võrdlus andmekogu avaandmetega.

Teatmiku andmed tulevad Riigi Teataja lisast (PDF-i tabel). Sama loetelu avaldatakse masinloetavalt Ravimiameti
meditsiiniseadmete ja abivahendite andmekogus: https://msa.tehik.ee/avalik/avaandmed. Võrdlus ütleb, kas lisa
lugemisel jäi midagi vahele (01.01.2027 lisas olid uued tootekoodid 8-kohalised ja lugemata jäi 101 toodet).

Õiguslikult loeb Riigi Teataja, seega erinevus avaldamist ei peata: see läheb aruandesse ja töövoo teatesse.
Kui andmekogu ei vasta, kasutatakse vahemälus olevat faili; kui sedagi ei ole, jääb võrdlus tegemata ja aruanne ütleb seda.
"""
import csv
import io
import json
import os
import re
import urllib.request

API = "https://msa.tehik.ee/api-public"
LEHT = "https://msa.tehik.ee/avalik/avaandmed"
FAILID = ("PAKENDID_RYHMADE_KAUPA", "MEDITSIINISEADMED", "MEDITSIINISEADME_RYHMAD")
VORK = True   # eelproov seab väärtuseks False: siis loetakse ainult vahemälu ja eelmist seisu
NAITEID = 10  # mitu näidet ühe erinevuse liigi kohta aruandesse läheb


def norm(s):
    return re.sub(r"[\W_]+", "", (s or "").lower())


def arv(s):
    """Avaandmete arv: „1 234,50“ või „16.0000“."""
    s = re.sub(r"\s", "", s or "")
    if not s:
        return None
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    try:
        return round(float(s), 2)
    except ValueError:
        return None


def loetelud(eelmised):
    """Avaldatud loetelud kujul [[id, alates, kuni], …]. Tõrke korral eelmise ehituse omad."""
    if not VORK:
        return eelmised or []
    try:
        req = urllib.request.Request(API + "/lists/find", method="POST",
                                     data=json.dumps({"usePaging": False, "validFrom": "2023-01-01T00:00:00.000Z"}).encode(),
                                     headers={"Content-Type": "application/json", "User-Agent": "perearsti-teatmik/1 (+github pages)"})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = json.loads(r.read())
        out = sorted(([x["id"], x["validFrom"][:10], (x.get("validUntil") or "")[:10] or None] for x in data["lists"]), key=lambda x: x[1])
        return out or (eelmised or [])
    except Exception as e:  # noqa: BLE001
        print(f"[avaandmed] loetelude nimekirja ei saanud: {type(e).__name__}: {str(e)[:150]}", flush=True)
        return eelmised or []


def valik(lists, kuupaevad):
    """Ainult need loetelud, mille algus langeb kokku teatmikus kasutatava redaktsiooni algusega."""
    return [x for x in lists if x[1] in kuupaevad]


def fail(http_get, cache, list_id, nimi):
    p = os.path.join(cache, f"msa_{list_id}_{nimi}.csv")
    raw = None
    if VORK:
        try:
            raw = http_get(f"{API}/lists/{list_id}/files/{nimi}/download", timeout=90, tries=2, fail_429=True)
            if b";" not in raw[:300]:
                raise ValueError("vastus ei ole CSV")
            os.makedirs(cache, exist_ok=True)
            with open(p, "wb") as f:
                f.write(raw)
        except Exception as e:  # noqa: BLE001
            print(f"[avaandmed] {list_id} {nimi}: {type(e).__name__}: {str(e)[:150]}", flush=True)
            raw = None
    if raw is None:
        if not os.path.exists(p):
            return None
        with open(p, "rb") as f:
            raw = f.read()
    rows = [r for r in csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), delimiter=";") if any(r)]
    return [dict(zip(rows[0], r)) for r in rows[1:]]


def loe(http_get, cache, list_id):
    """{"read": {(kood, rühm): [pakendi piirhind, TK piirhind, määr, nimi]}, "ryhmad": {rühm: [nimi, 9MS kood]}} või None."""
    t = [fail(http_get, cache, list_id, n) for n in FAILID]
    if any(not x for x in t):
        return None
    pakendid, seadmed, ryhmad = t
    nimed = {r["Meditsiiniseadme rühma nimetuse kood"]: r["Meditsiiniseadme rühma nimetus"] for r in ryhmad}
    maar = {}
    for r in seadmed:  # rühma veerus on loeteluti kas 9MS kood või rühma nimetus
        g = r["Meditsiiniseadme rühmanimetuse kood"]
        maar[(r["Meditsiiniseadme kood"], norm(nimed.get(g, g)))] = arv(r["Soodusmäär(soodustuse%)"])
    read = {}
    for r in pakendid:
        k = (r["Kood"], norm(r["Rühm"]))
        read[k] = [arv(r["HKL hind"]), arv(r["Piirhind"]), maar.get(k), r["Meditsiiniseadme pakendi nimetus ja kogus müügipakendis"]]
    return {"read": read, "ryhmad": {norm(n): [n, c] for c, n in nimed.items()}}


def _naited(xs):
    xs = sorted(xs)
    return "; ".join(xs[:NAITEID]) + (f" … ja veel {len(xs) - NAITEID}" if len(xs) > NAITEID else "")


def _e(v):
    return "puudub" if v is None else f"{v:.2f}".replace(".", ",") + " €"


def vordle(rows, avaandmed, ryhmakoodid):
    """rows: lisa read [rühm, alarühm, kood, nimi, pakendi piirhind, TK piirhind, määr]; hinnad ja määr arvudena.
    Tagastab erinevuste loendi (tühi, kui kõik klapib)."""
    meie = {(r[2], norm(r[0])): r for r in rows}
    nende = avaandmed["read"]
    out = []
    puudu = [k for k in nende if k not in meie]
    if puudu:
        out.append(f"teatmikust puudu {len(puudu)} rida, mis on avaandmetes: " + _naited(f"{c} {nende[(c, g)][3]}" for c, g in puudu))
    yle = [k for k in meie if k not in nende]
    if yle:
        out.append(f"avaandmetes ei ole {len(yle)} rida, mis on Riigi Teataja lisas: " + _naited(f"{c} {meie[(c, g)][3]}" for c, g in yle))
    for i, nimi in ((0, "müügipakendi piirhind"), (1, "Tervisekassa piirhind")):
        d = [(k, meie[k][4 + i], nende[k][i]) for k in meie if k in nende and meie[k][4 + i] != nende[k][i]]
        if d:
            out.append(f"{nimi} erineb {len(d)} real: " + _naited(f"{k[0]} lisas {_e(a)}, avaandmetes {_e(b)}" for k, a, b in d))
    d = [(k, meie[k][6], nende[k][2]) for k in meie if k in nende and nende[k][2] is not None and meie[k][6] != nende[k][2]]
    if d:
        out.append(f"hüvitise määr erineb {len(d)} real: " + _naited(f"{k[0]} lisas {a}%, avaandmetes {b:g}%" for k, a, b in d))
    koodid = {norm(n): c for n, c in ryhmakoodid.items() if not n.startswith("_")}
    d = [f"{n} {koodid.get(g) or 'koodita'}, avaandmetes {c}" for g, (n, c) in avaandmed["ryhmad"].items()
         if g in {x[1] for x in meie} and koodid.get(g) != c]
    if d:
        out.append(f"rühma 9MS kood erineb {len(d)} rühmal (build/ms_ryhmakoodid.json): " + _naited(d))
    return out


def kontroll(http_get, cache, lists, redaktsioonid, ryhmakoodid):
    """redaktsioonid: [(alates, akti ID, lisa read)]. Tagastab iga redaktsiooni tulemuse aruande jaoks."""
    out = []
    for alates, akt, rows in redaktsioonid:
        e = {"alates": alates, "id": akt, "ridu": len(rows)}
        lst = next((x for x in lists if x[1] == alates), None)
        if not lst:
            e["tegemata"] = "avaandmetes ei ole selle alguskuupäevaga loetelu"
        else:
            e["loetelu"] = lst[0]
            data = loe(http_get, cache, lst[0])
            if not data:
                e["tegemata"] = "andmekogu ei vastanud ja vahemälus faile ei ole"
            else:
                e["erinevused"] = vordle(rows, data, ryhmakoodid)
        out.append(e)
        print(f"[avaandmed] {alates}: {e.get('tegemata') or (len(e['erinevused']), 'erinevuse liiki')}", flush=True)
    return out
