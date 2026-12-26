"""Check or install the IELTS Coach skills and agent without changing Codex settings."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
from datetime import datetime


ROOT = Path(__file__).absolute().parents[1]
PACKAGES = {
    'ielts-listening': (),
    'ielts-reading': (),
    'ielts-speaking': ('references/rubric.md',),
    'ielts-writing': ('references/rubric.md',),
    'ielts-strategy': ('scripts/plan.py', 'references/sources.md', 'references/stages.md', 'references/notebook.md'),
}
FILES = {
    f'skills/{name}/{file}': f'.agents/skills/{name}/{file}'
    for name, extras in PACKAGES.items()
    for file in ('SKILL.md', 'agents/openai.yaml', *extras)
}
FILES['agents/ielts-coach.toml'] = '.codex/agents/ielts-coach.toml'
MANIFEST = '.ielts-coach/manifest.json'


def guard(path, *, directory=False):
    """Reject links, junctions and non-files, including in existing parent directories."""
    if '..' in path.parts:
        raise ValueError(f'Parent traversal not allowed: {path}')
    for part in (*reversed(path.parents), path):
        try:
            info = part.lstat()
        except FileNotFoundError:
            return False
        attributes = getattr(info, 'st_file_attributes', 0)
        if stat.S_ISLNK(info.st_mode) or attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f'Linked path not allowed: {part}')
        if part == path and not directory:
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise ValueError(f'Expected an unlinked regular file: {part}')
        elif not stat.S_ISDIR(info.st_mode):
            raise ValueError(f'Expected a directory: {part}')
    return True


def read(path):
    return path.read_bytes() if guard(path) else None


def digest(data):
    return hashlib.sha256(data.replace(b'\r\n', b'\n')).hexdigest()


def replace(path, expected, data):
    if read(path) != expected:
        raise ValueError(f'Changed during install, check again: {path}')
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        with tmp:
            tmp.write(data)
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def sync(home, apply, force, root=ROOT):
    manifest = home / MANIFEST
    previous = read(manifest)
    known = {} if previous is None else json.loads(previous)
    if not isinstance(known, dict):
        raise ValueError(f'Invalid manifest: {manifest}')

    fingerprints = {}
    changes = {}
    conflicts = 0
    for name, source in FILES.items():
        new = read(root / source)
        if not new:
            raise ValueError(f'Package file missing or empty: {source}')
        fingerprints[name] = digest(new)
        old = read(home / name)
        if old is None:
            status = 'add'
        elif digest(old) == fingerprints[name]:
            continue
        elif digest(old) == known.get(name):
            status = 'update'
        else:
            status = 'conflict'
            conflicts += 1
        print(f'{status:8} {name}')
        changes[name] = (old, new)

    print(f'{len(FILES)} checked, {len(changes)} different, {conflicts} conflicts')
    if not apply:
        return int(bool(changes))
    if conflicts and not force:
        raise ValueError('No changes made. Review conflicts before using --apply --force.')

    state = (json.dumps(fingerprints, indent=2, sort_keys=True) + '\n').encode()
    if previous != state:
        changes[MANIFEST] = (previous, state)
    if any(old is not None for old, _ in changes.values()):
        folder = home / '.ielts-coach/backups'
        guard(folder, directory=True)
        folder.mkdir(parents=True, exist_ok=True)
        backup = Path(tempfile.mkdtemp(prefix=datetime.now().strftime('%Y%m%d-%H%M%S-'), dir=folder))
        print('Backup:', backup)
        for name, (old, _) in changes.items():
            if old is not None:
                replace(backup / name, None, old)
    for name, (old, new) in changes.items():
        replace(home / name, old, new)
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--home', type=Path, default=Path.home() / '.codex', help='Codex root directory')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--check', action='store_true', help='Report differences only (default)')
    mode.add_argument('--apply', action='store_true', help='Install files and track their hashes')
    parser.add_argument('--force', action='store_true', help='Also replace conflicting files after backup')
    args = parser.parse_args()
    if args.force and not args.apply:
        parser.error('--force requires --apply')
    try:
        return sync(args.home.expanduser().absolute(), args.apply, args.force)
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
