"""One-shot local attachment/authentication tests; no game or model."""
import asyncio
import base64
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tools import run_surface_bridge as host, surface_attachment
from sea_power_ai.transport import Message, MessageKind, connect_adapter


class SurfaceAttachmentTests(unittest.IsolatedAsyncioTestCase):
    def test_offer_is_private_does_not_replace_an_offer_and_expires(self):
        with TemporaryDirectory() as temporary:
            path=surface_attachment.create_directory(Path(temporary)/'link')
            nonce='a'*32
            (path/'ready').write_text(nonce)
            request=path/f'request-{nonce}'
            with surface_attachment.offer(path,1234,bytes(32),None) as stop:
                self.assertEqual(stop,path/f'stop-{nonce}')
                self.assertEqual(request.stat().st_mode&0o777,0o600)
                with self.assertRaises(FileExistsError):
                    with surface_attachment.offer(path,5555,b'x'*32,10):pass
                self.assertEqual(request.read_text().splitlines()[0],'1234')
            self.assertFalse(request.exists())
            path.chmod(0o755)
            with self.assertRaisesRegex(ValueError,'bridge_link_directory_must_be_private'):
                surface_attachment.private_directory(path)

    async def test_fresh_authenticated_attach_can_follow_disconnect_without_launching_game(self):
        with TemporaryDirectory() as temporary:
            directory=surface_attachment.create_directory(Path(temporary)/'link')
            native_offer=surface_attachment.offer
            keys=[]
            for attempt,nonce in enumerate(('a'*32,'b'*32)):
                (directory/'ready').write_text(nonce)
                offered=asyncio.Event()
                @contextmanager
                def signal_offer(*args):
                    with native_offer(*args) as stop:
                        offered.set();yield stop

                async def game():
                    await offered.wait();request=directory/f'request-{nonce}'
                    port,key,_=request.read_text().splitlines();request.unlink();(directory/'ready').unlink()
                    keys.append(key);endpoint=await connect_adapter(int(port),base64.b64decode(key))
                    try:await endpoint.send(Message(MessageKind.OBSERVATION,f'fresh-{attempt}'.encode()))
                    finally:await endpoint.close()

                async def collect(endpoint,_,args,ui):
                    self.assertIsNone(ui)
                    self.assertEqual(args.stop_file,directory/f'stop-{nonce}')
                    message=await endpoint.inbox.get()
                    self.assertEqual(message.payload,f'fresh-{attempt}'.encode())
                    return None,{}

                with patch.object(surface_attachment,'offer',signal_offer),patch.object(host,'launch_native') as launch,patch.object(host,'close_normally') as close:
                    _,result=await asyncio.wait_for(asyncio.gather(game(),host.attach(SimpleNamespace(attach=directory,seconds=None),collect)),3)
                    launch.assert_not_called();close.assert_not_called()
                self.assertTrue(result['attached']);self.assertFalse(result['game_close_requested'])
            self.assertNotEqual(keys[0],keys[1])
