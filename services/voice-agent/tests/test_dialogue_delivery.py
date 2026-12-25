"""What the participant heard, reconstructed from audio events alone.

Every test here is a sequence of events a transport can really emit, including
the ones that only happen when someone talks over the bot. None of them needs a
microphone, which is the point: the 2026-11-27 failure was an audio-timing bug
that no test could previously express.
"""

from __future__ import annotations

import pytest

from interview_service.dialogue import DeliveryTracker, UtteranceLog


@pytest.fixture
def log() -> UtteranceLog:
    return UtteranceLog()


@pytest.fixture
def tracker(log: UtteranceLog) -> DeliveryTracker:
    return DeliveryTracker(log, clock=lambda: 100.0)


class TestOnlyOneThingComesOutOfTheSpeaker:
    def test_beginning_puts_a_pending_utterance_in_the_log(self, tracker, log):
        utterance = tracker.begin("a1", "Any allergies?", asks_slot="allergies")

        assert utterance.delivery is not None
        assert utterance.delivery.outcome == "pending"
        assert utterance.asks_slot == "allergies"
        assert tracker.in_flight == "a1"
        assert not tracker.is_speaking

    def test_a_second_utterance_while_one_is_unsettled_is_refused(self, tracker):
        tracker.begin("a1", "Any allergies?")

        with pytest.raises(RuntimeError, match="still in flight"):
            tracker.begin("a2", "And dislikes?")

    def test_the_speaker_is_free_once_the_first_settles(self, tracker):
        tracker.begin("a1", "Any allergies?")
        tracker.audio_started(at=100.1)
        tracker.audio_finished(at=101.0)

        assert tracker.in_flight is None
        tracker.begin("a2", "And dislikes?")
        assert tracker.in_flight == "a2"

    def test_audio_events_for_speech_we_never_queued_are_ignored(self, tracker):
        assert tracker.audio_started() is False
        assert tracker.audio_finished() is None
        assert tracker.interrupted("participant spoke") is None


class TestWhatTheOutcomeSaysAboutWhatWasHeard:
    def test_played_to_the_end_is_delivered(self, tracker, log):
        tracker.begin("a1", "Any allergies?", at=100.0)
        tracker.audio_started(at=100.2)
        settled = tracker.audio_finished(at=101.4)

        assert settled.delivery.outcome == "delivered"
        assert settled.delivery.heard_in_full
        assert settled.delivery.audio_started_at == 100.2
        assert settled.delivery.audio_ended_at == 101.4
        assert log.get("a1").delivery.outcome == "delivered"

    def test_cut_off_mid_sentence_is_truncated_and_was_partly_heard(self, tracker):
        tracker.begin("a1", "How do you feel about spice and tang?", at=100.0)
        tracker.audio_started(at=100.2)
        settled = tracker.interrupted("participant started speaking", at=100.9)

        assert settled.delivery.outcome == "truncated"
        assert settled.delivery.heard_anything
        assert not settled.delivery.heard_in_full
        assert settled.delivery.cancel_reason == "participant started speaking"

    def test_cancelled_before_any_audio_was_never_heard_at_all(self, tracker):
        tracker.begin("a1", "How adventurous are you?", at=100.0)
        settled = tracker.interrupted("afterthought arrived", at=100.1)

        assert settled.delivery.outcome == "cancelled"
        assert not settled.delivery.heard_anything
        assert settled.delivery.audio_started_at is None
        assert settled.delivery.cancel_reason == "afterthought arrived"

    def test_finishing_without_ever_starting_is_silence_not_delivery(self, tracker):
        """The shape that turned a silent question into an asked one."""
        tracker.begin("a1", "How adventurous are you?", at=100.0)
        settled = tracker.audio_finished(at=100.3)

        assert settled.delivery.outcome == "cancelled"
        assert not settled.delivery.heard_anything
        assert settled.delivery.cancel_reason == "no audio ever played"


class TestTransportsRepeatThemselves:
    def test_repeated_start_events_keep_the_first_instant(self, tracker):
        tracker.begin("a1", "Any allergies?", at=100.0)
        tracker.audio_started(at=100.2)
        tracker.audio_started(at=100.6)
        tracker.audio_started(at=100.9)
        settled = tracker.audio_finished(at=101.5)

        assert settled.delivery.audio_started_at == 100.2

    def test_a_duplicate_stop_event_is_a_no_op_not_a_crash(self, tracker):
        tracker.begin("a1", "Any allergies?", at=100.0)
        tracker.audio_started(at=100.2)
        tracker.audio_finished(at=101.0)

        assert tracker.audio_finished(at=101.1) is None

    def test_an_interruption_after_the_audio_already_finished_changes_nothing(
        self, tracker, log
    ):
        tracker.begin("a1", "Any allergies?", at=100.0)
        tracker.audio_started(at=100.2)
        tracker.audio_finished(at=101.0)

        assert tracker.interrupted("late barge-in", at=101.05) is None
        assert log.get("a1").delivery.outcome == "delivered"

    def test_is_speaking_tracks_the_audio_not_the_queue(self, tracker):
        tracker.begin("a1", "Any allergies?", at=100.0)
        assert not tracker.is_speaking
        tracker.audio_started(at=100.2)
        assert tracker.is_speaking
        tracker.audio_finished(at=101.0)
        assert not tracker.is_speaking


class TestSettlingNotifiesExactlyOnce:
    def test_the_callback_receives_the_settled_utterance(self, log):
        seen = []
        tracker = DeliveryTracker(log, clock=lambda: 100.0, on_settled=seen.append)

        tracker.begin("a1", "Any allergies?", asks_slot="allergies", at=100.0)
        assert seen == []
        tracker.audio_started(at=100.2)
        tracker.audio_finished(at=101.0)

        assert len(seen) == 1
        assert seen[0].id == "a1"
        assert seen[0].delivery.outcome == "delivered"

    def test_a_cancelled_utterance_notifies_too(self, log):
        seen = []
        tracker = DeliveryTracker(log, clock=lambda: 100.0, on_settled=seen.append)

        tracker.begin("a1", "Any allergies?", asks_slot="allergies", at=100.0)
        tracker.interrupted("torn down", at=100.1)

        assert [u.delivery.outcome for u in seen] == ["cancelled"]

    def test_duplicate_events_do_not_notify_twice(self, log):
        seen = []
        tracker = DeliveryTracker(log, clock=lambda: 100.0, on_settled=seen.append)

        tracker.begin("a1", "Any allergies?", at=100.0)
        tracker.audio_started(at=100.2)
        tracker.audio_finished(at=101.0)
        tracker.audio_finished(at=101.2)
        tracker.interrupted("late", at=101.3)

        assert len(seen) == 1
