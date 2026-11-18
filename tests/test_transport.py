"""Local loopback only: no internet, credentials from disk, model or game calls."""
import asyncio
import secrets
from pathlib import Path
import struct
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from sea_power_ai.transport import (ADAPTER_SENDS, AuthenticationError, Inbox, LIMITS, LoopbackService,
                                    MAGIC, Message, MessageKind, QUEUE_LIMIT, TransportClosed, TransportError,
                                    connect_adapter, new_run_key, read_message)


class TransportFramingTests(unittest.IsolatedAsyncioTestCase):
    async def test_frame_limits_and_direction_checked_before_payload_read(self):
        for header in (struct.pack("!I", 0), struct.pack("!I", 1048578), struct.pack("!IB", 65538, MessageKind.PROFILE),
                       struct.pack("!IB", 2, 255), struct.pack("!IB", 2, MessageKind.COMMAND)):
            reader = asyncio.StreamReader(); reader.feed_data(header)
            with self.assertRaises(TransportError):
                await asyncio.wait_for(read_message(reader, ADAPTER_SENDS), 1)

    async def test_partial_frame_has_one_deadline(self):
        reader = asyncio.StreamReader(); reader.feed_data(b"\x00")
        with patch("sea_power_ai.transport.FRAME_SECONDS", 0.02):
            with self.assertRaises(TimeoutError): await read_message(reader, ADAPTER_SENDS)

    async def test_fragmented_frame_and_opaque_payload(self):
        reader = asyncio.StreamReader()
        reader.feed_data(struct.pack("!IB", 6, MessageKind.OBSERVATION)); reader.feed_data(b"hello")
        result = await read_message(reader, ADAPTER_SENDS)
        self.assertEqual(result, Message(MessageKind.OBSERVATION, b"hello"))
        self.assertNotIn("hello", repr(result))

    async def test_message_rejects_empty_mutable_or_oversized_data(self):
        for kind, body in ((1, b"x"), (MessageKind.PROFILE, b""), (MessageKind.PROFILE, bytearray(b"x")),
                           (MessageKind.COMMAND, b"x" * (LIMITS[MessageKind.COMMAND] + 1))):
            with self.assertRaises(TransportError): Message(kind, body)

    async def test_latest_observations_do_not_create_backlog(self):
        inbox = Inbox()
        for i in range(100): await inbox.put(Message(MessageKind.OBSERVATION, str(i).encode()))
        self.assertEqual((await inbox.get()).payload, b"99")
        blocked = asyncio.create_task(inbox.get()); await asyncio.sleep(0)
        self.assertFalse(blocked.done()); await inbox.close()
        with self.assertRaises(TransportClosed): await blocked

    async def test_profile_and_invalidation_drop_obsolete_observation(self):
        inbox = Inbox()
        await inbox.put(Message(MessageKind.OBSERVATION, b"old"))
        await inbox.put(Message(MessageKind.PROFILE, b"new-profile"))
        await inbox.put(Message(MessageKind.OBSERVATION, b"new"))
        self.assertEqual((await inbox.get()).kind, MessageKind.PROFILE)
        await inbox.put(Message(MessageKind.INVALIDATE, b"unload"))
        self.assertEqual((await inbox.get()).kind, MessageKind.INVALIDATE)
        blocked = asyncio.create_task(inbox.get()); await asyncio.sleep(0)
        self.assertFalse(blocked.done()); await inbox.close()
        with self.assertRaises(TransportClosed): await blocked

    async def test_reliable_queue_backpressures_and_close_wakes_producer(self):
        inbox = Inbox()
        for i in range(QUEUE_LIMIT): await inbox.put(Message(MessageKind.COMMAND, str(i).encode()))
        blocked = asyncio.create_task(inbox.put(Message(MessageKind.COMMAND, b"overflow"))); await asyncio.sleep(0)
        self.assertFalse(blocked.done())
        self.assertEqual((await inbox.get()).payload, b"0")
        await asyncio.wait_for(blocked, 1)
        again = asyncio.create_task(inbox.put(Message(MessageKind.COMMAND, b"blocked"))); await asyncio.sleep(0)
        await inbox.close()
        with self.assertRaises(TransportClosed): await again
        await inbox.close()

    async def test_invalidation_clears_latest_even_when_reliable_queue_full(self):
        inbox = Inbox(); await inbox.put(Message(MessageKind.OBSERVATION, b"stale"))
        for _ in range(QUEUE_LIMIT): await inbox.put(Message(MessageKind.FEEDBACK, b"ack"))
        pending = asyncio.create_task(inbox.put(Message(MessageKind.INVALIDATE, b"reset"))); await asyncio.sleep(0)
        for _ in range(QUEUE_LIMIT): self.assertEqual((await inbox.get()).kind, MessageKind.FEEDBACK)
        await asyncio.wait_for(pending, 1)
        self.assertEqual((await inbox.get()).kind, MessageKind.INVALIDATE)
        await inbox.close()

    async def test_terminal_service_can_drain_reliable_barrier_but_never_stale_knowledge(self):
        inbox=Inbox();await inbox.put(Message(MessageKind.OBSERVATION,b"stale"));await inbox.put(Message(MessageKind.INVALIDATE,b"unload"))
        await inbox.close(drain_reliable=True)
        self.assertEqual((await inbox.get()).kind,MessageKind.INVALIDATE)
        with self.assertRaises(TransportClosed):await inbox.get()
        with self.assertRaises(TransportClosed):await inbox.put(Message(MessageKind.OBSERVATION,b"new"))


class LoopbackTransportTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.key = new_run_key()  # Ephemeral test key: never print/assert its value or put it in argv/files.
        self.service = LoopbackService(self.key)
        self.port = await self.service.start()
        self.adapter = None

    async def asyncTearDown(self):
        if self.adapter is not None: await self.adapter.close()
        await self.service.close()

    async def connected(self):
        self.adapter = await connect_adapter(self.port, self.key)
        return await asyncio.wait_for(self.service.wait_for_adapter(), 1)

    async def test_mutually_authenticated_bidirectional_channel(self):
        service = await self.connected()
        await self.adapter.send(Message(MessageKind.PROFILE, b"profile"))
        await self.adapter.send(Message(MessageKind.OBSERVATION, b"snapshot"))
        self.assertEqual((await asyncio.wait_for(service.inbox.get(), 1)).kind, MessageKind.PROFILE)
        self.assertEqual((await asyncio.wait_for(service.inbox.get(), 1)).payload, b"snapshot")
        await service.send(Message(MessageKind.COMMAND, b"unadmitted-command"))
        self.assertEqual((await asyncio.wait_for(self.adapter.inbox.get(), 1)).payload, b"unadmitted-command")

    async def test_wrong_key_fails_without_exposing_auth_material(self):
        with self.assertRaises(AuthenticationError) as raised:
            await connect_adapter(self.port, new_run_key())
        self.assertIn(str(raised.exception), {"connection_or_authentication_failed", "authentication_failed"})
        await self.connected()

    async def test_only_one_adapter_is_accepted(self):
        await self.connected()
        with self.assertRaises(AuthenticationError): await connect_adapter(self.port, self.key)

    async def test_wrong_direction_cannot_be_sent(self):
        service = await self.connected()
        with self.assertRaises(TransportError): await self.adapter.send(Message(MessageKind.COMMAND, b"forged"))
        with self.assertRaises(TransportError): await service.send(Message(MessageKind.OBSERVATION, b"forged"))

    async def test_service_close_cancels_idle_read_and_invalidates_inbox(self):
        service = await self.connected()
        waiting = asyncio.create_task(service.inbox.get())
        await self.service.close()
        with self.assertRaises(TransportClosed): await asyncio.wait_for(waiting, 1)
        await self.service.close()

    async def test_waiting_startup_is_cancelled_by_close(self):
        waiting = asyncio.create_task(self.service.wait_for_adapter()); await asyncio.sleep(0)
        await self.service.close()
        with self.assertRaises(asyncio.CancelledError): await waiting

    async def test_invalid_key_port_and_repeated_start_are_refused(self):
        with self.assertRaises(AuthenticationError): LoopbackService(b"placeholder-not-a-key")
        for port in (0, 65536, True):
            with self.assertRaises(TransportError): await connect_adapter(port, self.key)
        with self.assertRaises(TransportError): await self.service.start()

    async def test_truncated_authenticated_frame_disconnects_without_delivery(self):
        service = await self.connected()
        self.adapter._writer.write(struct.pack("!IB", 20, MessageKind.OBSERVATION) + b"short")
        await self.adapter._writer.drain(); self.adapter._writer.close()
        with self.assertRaises(TransportClosed): await asyncio.wait_for(service.inbox.get(), 1)
        self.assertEqual(service.failure_reason, "peer_disconnected_or_timed_out")

    async def test_fake_service_cannot_authenticate_or_receive_the_run_key(self):
        packets = []
        async def fake(reader, writer):
            try:
                writer.write(MAGIC + secrets.token_bytes(32)); await writer.drain()
                packets.append(await reader.readexactly(64))
                writer.write(bytes(32)); await writer.drain()
            finally:
                writer.close(); await writer.wait_closed()
        server = await asyncio.start_server(fake, "127.0.0.1", 0)
        try:
            port = server.sockets[0].getsockname()[1]
            with self.assertRaises(AuthenticationError): await connect_adapter(port, self.key)
            self.assertTrue(bool(packets) and all(self.key not in packet for packet in packets), "run key is never transmitted")
        finally:
            server.close(); await server.wait_closed()

    async def test_unauthenticated_partial_handshake_expires(self):
        with patch("sea_power_ai.transport.HANDSHAKE_SECONDS", 0.02):
            reader, writer = await asyncio.open_connection("127.0.0.1", self.port)
            try:
                await reader.readexactly(len(MAGIC) + 32)
                self.assertEqual(await asyncio.wait_for(reader.read(), 1), b"")
            finally:
                writer.close(); await writer.wait_closed()

    async def test_cancelled_consumer_does_not_close_or_lose_the_channel(self):
        service = await self.connected()
        waiting = asyncio.create_task(service.inbox.get()); await asyncio.sleep(0); waiting.cancel()
        with self.assertRaises(asyncio.CancelledError): await waiting
        await self.adapter.send(Message(MessageKind.OBSERVATION, b"latest"))
        self.assertEqual((await asyncio.wait_for(service.inbox.get(), 1)).payload, b"latest")

    async def test_authentication_attempt_budget_closes_startup_waiter(self):
        for _ in range(8):
            with self.assertRaises(AuthenticationError): await connect_adapter(self.port, new_run_key())
        with self.assertRaises(AuthenticationError):
            await asyncio.wait_for(self.service.wait_for_adapter(), 1)

    async def test_authenticated_message_flood_is_stopped(self):
        service = await self.connected()
        packet = struct.pack("!IB", 2, MessageKind.OBSERVATION) + b"x"
        self.adapter._writer.write(packet * 257); await self.adapter._writer.drain()
        await asyncio.wait_for(service._receiver, 1)
        with self.assertRaises(TransportClosed): await service.inbox.get()
        self.assertEqual(service.failure_reason, "message_rate_limit")
