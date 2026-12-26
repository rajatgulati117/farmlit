"""What is known about the household so far.

The rule carried over from Alfred: nothing is stored unless the participant
said it. Each value arrives with a quote, and a quote that is not in their
words drops the value.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable, Optional

from .languages import Language
from .models import Facts
from .phrases import PHRASES
from .phrases_regional import NEGATIONS, NEGATIVE_ENDINGS
from .produce import BY_KEY, Produce, find, fold, resolve, to_grams

MAX_ITEMS = 25
#: How many foods get the how-much question. More makes it a survey.
MAX_DETAILED = 3


@dataclass
class HeardItem:
    produce: Produce
    source: str = "voice"
    grams_per_purchase: Optional[int] = None
    times_per_week: Optional[float] = None
    frequency: Optional[str] = None
    spoken_quantity: Optional[str] = None
    spend_per_purchase: Optional[float] = None
    price_per_kg: Optional[float] = None  # What they pay, not the usual price.
    weekly_grams: Optional[float] = None
    weekly_spend: Optional[float] = None

    @property
    def lacks_quantity(self) -> bool:
        return self.weekly_grams is None and not (self.grams_per_purchase and self.times_per_week)

    @property
    def lacks_price(self) -> bool:
        return self.weekly_spend is None and self.spend_per_purchase is None and self.price_per_kg is None

    def as_state(self) -> dict[str, Any]:
        spend, weekly, times = self.weekly_spend, self.weekly_grams, self.times_per_week
        if self.spend_per_purchase is not None:
            spend = round(self.spend_per_purchase * (times or 1))
        if self.grams_per_purchase and times:
            weekly = round(self.grams_per_purchase * times)
        if spend is None and self.price_per_kg and weekly:
            spend = round(self.price_per_kg * weekly / 1000)
        values = {
            "priceInrPerKg": self.produce.price_inr_per_kg,
            "gramsPerPurchase": self.grams_per_purchase,
            "frequency": self.frequency,
            "spokenQuantity": self.spoken_quantity,
            "weeklyGrams": weekly,
            "weeklySpendInr": spend,
        }
        return {
            "key": self.produce.key,
            "cropId": self.produce.crop_id,
            "name": self.produce.name,
            "source": self.source,
            **{key: value for key, value in values.items() if value is not None},
        }


def _frequency(times_per_week: float) -> str:
    """The nearest of the app's four labels."""
    if times_per_week >= 6:
        return "daily"
    if times_per_week >= 1.5:
        return "few_times_week"
    return "weekly" if times_per_week >= 0.75 else "occasional"


_NEGATIONS = {
    fold(word)
    for word in ("no", "not", "never", "don't", "dont", "nahi", "nahin", "mat", "नहीं", "नही", "ना", "मत", "except", "छोड़कर", "अलावा", *NEGATIONS)
} | {"don"}
_NEGATIVE_ENDINGS = tuple(fold(ending) for ending in NEGATIVE_ENDINGS)


def _says_no(said: str) -> bool:
    text = fold(said)
    return bool(_NEGATIONS & set(text.split())) or any(ending in text for ending in _NEGATIVE_ENDINGS)


def _names(items: Iterable[Produce], language: Language) -> str:
    return ", ".join(item.spoken_name(language) for item in items)


@dataclass
class FarmProfile:
    language: Language
    household_size: Optional[int] = None
    experience: Optional[str] = None
    budget: Optional[int] = None
    caretaker: Optional[str] = None
    care_minutes: Optional[int] = None
    items: dict[str, HeardItem] = field(default_factory=dict)
    wants: dict[str, Produce] = field(default_factory=dict)
    avoids: dict[str, Produce] = field(default_factory=dict)
    details_asked: dict[str, int] = field(default_factory=dict)

    # --- input ---------------------------------------------------------------

    def seed(self, items: Iterable[dict[str, Any]]) -> None:
        """Start from a scanned bill, so it is not asked for again."""
        for row in list(items)[:MAX_ITEMS]:
            name = str(row["cropName"])[:40]
            crop_id = row.get("cropId")
            produce = BY_KEY.get(crop_id or "") or resolve(name) or Produce(fold(name), None, name)
            self.items[produce.key] = HeardItem(
                produce,
                source=row.get("source") or "bill",
                frequency=row.get("frequency"),
                weekly_grams=row.get("weeklyGrams"),
                weekly_spend=row.get("weeklySpendInr"),
            )

    def apply(self, facts: Facts, said: str) -> bool:
        """Merge what one answer said. Returns whether anything changed."""
        before = self.as_state()
        heard = f" {fold(said)} "

        def quoted(quote: str) -> bool:
            words = fold(quote)
            if not words:
                return False
            # Many Indian languages attach "and", "of" or "in" to a word, and
            # the model quotes it without. A number must still match exactly.
            loose = not words[-1].isascii()
            return (f" {words}" if loose else f" {words} ") in heard

        def food(name: str, quote: str) -> Optional[Produce]:
            known = resolve(name) or next(iter(find(name)), None)
            if known:
                return known
            # The model names foods in English and can pick the wrong word:
            # "பசலைக்கீரை" came back as "Basella". Their own word settles it.
            quoted_foods = {item.key: item for item in find(quote)}
            if len(quoted_foods) == 1:
                return next(iter(quoted_foods.values()))
            # A scrap of misheard speech ("కూ") became "Kohlrabi".
            if len(fold(quote)) < 4:
                return None
            clean = name.strip()[:40]
            return Produce(fold(clean), None, clean) if fold(clean) else None

        size = facts.household_size
        if quoted(size.quote) and 1 <= size.value <= 30:
            self.household_size = round(size.value)
        budget = facts.setup_budget_inr
        if quoted(budget.quote) and 100 <= budget.value <= 500_000:
            self.budget = round(budget.value)
        if facts.experience.value != "unknown" and quoted(facts.experience.quote):
            self.experience = facts.experience.value
        if quoted(facts.care.quote):
            if facts.care.caretaker.strip():
                self.caretaker = facts.care.caretaker.strip()[:40]
            if 1 <= facts.care.minutes_per_day <= 600:
                self.care_minutes = round(facts.care.minutes_per_day)

        for row in facts.items:
            produce = food(row.name, row.quote) if quoted(row.quote) else None
            if produce is None or (produce.key not in self.items and len(self.items) >= MAX_ITEMS):
                continue
            item = self.items.setdefault(produce.key, HeardItem(produce))
            if 0 < row.times_per_week <= 21:
                item.times_per_week = row.times_per_week
                item.frequency = _frequency(row.times_per_week)
            grams = to_grams(row.amount, row.unit, produce)
            rate = row.price_inr_per_kg if 1 <= row.price_inr_per_kg <= 5000 else None
            if rate:
                item.price_per_kg, item.spend_per_purchase, item.weekly_spend = rate, None, None
            # "₹60-70 a kilo" is a price; its kilo is not how much they buy.
            if grams and not (rate and item.grams_per_purchase and not row.times_per_week):
                # What they just said replaces an earlier answer or a bill.
                item.grams_per_purchase, item.source = grams, "voice"
                item.spoken_quantity = row.spoken_quantity.strip() if quoted(row.spoken_quantity) else None
                item.weekly_grams = item.weekly_spend = None
            if not rate and 1 <= row.spend_inr_per_purchase <= 5000:
                item.spend_per_purchase, item.price_per_kg = row.spend_inr_per_purchase, None

        for rows, action in (
            (facts.removed_items, "remove"),
            (facts.wants_to_grow, "want"),
            (facts.does_not_want, "avoid"),
        ):
            for row in rows:
                produce = food(row.name, row.quote) if quoted(row.quote) else None
                if produce is None:
                    continue
                if action == "remove":
                    self.items.pop(produce.key, None)
                elif action == "want":
                    self.wants[produce.key] = produce
                    self.avoids.pop(produce.key, None)
                else:
                    self.avoids[produce.key] = produce
                    self.wants.pop(produce.key, None)
        return self.as_state() != before

    def note_named_foods(self, facts: Facts, said: str) -> bool:
        """Add foods we recognise in a shopping list that the model left out.

        When a list came in two pieces the model dropped the second piece in 6
        of 8 trials. Anything said with a "no" is left to the model.
        """
        if _says_no(said):
            return False
        elsewhere = {
            produce.key
            for row in (*facts.removed_items, *facts.wants_to_grow, *facts.does_not_want)
            for produce in [resolve(row.name)]
            if produce
        }
        before = len(self.items)
        for produce in find(said):
            if produce.key not in elsewhere and len(self.items) < MAX_ITEMS:
                self.items.setdefault(produce.key, HeardItem(produce))
        return len(self.items) != before

    # --- questions built from what is known -------------------------------------

    def _growable(self) -> list[HeardItem]:
        return [item for item in self.items.values() if item.produce.crop_id]

    def next_detail(self) -> Optional[HeardItem]:
        """The next food to ask about: one at a time, and never more than three."""
        for item in self._growable()[:MAX_DETAILED]:
            if (item.lacks_quantity or item.lacks_price) and self.details_asked.get(item.produce.key, 0) < 2:
                return item
        return None

    def note_details_asked(self, item: HeardItem, settled: bool) -> None:
        """Two unhelpful answers, or one that settles it, end a food's questions."""
        key = item.produce.key
        self.details_asked[key] = 2 if settled else self.details_asked.get(key, 0) + 1

    def details_question(self, item: HeardItem) -> str:
        lines = PHRASES[self.language]
        if not item.lacks_quantity:
            line = lines.ask_price
        elif self.details_asked.get(item.produce.key):
            line = lines.ask_roughly
        else:
            line = lines.ask_next if self.details_asked else lines.ask_first
        return line.format(name=item.produce.spoken_name(self.language))

    def summary(self) -> str:
        """The read-back. Says only what was heard, and ends by asking."""
        lines = PHRASES[self.language]
        said = lambda foods, most: _names(list(foods)[:most], self.language)
        parts = [
            line
            for known, line in (
                (self.household_size, lines.heard_people.format(n=self.household_size)),
                (self.items, lines.heard_buys.format(names=said((i.produce for i in self.items.values()), 8))),
                (self.wants, lines.heard_wants.format(names=said(self.wants.values(), 4))),
                (self.avoids, lines.heard_avoids.format(names=said(self.avoids.values(), 4))),
                (self.care_minutes, lines.heard_minutes.format(n=self.care_minutes)),
                (self.budget, lines.heard_budget.format(n=self.budget)),
            )
            if known
        ]
        if not parts:
            return lines.heard_little
        return lines.read_back.format(body=f"{lines.full_stop} ".join(parts))

    # --- output ------------------------------------------------------------------

    def as_state(self) -> dict[str, Any]:
        """Plain JSON for the app. `src/voice/live.ts` turns it into a profile."""
        values = {
            "householdSize": self.household_size,
            "experience": self.experience,
            "budget": self.budget,
            "caretaker": self.caretaker,
            "careMinutesPerDay": self.care_minutes,
        }
        return {
            "language": self.language,
            "items": [item.as_state() for item in self.items.values()],
            "wantsToGrow": [item.crop_id for item in self.wants.values() if item.crop_id],
            "doesNotWant": [item.crop_id for item in self.avoids.values() if item.crop_id],
            **{key: value for key, value in values.items() if value is not None},
        }
