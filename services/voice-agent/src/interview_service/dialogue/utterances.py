"""The utterance log: every word either party said, and what was actually heard.

Two commitments shape this module.

**Nothing spoken is thrown away.** The log is append-only. Late ASR finals,
afterthoughts and corrections are *appended* and linked to what they revise;
they never overwrite it. When a participant says "no mushrooms -- actually,
mushrooms are fine", both halves survive in the log, and `effective_text`
tells you how to read them. The log is the source of final truth, so anything
that would discard a word has to be expressible as a link instead.

**A question is not asked until the participant heard it.** The live run of
2026-11-27 generated all seven questions and played three. The other four were
cancelled mid-audio by interruptions the participant's own afterthoughts
triggered -- and the brain counted them as asked, because the only thing it
tracked was whether it had *generated* them (`agenda.py` increments `attempts`
at selection time). It then filled four slots with invented values and reported
`interview_status: "completed"`. Every agent utterance here therefore carries a
`Delivery`, and `Delivery.heard_in_full` is the only thing downstream is allowed
to read as "they heard the question".

Timestamps are `time.monotonic()` seconds, matching `voice.py`. They are
comparable within one session and meaningless across sessions, which is what
turn-taking arithmetic needs; wall-clock time belongs in persistence, not here.
"""

from __future__ import annotations

from typing import Iterator, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator


Speaker = Literal["participant", "agent"]

# What became of an agent utterance's audio.
#
#   pending    queued or mid-flight; outcome not yet known
#   delivered  audio played to completion
#   truncated  audio started, then stopped early (they heard some of it)
#   cancelled  audio never started (they heard none of it)
#
# `truncated` is deliberately distinct from both neighbours. It is not
# `delivered`, because half a question is not a question; it is not `cancelled`,
# because the participant did hear something and a verbatim re-ask will sound
# broken to them.
DeliveryOutcome = Literal["pending", "delivered", "truncated", "cancelled"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class UtteranceSource(StrictModel):
    """Where a participant utterance came from, for auditing a bad extraction.

    `request_id` is the provider's own id. Sarvam STT holds one websocket for a
    whole call and reports a single request id across every transcript in it, so
    this identifies the *connection*, not the utterance -- useful for a support
    ticket, useless for telling two answers apart.
    """

    provider: str = Field(description="e.g. 'sarvam'")
    model: Optional[str] = Field(default=None, description="e.g. 'saaras:v3'")
    request_id: Optional[str] = None
    is_final: bool = Field(
        default=True,
        description="False for an interim hypothesis. Interim text must never "
        "reach a slot value; it exists so a late final can be linked to it.",
    )
    language: Optional[str] = None
    processing_ms: Optional[float] = None
    confidence: Optional[float] = None


class Delivery(StrictModel):
    """What the participant actually heard of one agent utterance."""

    outcome: DeliveryOutcome = "pending"
    audio_started_at: Optional[float] = None
    audio_ended_at: Optional[float] = None
    cancel_reason: Optional[str] = Field(
        default=None,
        description="Why the audio stopped: 'interruption', 'barge_in', "
        "'session_closed'. Free text; read by humans, not by the policy.",
    )

    @model_validator(mode="after")
    def _outcome_matches_the_audio_timeline(self) -> "Delivery":
        started = self.audio_started_at is not None
        if self.outcome == "cancelled" and started:
            raise ValueError(
                "a cancelled utterance never started playing, so "
                "audio_started_at must be None"
            )
        if self.outcome in ("delivered", "truncated") and not started:
            raise ValueError(
                f"outcome={self.outcome!r} claims the participant heard audio, "
                "so audio_started_at is required"
            )
        if self.outcome == "delivered" and self.audio_ended_at is None:
            raise ValueError(
                "a delivered utterance played to completion, so audio_ended_at "
                "is required"
            )
        return self

    @property
    def heard_in_full(self) -> bool:
        """The only basis on which a question counts as asked."""
        return self.outcome == "delivered"

    @property
    def heard_anything(self) -> bool:
        """They heard some audio. Governs phrasing of a re-ask, not completion."""
        return self.outcome in ("delivered", "truncated")


class Utterance(StrictModel):
    """One contribution to the conversation. Immutable except for delivery."""

    id: str
    speaker: Speaker
    text: str
    started_at: float
    ended_at: Optional[float] = None

    source: Optional[UtteranceSource] = Field(
        default=None, description="Participant utterances only."
    )
    delivery: Optional[Delivery] = Field(
        default=None, description="Agent utterances only; required for them."
    )

    continues: Optional[str] = Field(
        default=None,
        description="Id of the utterance this one appends to -- a late ASR "
        "final, or an afterthought arriving just after a turn was submitted. "
        "The pair reads as one answer and neither half is discarded.",
    )
    supersedes: Optional[str] = Field(
        default=None,
        description="Id of the utterance this one corrects. The superseded "
        "text stays in the log; only `effective_text` stops reading it.",
    )
    asks_slot: Optional[str] = Field(
        default=None,
        description="For an agent utterance that puts a mission slot's question "
        "to the participant: that slot's key.",
    )

    @model_validator(mode="after")
    def _speaker_carries_the_right_metadata(self) -> "Utterance":
        if self.speaker == "agent":
            if self.delivery is None:
                raise ValueError(
                    "an agent utterance needs a Delivery: whether the "
                    "participant heard it is not optional information"
                )
            if self.source is not None:
                raise ValueError("source describes ASR and belongs to participant utterances")
        else:
            if self.delivery is not None:
                raise ValueError("participant utterances have no delivery")
            if self.asks_slot is not None:
                raise ValueError("only an agent utterance can ask a slot's question")
        if self.continues is not None and self.supersedes is not None:
            raise ValueError(
                "an utterance either extends an earlier one or replaces it, "
                "not both"
            )
        if self.continues == self.id or self.supersedes == self.id:
            raise ValueError("an utterance cannot link to itself")
        return self


class UtteranceLog:
    """Append-only record of a session, in arrival order.

    One mutation is permitted and no others: `resolve_delivery` moves an agent
    utterance's outcome off `pending` once the audio finishes or is cut off.
    That fact is not knowable when the utterance is created, and pretending
    otherwise is what produced the 2026-11-27 failure. Text is never edited.
    """

    def __init__(self) -> None:
        self._utterances: list[Utterance] = []
        self._by_id: dict[str, Utterance] = {}

    # -- writing ---------------------------------------------------------

    def append(self, utterance: Utterance) -> Utterance:
        if utterance.id in self._by_id:
            raise ValueError(f"utterance id {utterance.id!r} is already in the log")
        for field in ("continues", "supersedes"):
            ref = getattr(utterance, field)
            if ref is not None and ref not in self._by_id:
                raise ValueError(
                    f"{field}={ref!r} does not name an utterance in the log"
                )
        self._utterances.append(utterance)
        self._by_id[utterance.id] = utterance
        return utterance

    def resolve_delivery(
        self,
        utterance_id: str,
        outcome: DeliveryOutcome,
        *,
        audio_started_at: Optional[float] = None,
        audio_ended_at: Optional[float] = None,
        cancel_reason: Optional[str] = None,
    ) -> Utterance:
        """Record what became of an agent utterance's audio."""
        utterance = self.get(utterance_id)
        if utterance.delivery is None:
            raise ValueError(
                f"{utterance_id!r} is a participant utterance and has no delivery"
            )
        if utterance.delivery.outcome != "pending":
            raise ValueError(
                f"{utterance_id!r} already resolved as "
                f"{utterance.delivery.outcome!r}; delivery is recorded once"
            )
        resolved = utterance.model_copy(
            update={
                "delivery": Delivery(
                    outcome=outcome,
                    audio_started_at=audio_started_at
                    if audio_started_at is not None
                    else utterance.delivery.audio_started_at,
                    audio_ended_at=audio_ended_at,
                    cancel_reason=cancel_reason,
                )
            }
        )
        index = self._utterances.index(utterance)
        self._utterances[index] = resolved
        self._by_id[utterance_id] = resolved
        return resolved

    # -- reading ---------------------------------------------------------

    def get(self, utterance_id: str) -> Utterance:
        try:
            return self._by_id[utterance_id]
        except KeyError:
            raise KeyError(f"no utterance {utterance_id!r} in the log") from None

    def __iter__(self) -> Iterator[Utterance]:
        return iter(tuple(self._utterances))

    def __len__(self) -> int:
        return len(self._utterances)

    def by_speaker(self, speaker: Speaker) -> tuple[Utterance, ...]:
        return tuple(u for u in self._utterances if u.speaker == speaker)

    def superseded_ids(self) -> frozenset[str]:
        return frozenset(
            u.supersedes for u in self._utterances if u.supersedes is not None
        )

    def continuations_of(self, utterance_id: str) -> tuple[Utterance, ...]:
        return tuple(u for u in self._utterances if u.continues == utterance_id)

    def effective_text(self, utterance_id: str) -> str:
        """The utterance plus anything appended to it, as one reading.

        Follows `continues` chains transitively, so a turn that collected three
        afterthoughts reads as one answer. A continuation that supersedes
        nothing adds to the text; a *superseding* utterance replaces it.
        """
        utterance = self.get(utterance_id)
        replacements = [
            u for u in self._utterances if u.supersedes == utterance_id
        ]
        if replacements:
            # Last correction wins, and the original stays in the log.
            return self.effective_text(replacements[-1].id)
        parts = [utterance.text]
        for continuation in self.continuations_of(utterance_id):
            parts.append(self.effective_text(continuation.id))
        return " ".join(part for part in parts if part)

    def participant_transcript(self) -> str:
        """Everything the participant said, superseded text excluded."""
        superseded = self.superseded_ids()
        return "\n".join(
            self.effective_text(u.id)
            for u in self._utterances
            if u.speaker == "participant"
            and u.id not in superseded
            and u.continues is None
            and (u.source is None or u.source.is_final)
        )

    def supports_quote(self, utterance_id: str, quote: str) -> bool:
        """Did this utterance actually contain this text?

        The foundation of the no-invention gate. A value whose quote fails here
        was not said, whatever the model asserted. Comparison is on whitespace-
        collapsed text and is otherwise exact: no fuzzy matching, because the
        failure this guards against -- 'tinta' reaching the profile as a
        disliked food -- looks exactly like a near miss.
        """
        if not quote.strip():
            return False
        haystack = " ".join(self.effective_text(utterance_id).split())
        needle = " ".join(quote.split())
        return needle in haystack
