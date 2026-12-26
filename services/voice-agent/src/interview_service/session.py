"""The text-only interface the voice transport drives. Alfred's, minus storage.

`start` returns the first line to speak. `record_answer` consumes an answer and
returns its acknowledgement, and `next_utterance` returns the next question or
the closing line.
"""

from __future__ import annotations

from typing import Any, Iterable, Optional

from .agenda import Language
from .engine import EngineTurnDriver, EventSink, InterviewEngine
from .phrases import PHRASES


class InterviewSession:
    def __init__(self, engine: InterviewEngine, event_sink: Optional[EventSink] = None) -> None:
        self._engine = engine
        self._event_sink = event_sink
        self._driver: Optional[EngineTurnDriver] = None

    def start(self, language: Language = "hinglish", seed_items: Iterable[dict[str, Any]] = ()) -> str:
        if self._driver is not None:
            raise RuntimeError("InterviewSession.start() may only be called once")
        self._driver = self._engine.create_turn_driver(language, seed_items, self._event_sink)
        return f"{PHRASES[language].greeting} {self.next_utterance()}"

    def _require_driver(self) -> EngineTurnDriver:
        if self._driver is None:
            raise RuntimeError("Call InterviewSession.start() before using the session")
        return self._driver

    def record_answer(self, answer_text: str) -> Optional[str]:
        driver = self._require_driver()
        if driver.is_complete():
            raise RuntimeError("The interview is already complete")
        driver.submit_answer(answer_text)
        return driver.last_acknowledgement

    def next_utterance(self) -> str:
        driver = self._require_driver()
        question = driver.next_question()
        return question.text if question else PHRASES[driver.profile.language].closing

    def submit_answer(self, answer_text: str) -> str:
        self.record_answer(answer_text)
        return self.next_utterance()

    @property
    def pending_question_key(self) -> Optional[str]:
        question = self._driver.pending_question if self._driver else None
        return question.agenda_item.spec.key if question else None

    def note_question_delivery(self, heard: bool) -> bool:
        return self._driver.note_question_delivery(heard) if self._driver else False

    def append_to_last_answer(self, extra_text: str) -> bool:
        return self._require_driver().append_to_last_answer(extra_text)

    def reconsider(self) -> tuple[Optional[str], str]:
        """The reaction and next line, chosen again after an answer grew."""
        driver = self._require_driver()
        driver.reconsider()
        return driver.last_acknowledgement, self.next_utterance()

    def switch_language(self, language: Language) -> str:
        """Change language and return the open question, asked in the new one."""
        self._require_driver().switch_language(language)
        return self.next_utterance()

    def is_complete(self) -> bool:
        return self._driver is not None and self._driver.is_complete()

    def finalize(self) -> dict[str, Any]:
        driver = self._require_driver()
        if not driver.is_complete():
            raise RuntimeError("Cannot finalize before the interview is complete")
        return {"turns": driver.turns, "state": driver.profile.as_state()}
