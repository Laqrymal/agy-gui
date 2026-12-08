"""Run with python3 tests/installer-privacy.py (uses a synthetic app bundle)."""
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


class InstallerPrivacyTest(unittest.TestCase):
    def test_release_gate(self):
        checker = Path(__file__).resolve().parents[1] / 'scripts/check-installer.py'
        with TemporaryDirectory() as tmp:
            app = Path(tmp) / 'Fixture.app'
            payload = app / 'Contents/Resources/app'
            for name in ('dist', 'dist-server', 'node_modules', 'electron'):
                (payload / name).mkdir(parents=True)
            for name in ('package.json', 'index.html'):
                (payload / name).touch()

            def check():
                return subprocess.run([sys.executable, checker, app], capture_output=True).returncode

            self.assertEqual(check(), 0)
            for name, value in [
                ('dist/path.js', b'/Users/test-builder/private-workspace'),
                ('dist/encoded.js', str(Path.home()).encode('utf-16le')),
                ('electron/token.js', b'ghp_' + b'X' * 36),
                ('node_modules/.npmrc', b'test'),
                ('unexpected-export.txt', b'test'),
            ]:
                with self.subTest(name=name):
                    file = payload / name
                    file.write_bytes(value)
                    self.assertNotEqual(check(), 0)
                    file.unlink()
            (payload / 'dist/external').symlink_to('/tmp')
            self.assertNotEqual(check(), 0)


if __name__ == '__main__':
    unittest.main()
