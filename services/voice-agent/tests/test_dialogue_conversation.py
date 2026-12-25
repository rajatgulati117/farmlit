"""The joint between what was heard and what counts as asked.

This is where the 2026-11-27 bug lived: the log knew a question had been
cancelled, the agenda counted it as attempted anyway, and nothing joined the two
facts. The last class in this file replays that live run through the composed
engine and asserts it no longer reports itself finished.
"""

from __future__ import annotations

import pytest

from interview_service.dialogue import (
    Ask,
    Conclude,
    Conversation,
    Evidence,
    Mission,
    Policy,
    SlotSpec,
    UnsupportedQuote,
    UtteranceSource,
)

from .test_dialogue_policy import ALLERGIES, MISSION, FakeClock


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def convo(clock: FakeClock) -> Conversation:
    return Conversation(MISSION, policy=Policy(MISSION, clock=clock), clock=clock)


class TestAnAskIsRecordedOnlyWhenTheDeliverySettles:
    def test_choosing_and_speaking_a_question_counts_nothing(self, convo, clock):
        convo.ask("allergies", ALLERGIES.ask)
        clock.advance(0.2)
        convo.audio_started()

        # Mid-sentence: the audio is playing and we still make no claim.
        assert convo.state.asks("allergies") == ()
        assert convo.state.status("allergies") == "unasked"

    def test_the_ask_appears_the_instant_the_audio_finishes(self, convo, clock):
        convo.ask("allergies", ALLERGIES.ask)
        clock.advance(0.2)
        convo.audio_started()
        clock.advance(1.1)
        convo.audio_finished()

        records = convo.state.asks("allergies")
        assert len(records) == 1
        assert records[0].heard_in_full
        assert records[0].outcome == "delivered"
        assert convo.state.status("allergies") == "awaiting_answer"

    def test_a_cancelled_ask_is_kept_as_history_but_counts_for_nothing(
        self, convo, clock
    ):
        convo.ask("allergies", ALLERGIES.ask)
        clock.advance(0.05)
        convo.interrupted("afterthought arrived")

        records = convo.state.asks("allergies")
        assert len(records) == 1
        assert records[0].outcome == "cancelled"
        assert not records[0].heard_in_full
        assert convo.state.delivered_asks("allergies") == 0
        assert convo.state.status("allergies") == "unasked"

    def test_an_utterance_that_asks_nothing_records_no_ask(self, convo, clock):
        convo.say("Drawn up some ideas.")
        clock.advance(0.2)
        convo.audio_started()
        clock.advance(0.9)
        convo.audio_finished()

        assert convo.state.report() == {
            "allergies": "unasked",
            "hard_dislikes": "unasked",
            "spice": "unasked",
            "open_notes": "unasked",
        }

    def test_a_question_for_a_slot_the_mission_does_not_have_is_refused(self, convo):
        with pytest.raises(KeyError, match="has no slot"):
            convo.ask("favourite_colour", "What colour do you like?")


class TestAValueMustComeFromSomethingTheParticipantSaid:
    def test_a_quoted_answer_is_stored(self, convo, clock):
        convo.ask("hard_dislikes", "Anything you would rather I never cooked?")
        clock.advance(0.2)
        convo.audio_started()
        clock.advance(1.0)
        convo.audio_finished()
        heard = convo.hear("no bhindi and no kaddu please")

        stored = convo.record(
            "hard_dislikes",
            ["bhindi", "kaddu"],
            (
                Evidence(utterance_id=heard.id, quote="no bhindi"),
                Evidence(utterance_id=heard.id, quote="no kaddu"),
            ),
        )

        assert stored.value == ["bhindi", "kaddu"]
        assert convo.state.status("hard_dislikes") == "answered"

    def test_a_near_miss_is_refused_outright(self, convo):
        """'tinta' for 'tinda' is what this gate exists to stop."""
        heard = convo.hear("I cannot stand tinda")

        with pytest.raises(UnsupportedQuote, match="tinta"):
            convo.record(
                "hard_dislikes",
                ["tinta"],
                (Evidence(utterance_id=heard.id, quote="tinta"),),
            )
        assert convo.state.value("hard_dislikes") is None

    def test_a_value_outside_a_closed_option_set_is_refused(self, convo):
        heard = convo.hear("somewhere in the middle, nothing that burns")

        with pytest.raises(ValueError, match="outside options"):
            convo.record(
                "spice",
                "medium",
                (Evidence(utterance_id=heard.id, quote="nothing that burns"),),
            )

    def test_an_afterthought_extends_the_answer_it_belongs_to(self, convo):
        first = convo.hear("no bhindi")
        convo.hear("and no kaddu either", continues=first.id)

        # The quote spans both utterances, because they are one answer.
        stored = convo.record(
            "hard_dislikes",
            ["bhindi", "kaddu"],
            (Evidence(utterance_id=first.id, quote="no bhindi and no kaddu either"),),
        )
        assert stored.value == ["bhindi", "kaddu"]

    def test_a_correction_replaces_the_reading_and_keeps_the_record(self, convo):
        first = convo.hear("mild, actually")
        convo.hear("sorry, make that balanced", supersedes=first.id)

        with pytest.raises(UnsupportedQuote):
            convo.record(
                "spice", "mild", (Evidence(utterance_id=first.id, quote="mild"),)
            )
        assert len(convo.log) == 2

    def test_an_interim_transcript_is_still_in_the_log(self, convo):
        convo.hear(
            "no bhin",
            source=UtteranceSource(provider="sarvam", is_final=False),
        )
        convo.hear("no bhindi", source=UtteranceSource(provider="sarvam"))

        assert len(convo.log) == 2
        assert convo.log.participant_transcript() == "no bhindi"


class TestTheLiveRunReplayed:
    """2026-11-27: seven questions generated, three audible, interview 'done'.

    Four questions were cancelled by an afterthought arriving within a second of
    the previous answer. The old agenda had already counted each as an attempt
    at selection time, so all seven slots read as attempted, the interview
    concluded, and the profile was written with four fields the participant was
    never asked about.
    """

    MISSION = Mission(
        name="taste_profile",
        version=3,
        slots=tuple(
            SlotSpec(
                key=f"slot_{n}",
                goal=f"the {n}th thing worth knowing",
                ask=f"Question number {n}?",
            )
            for n in range(1, 8)
        ),
    )

    def _replay(self, clock: FakeClock) -> Conversation:
        convo = Conversation(
            self.MISSION,
            policy=Policy(self.MISSION, max_turns=40, clock=clock),
            clock=clock,
        )
        heard = {1, 2, 4}
        for n in range(1, 8):
            key = f"slot_{n}"
            convo.ask(key, self.MISSION.slot(key).ask)
            clock.advance(0.1)
            if n in heard:
                convo.audio_started()
                clock.advance(1.2)
                convo.audio_finished()
                answer = convo.hear(f"my answer to {n}")
                convo.record(
                    key,
                    f"answer {n}",
                    (Evidence(utterance_id=answer.id, quote=f"answer to {n}"),),
                )
            else:
                convo.interrupted("afterthought cancelled the question")
            clock.advance(0.5)
        return convo

    def test_the_interview_does_not_report_itself_complete(self, clock):
        convo = self._replay(clock)

        assert not convo.is_complete()
        assert convo.state.outstanding() == (
            "slot_3",
            "slot_5",
            "slot_6",
            "slot_7",
        )

    def test_the_cancelled_slots_come_back_as_unasked_not_exhausted(self, clock):
        convo = self._replay(clock)

        assert convo.state.report() == {
            "slot_1": "answered",
            "slot_2": "answered",
            "slot_3": "unasked",
            "slot_4": "answered",
            "slot_5": "unasked",
            "slot_6": "unasked",
            "slot_7": "unasked",
        }

    def test_the_engine_asks_the_unheard_questions_again(self, clock):
        convo = self._replay(clock)

        decision = convo.decide()
        assert isinstance(decision, Ask)
        assert decision.slot_key == "slot_3"
        assert decision.attempt == 1
        assert not decision.is_reask

    def test_it_only_concludes_once_the_rest_have_actually_been_heard(self, clock):
        convo = self._replay(clock)

        while isinstance(decision := convo.decide(), Ask):
            convo.ask(decision.slot_key, decision.slot.ask)
            clock.advance(0.2)
            convo.audio_started()
            clock.advance(1.2)
            convo.audio_finished()
            answer = convo.hear(f"my answer to {decision.slot_key}")
            convo.record(
                decision.slot_key,
                "answered later",
                (
                    Evidence(
                        utterance_id=answer.id,
                        quote=f"answer to {decision.slot_key}",
                    ),
                ),
            )
            clock.advance(0.3)

        assert isinstance(decision, Conclude)
        assert decision.reason == "all_slots_settled"
        assert convo.is_complete()
