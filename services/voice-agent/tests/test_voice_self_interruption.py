"""Alfred must not cancel his own question by hearing himself speak it.

On 2026-12-04 two consecutive live runs died in the same place, 430ms into the
opening question:

    19:22:17.953  Bot started speaking
    19:22:18.383  VADProcessor#0: User started speaking
                  [the question was truncated before it was heard in full]
    19:22:19.394  transcript: "Do you have any?"
                  [ignored: this is Alfred's own question coming back]

The content guard identified the echo correctly -- both times -- but it cannot
rule until the transcript exists a second later, by which point the TTS socket
has been torn down and the question is gone. Timing is the only evidence
available at the moment the cancellation has to be refused.

Two defects are covered here. The guard was off unless `--no-headphones` was
passed, so it was not watching on the runs that needed it; and when it did
fire it printed "ignored" and forwarded the frame anyway, so the TTS stage
stopped speaking for an interruption the processor had just decided was not
one.
"""

import pytest
from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    InterruptionFrame,
)
from pipecat.processors.frame_processor import FrameDirection

from interview_service.voice import SELF_INTERRUPTION_WINDOW_SECONDS

from .test_voice import make_processor
from .test_voice_delivery import (
    agenda_item,
    bot_hears_himself_through_the_speakers,
    bot_is_cut_off_mid_sentence,
)


def interruptions(emitted):
    return [
        frame
        for frame, _direction in emitted
        if isinstance(frame, InterruptionFrame)
    ]


class TestHisOwnVoiceIsNotABargeIn:
    @pytest.mark.asyncio
    async def test_the_cancellation_never_reaches_the_speaker(self):
        """The whole fix. Forwarding this frame is what lost the question."""
        processor, _session, emitted = make_processor()
        await processor.begin()

        await bot_hears_himself_through_the_speakers(processor)

        assert interruptions(emitted) == []

    @pytest.mark.asyncio
    async def test_the_guard_is_on_without_asking_for_it(self):
        """`--no-headphones` was never passed on either failing run.

        A guard that has to be requested is not watching when it is needed.
        """
        processor, _session, _emitted = make_processor()
        await processor.begin()
        assert processor._ignore_speech_while_speaking is False

        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert processor._self_interruption_suspected() is True

    @pytest.mark.asyncio
    async def test_the_question_goes_on_to_be_delivered(self):
        """Refusing the cancellation is only worth anything if he finishes."""
        processor, session, _emitted = make_processor()
        await processor.begin()

        await bot_hears_himself_through_the_speakers(processor)
        await processor.process_frame(
            BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        item = agenda_item(session, "household_size")
        assert item.attempts == 1
        assert processor.dialogue_log.get("a1").delivery.outcome == "delivered"


class TestARealBargeInStillWorks:
    @pytest.mark.asyncio
    async def test_an_interruption_past_the_window_is_forwarded(self):
        """The guard is narrow on purpose: it must not cost barge-in outright.

        That is what `--no-headphones` does, and its own help text calls it a
        testing convenience.
        """
        processor, _session, emitted = make_processor()
        await processor.begin()

        await bot_is_cut_off_mid_sentence(processor)

        assert len(interruptions(emitted)) == 1

    @pytest.mark.asyncio
    async def test_a_question_cut_off_past_the_window_charges_nothing(self):
        processor, session, _emitted = make_processor()
        await processor.begin()

        await bot_is_cut_off_mid_sentence(processor)

        assert agenda_item(session, "household_size").attempts == 0
        assert processor.dialogue_log.get("a1").delivery.outcome == "truncated"


class TestWhenTheGuardDoesNotApply:
    @pytest.mark.asyncio
    async def test_silence_is_not_suspected(self):
        """Nothing playing means nothing can be echoing."""
        processor, _session, _emitted = make_processor()
        await processor.begin()

        assert processor._self_interruption_suspected() is False

    @pytest.mark.asyncio
    async def test_the_window_closes(self):
        processor, _session, _emitted = make_processor()
        await processor.begin()
        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        processor._speaking_began_at -= SELF_INTERRUPTION_WINDOW_SECONDS + 0.1

        assert processor._self_interruption_suspected() is False

    @pytest.mark.asyncio
    async def test_it_closes_when_he_stops(self):
        """After `BotStoppedSpeakingFrame` the tail guard takes over, not this."""
        processor, _session, _emitted = make_processor()
        await processor.begin()
        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        await processor.process_frame(
            BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert processor._self_interruption_suspected() is False
