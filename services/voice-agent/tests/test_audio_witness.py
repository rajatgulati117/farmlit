"""A question is not delivered unless sound came out.

The numbers behind this file are from the first call recorded with audio,
2026-11-29. The pipeline claimed 49.11 seconds of Alfred speaking; the bot
track holds 32.05 seconds of speech. One claimed window ran 3.27 seconds with
not a single audible sample in it, and the next opened before it had closed.

Settled as `delivered`, a silent window charges an interview attempt for a
question nobody could have heard -- the 2026-11-27 failure again, through a
door its fix does not watch, and invisible to every text log.
"""

import math
import struct

import pytest
from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    OutputAudioRawFrame,
)
from pipecat.processors.frame_processor import FrameDirection

from interview_service.audio_witness import BotAudioWitness

from .test_voice import make_processor
from .test_voice_delivery import spoken

RATE = 24_000


def audio(seconds: float, amplitude: int = 8_000) -> OutputAudioRawFrame:
    payload = b"".join(
        struct.pack("<h", int(amplitude * math.sin(index * 0.07)))
        for index in range(int(RATE * seconds))
    )
    return OutputAudioRawFrame(audio=payload, sample_rate=RATE, num_channels=1)


def silence(seconds: float) -> OutputAudioRawFrame:
    return OutputAudioRawFrame(
        audio=b"\x00\x00" * int(RATE * seconds), sample_rate=RATE, num_channels=1
    )


class FakeClock:
    def __init__(self) -> None:
        self.now = 1_000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def witness() -> tuple[BotAudioWitness, FakeClock]:
    clock = FakeClock()
    heard = BotAudioWitness(clock=clock)

    async def swallow(frame, direction=FrameDirection.DOWNSTREAM):
        return None

    heard.push_frame = swallow
    return heard, clock


class TestItCountsOnlySoundThatWouldBeHeard:
    @pytest.mark.asyncio
    async def test_speech_counts(self):
        heard, _clock = witness()

        await heard.process_frame(audio(1.0), FrameDirection.DOWNSTREAM)

        assert heard.voiced_seconds == pytest.approx(1.0, abs=0.01)

    @pytest.mark.asyncio
    async def test_silence_does_not(self):
        """The output transport pads with zeros; padding is not speech."""
        heard, _clock = witness()

        await heard.process_frame(silence(3.0), FrameDirection.DOWNSTREAM)

        assert heard.voiced_seconds == 0.0
        assert heard.last_voiced_at is None

    @pytest.mark.asyncio
    async def test_other_frames_pass_through_untouched(self):
        heard, _clock = witness()
        pushed = []

        async def capture(frame, direction=FrameDirection.DOWNSTREAM):
            pushed.append(frame)

        heard.push_frame = capture
        await heard.process_frame(BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM)

        assert len(pushed) == 1


class TestAskingWhetherAnythingPlayed:
    @pytest.mark.asyncio
    async def test_nothing_played_since_a_later_moment(self):
        heard, clock = witness()
        await heard.process_frame(audio(1.0), FrameDirection.DOWNSTREAM)
        clock.advance(5.0)

        assert not heard.heard_anything_since(clock.now)

    @pytest.mark.asyncio
    async def test_speech_after_the_moment_is_seen(self):
        heard, clock = witness()
        moment = clock.now
        clock.advance(0.5)
        await heard.process_frame(audio(1.0), FrameDirection.DOWNSTREAM)

        assert heard.heard_anything_since(moment)

    @pytest.mark.asyncio
    async def test_a_click_is_not_a_question(self):
        heard, clock = witness()
        moment = clock.now
        clock.advance(0.1)
        await heard.process_frame(audio(0.05), FrameDirection.DOWNSTREAM)

        assert not heard.heard_anything_since(moment)

    @pytest.mark.asyncio
    async def test_earlier_speech_does_not_count_for_a_later_window(self):
        """The 3.27s window followed real speech; it still played none itself."""
        heard, clock = witness()
        await heard.process_frame(audio(2.0), FrameDirection.DOWNSTREAM)
        clock.advance(3.0)
        window_opened = clock.now
        clock.advance(3.27)
        await heard.process_frame(silence(3.27), FrameDirection.DOWNSTREAM)

        assert not heard.heard_anything_since(window_opened)


class TestASilentWindowIsNotADelivery:
    @pytest.mark.asyncio
    async def test_a_question_with_no_audio_charges_no_attempt(self):
        """The whole point, in one assertion."""
        processor, session, _emitted = make_processor()
        heard, clock = witness()
        processor.attach_audio_witness(heard)
        await processor.begin()

        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        clock.advance(3.27)  # the measured window, with nothing in it
        await processor.process_frame(
            BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        item = next(
            i
            for i in session._require_driver().agenda
            if i.spec.key == "household_size"
        )
        assert item.attempts == 0
        assert processor.dialogue_log.get("a1").delivery.outcome == "truncated"

    @pytest.mark.asyncio
    async def test_a_question_that_played_is_still_delivered(self):
        processor, session, _emitted = make_processor()
        heard, clock = witness()
        processor.attach_audio_witness(heard)
        await processor.begin()

        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        clock.advance(0.2)
        await heard.process_frame(audio(3.0), FrameDirection.DOWNSTREAM)
        await processor.process_frame(
            BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        item = next(
            i
            for i in session._require_driver().agenda
            if i.spec.key == "household_size"
        )
        assert item.attempts == 1
        assert processor.dialogue_log.get("a1").delivery.outcome == "delivered"

    @pytest.mark.asyncio
    async def test_a_transport_with_no_witness_behaves_as_before(self):
        """The console and every offline test report no audio at all."""
        processor, session, _emitted = make_processor()
        await processor.begin()

        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        await processor.process_frame(
            BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert processor.dialogue_log.get("a1").delivery.outcome == "delivered"

    @pytest.mark.asyncio
    async def test_a_broken_witness_never_breaks_a_call(self):
        processor, _session, emitted = make_processor()

        class Broken:
            def heard_anything_since(self, _moment):
                raise RuntimeError("the witness is confused")

        processor.attach_audio_witness(Broken())
        await processor.begin()

        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        await processor.process_frame(
            BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert spoken(emitted)  # the call carried on
