"""Võrdle teatmiku e-konsultatsiooni lisasid Riigi Teataja algdokumentidega."""
import base64
import io
import json
from pathlib import Path
import re
import sys
import os
import pytest

import pdfplumber

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "build"))
import build as B  # noqa: E402


@pytest.mark.skipif(os.environ.get("TEST_RT_LISAD") != "1", reason="Riigi Teataja võrgutest")
def test_ekons_lisad():
    data = json.loads((ROOT / "data/data.json").read_text(encoding="utf-8"))
    rows = next(t for t in data["items"] if t.get("k") == "ekons" and t["t"] == "j")["tab"][0]["read"]
    xml = B.fetch_xml(data["meta"]["sources"]["metoodika"]["id"], ROOT / "build" / "cache")
    files = dict(re.findall(r'<fail[^>]*failNimi="([^"]+\.pdf)"[^>]*>([A-Za-z0-9+/=\s]+)</fail>', xml, re.I))
    for title, _, (label, url) in rows:
        with pdfplumber.open(io.BytesIO(base64.b64decode(files[url.split("/")[-1]]))) as doc:
            lines = [line.strip() for page in doc.pages for line in (page.extract_text() or "").splitlines() if line.strip()]
        parts = B.met_lisad.ekons_parts("\n".join(lines))
        assert parts and parts["fields"] and parts["conditions"], (title, label)
