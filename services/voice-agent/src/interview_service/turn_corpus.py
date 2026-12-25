"""Keep the audio the turn classifier actually scored, beside its verdict.

Why this module exists
----------------------
The commit threshold is the most consequential number in the voice pipeline --
too low and the participant is cut off mid-thought, too high and every turn
pays a silence timer -- and `benchmarks/smart_turn_hinglish.py` was written to
settle it from real clips. On 2026-12-04 that attempt failed, and the way it
failed is the reason this exists.

The 2026-12-03 interview cut a participant off twice: the classifier scored
0.7652 while they were mid-list ("I like Indian" -- then "South East Asian, I
like American South") and 0.7581 on a fragment. Those probabilities are in the
log. So the obvious move was to cut clips from the recorded microphone track at
those moments and sweep the threshold over them. Re-scored offline, the same
moments came back completely different:

    "Uh no", finished        live 0.0199   offline 0.9809
    "Hello", finished        live 0.1553   offline 0.9836
    "I like Indian", cut     live 0.7652   offline 0.9740
    "I like it spicy."       live 0.9885   offline 0.3298

The sweep then reported that no threshold separates the classes at all, which
was true of those clips and said nothing about the interview. A fixed eight
second window ending at the VAD stop is simply not what the analyzer is given:
it scores a VAD-delimited speech segment out of its own rolling buffer, and a
recording made downstream of the output transport cannot be cut back into that.

This is the third time in this service that a recorded artefact has failed to
support a conclusion about live behaviour -- after the "345 words per minute"
in c15ca4b and the phantom audio dropout in c2aeef1, both of which divided by a
duration that was not the duration of the speech. The pattern is the same every
time: a recording answers what was stored, never what was computed. So rather
than guess a threshold, store what was computed.

What it writes
--------------
One WAV per inference, holding exactly the array handed to the model, at the
rate it arrived in; plus a JSON Lines index with the probability, the band, the
thresholds in force and a monotonic timestamp. The filename carries the
probability so a directory listing is already a histogram.

Labelling stays manual and stays outside this module. Whether a turn had
actually finished is a judgement about what the participant went on to say,
which lives in the transcript, and a recorder that guessed at it would
manufacture exactly the kind of corpus that produced the failure above.
"""

from __future__ import annotations

import json
import os
import time
import wave
from pathlib import Path
from typing import Any

import numpy as np
from loguru import logger

INDEX_FILENAME = "turns.jsonl"


class TurnCorpusWriter:
    """Writes one clip and one index line per turn-classifier inference.

    Called from the model's worker thread, so every method swallows its own
    failures: a corpus is a diagnostic, and losing a clip must never cost a
    turn. The same contract as `ThresholdSmartTurnAnalyzer`'s `on_verdict`.
    """

    def __init__(self, directory: str | os.PathLike[str]) -> None:
        self._directory = Path(directory)
        self._index = self._directory / INDEX_FILENAME
        self._count = 0
        self._directory.mkdir(parents=True, exist_ok=True)
        logger.info(f"Recording turn-classifier inputs to {self._directory}")

    @property
    def count(self) -> int:
        """How many inferences have been stored."""
        return self._count

    def write(
        self,
        audio_array: np.ndarray,
        *,
        sample_rate: int,
        probability: float,
        band: str,
        complete_threshold: float,
        marginal_threshold: float,
    ) -> Path | None:
        """Store one inference. Returns the clip's path, or None if it failed."""
        try:
            index = self._count
            name = f"turn{index:03d}_p{probability:0.4f}.wav"
            path = self._directory / name
            self._write_wav(path, audio_array, sample_rate)
            entry: dict[str, Any] = {
                "clip": name,
                "index": index,
                "probability": probability,
                "band": band,
                "complete_threshold": complete_threshold,
                "marginal_threshold": marginal_threshold,
                "sample_rate": sample_rate,
                "samples": int(np.asarray(audio_array).size),
                "monotonic": time.monotonic(),
                # Deliberately absent: whether the turn had finished. That is
                # read off the transcript afterwards, by a person.
                "label": None,
            }
            with self._index.open("a", encoding="utf-8") as handle:
                handle.write(json.dumps(entry) + "\n")
            self._count += 1
            return path
        except Exception:  # noqa: BLE001 - a lost clip is not worth a turn
            logger.exception("Could not store a turn-classifier clip")
            return None

    @staticmethod
    def _write_wav(path: Path, audio_array: np.ndarray, sample_rate: int) -> None:
        """Write the array as 16-bit mono PCM, whatever it arrived as.

        The analyzer's buffer is int16 today. Float arrays are accepted and
        scaled rather than refused, because a corpus that silently stops being
        written when pipecat changes a dtype is worse than one that converts.
        """
        samples = np.asarray(audio_array).reshape(-1)
        if samples.dtype.kind == "f":
            peak = float(np.max(np.abs(samples))) if samples.size else 0.0
            # Already in [-1, 1] by convention; a larger peak means it is not,
            # so normalise by what is actually there instead of clipping it.
            scale = 32767.0 / peak if peak > 1.0 else 32767.0
            samples = (samples * scale).astype(np.int16)
        elif samples.dtype != np.int16:
            samples = samples.astype(np.int16)
        with wave.open(str(path), "wb") as handle:
            handle.setnchannels(1)
            handle.setsampwidth(2)
            handle.setframerate(int(sample_rate))
            handle.writeframes(samples.tobytes())
