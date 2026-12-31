"""Uue redaktsiooni ja asendusakti jõustumine: kehtetuse märge, Riigi Teataja tõrge, fondide vahel liikunud koodid,
muutunud kujuga standardkulu lisa ja loetelust vanem Toru."""
import copy
import datetime as dt
import json
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "build"))
import build as B  # noqa: E402
import eelproov  # noqa: E402
import met_lisad  # noqa: E402


@pytest.fixture(scope="module")
def data():
    with open(os.path.join(ROOT, "data", "data.json"), encoding="utf-8") as f:
        return json.load(f)


def marker(new_id, ids):
    """Kehtetuks tunnistamise märge kahel kujul, mida Riigi Teataja on andnud (id-atribuutidega ja ilma)."""
    a = ' id="x1"' if ids else ""
    return (f'<?xml version="1.0" encoding="UTF-8"?><oigusakt{a} xmlns="maarus_1_10.02.2010"><metaandmed><avaldamismarge>'
            f'<aktViide>999</aktViide></avaldamismarge></metaandmed><aktinimi{a}><nimi{a}><pealkiri{a}>Loetelu</pealkiri></nimi></aktinimi>'
            f'<muutmismarge><tavatekst>Kehtetu</tavatekst><avaldamismarge><aktViide>{new_id}</aktViide></avaldamismarge></muutmismarge>'
            f'<sisu{a}/></oigusakt>')


SISU = ('<oigusakt xmlns="maarus_1_10.02.2010"><aktinimi/><muutmismarge><tavatekst>Muudetud</tavatekst></muutmismarge>'
        '<sisu><tavatekst>tekst</tavatekst></sisu></oigusakt>')


@pytest.mark.parametrize("ids", [True, False])
def test_repeal_note_both_xml_shapes(ids):
    assert B.repeal_note(marker(126032026015, ids)) == (True, "126032026015")


def test_repeal_note_ignores_act_with_content():
    assert B.repeal_note(SISU) == (False, None)


@pytest.fixture
def rt(monkeypatch):
    """Väike Riigi Teataja: vana loetelu grupis 1, uus grupis 2, määrus grupis 3, mille tunnistab kehtetuks seadus (grupp 4)."""
    def red(i, start, gone=False):
        return {"id": i, "kehtivuseAlgus": start, "kehtivKehtetus": gone}
    groups = {
        1: [red(12, "2026-12-31T22:00:00Z", True), red(11, "2026-06-30T21:00:00Z")],
        2: [red(21, "2026-12-31T22:00:00Z")],
        3: [red(32, "2026-12-31T22:00:00Z", True), red(31, "2026-06-30T21:00:00Z")],
        4: [red(41, "2026-12-31T22:00:00Z")],
    }
    info = {11: (1, "määrus", "Tervishoiuteenuste loetelu"), 12: (1, "määrus", "Tervishoiuteenuste loetelu"),
            21: (2, "määrus", "Tervishoiuteenuste loetelu"), 31: (3, "määrus", "Immuniseerimiskava"),
            32: (3, "määrus", "Immuniseerimiskava"), 41: (4, "seadus", "Nakkushaiguste ennetamise seadus")}
    start = {r["id"]: r["kehtivuseAlgus"] for g in groups.values() for r in g}
    xml = {12: marker(21, True), 32: marker(41, False)}

    def use(day):
        monkeypatch.setattr(B, "TODAY", dt.date.fromisoformat(day))
        monkeypatch.setattr(B, "api_json", lambda p: eelproov.as_of(
            {"redaktsioonid": groups[int(p.split("/")[2])], "kehtivRedaktsioon": None}, day, B.utc_to_local_date))
        monkeypatch.setattr(B, "api_meta", lambda i, _c: {
            "grupiId": info[int(i)][0], "dokumentliik": info[int(i)][1], "aktiStaatus": "KEHTIV",
            "aktiParameetrid": {"pealkiri": info[int(i)][2], "kehtivuseAlgus": start[int(i)], "kehtivuseLopp": None}})
        monkeypatch.setattr(B, "fetch_xml", lambda i, _c: xml.get(int(i), SISU))
    return use


def test_replacement_is_visible_before_it_takes_effect(rt):
    rt("2026-12-29")
    info, _ = B.resolve_current(1, None)
    assert info["id"] == "11" and info["kuni"] in (None, "2026-12-31")
    assert info["tulevased"] == [{"id": "21", "alates": "2027-01-01", "grupiId": 2}]
    assert [x["id"] for x in info["_chain"]] == ["11", "21"]


def test_replacement_is_followed_on_the_day(rt):
    rt("2027-01-01")
    info, _ = B.resolve_current(1, None)
    assert (info["grupiId"], info["id"], info["alates"]) == (2, "21", "2027-01-01")
    assert [x["id"] for x in info["_chain"]] == ["11", "21"]


def test_outage_on_the_day_uses_new_act_not_the_empty_marker(rt):
    rt("2026-12-29")
    prev, _ = B.resolve_current(1, None)
    rt("2027-01-01")
    info, xml = B.fallback_source(prev, None)
    assert (info["grupiId"], info["id"], info["tulevased"]) == (2, "21", []) and "tekst" in xml


def test_regulation_repealed_by_a_law_keeps_last_text(rt):
    rt("2026-12-29")
    prev, _ = B.resolve_current(3, None)
    assert prev["tulevased"] == [{"id": "32", "alates": "2027-01-01", "kehtetu": True}]
    rt("2027-01-01")
    for info, xml in (B.resolve_current(3, None), B.fallback_source(prev, None)):
        assert info["id"] == "31" and "tekst" in xml
    assert B.resolve_current(3, None)[0]["kuni"] == "2026-12-31"


# ------------------------------------------------------------------ värav

def move_fund(d, src, dst, n):
    codes = [x for x in d["items"] if x["t"] == "s" and x.get("f") == [src]][:n]
    for x in codes:
        x["f"] = [dst] if dst else []
    for f in d["items"]:
        if f["t"] == "f" and f["k"] in (src, dst):
            f["cnt"] += len(codes) * (1 if f["k"] == dst else -1)
    return len(codes)


def test_gate_allows_codes_moved_to_another_fund(data):
    new = copy.deepcopy(data)
    size = next(x["cnt"] for x in data["items"] if x["t"] == "f" and x["k"] == "f37")
    assert move_fund(new, "f37", "lisaks", size // 2) > size * 0.3
    assert B.publish_gate(data, new) == []


def test_gate_blocks_codes_lost_from_a_fund(data):
    new = copy.deepcopy(data)
    size = next(x["cnt"] for x in data["items"] if x["t"] == "f" and x["k"] == "f37")
    move_fund(new, "f37", None, size // 2)
    assert any("f37" in p for p in B.publish_gate(data, new))


# ------------------------------------------------------------------ standardkulu lisa

class Page:
    def __init__(self, words):
        # words: (vasak serv, tekst, rida); iga märk 4 pt lai
        self.chars = [{"x0": x + 4 * i, "x1": x + 4 * i + 4, "top": top, "text": ch} for x, t, top in words for i, ch in enumerate(t)]


class Pdf:
    def __init__(self, *pages):
        self.pages = pages


def test_kulu_layout_is_read_from_header():
    old = "Teenuse kood Ressursi kood Ressursi nimi Ressursi Ressursi ühe Mõõtühik Kasutamise\nkasutamise mõõtühiku optimaalne maht\nkeskmine maht maksumus"
    new = "Teenuse kood Ressursi kood Ressursi nimi Ressursi kogus Ressursi ühiku Teenuse maksumusRessursi mõõtühik\nhind"
    assert met_lisad.kulu_cols(old) is met_lisad.COLS_2026
    assert met_lisad.kulu_cols(new) is met_lisad.COLS_2027
    assert met_lisad.kulu_cols("Teenuse kood Hind Midagi muud") is None


def test_kulu_2027_row_overlap_and_check():
    good = [(20, "7607", 10), (82, "PER0407", 10), (163, "Psühholoog", 10), (336, "60,00", 10), (404, "0,82", 10), (475, "49,20", 10), (498, "Minut", 10)]
    # nime lõpunumber 2 on trükitud koguse 1,00 peale
    over = [(20, "7322", 30), (82, "YKM18", 30), (163, "Komplekt", 30), (340, "1,00", 30), (350, "2", 30), (404, "1,71", 30), (479, "1,71", 30), (498, "Tükk", 30)]
    wrong = [(20, "7050", 50), (82, "PER0402", 50), (163, "Terapeut", 50), (340, "9,00", 50), (404, "1,00", 50), (479, "2,00", 50), (498, "Minut", 50)]
    rows, bad = met_lisad.parse_kulu_pdf(Pdf(Page(good + over + wrong)), met_lisad.COLS_2027)
    assert [(r[0], r[3], r[4], r[6]) for r in rows] == [("7607", 60.0, 0.82, 49.2), ("7322", 1.0, 1.71, 1.71)]
    assert [b[0] for b in bad] == ["7050"]


# ------------------------------------------------------------------ Toru

def toru(**prices):
    return "toru.xlsx", "2026-07-01", {c: [(dt.date(2026, 4, 1), None, p, "nimi", None)] for c, p in prices.items()}


def test_older_toru_price_becomes_previous_price(monkeypatch):
    monkeypatch.setattr(B, "TODAY", dt.date(2027, 1, 1))
    by = {"A1": {"t": "s", "c": "A1", "p": 9.0, "src": "ttl"}, "B1": {"t": "s", "c": "B1", "p": 5.0, "src": "ttl"}}
    items = list(by.values())
    meta = B.merge_toru(toru(A1=10.0, B1=5.0, C1=7.0, D1=0.0), by, items, ["2027-01-01"], {"C1"})
    assert by["A1"]["tp"]["prev"] == [10.0, "2026-04-01"] and by["A1"]["tp"]["from"] == "2027-01-01" and "tmis" not in by["A1"]
    assert by["B1"]["tp"]["from"] == "2026-04-01"
    assert "C1" not in by and "D1" in by  # loetelust välja jäänud kood ei ole kehtiv, ainult Torus olnud statistiline kood jääb
    assert (meta["vana"], meta["valjas"]) == ("2027-01-01", 1)


def test_same_age_toru_still_reports_price_mismatch(monkeypatch):
    monkeypatch.setattr(B, "TODAY", dt.date(2026, 12, 1))
    by = {"A1": {"t": "s", "c": "A1", "p": 9.0, "src": "ttl"}}
    assert B.merge_toru(toru(A1=10.0), by, list(by.values()))["hinnaErinevusi"] == 1 and by["A1"]["tmis"]


# ------------------------------------------------------------------ eelproov ja aruanne

def test_eelproov_picks_next_date():
    src = {"a": {"tulevased": [{"alates": "2027-02-01"}, {"alates": "2027-01-01"}]}, "b": {"tulevased": []}}
    assert eelproov.next_date(src, "2026-12-26", 45) == "2027-01-01"
    assert eelproov.next_date(src, "2027-01-01", 45) == "2027-02-01"
    assert eelproov.next_date(src, "2027-02-01", 45) is None


def test_critical_check_finds_orphans(data):
    new = copy.deepcopy(data)
    for x in new["items"]:
        x.pop("miss", None)
    assert not any("SYNLABi" in w for w in B.critical_check(new))
    lab = next(x for x in new["items"] if x["t"] == "b" and x.get("c"))
    lab["miss"] = [lab["c"][0][0]]
    new["meta"]["sources"]["ttl"]["alates"] = "2026-07-01"
    new["meta"]["sources"]["metoodika"]["alates"] = "2027-01-01"
    out = " ".join(B.critical_check(new))
    assert "SYNLABi" in out and "uus loetelu" in out


# ------------------------------------------------------------------ viited uues loetelus

def par(nr, title, *loiked):
    return {"nr": nr, "pealkiri": title, "id": nr, "ptk": "", "loiked": [
        {"nr": f"({i})", "id": f"{nr}{i}", "blocks": [{"t": "p", "s": t}], "punktid": []} for i, t in enumerate(loiked, 1)]}


HINNAD = "Hambaraviteenuste piirhinnad on järgmised"
HUVITIS = "Kindlustatud isiku omaosaluse määr on 50%"
KORG = "Kindlustatud isiku omaosaluse määr on 12,5%"
TASUTA = "Tasuta hambaravi osutatakse isikule, kes ei suuda tagada suuhügieeni"


def test_refs_follow_text_when_a_section_is_split():
    old = [par("§ 77", "Hambaravi", HINNAD, HUVITIS, KORG, TASUTA), par("§ 78", "Proteesid", "Hambaproteeside hüvitis on kuni 260 eurot")]
    new = [par("§ 77", "Hambaravi", HINNAD), par("§ 78", "Hambaravi tingimused", HUVITIS, KORG, TASUTA),
           par("§ 79", "Proteesid", "Hambaproteeside hüvitis on kuni 260 eurot")]
    m = B.ref_map(old, new)
    assert (m[("§ 77", "3")], m[("§ 77", "4")], m["§ 78"]) == (("§ 78", "2"), ("§ 78", "3"), "§ 79")

    def find(needle, prefer):
        hits = [p["nr"] for p in new if any(needle in B.loige_text(lo) for lo in p["loiked"])]
        return prefer if prefer in hits else hits[0] if hits else None
    lost = set()
    card = {"k": "x", "koodid": {"9072": [["ttl", "§ 77", "4"]]}, "read": [
        {"s": "a", "allikas": [["ttl", "§ 77"], "muu"], "kontroll": [["ttl", "§ 77", "määr on 12,5%"]]},
        {"s": "b", "allikas": [["ttl", "§ 77"]]}, {"s": "c", "allikas": [["ttl", "§ 78"], ["raks", "§ 77"]]}]}
    r = B.remap_card(card, "ttl", m, find, lost)
    assert r["koodid"] == {"9072": [["ttl", "§ 78", "3"]]}
    assert [x["allikas"] for x in r["read"]] == [[["ttl", "§ 78"], "muu"], [["ttl", "§ 78"]], [["ttl", "§ 79"], ["raks", "§ 77"]]]
    assert r["read"][0]["kontroll"] == [["ttl", "§ 78", "määr on 12,5%"]] and not lost
    assert card["koodid"]["9072"] == [["ttl", "§ 77", "4"]]  # algset seadistust ei muudeta


def test_refs_stay_when_nothing_moved():
    old = [par("§ 77", "Hambaravi", HINNAD, HUVITIS, KORG)]
    m = B.ref_map(old, copy.deepcopy(old))
    assert all(k == v for k, v in m.items())


def test_correction_note_is_not_part_of_the_text():
    x = ('<oigusakt xmlns="maarus_1_10.02.2010"><sisuTekst><tavatekst>lisas 2;</tavatekst><veaparandus>'
         '<veaparandusTekst>Veaparandus - parandatud viide</veaparandusTekst></veaparandus></sisuTekst></oigusakt>')
    assert B.text_of(B.ET.fromstring(x)) == "lisas 2;"


def test_meditsiiniseadme_kood_7_ja_8_kohta():
    """01.01.2027 lisas on 101 uut toodet 8-kohalise koodiga; varem luges ehitaja ainult 7-kohalisi ja jättis need vaikselt välja."""
    assert B.MS_KOOD.fullmatch("7002087") and B.MS_KOOD.fullmatch("80070072")
    assert not B.MS_KOOD.fullmatch("Meditsiiniseadme kood") and not B.MS_KOOD.fullmatch("800700721")


def test_lepingu_koodid_do_not_override_toru():
    cfg = {"allikas": {"n": "Juhend", "u": "https://example.test/j.pdf"},
           "koodid": {"9055": {"alates": "2027-01-01", "n": "Grupp"}, "9056": {"alates": "2027-01-01", "n": "Kauggrupp"}}}
    olemas = {"t": "s", "c": "9055", "n": "Torust", "p": 0.0, "src": "toru"}
    items, by_code = [olemas], {"9055": olemas}
    B.merge_lepingu_koodid(cfg, by_code, items)
    assert by_code["9055"] is olemas
    assert by_code["9056"]["src"] == "leping" and by_code["9056"]["tp"]["from"] == "2027-01-01"
    assert [x["c"] for x in items] == ["9055", "9056"]


def test_uus2027_config_is_consistent():
    with open(os.path.join(os.path.dirname(B.__file__), "uus2027.json"), encoding="utf-8") as f:
        cfg = json.load(f)
    with open(os.path.join(os.path.dirname(B.__file__), "teemad.json"), encoding="utf-8") as f:
        teemad = json.load(f)
    kaardid = {t["k"] for t in teemad["teemad"]}
    for g in cfg["ryhmad"]:
        for r in g["read"]:
            assert r["p"] and r["s"] and r["allikas"]
            assert all(a in teemad["allikad"] for a in r["allikas"] if isinstance(a, str)), r["p"]
            assert r.get("kaart") is None or r["kaart"] in kaardid, r["p"]


HDR = "<tr><td>Kood</td><td>Tervishoiuteenuse nimetus</td><td>Piirhind eurodes</td><td>Kirjeldus ja rakendamise tingimused</td></tr>"
YHINE = ("<table>" + HDR + "<tr><td>7128</td><td>Õlavars</td><td>46,57</td><td rowspan=\"3\"><p>1. Sisaldab lahast.</p><p>2. Mitte koos koodiga 7136.</p><p>3.</p></td></tr>"
         "<tr><td>7129</td><td>Säär</td><td>52,38</td></tr><tr><td>7130</td><td>Muu</td><td>31,00</td></tr>"
         "<tr><td colspan=\"4\">Alapealkiri</td></tr><tr><td>7131</td><td>Väike luu</td><td>35,04</td><td></td></tr></table>")


def test_shared_condition_cell_keeps_all_codes():
    """Loetelu 2027: ühine tingimuste lahter (rowspan). Varem jäid teine ja kolmas kood lugemata."""
    out = B.table_entries(B.parse_html_table(YHINE))
    assert [e["codes"][0] for e in out] == ["7128", "7129", "7130", "7131"]
    assert [list(e["prices"].values())[0] for e in out] == [46.57, 52.38, 31.0, 35.04]
    assert {e["cond"] for e in out[:3]} == {"1. Sisaldab lahast.\n2. Mitte koos koodiga 7136."}  # tühi loendipunkt jäeti välja
    assert out[3]["cond"] == "" and out[3]["sub"] == "Alapealkiri"


def test_indirect_reference_finds_codes():
    lo = {("§ 8", "3"): ["3119", "3120"], ("§ 8", "4"): ["3122"], ("§ 78", "1"): [str(52400 + i) for i in range(50)]}
    assert B.viidatud_koodid("Lõikes 3 nimetatud tervishoiuteenuseid ei rakendata", "§ 8", lo) == ["3119", "3120"]
    assert B.viidatud_koodid("Tervisekassa võtab käesolevas paragrahvis nimetatud teenuste eest", "§ 8", lo) == ["3119", "3120", "3122"]
    assert B.viidatud_koodid("Lõikes 1 nimetatud ühe teenuse piirhind", "§ 78", lo) == []  # liiga suur tabel
    assert B.viidatud_koodid("Koodi 3119 rakendatakse", "§ 8", lo) == []
