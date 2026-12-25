"""Corroborate "Alfred spoke" against audio that actually played.

Why this module exists
----------------------
The delivery record decides whether a question counts as asked, and until now
it believed the transport. `BotStartedSpeakingFrame` opened an utterance and
`BotStoppedSpeakingFrame` closed it as `delivered`, with `heard_in_full` true
and an interview attempt charged against the slot.

The first call recorded with audio showed that those frames are not reliable.
Measured 2026-11-29, bot track against the frame log:

    playback windows the pipeline claimed      total  49.11s
    speech actually present in the recording   total  32.05s

    [3]  23.86s -> 27.12s   3.27s claimed, and NOT ONE SAMPLE of audio
    [4]  25.48s -> 39.42s   opened before [3] had closed

Two separate faults, and both corrupt the record. A window with no audio in it
settles as `delivered`, so a question the participant could not possibly have
heard is marked heard and charged -- which is the 2026-11-27 failure exactly,
arriving through a door the fix for it does not watch. And overlapping windows
break the tracker's one-utterance-at-a-time assumption, so one utterance's
start can settle its predecessor.

A text log cannot see either. Both were invisible until the audio was kept.

What this does
--------------
`BotAudioWitness` sits after TTS, where Alfred's audio passes on its way to
the speaker, and counts the samples that are not silence. It answers one
question -- *has any sound played since this moment?* -- and the processor
asks it before letting a delivery settle as heard.

It is deliberately not part of `DeliveryTracker`. That class imports nothing
from Pipecat and takes no frames, which is what lets a test drive a full
interruption without a microphone; this is the opposite kind of object, and
mixing them would cost the property that makes the other one testable.
"""

from __future__ import annotations

import struct
import time

from pipecat.frames.frames import Frame, OutputAudioRawFrame
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor

# Amplitude below which a 16-bit sample is silence. The output transport pads
# with true zeros, so this only has to clear the floor of synthesized speech.
SILENCE_FLOOR = 500
# Audio shorter than this is a click or the tail of a cancelled synthesis, not
# a question anybody could have heard. A single word takes longer.
MIN_AUDIBLE_SECONDS = 0.15


class BotAudioWitness(FrameProcessor):
    """Records when Alfred's voice was actually on the wire."""

    def __init__(self, *, clock=time.monotonic, **kwargs) -> None:
        super().__init__(**kwargs)
        self._clock = clock
        self._voiced_seconds = 0.0
        self._last_voiced_at: float | None = None
        # (instant, running voiced total) so `voiced_since` can subtract the
        # total as it stood at any recent moment.
        self._marks: list[tuple[float, float]] = []

    def now(self) -> float:
        """This witness's notion of the time.

        Callers mark a moment with this rather than with `time.monotonic`
        directly. The two agree in production and diverge under a test clock,
        and a guard that silently reads a different clock from the thing it
        guards is worse than no guard: it fails open, quietly, only in the
        configuration nobody runs by hand.
        """
        return self._clock()

    @property
    def voiced_seconds(self) -> float:
        """Total audible output this call, in seconds."""
        return self._voiced_seconds

    @property
    def last_voiced_at(self) -> float | None:
        """When sound last played, or None if it never has."""
        return self._last_voiced_at

    def voiced_since(self, moment: float) -> float:
        """Audible seconds that have played since `moment`.

        Cheap and approximate on purpose: it answers "was there sound", which
        is the only question the delivery record needs. Measuring exactly how
        much is the recording's job, after the call.
        """
        if self._last_voiced_at is None or self._last_voiced_at < moment:
            return 0.0
        return self._voiced_seconds - self._seconds_at(moment)

    def heard_anything_since(self, moment: float) -> bool:
        """Whether enough sound played since `moment` to have been a question."""
        return self.voiced_since(moment) >= MIN_AUDIBLE_SECONDS

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        if isinstance(frame, OutputAudioRawFrame):
            try:
                self._note(frame)
            except Exception:  # noqa: BLE001 - never break playback to count it
                pass
        await self.push_frame(frame, direction)

    def _note(self, frame: OutputAudioRawFrame) -> None:
        audio = frame.audio
        if not audio or not _is_audible(audio):
            return
        rate = getattr(frame, "sample_rate", 0) or 0
        channels = getattr(frame, "num_channels", 1) or 1
        if rate <= 0:
            return
        seconds = len(audio) / (2 * channels * rate)
        now = self._clock()
        self._voiced_seconds += seconds
        self._last_voiced_at = now
        self._marks.append((now, self._voiced_seconds))
        # Keep the trail short: only the recent past is ever asked about, and
        # an unbounded list on a long call is a leak.
        if len(self._marks) > _MARK_LIMIT:
            del self._marks[: len(self._marks) - _MARK_LIMIT]

    def _seconds_at(self, moment: float) -> float:
        """Voiced total as it stood at `moment`."""
        total = 0.0
        for when, running in self._marks:
            if when > moment:
                break
            total = running
        return total


_MARK_LIMIT = 2_000


def _is_audible(audio: bytes) -> bool:
    """Whether a chunk contains anything above the silence floor."""
    usable = audio[: len(audio) // 2 * 2]
    if not usable:
        return False
    # Sampling every 16th frame is twenty times cheaper and cannot miss
    # speech, which is thousands of samples long wherever it occurs.
    for index, (value,) in enumerate(struct.iter_unpack("<h", usable)):
        if index % 16 == 0 and abs(value) >= SILENCE_FLOOR:
            return True
    return False
