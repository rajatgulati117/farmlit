"""A Sarvam recogniser that comes back after its websocket dies.

Why this module exists
----------------------
On 2026-11-29 a live interview went deaf 1 minute 45 seconds in and nobody
noticed, least of all Alfred. The socket closed with ``sent 1011 (internal
error) keepalive ping timeout; no close frame received``, and the shutdown line
read ``usage audio seconds: 105.660`` for a run that lasted 216 seconds: the
participant talked into a dead recogniser for nearly two further minutes.

The cause is upstream and is two separate omissions in one method. Pipecat's
``SarvamSTTService.run_stt`` ends with::

    except Exception as e:
        yield ErrorFrame(error=f"Error sending audio to Sarvam: {e}", exception=e)

There is no reconnect, so one closed socket is permanent; and the handler sits
inside the per-chunk send path, so it fires again for every 20 ms of audio that
follows. The live run produced 5,284 identical error frames at roughly fifty a
second, which scrolled the entire interview transcript out of the terminal
buffer and destroyed the only record of what had gone wrong. Both are reported
upstream (pipecat-ai/pipecat issues 3699 and 6001).

What this class changes, and what it leaves alone
-------------------------------------------------
The precedent is ``turn_detection.ThresholdSmartTurnAnalyzer``: subclass the
service, keep every line of its behaviour that works, and replace only the
decision that is wrong. Here that means ``run_stt`` is not reimplemented. It
delegates to the parent and watches what the parent yields, so the base64
encoding, the codec handling and the SDK call stay exactly where they were and
keep working if pipecat changes them.

Two things are added around that delegation:

1. **An episode, not a chunk, is the unit of failure.** The first error after a
   healthy send opens an episode and is passed downstream. Every later error
   from the same dead socket is swallowed, because it is the same fact arriving
   fifty times a second. The episode closes when a send succeeds again.

2. **One reconnect at a time, with a bounded budget.** The first error of an
   episode schedules a single reconnect task. Audio keeps arriving while it
   runs and must not schedule a second. Each attempt is a full
   ``_disconnect()`` / ``_connect()`` cycle, backing off exponentially to a
   cap, and after the budget is spent the recogniser declares itself
   unrecoverable once and stops trying.

3. **Only a successful send proves recovery.** A reopened socket does not.
   On 2026-12-03 an out-of-credit account accepted the websocket handshake
   and then rejected every audio frame with ``1003 (unsupported data) Rate
   limit exceeded``, which this class had been reading as a recovery: the
   attempt counter reset on each connect, so the budget of four never ran
   out, nothing was ever declared unrecoverable, and a 45-second run made
   220 reconnections at five a second. The failure episode is therefore
   closed in exactly one place -- the end of ``run_stt``, after a send that
   did not raise -- and a reconnect that produces a socket only moves the
   outage into probation, waiting for the next send to settle it either way.
   Silence during probation settles nothing and is not a failure, so the
   wait has no deadline of its own.

4. **The report travels towards whoever can act on it.** Pipecat's
   ``push_error_frame`` is hard-coded to push upstream, and the only processor
   that can end a deaf call -- ``VoiceInterviewProcessor`` -- sits *downstream*
   of this service. So every recogniser error ever raised has travelled away
   from the one thing counting them, and ``MAX_RECOGNISER_FAILURES`` has only
   ever been reached by the synthesizer, whose errors pass through the
   processor on their own way upstream. A traced run on 2026-12-03 showed it
   exactly: six ``RecogniserErrorFrame`` pushed upstream and none received,
   five TTS errors received and counted, and the call ending with "pipeline
   failed 3 times" while the recogniser's own failures went unmentioned. One
   copy per episode is therefore mirrored downstream, which is where the
   audience is.

That last declaration is a frame of its own, ``RecogniserUnrecoverableFrame``,
rather than a log line. A caller cannot infer it from the absence of errors:
once ``_connect`` fails, ``_socket_client`` is ``None``, so the parent's
``run_stt`` returns early and silently, and the recogniser's death is
indistinguishable from a participant who has stopped speaking. Something has to
say it out loud, and it has to travel downstream to the processor that can act
on it.
"""

from __future__ import annotations

import asyncio
import contextlib
from dataclasses import dataclass
from typing import Any, AsyncGenerator

from loguru import logger
from pipecat.frames.frames import CancelFrame, EndFrame, ErrorFrame, Frame
from pipecat.processors.frame_processor import FrameDirection
from pipecat.services.sarvam.stt import SarvamSTTService

# How many full disconnect/connect cycles are tried before the recogniser is
# declared lost. The count spans the whole outage -- every attempt made since
# audio last reached Sarvam -- and not one pass of the reconnect loop, which is
# what made it unreachable before. Four attempts over the backoff below spans
# roughly four seconds, which covers a provider blip or a brief network loss.
# Past that the honest thing is to tell the participant rather than to keep a
# dead call open: an interview that cannot hear is not worth continuing, and the
# 2026-11-29 run showed what the alternative sounds like.
DEFAULT_MAX_RECONNECT_ATTEMPTS = 4
# The first retry is quick because most drops are transient, then each wait
# doubles to the cap so a provider that is genuinely down is not hammered.
DEFAULT_INITIAL_BACKOFF_SECONDS = 0.5
DEFAULT_MAX_BACKOFF_SECONDS = 4.0

UNRECOVERABLE_ERROR_MESSAGE = (
    "The Sarvam recogniser could not be reconnected; "
    "no further speech can be heard on this call."
)


@dataclass
class RecogniserErrorFrame(ErrorFrame):
    """A send to the recogniser failed, once per failure episode.

    A distinct type because the processor counts these towards giving up on
    the call, and an ErrorFrame alone says nothing about where it came from.
    On 2026-11-29 a mute TTS -- "Credits exhausted" -- was counted as three
    recogniser failures, and Alfred hung up apologising that he could no
    longer hear, when hearing was the one thing still working.
    """


@dataclass
class RecogniserUnrecoverableFrame(ErrorFrame):
    """The recogniser is gone for good and no later frame will say so again.

    Emitted exactly once per service, downstream, after the reconnect budget is
    spent. It is a distinct type rather than an ``ErrorFrame`` with a special
    message because the processor's response to it is categorically different:
    an ordinary error is worth counting, this one ends the call.
    """


class ReconnectingSarvamSTTService(SarvamSTTService):
    """``SarvamSTTService`` that reconnects instead of failing silently forever.

    Everything about the recognition itself -- the model, the mode, the
    settings, the websocket protocol -- belongs to the parent and is untouched.
    """

    def __init__(
        self,
        *,
        max_reconnect_attempts: int = DEFAULT_MAX_RECONNECT_ATTEMPTS,
        initial_backoff_seconds: float = DEFAULT_INITIAL_BACKOFF_SECONDS,
        max_backoff_seconds: float = DEFAULT_MAX_BACKOFF_SECONDS,
        **kwargs: Any,
    ) -> None:
        """Initialise the service.

        Args:
            max_reconnect_attempts: Full disconnect/connect cycles tried before
                the recogniser declares itself unrecoverable. Must be positive.
            initial_backoff_seconds: Wait after the first failed attempt.
            max_backoff_seconds: Ceiling the doubling backoff stops at. Must
                not be below ``initial_backoff_seconds``.
            **kwargs: Passed through to ``SarvamSTTService`` unchanged.
        """
        if max_reconnect_attempts < 1:
            raise ValueError(
                f"max_reconnect_attempts must be at least 1, got {max_reconnect_attempts}"
            )
        if initial_backoff_seconds <= 0:
            raise ValueError(
                f"initial_backoff_seconds must be positive, got {initial_backoff_seconds}"
            )
        if max_backoff_seconds < initial_backoff_seconds:
            raise ValueError(
                "max_backoff_seconds must not be below initial_backoff_seconds "
                f"({initial_backoff_seconds}), got {max_backoff_seconds}"
            )
        super().__init__(**kwargs)
        self._max_reconnect_attempts = max_reconnect_attempts
        self._initial_backoff_seconds = initial_backoff_seconds
        self._max_backoff_seconds = max_backoff_seconds
        # True from the first error of an episode until a send succeeds again.
        # It is what makes one dead socket one report rather than thousands.
        self._failure_episode_open = False
        # One downstream report per episode, for the same reason only the
        # first error travels upstream: the rest are the same dead socket.
        self._mirrored_downstream = False
        self._consecutive_failures = 0
        self._reconnect_attempts = 0
        self._reconnect_task: asyncio.Task | None = None
        # Set by every failed send. It is how a reconnect that has reopened the
        # socket learns that audio still is not getting through, without
        # polling and without mistaking a silent participant for recovery.
        self._send_failed_again = asyncio.Event()
        self._healthy = True
        self._closing = False
        logger.debug(
            "ReconnectingSarvamSTTService: up to {} reconnect attempts, "
            "backoff {:.2f}s doubling to {:.2f}s".format(
                max_reconnect_attempts, initial_backoff_seconds, max_backoff_seconds
            )
        )

    @property
    def is_healthy(self) -> bool:
        """False once the reconnect budget has been spent without success."""
        return self._healthy

    @property
    def consecutive_failures(self) -> int:
        """Failure episodes since the last successful send. Zero when healthy."""
        return self._consecutive_failures

    @property
    def reconnect_attempts(self) -> int:
        """Attempts since audio last reached Sarvam, reset by a good send."""
        return self._reconnect_attempts

    @property
    def is_reconnecting(self) -> bool:
        """Whether a reconnect is in flight right now."""
        return self._reconnect_task is not None and not self._reconnect_task.done()

    async def run_stt(self, audio: bytes) -> AsyncGenerator[Frame | None, None]:
        """Delegate the send, and turn a storm of failures into one report.

        The parent yields an ``ErrorFrame`` and then ``None`` when the send
        fails, and ``None`` alone when it succeeds, so what the parent yields is
        enough to tell the two apart without reimplementing either path.
        """
        # Captured before delegating: the parent returns early and silently
        # when there is no socket, and that is not a successful send.
        had_socket = self._socket_client is not None
        saw_error = False

        async for frame in super().run_stt(audio):
            if isinstance(frame, ErrorFrame):
                saw_error = True
                first_of_episode = self._open_failure_episode(frame)
                # Every failure, not just the first: a reconnect parked in
                # probation is waiting for exactly this to tell it that the
                # socket it just opened is no better than the one it replaced.
                self._send_failed_again.set()
                self._ensure_reconnect_task()
                # Only the first error of an episode travels, and it travels
                # as a recogniser error so the processor can tell it from the
                # synthesizer's. The rest are the same socket failing again
                # 20 ms later. Pushed rather than yielded: a yielded
                # ErrorFrame reaches the parent's `push_error_frame`, which
                # sends it upstream only, and upstream is the wrong way.
                if first_of_episode:
                    await self.push_error_frame(
                        RecogniserErrorFrame(error=frame.error)
                    )
                continue
            yield frame

        if had_socket and not saw_error:
            self._close_failure_episode()

    async def push_error_frame(
        self, error: ErrorFrame, force_treat_as_permanent: bool = False
    ) -> None:
        """Report upstream as the parent does, then downstream as well.

        Every error this service raises funnels through here: the ones
        ``run_stt`` yields, and the ones pipecat raises when ``process_frame``
        itself fails -- which on an exhausted account is the larger share, and
        which the ``run_stt`` wrapper never sees. Mirroring here catches both
        without reimplementing either.

        The mirrored frame is a new object. Sending one frame in two
        directions through a pipeline that may mutate it in either is a bug
        waiting for a quiet afternoon.
        """
        await super().push_error_frame(error, force_treat_as_permanent)
        if self._closing or not self._healthy:
            return
        # A failure that reached pipecat's own handler rather than `run_stt`
        # has not opened an episode yet, and it is still this socket failing:
        # open one, so that it is deduplicated and reconnected from like any
        # other rather than arriving unbounded and unanswered.
        if not self._failure_episode_open:
            self._open_failure_episode(error)
            self._ensure_reconnect_task()
        if self._mirrored_downstream:
            return
        self._mirrored_downstream = True
        try:
            await self.push_frame(
                RecogniserErrorFrame(error=error.error), FrameDirection.DOWNSTREAM
            )
        except Exception:  # noqa: BLE001 - the pipeline may be tearing down
            logger.exception(
                "Sarvam recogniser: failed to report a failure downstream"
            )

    async def stop(self, frame: EndFrame) -> None:
        """Stop the service, abandoning any reconnect in flight."""
        self._closing = True
        await self._cancel_reconnect_task()
        await super().stop(frame)

    async def cancel(self, frame: CancelFrame) -> None:
        """Cancel the service, abandoning any reconnect in flight."""
        self._closing = True
        await self._cancel_reconnect_task()
        await super().cancel(frame)

    def _open_failure_episode(self, frame: ErrorFrame) -> bool:
        """Record a send failure. True when it is the first one of an episode."""
        if self._failure_episode_open:
            return False
        self._failure_episode_open = True
        self._mirrored_downstream = False
        self._consecutive_failures += 1
        logger.warning(
            "Sarvam recogniser send failed ({} consecutive): {}".format(
                self._consecutive_failures, frame.error
            )
        )
        return True

    def _close_failure_episode(self) -> None:
        """Record that audio is reaching Sarvam again."""
        if not self._failure_episode_open and self._consecutive_failures == 0:
            return
        logger.info("Sarvam recogniser is sending again; failure episode closed")
        self._failure_episode_open = False
        self._mirrored_downstream = False
        self._consecutive_failures = 0
        self._reconnect_attempts = 0
        self._healthy = True
        # Wake any reconnect still in probation so it sees a closed episode
        # and retires, rather than tearing down a socket that now works.
        self._send_failed_again.set()

    def _ensure_reconnect_task(self) -> None:
        """Start a reconnect unless one is already running.

        Audio arrives every 20 ms and every chunk of it fails against a dead
        socket, so without this guard the first second of a failure would
        schedule fifty competing reconnects.
        """
        if self._closing or not self._healthy:
            return
        if self.is_reconnecting:
            return
        self._reconnect_task = asyncio.create_task(self._reconnect())

    async def _reconnect(self) -> None:
        """Rebuild the connection until a send proves it, or the budget ends.

        One task spans the whole outage. It ends in exactly three ways: the
        episode closes because a send succeeded, the attempt budget runs out,
        or the service is shutting down. It does not end on a reopened socket,
        because a socket that is open and refusing audio is the 2026-12-03
        failure, and treating that as success is what made the budget
        unreachable.
        """
        backoff = self._initial_backoff_seconds
        while not self._closing:
            if not self._failure_episode_open:
                # A send got through while this task was working. Nothing to
                # recover, and the socket in hand is the one that managed it.
                return
            if self._reconnect_attempts >= self._max_reconnect_attempts:
                break

            self._reconnect_attempts += 1
            logger.warning(
                "Sarvam recogniser: reconnect attempt {} of {}".format(
                    self._reconnect_attempts, self._max_reconnect_attempts
                )
            )
            try:
                await self._disconnect()
                await self._connect()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 - a failed attempt is not fatal
                # `_connect` already swallows and reports its own failures, so
                # reaching here means something below it broke. Either way the
                # test is whether a socket exists afterwards, not what was
                # raised on the way.
                logger.exception("Sarvam recogniser: reconnect attempt raised")

            if self._socket_client is None:
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, self._max_backoff_seconds)
                continue

            # Probation. The socket is back; whether Sarvam will accept audio
            # over it is a separate question that only a send can answer, so
            # wait for one to fail rather than declaring victory here. No
            # timeout: a participant who has stopped talking produces no sends,
            # and that is silence, not a failure to recover from.
            logger.info(
                "Sarvam recogniser: socket reopened on attempt {}; "
                "waiting for a send to show whether audio is getting "
                "through".format(self._reconnect_attempts)
            )
            self._send_failed_again.clear()
            await self._send_failed_again.wait()
            backoff = min(backoff * 2, self._max_backoff_seconds)

        if self._closing:
            return
        await self._declare_unrecoverable()

    async def _declare_unrecoverable(self) -> None:
        """Say once, downstream, that no further speech can be heard."""
        self._healthy = False
        logger.error(
            "Sarvam recogniser is unrecoverable after {} attempts; "
            "the call can no longer hear anything".format(self._max_reconnect_attempts)
        )
        try:
            await self.push_frame(
                RecogniserUnrecoverableFrame(error=UNRECOVERABLE_ERROR_MESSAGE),
                FrameDirection.DOWNSTREAM,
            )
        except Exception:  # noqa: BLE001 - the pipeline may already be tearing down
            logger.exception(
                "Sarvam recogniser: failed to report that it is unrecoverable"
            )

    async def _cancel_reconnect_task(self) -> None:
        task = self._reconnect_task
        self._reconnect_task = None
        if task is None or task.done():
            return
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task
