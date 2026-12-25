"""The utterance log keeps every word and records what was actually heard."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from interview_service.dialogue import (
    Delivery,
    Utterance,
    UtteranceLog,
    UtteranceSource,
)


def participant(uid: str, text: str, at: float = 0.0, **kwargs) -> Utterance:
    return Utterance(id=uid, speaker="participant", text=text, started_at=at, **kwargs)


def agent(uid: str, text: str, at: float = 0.0, **kwargs) -> Utterance:
    kwargs.setdefault("delivery", Delivery())
    return Utterance(id=uid, speaker="agent", text=text, started_at=at, **kwargs)


class TestTheLogIsAppendOnly:
    def test_a_duplicate_id_is_refused(self):
        log = UtteranceLog()
        log.append(participant("u1", "hello"))
        with pytest.raises(ValueError, match="already in the log"):
            log.append(participant("u1", "hello again"))

    def test_a_link_to_an_unknown_utterance_is_refused(self):
        log = UtteranceLog()
        with pytest.raises(ValueError, match="does not name an utterance"):
            log.append(participant("u2", "and no mushrooms", continues="u1"))

    def test_an_utterance_cannot_extend_and_replace_at_once(self):
        with pytest.raises(ValidationError, match="not both"):
            Utterance(
                id="u2",
                speaker="participant",
                text="x",
                started_at=1.0,
                continues="u1",
                supersedes="u1",
            )

    def test_an_utterance_cannot_link_to_itself(self):
        with pytest.raises(ValidationError, match="cannot link to itself"):
            Utterance(
                id="u1", speaker="participant", text="x", started_at=1.0, continues="u1"
            )


class TestSpeakerMetadata:
    def test_an_agent_utterance_must_carry_a_delivery(self):
        with pytest.raises(ValidationError, match="needs a Delivery"):
            Utterance(id="a1", speaker="agent", text="Any allergies?", started_at=1.0)

    def test_a_participant_utterance_has_no_delivery(self):
        with pytest.raises(ValidationError, match="no delivery"):
            Utterance(
                id="u1",
                speaker="participant",
                text="peanuts",
                started_at=1.0,
                delivery=Delivery(),
            )

    def test_only_the_agent_can_ask_a_slot(self):
        with pytest.raises(ValidationError, match="only an agent utterance"):
            Utterance(
                id="u1",
                speaker="participant",
                text="peanuts",
                started_at=1.0,
                asks_slot="health",
            )

    def test_asr_metadata_does_not_belong_to_the_agent(self):
        with pytest.raises(ValidationError, match="belongs to participant"):
            Utterance(
                id="a1",
                speaker="agent",
                text="Any allergies?",
                started_at=1.0,
                delivery=Delivery(),
                source=UtteranceSource(provider="sarvam"),
            )


class TestDeliveryMatchesTheAudioTimeline:
    def test_a_cancelled_utterance_never_started_playing(self):
        with pytest.raises(ValidationError, match="must be None"):
            Delivery(outcome="cancelled", audio_started_at=4.0)

    def test_a_heard_utterance_must_say_when_audio_began(self):
        with pytest.raises(ValidationError, match="audio_started_at is required"):
            Delivery(outcome="truncated")

    def test_a_delivered_utterance_must_say_when_audio_finished(self):
        with pytest.raises(ValidationError, match="audio_ended_at is required"):
            Delivery(outcome="delivered", audio_started_at=4.0)

    @pytest.mark.parametrize(
        "outcome, in_full, anything",
        [
            ("pending", False, False),
            ("cancelled", False, False),
            ("truncated", False, True),
            ("delivered", True, True),
        ],
    )
    def test_only_a_completed_playback_counts_as_heard_in_full(
        self, outcome, in_full, anything
    ):
        kwargs = {}
        if outcome in ("truncated", "delivered"):
            kwargs["audio_started_at"] = 4.0
        if outcome == "delivered":
            kwargs["audio_ended_at"] = 6.0
        delivery = Delivery(outcome=outcome, **kwargs)
        assert delivery.heard_in_full is in_full
        assert delivery.heard_anything is anything


class TestResolvingDelivery:
    def test_a_pending_outcome_can_be_settled_once(self):
        log = UtteranceLog()
        log.append(agent("a1", "Any allergies?", 1.0))
        resolved = log.resolve_delivery(
            "a1", "delivered", audio_started_at=1.2, audio_ended_at=3.4
        )
        assert resolved.delivery is not None
        assert resolved.delivery.heard_in_full
        assert log.get("a1").delivery.outcome == "delivered"

    def test_settling_it_twice_is_refused(self):
        log = UtteranceLog()
        log.append(agent("a1", "Any allergies?", 1.0))
        log.resolve_delivery("a1", "cancelled", cancel_reason="interruption")
        with pytest.raises(ValueError, match="delivery is recorded once"):
            log.resolve_delivery("a1", "delivered", audio_started_at=1.0, audio_ended_at=2.0)

    def test_a_participant_utterance_has_nothing_to_resolve(self):
        log = UtteranceLog()
        log.append(participant("u1", "peanuts"))
        with pytest.raises(ValueError, match="has no delivery"):
            log.resolve_delivery("u1", "delivered")


class TestNothingSpokenIsDiscarded:
    def test_an_afterthought_is_appended_to_the_answer_it_extends(self):
        log = UtteranceLog()
        log.append(participant("u1", "no bhindi", 1.0))
        log.append(participant("u2", "and no kaddu", 2.0, continues="u1"))
        assert log.effective_text("u1") == "no bhindi and no kaddu"
        assert len(log) == 2

    def test_continuation_chains_are_followed_transitively(self):
        log = UtteranceLog()
        log.append(participant("u1", "no bhindi", 1.0))
        log.append(participant("u2", "and no kaddu", 2.0, continues="u1"))
        log.append(participant("u3", "also no tinda", 3.0, continues="u2"))
        assert log.effective_text("u1") == "no bhindi and no kaddu also no tinda"

    def test_a_correction_replaces_the_reading_but_not_the_record(self):
        log = UtteranceLog()
        log.append(participant("u1", "no mushrooms", 1.0))
        log.append(participant("u2", "actually mushrooms are fine", 2.0, supersedes="u1"))
        assert log.effective_text("u1") == "actually mushrooms are fine"
        assert log.get("u1").text == "no mushrooms"
        assert len(log) == 2

    def test_the_transcript_skips_superseded_and_interim_text(self):
        log = UtteranceLog()
        log.append(
            participant(
                "u1", "no mush", 1.0, source=UtteranceSource(provider="sarvam", is_final=False)
            )
        )
        log.append(
            participant(
                "u2", "no mushrooms", 2.0, source=UtteranceSource(provider="sarvam")
            )
        )
        log.append(
            participant(
                "u3",
                "actually mushrooms are fine",
                3.0,
                supersedes="u2",
                source=UtteranceSource(provider="sarvam"),
            )
        )
        assert log.participant_transcript() == "actually mushrooms are fine"


class TestQuoteVerification:
    def test_a_quote_that_was_said_is_supported(self):
        log = UtteranceLog()
        log.append(participant("u1", "nahi, bhindi kaddu nahi chahiye", 1.0))
        assert log.supports_quote("u1", "bhindi kaddu")

    def test_whitespace_differences_do_not_break_a_real_quote(self):
        log = UtteranceLog()
        log.append(participant("u1", "nahi,  bhindi\nkaddu nahi chahiye", 1.0))
        assert log.supports_quote("u1", "bhindi kaddu")

    def test_a_near_miss_is_not_supported(self):
        """'tinta' reached the stored profile as a disliked food on 2026-11-27.

        An ASR insertion looks exactly like a near miss, so matching is exact.
        """
        log = UtteranceLog()
        log.append(participant("u1", "no tinda please", 1.0))
        assert log.supports_quote("u1", "tinda")
        assert not log.supports_quote("u1", "tinta")

    def test_a_blank_quote_supports_nothing(self):
        log = UtteranceLog()
        log.append(participant("u1", "anything", 1.0))
        assert not log.supports_quote("u1", "   ")

    def test_a_quote_may_span_an_afterthought(self):
        log = UtteranceLog()
        log.append(participant("u1", "no bhindi", 1.0))
        log.append(participant("u2", "and no kaddu", 2.0, continues="u1"))
        assert log.supports_quote("u1", "bhindi and no kaddu")
