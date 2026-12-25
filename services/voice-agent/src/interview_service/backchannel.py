"""Short acknowledgements, synthesized before they are needed.

Why this module exists
----------------------
Measured, from the last phoneme the participant speaks to the first syllable
they hear back:

    Sarvam final transcript    609 ms
    our own turn hold          600 ms
    coverage model call        680 ms
    Sarvam TTS, first byte     272 ms
    WebRTC to the ear           50 ms
    ----------------------------------
    total                    ~2,210 ms

Strip out every stage that could in principle be removed and 931 ms remains.
A response generated after the participant stops speaking cannot beat
transcript + TTS, so the sub-second feel of a real conversation is not
reachable by making anything faster. It is only reachable with audio that
already exists at the moment they stop.

The two uses of the silence boundary can be separated, and conflating them is
what makes this look like a dead end. *Turn commitment* -- deciding the answer
is complete and handing it to the brain -- keeps its 600 ms hold and its full
transcript, so nothing is truncated and no health information is lost to a
tightened timer. *Acknowledgement* does not have to wait for any of that. It
can fire at `VADUserStoppedSpeakingFrame`, roughly 430 ms in, because it
commits to nothing: "mm-hm" is true whatever the participant turns out to
have said.

For scale, Full-Duplex-Bench measures smooth turn-taking at Moshi 0.265 s and
Gemini Live 1.301 s. A pool firing at ~480 ms puts a cascaded pipeline ahead
of a speech-to-speech model on the number people actually feel.

Why it is generated per session
-------------------------------
No recorded audio ships with the service. The phrases are synthesized through
the same `SarvamTTSService` the call will use, so the acknowledgement is the
same voice at the same pace as everything else -- a canned clip in a slightly
different voice is worse than no clip at all. It costs eight TTS calls during
the join window, which is otherwise spent waiting for a human to arrive.

What a backchannel is not
-------------------------
It is not a turn. It answers nothing, targets no agenda item, charges no
attempt and takes no delivery record. A participant who hears "mm-hm" and
keeps talking has not been interrupted and has not been answered; they have
been listened to. Everything in the processor that decides when to fire one
exists to keep that true.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Any, Sequence

from loguru import logger

# Short, neutral, and true regardless of what was just said. Nothing here
# agrees, evaluates or promises: "lovely" would be a judgement on an answer
# nobody has read yet, and a backchannel fires before the transcript exists.
# They are deliberately in Alfred's register rather than generically chatty.
BACKCHANNEL_PHRASES: tuple[str, ...] = (
    "Mm-hm.",
    "I see.",
    "Right.",
    "Of course.",
    "Mm.",
    "Quite.",
    "Noted.",
    "Indeed.",
)

# How long a phrase may be and still be a backchannel. Anything longer starts
# to sound like a reply, and a reply that arrives before the transcript does
# is a promise the brain has not agreed to.
MAX_PHRASE_CHARACTERS = 16


@dataclass(frozen=True)
class Backchannel:
    """One acknowledgement, already synthesized."""

    text: str
    audio: bytes
    sample_rate: int
    num_channels: int = 1

    @property
    def seconds(self) -> float:
        frames = len(self.audio) / (2 * self.num_channels)
        return frames / self.sample_rate if self.sample_rate else 0.0


class BackchannelPool:
    """Holds the acknowledgements for one call, ready to play."""

    def __init__(
        self,
        phrases: Sequence[str] = BACKCHANNEL_PHRASES,
        *,
        rng: random.Random | None = None,
    ) -> None:
        too_long = [p for p in phrases if len(p) > MAX_PHRASE_CHARACTERS]
        if too_long:
            raise ValueError(
                f"these are too long to be backchannels: {too_long}. "
                f"The limit is {MAX_PHRASE_CHARACTERS} characters."
            )
        self._phrases = tuple(phrases)
        self._rng = rng or random.Random()
        self._clips: list[Backchannel] = []
        self._last_text: str | None = None

    @property
    def is_ready(self) -> bool:
        return bool(self._clips)

    @property
    def size(self) -> int:
        return len(self._clips)

    async def fill(self, tts: Any) -> int:
        """Synthesize every phrase through the call's own TTS service.

        Returns how many clips are available. A phrase that fails to
        synthesize is skipped rather than raised: a call with six
        acknowledgements is no worse than one with eight, and a call with
        none still works -- it simply sounds like it did before.
        """
        for index, phrase in enumerate(self._phrases):
            try:
                audio, rate, channels = await self._synthesize(tts, phrase, index)
            except Exception:  # noqa: BLE001 - a missing clip is not a failure
                logger.exception(f"Could not synthesize backchannel {phrase!r}")
                continue
            if not audio or rate <= 0:
                logger.warning(f"Backchannel {phrase!r} produced no audio; skipping")
                continue
            self._clips.append(
                Backchannel(
                    text=phrase,
                    audio=audio,
                    sample_rate=rate,
                    num_channels=channels,
                )
            )
        logger.info(
            f"Backchannel pool ready: {len(self._clips)} of "
            f"{len(self._phrases)} phrases"
        )
        return len(self._clips)

    @staticmethod
    async def _synthesize(
        tts: Any, phrase: str, index: int
    ) -> tuple[bytes, int, int]:
        chunks: list[bytes] = []
        rate = 0
        channels = 1
        async for frame in tts.run_tts(phrase, f"backchannel-{index}"):
            audio = getattr(frame, "audio", None)
            if not audio:
                continue
            chunks.append(audio)
            rate = getattr(frame, "sample_rate", rate) or rate
            channels = getattr(frame, "num_channels", channels) or channels
        return b"".join(chunks), rate, channels

    def take(self) -> Backchannel | None:
        """One acknowledgement, never the same one twice running.

        Repetition is what makes a backchannel sound mechanical. Hearing
        "mm-hm" after every answer is worse than hearing nothing, because it
        is the one part of the conversation a listener notices is a loop.
        """
        if not self._clips:
            return None
        choices = [c for c in self._clips if c.text != self._last_text]
        clip = self._rng.choice(choices or self._clips)
        self._last_text = clip.text
        return clip
