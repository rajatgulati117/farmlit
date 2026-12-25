"""The 2026-11-27 failure, driven through the real processor with real frames.

The frames here are the ones Pipecat's output transport broadcasts upstream --
`BotStartedSpeakingFrame`, `BotStoppedSpeakingFrame`, `InterruptionFrame` --
which is what the live run emitted and what no test previously supplied. With
them, "the question was spoken" and "the participant heard the question" become
separable, and the failure becomes reproducible without a microphone.
"""

import pytest
from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    InterruptionFrame,
    TTSSpeakFrame,
)
from pipecat.processors.frame_processor import FrameDirection

from interview_service.voice import (
    SELF_INTERRUPTION_WINDOW_SECONDS,
    is_repair_request,
)

from .test_voice import final_frame, make_processor


async def bot_speaks_fully(processor) -> None:
    """The whole utterance reaches the participant."""
    await processor.process_frame(
        BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
    )
    await processor.process_frame(
        BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
    )


async def bot_is_cut_off_before_a_word(processor) -> None:
    """The audio is cancelled with nothing played: the live failure's shape."""
    await processor.process_frame(InterruptionFrame(), FrameDirection.DOWNSTREAM)
    await processor.process_frame(
        BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
    )


async def bot_is_cut_off_mid_sentence(processor) -> None:
    """A real barge-in: the participant talks over a question already playing."""
    await processor.process_frame(
        BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
    )
    # Deliberately past the self-interruption window. Inside it an interruption
    # is taken for Alfred's own voice returning through the microphone and is
    # refused, which is a different outcome with its own test below. Reaching
    # into `_speaking_began_at` is the only way to age the utterance without
    # making the suite wait out the window in real time.
    processor._speaking_began_at -= SELF_INTERRUPTION_WINDOW_SECONDS + 0.1
    await processor.process_frame(InterruptionFrame(), FrameDirection.DOWNSTREAM)
    await processor.process_frame(
        BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
    )


async def bot_hears_himself_through_the_speakers(processor) -> None:
    """The 2026-12-04 failure: his own opening words trip the VAD at ~430ms."""
    await processor.process_frame(
        BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
    )
    await processor.process_frame(InterruptionFrame(), FrameDirection.DOWNSTREAM)


def agenda_item(session, key):
    return next(
        item
        for item in session._require_driver().agenda
        if item.spec.key == key
    )


def spoken(emitted):
    return [f.text for f, _d in emitted if isinstance(f, TTSSpeakFrame)]


class TestSelectingAQuestionIsNotAskingIt:
    @pytest.mark.asyncio
    async def test_a_question_heard_in_full_charges_one_attempt(self):
        processor, session, _emitted = make_processor()
        await processor.begin()

        await bot_speaks_fully(processor)

        assert agenda_item(session, "household_size").attempts == 1
        assert processor.dialogue_log.get("a1").delivery.outcome == "delivered"

    @pytest.mark.asyncio
    async def test_a_question_cancelled_before_a_word_charges_nothing(self):
        """The whole fix, in one assertion."""
        processor, session, _emitted = make_processor()
        await processor.begin()

        await bot_is_cut_off_before_a_word(processor)

        item = agenda_item(session, "household_size")
        assert item.attempts == 0
        assert item.status == "uncovered"
        assert processor.dialogue_log.get("a1").delivery.outcome == "cancelled"

    @pytest.mark.asyncio
    async def test_a_question_cut_off_mid_sentence_charges_nothing(self):
        processor, session, _emitted = make_processor()
        await processor.begin()

        await bot_is_cut_off_mid_sentence(processor)

        assert agenda_item(session, "household_size").attempts == 0
        assert processor.dialogue_log.get("a1").delivery.outcome == "truncated"

    @pytest.mark.asyncio
    async def test_two_cancelled_questions_do_not_exhaust_the_item(self):
        """Two selections used to exhaust an item with nobody hearing a thing.

        That is what let the live run report itself complete: every item read as
        attempted, so `is_finished` agreed, and the interview concluded having
        asked three of seven questions.
        """
        processor, session, _emitted = make_processor()
        await processor.begin()
        # The first question plays, which is how this transport proves it
        # reports Alfred's speech at all.
        await bot_speaks_fully(processor)
        await processor.process_frame(
            final_frame("no allergies"), FrameDirection.DOWNSTREAM
        )

        for text in ("and nothing medical", "nor any diets"):
            await bot_is_cut_off_before_a_word(processor)
            # The afterthought that cancelled the audio, arriving as speech.
            await processor.process_frame(
                final_frame(text), FrameDirection.DOWNSTREAM
            )

        item = agenda_item(session, "produce")
        assert item.attempts == 0
        assert item.status == "uncovered"
        assert not session.is_complete()


class TestSpeechIsNotAnAnswerToAQuestionNobodyHeard:
    @pytest.mark.asyncio
    async def test_the_question_is_asked_again_instead_of_being_answered(self):
        processor, session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)
        await processor.process_frame(
            final_frame("no allergies"), FrameDirection.DOWNSTREAM
        )
        turns_before = len(session._require_driver().transcript)

        await bot_is_cut_off_before_a_word(processor)
        await processor.process_frame(
            final_frame("and no kaddu either"), FrameDirection.DOWNSTREAM
        )

        # Not recorded as the answer to a question that never played, and the
        # same question is put again rather than the agenda moving on. The
        # reaction is chosen again from the longer answer; the first one, like
        # the question, was never heard.
        assert len(session._require_driver().transcript) == turns_before
        assert spoken(emitted)[-1].endswith(
            agenda_item(session, "produce").spec.questions["en"]
        )

    @pytest.mark.asyncio
    async def test_the_late_speech_is_kept_on_the_answer_it_belongs_to(self):
        processor, session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)
        await processor.process_frame(
            final_frame("no bhindi"), FrameDirection.DOWNSTREAM
        )

        # The next question is cancelled by an afterthought to that answer.
        await bot_is_cut_off_before_a_word(processor)
        await processor.process_frame(
            final_frame("and no kaddu either"), FrameDirection.DOWNSTREAM
        )

        transcript = session._require_driver().transcript
        participant = [e for e in transcript if e["role"] == "participant"]
        assert participant[-1]["text"] == "no bhindi and no kaddu either"

    @pytest.mark.asyncio
    async def test_the_afterthought_links_to_its_answer_in_the_log(self):
        processor, _session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)
        await processor.process_frame(
            final_frame("no bhindi"), FrameDirection.DOWNSTREAM
        )
        await bot_is_cut_off_before_a_word(processor)
        await processor.process_frame(
            final_frame("and no kaddu either"), FrameDirection.DOWNSTREAM
        )

        log = processor.dialogue_log
        answer = log.by_speaker("participant")[0]
        assert log.effective_text(answer.id) == "no bhindi and no kaddu either"
        # And a quote may therefore span the afterthought.
        assert log.supports_quote(answer.id, "no kaddu")

    @pytest.mark.asyncio
    async def test_insisting_is_bounded(self):
        """A pipeline cancelling every question must not repeat one for ever."""
        processor, session, emitted = make_processor()
        await processor.begin()

        for _ in range(4):
            await bot_is_cut_off_before_a_word(processor)
            await processor.process_frame(
                final_frame("no allergies"), FrameDirection.DOWNSTREAM
            )

        # It gave up insisting and took the speech as the answer, so the
        # interview moved on rather than stalling on one question.
        assert session._require_driver().transcript != []
        assert agenda_item(session, "household_size").covered


class TestATransportThatNeverReportsSpeakingIsNotPenalised:
    """The console and every offline test emit no bot-speaking frames at all.

    "No start frame was seen" and "the audio never played" are the same
    absence, so until one has been seen the record must observe without
    steering -- otherwise every answer is refused and Alfred re-asks for ever.
    """

    @pytest.mark.asyncio
    async def test_an_answer_still_lands_with_no_delivery_frames(self):
        processor, session, _emitted = make_processor()
        await processor.begin()

        await processor.process_frame(
            final_frame("no allergies"), FrameDirection.DOWNSTREAM
        )

        assert agenda_item(session, "household_size").attempts == 1
        assert session._require_driver().transcript[-1]["text"] == "no allergies"

    @pytest.mark.asyncio
    async def test_an_interruption_alone_does_not_block_the_next_answer(self):
        processor, session, _emitted = make_processor()
        await processor.begin()

        await processor.process_frame(
            InterruptionFrame(), FrameDirection.DOWNSTREAM
        )
        await processor.process_frame(
            final_frame("no allergies"), FrameDirection.DOWNSTREAM
        )

        assert session._require_driver().transcript[-1]["text"] == "no allergies"


class TestWhatTheRecordHolds:
    @pytest.mark.asyncio
    async def test_a_repeat_for_a_repair_request_is_not_a_second_attempt(self):
        processor, session, emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        # Spelled with the question mark Sarvam actually emits.
        await processor.process_frame(
            final_frame("Can you repeat that?"), FrameDirection.DOWNSTREAM
        )
        await bot_speaks_fully(processor)

        assert agenda_item(session, "household_size").attempts == 1
        asking = [
            u for u in processor.dialogue_log.by_speaker("agent")
            if u.asks_slot is not None
        ]
        assert len(asking) == 1

    @pytest.mark.asyncio
    async def test_the_question_is_recorded_against_its_mission_slot(self):
        processor, _session, _emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)

        assert processor.dialogue_log.get("a1").asks_slot == "household_size"

    @pytest.mark.asyncio
    async def test_both_sides_of_the_conversation_are_in_the_log(self):
        processor, _session, _emitted = make_processor()
        await processor.begin()
        await bot_speaks_fully(processor)
        await processor.process_frame(
            final_frame("no allergies"), FrameDirection.DOWNSTREAM
        )

        log = processor.dialogue_log
        assert [u.speaker for u in log][:3] == ["agent", "participant", "agent"]
        assert log.participant_transcript() == "no allergies"


class TestARepairRequestIsRecognisedAsPunctuated:
    """Sarvam emits terminal punctuation, and every repair phrase is a question.

    The normalizer stripped "." and "!" but not "?", so the natural way of
    asking -- "Can you repeat that?" -- matched nothing, the repair path was
    unreachable, and the request was recorded as the answer to the question it
    was asking about.
    """

    @pytest.mark.parametrize(
        "text",
        [
            "Can you repeat that?",
            "can you repeat that",
            "Say that again.",
            "What did you say?",
            "Sorry?",
            "Phir se?",
        ],
    )
    def test_however_it_is_punctuated(self, text):
        assert is_repair_request(text)

    @pytest.mark.parametrize("text", ["no allergies", "none?", "I love tang!"])
    def test_a_real_answer_is_not_a_repair_request(self, text):
        assert not is_repair_request(text)
