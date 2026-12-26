"""The 2026-12-25 call: pauses in a list, an echo-like answer, silence.

Turns run in the background here, as they do on a real call. The other voice
tests step through frames one at a time and could not see these failures.
"""

import asyncio

import pytest
from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    TranscriptionFrame,
    TTSSpeakFrame,
    UserStartedSpeakingFrame,
    UserStoppedSpeakingFrame,
    VADUserStartedSpeakingFrame,
)
from pipecat.processors.frame_processor import FrameDirection

from interview_service import voice
from interview_service.engine import InterviewEngine
from interview_service.session import InterviewSession
from interview_service.voice import VoiceInterviewProcessor, is_repair_request, sounds_unfinished

from .fakes import ScriptedModel, bought, decision

LIST = "palak and aloo and lettuce"


@pytest.fixture
def call(monkeypatch):
    monkeypatch.setattr(voice, "LIST_REPLY_GAP_SECONDS", 0.15)
    monkeypatch.setattr(voice, "REPLY_GAP_SECONDS", 0.02)
    monkeypatch.setattr(voice, "SPEECH_SETTLE_SECONDS", 0.0)
    monkeypatch.setattr(voice, "NUDGE_AFTER_SECONDS", 0.2)
    model = ScriptedModel(**{LIST: decision(items=[bought("palak"), bought("aloo"), bought("lettuce")])})
    processor = VoiceInterviewProcessor(
        InterviewSession(InterviewEngine(model)), language="en", turn_hold_seconds=5
    )
    said: list[str] = []

    async def capture(frame, direction=FrameDirection.DOWNSTREAM):
        if isinstance(frame, TTSSpeakFrame):
            said.append(frame.text)

    processor.push_frame = capture
    processor.said = said
    return processor


async def send(call, *frames):
    for frame in frames:
        await call.process_frame(frame, FrameDirection.DOWNSTREAM)


async def bot_talks(call):
    await send(call, BotStartedSpeakingFrame(), BotStoppedSpeakingFrame())


async def says(call, text):
    await send(
        call, VADUserStartedSpeakingFrame(), UserStartedSpeakingFrame(),
        TranscriptionFrame(text, "user", "now"), UserStoppedSpeakingFrame(),
    )


async def up_to_the_list(call):
    await call.begin()
    await bot_talks(call)
    await says(call, "four of us")
    await asyncio.sleep(0.1)
    await bot_talks(call)
    call.said.clear()


@pytest.mark.asyncio
async def test_a_pause_in_a_list_is_not_the_end_of_it(call):
    await up_to_the_list(call)
    await says(call, "palak and aloo")
    await asyncio.sleep(0.08)
    await says(call, "and lettuce")
    await asyncio.sleep(0.4)
    assert len(call.said) == 1
    assert "Spinach" in call.said[0]
    assert "lettuce" in call._session._require_driver().profile.items


@pytest.mark.asyncio
async def test_an_answer_in_the_questions_own_words_is_heard(call):
    await call.begin()
    await bot_talks(call)
    call._last_question = "Have you grown plants before, or is this your first time?"
    call._recent_own_speech.append(call._last_question)
    call._bot_quiet_at -= 0.6
    await send(call, VADUserStartedSpeakingFrame())
    assert not call._is_own_voice("this your first time")
    call._onset_near_bot = True
    assert call._is_own_voice("this your first time")


@pytest.mark.asyncio
async def test_an_echo_cannot_come_before_the_words_it_echoes(call):
    await call.begin()
    call._recent_own_speech.append("क्या आपने पहले plants उगाए हैं, या ये first time होगा?")
    await send(call, BotStartedSpeakingFrame())
    call._speaking_began_at -= 2.1
    await send(call, VADUserStartedSpeakingFrame())
    assert not call._is_own_voice("ये first time होगा।")
    assert call._is_own_voice("क्या आपने पहले plants")


@pytest.mark.asyncio
async def test_silence_brings_the_question_back_but_not_for_ever(call):
    await call.begin()
    call.said.clear()
    for _ in range(4):
        await bot_talks(call)
        await asyncio.sleep(0.25)
    assert len(call.said) == voice.MAX_NUDGES
    assert call.said[0].startswith("No hurry")


def test_asking_what_the_question_was_is_not_an_answer():
    assert is_repair_request("Sorry, question क्या था?")
    assert not is_repair_request("ये first time होगा।")


def test_a_trailing_comma_or_and_means_more_is_coming():
    assert sounds_unfinished("प्याज़, टमाटर,")
    assert sounds_unfinished("कैप्सिकम। और")
    assert not sounds_unfinished("ये सब काफी खरीदते हैं।")
