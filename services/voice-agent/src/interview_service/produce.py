"""Food names and quantities as spoken.

A port of `src/voice/lexicon.ts`. The food list itself is `produce.json`, which
is generated from the TypeScript crop data so the two cannot disagree. After
changing crops, run `npx tsx services/voice-agent/scripts/export-produce.ts`.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from .languages import fold

_DATA = json.loads((Path(__file__).parent / "produce.json").read_text("utf-8"))


#: What people call these even mid-Hindi.
SAID_IN_ENGLISH = {"lettuce", "basil", "strawberry"}

UNITS = ("g", "kg", "pav", "bunch", "piece", "unknown")


@dataclass(frozen=True)
class Produce:
    key: str
    crop_id: Optional[str]
    name: str
    hindi_name: Optional[str] = None
    price_inr_per_kg: Optional[float] = None
    bunch_grams: int = 200
    piece_grams: int = 100
    #: What to call it in the languages beyond Hindi and English
    names: dict[str, str] = field(default_factory=dict, compare=False)

    def spoken_name(self, language: str) -> str:
        if language in self.names:
            return self.names[language]
        if language == "hinglish" and self.key in SAID_IN_ENGLISH:
            return self.key
        if language != "en":
            local = re.search(r"\((.+)\)", self.name)
            return self.hindi_name or (local[1] if local else self.name)
        return re.sub(r"\s*\(.*\)", "", self.name)


_BY_ALIAS: dict[str, Produce] = {}
for _row in _DATA["produce"]:
    _item = Produce(
        key=_row["key"],
        crop_id=_row["cropId"],
        name=_row["name"],
        # The voice reads Hindi words badly in Latin letters, so foods we do not
        # grow borrow their Devanagari alias.
        hindi_name=_row.get("hindiName")
        or next((a for a in _row["aliases"] if re.search("[\u0900-\u097f]", a)), None),
        price_inr_per_kg=_row.get("priceInrPerKg"),
        bunch_grams=_row.get("bunchGrams", 200),
        piece_grams=_row.get("pieceGrams", 100),
        names=_row.get("names", {}),
    )
    for _alias in _row["aliases"]:
        _BY_ALIAS[_alias] = _item
BY_KEY = {item.key: item for item in _BY_ALIAS.values()}
_LONGEST = max(len(alias.split()) for alias in _BY_ALIAS)


def keyterms(language: str) -> list[str]:
    """Recognition hints, so the recogniser hears vegetable names. 50 at most."""
    local = [row["names"][language] for row in _DATA["produce"] if language in row.get("names", {})]
    # People say some of these in English whatever they are speaking.
    english = ["lettuce", "bok choy", "basil", "cherry tomato", "spring onion", "capsicum", "beans", "broccoli"]
    return list(dict.fromkeys([*local, *english] if local else _DATA["keyterms"]))[:50]


def _stem(alias: str) -> str:
    """A name without its last vowel sign or -m, which is where endings attach."""
    alias = alias.removesuffix("ம்")
    while alias and unicodedata.category(alias[-1])[0] == "M":
        alias = alias[:-1]
    return alias


#: Letters other than Latin and Devanagari, longest first. Hindi and English
#: put "and" and "of" in separate words; most of the others glue them on.
_STEMS = sorted(
    (
        (stem, item)
        for alias, item in _BY_ALIAS.items()
        if alias[0] > "\u097f" and len(stem := _stem(alias)) >= 4
    ),
    key=lambda pair: -len(pair[0]),
)
_ENDING = r"\S{0,5}"
_LOOKALIKES = {"மல்லிகை"}  # Jasmine, not coriander


def _with_ending(term: str) -> Optional[Produce]:
    """தக்காளியும் is தக்காளி with "and" attached."""
    if not term or term[0] <= "\u097f" or term in _LOOKALIKES:
        return None
    return next(
        (item for stem, item in _STEMS if term.startswith(stem) and re.fullmatch(_ENDING, term[len(stem) :])),
        None,
    )


def _distance(a: str, b: str, ceiling: int) -> int:
    if abs(len(a) - len(b)) > ceiling:
        return ceiling + 1
    previous = list(range(len(b) + 1))
    for i, left in enumerate(a, 1):
        current = [i]
        for j, right in enumerate(b, 1):
            current.append(
                min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (left != right))
            )
        previous = current
    return previous[-1]


def resolve(term: str) -> Optional[Produce]:
    """One spoken name to one food, or None when unknown or ambiguous."""
    key = fold(term)
    if key in _BY_ALIAS:
        return _BY_ALIAS[key]
    inflected = _with_ending(key)
    if inflected:
        return inflected
    # Short words sit one edit from genuinely different foods, so never guess.
    if len(key) < 5:
        return None
    ceiling = 1 if len(key) < 7 else 2
    scored = [(_distance(key, alias, ceiling), item) for alias, item in _BY_ALIAS.items()]
    nearest = min(score for score, _ in scored)
    matches = {item.key: item for score, item in scored if score == nearest}
    return next(iter(matches.values())) if nearest <= ceiling and len(matches) == 1 else None


def find(text: str) -> list[Produce]:
    """Every food named in a sentence, longest name first."""
    words, found, start = fold(text).split(), [], 0
    while start < len(words):
        for size in range(min(_LONGEST, len(words) - start), 0, -1):
            term = " ".join(words[start : start + size])
            item = _BY_ALIAS.get(term) or _with_ending(term)
            if item:
                found.append(item)
                start += size - 1
                break
        start += 1
    return found


def to_grams(amount: float, unit: str, item: Produce) -> Optional[int]:
    """Grams in one purchase, or None when the amount is missing or absurd."""
    per_unit = {"g": 1, "kg": 1000, "pav": 250, "bunch": item.bunch_grams, "piece": item.piece_grams}
    grams = round(amount * per_unit.get(unit, 0))
    return grams if 1 <= grams <= 20_000 else None
