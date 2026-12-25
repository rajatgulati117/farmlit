"""The mission spec: evidence-bound values, and completion that counts only
questions the participant heard."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from interview_service.dialogue import (
    BeliefState,
    Delivery,
    Evidence,
    Mission,
    SlotSpec,
    SlotValue,
    UnsupportedQuote,
    Utterance,
    UtteranceLog,
)


ADVENTUROUSNESS = SlotSpec(
    key="adventurousness",
    goal="Gauge how willing they are to try food they have not had before.",
    ask="How adventurous are you with food you have not tried before?",
    options=("low", "some", "high"),
)
DISLIKES = SlotSpec(
    key="hard_dislikes",
    goal="Capture ingredients the person does not want served.",
    ask="Are there ingredients or dishes you would rather not be served?",
)
MISSION = Mission(name="taste_profile", version=3, slots=(DISLIKES, ADVENTUROUSNESS))


def spoken(log: UtteranceLog, uid: str, text: str, at: float = 1.0) -> Utterance:
    return log.append(
        Utterance(id=uid, speaker="participant", text=text, started_at=at)
    )


def asked(
    log: UtteranceLog, uid: str, slot: str, text: str, outcome: str, at: float = 1.0
) -> Utterance:
    log.append(
        Utterance(
            id=uid,
            speaker="agent",
            text=text,
            started_at=at,
            asks_slot=slot,
            delivery=Delivery(),
        )
    )
    if outcome == "delivered":
        return log.resolve_delivery(uid, "delivered", audio_started_at=at, audio_ended_at=at + 2)
    if outcome == "truncated":
        return log.resolve_delivery(uid, "truncated", audio_started_at=at)
    return log.resolve_delivery(uid, "cancelled", cancel_reason="interruption")


class TestTheSpokenQuestionNeverRecitesItsOptions:
    def test_a_question_reading_its_enum_aloud_is_refused(self):
        with pytest.raises(ValidationError, match="recites its own"):
            SlotSpec(
                key="adventurousness",
                goal="g",
                ask="How open are you to unfamiliar dishes: low, some, or high?",
                options=("low", "some", "high"),
            )

    def test_the_check_ignores_case(self):
        with pytest.raises(ValidationError, match="recites its own"):
            SlotSpec(key="k", goal="g", ask="Is it High?", options=("high",))

    def test_a_slot_without_options_is_unconstrained(self):
        assert SlotSpec(key="k", goal="g", ask="Tell me about low tide").options is None


class TestAMissionIsWellFormed:
    def test_duplicate_slot_keys_are_refused(self):
        with pytest.raises(ValidationError, match="duplicate slot keys"):
            Mission(name="m", slots=(DISLIKES, DISLIKES))

    def test_an_unknown_slot_is_a_key_error(self):
        with pytest.raises(KeyError, match="no slot"):
            MISSION.slot("nonexistent")

    def test_required_keys_are_in_mission_order(self):
        optional = SlotSpec(key="extra", goal="g", ask="Anything else?", required=False)
        mission = Mission(name="m", slots=(DISLIKES, optional, ADVENTUROUSNESS))
        assert mission.required_keys == ("hard_dislikes", "adventurousness")


class TestASlotThatCannotProceedWithoutAValue:
    """`accepts_none=False` is a mission holding a downstream store's line."""

    REQUIRED_VALUE = SlotSpec(
        key="spice_level",
        goal="how hot they want everyday food",
        ask="How hot do you like your everyday food?",
        accepts_none=False,
    )

    def test_a_missing_value_is_refused(self):
        mission = Mission(name="m", slots=(self.REQUIRED_VALUE,))
        state = BeliefState(mission)
        log = UtteranceLog()
        spoken(log, "u1", "I really could not tell you")

        with pytest.raises(ValueError, match="does not accept a missing value"):
            state.record_value(
                "spice_level",
                None,
                (Evidence(utterance_id="u1", quote="could not tell you"),),
                log=log,
                recorded_at=2.0,
            )
        # Refused, so the slot is still owed rather than answered with nothing.
        assert state.status("spice_level") == "unasked"

    def test_a_slot_that_accepts_none_stores_it(self):
        state = BeliefState(MISSION)
        log = UtteranceLog()
        spoken(log, "u1", "nothing at all, I eat everything")

        state.record_value(
            "hard_dislikes",
            None,
            (Evidence(utterance_id="u1", quote="nothing at all", basis="negated"),),
            log=log,
            recorded_at=2.0,
        )
        assert state.status("hard_dislikes") == "answered"


class TestAValueMustCiteEvidence:
    def test_a_value_with_no_evidence_cannot_be_constructed(self):
        with pytest.raises(ValidationError):
            SlotValue(value="high", evidence=(), recorded_at=1.0)

    def test_a_blank_quote_is_not_evidence(self):
        with pytest.raises(ValidationError):
            Evidence(utterance_id="u1", quote="")

    def test_a_quote_the_participant_never_said_is_refused(self):
        """The 2026-11-27 run stored 'some' for adventurousness unprompted."""
        log = UtteranceLog()
        spoken(log, "u1", "I mostly stick to what I know")
        state = BeliefState(MISSION)
        with pytest.raises(UnsupportedQuote, match="not in utterance"):
            state.record_value(
                "adventurousness",
                "some",
                (Evidence(utterance_id="u1", quote="some"),),
                log=log,
                recorded_at=2.0,
            )
        assert state.value("adventurousness") is None
        assert state.status("adventurousness") == "unasked"

    def test_a_supported_quote_stores_the_value(self):
        log = UtteranceLog()
        spoken(log, "u1", "I rarely try new things, low for me")
        state = BeliefState(MISSION)
        stored = state.record_value(
            "adventurousness",
            "low",
            (Evidence(utterance_id="u1", quote="rarely try new things"),),
            log=log,
            recorded_at=2.0,
        )
        assert stored.value == "low"
        assert state.status("adventurousness") == "answered"

    def test_a_value_outside_a_closed_option_set_is_refused(self):
        log = UtteranceLog()
        spoken(log, "u1", "quite adventurous actually")
        state = BeliefState(MISSION)
        with pytest.raises(ValueError, match="outside options"):
            state.record_value(
                "adventurousness",
                "medium",
                (Evidence(utterance_id="u1", quote="quite adventurous"),),
                log=log,
                recorded_at=2.0,
            )
        assert state.value("adventurousness") is None

    def test_evidence_may_span_an_afterthought(self):
        log = UtteranceLog()
        spoken(log, "u1", "no bhindi", 1.0)
        log.append(
            Utterance(
                id="u2", speaker="participant", text="and no kaddu", started_at=2.0, continues="u1"
            )
        )
        state = BeliefState(MISSION)
        stored = state.record_value(
            "hard_dislikes",
            ["bhindi", "kaddu"],
            (Evidence(utterance_id="u1", quote="no bhindi and no kaddu", basis="negated"),),
            log=log,
            recorded_at=3.0,
        )
        assert stored.value == ["bhindi", "kaddu"]


class TestOnlyAHeardQuestionCountsAsAnAttempt:
    def test_an_ask_cannot_be_recorded_while_delivery_is_pending(self):
        log = UtteranceLog()
        log.append(
            Utterance(
                id="a1",
                speaker="agent",
                text=DISLIKES.ask,
                started_at=1.0,
                asks_slot="hard_dislikes",
                delivery=Delivery(),
            )
        )
        state = BeliefState(MISSION)
        with pytest.raises(ValueError, match="no settled delivery"):
            state.record_ask("hard_dislikes", "a1", log=log)

    def test_a_participant_utterance_is_not_an_ask(self):
        log = UtteranceLog()
        spoken(log, "u1", "hello")
        state = BeliefState(MISSION)
        with pytest.raises(ValueError, match="not an agent utterance"):
            state.record_ask("hard_dislikes", "u1", log=log)

    def test_a_cancelled_question_does_not_count_and_the_slot_stays_owed(self):
        """The regression test for 2026-11-27.

        Four questions were cancelled mid-audio by interruptions and the brain
        recorded them as asked, exhausting them and reporting completion.
        """
        log = UtteranceLog()
        state = BeliefState(MISSION)
        asked(log, "a1", "hard_dislikes", DISLIKES.ask, "cancelled")
        state.record_ask("hard_dislikes", "a1", log=log)

        assert state.delivered_asks("hard_dislikes") == 0
        assert state.status("hard_dislikes") == "unasked"
        assert "hard_dislikes" in state.outstanding()
        assert not state.is_complete()

    def test_a_truncated_question_does_not_count_either(self):
        log = UtteranceLog()
        state = BeliefState(MISSION)
        asked(log, "a1", "hard_dislikes", DISLIKES.ask, "truncated")
        state.record_ask("hard_dislikes", "a1", log=log)
        assert state.delivered_asks("hard_dislikes") == 0
        assert state.status("hard_dislikes") == "unasked"

    def test_a_delivered_question_moves_the_slot_to_awaiting_an_answer(self):
        log = UtteranceLog()
        state = BeliefState(MISSION)
        asked(log, "a1", "hard_dislikes", DISLIKES.ask, "delivered")
        state.record_ask("hard_dislikes", "a1", log=log)
        assert state.delivered_asks("hard_dislikes") == 1
        assert state.status("hard_dislikes") == "awaiting_answer"
        assert not state.is_complete()

    def test_a_slot_is_exhausted_only_after_enough_heard_attempts(self):
        log = UtteranceLog()
        state = BeliefState(MISSION)
        asked(log, "a1", "hard_dislikes", DISLIKES.ask, "delivered", at=1.0)
        state.record_ask("hard_dislikes", "a1", log=log)
        asked(log, "a2", "hard_dislikes", DISLIKES.ask, "cancelled", at=5.0)
        state.record_ask("hard_dislikes", "a2", log=log)
        assert state.status("hard_dislikes") == "awaiting_answer"

        asked(log, "a3", "hard_dislikes", DISLIKES.ask, "delivered", at=9.0)
        state.record_ask("hard_dislikes", "a3", log=log)
        assert state.status("hard_dislikes") == "exhausted"
        assert "hard_dislikes" not in state.outstanding()


class TestCompletionIsAQueryNotACursor:
    def test_answering_out_of_order_costs_nothing(self):
        log = UtteranceLog()
        state = BeliefState(MISSION)
        asked(log, "a1", "hard_dislikes", DISLIKES.ask, "delivered")
        state.record_ask("hard_dislikes", "a1", log=log)
        spoken(log, "u1", "no bhindi, and I rarely try new things", 4.0)

        state.record_value(
            "adventurousness",
            "low",
            (Evidence(utterance_id="u1", quote="rarely try new things"),),
            log=log,
            recorded_at=5.0,
        )
        assert state.status("adventurousness") == "answered"
        assert state.outstanding() == ("hard_dislikes",)

        state.record_value(
            "hard_dislikes",
            ["bhindi"],
            (Evidence(utterance_id="u1", quote="no bhindi", basis="negated"),),
            log=log,
            recorded_at=5.0,
        )
        assert state.is_complete()

    def test_an_optional_slot_never_blocks_completion(self):
        optional = SlotSpec(key="notes", goal="g", ask="Anything else?", required=False)
        mission = Mission(name="m", slots=(DISLIKES, optional))
        state = BeliefState(mission)
        log = UtteranceLog()
        spoken(log, "u1", "no bhindi")
        state.record_value(
            "hard_dislikes",
            ["bhindi"],
            (Evidence(utterance_id="u1", quote="no bhindi", basis="negated"),),
            log=log,
            recorded_at=2.0,
        )
        assert state.is_complete()
        assert state.report()["notes"] == "unasked"

    def test_the_live_run_would_not_have_reported_itself_complete(self):
        """Three questions heard, four cancelled, three slots invented.

        Reproduces the shape of 2026-11-27: the brain generated every question,
        audio reached the participant for only some, and values appeared for
        slots nobody was asked about. The old agenda called that `completed`.
        """
        slots = tuple(
            SlotSpec(key=f"slot_{i}", goal="g", ask=f"Question {i}?") for i in range(1, 8)
        )
        mission = Mission(name="taste_profile", slots=slots)
        state = BeliefState(mission)
        log = UtteranceLog()

        heard = {1, 2, 4}
        for i in range(1, 8):
            outcome = "delivered" if i in heard else "cancelled"
            asked(log, f"a{i}", f"slot_{i}", f"Question {i}?", outcome, at=float(i) * 5)
            state.record_ask(f"slot_{i}", f"a{i}", log=log)

        spoken(log, "u1", "peanuts, quite badly", 100.0)
        for key in ("slot_1", "slot_2", "slot_4"):
            state.record_value(
                key,
                "peanuts",
                (Evidence(utterance_id="u1", quote="peanuts"),),
                log=log,
                recorded_at=101.0,
            )

        # The four cancelled questions are owed again, not exhausted.
        assert state.outstanding() == ("slot_3", "slot_5", "slot_6", "slot_7")
        assert not state.is_complete()
        for key in ("slot_3", "slot_5", "slot_6", "slot_7"):
            assert state.status(key) == "unasked"

        # And no value can be invented for them.
        with pytest.raises(UnsupportedQuote):
            state.record_value(
                "slot_5",
                "some",
                (Evidence(utterance_id="u1", quote="some"),),
                log=log,
                recorded_at=102.0,
            )
