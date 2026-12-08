"""Check the staged app for build-host paths, private files and credential-shaped data.

Vendor copyright/author notices and generic OS paths are expected. This is a
release check, not proof that arbitrary content contains no identifying data.
"""
import mmap
import os
from pathlib import Path
import pwd
import re
import socket
import sys


def audit(app):
    app = app.resolve(strict=True)
    payload = app / "Contents/Resources/app"
    allowed = {"dist", "dist-server", "electron", "index.html", "package.json", "node_modules"}
    if {p.name for p in payload.iterdir()} != allowed:
        raise SystemExit("Unexpected or missing app payload entries; review the packaged release.")

    account = pwd.getpwuid(os.getuid())
    markers = {str(Path.home()), str(Path.cwd()), os.environ.get("TMPDIR", ""),
               account.pw_gecos.split(",")[0], socket.gethostname()}
    markers -= {"localhost", "localhost.localdomain", "root", "runner"}
    markers = {s for s in markers if len(s) >= 5 and s not in ("/tmp/", "/private/tmp")}
    needles = [s.encode(encoding) for s in markers for encoding in ("utf-8", "utf-16le", "utf-16be")]
    private_names = {".git", ".gemini", ".codex", ".ssh", ".aws", ".npmrc", ".env",
                     ".DS_Store", ".zsh_history", ".bash_history", "auth.json", "gui-settings.json",
                     "Cookies", "Login Data", "Local Storage", "IndexedDB", "Local State", ".vite-temp"}
    credential = re.compile(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\s+[A-Za-z0-9+/=]{48,}|"
                            rb"gh[pousr]_[A-Za-z0-9]{36,}|sk-proj-[A-Za-z0-9_-]{32,}|"
                            rb"AIza[0-9A-Za-z_-]{35}|AKIA[0-9A-Z]{16}\b")
    user_path = re.compile(rb"/Users/[A-Za-z0-9_.-]+/|/home/[A-Za-z0-9_.-]+/|[A-Za-z]:\\+Users\\+[A-Za-z0-9_.-]+\\+")
    total = 0
    for directory, dirs, files in os.walk(app):
        for name in dirs + files:
            path = Path(directory, name)
            rel = path.relative_to(app)
            if any(n in os.fsencode(rel) for n in needles):
                raise SystemExit("Build-host identifier in an app filename")
            if name in private_names or name.startswith(".env."):
                raise SystemExit(f"Unexpected private or development file: {rel}")
            if path.is_symlink():
                target = os.readlink(path)
                if os.path.isabs(target) or not path.resolve().is_relative_to(app):
                    raise SystemExit(f"Non-portable bundle symlink: {rel}")
                continue
            if not path.is_file():
                continue
            total += 1
            if not path.stat().st_size:
                continue
            with path.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
                if any(data.find(n) != -1 for n in needles):
                    raise SystemExit(f"Build-host identifier in {rel}")
                if path.is_relative_to(payload) and not path.is_relative_to(payload / "node_modules") and user_path.search(data):
                    raise SystemExit(f"Absolute user-directory path in AGY code: {rel}")
                if credential.search(data):
                    raise SystemExit(f"Possible credential in {rel} (value not printed)")
    print(f"Privacy checks passed for {total} app files.")


if __name__ == "__main__":
    audit(Path(sys.argv[1]))
