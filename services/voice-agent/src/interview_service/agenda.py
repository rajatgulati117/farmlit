"""Farmlit's interview agenda, approved by Raj on 2026-12-25.

The wording here is what is spoken. The model never rewrites a question; it only
writes the clarification asked after a vague answer.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, Mapping

from .languages import LANGUAGES, Language  # noqa: F401 - re-exported
from .phrases_regional import REGIONAL


@dataclass(frozen=True)
class AgendaSpec:
    key: str
    goal: str
    questions: Mapping[Language, str]
    max_attempts: int = 2

    def question(self, language: Language) -> str:
        if language in REGIONAL:
            return REGIONAL[language]["questions"].get(self.key, "")
        return self.questions[language]


@dataclass
class AgendaItem:
    spec: AgendaSpec
    attempts: int = 0
    covered: bool = False

    @property
    def status(self) -> Literal["uncovered", "covered", "attempted"]:
        if self.covered:
            return "covered"
        return "attempted" if self.attempts >= self.spec.max_attempts else "uncovered"


AGENDA = (
    AgendaSpec(
        "household_size",
        "How many people eat at home every day.",
        {
            "en": "How many people eat at home every day?",
            "hi": "आपके घर में रोज़ कितने लोग खाना खाते हैं?",
            "hinglish": "आपके घर में daily कितने लोग खाना खाते हैं?",
        },
    ),
    AgendaSpec(
        "produce",
        "Which vegetables, herbs and fruits they buy most often.",
        {
            "en": "Which vegetables, herbs and fruits do you buy most often?",
            "hi": "आप कौन सी सब्ज़ियाँ, हरे पत्ते और फल सबसे ज़्यादा खरीदते हैं?",
            "hinglish": "आप कौन सी सब्ज़ियाँ, herbs और fruits सबसे ज़्यादा खरीदते हैं?",
        },
    ),
    AgendaSpec(
        "quantities",
        "How much of each they buy, how often, and what they pay.",
        # Built by profile.py, one food at a time. It also decides when to stop.
        {"en": "", "hi": "", "hinglish": ""},
        max_attempts=8,
    ),
    AgendaSpec(
        "preferences",
        "Anything they would love to grow, or do not want at all.",
        {
            "en": "Is there anything you'd love to grow, or don't want at all?",
            "hi": "क्या कुछ ऐसा है जो आप ज़रूर उगाना चाहेंगे, या बिल्कुल नहीं चाहते?",
            "hinglish": "क्या कुछ ऐसा है जो आप ज़रूर grow करना चाहेंगे, या बिल्कुल नहीं चाहते?",
        },
        max_attempts=1,
    ),
    AgendaSpec(
        "experience",
        "Whether they have grown plants before.",
        {
            "en": "Have you grown plants before, or is this your first time?",
            "hi": "क्या आपने पहले पौधे उगाए हैं, या यह पहली बार होगा?",
            "hinglish": "क्या आपने पहले plants उगाए हैं, या ये first time होगा?",
        },
    ),
    AgendaSpec(
        "care",
        "Who will look after it, and how many minutes a day they can give.",
        {
            "en": "Who will look after it, and how much time can they give each day?",
            "hi": "इसकी देखभाल कौन करेगा, और रोज़ कितना समय दे पाएगा?",
            "hinglish": "इसकी देखभाल कौन करेगा, और daily कितना time दे पाएगा?",
        },
        max_attempts=1,
    ),
    AgendaSpec(
        "budget",
        "How much they are comfortable spending to set it up, in rupees.",
        {
            "en": "How much are you comfortable spending to set it up?",
            "hi": "इसे लगाने में आप कितना खर्च करना चाहेंगे?",
            "hinglish": "इसका setup लगाने में आप कितना खर्च करना चाहेंगे?",
        },
    ),
    AgendaSpec(
        "confirm",
        "Whether the summary just read out is right, and any correction to it.",
        # Built by profile.py from what was heard.
        {"en": "", "hi": "", "hinglish": ""},
        max_attempts=3,
    ),
)


def build_agenda() -> list[AgendaItem]:
    return [AgendaItem(spec) for spec in AGENDA]
