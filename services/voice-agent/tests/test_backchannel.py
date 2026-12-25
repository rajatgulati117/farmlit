"""Acknowledging at 430ms, without that becoming a turn.

The measured budget says a response composed after the participant stops
speaking cannot arrive before about 931ms, and that the sub-second feel of a
real conversation is only reachable with audio that already exists. So the
acknowledgement is pre-synthesized and fires at END_SPEECH, long before the
transcript exists.

Everything that could go wrong with that is about the acknowledgement
quietly acquiring the status of a turn: answering a question, charging an
attempt against a slot, repeating itself into a tic, or talking over Alfred.
Most of this file is those cases.
"""

import random

import pytest
from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    OutputAudioRawFrame,
    VADUserStoppedSpeakingFrame,
)
from pipecat.processors.frame_processor import FrameDirection

from interview_service.backchannel import (
    BACKCHANNEL_PHRASES,
    MAX_PHRASE_CHARACTERS,
    Backchannel,
    BackchannelPool,
)
from interview_service.voice import MIN_SECONDS_BETWEEN_BACKCHANNELS, TurnState

from .test_voice import final_frame, make_processor
from .test_voice_delivery import bot_speaks_fully, spoken

RATE = 24_000


class FakeTTS:
    """Yields a fixed amount of audio per phrase, like the real service."""

    def __init__(self, *, fails_on: set[str] | None = None, silent=False) -> None:
        self.fails_on = fails_on or set()
        self.silent = silent
        self.asked: list[str] = []

    async def __call__(self, pool):
        """Usable as a filler, which is what the processor is handed."""
        return await pool.fill(self)

    async def run_tts(self, text, context_id):
        self.asked.append(text)
        if text in self.fails_on:
            raise RuntimeError("Sarvam said no")
        if self.silent:
            return
        yield OutputAudioRawFrame(
            audio=b"\x11\x11" * (RATE // 2), sample_rate=RATE, num_channels=1
        )


def filled_pool(**kwargs) -> BackchannelPool:
    pool = BackchannelPool(rng=random.Random(0), **kwargs)
    pool._clips = [
        Backchannel(text=p, audio=b"\x11\x11" * 1000, sample_rate=RATE)
        for p in BACKCHANNEL_PHRASES
    ]
    return pool


def played(emitted) -> list:
    return [f for f, _d in emitted if isinstance(f, OutputAudioRawFrame)]


class TestThePoolIsBuiltFromTheCallsOwnVoice:
    @pytest.mark.asyncio
    async def test_every_phrase_is_synthesized_once(self):
        pool, tts = BackchannelPool(), FakeTTS()

        count = await pool.fill(tts)

        assert tts.asked == list(BACKCHANNEL_PHRASES)
        assert count == len(BACKCHANNEL_PHRASES)
        assert pool.is_ready

    @pytest.mark.asyncio
    async def test_a_phrase_that_fails_is_skipped_not_fatal(self):
        """Six acknowledgements is no worse than eight."""
        pool = BackchannelPool()

        count = await pool.fill(FakeTTS(fails_on={"Mm-hm.", "Right."}))

        assert count == len(BACKCHANNEL_PHRASES) - 2
        assert pool.is_ready

    @pytest.mark.asyncio
    async def test_a_silent_provider_leaves_the_pool_empty_not_broken(self):
        pool = BackchannelPool()

        assert await pool.fill(FakeTTS(silent=True)) == 0
        assert not pool.is_ready
        assert pool.take() is None

    def test_a_phrase_too_long_to_be_an_acknowledgement_is_refused(self):
        with pytest.raises(ValueError, match="too long"):
            BackchannelPool(["Thank you so much for sharing all of that."])

    def test_every_shipped_phrase_is_short_enough(self):
        assert all(len(p) <= MAX_PHRASE_CHARACTERS for p in BACKCHANNEL_PHRASES)


class TestItDoesNotBecomeATic:
    def test_it_never_repeats_itself_back_to_back(self):
        pool = filled_pool()

        spoken_clips = [pool.take().text for _ in range(40)]

        assert all(a != b for a, b in zip(spoken_clips, spoken_clips[1:]))

    def test_a_pool_of_one_still_works(self):
        pool = BackchannelPool(["Mm."], rng=random.Random(0))
        pool._clips = [Backchannel(text="Mm.", audio=b"\x11\x11", sample_rate=RATE)]

        assert pool.take().text == "Mm."
        assert pool.take().text == "Mm."


class TestWhenAlfredAcknowledges:
    @pytest.mark.asyncio
    async def test_it_fires_at_end_of_speech(self):
        processor, _session, emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await bot_speaks_fully(processor)
        processor._bot_quiet_at -= 10

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert len(played(emitted)) == 1

    @pytest.mark.asyncio
    async def test_it_does_not_fire_before_the_first_question(self):
        """In STARTING there is nothing to acknowledge."""
        processor, _session, emitted = make_processor()
        processor.attach_backchannels(filled_pool())

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert played(emitted) == []

    @pytest.mark.asyncio
    async def test_it_does_not_talk_over_alfred(self):
        processor, _session, emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert played(emitted) == []

    @pytest.mark.asyncio
    async def test_it_does_not_fire_in_the_echo_tail(self):
        """Alfred's own voice returning must not be acknowledged by Alfred."""
        processor, _session, emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await bot_speaks_fully(processor)

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert played(emitted) == []

    @pytest.mark.asyncio
    async def test_three_pauses_in_one_answer_earn_one_acknowledgement(self):
        processor, _session, emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await bot_speaks_fully(processor)
        processor._bot_quiet_at -= 10

        for _ in range(3):
            await processor.process_frame(
                VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
            )

        assert len(played(emitted)) == 1

    @pytest.mark.asyncio
    async def test_a_later_turn_earns_another(self):
        processor, _session, emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await bot_speaks_fully(processor)
        processor._bot_quiet_at -= 10

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        processor._last_backchannel_at -= MIN_SECONDS_BETWEEN_BACKCHANNELS + 1
        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert len(played(emitted)) == 2

    @pytest.mark.asyncio
    async def test_a_call_with_no_pool_is_unchanged(self):
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert played(emitted) == []


class TestAnAcknowledgementIsNotATurn:
    @pytest.mark.asyncio
    async def test_it_charges_no_attempt(self):
        processor, session, emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await bot_speaks_fully(processor)
        processor._bot_quiet_at -= 10
        before = _attempts(session)

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert _attempts(session) == before

    @pytest.mark.asyncio
    async def test_it_takes_no_delivery_record(self):
        processor, _session, _emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await bot_speaks_fully(processor)
        processor._bot_quiet_at -= 10
        before = len(list(processor.dialogue_log))

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert len(list(processor.dialogue_log)) == before

    @pytest.mark.asyncio
    async def test_it_does_not_answer_the_question(self):
        processor, _session, emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await bot_speaks_fully(processor)
        processor._bot_quiet_at -= 10
        before = len(spoken(emitted))

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert len(spoken(emitted)) == before
        assert processor._turn_state is TurnState.AWAITING_ANSWER

    @pytest.mark.asyncio
    async def test_the_answer_still_lands_afterwards(self):
        """The whole point: acknowledge early, commit the turn as before."""
        processor, _session, emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await bot_speaks_fully(processor)
        processor._bot_quiet_at -= 10

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        await processor.process_frame(
            final_frame("No allergies at all"), FrameDirection.DOWNSTREAM
        )

        assert len(played(emitted)) == 1
        assert len(spoken(emitted)) > 1

    @pytest.mark.asyncio
    async def test_the_echo_guard_knows_about_it(self):
        """If the microphone hears the "mm-hm" back, it is Alfred's."""
        processor, _session, _emitted = make_processor()
        processor.attach_backchannels(filled_pool())
        await processor.begin()
        await bot_speaks_fully(processor)
        processor._bot_quiet_at -= 10

        await processor.process_frame(
            VADUserStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )

        assert any("." in text for text in processor._recent_own_speech)


class TestFillingNeverBreaksAStart:
    @pytest.mark.asyncio
    async def test_a_broken_pool_does_not_stop_the_interview(self):
        processor, _session, emitted = make_processor()

        class Broken(BackchannelPool):
            async def fill(self, tts):
                raise RuntimeError("no synthesizer today")

        processor.attach_backchannels(Broken())
        processor.attach_backchannel_filler(FakeTTS())

        await processor.begin()

        assert spoken(emitted)  # the opening question was still asked

    @pytest.mark.asyncio
    async def test_filling_does_not_delay_the_opening_question(self):
        """Local audio has no join window to hide eight TTS calls in."""
        import asyncio

        processor, _session, emitted = make_processor()

        class Slow(BackchannelPool):
            async def fill(self, tts):
                await asyncio.sleep(5)
                return 0

        processor.attach_backchannels(Slow())
        processor.attach_backchannel_filler(FakeTTS())

        await asyncio.wait_for(processor.begin(), timeout=1.0)

        assert spoken(emitted)  # asked while the pool was still synthesizing
        processor._cancel_task("_backchannel_task")

    @pytest.mark.asyncio
    async def test_the_pool_is_filled_once(self):
        processor, _session, _emitted = make_processor()
        pool, tts = BackchannelPool(), FakeTTS()
        processor.attach_backchannels(pool)
        processor.attach_backchannel_filler(tts)

        await processor.begin()
        await processor._fill_backchannels()

        assert tts.asked == list(BACKCHANNEL_PHRASES)


def _attempts(session) -> int:
    return sum(item.attempts for item in session._require_driver().agenda)
