"""The bridge between a speech pipeline's audio events and the log's record.

Why this module exists
----------------------
`UtteranceLog` can record that a question was cancelled before the participant
heard it, and `BeliefState` refuses to count such a question as an attempt.
Neither of them knows when that happened: the facts arrive as audio events from
a transport -- playback began, playback finished, the participant interrupted --
and something has to turn those into one settled `Delivery`.

That is this module's whole job, and it is deliberately the only part of the
engine that thinks in terms of audio at all. It imports nothing from Pipecat,
takes no frames, and holds no sockets; a transport calls four methods on it and
the log ends up truthful. A test can therefore drive a full interruption without
a microphone, which is what the 2026-11-27 regression tests needed and could not
have.

Wiring note for a Pipecat transport
-----------------------------------
Map `audio_started` / `audio_finished` to `BotStartedSpeakingFrame` and
`BotStoppedSpeakingFrame`, which bracket one spoken utterance. Do **not** map
them to `TTSStartedFrame` / `TTSStoppedFrame`: those fire once per synthesis
chunk, so a two-sentence question would settle as delivered halfway through and
the second sentence would play after the record said it was over.
"""

from __future__ import annotations

import time
from typing import Callable, Optional

from .utterances import Delivery, Utterance, UtteranceLog


class DeliveryTracker:
    """Owns the audio lifecycle of the one agent utterance now in flight.

    Only one utterance can be in flight at a time, because only one thing can be
    coming out of the speaker. Starting a second while the first is unsettled is
    a programming error and raises, rather than quietly leaving a `pending`
    delivery in the log forever -- a `pending` delivery is exactly what
    `BeliefState.record_ask` refuses to accept, so the failure would otherwise
    surface much later and somewhere else.
    """

    def __init__(
        self,
        log: UtteranceLog,
        *,
        clock: Callable[[], float] = time.monotonic,
        on_settled: Optional[Callable[[Utterance], None]] = None,
    ) -> None:
        self.log = log
        self._clock = clock
        self._on_settled = on_settled
        self._in_flight: Optional[str] = None
        self._audio_started_at: Optional[float] = None

    # -- state -----------------------------------------------------------

    @property
    def in_flight(self) -> Optional[str]:
        """The id of the agent utterance whose delivery is not yet settled."""
        return self._in_flight

    @property
    def is_speaking(self) -> bool:
        """True once audio for the in-flight utterance has actually begun."""
        return self._in_flight is not None and self._audio_started_at is not None

    # -- the lifecycle ---------------------------------------------------

    def begin(
        self,
        utterance_id: str,
        text: str,
        *,
        asks_slot: Optional[str] = None,
        at: Optional[float] = None,
    ) -> Utterance:
        """Hand an utterance to the speaker. Nothing is heard yet."""
        if self._in_flight is not None:
            raise RuntimeError(
                f"{self._in_flight!r} is still in flight; settle its delivery "
                f"before speaking {utterance_id!r}"
            )
        started_at = self._clock() if at is None else at
        utterance = self.log.append(
            Utterance(
                id=utterance_id,
                speaker="agent",
                text=text,
                started_at=started_at,
                asks_slot=asks_slot,
                delivery=Delivery(),
            )
        )
        self._in_flight = utterance_id
        self._audio_started_at = None
        return utterance

    def audio_started(self, at: Optional[float] = None) -> bool:
        """Note that playback has begun. Repeat calls keep the first instant.

        Returns False when there is nothing in flight. A transport that emits a
        start event for audio we never queued is reporting someone else's
        speech, and swallowing it is safer than raising inside a frame handler.
        """
        if self._in_flight is None:
            return False
        if self._audio_started_at is None:
            self._audio_started_at = self._clock() if at is None else at
        return True

    def audio_finished(self, at: Optional[float] = None) -> Optional[Utterance]:
        """Settle the in-flight utterance as fully heard.

        Returns None when nothing is in flight -- duplicate stop events are a
        known property of real transports, not a logic error. An utterance that
        finishes without ever having started playing settles as `cancelled`:
        silence played to completion is still silence.
        """
        if self._in_flight is None:
            return None
        if self._audio_started_at is None:
            return self._settle("cancelled", cancel_reason="no audio ever played")
        return self._settle(
            "delivered",
            audio_started_at=self._audio_started_at,
            audio_ended_at=self._clock() if at is None else at,
        )

    def interrupted(
        self,
        reason: str,
        *,
        at: Optional[float] = None,
    ) -> Optional[Utterance]:
        """Settle the in-flight utterance as cut short, or as never heard.

        The distinction is the point. If audio had begun, the participant heard
        part of a question and it settles as `truncated`; if it had not, they
        heard nothing and it settles as `cancelled`, which leaves the slot
        unasked and owed. Both are recorded with the reason the transport gave,
        because "the participant talked over it" and "the pipeline was torn
        down" look identical in the state and read very differently in a log.
        """
        if self._in_flight is None:
            return None
        if self._audio_started_at is None:
            return self._settle("cancelled", cancel_reason=reason)
        return self._settle(
            "truncated",
            audio_started_at=self._audio_started_at,
            audio_ended_at=self._clock() if at is None else at,
            cancel_reason=reason,
        )

    def _settle(
        self,
        outcome: str,
        *,
        audio_started_at: Optional[float] = None,
        audio_ended_at: Optional[float] = None,
        cancel_reason: Optional[str] = None,
    ) -> Utterance:
        utterance_id = self._in_flight
        assert utterance_id is not None  # guarded by every caller
        settled = self.log.resolve_delivery(
            utterance_id,
            outcome,  # type: ignore[arg-type]
            audio_started_at=audio_started_at,
            audio_ended_at=audio_ended_at,
            cancel_reason=cancel_reason,
        )
        self._in_flight = None
        self._audio_started_at = None
        if self._on_settled is not None:
            self._on_settled(settled)
        return settled
