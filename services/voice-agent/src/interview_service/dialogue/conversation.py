"""One interview in progress: the log, the belief state, and the policy wired up.

Why this module exists
----------------------
The other four modules each hold one idea and deliberately know nothing about
the rest. Something has to join them, and the joint is where the 2026-11-27 bug
actually lived: the log knew a question had been cancelled, the agenda counted
it as attempted anyway, and nothing connected the two facts.

`Conversation` is that connection, and it is small on purpose. Its one real
behaviour is that an ask reaches the belief state only when the delivery
settles, never when the question is chosen -- so "asked" cannot drift from
"heard" by construction, in any transport, for any mission.

What it is not
--------------
It calls no model and owns no audio. A transport drives it with four audio
events and one transcript method; an extraction step hands it values with
evidence. It never invents either, so a console, a websocket voice pipeline and
a timed test fixture can drive the identical object and the identical rules.
"""

from __future__ import annotations

import time
from typing import Any, Callable, Optional

from .delivery import DeliveryTracker
from .mission import BeliefState, Evidence, Mission, SlotValue
from .policy import Decision, Policy
from .utterances import Utterance, UtteranceLog, UtteranceSource


class Conversation:
    def __init__(
        self,
        mission: Mission,
        *,
        policy: Optional[Policy] = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.mission = mission
        self.log = UtteranceLog()
        self.state = BeliefState(mission)
        self.policy = policy or Policy(mission, clock=clock)
        self.tracker = DeliveryTracker(
            self.log, clock=clock, on_settled=self._record_settled_ask
        )
        self._clock = clock
        self._agent_count = 0
        self._participant_count = 0

    # -- deciding --------------------------------------------------------

    def decide(self, *, now: Optional[float] = None) -> Decision:
        """The next move. Refuses while the agent is still mid-utterance."""
        if self.tracker.in_flight is not None:
            raise RuntimeError(
                f"{self.tracker.in_flight!r} has not settled; a second move "
                "cannot be chosen while the first is still being spoken"
            )
        return self.policy.decide(self.state, self.log, now=now)

    def is_complete(self) -> bool:
        """Every required slot answered or exhausted. Guards are not completion."""
        return self.state.is_complete()

    # -- the agent speaking ----------------------------------------------

    def ask(
        self,
        slot_key: str,
        text: str,
        *,
        utterance_id: Optional[str] = None,
        at: Optional[float] = None,
    ) -> Utterance:
        """Speak a question for a slot. Nothing is counted until it is heard."""
        self.mission.slot(slot_key)
        return self.tracker.begin(
            utterance_id or self._next_agent_id(),
            text,
            asks_slot=slot_key,
            at=at,
        )

    def say(
        self,
        text: str,
        *,
        utterance_id: Optional[str] = None,
        at: Optional[float] = None,
    ) -> Utterance:
        """Speak something that asks nothing: a greeting, an acknowledgement."""
        return self.tracker.begin(
            utterance_id or self._next_agent_id(), text, at=at
        )

    def audio_started(self, at: Optional[float] = None) -> bool:
        return self.tracker.audio_started(at)

    def audio_finished(self, at: Optional[float] = None) -> Optional[Utterance]:
        return self.tracker.audio_finished(at)

    def interrupted(
        self, reason: str, *, at: Optional[float] = None
    ) -> Optional[Utterance]:
        return self.tracker.interrupted(reason, at=at)

    # -- the participant speaking ----------------------------------------

    def hear(
        self,
        text: str,
        *,
        utterance_id: Optional[str] = None,
        at: Optional[float] = None,
        source: Optional[UtteranceSource] = None,
        continues: Optional[str] = None,
        supersedes: Optional[str] = None,
    ) -> Utterance:
        """Record something the participant said.

        `continues` is for the afterthought and the late ASR final -- the words
        that arrive after a turn was submitted and belong to it. `supersedes` is
        for a correction. Both keep the original in the log; neither discards
        anything, because a quote the extraction step cites has to still be
        there to verify.
        """
        return self.log.append(
            Utterance(
                id=utterance_id or self._next_participant_id(),
                speaker="participant",
                text=text,
                started_at=self._clock() if at is None else at,
                source=source,
                continues=continues,
                supersedes=supersedes,
            )
        )

    # -- learning something ----------------------------------------------

    def record(
        self,
        slot_key: str,
        value: Any,
        evidence: tuple[Evidence, ...],
        *,
        at: Optional[float] = None,
    ) -> SlotValue:
        """Store an extracted value, if the participant actually said it.

        Raises `UnsupportedQuote` when a cited quote is absent from the
        utterance it names. The refusal is the feature: an extraction step that
        hallucinates an enum value fails here rather than writing it to a
        profile.
        """
        return self.state.record_value(
            slot_key,
            value,
            evidence,
            log=self.log,
            recorded_at=self._clock() if at is None else at,
        )

    # -- internals -------------------------------------------------------

    def _record_settled_ask(self, utterance: Utterance) -> None:
        """The single wire between what was heard and what counts as asked."""
        if utterance.asks_slot is None:
            return
        self.state.record_ask(utterance.asks_slot, utterance.id, log=self.log)

    def _next_agent_id(self) -> str:
        self._agent_count += 1
        return f"a{self._agent_count}"

    def _next_participant_id(self) -> str:
        self._participant_count += 1
        return f"u{self._participant_count}"
