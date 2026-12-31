"""„Mis muutus“: pika sätte muutus peab alati näha olema, tooteid võrreldakse rühma kaupa; lisa võrdlus avaandmetega."""
import json
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "build"))
import msa_avaandmed as A  # noqa: E402
import muutused as M  # noqa: E402

PIKK = "Tervisekassa võtab tasu maksmise kohustuse üle järgmistel juhtudel: " + " ".join(
    f"{n}) " + " ".join(f"sõna{n}x{i}" for i in range(60)) + ";" for n in range(1, 6))


def test_shorten_change_at_end_is_visible():
    """Varem lõigati tekst 700 märgi pealt ära: muutus tagapool jäi nägemata, „Varem“ ja „Nüüd“ olid samad."""
    a, b = PIKK, PIKK.replace("sõna4x30", "MUUDETUD sõna4x30")
    assert len(PIKK) > M.TXT and PIKK.index("sõna4x30") > M.TXT
    x, y = M.shorten(a, b)
    assert "MUUDETUD" in y and "MUUDETUD" not in x and x != y
    assert len(y) < 700 and "… 4) …" in y           # alles on punkti number, kuhu muutus kuulub
    assert x.startswith("Tervisekassa võtab") and x.endswith("…")


def test_shorten_keeps_new_text_whole():
    assert M.shorten(None, PIKK) == (None, PIKK)
    assert M.shorten("lühike tekst", "lühike uus tekst") == ("lühike tekst", "lühike uus tekst")
    long = "sõna " * 3000
    assert M.shorten(None, long)[1].endswith("(tekst jätkub Riigi Teatajas)")


def test_unnumbered_paragraph_pairs_with_first():
    """§ 29 (01.01.2027): ainus lõige sai numbri (1) ja lisandus lõige (2); vana tekst ei ole „kehtetu“."""
    def par(lo):
        return {"§ 29": {"n": "Tallatoed", "a": "para29", "lo": lo}}
    out = M.diff_pars(par({"-": "vana tekst"}), par({"(1)": "uus tekst", "(2)": "väljakirjutajad"}), "u", "e")
    assert out[0]["lo"] == [["(1)", "vana tekst", "uus tekst"], ["(2)", None, "väljakirjutajad"]]


def toode(n, **g):
    return {"n": n, "g": {k: list(v) for k, v in g.items()}}


def test_diff_ms_groups():
    ma = {"1": toode("kott", A=(10, 50)), "2": toode("puus", A=(20, 90)), "3": toode("sukk", A=(5, 90), B=(5, 90)),
          "4": toode("mask", Vana=(7, 50)), "5": toode("kadunud", A=(1, 50))}
    mb = {"1": toode("kott", A=(10, 50), B=(10, 90)), "2": toode("puus", C=(22, 90)), "3": toode("sukk", A=(5, 90)),
          "4": toode("mask", Uus=(7, 90)), "80070072": toode("uus", A=(3, 50))}
    ms = M.diff_ms(ma, mb)
    assert ms["uus"] == [["80070072", "uus", "A"]] and ms["kadunud"] == [["5", "kadunud", "A"]]
    assert ms["hind"] == [["2", "puus", 20, 22]]
    assert ms["pct"] == [["4", "mask", 50, 90]]     # toode 1 lisandus teise rühma, endises on määr sama
    assert [r[0] for r in ms["ryhm"]] == ["1", "2", "3"]  # rühma ümbernimetamine (Vana → Uus) ei ole rühma muutus


def test_published_changes_are_visible():
    """Avaldatud andmefailis ei tohi ühegi muutunud sätte vana ja uus tekst olla ühesugused."""
    with open(os.path.join(ROOT, "data", "data.json"), encoding="utf-8") as f:
        muut = json.load(f)["muutused"]
    same = [(x["src"], x["alates"], p["par"], lo[0]) for x in muut if x.get("v") == M.version(x["src"])
            for p in x.get("pars", []) for lo in p["lo"] if lo[1] == lo[2]]
    assert same == []


READ = [["Tallatoed", "eri", "8000001", "tald", 120.0, 114.0, 90], ["Plaastrid", "pl", "80070072", "plaaster", 5.0, 4.5, 50]]
KOODID = {"_kommentaar": "x", "Tallatoed": "9MS0001", "Plaastrid": "9MS0002"}


def avaandmed():
    return {"read": {("8000001", "tallatoed"): [120.0, 114.0, 90.0, "tald"], ("80070072", "plaastrid"): [5.0, 4.5, 50.0, "plaaster"]},
            "ryhmad": {"tallatoed": ["Tallatoed", "9MS0001"], "plaastrid": ["Plaastrid", "9MS0002"]}}


def test_vordle():
    assert A.vordle(READ, avaandmed(), KOODID) == []
    assert "teatmikust puudu 1 rida" in A.vordle(READ[:1], avaandmed(), KOODID)[0]
    d = avaandmed()
    d["read"][("8000001", "tallatoed")] = [110.0, 114.0, 50.0, "tald"]
    d["ryhmad"]["plaastrid"][1] = "9MS0077"
    out = A.vordle(READ, d, KOODID)
    assert len(out) == 3 and "120,00 €, avaandmetes 110,00 €" in out[0] and "90%, avaandmetes 50%" in out[1] and "9MS0077" in out[2]


@pytest.mark.parametrize("s,v", [("1 234,50", 1234.5), ("16.0000", 16.0), ("0,3610", 0.36), ("", None), ("puudub", None)])
def test_arv(s, v):
    assert A.arv(s) == v


def test_no_network_no_cache(tmp_path, monkeypatch):
    """Andmekogu tõrge ei katkesta ehitust: võrdlus jääb tegemata ja see on aruandes kirjas."""
    monkeypatch.setattr(A, "VORK", False)
    prev = [[47, "2027-01-01", "2027-06-30"]]
    assert A.loetelud(prev) == prev
    out = A.kontroll(None, str(tmp_path), prev, [("2027-01-01", "1", READ), ("2027-07-01", "2", READ)], KOODID)
    assert "ei vastanud" in out[0]["tegemata"] and "ei ole selle alguskuupäevaga" in out[1]["tegemata"]


def test_retroactive_date():
    t = {"§ 83": {"lo": {"(1)": "Määrust rakendatakse tagasiulatuvalt alates 1. jaanuarist 2027. a."}}}
    assert M.tagasiulatuv(t) == "2027-01-01"
    assert M.tagasiulatuv({"§ 1": {"lo": {"(1)": "Makstakse tagasiulatuvalt kvartali eest."}}}) is None
