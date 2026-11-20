"""Private one-shot local rendezvous for an explicitly attachable game process."""
import base64
from contextlib import contextmanager
import os
import re
import stat
import tempfile


def create_directory(path):
    path.mkdir(mode=0o700,parents=False,exist_ok=False)
    return private_directory(path)


def private_directory(path):
    info=path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o077:
        raise ValueError('bridge_link_directory_must_be_private')
    return path.resolve()


@contextmanager
def offer(path,port,key,seconds):
    directory=private_directory(path)
    with (directory/'ready').open(encoding='ascii') as marker:
        nonce=marker.read(64).strip()
    if re.fullmatch(r'[0-9a-f]{32}',nonce) is None:raise ValueError('invalid_bridge_attach_marker')
    request=directory/('request-'+nonce)
    payload=f'{port}\n{base64.b64encode(key).decode("ascii")}\n{seconds if seconds is not None else "off"}\n'
    fd,tmp=tempfile.mkstemp(dir=directory,prefix='.request-')
    try:
        with os.fdopen(fd,'w',encoding='ascii',newline='\n') as out:out.write(payload)
        # Publish only a complete ticket, and never replace another host's offer.
        os.link(tmp,request,follow_symlinks=False)
    finally:os.unlink(tmp)
    try:yield directory/('stop-'+nonce)
    finally:request.unlink(missing_ok=True)
