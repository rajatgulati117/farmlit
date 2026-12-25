"""What to do next, decided from the record rather than from a cursor.

Why this module exists
----------------------
`agenda.py` walks a list: it holds a position, advances it, and an item the
cursor has passed is behind us whatever happened to it. That is why a question
nobody heard could be left behind, and why an interview could report itself
finished with four required fields empty.

This module replaces the cursor with a query. Nothing here is advanced or
consumed; `decide` reads the belief state and the log and answers the same
question from scratch every time it is called. Ask the same question twice with
nothing changed in between and you get the same answer -- which is what makes
the decision testable, and what makes a cancelled question come back on its own
rather than needing something to notice and put it back.

Two budgets, counted differently
--------------------------------
A slot's own budget (`max_delivered_asks`) counts questions the participant
*heard*, so re-asking after an interruption is free and nagging is not. The
session's turn cap counts questions *issued*, heard or not, because a loop that
cancels its own audio forever would otherwise never terminate. Conflating the
two gives you either a bot that gives up on questions nobody heard or a bot that
cannot be stopped.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Callable, Optional, Union

from .mission import BeliefState, Mission, SlotSpec
from .utterances import UtteranceLog


@dataclass(frozen=True)
class Ask:
    """Put this slot's question to the participant."""

    slot: SlotSpec
    attempt: int
    is_reask: bool
    reason: str

    @property
    def slot_key(self) -> str:
        return self.slot.key


@dataclass(frozen=True)
class Conclude:
    """Stop asking. `reason` says whether that is success or a guard firing."""

    reason: str

    @property
    def is_success(self) -> bool:
        return self.reason == "all_slots_settled"


Decision = Union[Ask, Conclude]


class Policy:
    """Chooses the next move for any mission, from the record alone."""

    def __init__(
        self,
        mission: Mission,
        *,
        max_turns: int = 24,
        time_budget_s: Optional[float] = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if max_turns < 1:
            raise ValueError("max_turns must be positive")
        if time_budget_s is not None and time_budget_s <= 0:
            raise ValueError("time_budget_s must be positive when given")
        self.mission = mission
        self.max_turns = max_turns
        self.time_budget_s = time_budget_s
        self._clock = clock

    # -- counting --------------------------------------------------------

    @staticmethod
    def asks_issued(log: UtteranceLog) -> int:
        """Questions put on the wire, whether or not anyone heard them.

        Read off the log instead of kept in a counter on purpose: a counter is
        incremented by whoever remembers to, and the one in `engine.py` was
        incremented at selection time, before any audio existed.
        """
        return sum(
            1
            for utterance in log
            if utterance.speaker == "agent" and utterance.asks_slot is not None
        )

    def elapsed(self, log: UtteranceLog, *, now: Optional[float] = None) -> float:
        """Seconds since the first thing anyone said. Zero for an empty log."""
        first = next(iter(log), None)
        if first is None:
            return 0.0
        return (self._clock() if now is None else now) - first.started_at

    # -- the decision ----------------------------------------------------

    def decide(
        self,
        state: BeliefState,
        log: UtteranceLog,
        *,
        now: Optional[float] = None,
    ) -> Decision:
        """The next move, recomputed from the record every time.

        Guards are checked before the agenda so that a session which has run out
        of turns or time stops even with slots still owed -- and says which
        guard stopped it, because "we covered everything" and "we gave up" are
        the same silence to a participant and must not be the same line in a
        report.
        """
        if self.asks_issued(log) >= self.max_turns:
            return Conclude("turn_cap")
        if (
            self.time_budget_s is not None
            and self.elapsed(log, now=now) >= self.time_budget_s
        ):
            return Conclude("time_budget")

        owed = state.outstanding()
        if owed:
            key = owed[0]
            delivered = state.delivered_asks(key)
            return Ask(
                slot=self.mission.slot(key),
                attempt=delivered + 1,
                is_reask=delivered > 0,
                reason="required_slot_owed",
            )

        optional = self._next_optional(state)
        if optional is not None:
            return Ask(
                slot=optional,
                attempt=state.delivered_asks(optional.key) + 1,
                is_reask=state.delivered_asks(optional.key) > 0,
                reason="optional_slot_open",
            )

        return Conclude("all_slots_settled")

    def _next_optional(self, state: BeliefState) -> Optional[SlotSpec]:
        """The first optional slot still worth a question.

        Optional slots are asked only once every required slot is settled, so a
        nice-to-have can never crowd out an allergy. They come last in the
        session and are the first thing a turn cap or a time budget cuts, which
        is the correct order to lose things in.
        """
        for slot in self.mission.slots:
            if slot.required:
                continue
            if state.status(slot.key) in ("unasked", "awaiting_answer"):
                return slot
        return None
