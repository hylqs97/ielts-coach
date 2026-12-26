"""Offline sync tests. Both source packages and Codex home live in a temp directory."""

import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import sync


class SyncTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.home = self.root / 'test home'
        self.script = self.root / 'scripts/sync.py'
        self.script.parent.mkdir()
        shutil.copyfile(sync.ROOT / 'scripts/sync.py', self.script)
        for source in sync.FILES.values():
            path = self.root / source
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(sync.ROOT / source, path)
        self.key = 'skills/ielts-writing/SKILL.md'
        self.dest = self.home / self.key
        self.source = self.root / sync.FILES[self.key]

    def run_sync(self, *flags, code=0):
        result = subprocess.run(
            [sys.executable, str(self.script), '--home', str(self.home), *flags],
            capture_output=True, text=True, cwd=self.root,
        )
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        return result.stdout + result.stderr

    def test_check_and_apply_only_managed_files(self):
        for extra in ('.env', 'misc.md', '__pycache__/cache.pyc', 'agents/local.yaml'):
            path = self.source.parent / extra
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(b'unmanaged')
        self.run_sync(code=1)
        self.run_sync('--check', code=1)
        self.run_sync('--force', code=2)
        self.assertFalse(self.home.exists())
        self.run_sync('--apply')
        expected = set(sync.FILES) | {sync.MANIFEST}
        files = {p.relative_to(self.home).as_posix() for p in self.home.rglob('*') if p.is_file()}
        self.assertEqual(files, expected)
        self.run_sync('--apply')
        self.run_sync('--check')
        self.assertFalse((self.home / '.ielts-coach/backups').exists())

    def test_conflicts_abort_everything_and_force_keeps_backup(self):
        self.dest.parent.mkdir(parents=True)
        self.dest.write_bytes(b'local customization\r\n')
        config = self.home / 'config.toml'
        config.write_bytes(b'untouched')
        self.assertIn('conflict', self.run_sync('--apply', code=2))
        self.assertFalse((self.home / 'agents').exists())
        self.assertFalse((self.home / sync.MANIFEST).exists())
        self.run_sync('--apply', '--force')
        backup, = (self.home / '.ielts-coach/backups').iterdir()
        self.assertEqual((backup / self.key).read_bytes(), b'local customization\r\n')
        self.assertEqual(self.dest.read_bytes(), self.source.read_bytes())
        self.assertEqual(config.read_bytes(), b'untouched')
        self.run_sync('--check')

    def test_track_existing_then_update_and_protect_later_edits(self):
        self.source.write_bytes(b'original\n')
        self.dest.parent.mkdir(parents=True)
        self.dest.write_bytes(b'original\r\n')
        self.run_sync('--apply')
        self.assertEqual(self.dest.read_bytes(), b'original\r\n')
        self.source.write_bytes(b'upstream')
        self.assertIn('update', self.run_sync('--check', code=1))
        self.run_sync('--apply')
        backup, = (self.home / '.ielts-coach/backups').iterdir()
        self.assertEqual((backup / self.key).read_bytes(), b'original\r\n')
        self.assertEqual(self.dest.read_bytes(), b'upstream')
        self.dest.write_bytes(b'edited')
        self.run_sync('--apply', code=2)
        self.assertEqual(self.dest.read_bytes(), b'edited')

    def test_bad_package_and_path_escape(self):
        self.source.unlink()
        self.run_sync('--apply', '--force', code=2)
        self.assertFalse(self.home.exists())
        self.source.write_bytes(b'restored')
        outside = self.root / 'outside'
        outside.write_bytes(b'guard')
        manifest = self.home / sync.MANIFEST
        manifest.parent.mkdir(parents=True)
        manifest.write_text(json.dumps({'../outside': 'unused'}))
        self.run_sync('--apply')
        self.assertEqual(outside.read_bytes(), b'guard')
        self.home = self.root / 'child/../outside'
        self.assertIn('traversal', self.run_sync('--apply', '--force', code=2))

    def test_incomplete_package_cannot_replace_working_install(self):
        self.run_sync('--apply')
        old = self.dest.read_bytes()
        self.source.write_bytes(b'new version')
        (self.root / '.agents/skills/ielts-strategy/references/notebook.md').unlink()
        self.run_sync('--apply', '--force', code=2)
        self.assertEqual(self.dest.read_bytes(), old)

    def test_reject_hardlinked_file(self):
        self.dest.parent.mkdir(parents=True)
        self.dest.hardlink_to(self.source)
        self.run_sync('--apply', '--force', code=2)
        self.assertFalse((self.home / sync.MANIFEST).exists())

    def test_reject_linked_directory(self):
        outside = self.root / 'outside'
        outside.mkdir()
        self.home.mkdir()
        try:
            (self.home / 'skills').symlink_to(outside, target_is_directory=True)
        except OSError as error:
            if sys.platform != 'win32':
                self.skipTest(f'No symlink privileges: {error}')
            subprocess.run([
                'powershell.exe', '-NoProfile', '-Command',
                'New-Item -ItemType Junction -Path skills -Target ../outside -ErrorAction Stop | Out-Null',
            ], cwd=self.home, check=True)
        self.run_sync('--apply', '--force', code=2)
        self.assertEqual(list(outside.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
