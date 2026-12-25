"""The mission spec and belief state: what must be learned, and what is known.

A *mission* is data, not code. It lists the slots to fill, the question to put
for each, and how many genuine attempts each deserves. A taste interview, an
appointment change and a support triage differ in their slot lists and in
whether they may act on the world; they do not differ in how a slot gets
filled or in how you tell that the job is done.

The agenda this replaces was a cursor through a fixed tuple
(`agenda.py`). Three properties are new here, each answering a specific
failure from the 2026-11-27 live run:

1. **A value must cite its evidence.** `SlotValue` cannot be constructed
   without at least one `Evidence`, and `BeliefState.record_value` checks every
   quote against the utterance log before storing anything. Three slots in that
   run were filled with enum values nobody uttered; this makes that
   unrepresentable rather than merely discouraged.

2. **Only a question the participant heard counts as an attempt.** The old
   `attempts` counter incremented when the brain *selected* an item, so four
   questions whose audio was cancelled were recorded as asked and the interview
   reported itself complete. Here an ask is counted only if its agent utterance
   was `delivered`, which puts a cancelled question back on the agenda by
   construction.

3. **Completion is a query over state, not a position in a list.** `is_complete`
   asks whether every required slot is answered or genuinely exhausted. Order is
   the policy's business, so a participant who answers question five while being
   asked question two costs nothing.
"""

from __future__ import annotations

from typing import Any, Literal, Mapping, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .utterances import UtteranceLog


# How the participant put the thing being recorded.
#
#   stated     they said it: "I'm allergic to peanuts"
#   negated    they ruled it out: "no mushrooms" -> mushrooms as a dislike
#   confirmed  they assented to the agent's paraphrase: "yes, that's right"
#
# There is no "inferred" basis on purpose. A value the participant never put in
# any of these three ways has no evidence, and a slot with no evidence stays
# empty. That is the whole mechanism.
EvidenceBasis = Literal["stated", "negated", "confirmed"]

SlotStatus = Literal["unasked", "awaiting_answer", "answered", "exhausted"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class UnsupportedQuote(ValueError):
    """Raised when a value's quote is not in the utterance that supposedly carried it."""


class Evidence(StrictModel):
    """A pointer into the utterance log justifying one stored value."""

    utterance_id: str
    quote: str = Field(
        min_length=1,
        description="Verbatim span from that utterance. Checked against the "
        "log, not taken on trust.",
    )
    basis: EvidenceBasis = "stated"


class SlotValue(StrictModel):
    """A value, and the words that put it there."""

    value: Any
    evidence: tuple[Evidence, ...] = Field(min_length=1)
    recorded_at: float

    @model_validator(mode="after")
    def _confirmed_values_still_need_a_quote(self) -> "SlotValue":
        if any(not e.quote.strip() for e in self.evidence):
            raise ValueError("evidence with a blank quote is not evidence")
        return self


class AskRecord(StrictModel):
    """One occasion on which the agent put a slot's question to the participant.

    `heard_in_full` is copied from the agent utterance's delivery at the moment
    the ask is recorded, so the count cannot drift from the log. It is resolved
    by `BeliefState.record_ask`, which reads the log rather than accepting a
    caller's word for it.
    """

    utterance_id: str
    at: float
    heard_in_full: bool
    outcome: str = Field(description="The delivery outcome, kept for auditing.")


class SlotSpec(StrictModel):
    """One thing the mission must learn."""

    key: str = Field(min_length=1)
    goal: str = Field(
        min_length=1,
        description="What counts as covering this slot. Reaches the model.",
    )
    ask: str = Field(
        min_length=1,
        description="The question, as it will be spoken.",
    )
    required: bool = True
    options: Optional[tuple[str, ...]] = Field(
        default=None,
        description="Closed set of permitted values. Constrains extraction; "
        "must not appear in `ask`.",
    )
    accepts_none: bool = Field(
        default=True,
        description="'None' and 'not sure' are real answers to most slots and "
        "must close them. Set False only where the mission cannot proceed "
        "without a value.",
    )
    max_delivered_asks: int = Field(
        default=2,
        ge=1,
        description="Attempts before the slot is exhausted. Counts only asks "
        "the participant actually heard.",
    )

    @model_validator(mode="after")
    def _the_question_must_not_recite_its_options(self) -> "SlotSpec":
        """Keep database fields out of the participant's ear.

        Every model the eval measured, from Ministral 3B to a 675B control, read
        "low, some, or high?" back to the participant when the option list was
        in the prompt. The extraction schema is what constrains the answer; the
        question does not have to, and a question that recites its enum sounds
        like a form being read aloud. Caught at construction because it is a
        property of the mission, not of a model's mood.
        """
        if not self.options:
            return self
        spoken = self.ask.casefold()
        recited = [o for o in self.options if o.casefold() in spoken]
        if recited:
            raise ValueError(
                f"slot {self.key!r}: the spoken question recites its own "
                f"options {recited!r}. State the question; let the extraction "
                f"schema constrain the answer."
            )
        return self


class Mission(StrictModel):
    """A named, versioned set of slots. The only mission-specific artefact."""

    name: str = Field(min_length=1)
    version: int = Field(default=1, ge=1)
    slots: tuple[SlotSpec, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def _slot_keys_are_unique(self) -> "Mission":
        keys = [slot.key for slot in self.slots]
        duplicates = sorted({k for k in keys if keys.count(k) > 1})
        if duplicates:
            raise ValueError(f"duplicate slot keys: {duplicates}")
        return self

    def slot(self, key: str) -> SlotSpec:
        for slot in self.slots:
            if slot.key == key:
                return slot
        raise KeyError(f"mission {self.name!r} has no slot {key!r}")

    @property
    def required_keys(self) -> tuple[str, ...]:
        return tuple(slot.key for slot in self.slots if slot.required)


class BeliefState:
    """What is known, what has been genuinely asked, and what remains.

    Holds no opinion about order. The policy picks what to ask next by querying
    this; nothing here advances a cursor.
    """

    def __init__(self, mission: Mission) -> None:
        self.mission = mission
        self._values: dict[str, SlotValue] = {}
        self._asks: dict[str, list[AskRecord]] = {}

    # -- writing ---------------------------------------------------------

    def record_value(
        self,
        key: str,
        value: Any,
        evidence: tuple[Evidence, ...],
        *,
        log: UtteranceLog,
        recorded_at: float,
    ) -> SlotValue:
        """Store a value, refusing one the participant did not support.

        Raises `UnsupportedQuote` if any quote is absent from the utterance it
        names, and `ValueError` if the value is outside a closed option set.
        Both refusals leave the slot untouched: an unevidenced value is not a
        weaker value, it is no value.
        """
        slot = self.mission.slot(key)
        if not evidence:
            raise UnsupportedQuote(
                f"slot {key!r}: a value with no evidence cannot be stored"
            )
        for item in evidence:
            if not log.supports_quote(item.utterance_id, item.quote):
                raise UnsupportedQuote(
                    f"slot {key!r}: {item.quote!r} is not in utterance "
                    f"{item.utterance_id!r}"
                )
        if value is None and not slot.accepts_none:
            # A slot that cannot proceed without a value is the mission saying
            # the downstream store requires one. Accepting None here would push
            # the failure to the write, where it is a constraint violation with
            # no interview left to fix it. The mission resolves "not sure" to a
            # stated default before recording; it does not record nothing.
            raise ValueError(
                f"slot {key!r}: this slot does not accept a missing value; "
                "resolve the answer to a value the mission defines"
            )
        if slot.options is not None and value is not None:
            candidates = value if isinstance(value, (list, tuple)) else [value]
            unknown = [c for c in candidates if c not in slot.options]
            if unknown:
                raise ValueError(
                    f"slot {key!r}: {unknown!r} outside options {list(slot.options)}"
                )
        stored = SlotValue(value=value, evidence=tuple(evidence), recorded_at=recorded_at)
        self._values[key] = stored
        return stored

    def record_ask(self, key: str, utterance_id: str, *, log: UtteranceLog) -> AskRecord:
        """Note that the agent put this slot's question, and what was heard of it.

        Reads the delivery from the log rather than trusting a caller, and
        refuses an utterance still `pending`: whether it was heard is the one
        fact this record exists to carry, so recording it early would recreate
        the bug it prevents.
        """
        self.mission.slot(key)
        utterance = log.get(utterance_id)
        if utterance.speaker != "agent":
            raise ValueError(f"{utterance_id!r} is not an agent utterance")
        if utterance.delivery is None or utterance.delivery.outcome == "pending":
            raise ValueError(
                f"{utterance_id!r} has no settled delivery yet; resolve it "
                "before recording the ask"
            )
        record = AskRecord(
            utterance_id=utterance_id,
            at=utterance.started_at,
            heard_in_full=utterance.delivery.heard_in_full,
            outcome=utterance.delivery.outcome,
        )
        self._asks.setdefault(key, []).append(record)
        return record

    # -- reading ---------------------------------------------------------

    @property
    def values(self) -> Mapping[str, SlotValue]:
        return dict(self._values)

    def value(self, key: str) -> Optional[SlotValue]:
        return self._values.get(key)

    def asks(self, key: str) -> tuple[AskRecord, ...]:
        return tuple(self._asks.get(key, ()))

    def delivered_asks(self, key: str) -> int:
        """Attempts that reached the participant. The only ones that count."""
        return sum(1 for record in self._asks.get(key, ()) if record.heard_in_full)

    def status(self, key: str) -> SlotStatus:
        self.mission.slot(key)
        if key in self._values:
            return "answered"
        delivered = self.delivered_asks(key)
        if delivered >= self.mission.slot(key).max_delivered_asks:
            return "exhausted"
        if delivered > 0:
            return "awaiting_answer"
        return "unasked"

    def outstanding(self) -> tuple[str, ...]:
        """Required slots still owed an answer, in mission order.

        A slot whose question was cancelled before any audio played appears here
        as `unasked`, which is the fix: it goes back on the agenda instead of
        being silently counted as attempted.
        """
        return tuple(
            key
            for key in self.mission.required_keys
            if self.status(key) in ("unasked", "awaiting_answer")
        )

    def is_complete(self) -> bool:
        return not self.outstanding()

    def report(self) -> dict[str, str]:
        """Per-slot status, for a log line or an eval assertion."""
        return {slot.key: self.status(slot.key) for slot in self.mission.slots}
