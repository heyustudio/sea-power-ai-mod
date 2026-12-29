"""Update the existing Commander beta through the sandbox game's Steam session."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import NamedTemporaryFile
import uuid

from development import configuration, exclusive, launch
from package import NODE, ROOT, stage


ITEM = 3848399147
TAGS = ('Realism', 'Scripting')
PLUGIN = 'SeaPowerCommander.WorkshopPublisher.dll'
PROJECT = ROOT / 'workshop/publisher'


def listing_fields(update_listing):
    if not update_listing:
        return {}
    return dict(description=(ROOT / 'workshop/description.txt').read_text(encoding='utf-8').strip(), tags=list(TAGS))


def inventory(folder):
    if folder.is_symlink() or (folder / '.commander-development').exists():
        raise ValueError('Refusing to publish a development item or redirected release folder.')
    for required in ('_info.ini', 'SeaPowerAi.PlayerBridge.dll', 'runtime/node.exe', 'app/companion/host/server.js'):
        if not (folder / required).is_file():
            raise ValueError(f'Incomplete release: missing {required}')
    digest = hashlib.sha256()
    count = size = 0
    for path in sorted(folder.rglob('*'), key=lambda p: p.relative_to(folder).as_posix()):
        if path.is_symlink():
            raise ValueError(f'Redirected release entry: {path}')
        if path.is_dir():
            continue
        if not path.is_file() or path.name == PLUGIN:
            raise ValueError(f'Unexpected release entry: {path}')
        file_digest = hashlib.sha256()
        with path.open('rb') as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b''):
                file_digest.update(block)
                size += len(block)
        digest.update(f'{file_digest.hexdigest()}  {path.relative_to(folder).as_posix()}\n'.encode())
        count += 1
    return dict(sha256=digest.hexdigest(), files=count, bytes=size)


def check_history(history):
    # A launcher can die after spawning Proton but before the game claims its
    # ticket. Account for that outstanding authority, not just Steam callbacks.
    for run in sorted(history.iterdir()):
        sent = (run / 'submitting.json').exists()
        ticket = run / 'request.json'
        if not sent and (not ticket.exists() or json.loads(ticket.read_text()).get('mode') != 'submit'):
            continue
        result = run / 'result.json'
        status = json.loads(result.read_text()).get('status') if result.exists() else None
        if status != 'verified' and not (status == 'refused' and not sent):
            raise ValueError(f'Unresolved submission: {run}. Run --dry-run to read Steam, then reconcile the receipt before retrying.')


def check_game_closed():
    for comm in Path('/proc').glob('[0-9]*/comm'):
        try:
            if comm.read_bytes().strip() == b'Sea Power.exe':
                raise ValueError('Sea Power is already running. Exit it before starting the dedicated publisher.')
        except (FileNotFoundError, ProcessLookupError, PermissionError):
            continue


def run_helper(run, request, args, game, env):
    check_game_closed()
    plugins = game / 'BepInEx/plugins'
    if plugins.resolve() != plugins:
        raise ValueError('Refusing a redirected sandbox plugin directory.')
    plugin = plugins / PLUGIN
    helper = (PROJECT / 'bin/Release/net472' / PLUGIN).read_bytes()
    # An interrupted publisher may leave its exact, inert helper behind.
    created = False
    # Expose only a complete DLL; an interrupted write must not leave a partial
    # plugin that prevents the next run. link() preserves the no-overwrite rule.
    with NamedTemporaryFile(dir=plugins, suffix='.tmp') as staged:
        staged.write(helper)
        staged.flush()
        os.fsync(staged.fileno())
        try:
            os.link(staged.name, plugin)
            created = True
        except FileExistsError:
            if plugin.is_symlink() or not plugin.is_file() or plugin.read_bytes() != helper:
                raise ValueError(f'Sandbox plugin already exists and differs from this build: {plugin}')
    try:
        env['SPAI_PUBLISH_RUN'] = run.name
        with (run / 'launcher.log').open('w') as log:
            ticket = run / 'request.json'
            pending = run / 'request.tmp'
            with pending.open('x', encoding='utf8') as out:
                json.dump(request, out)
                out.flush()
                os.fsync(out.fileno())
            pending.rename(ticket)
            try:
                process = subprocess.Popen([*args, '--spai-publisher=' + run.name], cwd=game, env=env,
                                           stdout=log, stderr=log, start_new_session=True)
            except OSError:
                ticket.rename(run / 'not-launched.json')
                raise
            with process:
                try:
                    process.wait(timeout=1200)
                except (KeyboardInterrupt, subprocess.TimeoutExpired):
                    (run / 'cancel').touch()
                    print('Cancellation requested. If the sandbox game does not exit, close that game. A submission already sent must be reconciled.', flush=True)
                    process.wait()
    finally:
        if created and not plugin.is_symlink() and plugin.is_file() and plugin.read_bytes() == helper:
            plugin.unlink()


def publish(root, mode, notes, update_listing=False):
    if sys.platform != 'linux' or root.resolve() != root:
        raise ValueError('Use the private Linux development environment.')
    config = configuration(root)
    history = root / 'publishes'
    if history.resolve() != history:
        raise ValueError('Refusing a redirected publisher history.')
    history.mkdir(mode=0o700, exist_ok=True)
    with exclusive(root, 'publish'):
        check_game_closed()
        if mode == 'submit':
            check_history(history)
        run = history / uuid.uuid4().hex
        run.mkdir(mode=0o700)
        print(f'Publisher run: {run}', flush=True)
        game = root / 'Sea Power'
        commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
        dirty = bool(subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT))
        release = run / 'SeaPowerCommander'
        stage(release, root / 'cache' / (NODE + '.zip'), game, game / 'BepInEx/core', include_preview=update_listing)
        request = dict(mode=mode, item=ITEM, notes=notes, commit=commit, dirty=dirty, **inventory(release), **listing_fields(update_listing))
        print(json.dumps(request, indent=2), flush=True)
        subprocess.run(['dotnet', 'build', str(PROJECT / 'WorkshopPublisher.csproj'), '-c', 'Release',
                        f'-p:GameDir={game}'], cwd=ROOT, check=True)
        # This menu-only launch needs Steam, not a game-managed Commander host.
        launch(root, config, True, None, publisher=lambda args, game, env: run_helper(run, request, args, game, env))
        result = run / 'result.json'
        if not result.is_file():
            state = 'Submission outcome unknown; reconcile the outstanding ticket' if mode == 'submit' else 'Dry-run incomplete'
            raise ValueError(f'{state}: the game exited without a receipt. Inspect {run}.')
        receipt = json.loads(result.read_text())
        observed = run / ('after.json' if (run / 'after.json').exists() else 'before.json')
        if observed.is_file():
            row = json.loads(observed.read_text())
            print('Steam item:', json.dumps({key: row[key] for key in ('item', 'title', 'tags', 'updated', 'visibility', 'dependencies')}))
        print(f"{receipt['status']}: {receipt['message']}\nReceipt: {run}")
        if receipt['status'] != ('verified' if mode == 'submit' else 'dry-run'):
            raise ValueError('Workshop operation did not complete successfully.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--dry-run', action='store_true', help='Stage and verify ownership and listing, without submitting (default).')
    modes.add_argument('--submit', action='store_true', help='Upload the build and change notes to the existing public item. '
                       'The description, tags, and cover stay unchanged by default.')
    parser.add_argument('--notes', default='', help='Change notes for this update.')
    parser.add_argument('--update-listing', action='store_true', help='Also replace the listing description, tags, and main preview from this checkout.')
    args = parser.parse_args()
    if args.submit and not args.notes.strip():
        parser.error('--submit requires nonempty --notes.')
    root = Path(os.environ.get('SPAI_DEV_ROOT', Path.home()/'.local/share/sea-power-commander-dev')).expanduser().absolute()
    try:
        publish(root, 'submit' if args.submit else 'dry-run', args.notes, args.update_listing)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))


if __name__ == '__main__':
    main()
