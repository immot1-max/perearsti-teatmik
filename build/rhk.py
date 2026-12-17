"""Koosta TEHIKu avalikust eestikeelsest RHK-10 loendist kohalik otsinguindeks."""
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

from lxml import html

VERSION = "11.0.0"
SOURCE = f"https://teabekeskus.tehik.ee/et/loendid/rhk10/{VERSION}"
TARGET = Path(__file__).resolve().parents[1] / "data" / "rhk.json"


def extract(page):
    doc = html.fromstring(page, parser=html.HTMLParser(encoding="utf-8", huge_tree=True))
    entries = {}
    for row in doc.xpath("//tr[td]"):
        cells = [" ".join(cell.text_content().split()) for cell in row.xpath("./td")]
        if len(cells) != 3:
            continue
        code, name, parent = cells
        # Peatükid ja vahemikud ei ole diagnoosikoodid.
        if "-" in code or "–" in code:
            continue
        if not re.fullmatch(r"[A-Z]\d\d(?:\.[0-9A-Za-z]+)?", code):
            raise ValueError(f"Tundmatu koodivorm {code!r}")
        if not name or code in entries:
            raise ValueError(f"Puuduv nimetus või korduv kood {code!r}")
        entries[code] = name
    return entries


def validate(entries):
    required = {"A00", "E11.9", "I10", "N18.3", "Z22.7", "Z99.9", "Y91.9"}
    retired = {"A90", "A91", "A98.6", "C94.5", "I89.2", "N18.0", "N18.8", "Z22.5", "Z83.8"}
    if len(entries) < 36000 or required - entries.keys() or retired & entries.keys():
        raise ValueError(f"Kontrolli versiooni ja terviklikkust. Kirjeid {len(entries)}, "
                         f"puuduvad {required - entries.keys()}, aegunud {retired & entries.keys()}")


def main():
    request = Request(SOURCE, headers={"User-Agent": "Perearsti-teatmik/1.0 (+https://github.com/immot1-max/perearsti-teatmik)"})
    with urlopen(request, timeout=100) as response:
        page = response.read()
    entries = extract(page)
    validate(entries)
    result = {"version": VERSION, "source": SOURCE, "rows": sorted(entries.items())}
    TARGET.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"RHK-10 {VERSION}: {len(entries)} koodi, {TARGET.stat().st_size} baiti")


if __name__ == "__main__":
    main()
