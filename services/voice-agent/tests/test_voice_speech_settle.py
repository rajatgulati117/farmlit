"""One question, synthesized twice, 610ms apart.

From the live call of 2026-11-29, which is also the call the user described
as suddenly sounding hyper from the tanginess question onward:

    50.487  TTS ["Thanks for sharing your dislikes. How do you like spice
                 and tanginess in your food?"]        83 chars, billed
            [the question was cancelled before it was heard in full]
    50.495  Disconnecting from Sarvam          <- 8ms after sending it
    50.726  Connected to Sarvam TTS Websocket  <- a new socket
    51.097  TTS ["How do you like spice and tanginess in your food?"]
                                                      49 chars, billed
    51.421  Bot started speaking

132 characters paid for, 49 spoken, and from that point the playback windows
the pipeline reported overlapped one another -- 49.11s of claimed speech
against 32.05s of recorded audio by the end of the call.

Cancelling a synthesis tears the TTS socket down and builds it again. The
re-ask went out into that rebuild.
"""

import pytest
from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    InterruptionFrame,
    TTSSpeakFrame,
)
from pipecat.processors.frame_processor import FrameDirection

from interview_service.voice import SPEECH_SETTLE_SECONDS

from .test_voice import make_processor
from .test_voice_delivery import bot_speaks_fully, spoken


async def question_is_cancelled(processor) -> None:
    """The shape of the live failure: cancelled before a word played."""
    await processor.process_frame(InterruptionFrame(), FrameDirection.DOWNSTREAM)
    await processor.process_frame(
        BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
    )


class TestSpeakingAfterACancelledSynthesis:
    @pytest.mark.asyncio
    async def test_it_waits_for_the_socket_to_come_back(self):
        processor, _session, _emitted = make_processor()
        await processor.begin()
        processor.waits.clear()

        await question_is_cancelled(processor)
        await processor._speak("The next question.")

        assert processor.waits
        assert processor.waits[0] == pytest.approx(SPEECH_SETTLE_SECONDS, abs=0.05)

    @pytest.mark.asyncio
    async def test_the_utterance_is_still_spoken(self):
        """Waiting, not dropping. The question must still be asked."""
        processor, _session, emitted = make_processor()
        await processor.begin()

        await question_is_cancelled(processor)
        await processor._speak("The next question.")

        assert "The next question." in spoken(emitted)

    @pytest.mark.asyncio
    async def test_a_question_heard_in_full_costs_no_wait(self):
        processor, _session, _emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)
        processor.waits.clear()

        await processor._speak("The next question.")

        assert processor.waits == []

    @pytest.mark.asyncio
    async def test_the_opening_question_is_never_delayed(self):
        """Nothing has been cancelled yet, so there is nothing to settle."""
        processor, _session, emitted = make_processor()

        await processor.begin()

        assert processor.waits == []
        assert spoken(emitted)

    @pytest.mark.asyncio
    async def test_the_wait_shrinks_as_time_passes(self):
        processor, _session, _emitted = make_processor()
        await processor.begin()
        await question_is_cancelled(processor)
        processor.waits.clear()
        # A third of the window has already gone by.
        processor._speech_cancelled_at -= SPEECH_SETTLE_SECONDS / 3

        await processor._speak("The next question.")

        assert processor.waits[0] < SPEECH_SETTLE_SECONDS

    @pytest.mark.asyncio
    async def test_a_long_gap_costs_nothing(self):
        processor, _session, _emitted = make_processor()
        await processor.begin()
        await question_is_cancelled(processor)
        processor.waits.clear()
        processor._speech_cancelled_at -= 60

        await processor._speak("The next question.")

        assert processor.waits == []


class TestTheReAskNoLongerCollides:
    @pytest.mark.asyncio
    async def test_a_re_ask_waits_out_the_rebuild(self):
        """The 610ms collision, as one assertion."""
        question = "How do you like spice and tanginess in your food?"
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        # The question goes out, and an afterthought cancels it before a word
        # of it plays -- which is what tore the socket down in the live call.
        await processor._speak(question)
        await question_is_cancelled(processor)
        processor.waits.clear()
        before = len([f for f, _d in emitted if isinstance(f, TTSSpeakFrame)])

        await processor._speak(question)

        assert processor.waits  # it did not go out immediately
        assert (
            len([f for f, _d in emitted if isinstance(f, TTSSpeakFrame)])
            == before + 1
        )
