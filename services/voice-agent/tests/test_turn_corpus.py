"""Keeping the audio the turn classifier scored, so a threshold can be measured.

The 2026-12-04 attempt to tune the commit threshold from the recorded
microphone track failed, and these tests exist because of how. Clips cut from
the recording at the moments the log named re-scored completely differently --
"Uh no" went from 0.0199 live to 0.9809 offline -- because a fixed window
ending at the VAD stop is not what the analyzer is handed. The sweep then
reported that no threshold separates the classes, which was true of those clips
and said nothing about the interview.

So the array itself is stored, at the moment it is scored. Nothing here labels
anything: whether a turn had finished is a judgement about what the participant
said next, and a recorder that guessed would rebuild the same broken corpus.
"""

import json

import numpy as np
import pytest

from interview_service.turn_corpus import INDEX_FILENAME, TurnCorpusWriter


def write_one(writer, *, probability=0.7652, samples=1600, dtype=np.int16):
    return writer.write(
        np.zeros(samples, dtype=dtype),
        sample_rate=16000,
        probability=probability,
        band="confident",
        complete_threshold=0.5,
        marginal_threshold=0.5,
    )


class TestOneClipPerDecision:
    def test_the_clip_is_written(self, tmp_path):
        writer = TurnCorpusWriter(tmp_path)

        path = write_one(writer)

        assert path is not None and path.exists()
        assert writer.count == 1

    def test_the_probability_is_in_the_filename(self, tmp_path):
        """So that listing the directory is already a histogram."""
        writer = TurnCorpusWriter(tmp_path)

        path = write_one(writer, probability=0.7652)

        assert "p0.7652" in path.name

    def test_every_decision_gets_its_own_clip(self, tmp_path):
        writer = TurnCorpusWriter(tmp_path)

        for index in range(3):
            write_one(writer, probability=0.1 * index)

        clips = sorted(p.name for p in tmp_path.glob("turn*.wav"))
        assert len(clips) == 3
        assert len(set(clips)) == 3, "clips overwrote each other"

    def test_the_audio_survives_the_round_trip(self, tmp_path):
        """A corpus of silence would have measured as well as the last one."""
        import wave

        writer = TurnCorpusWriter(tmp_path)
        wave_in = (np.arange(800, dtype=np.int16) % 1000) - 500

        path = writer.write(
            wave_in,
            sample_rate=16000,
            probability=0.5,
            band="confident",
            complete_threshold=0.5,
            marginal_threshold=0.5,
        )

        with wave.open(str(path)) as handle:
            out = np.frombuffer(handle.readframes(handle.getnframes()), dtype=np.int16)
            assert handle.getframerate() == 16000
            assert handle.getnchannels() == 1
        assert np.array_equal(out, wave_in)


class TestTheIndexSaysWhatTheModelSaw:
    def test_it_records_the_probability_and_thresholds(self, tmp_path):
        writer = TurnCorpusWriter(tmp_path)
        write_one(writer, probability=0.7652)

        entry = json.loads((tmp_path / INDEX_FILENAME).read_text().strip())

        assert entry["probability"] == pytest.approx(0.7652)
        assert entry["complete_threshold"] == 0.5
        assert entry["band"] == "confident"
        assert entry["sample_rate"] == 16000

    def test_the_label_is_left_empty(self, tmp_path):
        """Ground truth is read off the transcript, by a person, afterwards."""
        writer = TurnCorpusWriter(tmp_path)
        write_one(writer)

        entry = json.loads((tmp_path / INDEX_FILENAME).read_text().strip())

        assert entry["label"] is None

    def test_one_line_per_decision(self, tmp_path):
        writer = TurnCorpusWriter(tmp_path)
        for _ in range(4):
            write_one(writer)

        lines = (tmp_path / INDEX_FILENAME).read_text().strip().split("\n")
        assert len(lines) == 4
        assert [json.loads(line)["index"] for line in lines] == [0, 1, 2, 3]


class TestLosingAClipNeverCostsATurn:
    def test_a_float_array_is_converted_rather_than_refused(self, tmp_path):
        """pipecat hands int16 today; a dtype change must not stop the corpus."""
        writer = TurnCorpusWriter(tmp_path)

        path = write_one(writer, dtype=np.float32)

        assert path is not None and path.exists()

    def test_an_unwritable_directory_does_not_raise(self, tmp_path, monkeypatch):
        writer = TurnCorpusWriter(tmp_path)

        def explode(*_args, **_kwargs):
            raise OSError("disk full")

        monkeypatch.setattr(TurnCorpusWriter, "_write_wav", staticmethod(explode))

        assert write_one(writer) is None
        assert writer.count == 0, "counted a clip it did not write"


class TestTheAnalyzerFeedsIt:
    """The wiring, without loading the ONNX model.

    Our code is the threshold comparison and this hand-off; the model and its
    feature pipeline are pipecat's. Stubbing the superclass call keeps the
    weights off disk and keeps the test about the one decision we own.
    """

    @staticmethod
    def _analyzer(monkeypatch, corpus, probability=0.7652, **thresholds):
        from pipecat.audio.turn.smart_turn.local_smart_turn_v3 import (
            LocalSmartTurnAnalyzerV3,
        )

        from interview_service.turn_detection import ThresholdSmartTurnAnalyzer

        monkeypatch.setattr(
            LocalSmartTurnAnalyzerV3,
            "__init__",
            lambda self, **_kwargs: None,
        )
        monkeypatch.setattr(
            LocalSmartTurnAnalyzerV3,
            "_predict_endpoint",
            lambda self, audio: {"probability": probability, "prediction": 0},
        )
        analyzer = ThresholdSmartTurnAnalyzer(corpus=corpus, **thresholds)
        # Set by the real superclass from the transport's rate.
        analyzer._sample_rate = 16000
        return analyzer

    def test_scoring_a_turn_stores_what_was_scored(self, tmp_path, monkeypatch):
        writer = TurnCorpusWriter(tmp_path)
        analyzer = self._analyzer(monkeypatch, writer)

        analyzer._predict_endpoint(np.zeros(1600, dtype=np.int16))

        assert writer.count == 1
        entry = json.loads((tmp_path / INDEX_FILENAME).read_text().strip())
        assert entry["probability"] == pytest.approx(0.7652)
        assert entry["sample_rate"] == 16000

    def test_the_stored_band_is_the_one_that_was_acted_on(self, tmp_path, monkeypatch):
        """A clip whose band disagreed with the decision would mislead the sweep."""
        writer = TurnCorpusWriter(tmp_path)
        analyzer = self._analyzer(
            monkeypatch, writer, complete_threshold=0.8, marginal_threshold=0.5
        )

        result = analyzer._predict_endpoint(np.zeros(1600, dtype=np.int16))

        entry = json.loads((tmp_path / INDEX_FILENAME).read_text().strip())
        assert entry["band"] == result["band"]
        assert entry["complete_threshold"] == 0.8
        # 0.7652 is the live false cut. Under a 0.8 commit line it is held.
        assert result["prediction"] == 0

    def test_a_clip_is_stored_even_when_the_observer_raises(
        self, tmp_path, monkeypatch
    ):
        """The corpus is the record; an observer is a convenience."""

        def explode(_verdict):
            raise RuntimeError("diagnostics printer broke")

        writer = TurnCorpusWriter(tmp_path)
        analyzer = self._analyzer(monkeypatch, writer, on_verdict=explode)

        analyzer._predict_endpoint(np.zeros(1600, dtype=np.int16))

        assert writer.count == 1

    def test_no_corpus_means_no_files(self, tmp_path, monkeypatch):
        analyzer = self._analyzer(monkeypatch, None)

        analyzer._predict_endpoint(np.zeros(1600, dtype=np.int16))

        assert list(tmp_path.iterdir()) == []
