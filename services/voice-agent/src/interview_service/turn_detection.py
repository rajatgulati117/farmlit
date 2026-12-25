"""Turn detection for the voice interview: a threshold-configurable Smart Turn.

Pipecat's ``LocalSmartTurnAnalyzerV3`` runs a small Whisper-encoder classifier
over the last eight seconds of audio and reports a probability that the speaker
has finished their turn.  It then hard-codes the decision at ``probability >
0.5`` inside ``_predict_endpoint``, which is the one number we most need to
move: the model was trained on general conversational speech, while this
interview is Indian-English/Hindi code-mix in which a thinking pause
("I'm vegetarian... but my wife eats chicken") is both common and expensive to
cut off.  Where that operating point should sit is a measured question, not a
default -- ``benchmarks/smart_turn_hinglish.py`` sweeps it.

Two thresholds, not one.  The turn boundary carries more than a yes/no: a
probability just under the commit line means "probably done, but not done
enough to speak over".  This analyzer therefore grades every verdict into three
bands and reports them, while still returning the binary answer Pipecat's
pipeline requires:

    probability >= complete_threshold   CONFIDENT   -> end the turn now
    marginal_threshold <= p < complete  MARGINAL    -> stay INCOMPLETE, which
                                                       leaves the base class's
                                                       ``stop_secs`` silence
                                                       timer to end the turn
    probability <  marginal_threshold   INCOMPLETE  -> keep listening

Only ``CONFIDENT`` ends the turn early, so the risky direction (speaking over a
participant who was mid-thought) is never taken on a marginal score.  The band
is recorded so a later stage can act on it -- a marginal turn is exactly the
case where a pre-rendered acknowledgement is safe but substance is not.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Any, Callable

import numpy as np
from loguru import logger
from pipecat.audio.turn.smart_turn.local_smart_turn_v3 import LocalSmartTurnAnalyzerV3

from .turn_corpus import TurnCorpusWriter

# Pipecat's own operating point, and the default here. Raising it to 0.85 was
# tried live on 2026-12-24 and reverted the same day: see
# SMART_TURN_COMPLETE_THRESHOLD in voice.py, which is the value the pipeline
# actually reads, for what it measured.
DEFAULT_COMPLETE_THRESHOLD = 0.5
# Equal to the commit threshold means the marginal band is empty, i.e. the
# graded behaviour is off until a measurement justifies a width for it. The
# band's real use is not waiting longer but starting to generate early; see
# the speculation note in voice.py.
DEFAULT_MARGINAL_THRESHOLD = 0.5


class TurnBand(str, Enum):
    """How decisively the model thinks the turn ended."""

    INCOMPLETE = "incomplete"
    MARGINAL = "marginal"
    CONFIDENT = "confident"


@dataclass(frozen=True)
class TurnVerdict:
    """One classifier decision, with the thresholds it was judged against."""

    probability: float
    band: TurnBand
    complete_threshold: float
    marginal_threshold: float

    @property
    def is_complete(self) -> bool:
        """Whether this verdict ends the turn early."""
        return self.band is TurnBand.CONFIDENT


def classify(
    probability: float,
    *,
    complete_threshold: float = DEFAULT_COMPLETE_THRESHOLD,
    marginal_threshold: float = DEFAULT_MARGINAL_THRESHOLD,
) -> TurnVerdict:
    """Grade a raw model probability into a band.

    Separate from the analyzer so the benchmark can sweep thresholds over
    probabilities it has already computed, scoring every candidate operating
    point from a single pass of model inference.
    """
    if probability >= complete_threshold:
        band = TurnBand.CONFIDENT
    elif probability >= marginal_threshold:
        band = TurnBand.MARGINAL
    else:
        band = TurnBand.INCOMPLETE
    return TurnVerdict(
        probability=probability,
        band=band,
        complete_threshold=complete_threshold,
        marginal_threshold=marginal_threshold,
    )


class ThresholdSmartTurnAnalyzer(LocalSmartTurnAnalyzerV3):
    """Local Smart Turn v3 with the decision threshold under our control.

    The model, its bundled ONNX weights and all of the audio buffering are
    Pipecat's, unchanged.  Only the final comparison is ours.
    """

    def __init__(
        self,
        *,
        complete_threshold: float = DEFAULT_COMPLETE_THRESHOLD,
        marginal_threshold: float = DEFAULT_MARGINAL_THRESHOLD,
        on_verdict: Callable[[TurnVerdict], None] | None = None,
        corpus: TurnCorpusWriter | None = None,
        **kwargs: Any,
    ) -> None:
        """Initialise the analyzer.

        Args:
            complete_threshold: Probability at or above which the turn ends
                early.  Lower is quicker and riskier; higher waits for the
                silence timer more often.
            marginal_threshold: Lower edge of the band that is treated as
                "probably finished but not safe to speak over".  Must not
                exceed ``complete_threshold``; equal to it means no band.
            on_verdict: Optional observer called once per inference.  It runs
                on the model's own worker thread, not the event loop, so it
                must be cheap and must not touch pipeline state directly; an
                exception from it is logged and swallowed rather than being
                allowed to fail the turn.
            corpus: Optional recorder for the audio each inference scored.
                Off by default: it writes a WAV per turn.  It exists because
                the probabilities in a log cannot be reproduced from a
                recording of the microphone -- see `turn_corpus` for the
                attempt that proved it -- so tuning the thresholds needs the
                analyzer's own input kept at the moment it is scored.
            **kwargs: Passed through to ``LocalSmartTurnAnalyzerV3`` (notably
                ``params`` and ``smart_turn_model_path``).
        """
        if not 0.0 < complete_threshold < 1.0:
            raise ValueError(
                f"complete_threshold must be between 0 and 1, got {complete_threshold}"
            )
        if not 0.0 < marginal_threshold <= complete_threshold:
            raise ValueError(
                "marginal_threshold must be between 0 and complete_threshold "
                f"({complete_threshold}), got {marginal_threshold}"
            )
        super().__init__(**kwargs)
        self._complete_threshold = complete_threshold
        self._marginal_threshold = marginal_threshold
        self._on_verdict = on_verdict
        self._corpus = corpus
        self._last_verdict: TurnVerdict | None = None
        logger.debug(
            "ThresholdSmartTurnAnalyzer: complete>={:.2f}, marginal>={:.2f}".format(
                complete_threshold, marginal_threshold
            )
        )

    @property
    def complete_threshold(self) -> float:
        """The probability at or above which a turn is ended early."""
        return self._complete_threshold

    @property
    def marginal_threshold(self) -> float:
        """The lower edge of the marginal band."""
        return self._marginal_threshold

    @property
    def last_verdict(self) -> TurnVerdict | None:
        """The most recent graded verdict, or None before the first inference."""
        return self._last_verdict

    def _predict_endpoint(self, audio_array: np.ndarray) -> dict[str, Any]:
        """Run the bundled model, then apply our thresholds to its probability.

        The superclass computes the features, runs ONNX inference and derives
        ``prediction`` at its own fixed 0.5.  We keep its probability and
        replace only that comparison, so there is one inference per turn and no
        copy of its feature pipeline here.
        """
        result = super()._predict_endpoint(audio_array)
        probability = float(result["probability"])
        verdict = classify(
            probability,
            complete_threshold=self._complete_threshold,
            marginal_threshold=self._marginal_threshold,
        )
        self._last_verdict = verdict
        result["prediction"] = 1 if verdict.is_complete else 0
        result["band"] = verdict.band.value
        if self._corpus is not None:
            # Before the observer, so a clip exists even for an inference whose
            # observer raises. The writer swallows its own failures.
            self._corpus.write(
                audio_array,
                sample_rate=int(getattr(self, "_sample_rate", 0) or 16000),
                probability=probability,
                band=verdict.band.value,
                complete_threshold=self._complete_threshold,
                marginal_threshold=self._marginal_threshold,
            )
        if self._on_verdict is not None:
            try:
                self._on_verdict(verdict)
            except Exception:  # pragma: no cover - observer must never break a turn
                logger.exception("on_verdict observer raised; ignoring")
        return result
