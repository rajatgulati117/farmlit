"""The next move, and the two budgets that are counted differently.

The distinction these tests pin down is the one `agenda.py` did not have: a
slot's budget spends only on questions the participant heard, while the session
turn cap spends on every question put on the wire. Get it backwards in either
direction and you get a bot that abandons questions nobody heard, or one that
cannot be stopped.
"""

from __future__ import annotations

import pytest

from interview_service.dialogue import (
    Ask,
    BeliefState,
    Conclude,
    Conversation,
    Evidence,
    Mission,
    Policy,
    SlotSpec,
    Utterance,
    UtteranceLog,
)


class FakeClock:
    """A clock a test moves by hand, so audio timing is exact."""

    def __init__(self, now: float = 100.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> float:
        self.now += seconds
        return self.now


ALLERGIES = SlotSpec(
    key="allergies",
    goal="anything that must never reach the plate",
    ask="Are there any foods you have to avoid entirely?",
)
DISLIKES = SlotSpec(
    key="hard_dislikes",
    goal="foods they would rather never see",
    ask="Anything you would rather I never cooked?",
)
SPICE = SlotSpec(
    key="spice",
    goal="how hot they want everyday food",
    ask="How do you take your chillies at home?",
    options=("mild", "balanced", "fiery"),
)
NOTES = SlotSpec(
    key="open_notes",
    goal="anything else worth knowing",
    ask="Anything else I ought to know?",
    required=False,
)
MISSION = Mission(name="taste_profile", version=3, slots=(ALLERGIES, DISLIKES, SPICE, NOTES))


def delivered_ask(convo: Conversation, slot_key: str, clock: FakeClock) -> str:
    """Put a question and have the participant hear all of it."""
    utterance = convo.ask(slot_key, MISSION.slot(slot_key).ask)
    clock.advance(0.2)
    convo.audio_started()
    clock.advance(1.2)
    convo.audio_finished()
    return utterance.id


def cancelled_ask(convo: Conversation, slot_key: str, clock: FakeClock) -> str:
    """Put a question that never reaches the speaker."""
    utterance = convo.ask(slot_key, MISSION.slot(slot_key).ask)
    clock.advance(0.05)
    convo.interrupted("afterthought cancelled it")
    return utterance.id


def answer(convo: Conversation, slot_key: str, text: str, value: object) -> None:
    heard = convo.hear(text)
    convo.record(slot_key, value, (Evidence(utterance_id=heard.id, quote=text),))


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def convo(clock: FakeClock) -> Conversation:
    return Conversation(MISSION, policy=Policy(MISSION, clock=clock), clock=clock)


class TestTheAgendaIsAQueryOverTheRecord:
    def test_a_fresh_session_asks_the_first_required_slot(self, convo):
        decision = convo.decide()

        assert isinstance(decision, Ask)
        assert decision.slot_key == "allergies"
        assert decision.attempt == 1
        assert not decision.is_reask
        assert decision.reason == "required_slot_owed"

    def test_deciding_twice_with_nothing_changed_gives_the_same_answer(self, convo):
        """No cursor to advance, so asking again cannot move anything on."""
        first = convo.decide()
        second = convo.decide()

        assert first == second

    def test_an_answered_slot_drops_out_and_the_next_one_comes_up(
        self, convo, clock
    ):
        delivered_ask(convo, "allergies", clock)
        answer(convo, "allergies", "no allergies at all", [])

        decision = convo.decide()
        assert decision.slot_key == "hard_dislikes"

    def test_a_heard_question_with_no_value_yet_is_re_asked(self, convo, clock):
        delivered_ask(convo, "allergies", clock)
        convo.hear("sorry, could you say that again")

        decision = convo.decide()
        assert decision.slot_key == "allergies"
        assert decision.attempt == 2
        assert decision.is_reask

    def test_a_slot_out_of_heard_attempts_is_exhausted_and_skipped(
        self, convo, clock
    ):
        delivered_ask(convo, "allergies", clock)
        delivered_ask(convo, "allergies", clock)

        assert convo.state.status("allergies") == "exhausted"
        assert convo.decide().slot_key == "hard_dislikes"


class TestASlotsBudgetSpendsOnlyOnQuestionsThatWereHeard:
    def test_a_cancelled_question_costs_the_slot_nothing(self, convo, clock):
        cancelled_ask(convo, "allergies", clock)

        decision = convo.decide()
        assert decision.slot_key == "allergies"
        assert decision.attempt == 1
        assert not decision.is_reask

    def test_many_cancelled_questions_never_exhaust_a_slot(self, convo, clock):
        for _ in range(6):
            cancelled_ask(convo, "allergies", clock)

        assert convo.state.delivered_asks("allergies") == 0
        assert convo.state.status("allergies") == "unasked"

    def test_a_truncated_question_was_partly_heard_but_still_owed(
        self, convo, clock
    ):
        convo.ask("allergies", ALLERGIES.ask)
        clock.advance(0.2)
        convo.audio_started()
        clock.advance(0.4)
        convo.interrupted("participant spoke over it")

        # Partly heard is not heard: the slot stays owed, and the re-ask is
        # still attempt one, because re-asking is the only way to finish it.
        assert convo.state.delivered_asks("allergies") == 0
        decision = convo.decide()
        assert decision.slot_key == "allergies"
        assert decision.attempt == 1


class TestTheTurnCapSpendsOnEveryQuestionPutOnTheWire:
    def test_cancelled_questions_do_count_against_the_session(self, clock):
        """Otherwise a pipeline cancelling its own audio never terminates."""
        convo = Conversation(
            MISSION, policy=Policy(MISSION, max_turns=4, clock=clock), clock=clock
        )
        for _ in range(4):
            cancelled_ask(convo, "allergies", clock)

        decision = convo.decide()
        assert isinstance(decision, Conclude)
        assert decision.reason == "turn_cap"
        assert not decision.is_success

    def test_a_guard_firing_is_not_completion(self, clock):
        convo = Conversation(
            MISSION, policy=Policy(MISSION, max_turns=2, clock=clock), clock=clock
        )
        for _ in range(2):
            cancelled_ask(convo, "allergies", clock)

        assert isinstance(convo.decide(), Conclude)
        assert not convo.is_complete()
        assert convo.state.outstanding() == ("allergies", "hard_dislikes", "spice")

    def test_an_acknowledgement_is_not_a_question_and_does_not_count(
        self, convo, clock
    ):
        convo.say("Beautifully done.")
        clock.advance(0.2)
        convo.audio_started()
        clock.advance(0.8)
        convo.audio_finished()

        assert Policy.asks_issued(convo.log) == 0

    def test_what_the_participant_says_does_not_count(self, convo):
        convo.hear("no allergies")
        convo.hear("and nothing I dislike")

        assert Policy.asks_issued(convo.log) == 0

    def test_a_time_budget_stops_a_session_that_is_still_owed_slots(self, clock):
        convo = Conversation(
            MISSION,
            policy=Policy(MISSION, time_budget_s=60.0, clock=clock),
            clock=clock,
        )
        delivered_ask(convo, "allergies", clock)
        clock.advance(120.0)

        decision = convo.decide()
        assert isinstance(decision, Conclude)
        assert decision.reason == "time_budget"

    def test_the_clock_starts_at_the_first_utterance_not_at_construction(
        self, clock
    ):
        policy = Policy(MISSION, time_budget_s=60.0, clock=clock)
        empty = UtteranceLog()

        clock.advance(500.0)
        assert policy.elapsed(empty) == 0.0
        assert isinstance(policy.decide(BeliefState(MISSION), empty), Ask)


class TestOptionalSlotsComeLastAndAreLostFirst:
    def _settle_everything_required(self, convo, clock):
        delivered_ask(convo, "allergies", clock)
        answer(convo, "allergies", "none that I know of", [])
        delivered_ask(convo, "hard_dislikes", clock)
        answer(convo, "hard_dislikes", "no bhindi please", ["bhindi"])
        delivered_ask(convo, "spice", clock)
        answer(convo, "spice", "keep it balanced at home", "balanced")

    def test_an_optional_slot_waits_for_every_required_one(self, convo, clock):
        assert convo.decide().slot_key == "allergies"
        self._settle_everything_required(convo, clock)

        decision = convo.decide()
        assert decision.slot_key == "open_notes"
        assert decision.reason == "optional_slot_open"

    def test_required_slots_being_settled_is_already_completion(
        self, convo, clock
    ):
        self._settle_everything_required(convo, clock)

        # The optional slot is still worth asking, but the mission is done:
        # a turn cap firing here loses nothing that was required.
        assert convo.is_complete()
        assert isinstance(convo.decide(), Ask)

    def test_with_everything_settled_the_session_concludes_successfully(
        self, convo, clock
    ):
        self._settle_everything_required(convo, clock)
        delivered_ask(convo, "open_notes", clock)
        answer(convo, "open_notes", "nothing else comes to mind", None)

        decision = convo.decide()
        assert isinstance(decision, Conclude)
        assert decision.reason == "all_slots_settled"
        assert decision.is_success


class TestAPolicyIsWellFormed:
    def test_a_session_must_allow_at_least_one_question(self):
        with pytest.raises(ValueError, match="max_turns must be positive"):
            Policy(MISSION, max_turns=0)

    def test_a_time_budget_must_be_positive_when_given(self):
        with pytest.raises(ValueError, match="time_budget_s must be positive"):
            Policy(MISSION, time_budget_s=0.0)

    def test_an_unsettled_question_blocks_the_next_decision(self, convo):
        convo.ask("allergies", ALLERGIES.ask)

        with pytest.raises(RuntimeError, match="still being spoken"):
            convo.decide()

    def test_asks_issued_reads_the_log_and_needs_no_counter(self, clock):
        log = UtteranceLog()
        log.append(
            Utterance(id="u1", speaker="participant", text="hello", started_at=1.0)
        )
        assert Policy.asks_issued(log) == 0
