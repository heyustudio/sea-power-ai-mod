"""Maintain a local Sea Power copy and Proton prefix for Linux development."""
import argparse
from contextlib import contextmanager, nullcontext
import fcntl
import hashlib
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
from urllib.request import urlopen
from zipfile import ZipFile

from development_memory import wait_with_memory_log
from package import ROOT, NODE, NODE_ZIP_SHA256, stage


MARKER = 'commander-development.json'
MOD = Path('Sea Power_Data/StreamingAssets/SeaPowerCommander')
PORT = 34732
BEP = 'BepInEx_win_x64_5.4.23.2.zip'
BEP_SHA256 = 'f752ce4e838f4c305b9da1404b6745f2cff23b8bfd494f79f0c84d0a01f59b46'


def fail(message):
    raise SystemExit(message)


def checked_archive(cache, name, url, digest, supplied):
    path = cache / name
    if not path.exists():
        if supplied:
            shutil.copyfile(supplied, path)
        else:
            print(f'Downloading {name} for the development environment.', flush=True)
            with urlopen(url, timeout=60) as response, path.open('xb') as dest:
                shutil.copyfileobj(response, dest)
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        fail(f'Unexpected SHA-256 for {path.name}.')
    return path


def copy_stock(source, target):
    # Copy, never hardlink into a writable game. Only take shipped game trees,
    # not Steam's BepInEx, local mods, user missions, logs or recordings.
    target.mkdir()
    for name in ('Sea Power.exe', 'UnityPlayer.dll', 'UnityCrashHandler64.exe', 'crashpad_handler.exe',
                 'crashpad_wer.dll', 'sentry-native.dll', 'Sea_Power_EULA.pdf', 'changelog.txt', 'D3D12', 'MonoBleedingEdge'):
        subprocess.run(['cp', '-RL', '--reflink=auto', '--', source / name, target / name], check=True)
    data = target / 'Sea Power_Data'
    (data / 'StreamingAssets').mkdir(parents=True)
    # This layout corresponds to the game fingerprint checked by the packager.
    unity_files = ('app.info', 'boot.config', 'globalgamemanagers*', 'level[0-9]*',
                   'resources.assets*', 'resources.resource', 'sharedassets*',
                   'RuntimeInitializeOnLoads.json', 'ScriptingAssemblies.json', 'Managed', 'Plugins', 'Resources')
    assets = ('original', 'EntityScenes', 'UnityServicesProjectConfiguration.json', 'changelog.txt', 'Sea_Power_EULA.pdf')
    for dest, patterns in ((data, unity_files), (data / 'StreamingAssets', assets)):
        base = source / dest.relative_to(target)
        for pattern in patterns:
            for path in base.glob(pattern):
                subprocess.run(['cp', '-RL', '--reflink=auto', '--', path, dest / path.name], check=True)


def install_keel(keel, game):
    assets = game / 'Sea Power_Data/StreamingAssets'
    shutil.copytree(keel, assets / 'SeaPowerKeel')
    plugins = game / 'BepInEx/plugins'
    plugins.mkdir(exist_ok=True)
    shutil.copy(keel / 'copy-to-BepInEx-plugins/SeaPowerKeel.Stub.dll', plugins)
    patcher = keel / 'SeaPowerKeel.Patcher.dll'
    if patcher.is_file():
        patchers = game / 'BepInEx/patchers'
        patchers.mkdir(exist_ok=True)
        shutil.copy(patcher, patchers)


def extract_bepinex(bep, game):
    with ZipFile(bep) as archive:
        for name in archive.namelist():
            if name in ('winhttp.dll', 'doorstop_config.ini') or name.startswith('BepInEx/core/'):
                archive.extract(name, game)


def setup(root, args):
    if root.exists():
        config = configuration(root)
        if args.game_dir and config['source'] != str(args.game_dir.resolve()):
            fail('This environment was created from another game. Choose a new SPAI_DEV_ROOT.')
        print(f'Reusing {root}. Use npm run dev:deploy to install a new build.')
        return
    steam = args.steam.resolve()
    source = (args.game_dir or steam / 'steamapps/common/Sea Power').resolve()
    if 'steamapps' in root.parts or root.is_relative_to(steam) or root.is_relative_to(source) or source.is_relative_to(root):
        fail('The development environment must be separate from Steam and the source game.')
    if not (source / 'Sea Power.exe').is_file(): fail('Pass --game-dir pointing at the installed Sea Power directory (read-only source).')
    keel = source.parents[1] / 'workshop/content/1286220/3835527459'
    if not (keel / 'SeaPowerKeel.dll').is_file(): fail(f'Keel subscription not found: {keel}')
    proton = (args.proton or steam / 'steamapps/common/Proton - Experimental/proton').resolve()
    runtime = (args.runtime or steam / 'steamapps/common/SteamLinuxRuntime_4/run').resolve()
    if not all(p.is_file() for p in (proton, runtime)): fail('Pass --proton and --runtime for the installed Proton and Steam Linux Runtime executables.')
    root.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root.parent, prefix='.commander-setup-') as tmp:
        env = Path(tmp) / 'environment'
        env.mkdir(mode=0o700)
        cache = env / 'cache'
        cache.mkdir()
        node = checked_archive(cache, NODE+'.zip', f'https://nodejs.org/dist/v24.22.3/{NODE}.zip', NODE_ZIP_SHA256, args.node_zip)
        bep = checked_archive(cache, BEP, f'https://github.com/BepInEx/BepInEx/releases/download/v5.4.23.2/{BEP}', BEP_SHA256, args.bepinex_zip)
        game = env / 'Sea Power'
        copy_stock(source, game)
        extract_bepinex(bep, game)
        install_keel(keel, game)
        discovery = game / 'BepInEx/config/SeaPowerCompanion'
        discovery.mkdir(parents=True, mode=0o700)
        (discovery/'enabled').write_text('companion discovery v1\n')
        stage(game/MOD, node, game, game/'BepInEx/core', development=True)
        for name in ('compatdata', 'data', 'config'):
            (env / name).mkdir()
        (env/MARKER).write_text(json.dumps(dict(version=1, root=str(root), source=str(source), steam=str(steam),
                                                proton=str(proton), runtime=str(runtime)), indent=2)+'\n')
        env.rename(root)
    print(f'Development environment ready: {root}')


def copy_preserved_entry(entry, dest):
    if entry.is_symlink():
        os.symlink(os.readlink(entry), dest)
    elif entry.is_dir():
        subprocess.run(['cp', '-a', '--reflink=auto', '--', entry, dest], check=True)
    else:
        shutil.copy2(entry, dest)


def sync(root, config):
    source = Path(config['source']).resolve()
    if not (source / 'Sea Power.exe').is_file():
        fail(f'Source game not found: {source}')
    keel = source.parents[1] / 'workshop/content/1286220/3835527459'
    if not (keel / 'SeaPowerKeel.dll').is_file():
        fail(f'Keel subscription not found: {keel}')
    target = root / 'Sea Power'
    with exclusive(root, 'game'), exclusive(root, 'host'), tempfile.TemporaryDirectory(dir=root, prefix='.sync-') as tmp:
        bep = checked_archive(root / 'cache', BEP, f'https://github.com/BepInEx/BepInEx/releases/download/v5.4.23.2/{BEP}', BEP_SHA256, None)
        staged = Path(tmp) / 'Sea Power'
        previous = Path(tmp) / 'previous'
        copy_stock(source, staged)
        extract_bepinex(bep, staged)
        install_keel(keel, staged)
        # Preserve sandbox BepInEx config, user data, Commander and any unrelated local mods/plugins.
        if (target / 'BepInEx/config').is_dir():
            shutil.copytree(target / 'BepInEx/config', staged / 'BepInEx/config', symlinks=True, dirs_exist_ok=True)
        for rel, skip in (('BepInEx/plugins', {'SeaPowerKeel.Stub.dll'}),
                          ('BepInEx/patchers', {'SeaPowerKeel.Patcher.dll'})):
            old_dir = target / rel
            if old_dir.is_dir():
                dest_dir = staged / rel
                dest_dir.mkdir(exist_ok=True)
                for entry in old_dir.iterdir():
                    if entry.name in skip:
                        continue
                    dest = dest_dir / entry.name
                    if dest.exists() or dest.is_symlink():
                        continue
                    copy_preserved_entry(entry, dest)
        old_assets = target / 'Sea Power_Data/StreamingAssets'
        new_assets = staged / 'Sea Power_Data/StreamingAssets'
        if old_assets.is_dir():
            for entry in old_assets.iterdir():
                dest = new_assets / entry.name
                if dest.exists() or dest.is_symlink():
                    continue
                copy_preserved_entry(entry, dest)
        target.rename(previous)
        try:
            staged.rename(target)
        except BaseException:
            previous.rename(target)
            raise
    print(f'Development game and Keel synced from {source}: {target}')


def configuration(root):
    marker = root / MARKER
    if not marker.is_file() or marker.is_symlink():
        fail(f'Not a managed developer environment: {root}. Run npm run dev:setup.')
    config = json.loads(marker.read_text())
    if config.get('version') != 1 or config.get('root') != str(root): fail('Development environment marker mismatch.')
    source, steam = Path(config['source']).resolve(), Path(config['steam']).resolve()
    if 'steamapps' in root.parts or root.is_relative_to(steam) or root.is_relative_to(source) or source.is_relative_to(root):
        fail('Refusing to use Steam as a development environment.')
    for rel in ['Sea Power', Path('Sea Power')/MOD, 'Sea Power/BepInEx/config/SeaPowerCompanion', 'compatdata', 'cache', 'data', 'config']:
        path = root / rel
        if path.resolve() != path or not path.is_dir():
            fail(f'Missing or redirected developer path: {path}')
    if not (root/'Sea Power'/MOD/'.commander-development').is_file():
        fail('Missing the development mod marker; refusing to use an unknown installation.')
    return config


@contextmanager
def exclusive(root, name):
    with (root / (name+'.lock')).open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if name == 'game':
                fail('The development game or deployment is already running.')
            if name == 'publish':
                fail('A Workshop publisher is already running.')
            fail('The development companion is already in use. Open it from the running game or its existing browser tab.')
        yield


def deploy(root):
    game = root / 'Sea Power'
    target = game / MOD
    with exclusive(root, 'game'), tempfile.TemporaryDirectory(dir=root, prefix='.deploy-') as tmp:
        staged = Path(tmp) / 'SeaPowerCommander'
        previous = Path(tmp) / 'previous'
        stage(staged, root/'cache'/(NODE+'.zip'), game, game/'BepInEx/core', development=True)
        target.rename(previous)
        try:
            staged.rename(target)
        except BaseException:
            previous.rename(target)
            raise
    print(f'Development mod updated: {target}')


def launch(root, config, external, token, publisher=None):
    game = root / 'Sea Power'
    prefix = root / 'compatdata'
    env = {k: v for k, v in os.environ.items() if not k.startswith(('SPAI_', 'COMPANION_', 'STEAM_COMPAT_', 'WINEPREFIX'))}
    env.update(STEAM_COMPAT_CLIENT_INSTALL_PATH=config['steam'], STEAM_COMPAT_DATA_PATH=str(prefix),
               STEAM_COMPAT_INSTALL_PATH=str(game), STEAM_COMPAT_SHADER_PATH=str(root/'cache/shaders'),
               DISABLE_VK_LAYER_VALVE_steam_fossilize_1='1', PRESSURE_VESSEL_VARIABLE_DIR=str(root/'cache/runtime'),
               PRESSURE_VESSEL_FILESYSTEMS_RW=str(root), SteamAppId='1286220', SteamGameId='1286220',
               WINEDLLOVERRIDES='winhttp=n,b', COMPANION_PORT=str(PORT), SPAI_DEV_INSTANCE=instance_id(root))
    command = [config['runtime'], '--', config['proton']]
    if external:
        env['SPAI_EXTERNAL_DEV_HOST'] = '1'
    elif token:
        fail('Scenario tickets are issued only by the external development host.')
    if token and (len(token) != 32 or any(c not in '0123456789abcdef' for c in token)):
        fail('Invalid scenario ticket.')
    # A capture-disabled game may not start its host until Commander is opened.
    # Reserve its slot through game exit, including that port-free interval.
    with exclusive(root, 'game'), (nullcontext() if external else exclusive(root, 'host')):
        (root/'cache/runtime').mkdir(exist_ok=True)
        (root/'cache/shaders').mkdir(exist_ok=True)
        if not external:
            with socket.socket() as sock:
                if sock.connect_ex(('127.0.0.1', PORT))==0: fail(f'Port {PORT} is occupied. If the development host is running, launch from its Play tab.')
        appdata = prefix/'pfx/drive_c/users/steamuser/AppData'
        settings = appdata/'LocalLow/Triassic Games/Sea Power/usersettings.ini'
        def verify_prefix_paths():
            for path in (settings, appdata/'Local/Sea Power Commander'):
                if not path.resolve().is_relative_to(prefix):
                    fail('Development data points outside the private Proton prefix.')
        verify_prefix_paths()
        # Initialize (or migrate after a Proton update) only this prefix. The
        # winepath helper does not dispatch the game through the Steam client.
        log_file = root/'cache/launcher.log'
        with log_file.open('w') as log:
            init = subprocess.run([*command, 'getcompatpath', str(game)], cwd=game, env=env, stdout=subprocess.DEVNULL, stderr=log)
        if init.returncode:
            fail(f'Proton could not initialize the development prefix (exit {init.returncode}); see {log_file}.')
        verify_prefix_paths()
        if not settings.exists():
            settings.parent.mkdir(parents=True,exist_ok=True)
            with settings.open('x') as out:
                out.write('[LoadOrder]\nNumberOfModFiles=2\nMod1Directory=SeaPowerKeel,True,0\nMod2Directory=SeaPowerCommander,True,0\n')
        # getcompatpath installed Proton's D3D11 renderer in the private prefix. runinprefix
        # skips Proton's DLL selection; Wine's builtin D3D11 cannot share webview textures.
        if not env.get('PROTON_USE_WINED3D') and not env.get('PROTON_USE_WINED3D11'):
            env['WINEDLLOVERRIDES'] += ';d3d11,dxgi=n,b'
        # Proton's `run` wrapper passes the app through steam.exe, which can
        # reintroduce the real Steam library and shader-cache environment.
        args = [*command, 'runinprefix', str(game/'Sea Power.exe'), *(['--spai-scenario='+token] if token else [])]
        if publisher is not None:
            return publisher(args, game, env)
        with (log_file.open('a') if external else nullcontext()) as log:
            with subprocess.Popen(args, cwd=game, env=env, stdout=log, stderr=log) as process:
                if external:
                    print('development-game-started', flush=True)
                return wait_with_memory_log(process, root/'cache', external)


def instance_id(root):
    return hashlib.sha256(os.fsencode(root)).hexdigest()


def native_settings_key(root):
    # One private token per sandbox lets the running game reconnect after a host restart.
    path = root/'Sea Power/BepInEx/config/SeaPowerCompanion/native-settings.key'
    flags = os.O_NOFOLLOW | os.O_NONBLOCK
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | flags, 0o600)
    except FileExistsError:
        with os.fdopen(os.open(path, os.O_RDONLY | flags)) as token:
            info = os.fstat(token.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                fail('The native settings key must be private and owned by you.')
            key = token.read(65)
            if len(key) != 64 or any(c not in '0123456789abcdef' for c in key):
                fail('The native settings key is invalid.')
            return key
    key = secrets.token_hex(32)
    with os.fdopen(fd, 'w') as token:
        token.write(key)
    return key


def reopen(root):
    # The Beta shortcut may be clicked again while either dev launch path is
    # running. Only reopen the companion belonging to this particular sandbox.
    connection = HTTPConnection('127.0.0.1', PORT, timeout=1)
    try:
        connection.request('GET', '/api/health')
        response = connection.getresponse()
        if response.status != 200 or response.getheader('X-Companion-Dev-Instance') != instance_id(root):
            return False
    except (OSError, HTTPException):
        return False
    finally:
        connection.close()
    subprocess.run(['xdg-open', f'http://127.0.0.1:{PORT}/'], check=True)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest='action', required=True)
    init = subs.add_parser('setup')
    init.add_argument('--steam', type=Path, default=Path.home()/'.local/share/Steam')
    for name in ['game-dir', 'proton', 'runtime', 'node-zip', 'bepinex-zip']:
        init.add_argument('--'+name, type=Path)
    subs.add_parser('deploy')
    subs.add_parser('sync')
    run = subs.add_parser('game')
    run.add_argument('--external-host', action='store_true')
    run.add_argument('--ticket')
    subs.add_parser('host').add_argument('--open', action='store_true')
    args = parser.parse_args()
    root = Path(os.environ.get('SPAI_DEV_ROOT', Path.home()/'.local/share/sea-power-commander-dev')).expanduser().absolute()
    if sys.platform != 'linux' or root.resolve() != root:
        fail('Use a real Linux directory for the developer environment.')
    if args.action == 'setup':
        setup(root,args)
        return 0
    config = configuration(root)
    if args.action == 'deploy':
        deploy(root)
        return 0
    if args.action == 'sync':
        sync(root, config)
        return 0
    if args.action == 'game':
        return launch(root, config, args.external_host, args.ticket)
    if args.open and reopen(root):
        return 0
    env = dict(os.environ, SPAI_DEV_ROOT=str(root), SEA_POWER_GAME_DIR=str(root/'Sea Power'), COMPANION_DATA_DIR=str(root/'data'),
               COMPANION_CONFIG_DIR=str(root/'config'), COMPANION_PORT=str(PORT), SPAI_DEV_INSTANCE=instance_id(root))
    env.pop('COMPANION_DISCOVERY_ROOT', None)
    with exclusive(root, 'host'):
        env['SPAI_NATIVE_SETTINGS_KEY'] = native_settings_key(root)
        return subprocess.call(['node', '--experimental-strip-types', 'companion/host/server.ts', *(['--open'] if args.open else [])], cwd=ROOT, env=env)


if __name__ == '__main__':
    sys.exit(main())
