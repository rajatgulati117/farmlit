"""Recording a call, and measuring what was actually spoken.

The reason this exists is a number: 1.74 seconds for a ten-word sentence, or
345 words a minute, which was used to explain why the bot sounded rushed. It
came from the gap between two frames rather than from any audio, and no text
log can say whether the frames or the speech were wrong. These tests cover the
thing that settles such a question -- the recording itself, and the span
measurement taken off it.
"""

import math
import struct
import wave

import pytest

from interview_service.call_recorder import (
    CallRecorder,
    SpeechSpan,
    _IncrementalWav,
    speech_spans,
)

RATE = 24_000


def tone(seconds: float, amplitude: int = 8_000) -> bytes:
    """Something a silence floor will count as speech."""
    return b"".join(
        struct.pack("<h", int(amplitude * math.sin(index * 0.07)))
        for index in range(int(RATE * seconds))
    )


def silence(seconds: float) -> bytes:
    return b"\x00\x00" * int(RATE * seconds)


class TestARecordingSurvivesTheWayCallsActuallyEnd:
    def test_the_file_is_playable_before_it_is_closed(self, tmp_path):
        """Interviews end with Ctrl-C, which never reaches close()."""
        track = _IncrementalWav(tmp_path / "bot.wav", sample_rate=RATE)
        track.write(tone(1.0), flush_every=1)

        with wave.open(str(tmp_path / "bot.wav")) as handle:
            assert handle.getnframes() == RATE
            assert handle.getframerate() == RATE
            assert handle.getnchannels() == 1
            assert handle.getsampwidth() == 2

    def test_the_header_keeps_up_as_audio_arrives(self, tmp_path):
        track = _IncrementalWav(tmp_path / "bot.wav", sample_rate=RATE)
        seen = []
        for _ in range(3):
            track.write(tone(0.5), flush_every=1)
            with wave.open(str(tmp_path / "bot.wav")) as handle:
                seen.append(handle.getnframes())

        assert seen == [RATE // 2, RATE, RATE + RATE // 2]

    def test_audio_is_buffered_until_there_is_enough_of_it(self, tmp_path):
        """A header rewrite per 20ms frame would be fifty seeks a second."""
        track = _IncrementalWav(tmp_path / "bot.wav", sample_rate=RATE)
        track.write(tone(0.1), flush_every=10**9)

        assert not (tmp_path / "bot.wav").exists()
        track.close()
        assert (tmp_path / "bot.wav").exists()

    def test_closing_an_untouched_track_writes_nothing(self, tmp_path):
        _IncrementalWav(tmp_path / "bot.wav", sample_rate=RATE).close()
        assert not (tmp_path / "bot.wav").exists()


class TestFindingTheSpeechInARecording:
    def test_one_run_of_speech_is_one_span(self, tmp_path):
        track = _IncrementalWav(tmp_path / "a.wav", sample_rate=RATE)
        track.write(tone(1.0), flush_every=1)

        spans = speech_spans(tmp_path / "a.wav")

        assert len(spans) == 1
        assert spans[0].seconds == pytest.approx(1.0, abs=0.05)

    def test_silence_between_utterances_separates_them(self, tmp_path):
        track = _IncrementalWav(tmp_path / "a.wav", sample_rate=RATE)
        track.write(tone(1.0) + silence(1.0) + tone(0.5), flush_every=1)

        spans = speech_spans(tmp_path / "a.wav")

        assert len(spans) == 2
        assert spans[0].start == pytest.approx(0.0, abs=0.02)
        assert spans[1].start == pytest.approx(2.0, abs=0.02)
        assert spans[1].seconds == pytest.approx(0.5, abs=0.05)

    def test_a_breath_does_not_split_an_utterance(self, tmp_path):
        """A stop consonant is 100ms of nothing in the middle of a word."""
        track = _IncrementalWav(tmp_path / "a.wav", sample_rate=RATE)
        track.write(tone(0.8) + silence(0.1) + tone(0.8), flush_every=1)

        assert len(speech_spans(tmp_path / "a.wav")) == 1

    def test_a_click_is_not_an_utterance(self, tmp_path):
        track = _IncrementalWav(tmp_path / "a.wav", sample_rate=RATE)
        track.write(tone(0.02) + silence(1.0) + tone(1.0), flush_every=1)

        spans = speech_spans(tmp_path / "a.wav")

        assert len(spans) == 1
        assert spans[0].seconds == pytest.approx(1.0, abs=0.05)

    def test_a_silent_recording_has_no_speech(self, tmp_path):
        track = _IncrementalWav(tmp_path / "a.wav", sample_rate=RATE)
        track.write(silence(2.0), flush_every=1)

        assert speech_spans(tmp_path / "a.wav") == []

    def test_the_measurement_answers_the_question_that_prompted_it(self, tmp_path):
        """A real duration for a spoken sentence, independent of any frame."""
        track = _IncrementalWav(tmp_path / "bot.wav", sample_rate=RATE)
        track.write(silence(0.3) + tone(3.48) + silence(0.3), flush_every=1)

        spoken = speech_spans(tmp_path / "bot.wav")[0]
        words_per_minute = 10 / (spoken.seconds / 60)

        assert spoken.seconds == pytest.approx(3.48, abs=0.05)
        assert 150 < words_per_minute < 200  # human, not the logged 345


class TestTheRecorderWritesBothSides:
    @pytest.mark.asyncio
    async def test_each_speaker_gets_a_file(self, tmp_path):
        recorder = CallRecorder(tmp_path / "call")

        await recorder._on_track_audio(None, tone(1.0), tone(0.5), RATE, 1)
        recorder.close()

        assert recorder.user_path.name == "call-user.wav"
        assert recorder.bot_path.name == "call-bot.wav"
        assert speech_spans(recorder.user_path)[0].seconds == pytest.approx(
            1.0, abs=0.05
        )
        assert speech_spans(recorder.bot_path)[0].seconds == pytest.approx(
            0.5, abs=0.05
        )

    @pytest.mark.asyncio
    async def test_the_two_tracks_share_one_clock(self, tmp_path):
        """Pipecat pads each side, so an instant in one file is the same in the other."""
        recorder = CallRecorder(tmp_path / "call")

        await recorder._on_track_audio(
            None, silence(1.0) + tone(1.0), tone(1.0) + silence(1.0), RATE, 1
        )
        recorder.close()

        assert speech_spans(recorder.user_path)[0].start == pytest.approx(
            1.0, abs=0.02
        )
        assert speech_spans(recorder.bot_path)[0].start == pytest.approx(0.0, abs=0.02)

    @pytest.mark.asyncio
    async def test_a_recording_fault_never_ends_the_call(self, tmp_path):
        recorder = CallRecorder(tmp_path / "call")
        await recorder._on_track_audio(None, tone(0.5), tone(0.5), RATE, 1)
        recorder._user.write = _explode

        # Must not raise into the frame loop.
        await recorder._on_track_audio(None, tone(0.5), tone(0.5), RATE, 1)
        recorder.close()

    @pytest.mark.asyncio
    async def test_it_attaches_to_the_buffer_processor(self, tmp_path):
        registered = {}

        class FakeBuffer:
            def add_event_handler(self, name, handler):
                registered[name] = handler

        CallRecorder(tmp_path / "call").attach(FakeBuffer())

        assert "on_track_audio_data" in registered


class TestASpanKnowsHowLongItIs:
    def test_seconds_is_the_difference(self):
        assert SpeechSpan(1.25, 3.75).seconds == pytest.approx(2.5)


def _explode(*_args, **_kwargs):
    raise OSError("the disk is full")
