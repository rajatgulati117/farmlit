"""What is known about the household so far.

The rule carried over from Alfred: nothing is stored unless the participant
said it. Each value arrives with a quote, and a quote that is not in their
words drops the value.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable, Optional

from .agenda import Language
from .models import Facts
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
    weekly_grams: Optional[float] = None
    weekly_spend: Optional[float] = None

    @property
    def lacks_quantity(self) -> bool:
        return self.weekly_grams is None and not (self.grams_per_purchase and self.times_per_week)

    @property
    def lacks_price(self) -> bool:
        return self.weekly_spend is None and self.spend_per_purchase is None

    def as_state(self) -> dict[str, Any]:
        spend, weekly, times = self.weekly_spend, self.weekly_grams, self.times_per_week
        if self.spend_per_purchase is not None:
            spend = round(self.spend_per_purchase * (times or 1))
        if self.grams_per_purchase and times:
            weekly = round(self.grams_per_purchase * times)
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
    for word in ("no", "not", "never", "don't", "dont", "nahi", "nahin", "mat", "नहीं", "नही", "ना", "मत", "except", "छोड़कर", "अलावा")
} | {"don"}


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
            return bool(words) and f" {words} " in heard

        def food(name: str) -> Optional[Produce]:
            known = resolve(name) or next(iter(find(name)), None)
            if known:
                return known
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
            produce = food(row.name) if quoted(row.quote) else None
            if produce is None or (produce.key not in self.items and len(self.items) >= MAX_ITEMS):
                continue
            item = self.items.setdefault(produce.key, HeardItem(produce))
            if 0 < row.times_per_week <= 21:
                item.times_per_week = row.times_per_week
                item.frequency = _frequency(row.times_per_week)
            grams = to_grams(row.amount, row.unit, produce)
            if grams:
                # What they just said replaces an earlier answer or a bill.
                item.grams_per_purchase, item.source = grams, "voice"
                item.spoken_quantity = row.spoken_quantity.strip() if quoted(row.spoken_quantity) else None
                item.weekly_grams = item.weekly_spend = None
            if 1 <= row.spend_inr_per_purchase <= 5000:
                item.spend_per_purchase = row.spend_inr_per_purchase

        for rows, action in (
            (facts.removed_items, "remove"),
            (facts.wants_to_grow, "want"),
            (facts.does_not_want, "avoid"),
        ):
            for row in rows:
                produce = food(row.name) if quoted(row.quote) else None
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
        if _NEGATIONS & set(fold(said).split()):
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
        name = item.produce.spoken_name(self.language)
        if not item.lacks_quantity:
            return {
                "en": f"And what do you usually pay for {name}?",
                "hi": f"और {name} आमतौर पर कितने का आता है?",
                "hinglish": f"और {name} usually कितने का आता है?",
            }[self.language]
        if self.details_asked.get(item.produce.key):
            return {
                "en": f"Even a rough idea is fine. How much {name} do you buy in a week?",
                "hi": f"अंदाज़ा भी चलेगा। हफ़्ते में {name} कितना लग जाता है?",
                "hinglish": f"अंदाज़ा भी चलेगा। एक हफ़्ते में {name} कितना लग जाता है?",
            }[self.language]
        if not self.details_asked:
            return {
                "en": f"Let's start with {name}. How much do you buy at a time, how often, and what does it cost?",
                "hi": f"पहले {name} की बात करते हैं। एक बार में कितना लेते हैं, हफ़्ते में कितनी बार, और कितने का आता है?",
                "hinglish": f"पहले {name} की बात करते हैं। एक बार में कितना लेते हैं, हफ़्ते में कितनी बार, और कितने का आता है?",
            }[self.language]
        return {
            "en": f"And {name}? How much, how often, and for what price?",
            "hi": f"और {name}? वो कितना लेते हैं, कितनी बार, और कितने का?",
            "hinglish": f"और {name}? वो कितना लेते हैं, कितनी बार, और कितने का?",
        }[self.language]

    def summary(self) -> str:
        """The read-back. Says only what was heard, and ends by asking."""
        lang, parts = self.language, []
        if self.household_size:
            parts.append({
                "en": f"{self.household_size} people at home",
                "hi": f"घर में {self.household_size} लोग हैं",
                "hinglish": f"घर में {self.household_size} लोग हैं",
            }[lang])
        if self.items:
            names = _names([item.produce for item in list(self.items.values())[:6]], lang)
            parts.append({"en": f"You buy {names}", "hi": f"आप {names} खरीदते हैं", "hinglish": f"आप {names} खरीदते हैं"}[lang])
        if self.wants:
            names = _names(list(self.wants.values())[:4], lang)
            parts.append({"en": f"You'd love to grow {names}", "hi": f"{names} ज़रूर उगाना है", "hinglish": f"{names} ज़रूर grow करना है"}[lang])
        if self.avoids:
            names = _names(list(self.avoids.values())[:4], lang)
            parts.append({"en": f"You don't want {names}", "hi": f"{names} नहीं चाहिए", "hinglish": f"{names} नहीं चाहिए"}[lang])
        if self.care_minutes:
            parts.append({
                "en": f"You have {self.care_minutes} minutes a day",
                "hi": f"रोज़ {self.care_minutes} मिनट दे पाएँगे",
                "hinglish": f"Daily {self.care_minutes} minute दे पाएँगे",
            }[lang])
        if self.budget:
            parts.append({
                "en": f"And your budget is {self.budget} rupees",
                "hi": f"और बजट {self.budget} रुपये है",
                "hinglish": f"और budget {self.budget} रुपये है",
            }[lang])
        if not parts:
            return {
                "en": "I did not catch many details. Is there anything you'd like to add?",
                "hi": "मुझे ज़्यादा जानकारी नहीं मिल पाई। क्या आप कुछ जोड़ना चाहेंगे?",
                "hinglish": "मुझे ज़्यादा details नहीं मिल पाईं। क्या आप कुछ add करना चाहेंगे?",
            }[lang]
        body = (". " if lang == "en" else "। ").join(parts)
        return {
            "en": f"Let me check I got that. {body}. Is that right?",
            "hi": f"एक बार देख लेते हैं। {body}। सही है?",
            "hinglish": f"एक बार check कर लेते हैं। {body}। सही है?",
        }[lang]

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
