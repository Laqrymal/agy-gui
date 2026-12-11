"""Run with python3 tests/installer-privacy.py (uses a synthetic app bundle)."""
import os
from pathlib import Path
import pwd
import socket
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
            (payload / 'package.json').touch()

            custom_tmpdir = '/var/folders/zz/agy-privacy-tmpdir-test/'
            env = {**os.environ, 'TMPDIR': custom_tmpdir}

            def check():
                return subprocess.run(
                    [sys.executable, checker, app],
                    capture_output=True,
                    env=env,
                ).returncode

            self.assertEqual(check(), 0)

            cases = [
                ('dist/path.js', b'/Users/test-builder/private-workspace'),
                ('dist/path-ci.js', b'/users/test-builder/private-workspace'),
                ('dist/home-ci.js', str(Path.home()).lower().encode('utf-8')),
                ('dist/encoded.js', str(Path.home()).encode('utf-16le')),
                ('dist/encoded-ci.js', str(Path.home()).lower().encode('utf-16le')),
                ('dist/tmpdir-trimmed.js', custom_tmpdir.rstrip('/').encode('utf-8')),
                ('electron/ghp.js', b'ghp_' + b'X' * 36),
                ('electron/github-pat.js', b'github_pat_' + b'A' * 36),
                ('electron/anthropic.js', b'sk-ant-' + b'A' * 24),
                ('electron/google-oauth.js', b'ya29.' + b'A' * 24),
                ('electron/google-refresh.js', b'1//0' + b'A' * 24),
                ('electron/npm.js', b'npm_' + b'A' * 36),
                ('node_modules/.npmrc', b'test'),
                ('node_modules/.package-lock.json', b'{"lockfileVersion":3}'),
                ('index.html', b'<!doctype html>'),
                ('unexpected-export.txt', b'test'),
            ]

            pw_name = pwd.getpwuid(os.getuid()).pw_name.strip()
            generic = {
                'localhost', 'localhost.localdomain', 'root', 'runner',
                'admin', 'administrator', 'user', 'users', 'guest', 'owner',
                'staff', 'test', 'tester', 'build', 'builder', 'node', 'code',
                'main', 'data', 'docs', 'core', 'home', 'local', 'macos', 'apple',
                'macbook', 'imac', 'mini', 'studio', 'darwin', 'ubuntu', 'linux',
                'electron', 'chromium', 'default', 'system', 'work', 'dev', 'prod',
            }
            if len(pw_name) >= 4 and pw_name.lower() not in generic:
                cases.append(('dist/pw-name.js', f'author: "{pw_name}"'.encode('utf-8')))
                # Identifier-embedded occurrences should not false-positive.
                safe_file = payload / 'dist/identifier.js'
                safe_file.write_bytes(f'const my{pw_name}Helper = 1;'.encode('utf-8'))
                self.assertEqual(check(), 0)
                safe_file.unlink()

            hostname = socket.gethostname()
            bare_host = hostname.split('.')[0] if '.' in hostname else ''
            if len(bare_host) >= 5 and bare_host.lower() not in generic:
                cases.append(('dist/bare-host.js', bare_host.encode('utf-8')))

            for name, value in cases:
                with self.subTest(name=name):
                    file = payload / name
                    file.write_bytes(value)
                    self.assertNotEqual(check(), 0)
                    file.unlink()

            (payload / 'dist/external').symlink_to('/tmp')
            self.assertNotEqual(check(), 0)


if __name__ == '__main__':
    unittest.main()
