"""What the model returns for one spoken answer.

Every field is required, with 0, "unknown" or an empty string meaning "not
said": a model that must fill a field with an explicit nothing invents less
than one that may omit it. `profile.py` decides what is believed.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict

AnswerKind = Literal["substantive", "none", "unsure", "thin", "evasive", "unintelligible"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class QuotedNumber(StrictModel):
    value: float
    quote: str


class QuotedExperience(StrictModel):
    value: Literal["beginner", "diy_comfortable", "experienced", "unknown"]
    quote: str


class BoughtItem(StrictModel):
    name: str
    amount: float
    unit: Literal["g", "kg", "pav", "bunch", "piece", "unknown"]
    times_per_week: float
    spend_inr_per_purchase: float
    price_inr_per_kg: float
    spoken_quantity: str
    quote: str


class NamedFood(StrictModel):
    name: str
    quote: str


class Care(StrictModel):
    caretaker: str
    minutes_per_day: float
    quote: str


class Facts(StrictModel):
    household_size: QuotedNumber
    items: list[BoughtItem]
    removed_items: list[NamedFood]
    wants_to_grow: list[NamedFood]
    does_not_want: list[NamedFood]
    experience: QuotedExperience
    care: Care
    setup_budget_inr: QuotedNumber


class TurnDecision(StrictModel):
    facts: Facts
    answer_kind: AnswerKind
    acknowledgement: str
    follow_up_question: str
