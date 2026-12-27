"""Offline tests for the Pipecat frame-to-session adapter.

No microphone, speaker, Sarvam socket, Gemini request, or Supabase client is
created here.  Synthetic Pipecat transcription frames enter the real
``VoiceInterviewProcessor``.  The processor drives an ``InterviewSession``
whose engine uses the same deterministic structured-model seam as the text
tests.  This proves the voice layer changes I/O while preserving the brain.
"""

import asyncio

import pytest
from pipecat.frames.frames import (
    EndWorkerFrame,
    InterimTranscriptionFrame,
    InterruptionFrame,
    TTSSpeakFrame,
    TranscriptionFrame,
)
from pipecat.processors.frame_processor import FrameDirection

from interview_service.engine import InterviewEngine
from interview_service.session import InterviewSession
from interview_service.voice import (
    VoiceInterviewProcessor,
    build_daily_audio_pipeline,
)

from interview_service.phrases import PHRASES

from .fakes import FULL_INTERVIEW, AgreeableModel




# BLOCK 1: Build the real processor while replacing only its outbound frame
# connection.  Capturing TTSSpeakFrame and EndWorkerFrame values lets the assertions
# observe exactly what TTS and the pipeline would receive.
def make_processor(turn_hold_seconds=0.0, **processor_kwargs):
    session = InterviewSession(InterviewEngine(AgreeableModel()))
    # A zero hold window submits each finished transcript immediately, which
    # keeps these turn-by-turn assertions free of timers. The hold itself is
    # exercised directly in BLOCK 9.
    processor = VoiceInterviewProcessor(
        session, background_turns=False,
        language="en",
        turn_hold_seconds=turn_hold_seconds,
        **processor_kwargs,
    )
    emitted = []

    async def capture(frame, direction=FrameDirection.DOWNSTREAM):
        emitted.append((frame, direction))

    processor.push_frame = capture

    # Tests must not spend the synthesizer's settle window in real time. The
    # waits are recorded instead, so a test can assert on them without the
    # suite paying for them.
    processor.waits = []

    async def record_wait(seconds):
        processor.waits.append(seconds)

    processor._sleep = record_wait
    return processor, session, emitted


def final_frame(text, confidence=0.99):
    return TranscriptionFrame(
        text=text,
        user_id="offline-user",
        timestamp="2026-10-20T08:00:00Z",
        result={"confidence": confidence, "request_id": "offline-test"},
        finalized=True,
    )


# BLOCK 2: A whole interview through synthetic frames learns what text would.
@pytest.mark.asyncio
async def test_voice_frames_produce_payload_identical_to_text_path():
    processor, _, _ = make_processor()
    await processor.begin()
    for answer in FULL_INTERVIEW:
        await processor.process_frame(final_frame(answer), FrameDirection.DOWNSTREAM)

    text_session = InterviewSession(InterviewEngine(AgreeableModel()))
    text_session.start("en")
    for answer in FULL_INTERVIEW:
        text_session.submit_answer(answer)
    assert processor.payload == text_session.finalize()
    assert processor.payload["state"]["householdSize"] == 4


@pytest.mark.asyncio
async def test_low_confidence_answer_requires_read_back_confirmation():
    processor, session, emitted = make_processor()
    await processor.begin()

    await processor.process_frame(
        final_frame("no mushrooms", confidence=0.42),
        FrameDirection.DOWNSTREAM,
    )
    assert processor.awaiting_confirmation
    assert len(session._require_driver().transcript) == 0
    assert emitted[-1][0].text == 'I heard: no mushrooms. Is that right?'

    await processor.process_frame(
        final_frame("maybe", confidence=0.99), FrameDirection.DOWNSTREAM
    )
    assert processor.awaiting_confirmation
    assert len(session._require_driver().transcript) == 0
    assert "Please say yes" in emitted[-1][0].text

    await processor.process_frame(
        final_frame("haan", confidence=0.99), FrameDirection.DOWNSTREAM
    )
    assert not processor.awaiting_confirmation
    assert len(session._require_driver().transcript) == 2


# BLOCK 4: Partial streaming text is diagnostic only.  It must never consume
# a turn because Sarvam may revise it before the final TranscriptionFrame.
@pytest.mark.asyncio
async def test_interim_transcript_does_not_advance_the_interview():
    processor, session, emitted = make_processor()
    await processor.begin()
    before = len(emitted)

    partial = InterimTranscriptionFrame(
        text="I might be vegetar",
        user_id="offline-user",
        timestamp="2026-10-20T08:00:00Z",
        result={"confidence": 0.4},
    )
    await processor.process_frame(partial, FrameDirection.DOWNSTREAM)

    assert len(session._require_driver().transcript) == 0
    assert len(emitted) == before


# BLOCK 5: A repeated final frame must not become the answer to the following
# agenda question. This reproduces the provider/frame race seen in local audio.
@pytest.mark.asyncio
async def test_duplicate_final_transcript_is_consumed_only_once():
    processor, session, _emitted = make_processor()
    await processor.begin()
    duplicate = final_frame("Hello Hello Hello.")

    await processor.process_frame(duplicate, FrameDirection.DOWNSTREAM)
    await processor.process_frame(duplicate, FrameDirection.DOWNSTREAM)

    assert len(session._require_driver().transcript) == 2
    assert session._require_driver().transcript[-1]["text"] == "Hello Hello Hello."


# BLOCK 6: A final transcript that races ahead of the opening question is
# ignored at the transport boundary rather than violating the engine invariant.
# It is answered with a holding line rather than silence: selecting the first
# question can take seconds, and dropping speech without a word is what made a
# slow start indistinguishable from a dead call.
@pytest.mark.asyncio
async def test_final_transcript_before_begin_is_held_off_not_recorded():
    processor, session, emitted = make_processor()

    await processor.process_frame(
        final_frame("too early"), FrameDirection.DOWNSTREAM
    )

    assert [frame.text for frame, _ in emitted] == [PHRASES["en"].still_preparing]
    assert session.is_complete() is False
    assert session._driver is None


# BLOCK 7: The Daily path is constructed offline with fake credentials. This
# does not join a room or contact Sarvam; it proves the selected transport sits
# at the two edges while the same STT, brain, and TTS stages stay in order.
def test_daily_pipeline_has_shared_sarvam_and_brain_stages():
    processor, _session, _emitted = make_processor()

    pipeline = build_daily_audio_pipeline(
        brain=processor,
        sarvam_api_key="offline-sarvam-key",
        room_url="https://example.daily.co/offline-room",
        bot_token="offline-bot-token",
        daily_api_key="offline-daily-key",
    )

    names = [type(stage).__name__ for stage in pipeline.processors]
    # The two turn-detection stages are part of the contract and their
    # positions are not incidental: the turn-stop strategy needs input audio,
    # the VAD frames and the final transcript, so it must sit after both VAD
    # and STT, and the brain must sit after it to hear the turn-end decision.
    #
    # The recogniser is the reconnecting subclass, and naming it here is
    # deliberate. The stock `SarvamSTTService` treats a closed socket as
    # permanent, which cost the second half of the 2026-11-29 interview, so a
    # pipeline that quietly reverted to it is a regression worth failing on.
    assert names[1:-1] == [
        "DailyInputTransport",
        "VADProcessor",
        "ReconnectingSarvamSTTService",
        "UserTurnProcessor",
        "VoiceInterviewProcessor",
        "SarvamTTSService",
        # Between TTS and the transport, so it sees the audio the transport is
        # about to claim Alfred spoke. The 2026-11-29 recording caught a
        # 3.27s playback window with no sound in it at all.
        "BotAudioWitness",
        "DailyOutputTransport",
    ]


# BLOCK 8: Daily configures deferred start while the bot joins. Before its
# first-participant callback invokes ``begin``, the session has no driver and
# cannot consume an answer; the callback then produces the opening question.
@pytest.mark.asyncio
async def test_daily_mode_defers_opening_until_participant_event():
    session = InterviewSession(InterviewEngine(AgreeableModel()))
    processor = VoiceInterviewProcessor(
        session, background_turns=False,
        language="en",
        begin_on_start_frame=False,
    )
    emitted = []

    async def capture(frame, direction=FrameDirection.DOWNSTREAM):
        emitted.append((frame, direction))

    processor.push_frame = capture
    assert session._driver is None

    # This is the same public call used by the registered Daily event handler.
    await processor.begin()
    assert session._driver is not None
    assert isinstance(emitted[-1][0], TTSSpeakFrame)


# BLOCK 9: A participant who pauses mid-thought must still produce one answer.
# Sarvam ends an utterance on silence, so the pause arrives as two finished
# transcripts. The hold window joins them instead of letting the first half
# sentence answer the question on its own.
@pytest.mark.asyncio
async def test_pause_mid_answer_produces_one_joined_turn():
    processor, session, _emitted = make_processor(turn_hold_seconds=5.0)
    await processor.begin()

    await processor.process_frame(
        final_frame("I'm vegetarian"), FrameDirection.DOWNSTREAM
    )
    assert session._require_driver().transcript == []

    await processor.process_frame(
        final_frame("but my wife eats chicken"), FrameDirection.DOWNSTREAM
    )
    await processor.flush_pending_turn()

    transcript = session._require_driver().transcript
    assert transcript[-1]["text"] == "I'm vegetarian but my wife eats chicken"
    assert len(transcript) == 2


# A repeated final frame inside one held turn must extend nothing.
@pytest.mark.asyncio
async def test_repeated_segment_inside_a_held_turn_is_not_appended():
    processor, session, _emitted = make_processor(turn_hold_seconds=5.0)
    await processor.begin()

    for _ in range(2):
        await processor.process_frame(
            final_frame("no mushrooms"), FrameDirection.DOWNSTREAM
        )
    await processor.flush_pending_turn()

    assert session._require_driver().transcript[-1]["text"] == "no mushrooms"


# BLOCK 10: A barge-in belongs to the interrupted turn. Whatever was held
# during Alfred's own speech is dropped rather than prefixed onto the answer
# the participant is now giving.
@pytest.mark.asyncio
async def test_interruption_discards_the_held_turn():
    # Direct mode keeps the base class from building the internal frame queue
    # that a real pipeline worker would own and tear down.
    processor, session, _emitted = make_processor(
        turn_hold_seconds=5.0, enable_direct_mode=True
    )
    await processor.begin()

    await processor.process_frame(
        final_frame("wait"), FrameDirection.DOWNSTREAM
    )
    await processor.process_frame(
        InterruptionFrame(), FrameDirection.DOWNSTREAM
    )
    await processor.process_frame(
        final_frame("no allergies"), FrameDirection.DOWNSTREAM
    )
    await processor.flush_pending_turn()

    assert session._require_driver().transcript[-1]["text"] == "no allergies"



# BLOCK 11: One utterance per turn, carrying the affirmation and the question
# together.
#
# This replaces the opposite contract. The affirmation used to be spoken before
# the slower next-question call, so that call's latency overlapped speech rather
# than silence. Measured on a live call, that produced an unbroken blurt: the
# gap between the two was whatever `next_utterance` happened to cost, 460ms in
# one turn, which is no pause at all. A long unbroken stretch is what makes a
# participant talk over the end of the question, which cuts it off and yields an
# answer to something half heard. One utterance lets TTS own the sentence
# boundary. The cost is the silence the pre-rendered prefix is meant to fill.
@pytest.mark.asyncio
async def test_affirmation_and_question_are_one_utterance():
    processor, session, emitted = make_processor()
    await processor.begin()

    spoken = []

    async def capture(frame, direction=FrameDirection.DOWNSTREAM):
        emitted.append((frame, direction))
        if isinstance(frame, TTSSpeakFrame):
            spoken.append(frame.text)

    processor.push_frame = capture

    spoken_when_next_question_ran = []
    real_next_utterance = session.next_utterance

    def observing_next_utterance():
        spoken_when_next_question_ran.extend(spoken)
        return real_next_utterance()

    session.next_utterance = observing_next_utterance
    await processor.process_frame(
        final_frame("no allergies"), FrameDirection.DOWNSTREAM
    )

    # Nothing is spoken until both model calls have returned.
    assert spoken_when_next_question_ran == []
    # Exactly one utterance for the turn, and it carries both parts.
    assert len(spoken) == 1
    assert spoken[0].startswith("Noted, thank you. ")
    # Only the question is re-speakable on a repair request, so the affirmation
    # must not be part of it.
    assert processor._last_question is not None
    assert not processor._last_question.startswith("Noted")
    assert spoken[0].endswith(processor._last_question)


@pytest.mark.asyncio
async def test_a_failure_choosing_the_next_question_does_not_repeat_the_old_one():
    processor, session, emitted = make_processor()
    await processor.begin()
    real_next_utterance = session.next_utterance
    failures = [AttributeError("no such food")]

    def failing_once():
        if failures:
            raise failures.pop()
        return real_next_utterance()

    session.next_utterance = failing_once
    for answer in FULL_INTERVIEW:
        await processor.process_frame(final_frame(answer), FrameDirection.DOWNSTREAM)

    # The first answer was kept, so the call went on to the next question.
    spoken = [frame.text for frame, _ in emitted if isinstance(frame, TTSSpeakFrame)]
    assert sum("How many people eat at home" in text for text in spoken) == 1
    assert processor.payload["state"]["householdSize"] == 4
    assert len(processor.payload["state"]["items"]) == 2


# BLOCK 12: A participant who leaves, or who never joins, ends the run. The bot
# previously held the Daily room open until its TTL expired.
@pytest.mark.asyncio
async def test_participant_leaving_ends_the_pipeline_once():
    processor, _session, emitted = make_processor()
    await processor.begin()

    await processor.abandon("the participant left the call")
    await processor.abandon("the participant left the call")

    end_frames = [frame for frame, _ in emitted if isinstance(frame, EndWorkerFrame)]
    assert len(end_frames) == 1


@pytest.mark.asyncio
async def test_no_participant_before_the_deadline_ends_the_pipeline():
    session = InterviewSession(InterviewEngine(AgreeableModel()))
    processor = VoiceInterviewProcessor(
        session, background_turns=False,
        language="en",
        begin_on_start_frame=False,
        join_deadline_seconds=0.01,
    )
    emitted = []

    async def capture(frame, direction=FrameDirection.DOWNSTREAM):
        emitted.append((frame, direction))

    processor.push_frame = capture
    # This is the same private arm that StartFrame handling performs for the
    # deferred-start (Daily) configuration, without constructing a StartFrame.
    processor._arm_join_watchdog()
    await asyncio.sleep(0.1)

    assert session._driver is None
    assert any(isinstance(frame, EndWorkerFrame) for frame, _ in emitted)
