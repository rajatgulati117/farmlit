"""Pluggable local-audio and Daily WebRTC voice adapter for Farmlit.

Copied from Alfred on 2026-12-25. The comments below that cite live runs before
that date describe Alfred interviews; the behaviour they explain is unchanged.

What this file is responsible for
---------------------------------
The interview brain already has a complete, tested text contract:

``start(...) -> utterance``
``submit_answer(text) -> utterance``
``finalize() -> what was learned``

This module places a streaming audio shell around that contract.  Pipecat
supplies either local devices or Daily WebRTC audio.  Sarvam turns audio into
text and text back into audio.  ``VoiceInterviewProcessor`` is the narrow
bridge in between: it accepts final transcription frames, applies the
read-back confirmation rule when recognition confidence is low, and hands
accepted text to ``InterviewSession``.

The boundary is deliberate.  This file contains no agenda, coverage,
branching, extraction, family-role, or persistence decisions.  Local and Daily runners therefore keep both this processor and the
interview brain intact.

Runtime flow
------------
1. A local microphone or Daily WebRTC emits 16 kHz mono PCM.
2. Sarvam ``saaras:v4`` streams partial transcripts and emits a final
   ``TranscriptionFrame`` for each utterance.
3. The processor holds a finished transcript for a short silence window so a
   mid-thought pause does not end the turn, then either confirms
   low-confidence text or submits the accepted text to the existing session.
4. The session returns an affirmation of that answer and the next question.
5. Sarvam ``bulbul:v3`` streams 24 kHz speech to a speaker or browser.
6. On completion, the processor finalizes once and ends the Pipecat pipeline.

Secrets remain server-side: SARVAM_API_KEY and DAILY_API_KEY never reach a browser.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
import traceback
import unicodedata
from collections import deque
from collections.abc import Callable
from datetime import datetime, timezone
from difflib import SequenceMatcher
from enum import StrEnum
from pathlib import Path
from typing import Any, Literal

from dotenv import load_dotenv
from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    EndWorkerFrame,
    ErrorFrame,
    Frame,
    InterimTranscriptionFrame,
    InterruptionFrame,
    StartFrame,
    TTSSpeakFrame,
    OutputAudioRawFrame,
    TranscriptionFrame,
    UserStartedSpeakingFrame,
    UserStoppedSpeakingFrame,
    VADUserStartedSpeakingFrame,
    VADUserStoppedSpeakingFrame,
    STTUpdateSettingsFrame,
    TTSUpdateSettingsFrame,
)
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from pipecat.services.settings import STTSettings, TTSSettings

from .daily_room import DailyDevelopmentRoom
from .dialogue import Conversation, Utterance
from .turn_corpus import TurnCorpusWriter
from .agenda import AGENDA, LANGUAGES, Language as InterviewLanguage
from .dialogue import Mission, SlotSpec
from .engine import InterviewEngine
from .llm import SarvamModel
from .languages import fold, requested_language
from .phrases import FILLERS, NO, PHRASES, REPAIR_UTTERANCES, YES
from .phrases_regional import JOINING
from .produce import keyterms
from .audio_witness import BotAudioWitness
from .backchannel import BackchannelPool
from .call_recorder import CallRecorder
from .session import InterviewSession
from .stt_resilience import (
    RecogniserErrorFrame,
    RecogniserUnrecoverableFrame,
    ReconnectingSarvamSTTService,
)


# BLOCK 1: Provider and audio settings.
#
# The rates deliberately match the provider contracts: Sarvam STT receives
# 16 kHz PCM and Bulbul produces 24 kHz audio.  Keeping them named here
# makes accidental transport/provider mismatches visible during review.
STT_SAMPLE_RATE = 16_000
TTS_SAMPLE_RATE = 24_000
# Characters Sarvam buffers before it synthesizes. Each buffer is a separate
# synthesis, and bulbul:v3 samples its prosody per synthesis, so a boundary
# inside a sentence is audible as the pitch and energy stepping mid-question --
# what a participant heard on 2026-12-24 and described as the voice going
# "a bit weird". Pipecat's own default is 50 and its docstring is explicit that
# "lower values reduce latency but may affect quality"; this was 40.
#
# 120 puts every agenda question (80-110 characters) inside one buffer, so the
# question is one synthesis with one prosody. Text shorter than the buffer is
# still spoken: the TTS service flushes the remainder at the end of the turn
# context. The cost is first-byte latency on a long utterance, which is the
# trade Faster IndexTTS-2 measures -- fewer boundaries, lower error, slower
# start.
MIN_TTS_BUFFER_CHARACTERS = 120
SARVAM_STT_MODEL = "saaras:v4"
SARVAM_STT_MODE = "codemix"
# Raj's verdict on `bulbul:v3` / aditya on 2026-12-25 was "the voice modulation
# was really bad". Its temperature had been set to 0.1 so that repeated lines
# matched, which also flattened it. Sarvam recommends v4 Flash for voice agents,
# and an `_enhi_` persona for text that mixes Hindi and English; pace 1.0 is its
# advice for conversation. pipecat does not pass a temperature to this model.
SARVAM_TTS_MODEL = "bulbul:v4-flash"
SARVAM_TTS_VOICE = "ishita_enhi_customer"  # Raj chose this from five samples.
SARVAM_TTS_PACE = 1.0
# A person listing vegetables stops for a second between them. On 2026-12-25
# "प्याज़, टमाटर" was taken as the whole answer 0.4s before "कैप्सिकम", and four
# foods followed. The reply is worked out during this pause and thrown away if
# they go on, so waiting costs little when they really have finished.
REPLY_GAP_SECONDS = 0.35
LIST_REPLY_GAP_SECONDS = 1.5
# "प्याज़, टमाटर," and "कैप्सिकम और" say outright that more is coming.
UNFINISHED_REPLY_GAP_SECONDS = 2.5
_JOINING_WORDS = frozenset({"और", "aur", "and", "या", "or", "फिर", "plus", *JOINING})
OPEN_ENDED_QUESTIONS = frozenset({"produce", "quantities", "preferences"})
# Playback after which talking over a question is answering it, not missing it.
HEARD_ENOUGH_SECONDS = 2.0
# Speech that starts this long after the bot falls silent cannot be its echo.
ECHO_ONSET_SECONDS = 0.35
# Bulbul reads about 13 characters a second; this errs on the fast side.
FASTEST_SPEECH_CHARACTERS_PER_SECOND = 17
# Silence after a question before it is gently put again, and how many times.
NUDGE_AFTER_SECONDS = 9.0
MAX_NUDGES = 2
DEFAULT_LOW_CONFIDENCE_THRESHOLD = 0.75
DUPLICATE_TRANSCRIPT_WINDOW_SECONDS = 3.0
# Sarvam ends an utterance on a silence threshold, so a participant who pauses
# to think ("I'm vegetarian... but my wife eats chicken") produced a final
# transcript at the pause and the brain answered the half sentence. Holding a
# finished transcript briefly and appending any continuation that arrives inside
# the window restores the ordinary human licence to pause mid-thought. This is a
# transport-level timer, not an agenda decision: the text handed to the brain is
# still exactly one answer to one question.
#
# A fixed window is the conservative version of this fix, and it is now the
# SAFETY NET rather than the primary path: Smart Turn decides turn ends from
# prosody (see below), and this timer only closes a turn that the semantic
# detector never closed. It is deliberately kept — the detector can be wrong,
# and a participant whose answer is silently never submitted is a worse failure
# than one whose answer is submitted 600ms late.
DEFAULT_TURN_HOLD_SECONDS = 0.6
# Pipecat's semantic turn analyzer, wired in as of the turn-detection work.
# `ThresholdSmartTurnAnalyzer` is our subclass of its bundled Smart Turn v3.2
# (local ONNX, no download: the model ships inside pipecat and onnxruntime is
# already a pipecat dependency, contrary to the older note this comment
# replaced).
#
# The two silence numbers below do different jobs and must not be confused:
#
# * VAD_STOP_SECONDS is how much silence makes local VAD say "they stopped".
#   It is the floor on how soon a turn CAN end, because Smart Turn is only
#   asked for a verdict once VAD reports a stop. Pipecat's default of 0.2s was
#   argued to be safe because Smart Turn can overrule an early stop with an
#   INCOMPLETE verdict, so a short window costs nothing. That holds only while
#   the semantic verdict is right. On the 2026-12-24 live call it was not: a
#   200ms window asked for a verdict between two items of a list ("Rajma once
#   a week" / "Kadhi Chawal"), the clause scored 0.94 on its own, and the turn
#   closed mid-list. Raised to 0.6s, which is longer than the pause between
#   two dishes and still well inside a real end of turn. The cost is 400ms
#   added to the floor; the alternative is asking the classifier to rule on
#   fragments it cannot read.
# * SMART_TURN_STOP_SECONDS is Smart Turn's own give-up timer — the silence
#   after which it ends the turn without a semantic verdict. Pipecat's 3s made
#   one answer in six wait 4 to 5 seconds for a reply. 1.8s is affordable now
#   that ending a turn too soon is recoverable: see LIST_REPLY_GAP_SECONDS.
VAD_STOP_SECONDS = 0.6
SMART_TURN_STOP_SECONDS = 1.8
# How long after Alfred stops speaking his own voice may still be arriving
# through the microphone. Covers the output buffer, the speaker, the air and
# the recogniser's own lag. Only used when the echo guard is on.
ECHO_GUARD_TAIL_SECONDS = 0.6
# How long after Alfred STARTS an utterance an "interruption" is treated as his
# own voice returning through the microphone rather than a real barge-in.
#
# Measured 2026-12-04: two consecutive live runs died in the same place. The
# VAD fired on his own opening words 434ms and 430ms after playback began, an
# InterruptionFrame tore down the TTS connection, and the opening question was
# never heard. The content guard below identifies that echo correctly -- it
# printed `[ignored: this is Alfred's own question coming back]` both times --
# but it cannot rule until the transcript exists, about a second later, and by
# then the question is already gone. Timing is the only thing available at the
# moment the cancellation has to be refused.
#
# Suppressing the cancellation for the opening of each utterance costs barge-in
# only in the window before the participant has heard enough of a question to
# want to interrupt it. Audio still reaches the recogniser throughout, so a
# participant who answers early is transcribed and held, not lost.
SELF_INTERRUPTION_WINDOW_SECONDS = 1.2
# The same question, asked of content rather than of the clock.
#
# On 2026-11-29 a whole interview was conducted by Alfred with himself. Every
# one of the first fifteen transcripts was his own voice through the laptop
# speakers -- "Do you have any", "Are there increments?", "How do you like
# spice and type?" -- and the session reported `interview_status: completed`
# having never heard the participant say a word. `_echo_suspected` could not
# stop it: it is off unless `--no-headphones` is passed, and switching it on
# disables barge-in entirely, which is too high a price for a guard that is
# needed on every call.
#
# Asking whether the words resemble what Alfred just said costs nothing and
# gives back what the timer alone could not: speech arriving while he is
# audible is dropped when it is his, and honoured as a real interruption when
# it is not. The window below is longer than ECHO_GUARD_TAIL_SECONDS because
# content, not timing, is doing the discriminating here -- in the live trace a
# truncated question's echo landed about 0.9s after he fell silent, already
# outside the 0.6s tail.
ECHO_CONTENT_WINDOW_SECONDS = 5.0
# Fraction of the heard words that must line up with the start of something
# Alfred said. Measured against the 25 transcripts of the 2026-11-29 run: 0.6
# catches fourteen of its fifteen echoes and none of its ten real utterances.
ECHO_MATCH_RATIO = 0.6
# How alike two words must be to count as the same word through a recogniser.
# "increments" for "ingredients" and "type" for "tanginess" are the real
# substitutions this has to absorb.
ECHO_WORD_SIMILARITY = 0.6
# A one-word transcript is only treated as an echo when it is a distinctive
# word. Without this, "no" matches the "not" in half the questions Alfred asks,
# and a participant's shortest and most important answers start disappearing.
ECHO_MIN_SINGLE_WORD_LENGTH = 4
# Seconds of no audio after which the recogniser sends silence to hold its
# socket open. Pipecat implements this (`_send_keepalive`, `_create_keepalive_
# task`) and then leaves it off: `keepalive_timeout` defaults to None. On
# 2026-11-29 the socket closed with "keepalive ping timeout" 1m45s into a live
# interview, and while audio does flow continuously through this pipeline today
# -- VADProcessor forwards every frame, speech or not -- that is a property of
# the current graph rather than a guarantee. Any stage that later gates audio
# on speech would reintroduce the idle socket, so the cheap insurance is bought
# now. Ten seconds with the default five-second idle check means two checks
# pass before anything is sent.
STT_KEEPALIVE_TIMEOUT_SECONDS = 10.0
# How much audio accumulates before the recorder writes it through. A second
# at a time: a call almost always ends with Ctrl-C rather than a clean
# shutdown, and a recording that only survives a graceful exit would be
# missing exactly the runs worth listening to.
RECORDING_FLUSH_BYTES = TTS_SAMPLE_RATE * 2
# The least time between two acknowledgements. A participant who pauses three
# times inside one answer should hear at most one "mm-hm", not three: a
# backchannel is a sign of listening, and a listener who says it every two
# seconds sounds like a machine with a timer, which is what it is.
MIN_SECONDS_BETWEEN_BACKCHANNELS = 4.0
# How long to let the synthesizer settle after an utterance is cancelled,
# before speaking the next one.
#
# Measured 2026-11-29. An afterthought cancelled a question 8ms after it was
# sent; the TTS socket went down at 50.495 and back up at 50.726, and the
# re-ask went out at 51.097 -- 610ms after the first, into a connection that
# had existed for 371ms. Two syntheses were billed, 132 characters for 49
# spoken, and from there to the end of the call the playback windows the
# pipeline reported overlapped one another.
#
# 350ms clears both rebuilds in that trace (231ms and 158ms) with room spare.
SPEECH_SETTLE_SECONDS = 0.35
# How long Alfred will hold a question rather than start it over the
# participant's voice.
#
# On 2026-12-03 the turn detector called a cuisine answer finished at p=0.7652
# after three words -- "I like Indian" -- while the participant was still
# listing. The brain took that as the turn, produced the next question, and
# spoke it 1.4s later into the middle of "South East Asian, I like American
# South". The participant's continuing speech then cancelled that question, so
# it was asked twice and heard once, and the rest of their sentence was
# attributed to a question they had not been asked yet. One early commit, three
# separate failures.
#
# Nothing here second-guesses the detector: the turn is committed and the brain
# has answered. This only delays the audio until there is a gap to put it in.
# The cap exists because a microphone stuck open -- a fan, a television, a
# noisy room -- must not silence Alfred for the rest of the call. 8 seconds is
# the Smart Turn analyser's own window, the longest stretch anything in this
# pipeline reasons over at once.
MAX_WAIT_FOR_PARTICIPANT_SECONDS = 20.0

# Sarvam endpoints on its own silence threshold, independent of Smart Turn, so
# it can emit a final for one clause and still be transcribing the rest. When
# the turn ends on that first clause, the remainder arrives after the answer has
# already gone to the brain. Measured end to end: "Medium spice, nothing that
# burns" was submitted as "Medium Spice", and the agent then asked which
# medium-spice dishes to avoid.
#
# The fix is NOT a grace delay before flushing. That was tried: pipecat
# broadcasts an interruption around the turn boundary, which cancels the
# pending hold through `_discard_held_turn`, and the entire answer disappears
# with no reply at all -- a worse failure than the one being fixed. The late
# final is instead deferred (`_deferred_segments`) and appended to the
# transcript entry it belongs to once the brain is free.
# Pipecat's own operating point, restored. It was raised to 0.85 on
# 2026-12-24 to stop the participant being spoken over, and reverted the same
# day after the next call measured what it cost: any turn scoring below the
# threshold falls through to SMART_TURN_STOP_SECONDS, so a two-word answer
# ("No", 0.7202) waited 5.0s against 2.8s for one that committed outright.
# Across two calls the band saved one turn and taxed about half of them by
# 2.2s.
#
# The 2026-11-23 measurement on the marginal threshold below therefore stands:
# this model saturates, and a band between the two thresholds catches little
# while paying the silence timer on each turn it does catch. Waiting is not
# the fix for being spoken over -- speculative generation is, because it
# removes the cost of waiting rather than choosing who pays it.
#
# Either way a complete-sounding clause mid-list scores above any usable commit
# point ("Rajma once a week", 0.9446), so enumerations need an explicit
# continuation, not a threshold. See `benchmarks/smart_turn_hinglish.py` and
# docs/proposed-architecture.md §5.
SMART_TURN_COMPLETE_THRESHOLD = 0.5
# Lower edge of the marginal band. Measured 2026-11-23, and still true: the
# bundled model's output is saturated and almost never lands mid-range, so a
# band catches little while costing latency on the turns it does catch. Kept
# at 0.5 so the band is as wide as the commit threshold above allows.
SMART_TURN_MARGINAL_THRESHOLD = 0.5
# How long the hold timer may keep deferring to an INCOMPLETE verdict before it
# submits regardless. A bound is needed because the detector could in principle
# keep saying "not finished" forever; in practice Smart Turn's own
# SMART_TURN_STOP_SECONDS backstop closes the turn first, so this is a belt on
# top of braces.
MAX_HOLD_EXTENSION_SECONDS = 4.0
# How long a verdict stays relevant. The detector runs when VAD reports a stop,
# which is BEFORE the transcript arrives -- in the live trace the verdict landed
# at 28.815 and the transcript at 28.901 -- so a verdict is always slightly
# older than the turn it describes. Recency is therefore the test, not ordering.
#
# Tied to MAX_HOLD_EXTENSION_SECONDS deliberately. At the previous 2.0s this
# window, not the cap, was the real bound on deferral: a verdict went stale
# halfway to the cap, so the "up to 4s" the cap promises was unreachable and
# the hold timer resumed closing turns while the detector still said the
# participant was mid-thought. The verdict is already cleared whenever a turn
# closes or is abandoned, so staleness is a backstop against a verdict
# outliving its listening period -- not a second, shorter deadline.
VERDICT_FRESHNESS_SECONDS = MAX_HOLD_EXTENSION_SECONDS
# How many times a question whose audio never reached the participant may be
# re-asked before Alfred stops insisting and takes the speech as an answer
# anyway.
#
# A bound is needed because the re-ask is triggered by the same condition it is
# trying to clear: if something in the pipeline cancels every question's audio
# -- Alfred's own voice coming back through the microphone, say -- an unbounded
# re-ask would repeat one question for the length of the call. Two is enough to
# ride out a barge-in and a stray interruption; past that the record says the
# question was never heard and the transcript says otherwise, and the
# transcript is the one with words in it.
MAX_UNHEARD_REASKS = 4
# How many recogniser failure episodes are tolerated before Alfred gives up on
# the call. The recogniser reports one episode per dead socket rather than one
# per audio chunk, so this counts real losses: three of them inside one
# interview means the line is not coming back, whatever any single reconnect
# says. A recogniser that declares itself unrecoverable ends the call at once
# and does not wait for this count.
MAX_RECOGNISER_FAILURES = 3
# Whole turns consisting only of these are thinking noises, not answers.
#
# Measured 2026-11-23: "Uh" was submitted as the answer to "can you tell me more
# about your preferences", and the brain then concluded the interview. A
# one-syllable non-word is never an answer, and treating it as one both wastes
# a turn and feeds the coverage decision something it cannot reason about.
#
# Deliberately excludes real short answers. "no", "yes", "none", "nothing",
# "haan", "nahi" are complete and meaningful replies and must reach the brain.
FILLER_UTTERANCES = frozenset(
    {
        "uh", "uhh", "uhm", "um", "umm", "ummm",
        "hm", "hmm", "hmmm", "mm", "mmm", "mhm",
        "er", "err", "erm", "ah", "aah", "eh", "ahem",
    }
    | FILLERS
)


def join_utterances(acknowledgement: str | None, question: str) -> str:
    """Join an affirmation and a question into one spoken line.

    One utterance per turn, so TTS owns the sentence boundary and produces a
    real breath between them instead of the accidental gap that used to be
    whatever the second model call cost.
    """
    affirmation = (acknowledgement or "").strip()
    if not affirmation:
        return question
    if affirmation[-1] not in ".!?।":
        affirmation += "."
    return f"{affirmation} {question}"


def is_filler_only(text: str) -> bool:
    """Whether an utterance is nothing but thinking noises."""
    words = [
        word.strip(".,!?;:-\u2026'\"\u0964")
        for word in text.casefold().split()
    ]
    meaningful = [word for word in words if word]
    if not meaningful:
        return True
    return all(word in FILLER_UTTERANCES for word in meaningful)
# A bot that joins a Daily room nobody ever enters would otherwise hold the room
# and its worker open until the room TTL expires, which is up to an hour of
# billed capacity per abandoned session.
PARTICIPANT_JOIN_DEADLINE_SECONDS = 300.0
STILL_PREPARING_INTERVAL_SECONDS = 15.0
TransportKind = Literal["local", "daily"]


# BLOCK 2: Small helpers normalize provider metadata and confirmations.
#
# Sarvam places recognition metadata in ``TranscriptionFrame.result``.  The
# SDK may supply a dictionary, JSON text, or model-like object.  Unknown
# confidence is treated as accepted instead of trapping a user in repeated
# confirmations; a real numeric score below the threshold activates read-back.
def transcription_confidence(frame: TranscriptionFrame) -> float | None:
    result: Any = frame.result
    if isinstance(result, str):
        try:
            result = json.loads(result)
        except json.JSONDecodeError:
            return None
    if hasattr(result, "model_dump"):
        result = result.model_dump()
    if not isinstance(result, dict):
        return None
    value = result.get("confidence")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return max(0.0, min(1.0, float(value)))


Confirmation = Literal["yes", "no", "unclear"]


def classify_confirmation(text: str) -> Confirmation:
    """Recognize a compact English/Hinglish confirmation without an LLM call."""

    # Folded, because the same Indian word can be written with different letters.
    normalized = fold(text)
    yes = {"yes", "yeah", "yep", "correct", "right", "haan", "han"} | YES
    no = {"no", "nope", "wrong", "nahin", "nahi"} | NO
    yes, no = {fold(word) for word in yes}, {fold(word) for word in no}
    if normalized in yes or normalized.startswith("yes "):
        return "yes"
    if normalized in no or normalized.startswith("no "):
        return "no"
    return "unclear"


# A short, standalone utterance like "sorry?", "what again", or "repeat that" is
# a request to hear the question again, not an answer to it. Without this the
# brain records the repair phrase as the participant's answer and moves on. The
# match is deliberately conservative (whole-utterance), so it never swallows a
# real answer that merely contains one of these words.
_REPAIR_UTTERANCES = {
    "sorry",
    "sorry?",
    "what",
    "what?",
    "what again",
    "again",
    "come again",
    "pardon",
    "pardon?",
    "huh",
    "huh?",
    "repeat",
    "repeat that",
    "repeat please",
    "please repeat",
    "say again",
    "say that again",
    "can you repeat",
    "can you repeat that",
    "could you repeat that",
    "what did you say",
    "i didn't catch that",
    "i didnt catch that",
    "kya",
    "phir se",
    "dobara",
}


_FOLDED_REPAIRS = {fold(phrase) for phrase in REPAIR_UTTERANCES}


def _echo_words(text: str) -> list[str]:
    """Words, lowercased and stripped of punctuation, for comparison.

    Non-Latin scripts survive whole. `str.isalnum` alone is false for vowel
    signs, which turned "क्या" into "कय" and made different words look alike.
    """
    return [
        word
        for word in (
            "".join(c for c in token if c.isalnum() or unicodedata.category(c)[0] == "M")
            for token in text.casefold().split()
        )
        if word
    ]


def sounds_unfinished(text: str) -> bool:
    """Whether an answer stops at a comma or on a joining word."""
    words = _echo_words(text)
    return text.rstrip().endswith((",", "،")) or bool(words and words[-1] in _JOINING_WORDS)


def _same_word(heard: str, said: str) -> bool:
    """Whether two words are the same word, allowing for a recogniser's guess."""
    if heard == said:
        return True
    return SequenceMatcher(None, heard, said).ratio() >= ECHO_WORD_SIMILARITY


def sounds_like_own_speech(heard: str, said: str) -> bool:
    """Whether `heard` is `said` coming back through the microphone.

    Two shapes, because an echo arrives two ways. The recogniser may return a
    clean run of Alfred's words from anywhere in the utterance -- "I have",
    out of "Thanks, I have everything I need" -- which is an exact run of
    words. Or it may start where he started and degrade as it goes, which is
    what "Are there increments?" is: his first two words, then a guess at the
    third.

    Nothing here looks at the clock. The caller decides whether a transcript
    arrived early enough to be an echo at all, and this decides whether it
    sounds like one. Keeping those apart is what lets the guard stay on for
    every call without swallowing a barge-in: a participant interrupting with
    words of their own matches neither shape.
    """
    heard_words = _echo_words(heard)
    said_words = _echo_words(said)
    if not heard_words or not said_words:
        return False

    # An exact run of his words, anywhere in the utterance. Compared as whole
    # words rather than characters, or "no" would match the "not" in "would
    # rather not be served".
    if len(heard_words) >= 2 or (
        len(heard_words[0]) >= ECHO_MIN_SINGLE_WORD_LENGTH
    ):
        span = len(heard_words)
        for start in range(len(said_words) - span + 1):
            if said_words[start : start + span] == heard_words:
                return True

    # Or his opening words, degrading. Anchored at the start because that is
    # where a microphone starts hearing him; a participant who reuses the
    # question's words ("I like spice", after "How do you like spice and
    # tanginess in your food?") lines up mid-sentence and is left alone.
    #
    # Two words minimum, because a single fuzzy match is not evidence of
    # anything. "haan" is within a hair of "have" by character overlap, and
    # treating that as an echo would silently delete the shortest way a
    # participant has of saying yes. A lone word is an echo only when it is
    # exactly one of his, which the run check above has already decided.
    if len(heard_words) < 2:
        return False
    matched = sum(
        1
        for index, word in enumerate(heard_words)
        if index < len(said_words) and _same_word(word, said_words[index])
    )
    return matched / len(heard_words) >= ECHO_MATCH_RATIO


def is_repair_request(text: str) -> bool:
    """True when the whole utterance asks to hear the question again."""

    # "?" belongs in that strip list and was missing. Every entry in the set
    # above is phrased as a question, Sarvam emits terminal punctuation -- the
    # live traces are full of it -- and so "Can you repeat that?" normalized to
    # a string with a question mark on the end and matched nothing. The repair
    # path was therefore unreachable for the natural way of asking, and the
    # request was recorded as the answer to the question it was asking about.
    normalized = " ".join(text.casefold().strip().split()).rstrip(".!?। ")
    if normalized in _REPAIR_UTTERANCES or fold(text) in _FOLDED_REPAIRS:
        return True
    # "Sorry, question क्या था?" on 2026-12-25 was read as an answer. Short
    # utterances only, so an answer that mentions a question is left alone.
    words = set(_echo_words(text))
    return len(text.split()) <= 8 and bool(
        words & {"question", "sawal", "सवाल"} and words & {"what", "kya", "क्या", "repeat", "again", "phir", "फिर"}
    )


class TurnState(StrEnum):
    """Where one turn of the conversation has got to.

    This replaced a pair of booleans (``_question_ready``, ``_answer_in_flight``)
    that were mutated either side of several awaits while final transcripts
    arrived out of order from a recogniser endpointing on its own schedule.
    Every ordering of those two flags traded one failure for another: restoring
    readiness early let a late transcript consume a question that had not been
    asked yet, restoring it late left it false for ever after a model error,
    and the gap between flushing a turn and the brain actually claiming it let
    a continuation start a fresh turn. Those are not missing guards, they are
    what two independent flags for one piece of state means.

    One value, assigned at one point per transition, has no such gaps. The
    states are exhaustive and the illegal combinations are now unrepresentable.
    """

    #: No question has been asked yet. Speech now is not an answer to anything.
    STARTING = "starting"
    #: A question is open and nothing has been heard towards it yet.
    AWAITING_ANSWER = "awaiting_answer"
    #: A question is open and recognised speech is accumulating towards it.
    HOLDING = "holding"
    #: An answer has been handed to the brain. Speech now is the tail of it.
    SUBMITTING = "submitting"
    #: Low-confidence text is being read back for a yes/no.
    CONFIRMING = "confirming"
    #: The interview is over; nothing more is accepted.
    FINISHED = "finished"


def _delivery_mission() -> Mission:
    """The agenda in the shape the delivery record needs."""
    return Mission(
        name="farm_interview",
        version=1,
        slots=tuple(
            SlotSpec(key=spec.key, goal=spec.goal, ask=spec.question("en") or spec.goal)
            for spec in AGENDA
        ),
    )


# BLOCK 3: The only bridge between Pipecat frames and InterviewSession.
#
# The processor owns audio-conversation mechanics only.  It never inspects an
# agenda key or makes a coverage decision.  That makes it safe to replace the
# audio transport/provider without creating a second interview implementation.
class VoiceInterviewProcessor(FrameProcessor):
    """Translate speech frames into calls on the existing text session."""

    def __init__(
        self,
        session: InterviewSession,
        *,
        language: InterviewLanguage = "hinglish",
        seed_items: list[dict] | None = None,
        low_confidence_threshold: float = DEFAULT_LOW_CONFIDENCE_THRESHOLD,
        on_payload: Callable[[dict], None] | None = None,
        begin_on_start_frame: bool = True,
        turn_hold_seconds: float = DEFAULT_TURN_HOLD_SECONDS,
        join_deadline_seconds: float = PARTICIPANT_JOIN_DEADLINE_SECONDS,
        trace_turn_state: bool = False,
        ignore_speech_while_speaking: bool = False,
        background_turns: bool = True,
        **frame_processor_kwargs: Any,
    ) -> None:
        # Pass-through so a caller can reach Pipecat's own FrameProcessor
        # options (``enable_direct_mode`` in particular) without this class
        # having to mirror each one.
        super().__init__(**frame_processor_kwargs)
        self._session = session
        self._language = language
        self._phrases = PHRASES[language]
        self._on_language_change: Callable[[InterviewLanguage], None] | None = None
        self._seed_items = seed_items or []
        self._low_confidence_threshold = low_confidence_threshold
        self._on_payload = on_payload
        self._begin_on_start_frame = begin_on_start_frame
        self._turn_hold_seconds = turn_hold_seconds
        self._join_deadline_seconds = join_deadline_seconds
        self._started = False
        self._finished = False
        self._ended = False
        # The one piece of turn state. Read it, never infer it from two places,
        # and change it only through ``_enter`` so the transition is logged.
        self._turn_state = TurnState.STARTING
        self._trace_turn_state = trace_turn_state
        # Echo guard. Off by default because it disables barge-in: a
        # participant who interrupts Alfred is ignored until he finishes. It
        # exists for testing on a laptop without headphones, where the speakers
        # feed into the microphone and Alfred ends up interviewing himself --
        # transcribing his own "I understand" and "How do you like?" as the
        # participant's answers. Not a substitute for echo cancellation, and
        # not something to ship.
        self._ignore_speech_while_speaking = ignore_speech_while_speaking
        self._bot_speaking = False
        self._bot_quiet_at = 0.0
        self._pending_confirmation: str | None = None
        self._payload: dict | None = None
        self._last_accepted_text: str | None = None
        self._last_accepted_at = 0.0
        self._last_still_preparing_at = 0.0
        # The most recent question spoken, so a repair request ("what?", "sorry")
        # can re-speak it instead of being recorded as an answer.
        self._last_question: str | None = None
        # Segments of the answer currently being spoken, plus the hold timer
        # that decides the participant has actually finished. The lowest
        # confidence across the held segments drives the read-back rule, so a
        # continuation cannot launder a badly recognized opening clause.
        self._turn_segments: list[str] = []
        self._turn_confidence: float | None = None
        # Speech recognised after its own answer had already gone to the brain.
        # Held here rather than dropped, and appended to the transcript entry it
        # belongs to as soon as the brain is free.
        self._deferred_segments: list[str] = []
        self._turn_hold_task: asyncio.Task | None = None
        # The in-flight turn, kept so shutdown can see whether one is running.
        self._turn_task: asyncio.Future | None = None
        # The detector's latest verdict, and when it landed. Set from the model's
        # worker thread, so this is a plain assignment and nothing more.
        self._last_verdict: Any | None = None
        self._last_verdict_at = 0.0
        # When the current turn began accumulating, so the hold can be deferred
        # for a bounded time rather than indefinitely.
        self._holding_since = 0.0
        self._join_watchdog_task: asyncio.Task | None = None
        # The dialogue record: every utterance either way, and what became of
        # the audio for each of Alfred's.
        #
        # It is the authority on whether a question reached the participant,
        # and it is the only reason this processor can tell a question that was
        # asked from one that was merely selected. The brain still chooses what
        # to ask; this says what was heard, and the brain charges an attempt
        # only when it was. Values are not recorded into it yet -- extraction
        # does not cite evidence yet -- so its belief state reports asks, not
        # answers.
        try:
            self._conversation: Conversation | None = Conversation(
                _delivery_mission()
            )
        except Exception as error:  # noqa: BLE001 - a record must never block a call
            print(f"[no dialogue record: {error}]")
            self._conversation = None
        # The participant utterance the next late segment belongs to.
        self._last_participant_utterance: Utterance | None = None
        # Whether the open question was heard: None until its audio settles.
        # False means speech arriving now is not an answer to it, because the
        # participant never heard it being asked.
        self._pending_question_heard: bool | None = None
        self._unheard_reasks = 0
        # Whether the participant is audibly mid-utterance right now, and an
        # event that is set whenever they are not. Alfred waits on it rather
        # than talking over them; see MAX_WAIT_FOR_PARTICIPANT_SECONDS.
        self._participant_speaking = False
        self._participant_quiet = asyncio.Event()
        self._participant_quiet.set()
        # Whether this transport reports Alfred's speech at all, learned from
        # the first BotStartedSpeakingFrame to arrive.
        #
        # It matters because "no start frame was seen" and "the audio never
        # played" are the same absence. A transport that never reports speaking
        # -- the console, an offline test, any pipeline without an output
        # transport -- would otherwise have every question read as unheard, and
        # Alfred would refuse every answer and re-ask for ever. Until a start
        # frame has been seen once, the record observes but does not steer.
        self._delivery_is_reported = False
        # Recogniser failure episodes seen on this call. One dead socket is one
        # episode, however many audio chunks fail against it.
        self._recogniser_failures = 0
        # The last few things Alfred said, so a transcript can be checked
        # against his own words. Short on purpose: only what could still be
        # in the air is of any use, and an old utterance is a false positive
        # waiting for a participant who happens to repeat a phrase.
        self._recent_own_speech: deque[str] = deque(maxlen=3)
        # Set by the pipeline builder when a witness is in the graph. Without
        # one the record cannot tell a silent playback window from a real one,
        # and says nothing rather than guessing.
        self._audio_witness: Any | None = None
        self._speaking_began_at: float | None = None
        # Acknowledgements, synthesized during the join window. None until a
        # pool is attached; the call simply sounds as it did before.
        self._backchannels: BackchannelPool | None = None
        self._last_backchannel_at = 0.0
        self._backchannel_filler: Any | None = None
        self._backchannel_task: asyncio.Task | None = None
        # When a synthesis was last cancelled mid-flight, and how this
        # processor sleeps -- injectable so a test can assert on the wait
        # without spending it.
        self._speech_cancelled_at = 0.0
        self._sleep = asyncio.sleep
        # Turns run outside the frame handler. Awaiting one there blocked every
        # later system frame, so the news that the participant had started
        # talking again only arrived after the reply had been sent. Tests that
        # step through frames one at a time turn this off.
        self._background_turns = background_turns
        self._background: set[asyncio.Task] = set()
        self._quiet_since = 0.0
        self._spoke_at = 0.0
        # Whether the speech now being recognised began while the bot could
        # still be heard. None until voice activity has been reported.
        self._onset_near_bot: bool | None = None
        # How far into the bot's current line the participant cut in.
        self._cut_in_after: float | None = None
        self._nudge_task: asyncio.Task | None = None
        self._nudges = 0

    async def _run(self, work: Any) -> None:
        """Do something slow without holding up the frames behind it."""
        if not self._background_turns:
            await work
            return
        task = asyncio.ensure_future(work)
        self._background.add(task)

        def finished(done: asyncio.Task) -> None:
            self._background.discard(done)
            if not done.cancelled() and done.exception() is not None:
                print(f"[background work failed: {done.exception()!r}]")

        task.add_done_callback(finished)

    def attach_backchannels(self, pool: BackchannelPool) -> None:
        """Give the call a pool of ready acknowledgements."""
        self._backchannels = pool

    def attach_backchannel_filler(self, filler: Any) -> None:
        """How the acknowledgement pool gets its audio.

        A callable rather than a TTS service, because the service this
        pipeline speaks through cannot be used for it. `SarvamTTSService` is
        the websocket client: its `run_tts` sends the text and returns, and
        the audio arrives later on a receive task, so collecting frames from
        the generator yields nothing at all. The first live call proved it --
        eight phrases, eight "produced no audio; skipping". The pool is filled
        from the request/response service instead, which owns a session for
        the length of the fill and closes it after.
        """
        self._backchannel_filler = filler

    def attach_audio_witness(self, witness: Any) -> None:
        """Give the record a way to check speech against sound."""
        self._audio_witness = witness

    @property
    def dialogue_log(self):
        """The utterance log, for diagnostics and tests. None if unavailable."""
        return None if self._conversation is None else self._conversation.log

    @property
    def language(self) -> InterviewLanguage:
        return self._language

    def on_language_change(self, callback: Callable[[InterviewLanguage], None]) -> None:
        self._on_language_change = callback

    @property
    def payload(self) -> dict | None:
        """Expose the finalized payload for logs, tests, and future runners."""

        return self._payload

    @property
    def awaiting_confirmation(self) -> bool:
        """Tell tests or diagnostics whether a transcript awaits read-back."""

        return self._pending_confirmation is not None

    # Every transition goes through here, so a log line exists for each one and
    # the sequence can be read back after a failure instead of inferred. The
    # turn-state bugs in this file were all ordering bugs, and ordering is the
    # one thing a snapshot of the state cannot show.
    def _enter(self, state: "TurnState", why: str) -> None:
        """Move the turn to ``state``, recording why."""
        if state is self._turn_state:
            return
        if self._trace_turn_state:
            print(f"[turn state] {self._turn_state} -> {state}  ({why})")
        self._turn_state = state

    # BLOCK 3A: Start the text session and speak its first utterance.
    #
    # This public method is intentionally separate from StartFrame handling so
    # offline tests can start the processor without opening a microphone.
    async def begin(self) -> None:
        if self._started:
            return
        self._started = True
        self._cancel_task("_join_watchdog_task")
        self._start_filling_backchannels()
        # The brain calls the LLM synchronously. Run it in a worker thread so the
        # asyncio event loop stays free to service the Sarvam STT/TTS websockets;
        # blocking the loop here starved their keepalive pings and dropped the
        # STT connection mid-interview.
        try:
            opening = await asyncio.to_thread(
                self._session.start,
                language=self._language,
                seed_items=self._seed_items,
            )
        except Exception as error:  # noqa: BLE001 - any start failure ends the call
            # Both Pipecat's StartFrame path and Daily's participant-joined
            # handler discard whatever their coroutine raises. A failure here
            # was therefore completely silent: no question was ever asked, so
            # every answer hit the "no unanswered question is ready" branch and
            # the participant talked to a bot that could not hear them. Log the
            # traceback and end the call out loud instead.
            print(f"[the interview failed to start: {error}]")
            traceback.print_exc()
            await self._speak(self._phrases.start_failure)
            await self.abandon(f"the interview failed to start: {error}")
            return
        self._enter(
            TurnState.FINISHED
            if self._session.is_complete()
            else TurnState.AWAITING_ANSWER,
            "the opening question is ready",
        )
        self._last_question = opening
        await self._speak(opening, self._session.pending_question_key)

    # BLOCK 3B: Route framework lifecycle and transcript frames.
    #
    # StartFrame is forwarded first so STT, TTS, and the speaker initialize
    # before the opening TTSSpeakFrame arrives.  Interim text is printed for
    # streaming visibility but never submitted as an answer.  Only final
    # transcriptions can advance the interview.
    async def process_frame(
        self, frame: Frame, direction: FrameDirection
    ) -> None:
        await super().process_frame(frame, direction)

        if isinstance(frame, StartFrame):
            await self.push_frame(frame, direction)
            # Local audio begins immediately. Daily calls this same public
            # method on the first-participant event so the opening question is
            # not spoken into an empty room.
            if self._begin_on_start_frame:
                await self.begin()
            else:
                self._arm_join_watchdog()
            return

        # A recogniser that has stopped working looks exactly like a
        # participant who has stopped talking: no transcripts arrive either
        # way. On 2026-11-29 that cost the second half of a live interview --
        # the processor sat in AWAITING_ANSWER saying nothing while the
        # participant talked into a socket that had been dead for a minute and
        # a half. The error frames were travelling through this very method the
        # whole time and nothing looked at them.
        if isinstance(frame, ErrorFrame):
            await self._handle_recogniser_error(frame)
            await self.push_frame(frame, direction)
            return

        # Alfred's own speech, tracked so the echo guard knows when the
        # microphone cannot be trusted. Both frames are broadcast upstream by
        # the output transport, so they reach this processor even though it sits
        # before it in the pipeline.
        if isinstance(frame, BotStartedSpeakingFrame):
            self._bot_speaking = True
            self._delivery_is_reported = True
            # The witness's clock, not ours: the two agree in production,
            # and a mismatch would make this check fail open without saying
            # so -- a guard reading a different clock from the thing it
            # guards is worse than no guard at all.
            self._speaking_began_at = self._witness_now()
            # These two frames, and not the TTS ones, because they bracket one
            # spoken utterance. TTSStarted/TTSStopped fire once per synthesis
            # chunk, so a two-sentence question would settle as delivered
            # halfway through and the rest would play after the record said it
            # was over.
            if self._conversation is not None:
                self._conversation.audio_started()
            await self.push_frame(frame, direction)
            return

        if isinstance(frame, BotStoppedSpeakingFrame):
            self._bot_speaking = False
            self._bot_quiet_at = time.monotonic()
            if self._conversation is not None:
                # A playback window with no sound in it is not a delivery.
                # Measured 2026-11-29: the pipeline claimed 49.11s of speaking
                # against 32.05s actually voiced, and one 3.27s window
                # contained not a single audible sample. Settled as delivered,
                # that window charges an attempt for a question nobody could
                # have heard -- which is the 2026-11-27 failure arriving
                # through a door its fix does not watch. The witness is the
                # only part of the pipeline that knows, so it is asked.
                if self._silent_playback():
                    print("[the question was spoken but no audio played]")
                    self._settle_delivery(
                        self._conversation.interrupted("no audio ever played")
                    )
                else:
                    self._settle_delivery(self._conversation.audio_finished())
            self._arm_nudge()
            await self.push_frame(frame, direction)
            return

        if isinstance(frame, VADUserStartedSpeakingFrame):
            self._onset_near_bot = self._bot_speaking or (
                time.monotonic() - self._bot_quiet_at < ECHO_ONSET_SECONDS
            )
            self._cut_in_after = (
                self._witness_now() - self._speaking_began_at
                if self._bot_speaking and self._speaking_began_at is not None
                else None
            )
            self._cancel_task("_nudge_task")
            await self.push_frame(frame, direction)
            return

        if isinstance(frame, InterimTranscriptionFrame):
            partial = frame.text.strip()
            if partial:
                print(f"[partial] {partial}")
            return

        # A barge-in belongs to the turn that is being interrupted. Anything
        # already held from Alfred's own speaking window is part of that
        # abandoned turn, so the hold is dropped rather than prefixed onto what
        # the participant is about to say. The frame still travels downstream so
        # the TTS stage stops speaking.
        if isinstance(frame, InterruptionFrame):
            # With the echo guard on, an "interruption" raised while Alfred is
            # audible is Alfred. Honouring it would drop the participant's real
            # held turn every time he opened his mouth.
            # NOT forwarded. This used to print "ignored" and push the frame
            # on anyway, which let the TTS stage stop speaking for an
            # interruption this processor had just decided was not one -- so
            # the guard protected the held turn and lost the question, which is
            # the half that matters. Dropping the frame here is the whole fix.
            if self._echo_suspected() or self._self_interruption_suspected():
                print("[ignored interruption: Alfred's own voice]")
                return
            # Nothing was playing, so nothing was interrupted.
            #
            # On the 2026-12-04 run one of these arrived 4.2s AFTER
            # `BotStoppedSpeakingFrame`: the participant paused mid-answer and
            # resumed, and the resume broadcast an interruption. The handler
            # settled the delivery as interrupted anyway, rewriting a question
            # that had played in full as one the participant never heard --
            # so their real answer was refused as "the open question was never
            # heard" and the question was asked a second time.
            #
            # It also dropped their held partial turn, which was their own
            # earlier speech rather than a barge-in over Alfred, and that
            # speech was part of the answer.
            #
            # A resume is not a barge-in. Forwarded, because pipecat
            # broadcast it for its own reasons, but it changes no record here.
            #
            # The test is NOT `_bot_speaking`. A question cancelled before a
            # word of it plays has no audio either, and that cancellation is
            # real -- it tears the TTS socket down and the question was never
            # heard. The 2026-12-04 trace has both shapes a second apart. What
            # separates them is whether any utterance is still waiting to be
            # settled: a question that already played in full settled as
            # delivered when Alfred stopped, so there is nothing left to cut
            # short.
            if not self._something_to_interrupt():
                await self.push_frame(frame, direction)
                return
            if self._turn_segments:
                print("[barge-in: dropping the held partial turn]")
            # Settled here rather than on the BotStoppedSpeakingFrame that
            # follows, because only this frame knows the audio was cut short
            # rather than finished. Whatever had begun playing was partly heard
            # at best, and a question the participant heard half of charges no
            # attempt.
            # Any cancelled synthesis tears the TTS socket down, not only a
            # cancelled question: an affirmation or an apology costs the same
            # rebuild. Noted here rather than in `_settle_delivery`, which
            # only ever sees utterances that put a question.
            self._speech_cancelled_at = time.monotonic()
            heard_enough = (
                self._bot_speaking
                and self._speaking_began_at is not None
                and self._witness_now() - self._speaking_began_at >= HEARD_ENOUGH_SECONDS
            )
            if self._conversation is not None:
                self._settle_delivery(
                    self._conversation.interrupted("the participant interrupted")
                )
            if heard_enough:
                # They cut in because they knew what was being asked.
                self._pending_question_heard = None
            self._discard_held_turn()
            await self.push_frame(frame, direction)
            return

        # Smart Turn, upstream, has decided the participant is semantically
        # finished. That is a better answer than any fixed timer, so the held
        # turn is submitted now instead of waiting out the hold. The frame is
        # forwarded either way: this processor only listens to the decision, it
        # does not own it.
        #
        # Arriving with nothing held is normal and not an error — Alfred's own
        # speech, a filler noise, or a turn already flushed by the hold timer
        # all produce one. `flush_pending_turn` is a no-op in that case.
        # END_SPEECH, about 430ms after the last phoneme and a long way
        # before the transcript exists. Acknowledging here is what buys the
        # sub-second feel; committing the turn still waits for the full
        # 600ms hold and the complete transcript, so nothing is truncated.
        if isinstance(frame, UserStartedSpeakingFrame):
            self._participant_speaking = True
            self._participant_quiet.clear()
            await self.push_frame(frame, direction)
            return

        if isinstance(frame, VADUserStoppedSpeakingFrame):
            await self._maybe_acknowledge()
            await self.push_frame(frame, direction)
            return

        if isinstance(frame, UserStoppedSpeakingFrame):
            self._participant_speaking = False
            self._quiet_since = time.monotonic()
            self._participant_quiet.set()
            if self._turn_segments:
                print("[turn end: smart turn closed the turn]")
            # Flushed here and now, not after a grace delay. Deferring the
            # flush was tried and is wrong: pipecat broadcasts an interruption
            # around the turn boundary, `_discard_held_turn` cancels the
            # pending hold, and the whole answer vanishes without a word. The
            # recogniser finishing late is handled instead by deferring the
            # late final and repairing the transcript -- one mechanism, in the
            # place that cannot race with frame order.
            await self.flush_pending_turn()
            await self.push_frame(frame, direction)
            return

        if isinstance(frame, TranscriptionFrame):
            await self._handle_transcription(frame)
            return

        await self.push_frame(frame, direction)

    def note_turn_verdict(self, verdict: Any) -> None:
        """Record the turn detector's latest verdict.

        Called from the analyzer's worker thread, so it must do nothing but
        store. The hold timer reads it to decide whether it is allowed to
        submit: a fixed timer must not overrule a detector that has explicitly
        said the participant is still speaking.
        """
        self._last_verdict = verdict
        self._last_verdict_at = time.monotonic()

    def _detector_says_unfinished(self) -> bool:
        """Whether the detector has just judged this turn incomplete.

        The verdict is cleared whenever a turn is closed or abandoned, so a
        verdict present here belongs to the current listening period. Recency is
        checked as well, because the detector runs on the VAD stop and so always
        slightly predates the transcript it is about.
        """
        verdict = self._last_verdict
        if verdict is None or getattr(verdict, "is_complete", True):
            return False
        return time.monotonic() - self._last_verdict_at <= VERDICT_FRESHNESS_SECONDS

    def _echo_suspected(self) -> bool:
        """Whether speech arriving now is probably Alfred's own, through the mic.

        True while he is speaking and for a short tail afterwards, since his
        last words are still in the output buffer, in the air, and inside the
        recogniser when he stops. Always False when the guard is off, so the
        normal barge-in path is untouched.
        """
        if not self._ignore_speech_while_speaking:
            return False
        if self._bot_speaking:
            return True
        return time.monotonic() - self._bot_quiet_at < ECHO_GUARD_TAIL_SECONDS

    def _something_to_interrupt(self) -> bool:
        """Whether any utterance is still waiting for its delivery to settle.

        True while Alfred is audible, and also while a synthesis is queued but
        has not reached the speaker -- which is the shape of a question
        cancelled before a word of it plays.

        Defaults to True where there is no dialogue record to reason from, so
        a transport without one keeps the behaviour it had.
        """
        if self._bot_speaking:
            return True
        if self._conversation is None:
            return True
        try:
            return self._conversation.tracker.in_flight is not None
        except Exception:  # noqa: BLE001 - the record must not break the graph
            return True

    def _self_interruption_suspected(self) -> bool:
        """Whether an interruption raised right now is Alfred cutting himself off.

        On for every call, unlike `_echo_suspected`, because the failure it
        prevents happens on every call made without headphones -- and a guard
        that has to be asked for is not watching when it is needed.

        Narrower than `_echo_suspected` in exchange: only the opening of an
        utterance, not the whole of it and not the tail. A participant who has
        heard most of a question and talks over the end of it is interrupting,
        and that still works.

        The witness's clock, to match `_speaking_began_at`.
        """
        if not self._bot_speaking or self._speaking_began_at is None:
            return False
        try:
            elapsed = self._witness_now() - self._speaking_began_at
        except Exception:  # noqa: BLE001 - a guard must never raise into the graph
            return False
        return elapsed < SELF_INTERRUPTION_WINDOW_SECONDS

    def _start_filling_backchannels(self) -> None:
        """Begin synthesizing the acknowledgements, without waiting for them.

        In the background on purpose. On Daily there is a join window to hide
        eight TTS calls in; on local audio there is none, and awaiting them
        here would put several seconds of silence in front of the opening
        question -- paying for the acknowledgement latency with exactly the
        kind of delay the acknowledgement exists to remove. Nothing needs the
        pool until the participant's first pause, which is a whole question
        away.
        """
        self._backchannel_task = asyncio.create_task(self._fill_backchannels())

    async def _fill_backchannels(self) -> None:
        """Synthesize the acknowledgements. Never raises, never blocks a start.

        Failure is survivable by construction: an empty pool means the call
        sounds exactly as it did before this existed.
        """
        if self._backchannels is None or self._backchannel_filler is None:
            return
        if self._backchannels.is_ready:
            return
        try:
            await self._backchannel_filler(self._backchannels)
        except Exception as error:  # noqa: BLE001
            print(f"[could not prepare acknowledgements: {error}]")

    async def _maybe_acknowledge(self) -> None:
        """Play a short acknowledgement, if one is warranted and ready.

        Every condition below exists to keep a backchannel from becoming a
        turn. It must not answer, interrupt, repeat itself, or speak into a
        conversation that is over -- and it must never be the reason a call
        fails, so the whole thing is defensive.
        """
        pool = self._backchannels
        if pool is None or not pool.is_ready:
            return
        # Only while a question is open and unanswered. In STARTING there is
        # nothing to acknowledge; in SUBMITTING the brain is already composing
        # a real reply and an "mm-hm" on top of it is two voices; in
        # CONFIRMING the participant owes a yes or no and must not be nudged.
        if self._turn_state not in (TurnState.AWAITING_ANSWER, TurnState.HOLDING):
            return
        if self._finished or self._ended or self._bot_speaking:
            return
        now = time.monotonic()
        if now - self._last_backchannel_at < MIN_SECONDS_BETWEEN_BACKCHANNELS:
            return
        # Alfred's own voice coming back would otherwise be acknowledged by
        # Alfred, which is the self-interview failure wearing a smaller hat.
        if self._echo_suspected() or now - self._bot_quiet_at < ECHO_GUARD_TAIL_SECONDS:
            return
        try:
            clip = pool.take()
            if clip is None:
                return
            self._last_backchannel_at = now
            # Recorded as something Alfred said so the echo guard recognises
            # it if the microphone hears it back, but NOT through the
            # conversation: an acknowledgement takes no delivery record,
            # targets no slot and charges no attempt. It is not an ask.
            self._recent_own_speech.append(clip.text)
            print(f"[backchannel] {clip.text}")
            await self.push_frame(
                OutputAudioRawFrame(
                    audio=clip.audio,
                    sample_rate=clip.sample_rate,
                    num_channels=clip.num_channels,
                ),
                FrameDirection.DOWNSTREAM,
            )
        except Exception as error:  # noqa: BLE001 - never fail a call over this
            print(f"[could not play an acknowledgement: {error}]")

    def _witness_now(self) -> float:
        """The witness's clock where there is one, ours where there is not.

        The two agree in production. They diverge under a test clock, and a
        guard that silently reads a different clock from the thing it guards
        is worse than no guard: it fails open, quietly, in the configuration
        nobody runs by hand. Defensive because a witness must never be able
        to end a call.
        """
        if self._audio_witness is None:
            return time.monotonic()
        try:
            return self._audio_witness.now()
        except Exception:  # noqa: BLE001
            return time.monotonic()

    def _silent_playback(self) -> bool:
        """Whether the window that just closed played no audible sound.

        False whenever there is no witness, which keeps every transport that
        reports no audio at all -- the console, the offline tests -- behaving
        exactly as before. The record only steers on evidence it has.
        """
        if self._audio_witness is None or self._speaking_began_at is None:
            return False
        try:
            return not self._audio_witness.heard_anything_since(
                self._speaking_began_at
            )
        except Exception as error:  # noqa: BLE001
            print(f"[could not check whether the audio played: {error}]")
            return False

    def _is_own_voice(self, heard: str) -> bool:
        """Whether this transcript is Alfred's own words, and not an answer.

        Unlike `_echo_suspected` this is on for every call, because it does
        not have to choose between hearing an echo and hearing a barge-in. The
        clock narrows it to speech that could physically be his; the words
        decide whether it is. A participant who cuts in with something of
        their own passes both tests and is heard as normal.
        """
        # Someone who starts talking after the question has ended is answering
        # it, even in its own words: "ये first time होगा" was thrown away as an
        # echo of "या ये first time होगा?" on 2026-12-25.
        if self._onset_near_bot is False:
            return False
        if not self._bot_speaking:
            quiet_for = time.monotonic() - self._bot_quiet_at
            if quiet_for > ECHO_CONTENT_WINDOW_SECONDS:
                return False
        said_so_far = list(self._recent_own_speech)
        if said_so_far and (self._cut_in_after or 0) > SELF_INTERRUPTION_WINDOW_SECONDS:
            # Cutting in stops the bot, so only the words it had reached can
            # echo. On 2026-12-26 "ये first time होगा", said two seconds into
            # the question that ends with those words, was thrown away.
            reached = (self._cut_in_after + 0.3) * FASTEST_SPEECH_CHARACTERS_PER_SECOND
            said_so_far = [said_so_far[-1][: int(reached)]]
        return any(sounds_like_own_speech(heard, said) for said in said_so_far)

    # BLOCK 3C: Apply read-back confirmation before the brain sees uncertain
    # speech.  A rejected read-back consumes no interview attempt or turn.
    async def _handle_transcription(self, frame: TranscriptionFrame) -> None:
        if self._finished:
            return
        heard = frame.text.strip()
        if not heard:
            return

        print(f"[final] {heard}")
        # Dropped before anything else looks at it: this is not the
        # participant, it is Alfred arriving back through the microphone. The
        # live trace that motivated this showed his own "I understand" and
        # "How do you like?" being submitted as answers.
        if self._echo_suspected():
            print("[ignored: Alfred's own voice through the microphone]")
            return
        # The same judgement, made on the words rather than the clock, and
        # made on every call rather than only behind --no-headphones. Without
        # it the 2026-11-29 run answered all seven of its own questions and
        # declared the profile complete.
        if self._is_own_voice(heard):
            print("[ignored: this is Alfred's own question coming back]")
            return
        if self._is_recent_duplicate(heard):
            print("[ignored duplicate final transcript]")
            return
        if self._turn_state is TurnState.CONFIRMING:
            # A yes/no read-back is short and decisive; holding it would only
            # add latency to a turn that is already a recovery step.
            await self._handle_confirmation(heard)
            return

        # A repair request ("what?", "sorry", "repeat that") re-speaks the current
        # question and consumes no interview turn, so the brain never records it
        # as the answer.
        if is_repair_request(heard) and self._last_question is not None:
            print("[repair request: re-speaking the current question]")
            self._discard_held_turn()
            await self._run(self._speak(self._last_question))
            return

        # What this transcript MEANS depends entirely on the turn's state, and
        # that is the whole reason the state is one value. Each branch below is
        # a different meaning, not a different guard.
        if self._turn_state is TurnState.SUBMITTING:
            # An answer is already with the brain, so this is the rest of it:
            # the recogniser endpointed mid-sentence and finished late. Keep it
            # and repair the transcript once the brain is free. Discarding it
            # here is how "Medium spice, nothing that burns" became "Medium
            # spice", and the agent then asked which medium-spice dishes to
            # avoid.
            self._deferred_segments.append(heard)
            print("[late transcript deferred: the brain is mid-turn]")
            return

        if self._turn_state is TurnState.STARTING:
            # No question exists yet, so this answers nothing. Say so, rather
            # than leaving the participant talking into a line that cannot
            # hear them.
            print("[ignored final transcript: no question has been asked yet]")
            await self._say_still_preparing()
            return

        if self._turn_state is TurnState.FINISHED:
            print("[ignored final transcript: the interview is over]")
            return

        # AWAITING_ANSWER or HOLDING: this is speech towards the open question.
        if self._turn_state is not TurnState.HOLDING:
            self._holding_since = time.monotonic()
        self._hold_segment(heard, transcription_confidence(frame))
        self._enter(TurnState.HOLDING, "speech is accumulating")
        if self._turn_hold_seconds <= 0:
            await self.flush_pending_turn()
            return
        self._arm_turn_hold()

    # BLOCK 3C-bis: Decide when the participant has finished speaking.
    #
    # Each finished transcript starts (or restarts) a short timer. Whatever has
    # accumulated when the timer fires is one answer. Restarting on every
    # segment is what lets a long, hesitant answer stay a single turn.
    def _hold_segment(self, text: str, confidence: float | None) -> None:
        if self._turn_segments and self._normalize_transcript(
            self._turn_segments[-1]
        ) == self._normalize_transcript(text):
            # The provider can repeat its own final frame. Within one held turn
            # that would duplicate a clause rather than extend the sentence.
            print("[ignored repeated segment inside the held turn]")
            return
        self._turn_segments.append(text)
        if confidence is not None:
            self._turn_confidence = (
                confidence
                if self._turn_confidence is None
                else min(self._turn_confidence, confidence)
            )

    def _arm_turn_hold(self, seconds: float | None = None) -> None:
        """Flush the held turn after a delay, replacing any pending flush.

        ``seconds`` overrides the configured hold. The turn-end path passes the
        short grace window; the fallback timer passes nothing and gets the full
        hold.
        """
        delay = self._turn_hold_seconds if seconds is None else seconds
        self._cancel_task("_turn_hold_task")

        async def flush_after_silence() -> None:
            try:
                await asyncio.sleep(delay)
            except asyncio.CancelledError:
                return
            await self.flush_pending_turn(from_timer=True)

        self._turn_hold_task = asyncio.create_task(flush_after_silence())

    async def _drain_deferred_segments(self) -> None:
        """Put late-recognised speech back onto the answer it belongs to."""
        if not self._deferred_segments:
            return
        late = " ".join(self._deferred_segments)
        self._deferred_segments = []
        try:
            amended = await asyncio.to_thread(
                self._session.append_to_last_answer, late
            )
        except Exception as error:  # the transcript repair must never kill a turn
            print(f"[could not append late speech to the transcript: {error}]")
            return
        if amended:
            print(f"[late speech appended to the previous answer: {late!r}]")
            # Linked rather than merged: the log keeps both utterances and reads
            # them as one answer, so a quote may span the afterthought.
            if self._last_participant_utterance is not None:
                self._record_participant_utterance(
                    late, continues=self._last_participant_utterance.id
                )
        else:
            # Nothing to attach it to, which means it was not a continuation at
            # all. Saying so is better than a silent discard.
            print(f"[late speech had no answer to attach to, dropped: {late!r}]")

    def _discard_held_turn(self) -> None:
        """Drop whatever was accumulating towards the open question.

        Also returns the turn to AWAITING_ANSWER when it was HOLDING, so a
        barge-in or a repair request leaves the state describing what is
        actually true: a question is open and nothing has been heard towards
        it. The flush path overwrites this immediately with its own transition,
        with no await in between.
        """
        self._cancel_task("_turn_hold_task")
        self._turn_segments = []
        self._turn_confidence = None
        # The verdict described the turn being dropped, so it must not carry
        # over and postpone the next one.
        self._last_verdict = None
        if self._turn_state is TurnState.HOLDING:
            self._enter(TurnState.AWAITING_ANSWER, "held turn discarded")

    # Public so a transport event, a test, or a diagnostic can close the turn
    # deterministically instead of waiting on the timer.
    async def flush_pending_turn(self, from_timer: bool = False) -> None:
        if self._finished or not self._turn_segments:
            return

        # A fixed timer must not overrule the detector. Measured 2026-11-23:
        # the detector said p=0.0115, "held the turn open", and 700ms later this
        # timer submitted the half-formed "sometimes then" as a complete answer
        # — which produced a confused follow-up and then ended the interview.
        # The detector is the better judge of whether someone has finished
        # talking; the timer exists for when it never answers, not to contradict
        # it when it has. Bounded, so a detector stuck on INCOMPLETE cannot
        # postpone the turn forever; in practice Smart Turn's own stop_secs
        # closes it first, through the turn-end frame rather than this timer.
        if from_timer and self._detector_says_unfinished():
            waited = time.monotonic() - self._holding_since
            if waited < MAX_HOLD_EXTENSION_SECONDS:
                print(
                    "[hold deferred: the turn detector says they are still "
                    f"speaking ({waited:.1f}s)]"
                )
                self._arm_turn_hold()
                return
            print(
                f"[hold submitted anyway after {waited:.1f}s of INCOMPLETE verdicts]"
            )

        heard = " ".join(self._turn_segments)

        # Thinking noises are not answers. Keep listening rather than handing
        # "Uh" to the brain as a reply, which is how an interview ended on a
        # question the participant was still considering.
        if is_filler_only(heard):
            print(f"[not an answer, still listening: {heard!r}]")
            self._discard_held_turn()
            return
        confidence = self._turn_confidence
        self._discard_held_turn()

        if confidence is not None and confidence < self._low_confidence_threshold:
            self._pending_confirmation = heard
            self._enter(TurnState.CONFIRMING, "confidence below threshold")
            await self._run(self._speak(self._phrases.confirm_heard.format(heard=heard)))
            return

        # Claim the turn HERE, before awaiting anything. This is the gap the
        # old flags left: the claim used to happen inside `_accept_answer`, so
        # between flushing and the brain actually starting there was a moment
        # in which a late transcript looked like the start of a fresh turn,
        # got held, and went on to consume a question that had not been asked
        # yet. One synchronous assignment at the point of decision closes it.
        self._enter(TurnState.SUBMITTING, "the turn closed; handing it to the brain")
        # Shielded, and this is the fix for a permanent hang rather than a
        # refinement.
        #
        # `FrameProcessor._start_interruption` cancels and re-creates this
        # processor's frame-processing task, and `_accept_answer` runs inside
        # it. So an interruption arriving mid-turn -- a real barge-in, or the
        # spurious ones a stray transcript used to cause -- cancelled the brain
        # in the middle of awaiting Bedrock. `CancelledError` descends from
        # `BaseException`, so the `except Exception` below never saw it: the
        # coroutine died silently, the state stayed SUBMITTING for ever, and
        # every later transcript was deferred against a turn that would never
        # finish. Measured twice: 76s and 57s, both ending at a Ctrl-C.
        #
        # A turn already handed to the brain is a long-running side effect, not
        # frame-processing work, and it should not share the lifetime of the
        # frame that triggered it. `shield` runs it in its own task that
        # survives the cancellation; the await here still raises, which is
        # correct, because the frame task really is going away.
        self._turn_task = asyncio.ensure_future(self._accept_answer(heard))
        if not self._background_turns:
            await asyncio.shield(self._turn_task)

    async def _handle_confirmation(self, confirmation_text: str) -> None:
        decision = classify_confirmation(confirmation_text)
        if decision == "yes":
            accepted = self._pending_confirmation
            self._pending_confirmation = None
            assert accepted is not None
            # Same claim-before-await rule as the flush path.
            self._enter(TurnState.SUBMITTING, "read-back confirmed")
            await self._run(self._accept_answer(accepted))
            return
        if decision == "no":
            self._pending_confirmation = None
            self._enter(TurnState.AWAITING_ANSWER, "read-back rejected")
            await self._speak(self._phrases.say_again)
            return
        await self._speak(self._phrases.yes_or_no)

    # BLOCK 3D: Pass accepted text to the single source of interview logic.
    # When the session completes, finalize exactly once, speak its conclusion,
    # and send EndFrame after the speech frame so queued audio can drain.
    async def _accept_answer(self, answer_text: str) -> None:
        # The caller claims the turn by moving to SUBMITTING before awaiting
        # anything, so arriving here in any other state is a programming error
        # rather than a race to absorb quietly.
        if self._turn_state is not TurnState.SUBMITTING:
            print(
                f"[refused to submit an answer from state {self._turn_state}; "
                "this is a bug, not a race]"
            )
            return
        language = requested_language(answer_text)
        if language is not None and language != self._language:
            question = await self._change_language(language)
            await self._reply(self._phrases.switched, question, REPLY_GAP_SECONDS)
            return
        # The question this would answer never reached the participant, so
        # this speech cannot be a reply to it. On 2026-11-27 it was taken as
        # one: an afterthought arriving a second after the previous answer tore
        # the TTS connection down, the next question was cancelled before a
        # word of it played, and the afterthought was then recorded as the
        # answer to a question nobody had heard -- which is how enum values the
        # participant never said reached the profile.
        #
        # It is far more likely to be the tail of the previous answer, so it
        # goes there, and the unheard question is put again.
        if (
            self._pending_question_heard is False
            and self._delivery_is_reported
            and self._last_question is not None
            and self._unheard_reasks < MAX_UNHEARD_REASKS
        ):
            self._unheard_reasks += 1
            print(
                "[this is not an answer: the open question was never heard. "
                "Keeping the speech and asking again]"
            )
            # Still SUBMITTING. This path used to reopen the turn before it
            # spoke, and the rest of a list then ran a second turn while the
            # first waited to ask, so two questions came out together.
            self._deferred_segments.append(answer_text)
            await self._reply(None, self._last_question, REPLY_GAP_SECONDS)
            return
        if self._pending_question_heard is False and self._delivery_is_reported:
            # Out of re-asks. The record says the question was never heard and
            # the transcript says the participant is speaking; believe the
            # transcript and let the turn proceed, rather than repeating one
            # question for the rest of the call.
            print(
                f"[the question was never heard {self._unheard_reasks} times "
                "over; taking this as the answer anyway]"
            )
        self._last_accepted_text = self._normalize_transcript(answer_text)
        self._last_accepted_at = time.monotonic()
        # Recorded as one utterance, matching exactly the text the brain is
        # about to be given, so a later quote can be checked against it.
        self._record_participant_utterance(answer_text)
        answered = self._session.pending_question_key
        try:
            # A turn is two model calls, and running them as one left the
            # participant listening to several seconds of nothing after every
            # answer. Taking them separately lets the affirmation be spoken as
            # soon as the first call returns, so the second one runs while there
            # is already speech in the participant's ear.
            #
            # Both calls are offloaded to a worker thread because the brain is
            # synchronous: blocking the event loop here starved the Sarvam
            # keepalives. SUBMITTING holds across both phases, so an
            # overlapping transcription frame is deferred, not double-submitted.
            acknowledgement = await asyncio.to_thread(
                self._session.record_answer, answer_text
            )
            # The acknowledgement is deliberately NOT spoken here.
            #
            # It used to be, so that it played while the second model call ran:
            # sound in the participant's ear instead of silence. The trouble is
            # that `_speak` only queues, so the gap between the two utterances
            # was however long `next_utterance` happened to take -- 460ms in one
            # measured turn, which is no perceptible pause at all. Alfred then
            # delivered an affirmation and a question as one unbroken blurt,
            # and a long unbroken stretch is exactly what makes a participant
            # start talking over the end of it, which cuts the question off and
            # produces an answer to something half heard.
            #
            # They are now joined into one utterance below, at the cost of the
            # overlap. That silence is what the architecture's pre-rendered
            # prefix is for; until that exists the participant waits out both
            # model calls.
            utterance = await asyncio.to_thread(self._session.next_utterance)
        except asyncio.CancelledError:
            # The shield above should prevent this, but a cancellation from any
            # other source must not leave the turn wedged in SUBMITTING. The
            # answer may or may not have reached the session, so the safe state
            # is "a question is open": the participant can answer again, and a
            # duplicate is cheaper than a dead interview.
            print("[the turn was cancelled; reopening the question]")
            self._enter(TurnState.AWAITING_ANSWER, "turn cancelled")
            raise
        except Exception as error:
            # A model call that throttles is a known transient here, so a
            # failed turn has to be recoverable. With the old flags this path
            # left readiness false for good: every later answer was refused and
            # the interview hung with the participant hearing the
            # weak-connection line every fifteen seconds. Re-asking costs a
            # repeat and keeps the interview alive.
            print(f"[the turn failed: {error}]")
            traceback.print_exc()
            if self._last_question is not None and self._session.pending_question_key is None:
                # The answer went in, and choosing the next question failed.
                # With nothing pending, every answer to a repeat of the old
                # question would fail as well, so go on to a new one.
                try:
                    utterance = await asyncio.to_thread(self._session.next_utterance)
                except Exception as again:
                    print(f"[no next question either: {again}]")
                else:
                    await self._reply(None, utterance, REPLY_GAP_SECONDS)
                    return
            if self._last_question is not None:
                self._enter(TurnState.AWAITING_ANSWER, "turn failed; re-asking")
                await self._speak(
                    f"{self._phrases.turn_failure} {self._last_question}"
                )
            else:
                self._enter(TurnState.FINISHED, "turn failed with no question to repeat")
                await self._speak(self._phrases.start_failure)
                await self.abandon(f"the turn failed with no question to repeat: {error}")
            return

        await self._reply(
            acknowledgement,
            utterance,
            UNFINISHED_REPLY_GAP_SECONDS
            if sounds_unfinished(answer_text)
            else LIST_REPLY_GAP_SECONDS
            if answered in OPEN_ENDED_QUESTIONS
            else REPLY_GAP_SECONDS,
        )

    async def _change_language(self, language: InterviewLanguage) -> str:
        """Hear, think and speak in another language from here on."""
        print(f"[changing language: {self._language} -> {language}]")
        self._language = language
        self._phrases = PHRASES[language]
        if self._on_language_change is not None:
            self._on_language_change(language)
        spoken = _audio_language(language)
        # Both services sit either side of this one, and each reconnects or
        # resends its settings when told.
        await self.push_frame(
            STTUpdateSettingsFrame(delta=STTSettings(language=spoken)), FrameDirection.UPSTREAM
        )
        await self.push_frame(TTSUpdateSettingsFrame(delta=TTSSettings(language=spoken)))
        return await asyncio.to_thread(self._session.switch_language, language)

    async def _reply(self, acknowledgement: str | None, utterance: str, gap: float) -> None:
        """Say the next line once the participant has really finished.

        Runs in SUBMITTING throughout, so anything they add is deferred rather
        than starting a second turn. If they add something, the answer grows,
        and the reply is chosen again from all of it.
        """
        while not self._ended:
            await self._let_the_bot_finish()
            await self._let_the_synthesizer_settle()
            await self._let_the_participant_finish()
            remaining = self._quiet_since + gap - time.monotonic()
            if self._quiet_since and remaining > 0:
                await self._sleep(remaining)
                if self._participant_speaking:
                    continue
            if not self._deferred_segments:
                break
            await self._drain_deferred_segments()
            acknowledgement, utterance = await asyncio.to_thread(self._session.reconsider)
        if self._ended:
            return

        complete = self._session.is_complete()
        if not complete:
            # Only the question is re-speakable, so a repair request re-asks
            # without repeating the reaction.
            self._last_question = utterance
        self._nudges = 0
        await self._speak(
            join_utterances(acknowledgement, utterance),
            self._session.pending_question_key,
        )
        # The single exit transition. Whatever happened above, the turn leaves
        # SUBMITTING exactly here.
        self._enter(
            TurnState.FINISHED if complete else TurnState.AWAITING_ANSWER,
            "the brain finished the turn",
        )
        if complete:
            self._payload = await asyncio.to_thread(self._session.finalize)
            self._finished = True
            if self._on_payload is not None:
                self._on_payload(self._payload)
            await self._end_pipeline("the Farmlit interview completed")

    def _arm_nudge(self) -> None:
        """Put the question again if it is met with silence."""
        self._cancel_task("_nudge_task")
        if self._turn_state is not TurnState.AWAITING_ANSWER or self._nudges >= MAX_NUDGES:
            return

        async def nudge() -> None:
            await asyncio.sleep(NUDGE_AFTER_SECONDS)
            if (
                self._turn_state is TurnState.AWAITING_ANSWER
                and not self._participant_speaking
                and not self._bot_speaking
                and self._last_question is not None
            ):
                self._nudges += 1
                print("[no answer yet: asking again]")
                await self._speak(f"{self._phrases.nudge} {self._last_question}")

        self._nudge_task = asyncio.create_task(nudge())

    async def _let_the_bot_finish(self) -> None:
        """Never queue one line behind another: they play as a single rush."""
        if not self._background_turns:
            return
        for _ in range(300):
            tracker = self._conversation.tracker if self._conversation else None
            starting = (
                tracker is not None
                and tracker.in_flight is not None
                and self._delivery_is_reported
                and time.monotonic() - self._spoke_at < 2.5
            )
            if self._ended or not (self._bot_speaking or starting):
                return
            await asyncio.sleep(0.05)

    # BLOCK 3E: Sarvam normally emits one final frame per utterance, but network
    # retries or callback overlap must not let the same recognized sentence
    # answer two consecutive agenda questions.
    def _is_recent_duplicate(self, text: str) -> bool:
        normalized = self._normalize_transcript(text)
        return (
            normalized == self._last_accepted_text
            and time.monotonic() - self._last_accepted_at
            <= DUPLICATE_TRANSCRIPT_WINDOW_SECONDS
        )

    @staticmethod
    def _normalize_transcript(text: str) -> str:
        return " ".join(text.casefold().strip().split())

    async def _speak(self, text: str, agenda_key: str | None = None) -> None:
        """Say something, recording it as spoken but not yet as heard.

        ``agenda_key`` marks this utterance as putting that agenda item's
        question, which is what makes its delivery chargeable as an attempt.
        Everything else -- a greeting, an apology, a repeat for a repair
        request, the conclusion -- is recorded with no key, so it appears in the
        transcript and charges nothing. A re-speak is not a second attempt.
        """
        await self._let_the_bot_finish()
        await self._let_the_synthesizer_settle()
        await self._let_the_participant_finish()
        self._cancel_task("_nudge_task")
        self._spoke_at = time.monotonic()
        self._record_agent_utterance(text, agenda_key)
        # Kept whether or not the dialogue record is available, because the
        # echo guard must work on every transport, including the ones that
        # have no Conversation.
        self._recent_own_speech.append(text)
        await self.push_frame(TTSSpeakFrame(text), FrameDirection.DOWNSTREAM)

    async def _let_the_participant_finish(self) -> None:
        """Hold an utterance until the participant stops speaking.

        Returns at once in the ordinary case, where they are not speaking. The
        wait is bounded: a microphone that never goes quiet would otherwise
        mute Alfred for the rest of the interview, which is worse than talking
        over a fan.
        """
        if not self._participant_speaking:
            return
        waited_from = time.monotonic()
        try:
            await asyncio.wait_for(
                self._participant_quiet.wait(),
                timeout=MAX_WAIT_FOR_PARTICIPANT_SECONDS,
            )
        except asyncio.TimeoutError:
            print(
                "[speaking over the participant: they have been audible for "
                f"{MAX_WAIT_FOR_PARTICIPANT_SECONDS:.0f}s without a pause]"
            )
            return
        except Exception as error:  # noqa: BLE001 - never raise into the frame loop
            print(f"[could not wait for the participant to finish: {error}]")
            return
        held = time.monotonic() - waited_from
        if held >= 0.05:
            print(f"[held the question {held:.2f}s so as not to talk over you]")

    async def _let_the_synthesizer_settle(self) -> None:
        """Wait out a cancelled utterance's teardown before starting another.

        Cancelling a synthesis disconnects the TTS websocket and reconnects
        it -- 231ms and 158ms in the trace this was written for. Sending the
        next utterance into that gap is how one question came to be
        synthesized twice 610ms apart, and how the pipeline's record of when
        Alfred was speaking stopped matching the audio for the rest of the
        call.

        The wait costs nothing anybody is listening for: the turn is already
        committed and the brain has already answered by the time this runs.
        """
        waited = time.monotonic() - self._speech_cancelled_at
        if waited >= SPEECH_SETTLE_SECONDS:
            return
        await self._sleep(SPEECH_SETTLE_SECONDS - waited)

    # BLOCK 3E-bis: The three places the record and the pipeline meet.
    #
    # All three swallow their own failures on purpose. The record exists to
    # stop the interview lying about what it asked; it must not become a new
    # way for a call to die.
    def _record_agent_utterance(self, text: str, agenda_key: str | None) -> None:
        if self._conversation is None:
            return
        in_flight = self._conversation.tracker.in_flight
        if in_flight is not None:
            # No start or stop frame ever arrived for the last utterance, so
            # the transport is not reporting delivery. Settle it as unheard in
            # the record and say so loudly -- but do not tell the brain, which
            # has already charged that attempt the moment an answer arrived.
            print(
                f"[no delivery was ever reported for {in_flight!r}; "
                "recording it as unheard]"
            )
            try:
                self._conversation.interrupted("delivery was never reported")
            except Exception as error:  # noqa: BLE001
                print(f"[could not settle {in_flight!r}: {error}]")
        slot = agenda_key
        try:
            if slot is not None:
                self._pending_question_heard = None
                self._conversation.ask(slot, text)
            else:
                self._conversation.say(text)
        except Exception as error:  # noqa: BLE001
            print(f"[could not record what Alfred said: {error}]")

    def _settle_delivery(self, settled: Utterance | None) -> None:
        """Tell the brain whether the question it is waiting on was heard."""
        if settled is None or settled.asks_slot is None or settled.delivery is None:
            return
        heard = settled.delivery.heard_in_full
        if not heard:
            # Cancelling a synthesis tears the TTS socket down and builds it
            # again. Note when, so the next utterance does not go out into
            # that gap.
            self._speech_cancelled_at = time.monotonic()
        # Traced, one line per question, because this flag is what decides
        # whether the next thing the participant says is treated as an answer
        # or as speech against a question nobody heard -- and on 2026-12-04 it
        # read False on a turn whose question had demonstrably played in full,
        # for a reason no log or test could reconstruct afterwards. Two
        # candidate causes were probed and both were eliminated. The next run
        # should not have to be reconstructed.
        print(
            f"[delivery] {settled.id} {settled.delivery.outcome} "
            f"heard={heard}"
        )
        self._pending_question_heard = heard
        if heard:
            self._unheard_reasks = 0
        try:
            attributed = self._session.note_question_delivery(heard)
        except Exception as error:  # noqa: BLE001
            print(f"[could not record the question's delivery: {error}]")
            return
        if attributed and not heard:
            # The item keeps both its attempts and stays on the agenda, which
            # is the whole fix: on 2026-11-27 four of these were charged as
            # attempts and the interview concluded having asked three of seven
            # questions.
            print(
                f"[the question was {settled.delivery.outcome} before it was "
                "heard in full; its agenda item stays open]"
            )

    async def _handle_recogniser_error(self, frame: ErrorFrame) -> None:
        """React to a recogniser failure instead of waiting out the silence.

        Two ways to reach the end of a call. A ``RecogniserUnrecoverableFrame``
        says the recogniser has spent its reconnect budget and will never speak
        again, so there is nothing to wait for and the call ends now. Ordinary
        error frames are counted, because one of them is a blip the recogniser
        is already reconnecting from, and ``MAX_RECOGNISER_FAILURES`` of them in
        one interview is a line that is not coming back.

        Like the other three places where the record meets the pipeline, this
        swallows its own failures. Handling an error must not become a second
        way for the call to die.
        """
        if self._finished or self._ended:
            return
        try:
            unrecoverable = isinstance(frame, RecogniserUnrecoverableFrame)
            # Only the recogniser's own errors say anything about hearing.
            # A mute synthesizer out of credit was counted as three
            # recogniser failures on 2026-11-29, and Alfred hung up
            # apologising that he could not hear -- which was the one thing
            # still working.
            about_hearing = unrecoverable or isinstance(frame, RecogniserErrorFrame)
            self._recogniser_failures += 1
            kind = "recogniser" if about_hearing else "pipeline"
            print(
                f"[{kind} failure {self._recogniser_failures} of "
                f"{MAX_RECOGNISER_FAILURES}: {frame.error}]"
            )
            if (
                not unrecoverable
                and self._recogniser_failures < MAX_RECOGNISER_FAILURES
            ):
                return
            reason = (
                "the recogniser is unrecoverable"
                if unrecoverable
                else f"{kind} failed {self._recogniser_failures} times"
            )
            await self._speak(
                self._phrases.recogniser_failure
                if about_hearing
                else self._phrases.pipeline_failure
            )
            await self.abandon(f"{reason}: {frame.error}")
        except Exception as error:  # noqa: BLE001 - never raise into the frame loop
            print(f"[could not act on a recogniser failure: {error}]")

    def _record_participant_utterance(
        self, text: str, *, continues: str | None = None
    ) -> None:
        if self._conversation is None:
            return
        try:
            utterance = self._conversation.hear(text, continues=continues)
        except Exception as error:  # noqa: BLE001
            print(f"[could not record what the participant said: {error}]")
            return
        if continues is None:
            self._last_participant_utterance = utterance

    # Answering into a brain that has no question yet gets no acknowledgement
    # from the interview itself, so say something. Repeating it on every dropped
    # transcript would talk over the participant, hence the interval.
    async def _say_still_preparing(self) -> None:
        now = time.monotonic()
        if now - self._last_still_preparing_at < STILL_PREPARING_INTERVAL_SECONDS:
            return
        self._last_still_preparing_at = now
        await self._speak(self._phrases.still_preparing)

    # BLOCK 3F: End the run when there is no longer a human in the conversation.
    #
    # Completion is not the only way an interview stops. A participant who
    # closes the browser, or who never joins at all, previously left the bot
    # running against an empty room until the Daily room TTL expired. These two
    # entry points end the pipeline instead, and both are idempotent so a
    # participant-left event that races with completion is harmless.
    async def abandon(self, reason: str) -> None:
        self._discard_held_turn()
        self._cancel_task("_join_watchdog_task")
        self._cancel_task("_backchannel_task")
        self._cancel_task("_nudge_task")
        self._finished = True
        self._enter(TurnState.FINISHED, "the interview is ending")
        print(f"[ending the interview: {reason}]")
        await self._end_pipeline(reason)

    async def _end_pipeline(self, reason: str) -> None:
        if self._ended:
            return
        self._ended = True
        # Asked of the worker rather than sent downstream as an EndFrame. An
        # EndFrame pushed from the middle of the graph never reaches the
        # recogniser or the input transport and the worker never learns the
        # call is over, so on 2026-12-25 every finished call held its room and
        # its Sarvam socket open until the time limit. The worker sends its
        # own EndFrame from the top, behind the closing line already queued.
        await self.push_frame(EndWorkerFrame(reason=reason), FrameDirection.UPSTREAM)

    def _arm_join_watchdog(self) -> None:
        if self._join_deadline_seconds <= 0:
            return

        async def end_if_nobody_joins() -> None:
            try:
                await asyncio.sleep(self._join_deadline_seconds)
            except asyncio.CancelledError:
                return
            if not self._started:
                await self.abandon("no participant joined the room")

        self._join_watchdog_task = asyncio.create_task(end_if_nobody_joins())

    def _cancel_task(self, attribute: str) -> None:
        task: asyncio.Task | None = getattr(self, attribute, None)
        if task is not None and not task.done():
            task.cancel()
        setattr(self, attribute, None)


# BLOCK 4: Build the provider stages once for both transports.
#
# The graph is invariant. A transport supplies only its input and output
# processors; Sarvam, local turn detection and the existing brain use identical
# objects and settings in local and Daily modes.
#
# Why turn detection is two extra processors rather than a transport argument.
# In pipecat 1.13 neither `vad_analyzer` nor `user_turn_strategies` lives on
# `TransportParams` any more; the strategies hang off
# `LLMContextAggregatorPair`, which this pipeline does not have — the brain is
# `VoiceInterviewProcessor`, not an LLM aggregator. `VADProcessor` and
# `UserTurnProcessor` are the standalone equivalents, and they are what a
# pipeline without an aggregator must use.
#
# Order is forced. `TurnAnalyzerUserTurnStopStrategy` needs
# `InputAudioRawFrame` (to feed the classifier), the VAD frames (to know when
# to ask it), and `TranscriptionFrame` (to know the text has landed), so it has
# to sit downstream of both VAD and STT. That in turn forces
# `audio_passthrough=True` on STT below: with it False, STT swallows the audio
# and the classifier is handed silence.
def _fan_out_verdict(brain: VoiceInterviewProcessor, extra):
    """Send each turn verdict to the brain, and to diagnostics when enabled."""

    def deliver(verdict) -> None:
        brain.note_turn_verdict(verdict)
        if extra is not None:
            extra(verdict)

    return deliver


def _audio_language(language: InterviewLanguage):
    from pipecat.transcriptions.language import Language

    code = "hi" if language == "hinglish" else language
    return Language[f"{code.upper()}_IN"]


def _backchannel_filler(sarvam_api_key: str, language: InterviewLanguage):
    """Fill a pool through Sarvam's request/response TTS.

    Not the websocket service the call speaks through: that one returns its
    audio out of band, so a caller collecting frames from `run_tts` gets
    silence. Same model, voice, pace and sample rate, so an acknowledgement
    is indistinguishable from the rest of Alfred.
    """

    async def fill(pool) -> int:
        import aiohttp
        from pipecat.services.sarvam.tts import SarvamHttpTTSService

        async with aiohttp.ClientSession() as session:
            synthesizer = SarvamHttpTTSService(
                api_key=sarvam_api_key,
                aiohttp_session=session,
                sample_rate=TTS_SAMPLE_RATE,
                settings=SarvamHttpTTSService.Settings(
                    model=SARVAM_TTS_MODEL,
                    voice=SARVAM_TTS_VOICE,
                    language=_audio_language(language),
                    pace=SARVAM_TTS_PACE,
                ),
            )
            # A TTS service learns its sample rate from the StartFrame that
            # sets up a pipeline, and this one is never in a pipeline: it is
            # driven directly to pre-synthesize clips. Without this its rate
            # stays 0, Sarvam rejects every request with "speech_sample_rate:
            # Input should be 8000, 16000, ...", and `fill` reports "produced
            # no audio" for all eight phrases -- exactly what both 2026-12-24
            # calls logged, leaving the silence the pool exists to cover.
            # Private because pipecat exposes no setter for a service used
            # outside a pipeline.
            synthesizer._sample_rate = TTS_SAMPLE_RATE
            return await pool.fill(synthesizer)

    return fill


def build_pipeline(
    *,
    transport,
    brain: VoiceInterviewProcessor,
    sarvam_api_key: str,
    on_turn_verdict=None,
    recorder: "CallRecorder | None" = None,
    turn_corpus: "TurnCorpusWriter | None" = None,
):
    from pipecat.audio.turn.smart_turn.base_smart_turn import SmartTurnParams
    from pipecat.audio.vad.silero import SileroVADAnalyzer
    from pipecat.audio.vad.vad_analyzer import VADParams
    from pipecat.pipeline.pipeline import Pipeline
    from pipecat.processors.audio.vad_processor import VADProcessor
    from pipecat.services.sarvam.stt import SarvamSTTService
    from pipecat.services.sarvam.tts import SarvamTTSService
    from pipecat.turns.user_start import VADUserTurnStartStrategy
    from pipecat.turns.user_stop import TurnAnalyzerUserTurnStopStrategy
    from pipecat.turns.user_turn_processor import UserTurnProcessor
    from pipecat.turns.user_turn_strategies import UserTurnStrategies

    from .turn_detection import ThresholdSmartTurnAnalyzer

    vad = VADProcessor(
        vad_analyzer=SileroVADAnalyzer(params=VADParams(stop_secs=VAD_STOP_SECONDS))
    )
    # `vad_signals=False` hands endpointing to local VAD. Two consequences,
    # both wanted:
    #   1. Sarvam stops proposing turns of its own from server-side VAD.
    #   2. `SarvamSTTService.process_frame` then flushes its socket on
    #      `VADUserStoppedSpeakingFrame`, so the final transcript is pulled by
    #      our 200ms VAD window instead of waiting out Sarvam's own ~520ms
    #      silence threshold. The transcript was the binding constraint at
    #      660ms measured, so this should move it earlier — unverified in a
    #      real call, and worth measuring before it is claimed.
    #
    # `ReconnectingSarvamSTTService`, not the stock service, because the stock
    # one treats a closed socket as permanent: see `stt_resilience` for the
    # 2026-11-29 run it was written for. `keepalive_timeout` is passed for the
    # same reason -- pipecat ships the keepalive and leaves it disabled.
    stt = ReconnectingSarvamSTTService(
        api_key=sarvam_api_key,
        mode=SARVAM_STT_MODE,
        sample_rate=STT_SAMPLE_RATE,
        audio_passthrough=True,
        keepalive_timeout=STT_KEEPALIVE_TIMEOUT_SECONDS,
        keyterms=keyterms(brain.language),
        settings=SarvamSTTService.Settings(
            model=SARVAM_STT_MODEL, language=_audio_language(brain.language), vad_signals=False
        ),
    )
    # Sarvam takes these when it connects, which a change of language makes it do.
    brain.on_language_change(lambda language: setattr(stt, "_keyterms", keyterms(language)))
    turns = UserTurnProcessor(
        user_turn_strategies=UserTurnStrategies(
            # VAD only, deliberately. The default start list is
            # [VADUserTurnStartStrategy, TranscriptionUserTurnStartStrategy],
            # and leaving it at the default cut Alfred off mid-question: a
            # transcript arrived with no VAD event at all, the transcription
            # strategy declared a turn, and the broadcast interruption tore
            # down the TTS socket 1.4s into an 84-character question.
            #
            # A transcript is evidence that someone spoke at some point, not
            # that they are speaking now. Sarvam's socket lives for the whole
            # session, so short residual transcripts ("Okay", "Hello", "30%")
            # drift in unprompted, each one interrupting him. VAD reports the
            # present tense, and the stop strategy already depends on it, so
            # this makes the start consistent with the stop rather than adding
            # a new dependency.
            start=[VADUserTurnStartStrategy()],
            stop=[
                TurnAnalyzerUserTurnStopStrategy(
                    turn_analyzer=ThresholdSmartTurnAnalyzer(
                        complete_threshold=SMART_TURN_COMPLETE_THRESHOLD,
                        marginal_threshold=SMART_TURN_MARGINAL_THRESHOLD,
                        params=SmartTurnParams(stop_secs=SMART_TURN_STOP_SECONDS),
                        # The brain needs every verdict, not just the
                        # diagnostics printer: its hold timer defers to an
                        # INCOMPLETE one rather than overruling it. Runs on the
                        # model's worker thread, so both callees only store or
                        # print.
                        on_verdict=_fan_out_verdict(brain, on_turn_verdict),
                        corpus=turn_corpus,
                    ),
                    # The brain can only act on text, so a turn that ended
                    # without a transcript has nothing to submit. Waiting for
                    # the finalized transcript is free here: `SarvamSTTService`
                    # sets `finalized=True` on every transcript it emits, so
                    # the strategy takes its fast path rather than waiting out
                    # the partial-transcript safety timeout.
                    wait_for_transcript=True,
                )
            ]
        )
    )
    tts = SarvamTTSService(
        api_key=sarvam_api_key,
        sample_rate=TTS_SAMPLE_RATE,
        settings=SarvamTTSService.Settings(
            model=SARVAM_TTS_MODEL,
            voice=SARVAM_TTS_VOICE,
            language=_audio_language(brain.language),
            pace=SARVAM_TTS_PACE,
            min_buffer_size=MIN_TTS_BUFFER_CHARACTERS,
        ),
    )
    # After TTS, where Alfred's audio passes on its way to the speaker, and
    # before the output transport that claims he is speaking. The brain holds
    # a reference so a delivery can be checked against sound rather than
    # against a frame.
    witness = BotAudioWitness()
    brain.attach_audio_witness(witness)
    # No recorded "mm-hm" clips. They played at every pause, on top of someone
    # still listing vegetables and just before a spoken "ठीक है", which was part
    # of what made the 2026-12-25 call feel hurried.
    stages = [
        transport.input(),
        vad,
        stt,
        turns,
        brain,
        tts,
        witness,
        transport.output(),
    ]
    if recorder is not None:
        # Last, so both directions have passed through: the participant's audio
        # on its way in and Alfred's on its way out. The processor pads each
        # track with silence while the other is talking, so a moment in one
        # file is the same moment in the other.
        from pipecat.processors.audio.audio_buffer_processor import (
            AudioBufferProcessor,
        )

        buffer = AudioBufferProcessor(
            sample_rate=TTS_SAMPLE_RATE,
            buffer_size=RECORDING_FLUSH_BYTES,
            auto_start_recording=True,
        )
        recorder.attach(buffer)
        stages.append(buffer)
    return Pipeline(stages)


# BLOCK 5: Local transport preserves the tested 3.5b-ii path.
# Imports needing native PyAudio stay lazy, so Daily and offline tests do not
# require PortAudio or access local hardware.
def build_local_audio_pipeline(
    *,
    brain: VoiceInterviewProcessor,
    sarvam_api_key: str,
    input_device_index: int | None,
    output_device_index: int | None,
    on_turn_verdict=None,
    recorder: "CallRecorder | None" = None,
    turn_corpus: "TurnCorpusWriter | None" = None,
):
    try:
        from pipecat.transports.local.audio import (
            LocalAudioTransport,
            LocalAudioTransportParams,
        )
    except ImportError as error:
        raise RuntimeError(
            "Local microphone support is not installed. On macOS, install "
            "Homebrew from https://brew.sh, run `brew install portaudio`, "
            "then run `uv sync --extra dev --extra voice` in "
            "services/interview-service."
        ) from error

    transport = LocalAudioTransport(
        LocalAudioTransportParams(
            audio_in_enabled=True,
            audio_in_sample_rate=STT_SAMPLE_RATE,
            audio_in_channels=1,
            audio_in_passthrough=True,
            audio_out_enabled=True,
            audio_out_sample_rate=TTS_SAMPLE_RATE,
            audio_out_channels=1,
            input_device_index=input_device_index,
            output_device_index=output_device_index,
        )
    )
    return build_pipeline(
        transport=transport,
        brain=brain,
        sarvam_api_key=sarvam_api_key,
        on_turn_verdict=on_turn_verdict,
        recorder=recorder,
        turn_corpus=turn_corpus,
    )


# BLOCK 6: Daily replaces only the media edges of the graph.
# Daily carries audio; Sarvam still owns STT/TTS. The participant event starts
# the interview after the browser joins, preventing a missed opening question
# and the early-transcript race that can violate the driver's pending-question
# invariant.
def build_daily_audio_pipeline(
    *,
    brain: VoiceInterviewProcessor,
    sarvam_api_key: str,
    room_url: str,
    bot_token: str,
    daily_api_key: str,
    on_turn_verdict=None,
):
    from pipecat.transports.daily.transport import DailyParams, DailyTransport

    transport = DailyTransport(
        room_url=room_url,
        token=bot_token,
        bot_name="Farmlit",
        params=DailyParams(
            api_key=daily_api_key,
            audio_in_enabled=True,
            audio_in_sample_rate=STT_SAMPLE_RATE,
            audio_in_channels=1,
            audio_in_passthrough=True,
            audio_out_enabled=True,
            audio_out_sample_rate=TTS_SAMPLE_RATE,
            audio_out_channels=1,
            camera_in_enabled=False,
            camera_out_enabled=False,
            microphone_out_enabled=True,
            transcription_enabled=False,
        ),
    )

    @transport.event_handler("on_first_participant_joined")
    async def begin_when_human_joins(_transport, _participant):
        print("Browser participant joined; starting the interview.")
        # begin() reports its own failures out loud, but Daily discards an
        # exception raised in an event handler without printing it, so anything
        # that escapes is logged here rather than vanishing.
        try:
            await brain.begin()
        except Exception:  # noqa: BLE001 - a silent startup error is the bug
            print("[the participant-joined handler raised]")
            traceback.print_exc()

    # Without this the bot kept the room, the worker, and the Sarvam sockets
    # open until the room TTL expired after the participant hung up.
    @transport.event_handler("on_participant_left")
    async def end_when_human_leaves(_transport, _participant, reason):
        print(f"Browser participant left ({reason}); ending the interview.")
        await brain.abandon("the participant left the call")

    return build_pipeline(
        transport=transport,
        brain=brain,
        sarvam_api_key=sarvam_api_key,
        on_turn_verdict=on_turn_verdict,
    )


# Printed per classifier verdict under --diagnostics, so a live interview also
# measures the turn detector. A held-open turn is the interesting line: it is
# the detector protecting a mid-thought pause, which is the behaviour the fixed
# hold could only approximate with a constant.
def print_turn_verdict(verdict) -> None:
    """Report one turn-detection verdict on the console."""
    outcome = (
        "ENDED the turn" if verdict.is_complete else "held the turn open"
    )
    print(
        f"[turn detector] p={verdict.probability:.4f} "
        f"{verdict.band.value:<9} -> {outcome} "
        f"(commit at {verdict.complete_threshold:.2f})"
    )


# BLOCK 6B: Keep a copy of the run.
#
# The 2026-11-29 interview could not be diagnosed from its own output. The
# recogniser's failure handler fires once per 20ms audio chunk, so a dead
# socket produced 5,284 identical error lines at roughly fifty a second, and
# they pushed the whole interview -- every question, every transcript, every
# turn-state line -- out of the terminal's scrollback before anyone could read
# it. The recogniser no longer floods, but a run that exists only in a terminal
# buffer is one resize away from being unexaminable either way.
#
# So the CLI keeps a copy. stdout is unchanged: everything still prints live,
# and the file is a second destination rather than a redirect. loguru writes to
# stderr and is given the same file, so the pipecat frame log and Alfred's own
# turn-by-turn printing end up interleaved in one readable record.
LOG_DIRECTORY_NAME = "logs"
# The recorder for the run in progress, set by the CLI. A module global rather
# than an argument because the pipeline builders are called from several
# places and only the CLI owns a filesystem to write to: the HTTP API serves
# many calls and must not scatter WAVs of other people's interviews.
RUN_RECORDER: "CallRecorder | None" = None


class _Tee:
    """Write to two streams at once, failing over to the first if the second dies."""

    def __init__(self, primary: Any, secondary: Any) -> None:
        self._primary = primary
        self._secondary = secondary

    def write(self, text: str) -> int:
        written = self._primary.write(text)
        try:
            self._secondary.write(text)
        except Exception:  # noqa: BLE001 - a broken log file must not kill the run
            pass
        return written

    def flush(self) -> None:
        self._primary.flush()
        try:
            self._secondary.flush()
        except Exception:  # noqa: BLE001
            pass

    def isatty(self) -> bool:
        return bool(getattr(self._primary, "isatty", lambda: False)())

    def __getattr__(self, name: str) -> Any:
        return getattr(self._primary, name)


def run_log_path(now: datetime | None = None) -> Path:
    """Where this run's transcript is kept. Timestamped, so runs never collide."""
    stamp = (now or datetime.now(timezone.utc)).strftime("%Y%m%dT%H%M%SZ")
    return (
        Path(__file__).resolve().parents[2] / LOG_DIRECTORY_NAME / f"voice-{stamp}.log"
    )


def start_run_log() -> Path | None:
    """Tee stdout and loguru into a timestamped file. None if that is not possible.

    Returns the path so the CLI can say where the record went: a log nobody can
    find is not much better than no log.
    """
    try:
        path = run_log_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        handle = path.open("a", encoding="utf-8", buffering=1)
    except OSError as error:
        print(f"[could not open a run log, continuing without one: {error}]")
        return None
    sys.stdout = _Tee(sys.stdout, handle)
    try:
        from loguru import logger

        logger.add(handle, level="DEBUG", colorize=False)
    except Exception as error:  # noqa: BLE001 - the stdout copy is the important half
        print(f"[could not attach the framework log to the run log: {error}]")
    return path


# BLOCK 7: CLI selection mirrors console and preserves local defaults.
def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run Farmlit through local audio or Daily WebRTC"
    )
    parser.add_argument("--language", choices=LANGUAGES, default="hinglish")
    parser.add_argument("--max-turns", type=int, default=16)
    parser.add_argument(
        "--transport",
        choices=("local", "daily"),
        default="local",
        help="Audio transport; local preserves the 3.5b-ii behavior",
    )
    parser.add_argument("--input-device-index", type=int, default=None)
    parser.add_argument("--output-device-index", type=int, default=None)
    parser.add_argument(
        "--confidence-threshold",
        type=float,
        default=DEFAULT_LOW_CONFIDENCE_THRESHOLD,
    )
    parser.add_argument(
        "--turn-hold-seconds",
        type=float,
        default=DEFAULT_TURN_HOLD_SECONDS,
        help=(
            "Silence held before a finished transcript becomes an answer, so a "
            "mid-thought pause does not end the turn; 0 submits immediately"
        ),
    )
    parser.add_argument(
        "--no-headphones",
        action="store_true",
        help=(
            "Ignore recognised speech while Alfred is audible, so laptop "
            "speakers feeding into the microphone cannot make him interview "
            "himself. This DISABLES barge-in: interrupting him mid-question "
            "will not work. A testing convenience, not for production"
        ),
    )
    parser.add_argument(
        "--diagnostics",
        action="store_true",
        help=(
            "Print every turn-detection verdict: the classifier's probability, "
            "the band it fell in, and whether the turn was ended or held open. "
            "Use this when sitting the interview to check the turn detector on "
            "your own speech"
        ),
    )
    parser.add_argument(
        "--record-turn-corpus",
        metavar="DIR",
        default=None,
        help=(
            "Keep the audio the turn classifier scores, one WAV per decision, "
            "with its probability in the filename. Off by default: it writes a "
            "file per turn. It is the only way to tune the commit threshold, "
            "because the probabilities in a log cannot be reproduced from a "
            "recording of the microphone -- measured 2026-12-04, written up in "
            "`turn_corpus`"
        ),
    )
    parser.add_argument(
        "--daily-room-ttl-minutes",
        type=int,
        default=60,
        help="Expiry and token lifetime for the disposable Daily room",
    )
    return parser.parse_args()


# BLOCK 8: Assemble real providers only in the executable path.
#
# ``PipelineWorker`` and ``WorkerRunner`` are the current Pipecat 1.13 APIs.
# VAD-originated interruption frames plus Sarvam's interruptible streaming TTS
# provide barge-in in both transport modes.
async def run_pipeline_worker(pipeline, *, handle_sigint: bool) -> None:
    """Run one already-built Pipecat graph for CLI or API callers."""

    from pipecat.pipeline.worker import PipelineParams, PipelineWorker
    from pipecat.workers.runner import WorkerRunner

    worker = PipelineWorker(
        pipeline,
        params=PipelineParams(
            audio_in_sample_rate=STT_SAMPLE_RATE,
            audio_out_sample_rate=TTS_SAMPLE_RATE,
            enable_usage_metrics=True,
        ),
    )
    runner = WorkerRunner(handle_sigint=handle_sigint)
    await runner.add_workers(worker)
    await runner.run()


async def run_daily_interview(
    *,
    room_url: str,
    bot_token: str,
    language: InterviewLanguage = "hinglish",
    seed_items: list[dict] | None = None,
    max_turns: int = 16,
    confidence_threshold: float = DEFAULT_LOW_CONFIDENCE_THRESHOLD,
    turn_hold_seconds: float = DEFAULT_TURN_HOLD_SECONDS,
    on_payload: Callable[[dict], None] | None = None,
    handle_sigint: bool = False,
    on_turn_verdict: Callable[[Any], None] | None = None,
    ignore_speech_while_speaking: bool = False,
) -> None:
    """Join an existing Daily room, run the interview, and stream updates.

    After every question and every answer the browser receives a Daily app
    message, `{"type": "farmlit-interview", ...}`, which `src/voice/live.ts`
    turns into the profile the 3D view is drawn from.
    """

    sarvam_api_key = os.getenv("SARVAM_API_KEY")
    daily_api_key = os.getenv("DAILY_API_KEY")
    if not sarvam_api_key or not daily_api_key:
        raise RuntimeError("SARVAM_API_KEY and DAILY_API_KEY are required")

    from pipecat.transports.daily.transport import (
        DailyOutputTransportMessageUrgentFrame,
    )

    loop = asyncio.get_running_loop()
    brain: VoiceInterviewProcessor

    def publish(event: str, payload: dict) -> None:
        # Called from the worker thread the brain runs on. A lost update is
        # not worth a lost call, and the next one carries the whole state.
        frame = DailyOutputTransportMessageUrgentFrame(
            message={"type": "farmlit-interview", **payload}
        )
        asyncio.run_coroutine_threadsafe(brain.push_frame(frame), loop)

    brain = VoiceInterviewProcessor(
        InterviewSession(
            InterviewEngine(SarvamModel(sarvam_api_key), max_turns=max_turns),
            event_sink=publish,
        ),
        language=language,
        seed_items=seed_items,
        low_confidence_threshold=confidence_threshold,
        on_payload=on_payload,
        begin_on_start_frame=False,
        turn_hold_seconds=turn_hold_seconds,
        trace_turn_state=on_turn_verdict is not None,
        ignore_speech_while_speaking=ignore_speech_while_speaking,
    )
    pipeline = build_daily_audio_pipeline(
        brain=brain,
        sarvam_api_key=sarvam_api_key,
        room_url=room_url,
        bot_token=bot_token,
        daily_api_key=daily_api_key,
        on_turn_verdict=on_turn_verdict,
    )
    await run_pipeline_worker(pipeline, handle_sigint=handle_sigint)


async def run_voice(args: argparse.Namespace) -> None:
    load_dotenv()
    sarvam_api_key = os.getenv("SARVAM_API_KEY")
    if not sarvam_api_key:
        raise RuntimeError("SARVAM_API_KEY is missing from the service .env")
    daily_api_key = os.getenv("DAILY_API_KEY")
    if args.transport == "daily" and not daily_api_key:
        raise RuntimeError("DAILY_API_KEY is missing from the service .env")

    def print_payload(payload: dict) -> None:
        print("\nVALIDATED VOICE INTERVIEW PAYLOAD")
        print("=" * 80)
        print(json.dumps(payload, indent=2, ensure_ascii=False))

    async def announce_and_run(pipeline, label: str) -> None:
        print(f"\nSTARTING FARMLIT {label} VOICE INTERVIEW")
        print("=" * 80)
        print("Audio -> Sarvam STT -> interview session -> Sarvam TTS -> audio")
        print("Press Ctrl+C to stop.\n")
        await run_pipeline_worker(pipeline, handle_sigint=True)

    if args.transport == "local":
        session = InterviewSession(
            InterviewEngine(SarvamModel(), max_turns=args.max_turns)
        )
        brain = VoiceInterviewProcessor(
            session,
            language=args.language,
            low_confidence_threshold=args.confidence_threshold,
            on_payload=print_payload,
            begin_on_start_frame=True,
            turn_hold_seconds=args.turn_hold_seconds,
            trace_turn_state=args.diagnostics,
            ignore_speech_while_speaking=args.no_headphones,
        )
        pipeline = build_local_audio_pipeline(
            brain=brain,
            sarvam_api_key=sarvam_api_key,
            input_device_index=args.input_device_index,
            output_device_index=args.output_device_index,
            on_turn_verdict=print_turn_verdict if args.diagnostics else None,
            recorder=RUN_RECORDER,
            turn_corpus=(
                TurnCorpusWriter(args.record_turn_corpus)
                if args.record_turn_corpus
                else None
            ),
        )
        if args.no_headphones:
            print(
                "Echo guard ON: speech is ignored while Alfred is audible, "
                "so barge-in will not work."
            )
        else:
            print("Use headphones to reduce speaker-to-microphone feedback.")
        await announce_and_run(pipeline, "LOCAL")
        return

    assert daily_api_key is not None
    async with DailyDevelopmentRoom(
        api_key=daily_api_key, ttl_minutes=args.daily_room_ttl_minutes
    ) as room:
        print("\nDAILY BROWSER JOIN URL")
        print("=" * 80)
        print(room.room_url)
        print("Open this URL, allow microphone access, and join the call.")
        print("Farmlit begins only after the browser participant joins.\n")
        # The CLI uses the same reusable bot launcher as the HTTP API. This is
        # the proof that adding an API did not create a second interview path.
        await run_daily_interview(
            room_url=room.room_url,
            bot_token=room.bot_token,
            language=args.language,
            max_turns=args.max_turns,
            confidence_threshold=args.confidence_threshold,
            turn_hold_seconds=args.turn_hold_seconds,
            on_payload=print_payload,
            handle_sigint=True,
            on_turn_verdict=print_turn_verdict if args.diagnostics else None,
        )


def main() -> None:
    global RUN_RECORDER

    log_path = start_run_log()
    if log_path is not None:
        print(f"Keeping a copy of this run at {log_path}")
        # The audio sits beside the log under the same timestamp, so a call's
        # transcript and its sound are one `ls` apart.
        RUN_RECORDER = CallRecorder(log_path.with_suffix(""))
        print(f"Recording the audio to {RUN_RECORDER.bot_path.name} and -user.wav")
    try:
        asyncio.run(run_voice(parse_args()))
    finally:
        if RUN_RECORDER is not None:
            RUN_RECORDER.close()


if __name__ == "__main__":
    main()
