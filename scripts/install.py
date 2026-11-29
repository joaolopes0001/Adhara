#!/usr/bin/env python3
"""Install built app for the current Linux user, preserving existing app state."""
import argparse
import fcntl
import json
import os
import shlex
import shutil
import subprocess
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1]
DEST = Path.home() / '.local/share/adhara'
APPLICATIONS = Path.home() / '.local/share/applications'
BIN = Path.home() / '.local/bin'
# Version 1.0.0 installed under another name: its folder (with the user's state), launcher and menu entry.
LEGACY_NAME = 'agent-architecture-explorer'
LEGACY_DEST = Path.home() / '.local/share' / LEGACY_NAME


def replace_tree(source, target, **options):
    """Replace ``target`` with a fresh copy of ``source``, so files from older builds do not linger."""
    staging, previous = target.with_name(target.name + '.new'), target.with_name(target.name + '.old')
    for leftover in (staging, previous):
        shutil.rmtree(leftover, ignore_errors=True)
    shutil.copytree(source, staging, **options)
    if target.exists():
        target.rename(previous)
    staging.rename(target)
    shutil.rmtree(previous, ignore_errors=True)


def legacy_server():
    """PID of a server still running from the old folder, or None.

    Its state would be moved from under it, and it would go on writing to the old path. The PID comes from its
    ``server.json`` and, in case that file is stale or missing, from the process list; a PID counts only when its
    command line names the old folder's ``server/main.py`` (as the old launcher starts it), never a reused PID, and
    never the new folder's server, which an old name that is a link to the new folder would also name.
    """
    names = {str(LEGACY_DEST / 'server/main.py'), str(LEGACY_DEST.resolve() / 'server/main.py')}
    names -= {str(DEST / 'server/main.py'), str(DEST.resolve() / 'server/main.py')}
    pids = []
    try:
        pids.append(int(json.loads((LEGACY_DEST / 'state/server.json').read_text())['pid']))
    except (OSError, ValueError, KeyError, TypeError):
        pass
    try:
        pids += [int(entry) for entry in os.listdir('/proc') if entry.isdigit()]
    except OSError:
        pass
    for pid in pids:
        try:
            arguments = Path(f'/proc/{pid}/cmdline').read_bytes().decode('utf-8', 'replace').split('\0')
        except OSError:
            continue  # Not running (or gone while listing).
        if names.intersection(arguments):
            return pid
    return None


def state_in_use(state):
    """True while a server holds the ``server.lock`` of ``state``; servers newer than 1.0.0 hold it while they run."""
    try:
        fd = os.open(state / 'server.lock', os.O_RDONLY | os.O_CLOEXEC)
    except FileNotFoundError:
        return False
    except OSError:
        return True  # It cannot be checked: the state is not moved.
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return True
    finally:
        os.close(fd)
    return False


def written_by_legacy(path):
    """True if ``path`` is a regular file that opens something in the old folder, as the 1.0.0 installer wrote it.

    Anything else at that name (a link, a file of the user's) is not ours to delete.
    """
    if path.is_symlink() or not path.is_file():
        return False
    try:
        with path.open('rb') as file:
            return (str(LEGACY_DEST) + '/').encode() in file.read(65536)
    except OSError:
        return False


def remove_legacy_entries():
    """Remove the old launcher and menu entry; called only once the new ones are written."""
    for path in (BIN / LEGACY_NAME, APPLICATIONS / f'{LEGACY_NAME}.desktop'):
        if written_by_legacy(path):
            try:
                path.unlink()
            except OSError as exc:
                print(f'Could not remove {path} ({exc.strerror or exc}); delete it by hand.')


def same_folder(first, second):
    """True if both paths reach the same folder; False if either cannot be reached."""
    try:
        return os.path.samefile(first, second)
    except OSError:
        return False


def not_a_folder(path):
    """Why ``path``, which exists, is not a folder."""
    if not path.is_symlink():
        return 'it is not a folder'
    target = os.readlink(path)
    if not os.path.exists(path):
        return f'it is a link to {target}, which does not exist (a disk that is not mounted?)'
    return f'it is a link to {target}, which is not a folder'


def migrate():
    """Move the folder of version 1.0.0 to the new place, with its state; return whether its command and menu entry go.

    Every refusal stops the installation with nothing changed. The move is a single rename within the same parent
    folder: atomic, so the state is either all in the old place or all in the new one, and nothing is copied. At the
    old name there is then a folder that holds only ``state``, a relative link to the new state, so that code of 1.0.0
    still on the machine (a clone, a reinstall of 1.0.0, an open window) reads and writes the same state and the same
    protected list. A link of the whole folder would let ``rm -r`` with a trailing slash empty the new one. When both
    folders exist nothing is moved or merged: the old one stays, with its command and menu entry.
    """
    state_link = os.path.relpath(DEST / 'state', LEGACY_DEST)
    if DEST.is_symlink() and same_folder(DEST, LEGACY_DEST):
        raise SystemExit(f'{DEST} is a link to {LEGACY_DEST}, the folder of version 1.0.0. Remove the link, which leaves '
                         f'the folder as it is, with "rm {shlex.quote(str(DEST))}", and run the installer again: it then '
                         f'moves the folder to {DEST}. Nothing was changed.')
    migrated = same_folder(LEGACY_DEST / 'state', DEST / 'state')
    if not migrated and os.path.lexists(DEST) and not DEST.is_dir():
        raise SystemExit(f'Could not install into {DEST}: {not_a_folder(DEST)}. Nothing was changed.')
    leftover = (LEGACY_DEST / 'state').is_symlink() and os.readlink(LEGACY_DEST / 'state') == state_link
    if not migrated and leftover and not os.path.exists(LEGACY_DEST / 'state'):
        return True  # The folder of an earlier move, left after the new one was deleted: its link leads to the new install.
    if not migrated and os.path.lexists(LEGACY_DEST) and not LEGACY_DEST.is_dir():
        raise SystemExit(f'Could not reach {LEGACY_DEST}, the folder of version 1.0.0: {not_a_folder(LEGACY_DEST)}. '
                         'Nothing was changed.')
    if not os.path.lexists(LEGACY_DEST):
        return True
    pid = legacy_server()
    if pid is not None:
        raise SystemExit(f'The server of version 1.0.0 is still running (PID {pid}, from {LEGACY_DEST}). Close the app '
                         f'window, stop the server with "kill {pid}" and run the installer again. Nothing was changed.')
    if migrated:
        return True
    if os.path.lexists(DEST):
        note = f'Left in place: {LEGACY_DEST}, the folder of version 1.0.0, because {DEST} already exists. Nothing was moved or merged.'
        if os.path.lexists(LEGACY_DEST / 'state/protected-paths.txt'):
            note += ' Its protected-paths.txt still counts while it is there.'
        print(note)
        return False
    if state_in_use(LEGACY_DEST / 'state'):
        raise SystemExit(f'A server is still using {LEGACY_DEST / "state"}, the state of version 1.0.0 (a server of this '
                         'version started from a clone, for example). Stop it and run the installer again. Nothing was changed.')
    try:
        os.rename(LEGACY_DEST, DEST)
    except OSError as exc:
        raise SystemExit(f'Could not move {LEGACY_DEST} to {DEST}: {exc.strerror or exc}. Nothing was changed.') from None
    try:
        os.mkdir(LEGACY_DEST)
        try:
            os.symlink(state_link, LEGACY_DEST / 'state')
        except OSError:
            os.rmdir(LEGACY_DEST)
            raise
    except OSError as exc:
        print(f'Moved {LEGACY_DEST} to {DEST}, with its state, but could not leave a link to it at the old name '
              f'({exc.strerror or exc}): code of version 1.0.0 will not find that state.')
    else:
        print(f'Moved {LEGACY_DEST} to {DEST}, with its state; {LEGACY_DEST} now holds only a link to that state.')
    return True


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description='Install Adhara, the built app, for the current Linux user under ~/.local/share/adhara, '
                    'with the adhara launcher and the aae command in ~/.local/bin and a menu entry. Run npm run build first. '
                    'Existing app state is preserved; the folder of version 1.0.0 (~/.local/share/agent-architecture-explorer) '
                    'is moved to the new place, with a link to its state left at the old name, unless the new one already exists. '
                    'Takes no arguments.')
    return parser.parse_args(argv)


def main(argv=None):
    parse_args(argv)
    if not (SOURCE / 'dist/index.html').is_file():
        raise SystemExit('Run npm run build before installing.')
    retire = migrate()
    for directory in (DEST, APPLICATIONS, BIN):
        directory.mkdir(parents=True, exist_ok=True)
    # The commands come before the copy: they open whatever DEST holds (after a move, the code of 1.0.0 that came with
    # it), so a failure in the copy still leaves a command that opens the app.
    launcher = BIN / 'adhara'
    launcher.write_text('#!/bin/sh\nexec /usr/bin/python3 ' + "'" + str(DEST / 'launch.py').replace("'", "'\\''") + "' \"$@\"\n")
    launcher.chmod(0o755)
    # A separate headless entry point never launches the desktop or personal state.
    cli = BIN / 'aae'
    quoted_cli = "'" + str(DEST / 'aae.py').replace("'", "'\\''") + "'"
    cli.write_text('#!/bin/sh\nexec /usr/bin/python3 -B ' + quoted_cli + ' "$@"\n')
    cli.chmod(0o755)
    desktop = APPLICATIONS / 'adhara.desktop'
    desktop.write_text('[Desktop Entry]\nVersion=1.0\nType=Application\nName=Adhara\nComment=Explore references, memory and files of AI agents\nComment[pt_BR]=Explore referências, memórias e arquivos de agentes de IA\nExec="' + str(launcher) + '"\nIcon=' + str(DEST / 'icon.svg') + '\nTerminal=false\nCategories=Development;\nKeywords=agent;architecture;memory;graph;\nKeywords[pt_BR]=agentes;arquitetura;memória;grafo;\nStartupWMClass=adhara\nStartupNotify=true\n')
    desktop.chmod(0o644)
    # state/ is never touched: only the build output and the server code are replaced.
    replace_tree(SOURCE / 'dist', DEST / 'dist')
    # The launcher accepts only a server of its own version: it is copied before the server and swapped in right
    # after, so a failed copy never leaves one version's launcher with the other's server.
    shutil.copy2(SOURCE / 'scripts/launch.py', DEST / 'launch.py.new')
    replace_tree(SOURCE / 'server', DEST / 'server', ignore=shutil.ignore_patterns('__pycache__'))
    os.replace(DEST / 'launch.py.new', DEST / 'launch.py')
    shutil.copy2(SOURCE / 'scripts/aae.py', DEST / 'aae.py')
    shutil.copy2(SOURCE / 'public/icon.svg', DEST / 'icon.svg')
    if retire:
        remove_legacy_entries()
    if shutil.which('desktop-file-validate'):
        subprocess.run(['desktop-file-validate', str(desktop)], check=True)
    if shutil.which('update-desktop-database'):
        subprocess.run(['update-desktop-database', str(APPLICATIONS)], check=True)
    print(f'Installed: {DEST}\nMenu: {desktop}\nCommand: {launcher}\nCLI: {cli}')


if __name__ == '__main__':
    main()
