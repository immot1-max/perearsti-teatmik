"""Eestikeelse RHK-10 otsinguindeksi kontroll ilma võrguta."""
import json
from pathlib import Path
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "build"))
import rhk  # noqa: E402


def test_published_codes():
    data = json.loads(rhk.TARGET.read_text(encoding="utf-8"))
    assert data["source"] == rhk.SOURCE and data["version"] == rhk.VERSION
    entries = dict(data["rows"])
    assert len(entries) == len(data["rows"])
    rhk.validate(entries)
    assert entries["R05"] == "Köha" and entries["J45"] == "Astma"
    assert all("-" not in key and name.strip() for key, name in entries.items())


def test_tehik_table():
    row = "<tr><td><code>R05</code></td><td> Köha </td><td>R00-R09</td></tr>"
    section = "<tr><td>R00-R09</td><td>Rühm</td><td>R00-R99</td></tr>"
    assert rhk.extract(("<table>" + section + row + "</table>").encode()) == {"R05": "Köha"}
    with pytest.raises(ValueError):
        rhk.extract(("<table>" + row * 2 + "</table>").encode())
    with pytest.raises(ValueError):
        rhk.validate({"R05": "Köha"})
