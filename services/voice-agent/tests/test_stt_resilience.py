"""The recogniser's behaviour when its socket dies, without a socket.

The 2026-11-29 failure needed three things to be true at once: the send had to
fail, nothing had to reconnect, and the failure had to repeat fifty times a
second until the record of the interview was gone. Each is asserted here
separately, driven through the real `run_stt` with the parent's SDK client
replaced by one that fails on demand.

The 2026-12-03 failure was the fix for that one, read too generously: a socket
that opened and then refused every frame counted as a recovery, so the budget
reset forever. `TestAnOpenSocketIsNotProofOfRecovery` is that run, and the
`consecutive_failures` assertions in `TestOneReconnectAtATime` are the
distinction it turns on -- a reopened socket and a successful send are not the
same event, and only the second one means anything.
"""

import asyncio

import pytest
from pipecat.frames.frames import ErrorFrame
from pipecat.processors.frame_processor import FrameDirection

from interview_service.stt_resilience import (
    UNRECOVERABLE_ERROR_MESSAGE,
    RecogniserErrorFrame,
    RecogniserUnrecoverableFrame,
    ReconnectingSarvamSTTService,
)


class FakeSocket:
    """Stands in for the Sarvam SDK's websocket client.

    `transcribe` is the one call `run_stt` makes, so making it raise is exactly
    the failure the live run hit.
    """

    def __init__(self, *, failing: bool = False) -> None:
        self.failing = failing
        self.sends = 0

    async def transcribe(self, **_kwargs) -> None:
        self.sends += 1
        if self.failing:
            raise ConnectionError(
                "sent 1011 (internal error) keepalive ping timeout; "
                "no close frame received"
            )


def make_service(**kwargs) -> ReconnectingSarvamSTTService:
    """A real service with no network: nothing here opens a connection."""
    service = ReconnectingSarvamSTTService(
        api_key="offline-test-key",
        initial_backoff_seconds=0.001,
        max_backoff_seconds=0.002,
        **kwargs,
    )
    service._socket_client = FakeSocket(failing=True)
    return service


async def send_one_chunk(service) -> list:
    """Push 20ms of audio through and collect whatever comes back."""
    return [frame async for frame in service.run_stt(b"\x00" * 640)]


def tap(service):
    """Capture what the service pushes, and in which direction.

    The frames that matter are the pushed ones, not the ones `run_stt`
    yields. Asserting on the generator's output is what let the delivery bug
    live: every one of these tests passed while the processor downstream
    received nothing at all.
    """

    async def push(frame, direction=None):
        push.frames.append((frame, direction))

    push.frames = []
    service.push_frame = push
    return push


def reported_downstream(pushed) -> list:
    """Recogniser errors sent the way the interview processor can hear them.

    `RecogniserErrorFrame` specifically, not any `ErrorFrame`: the giving-up
    declaration is also an error frame travelling downstream, and it is a
    second report on purpose rather than a duplicate of the first.
    """
    return [
        frame
        for frame, direction in pushed.frames
        if isinstance(frame, RecogniserErrorFrame)
        and direction is FrameDirection.DOWNSTREAM
    ]


def errors(frames) -> list:
    return [frame for frame in frames if isinstance(frame, ErrorFrame)]


class TestOneDeadSocketIsOneReport:
    @pytest.mark.asyncio
    async def test_the_first_failure_is_reported(self):
        service = make_service()
        service._ensure_reconnect_task = lambda: None
        pushed = tap(service)

        await send_one_chunk(service)

        assert len(reported_downstream(pushed)) == 1
        assert service.consecutive_failures == 1

    @pytest.mark.asyncio
    async def test_the_same_socket_failing_again_is_not(self):
        """The whole fix for the 5,284 error frames, in one assertion."""
        service = make_service()
        service._ensure_reconnect_task = lambda: None
        pushed = tap(service)

        for _ in range(50):
            await send_one_chunk(service)

        assert len(reported_downstream(pushed)) == 1
        assert service.consecutive_failures == 1

    @pytest.mark.asyncio
    async def test_a_second_episode_is_reported_again(self):
        service = make_service()
        service._ensure_reconnect_task = lambda: None
        pushed = tap(service)

        await send_one_chunk(service)
        service._socket_client.failing = False
        await send_one_chunk(service)
        service._socket_client.failing = True

        before = len(reported_downstream(pushed))
        await send_one_chunk(service)

        assert len(reported_downstream(pushed)) - before == 1
        assert service.consecutive_failures == 1

    @pytest.mark.asyncio
    async def test_a_successful_send_closes_the_episode(self):
        service = make_service()
        service._ensure_reconnect_task = lambda: None
        await send_one_chunk(service)

        service._socket_client.failing = False
        assert errors(await send_one_chunk(service)) == []
        assert service.consecutive_failures == 0
        assert service.is_healthy


class TestOneReconnectAtATime:
    @pytest.mark.asyncio
    async def test_fifty_failed_chunks_schedule_one_reconnect(self):
        """Audio arrives every 20ms; each chunk must not start its own attempt."""
        service = make_service()
        attempts = 0

        async def reconnect_once():
            nonlocal attempts
            attempts += 1
            await asyncio.sleep(0.05)

        service._reconnect = reconnect_once

        for _ in range(50):
            await send_one_chunk(service)
            # A real pipeline yields between chunks, which is what gives a
            # scheduled reconnect the chance to start. Without this the test
            # would pass for the wrong reason: no task would have run at all.
            await asyncio.sleep(0)

        assert attempts == 1
        assert service.is_reconnecting
        await service._cancel_reconnect_task()

    @pytest.mark.asyncio
    async def test_a_recovered_socket_resumes_transcription(self):
        service = make_service()
        healthy = FakeSocket(failing=False)

        async def disconnect():
            service._socket_client = None

        async def connect():
            service._socket_client = healthy

        service._disconnect = disconnect
        service._connect = connect

        await send_one_chunk(service)
        await asyncio.sleep(0.05)

        # The socket is back, and that is all that is known. The episode is
        # still open because nothing has yet been sent over it, which is the
        # whole of the 2026-12-03 fix: reopening is not recovering.
        assert service.is_healthy
        assert service.consecutive_failures == 1

        # The send is what settles it.
        assert errors(await send_one_chunk(service)) == []
        assert healthy.sends == 1
        assert service.consecutive_failures == 0

        # And the reconnect task retires rather than tearing down a socket
        # that now works.
        await asyncio.sleep(0.01)
        assert not service.is_reconnecting


class TestAnOpenSocketIsNotProofOfRecovery:
    """The 2026-12-03 failure: credits exhausted, handshake fine, audio refused.

    Sarvam accepted the websocket and rejected every frame on it with
    `1003 (unsupported data) Rate limit exceeded`. Each reconnect therefore
    "succeeded" and reset the budget, so a 45-second run reconnected 220 times
    and never once reached the end of its four attempts.
    """

    @pytest.mark.asyncio
    async def test_a_socket_that_refuses_audio_exhausts_the_budget(self):
        service = make_service(max_reconnect_attempts=4)
        connects = 0

        async def disconnect():
            service._socket_client = None

        async def connect():
            """What Sarvam did: hand back a socket that will refuse everything."""
            nonlocal connects
            connects += 1
            service._socket_client = FakeSocket(failing=True)

        service._disconnect = disconnect
        service._connect = connect
        service.push_frame = _collect(service)

        # Audio keeps arriving every 20ms throughout, as it does on a live call.
        for _ in range(60):
            await send_one_chunk(service)
            await asyncio.sleep(0.001)

        assert connects == 4, "the budget must bound reconnects, not reset on them"
        assert not service.is_healthy

    @pytest.mark.asyncio
    async def test_it_gives_up_once_and_says_so(self):
        service = make_service(max_reconnect_attempts=2)

        async def disconnect():
            service._socket_client = None

        async def connect():
            service._socket_client = FakeSocket(failing=True)

        service._disconnect = disconnect
        service._connect = connect
        pushed = _collect(service)
        service.push_frame = pushed

        for _ in range(40):
            await send_one_chunk(service)
            await asyncio.sleep(0.001)

        final = [
            frame
            for frame, _d in pushed.frames
            if isinstance(frame, RecogniserUnrecoverableFrame)
        ]
        assert len(final) == 1

    @pytest.mark.asyncio
    async def test_the_storm_is_still_one_report(self):
        """220 reconnections produced 220 error frames. One outage, one frame."""
        service = make_service(max_reconnect_attempts=3)

        async def disconnect():
            service._socket_client = None

        async def connect():
            service._socket_client = FakeSocket(failing=True)

        service._disconnect = disconnect
        service._connect = connect
        service.push_frame = _collect(service)

        pushed = tap(service)
        for _ in range(60):
            await send_one_chunk(service)
            await asyncio.sleep(0.001)

        assert len(reported_downstream(pushed)) == 1

    @pytest.mark.asyncio
    async def test_silence_during_probation_is_not_a_failure(self):
        """A participant who stops talking must not be read as a dead line."""
        service = make_service(max_reconnect_attempts=4)
        healthy = FakeSocket(failing=False)

        async def disconnect():
            service._socket_client = None

        async def connect():
            service._socket_client = healthy

        service._disconnect = disconnect
        service._connect = connect
        service.push_frame = _collect(service)

        await send_one_chunk(service)
        # The socket reopens and then nobody says anything for a while. No
        # sends means no evidence either way, and waiting is the only honest
        # thing to do with no evidence.
        await asyncio.sleep(0.1)

        assert service.is_healthy
        assert service.reconnect_attempts == 1
        assert service.is_reconnecting

        # When speech does resume, it is heard.
        assert errors(await send_one_chunk(service)) == []
        assert service.consecutive_failures == 0
        await service._cancel_reconnect_task()


class TestTheReportReachesTheInterview:
    """The 2026-12-03 tracing: right handler, wrong direction.

    `VoiceInterviewProcessor` sits downstream of this service and counts
    recogniser errors towards ending a deaf call. Pipecat's
    `push_error_frame` pushes upstream and only upstream, so for as long as
    the error was yielded from `run_stt` the processor received none of them:
    six pushed, none received, and the call eventually ended blaming the
    synthesizer. The direction is the assertion.
    """

    @pytest.mark.asyncio
    async def test_a_send_failure_is_reported_downstream(self):
        service = make_service()
        service._ensure_reconnect_task = lambda: None
        pushed = tap(service)

        await send_one_chunk(service)

        downstream = reported_downstream(pushed)
        assert len(downstream) == 1
        assert isinstance(downstream[0], RecogniserErrorFrame)

    @pytest.mark.asyncio
    async def test_it_is_still_reported_upstream_as_well(self):
        """Pipecat's own bookkeeping reads the upstream copy; keep sending it."""
        service = make_service()
        service._ensure_reconnect_task = lambda: None
        pushed = tap(service)

        await send_one_chunk(service)

        upstream = [
            frame
            for frame, direction in pushed.frames
            if isinstance(frame, ErrorFrame)
            and direction is FrameDirection.UPSTREAM
        ]
        assert len(upstream) == 1

    @pytest.mark.asyncio
    async def test_the_two_copies_are_not_the_same_object(self):
        """One frame travelling both ways is a mutation bug in waiting."""
        service = make_service()
        service._ensure_reconnect_task = lambda: None
        pushed = tap(service)

        await send_one_chunk(service)

        sent = [f for f, _d in pushed.frames if isinstance(f, ErrorFrame)]
        assert len(sent) == 2
        assert sent[0] is not sent[1]

    @pytest.mark.asyncio
    async def test_a_failure_pipecat_raises_itself_is_reported_too(self):
        """The larger share on an exhausted account never passes `run_stt`.

        When `process_frame` raises, pipecat calls `push_error_frame` directly
        with a plain `ErrorFrame`. A traced run saw seventeen of those against
        six from the send path, and the `run_stt` wrapper sees none of them.
        """
        service = make_service()
        service._ensure_reconnect_task = lambda: None
        pushed = tap(service)

        await service.push_error_frame(
            ErrorFrame(error="Error processing frame: 1003 Credits exhausted")
        )

        downstream = reported_downstream(pushed)
        assert len(downstream) == 1
        assert isinstance(downstream[0], RecogniserErrorFrame)
        assert service.consecutive_failures == 1


class TestTheReconnectBudgetIsBounded:
    @pytest.mark.asyncio
    async def test_it_stops_after_the_configured_attempts(self):
        service = make_service(max_reconnect_attempts=3)
        attempts = 0

        async def disconnect():
            service._socket_client = None

        async def connect():
            nonlocal attempts
            attempts += 1

        service._disconnect = disconnect
        service._connect = connect
        service.push_frame = _collect(service)

        await send_one_chunk(service)
        await asyncio.sleep(0.2)

        assert attempts == 3
        assert not service.is_healthy

    @pytest.mark.asyncio
    async def test_it_says_so_once_when_it_gives_up(self):
        service = make_service(max_reconnect_attempts=2)

        async def disconnect():
            service._socket_client = None

        async def connect():
            return None

        service._disconnect = disconnect
        service._connect = connect
        pushed = _collect(service)
        service.push_frame = pushed

        await send_one_chunk(service)
        await asyncio.sleep(0.2)

        final = [
            frame
            for frame, _d in pushed.frames
            if isinstance(frame, RecogniserUnrecoverableFrame)
        ]
        assert len(final) == 1
        assert final[0].error == UNRECOVERABLE_ERROR_MESSAGE

    @pytest.mark.asyncio
    async def test_an_exhausted_recogniser_does_not_try_again(self):
        """Once it has given up, later chunks must not restart the whole cycle."""
        service = make_service(max_reconnect_attempts=1)

        async def disconnect():
            service._socket_client = None

        async def connect():
            return None

        service._disconnect = disconnect
        service._connect = connect
        service.push_frame = _collect(service)

        await send_one_chunk(service)
        await asyncio.sleep(0.1)
        assert not service.is_healthy

        service._socket_client = FakeSocket(failing=True)
        await send_one_chunk(service)

        assert not service.is_reconnecting


class TestAServiceIsWellFormed:
    @pytest.mark.parametrize(
        "kwargs, message",
        [
            ({"max_reconnect_attempts": 0}, "max_reconnect_attempts"),
            ({"initial_backoff_seconds": 0}, "initial_backoff_seconds"),
            ({"initial_backoff_seconds": 2, "max_backoff_seconds": 1}, "max_backoff"),
        ],
    )
    def test_nonsense_settings_are_refused(self, kwargs, message):
        with pytest.raises(ValueError, match=message):
            ReconnectingSarvamSTTService(api_key="offline-test-key", **kwargs)

    def test_a_fresh_service_is_healthy(self):
        service = ReconnectingSarvamSTTService(api_key="offline-test-key")
        assert service.is_healthy
        assert service.consecutive_failures == 0
        assert not service.is_reconnecting


def _collect(service):
    """Replace push_frame with a recorder that keeps what was pushed."""

    async def push(frame, direction=None):
        push.frames.append((frame, direction))

    push.frames = []
    return push
