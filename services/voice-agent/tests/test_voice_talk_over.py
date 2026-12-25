"""Alfred waits for a gap rather than speaking over the participant.

The 2026-12-03 interview, in one sequence. The turn detector called a cuisine
answer finished at p=0.7652 after three words -- "I like Indian" -- while the
participant was still listing them. The brain took that as the turn and
produced the next question, which was spoken 1.4s later into the middle of
"South East Asian, I like American South":

    19:20:02.447  turn detector  p=0.7652 confident -> ENDED the turn
    19:20:03.545  turn detector  p=0.0140 incomplete -> held the turn open
    19:20:04.901  SPEAK  "Are there dishes you personally want every week..."
                  [the question was cancelled before it was heard in full]
    19:20:05.515  SPEAK  (the same question again)

Three failures from one early commit: the participant was talked over, the
question was asked twice and heard once, and the remainder of their sentence
was attributed to a question they had not been asked yet.

Nothing here second-guesses the detector. The turn is committed and the brain
has answered; these tests are only about when the audio starts.
"""

import asyncio
import time

import pytest
from pipecat.frames.frames import (
    TTSSpeakFrame,
    UserStartedSpeakingFrame,
    UserStoppedSpeakingFrame,
)
from pipecat.processors.frame_processor import FrameDirection

from interview_service.voice import MAX_WAIT_FOR_PARTICIPANT_SECONDS

from .test_voice import make_processor


def spoken(emitted) -> list:
    return [f.text for f, _d in emitted if isinstance(f, TTSSpeakFrame)]


async def participant_starts(processor) -> None:
    await processor.process_frame(
        UserStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
    )


async def participant_stops(processor) -> None:
    await processor.process_frame(
        UserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
    )


class TestAQuestionWaitsForAGap:
    @pytest.mark.asyncio
    async def test_it_is_not_spoken_while_they_are_talking(self):
        processor, _session, emitted = make_processor()
        await participant_starts(processor)

        speaking = asyncio.create_task(processor._speak("Which cuisines?"))
        # Long enough for the frame to have been pushed had nothing held it.
        await asyncio.sleep(0.1)

        assert spoken(emitted) == [], "spoke over the participant"
        assert not speaking.done()

        await participant_stops(processor)
        await asyncio.wait_for(speaking, timeout=1.0)
        assert spoken(emitted) == ["Which cuisines?"]

    @pytest.mark.asyncio
    async def test_a_silent_participant_costs_no_delay(self):
        """The ordinary case must not pay for the guard."""
        processor, _session, emitted = make_processor()

        began = time.monotonic()
        await processor._speak("Which cuisines?")
        elapsed = time.monotonic() - began

        assert spoken(emitted) == ["Which cuisines?"]
        assert elapsed < 0.1, f"waited {elapsed:.2f}s with nobody speaking"

    @pytest.mark.asyncio
    async def test_a_microphone_stuck_open_does_not_mute_him(self):
        """A fan, a television, a noisy room: he must still get a word out."""
        processor, _session, emitted = make_processor()
        await participant_starts(processor)

        from interview_service import voice

        original = voice.MAX_WAIT_FOR_PARTICIPANT_SECONDS
        voice.MAX_WAIT_FOR_PARTICIPANT_SECONDS = 0.1
        try:
            await asyncio.wait_for(processor._speak("Which cuisines?"), timeout=2.0)
        finally:
            voice.MAX_WAIT_FOR_PARTICIPANT_SECONDS = original

        assert spoken(emitted) == ["Which cuisines?"]

    @pytest.mark.asyncio
    async def test_the_cap_outlasts_a_long_answer(self):
        """Documented against the analyser's own 8s window, not a round number."""
        assert MAX_WAIT_FOR_PARTICIPANT_SECONDS == 20.0


class TestTheGuardTracksBothEdges:
    @pytest.mark.asyncio
    async def test_stopping_releases_a_later_question_immediately(self):
        processor, _session, emitted = make_processor()
        await participant_starts(processor)
        await participant_stops(processor)

        began = time.monotonic()
        await processor._speak("Which cuisines?")

        assert spoken(emitted) == ["Which cuisines?"]
        assert time.monotonic() - began < 0.1

    @pytest.mark.asyncio
    async def test_speaking_again_holds_the_next_question_again(self):
        """Not a one-shot latch: every utterance asks the question afresh."""
        processor, _session, emitted = make_processor()
        await participant_starts(processor)
        await participant_stops(processor)
        await processor._speak("First?")

        await participant_starts(processor)
        speaking = asyncio.create_task(processor._speak("Second?"))
        await asyncio.sleep(0.1)

        assert spoken(emitted) == ["First?"]
        await participant_stops(processor)
        await asyncio.wait_for(speaking, timeout=1.0)
        assert spoken(emitted) == ["First?", "Second?"]
