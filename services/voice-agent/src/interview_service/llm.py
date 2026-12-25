"""The brain's one model call, made to Sarvam.

`sarvam-105b-conversations` answers a structured turn in roughly a third of a
second. `sarvam-105b` is tried once if it fails. A live call cannot wait out a
rate limit, so nothing here sleeps for long.
"""

from __future__ import annotations

import json
import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed, wait
from typing import Any, Protocol, TypeVar

import httpx
from pydantic import BaseModel

logger = logging.getLogger(__name__)
ResultT = TypeVar("ResultT", bound=BaseModel)

URL = "https://api.sarvam.ai/v2/chat/completions"
MODELS = ("sarvam-105b-conversations", "sarvam-105b")
TIMEOUT_SECONDS = 8.0
HEDGE_AFTER_SECONDS = 1.3
_REQUESTS = ThreadPoolExecutor(max_workers=8, thread_name_prefix="sarvam")


class StructuredModel(Protocol):
    def generate(self, system: str, user: str, result_type: type[ResultT]) -> ResultT: ...


def inline_schema(result_type: type[BaseModel]) -> dict[str, Any]:
    """The JSON schema with every $ref expanded, as strict mode wants it."""
    schema = result_type.model_json_schema()
    definitions = schema.pop("$defs", {})

    def expand(node: Any) -> Any:
        if isinstance(node, list):
            return [expand(value) for value in node]
        if not isinstance(node, dict):
            return node
        if "$ref" in node:
            return expand(definitions[node["$ref"].rsplit("/", 1)[-1]])
        return {
            key: expand(value)
            for key, value in node.items()
            # "title" is pydantic's label, unless it is a field's own name.
            if not (key == "title" and isinstance(value, str))
        }

    return expand(schema)


class SarvamModel:
    def __init__(self, api_key: str | None = None, client: httpx.Client | None = None) -> None:
        key = api_key or os.getenv("SARVAM_API_KEY")
        if not key:
            raise RuntimeError("SARVAM_API_KEY is missing from services/voice-agent/.env")
        self._headers = {"api-subscription-key": key}
        self._client = client or httpx.Client(timeout=TIMEOUT_SECONDS)

    def generate(self, system: str, user: str, result_type: type[ResultT]) -> ResultT:
        schema = inline_schema(result_type)
        # The schema is also spelled out in the prompt. With response_format
        # alone, the model was measured opening an object and then emitting
        # nothing but blank lines until it ran out of tokens.
        system = f"{system}\n\nReply with JSON matching this schema:\n{json.dumps(schema)}"
        failure: Exception | None = None
        for model in MODELS:
            attempts = [_REQUESTS.submit(self._ask, model, system, user, schema, result_type)]
            # Most turns take under a second, but some take four, which on a
            # call sounds like a dropped line. A second copy usually wins.
            if not wait(attempts, timeout=HEDGE_AFTER_SECONDS).done:
                attempts.append(_REQUESTS.submit(self._ask, model, system, user, schema, result_type))
            for attempt in as_completed(attempts):
                try:
                    return attempt.result()
                except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as error:
                    failure = error
        raise RuntimeError("Sarvam could not process this answer") from failure

    def _ask(
        self, model: str, system: str, user: str, schema: dict[str, Any], result_type: type[ResultT]
    ) -> ResultT:
        started = time.monotonic()
        try:
            response = self._client.post(
                URL,
                headers=self._headers,
                json={
                    "model": model,
                    "temperature": 0,
                    "max_tokens": 2000,
                    "messages": [
                        {"role": "system", "content": system},
                        {"role": "user", "content": user},
                    ],
                    "response_format": {
                        "type": "json_schema",
                        "json_schema": {"name": result_type.__name__, "schema": schema, "strict": True},
                    },
                },
            )
            response.raise_for_status()
            result = result_type.model_validate_json(response.json()["choices"][0]["message"]["content"])
        except Exception as error:
            logger.warning("%s failed after %.2fs: %s", model, time.monotonic() - started, error)
            raise
        logger.info("%s answered in %.2fs", model, time.monotonic() - started)
        return result
