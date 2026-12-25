"""Two questions must never be spoken back to back, and a resume is not a cut.

Both faults come from the 2026-12-04 run, and the first one was mine: the
2026-12-03 talk-over fix made `_speak` wait for the participant to stop
talking, but the turn left SUBMITTING before that wait began. So while one
question sat waiting its turn to be spoken, a transcript could claim the turn,
run both model calls and produce a second question. The signature in the log
is exact -- every double-question is preceded by `[held the question Xs]`:

    [held the question 1.30s so as not to talk over you]
    TTS: How do you like spice and tanginess in your food?
    [turn state] submitting -> awaiting_answer
    [no delivery was ever reported for 'a6'; recording it as unheard]
    TTS: Which cuisines do you love, feel neutral about, or dislike?

The second fault is the other half of the same bad interview. An
`InterruptionFrame` arrived 4.2s AFTER `BotStoppedSpeakingFrame` -- the
participant paused mid-answer and resumed -- and the handler settled a
question that had played in full as one they never heard. Their answer was
then refused as "the open question was never heard" and the question was
asked twice.
"""

import asyncio

import pytest
from pipecat.frames.frames import InterruptionFrame, TTSSpeakFrame
from pipecat.processors.frame_processor import FrameDirection

from interview_service.voice import TurnState

from .test_voice import final_frame, make_processor
from .test_voice_delivery import agenda_item, bot_speaks_fully


def questions_spoken(emitted):
    return [f.text for f, _d in emitted if isinstance(f, TTSSpeakFrame)]


async def let_the_loop_run(times: int = 6) -> None:
    for _ in range(times):
        await asyncio.sleep(0)


class TestTheTurnIsNotReleasedUntilTheQuestionIsOut:
    @pytest.mark.asyncio
    async def test_it_stays_in_submitting_while_the_question_waits(self):
        """The whole fix, as one assertion about state."""
        processor, _session, _emitted = make_processor()
        await processor.begin()
        # The participant is mid-sentence, so `_speak` will hold the question.
        processor._participant_speaking = True
        processor._participant_quiet.clear()

        processor._enter(TurnState.SUBMITTING, "test claims the turn")
        task = asyncio.ensure_future(processor._accept_answer("no allergies"))
        await let_the_loop_run()

        assert processor._turn_state is TurnState.SUBMITTING

        processor._participant_speaking = False
        processor._participant_quiet.set()
        await task
        assert processor._turn_state is TurnState.AWAITING_ANSWER

    @pytest.mark.asyncio
    async def test_a_transcript_arriving_during_the_wait_speaks_no_question(self):
        """The live symptom: two questions, one after the other."""
        processor, _session, emitted = make_processor()
        await processor.begin()
        before = len(questions_spoken(emitted))
        processor._participant_speaking = True
        processor._participant_quiet.clear()

        processor._enter(TurnState.SUBMITTING, "test claims the turn")
        task = asyncio.ensure_future(processor._accept_answer("no allergies"))
        await let_the_loop_run()
        # Exactly what happened live: they keep talking while the question is
        # held, and that speech used to start a whole second turn.
        await processor.process_frame(
            final_frame("and nothing medical"), FrameDirection.DOWNSTREAM
        )
        await let_the_loop_run()

        processor._participant_speaking = False
        processor._participant_quiet.set()
        await task

        assert len(questions_spoken(emitted)) == before + 1


class TestAResumeIsNotABargeIn:
    @pytest.mark.asyncio
    async def test_a_delivered_question_stays_delivered(self):
        processor, session, _emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)
        assert processor.dialogue_log.get("a1").delivery.outcome == "delivered"

        # 4.2s later in the live trace. Nothing is playing by now.
        await processor.process_frame(
            InterruptionFrame(), FrameDirection.DOWNSTREAM
        )

        assert processor.dialogue_log.get("a1").delivery.outcome == "delivered"
        assert agenda_item(session, "household_size").attempts == 1

    @pytest.mark.asyncio
    async def test_it_does_not_throw_away_their_held_speech(self):
        """The held turn was their own answer, not a barge-in over Alfred."""
        processor, _session, _emitted = make_processor(turn_hold_seconds=5.0)
        await processor.begin()
        await bot_speaks_fully(processor)
        await processor.process_frame(
            final_frame("Tinda, Tori"), FrameDirection.DOWNSTREAM
        )
        assert processor._turn_segments

        await processor.process_frame(
            InterruptionFrame(), FrameDirection.DOWNSTREAM
        )

        assert processor._turn_segments


class TestACancelledQuestionIsStillACancellation:
    @pytest.mark.asyncio
    async def test_no_audio_is_not_the_same_as_nothing_in_flight(self):
        """Guards the wrong version of this fix.

        `_bot_speaking` was the obvious predicate and it is the wrong one: a
        question cancelled before a word of it plays has no audio either, and
        that cancellation is real. What separates the two shapes is whether an
        utterance is still waiting for its delivery to settle.
        """
        processor, _session, _emitted = make_processor()
        await processor.begin()
        assert processor._bot_speaking is False

        assert processor._something_to_interrupt() is True
