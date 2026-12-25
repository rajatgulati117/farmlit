"""Keep the audio of a call, so what it sounded like can be measured.

Why this module exists
----------------------
On 2026-11-29 the bot was reported as sounding rushed from one question
onward. The investigation measured speaking rate as characters divided by the
gap between `BotStartedSpeakingFrame` and `BotStoppedSpeakingFrame`, concluded
the rate had nearly doubled, and built an explanation on it. The number was
1.74 seconds for a ten-word sentence: **345 words a minute**, which is not
speech. Either the audio really did play at more than twice speed or the frame
pair does not bracket playback -- and a text log cannot tell those apart.

That is the general problem, not a one-off. Every failure found in this
service so far has been diagnosed by archaeology over text: a recogniser that
died, an interview the bot conducted with itself, two syntheses colliding. For
a product whose output is sound, sound is the one thing never recorded. So
"does it speak too fast" has been unanswerable, and so has "did those two
utterances overlap".

This module records both sides of every call. After it, those are measurements.

What it writes
--------------
Two mono WAV files per call, beside the run log and named after it: one for
the participant, one for Alfred. Separate rather than stereo because the
question being asked of them is nearly always about one speaker, and a mono
track needs no de-interleaving to measure. Pipecat pads each track with
silence where the other is talking, so a timestamp in one file is the same
instant in the other.

Written incrementally, with the RIFF header rewritten on every flush. A call
usually ends with Ctrl-C, which never reaches `wave.close()`, and a recording
that only survives a graceful shutdown would miss exactly the runs worth
examining.
"""

from __future__ import annotations

import struct
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any, BinaryIO, Iterator

from loguru import logger

# Bytes per sample. Pipecat's audio frames are 16-bit signed PCM throughout.
SAMPLE_WIDTH = 2
# A second of audio at a time. Small enough that a killed process loses almost
# nothing, large enough that the header is not rewritten per frame.
DEFAULT_FLUSH_BYTES = 24_000 * SAMPLE_WIDTH
# Amplitude below which a 16-bit sample counts as silence when looking for
# speech. Pipecat pads the gaps with true zeros, so this only has to clear the
# noise floor of a real recording.
SILENCE_FLOOR = 500
# A gap shorter than this inside speech is a breath or a stop consonant, not
# the end of an utterance.
SPEECH_GAP_SECONDS = 0.35
# Runs shorter than this are clicks and buffer edges rather than speech.
MIN_SPEECH_SECONDS = 0.20


class _IncrementalWav:
    """A WAV file that is valid on disk after every flush, not only at close.

    `wave` writes its sizes when the file is closed, so a process that is
    killed leaves a header claiming zero frames and a player that refuses the
    file. This writes the 44-byte canonical header itself and rewrites the two
    length fields in place as the data grows.
    """

    def __init__(self, path: Path, *, sample_rate: int, channels: int = 1) -> None:
        self.path = path
        self.sample_rate = sample_rate
        self.channels = channels
        self._bytes_written = 0
        self._pending = bytearray()
        self._handle: BinaryIO | None = None

    def _open(self) -> BinaryIO:
        if self._handle is None:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self._handle = self.path.open("wb")
            self._handle.write(self._header(0))
        return self._handle

    def _header(self, data_bytes: int) -> bytes:
        byte_rate = self.sample_rate * self.channels * SAMPLE_WIDTH
        return b"".join(
            (
                b"RIFF",
                struct.pack("<I", 36 + data_bytes),
                b"WAVEfmt ",
                struct.pack("<IHH", 16, 1, self.channels),
                struct.pack("<II", self.sample_rate, byte_rate),
                struct.pack("<HH", self.channels * SAMPLE_WIDTH, 8 * SAMPLE_WIDTH),
                b"data",
                struct.pack("<I", data_bytes),
            )
        )

    def write(self, audio: bytes, *, flush_every: int = DEFAULT_FLUSH_BYTES) -> None:
        """Buffer audio, writing through once enough has accumulated."""
        if not audio:
            return
        self._pending.extend(audio)
        if len(self._pending) >= flush_every:
            self.flush()

    def flush(self) -> None:
        """Write everything buffered and make the file valid as it now stands."""
        if not self._pending:
            return
        handle = self._open()
        handle.write(bytes(self._pending))
        self._bytes_written += len(self._pending)
        self._pending.clear()
        # Rewrite the sizes, then return to the end so the next write appends.
        handle.seek(0)
        handle.write(self._header(self._bytes_written))
        handle.seek(0, 2)
        handle.flush()

    def close(self) -> None:
        self.flush()
        if self._handle is not None:
            self._handle.close()
            self._handle = None

    @property
    def seconds(self) -> float:
        frames = self._bytes_written / (SAMPLE_WIDTH * self.channels)
        return frames / self.sample_rate if self.sample_rate else 0.0


class CallRecorder:
    """Writes the participant's audio and Alfred's audio to two WAV files."""

    def __init__(self, stem: Path) -> None:
        """Initialise the recorder.

        Args:
            stem: Path prefix for the two files; `-user.wav` and `-bot.wav` are
                appended. Usually the run log's path without its suffix, so a
                call's log and its audio sort together.
        """
        self.stem = stem
        self._user: _IncrementalWav | None = None
        self._bot: _IncrementalWav | None = None

    @property
    def user_path(self) -> Path:
        return self.stem.with_name(self.stem.name + "-user.wav")

    @property
    def bot_path(self) -> Path:
        return self.stem.with_name(self.stem.name + "-bot.wav")

    def attach(self, processor: Any) -> None:
        """Subscribe to an `AudioBufferProcessor`'s separated tracks."""
        processor.add_event_handler("on_track_audio_data", self._on_track_audio)

    async def _on_track_audio(
        self,
        _processor: Any,
        user_audio: bytes,
        bot_audio: bytes,
        sample_rate: int,
        _num_channels: int,
    ) -> None:
        # Never let a recording fault end a call. This exists to observe the
        # interview, not to become a new way for one to die.
        try:
            if self._user is None:
                self._user = _IncrementalWav(self.user_path, sample_rate=sample_rate)
                self._bot = _IncrementalWav(self.bot_path, sample_rate=sample_rate)
                logger.info(f"Recording this call to {self.stem.parent}")
            self._user.write(user_audio)
            assert self._bot is not None
            self._bot.write(bot_audio)
        except Exception:  # noqa: BLE001
            logger.exception("Could not write call audio; continuing without it")

    def close(self) -> None:
        for track in (self._user, self._bot):
            if track is not None:
                try:
                    track.close()
                except Exception:  # noqa: BLE001
                    logger.exception("Could not close a call audio file")


@dataclass(frozen=True)
class SpeechSpan:
    """One continuous run of speech in a recording."""

    start: float
    end: float

    @property
    def seconds(self) -> float:
        return self.end - self.start


def speech_spans(
    path: Path,
    *,
    floor: int = SILENCE_FLOOR,
    gap_seconds: float = SPEECH_GAP_SECONDS,
    minimum_seconds: float = MIN_SPEECH_SECONDS,
) -> list[SpeechSpan]:
    """Find the runs of speech in a mono 16-bit WAV.

    This is what makes "how fast was he talking" a measurement rather than an
    inference. The spans come from the samples that were played, so they are
    independent of whatever the frame log claims about when speech started and
    stopped -- which is the disagreement that prompted the module.
    """
    with wave.open(str(path), "rb") as handle:
        rate = handle.getframerate()
        frames = handle.readframes(handle.getnframes())

    loud = _loud_windows(frames, rate, floor)
    return _join_windows(loud, rate, gap_seconds, minimum_seconds)


def _loud_windows(frames: bytes, rate: int, floor: int) -> list[int]:
    """Indices of the 10ms windows that contain anything above the floor."""
    window = max(1, rate // 100)
    loud: list[int] = []
    total = len(frames) // SAMPLE_WIDTH
    for index in range(0, total, window):
        chunk = frames[index * SAMPLE_WIDTH : (index + window) * SAMPLE_WIDTH]
        if not chunk:
            break
        peak = max(
            abs(value)
            for (value,) in struct.iter_unpack("<h", chunk[: len(chunk) // 2 * 2])
        )
        if peak >= floor:
            loud.append(index)
    return loud


def _join_windows(
    loud: list[int], rate: int, gap_seconds: float, minimum_seconds: float
) -> list[SpeechSpan]:
    if not loud:
        return []
    window = max(1, rate // 100)
    gap_samples = gap_seconds * rate
    spans: list[SpeechSpan] = []
    start = previous = loud[0]
    for index in loud[1:]:
        if index - previous > gap_samples:
            spans.append(SpeechSpan(start / rate, (previous + window) / rate))
            start = index
        previous = index
    spans.append(SpeechSpan(start / rate, (previous + window) / rate))
    return [span for span in spans if span.seconds >= minimum_seconds]


def describe(path: Path) -> Iterator[str]:
    """Lines summarising what was spoken in a recording, for the CLI."""
    spans = speech_spans(path)
    total = sum(span.seconds for span in spans)
    yield f"{path.name}: {len(spans)} runs of speech, {total:.2f}s in all"
    for number, span in enumerate(spans, start=1):
        yield (
            f"  {number:3d}  {span.start:7.2f}s -> {span.end:7.2f}s"
            f"  ({span.seconds:5.2f}s)"
        )


def main() -> None:
    """Print the speech runs in each WAV named on the command line."""
    import sys

    if len(sys.argv) < 2:
        raise SystemExit("usage: python -m interview_service.call_recorder <wav>...")
    for name in sys.argv[1:]:
        for line in describe(Path(name)):
            print(line)


if __name__ == "__main__":
    main()
