"""Mission-agnostic dialogue engine.

Nothing in this package knows what a taste profile is. A *mission* supplies the
slots to fill and the questions to ask; the engine owns the record of what was
said, what the participant actually heard, and when the mission is done.

The split exists because the same machinery has to serve an interview, an
appointment change and a support call. The parts that differ between those are
mid-call tool use and authority to act. The parts that do not differ are in
here.
"""

from .conversation import Conversation
from .delivery import DeliveryTracker
from .mission import (
    AskRecord,
    BeliefState,
    Evidence,
    Mission,
    SlotSpec,
    SlotStatus,
    SlotValue,
    UnsupportedQuote,
)
from .policy import Ask, Conclude, Decision, Policy
from .utterances import (
    Delivery,
    DeliveryOutcome,
    Speaker,
    Utterance,
    UtteranceLog,
    UtteranceSource,
)

__all__ = [
    "Ask",
    "AskRecord",
    "BeliefState",
    "Conclude",
    "Conversation",
    "Decision",
    "Delivery",
    "DeliveryOutcome",
    "DeliveryTracker",
    "Evidence",
    "Mission",
    "Policy",
    "SlotSpec",
    "SlotStatus",
    "SlotValue",
    "Speaker",
    "UnsupportedQuote",
    "Utterance",
    "UtteranceLog",
    "UtteranceSource",
]
