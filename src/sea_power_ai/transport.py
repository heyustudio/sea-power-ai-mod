"""Bounded authenticated loopback transport primitives; no game, model or native command execution.

Payloads are opaque candidate-contract bytes. Authentication is not DTO validation, source
filtering or command admission. Consumers must apply those independent boundaries.
"""
from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass, field
from enum import IntEnum
import hashlib
import hmac
import secrets
import socket
import struct


LOOPBACK = "127.0.0.1"
MAGIC = b"SPAI\x00\x01"
KEY_BYTES = NONCE_BYTES = 32
QUEUE_LIMIT = 64
MAX_PENDING_SENDS = 64
HANDSHAKE_SECONDS = 3.0
FRAME_SECONDS = 5.0


class MessageKind(IntEnum):
    PROFILE = 1
    OBSERVATION = 2
    COMMAND = 3
    FEEDBACK = 4
    INVALIDATE = 5


LIMITS = {MessageKind.PROFILE: 65536, MessageKind.OBSERVATION: 1048576,
          MessageKind.COMMAND: 16384, MessageKind.FEEDBACK: 16384, MessageKind.INVALIDATE: 1024}
ADAPTER_SENDS = frozenset({MessageKind.PROFILE, MessageKind.OBSERVATION, MessageKind.FEEDBACK, MessageKind.INVALIDATE})
SERVICE_SENDS = frozenset({MessageKind.COMMAND})


class TransportError(Exception):
    """Fixed reason codes only; never include authentication material or payload text."""


class TransportClosed(TransportError):
    pass


class AuthenticationError(TransportError):
    pass


@dataclass(frozen=True)
class Message:
    kind: MessageKind
    payload: bytes = field(repr=False)

    def __post_init__(self):
        if type(self.kind) is not MessageKind or type(self.payload) is not bytes:
            raise TransportError("invalid_message")
        if not 0 < len(self.payload) <= LIMITS[self.kind]:
            raise TransportError("payload_limit")


def new_run_key() -> bytes:
    """Keep the result in launcher/service memory; never print/log/store it in run artifacts."""
    return secrets.token_bytes(KEY_BYTES)


def _key(value: bytes) -> bytes:
    if type(value) is not bytes or len(value) != KEY_BYTES:
        raise AuthenticationError("invalid_run_key")
    return value


def _mac(key: bytes, role: bytes, server: bytes, client: bytes) -> bytes:
    return hmac.digest(key, MAGIC + role + server + client, hashlib.sha256)


async def _close_writer(writer: asyncio.StreamWriter) -> None:
    writer.close()
    try:
        # A cancelled receiver must not cancel the stream protocol's shared close waiter.
        await asyncio.wait_for(asyncio.shield(writer.wait_closed()), FRAME_SECONDS)
    except (OSError, TimeoutError):
        pass


async def _server_auth(reader, writer, key):
    # Role-separated proof of possession in both directions. The key is NEVER sent.
    server = secrets.token_bytes(NONCE_BYTES)
    async with asyncio.timeout(HANDSHAKE_SECONDS):
        writer.write(MAGIC + server); await writer.drain()
        reply = await reader.readexactly(NONCE_BYTES * 2)
        client, proof = reply[:NONCE_BYTES], reply[NONCE_BYTES:]
        if not hmac.compare_digest(proof, _mac(key, b"adapter", server, client)):
            raise AuthenticationError("authentication_failed")
        writer.write(_mac(key, b"service", server, client)); await writer.drain()


async def _client_auth(reader, writer, key):
    async with asyncio.timeout(HANDSHAKE_SECONDS):
        hello = await reader.readexactly(len(MAGIC) + NONCE_BYTES)
        if hello[:len(MAGIC)] != MAGIC:
            raise AuthenticationError("unsupported_transport")
        server = hello[len(MAGIC):]; client = secrets.token_bytes(NONCE_BYTES)
        writer.write(client + _mac(key, b"adapter", server, client)); await writer.drain()
        proof = await reader.readexactly(NONCE_BYTES)
        if not hmac.compare_digest(proof, _mac(key, b"service", server, client)):
            raise AuthenticationError("authentication_failed")


async def read_message(reader: asyncio.StreamReader, allowed: frozenset[MessageKind]) -> Message:
    # Truly idle connections block without a heartbeat/poll loop. Once a frame starts,
    # ONE deadline covers the remaining header and body, including slow partial sends.
    first = await reader.readexactly(1)
    async with asyncio.timeout(FRAME_SECONDS):
        length = struct.unpack("!I", first + await reader.readexactly(3))[0]
        if length < 2 or length > 1048577:
            raise TransportError("frame_limit")
        try:
            kind = MessageKind((await reader.readexactly(1))[0])
        except ValueError:
            raise TransportError("unknown_message_kind") from None
        if kind not in allowed:
            raise TransportError("wrong_message_direction")
        if length - 1 > LIMITS[kind]:
            raise TransportError("payload_limit")
        return Message(kind, await reader.readexactly(length - 1))


class Inbox:
    """Latest observation + bounded reliable FIFO. Profile/invalidation clear old observations.

    Full reliable queues backpressure the reader, never evict feedback or queued commands.
    Close invalidates unadmitted transport work; domain task ownership belongs to the broker.
    """
    def __init__(self):
        self._reliable: deque[Message] = deque()
        self._latest: Message | None = None
        self._changed = asyncio.Condition()
        self._closed = False
        self._drain_reliable = False

    async def put(self, message: Message) -> None:
        async with self._changed:
            if self._closed:
                raise TransportClosed("connection_closed")
            if message.kind == MessageKind.OBSERVATION:
                self._latest = message
            else:
                if message.kind in (MessageKind.PROFILE, MessageKind.INVALIDATE):
                    self._latest = None
                await self._changed.wait_for(lambda: self._closed or len(self._reliable) < QUEUE_LIMIT)
                if self._closed:
                    raise TransportClosed("connection_closed")
                self._reliable.append(message)
            self._changed.notify_all()

    async def get(self) -> Message:
        async with self._changed:
            await self._changed.wait_for(lambda: self._closed or self._reliable or self._latest is not None)
            if self._closed and not (self._drain_reliable and self._reliable):
                raise TransportClosed("connection_closed")
            if self._reliable:
                value = self._reliable.popleft()
            else:
                value = self._latest; self._latest = None
            self._changed.notify_all()
            return value

    async def close(self, *, drain_reliable=False) -> None:
        async with self._changed:
            self._closed = True; self._latest = None
            self._drain_reliable = drain_reliable
            if not drain_reliable: self._reliable.clear()
            self._changed.notify_all()


class Endpoint:
    def __init__(self, reader, writer, *, adapter: bool):
        self.inbox = Inbox()
        self._reader, self._writer = reader, writer
        self._sends = ADAPTER_SENDS if adapter else SERVICE_SENDS
        self._receives = SERVICE_SENDS if adapter else ADAPTER_SENDS
        self._write_lock = asyncio.Lock()
        self._pending_sends = 0
        self._closed = False
        self._closing: asyncio.Task | None = None
        self.failure_reason: str | None = None
        self._receiver = asyncio.create_task(self._receive())

    async def _receive(self):
        started = asyncio.get_running_loop().time(); count = 0
        try:
            while True:
                message = await read_message(self._reader, self._receives)
                now = asyncio.get_running_loop().time()
                if now - started >= 1:
                    started, count = now, 0
                count += 1
                if count > 256:
                    raise TransportError("message_rate_limit")
                await self.inbox.put(message)
        except asyncio.CancelledError:
            raise
        except TransportError as error:
            self.failure_reason = str(error)
        except (OSError, asyncio.IncompleteReadError, TimeoutError):
            self.failure_reason = "peer_disconnected_or_timed_out"
        finally:
            self._closed = True
            await self.inbox.close(drain_reliable=self._receives == ADAPTER_SENDS)
            await _close_writer(self._writer)

    async def send(self, message: Message) -> None:
        if type(message) is not Message:
            raise TransportError("invalid_message")
        if message.kind not in self._sends:
            raise TransportError("wrong_message_direction")
        if self._pending_sends >= MAX_PENDING_SENDS:
            raise TransportError("send_backpressure")
        self._pending_sends += 1
        try:
            async with asyncio.timeout(FRAME_SECONDS):
                async with self._write_lock:
                    if self._closed:
                        raise TransportClosed("connection_closed")
                    self._writer.write(struct.pack("!IB", len(message.payload) + 1, message.kind))
                    self._writer.write(message.payload)
                    await self._writer.drain()
        except asyncio.CancelledError:
            await self.close()
            raise
        except (OSError, TimeoutError):
            await self.close()
            raise TransportClosed("send_failed_or_timed_out") from None
        finally:
            self._pending_sends -= 1

    async def close(self) -> None:
        if self._closing is None:
            self._closing = asyncio.create_task(self._shutdown())
        await asyncio.shield(self._closing)

    async def _shutdown(self) -> None:
        self._closed = True
        await self.inbox.close()
        self._writer.close()  # Wakes the idle stream reader; closing the inbox wakes backpressure.
        try:
            await asyncio.wait_for(asyncio.shield(self._receiver), FRAME_SECONDS)
        except TimeoutError:
            self._receiver.cancel()
            await asyncio.gather(self._receiver, return_exceptions=True)
        await _close_writer(self._writer)


class LoopbackService:
    """One external process, one authenticated adapter, bounded handshake attempts, no auto reconnect.

    The launcher supplies a fresh secret through private process memory/bootstrap pipes, not
    argv, logs, model inputs or export artifacts. This API never starts a game or another process.
    """
    def __init__(self, run_key: bytes):
        self._key = _key(run_key)
        self._listener: asyncio.Server | None = None
        self._endpoint: Endpoint | None = None
        self._ready: asyncio.Future | None = None
        self._handshaking = False
        self._attempts = 0
        self._handlers: set[asyncio.Task] = set()
        self._closed = False

    async def start(self) -> int:
        if self._listener is not None or self._closed:
            raise TransportError("service_already_started_or_closed")
        self._ready = asyncio.get_running_loop().create_future()
        self._listener = await asyncio.start_server(self._accept, LOOPBACK, 0, family=socket.AF_INET, backlog=1, limit=65536)
        return self._listener.sockets[0].getsockname()[1]

    async def _accept(self, reader, writer):
        task = asyncio.current_task(); self._handlers.add(task)
        try:
            self._attempts += 1
            if self._closed or self._handshaking or self._endpoint is not None or self._attempts > 8:
                return
            self._handshaking = True
            try:
                await _server_auth(reader, writer, self._key)
                if self._closed:
                    return
                self._endpoint = Endpoint(reader, writer, adapter=False)
                if not self._ready.done():
                    self._ready.set_result(self._endpoint)
                return
            except (AuthenticationError, OSError, asyncio.IncompleteReadError, TimeoutError):
                pass
            finally:
                self._handshaking = False
        finally:
            if self._endpoint is None or self._endpoint._writer is not writer:
                await _close_writer(writer)
            self._handlers.discard(task)
            if self._attempts >= 8 and self._listener is not None:
                self._listener.close()
                if self._ready is not None and not self._ready.done():
                    self._ready.set_exception(AuthenticationError("authentication_attempt_limit"))
                    self._ready.exception()  # No unobserved-future warning if the owner is already stopping.

    async def wait_for_adapter(self) -> Endpoint:
        if self._ready is None:
            raise TransportError("service_not_started")
        return await asyncio.shield(self._ready)

    async def close(self) -> None:
        self._closed = True
        if self._listener is not None:
            self._listener.close()
        for task in tuple(self._handlers):
            task.cancel()
        await asyncio.gather(*tuple(self._handlers), return_exceptions=True)
        if self._endpoint is not None:
            await self._endpoint.close()
        # Python 3.14 also waits for accepted clients here. Close owned clients first;
        # waiting for the listener before doing so deadlocks an otherwise idle service.
        if self._listener is not None:
            await self._listener.wait_closed()
        if self._ready is not None and not self._ready.done():
            self._ready.cancel()
        self._key = b""  # Release the reference; Python cannot promise secure immutable-byte erasure.


async def connect_adapter(port: int, run_key: bytes) -> Endpoint:
    key = _key(run_key)
    if type(port) is not int or not 1 <= port <= 65535:
        raise TransportError("invalid_loopback_port")
    writer = None
    connected = False
    try:
        async with asyncio.timeout(HANDSHAKE_SECONDS):
            reader, writer = await asyncio.open_connection(LOOPBACK, port, family=socket.AF_INET, limit=65536)
            await _client_auth(reader, writer, key)
        connected = True
        return Endpoint(reader, writer, adapter=True)
    except (OSError, asyncio.IncompleteReadError, TimeoutError):
        raise AuthenticationError("connection_or_authentication_failed") from None
    finally:
        if writer is not None and not connected:
            await _close_writer(writer)
