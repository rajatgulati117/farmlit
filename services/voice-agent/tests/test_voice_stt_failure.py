"""What Alfred does when he can no longer hear, driven through the real processor.

The second half of the 2026-11-29 interview was silence. The recogniser had
died, every word the participant said reached nothing, and the processor --
which had no way to tell a dead microphone from a thoughtful pause -- sat in
AWAITING_ANSWER and said nothing at all. The error frames were travelling
through `process_frame` the whole time.

These tests supply those frames, which no test previously did.
"""

import pytest
from pipecat.frames.frames import EndWorkerFrame, ErrorFrame, TTSSpeakFrame
from pipecat.processors.frame_processor import FrameDirection

from interview_service.stt_resilience import (
    UNRECOVERABLE_ERROR_MESSAGE,
    RecogniserErrorFrame,
    RecogniserUnrecoverableFrame,
)
from interview_service.voice import (
    MAX_RECOGNISER_FAILURES,
    PHRASES,

)

from .test_voice import final_frame, make_processor
from .test_voice_delivery import bot_speaks_fully, spoken


async def recogniser_fails(processor, times: int = 1) -> None:
    """One dead socket, reported the way the resilient service reports it."""
    for _ in range(times):
        await processor.process_frame(
            RecogniserErrorFrame(
                error="Error sending audio to Sarvam: keepalive ping timeout"
            ),
            FrameDirection.DOWNSTREAM,
        )


async def recogniser_gives_up(processor) -> None:
    await processor.process_frame(
        RecogniserUnrecoverableFrame(error=UNRECOVERABLE_ERROR_MESSAGE),
        FrameDirection.DOWNSTREAM,
    )


def ended(emitted) -> list:
    return [f for f, _d in emitted if isinstance(f, EndWorkerFrame)]


class TestOneFailureIsNotTheEndOfTheCall:
    @pytest.mark.asyncio
    async def test_a_single_error_keeps_the_interview_open(self):
        """The recogniser is already reconnecting; hanging up would be premature."""
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        await recogniser_fails(processor)

        assert ended(emitted) == []
        assert PHRASES["en"].recogniser_failure not in spoken(emitted)

    @pytest.mark.asyncio
    async def test_the_interview_still_works_afterwards(self):
        processor, session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        await recogniser_fails(processor)
        await processor.process_frame(
            final_frame("No allergies at all"), FrameDirection.DOWNSTREAM
        )

        assert ended(emitted) == []
        assert len(spoken(emitted)) > 1

    @pytest.mark.asyncio
    async def test_the_error_still_travels_downstream(self):
        """Handling an error must not swallow it: the worker logs it too."""
        processor, _session, emitted = make_processor()
        await processor.begin()

        await recogniser_fails(processor)

        assert any(isinstance(f, ErrorFrame) for f, _d in emitted)


class TestARecogniserThatWillNotComeBackEndsTheCall:
    @pytest.mark.asyncio
    async def test_repeated_failures_make_alfred_say_so(self):
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        await recogniser_fails(processor, times=MAX_RECOGNISER_FAILURES)

        assert PHRASES["en"].recogniser_failure in spoken(emitted)

    @pytest.mark.asyncio
    async def test_repeated_failures_end_the_pipeline(self):
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        await recogniser_fails(processor, times=MAX_RECOGNISER_FAILURES)

        assert len(ended(emitted)) == 1

    @pytest.mark.asyncio
    async def test_an_unrecoverable_recogniser_does_not_wait_to_be_counted(self):
        """Nothing further will arrive to count, so the first one has to act."""
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        await recogniser_gives_up(processor)

        assert PHRASES["en"].recogniser_failure in spoken(emitted)
        assert len(ended(emitted)) == 1

    @pytest.mark.asyncio
    async def test_alfred_apologises_before_he_hangs_up(self):
        """Silence is the one response the participant cannot interpret."""
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        await recogniser_gives_up(processor)

        order = [
            type(frame).__name__
            for frame, _d in emitted
            if isinstance(frame, (TTSSpeakFrame, EndWorkerFrame))
        ]
        assert order[-2:] == ["TTSSpeakFrame", "EndWorkerFrame"]

    @pytest.mark.asyncio
    async def test_the_call_ends_once_however_many_errors_follow(self):
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        await recogniser_gives_up(processor)
        await recogniser_fails(processor, times=5)

        assert len(ended(emitted)) == 1
        assert spoken(emitted).count(PHRASES["en"].recogniser_failure) == 1


class TestTheHandlerNeverBreaksTheFrameLoop:
    @pytest.mark.asyncio
    async def test_a_failure_inside_the_handler_is_swallowed(self):
        processor, _session, emitted = make_processor()
        await processor.begin()

        async def explode(*_args, **_kwargs):
            raise RuntimeError("the record is broken")

        processor.abandon = explode

        # The frame still has to come back out of process_frame.
        await recogniser_gives_up(processor)

        assert any(isinstance(f, ErrorFrame) for f, _d in emitted)

    @pytest.mark.asyncio
    async def test_an_error_after_the_interview_finished_is_ignored(self):
        processor, _session, emitted = make_processor()
        await processor.begin()
        processor._finished = True
        before = len(emitted)

        await recogniser_gives_up(processor)

        assert ended(emitted) == []
        assert len(emitted) == before + 1


class TestAMuteSynthesizerDoesNotApologiseForBeingDeaf:
    """2026-11-29: Sarvam ran out of TTS credit mid-call.

    The error arrived as a plain ErrorFrame, was counted three times as a
    recogniser failure, and Alfred hung up saying he could no longer hear --
    while hearing was the one part of the pipeline still working. Whoever
    read that log next would have gone looking at the recogniser.
    """

    @pytest.mark.asyncio
    async def test_a_tts_failure_is_not_reported_as_deafness(self):
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        for _ in range(MAX_RECOGNISER_FAILURES):
            await processor.process_frame(
                ErrorFrame(error="TTS Error: Credits exhausted."),
                FrameDirection.DOWNSTREAM,
            )

        assert PHRASES["en"].pipeline_failure in spoken(emitted)
        assert PHRASES["en"].recogniser_failure not in spoken(emitted)

    @pytest.mark.asyncio
    async def test_a_recogniser_failure_still_says_it_cannot_hear(self):
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        for _ in range(MAX_RECOGNISER_FAILURES):
            await processor.process_frame(
                RecogniserErrorFrame(error="keepalive ping timeout"),
                FrameDirection.DOWNSTREAM,
            )

        assert PHRASES["en"].recogniser_failure in spoken(emitted)

    @pytest.mark.asyncio
    async def test_either_way_the_call_ends(self):
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        for _ in range(MAX_RECOGNISER_FAILURES):
            await processor.process_frame(
                ErrorFrame(error="TTS Error: Credits exhausted."),
                FrameDirection.DOWNSTREAM,
            )

        assert len(ended(emitted)) == 1
