"""Check the staged app for build-host paths, private files and credential-shaped data.

Vendor copyright/author notices and generic OS paths are expected. This is a
release check, not proof that arbitrary content contains no identifying data.
"""
import json
import mmap
import os
from pathlib import Path
import pwd
import re
import socket
import sys


GENERIC_MARKERS = {
    "localhost", "localhost.localdomain", "root", "runner",
    "admin", "administrator", "user", "users", "guest", "owner",
    "staff", "test", "tester", "build", "builder", "node", "code",
    "main", "data", "docs", "core", "home", "local", "macos", "apple",
    "macbook", "imac", "mini", "studio", "darwin", "ubuntu", "linux",
    "electron", "chromium", "default", "system", "work", "dev", "prod",
}
IDENT_ASCII = frozenset(b"abcdefghijklmnopqrstuvwxyz0123456789_")
TOKEN_PREFIX_GUARD = frozenset(b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
CHUNK_SIZE = 4 * 1024 * 1024
OVERLAP = 2048


def _has_word_match(buf, needle, step):
    start = 0
    nlen = len(needle)
    blen = len(buf)
    while True:
        idx = buf.find(needle, start)
        if idx == -1:
            return False
        before_ok = True
        if idx >= step:
            if step == 1:
                before_ok = buf[idx - 1] not in IDENT_ASCII
            else:
                b0, b1 = buf[idx - 2], buf[idx - 1]
                before_ok = not ((b1 == 0 and b0 in IDENT_ASCII) or (b0 == 0 and b1 in IDENT_ASCII))
        after_ok = True
        end = idx + nlen
        if end + step <= blen:
            if step == 1:
                after_ok = buf[end] not in IDENT_ASCII
            else:
                b0, b1 = buf[end], buf[end + 1]
                after_ok = not ((b1 == 0 and b0 in IDENT_ASCII) or (b0 == 0 and b1 in IDENT_ASCII))
        if before_ok and after_ok:
            return True
        start = idx + 1


def _scrub_public_package_metadata(raw_bytes):
    """Strip public author/repository metadata from package.json before bare-username checks."""
    try:
        parsed = json.loads(raw_bytes.decode("utf-8"))
    except Exception:
        return None
    if not isinstance(parsed, dict):
        return None
    scrubbed = {k: v for k, v in parsed.items() if k not in ("author", "repository")}
    return json.dumps(scrubbed).encode("utf-8")


def _scan_file(data, sub_needles, word_needles, check_user_path, user_path_re, credential_re):
    size = len(data)
    offset = 0
    while offset < size:
        end = min(size, offset + CHUNK_SIZE)
        raw = data[offset:end]
        lowered = raw.lower()
        for needle in sub_needles:
            if lowered.find(needle) != -1:
                return "identifier"
        for needle, step in word_needles:
            if _has_word_match(lowered, needle, step):
                return "identifier"
        if check_user_path and user_path_re.search(raw):
            return "user_path"
        for m in credential_re.finditer(raw):
            if m.group(0).startswith(b"-----BEGIN") or m.start() == 0 or raw[m.start() - 1] not in TOKEN_PREFIX_GUARD:
                return "credential"
        if end == size:
            break
        offset = end - OVERLAP
    return None


def audit(app):
    app = app.resolve(strict=True)
    payload = app / "Contents/Resources/app"
    allowed = {"dist", "dist-server", "electron", "package.json", "node_modules"}
    if {p.name for p in payload.iterdir()} != allowed:
        raise SystemExit("Unexpected or missing app payload entries; review the packaged release.")

    account = pwd.getpwuid(os.getuid())
    tmpdir = os.environ.get("TMPDIR", "")
    tmpdir_trimmed = tmpdir.rstrip("/")
    hostname = socket.gethostname()
    bare_hostname = hostname.split(".")[0] if "." in hostname else ""
    gecos = account.pw_gecos.split(",")[0].strip()

    substring_markers = {
        str(Path.home()),
        str(Path.cwd()),
        tmpdir,
        tmpdir_trimmed,
        gecos,
        hostname,
        bare_hostname,
    }
    substring_markers = {
        s for s in substring_markers
        if len(s) >= 5
        and s.lower() not in GENERIC_MARKERS
        and s.rstrip("/") not in ("/tmp", "/private/tmp")
    }

    sub_needles = []
    filename_sub_needles = []
    for marker in substring_markers:
        low = marker.lower()
        utf8_low = low.encode("utf-8")
        filename_sub_needles.append(utf8_low)
        for encoding in ("utf-8", "utf-16le", "utf-16be"):
            sub_needles.append(low.encode(encoding))

    word_needles = []
    filename_word_needles = []
    pw_name = account.pw_name.strip()
    if len(pw_name) >= 4 and pw_name.lower() not in GENERIC_MARKERS:
        low_pw = pw_name.lower()
        filename_word_needles.append((low_pw.encode("utf-8"), 1))
        word_needles.append((low_pw.encode("utf-8"), 1))
        word_needles.append((low_pw.encode("utf-16le"), 2))
        word_needles.append((low_pw.encode("utf-16be"), 2))

    private_names = {
        ".git", ".gemini", ".codex", ".ssh", ".aws", ".npmrc", ".env",
        ".DS_Store", ".zsh_history", ".bash_history", "auth.json", "gui-settings.json",
        "Cookies", "Login Data", "Local Storage", "IndexedDB", "Local State",
        ".vite-temp", ".package-lock.json",
    }
    credential = re.compile(
        rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\s+[A-Za-z0-9+/=]{48,}|"
        rb"gh[pousr]_[A-Za-z0-9]{36,}|"
        rb"github_pat_[A-Za-z0-9_]{36,}|"
        rb"sk-(?:proj-|svcacct-)[A-Za-z0-9_-]{32,}|"
        rb"sk-ant-[A-Za-z0-9_-]{20,}|"
        rb"sk-[A-Za-z0-9]{40,}|"
        rb"ya29\.[A-Za-z0-9_-]{20,}|"
        rb"1//0[A-Za-z0-9_-]{20,}|"
        rb"npm_[A-Za-z0-9]{36,}|"
        rb"AIza[0-9A-Za-z_-]{35}|"
        rb"AKIA[0-9A-Z]{16}\b"
    )
    user_path = re.compile(
        rb"/Users/[A-Za-z0-9_.-]+/|/home/[A-Za-z0-9_.-]+/|[A-Za-z]:\\+Users\\+[A-Za-z0-9_.-]+\\+",
        re.IGNORECASE,
    )
    total = 0
    for directory, dirs, files in os.walk(app):
        for name in dirs + files:
            path = Path(directory, name)
            rel = path.relative_to(app)
            rel_lower = os.fsencode(rel).lower()
            if (any(n in rel_lower for n in filename_sub_needles)
                    or any(_has_word_match(rel_lower, n, step) for n, step in filename_word_needles)):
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
            check_user_path = path.is_relative_to(payload) and not path.is_relative_to(payload / "node_modules")
            with path.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
                if path == payload / "package.json":
                    # Still scan full package.json for substring markers, user paths, and credentials;
                    # only exempt bare pw_name inside public author/repository metadata.
                    finding = _scan_file(data, sub_needles, [], check_user_path, user_path, credential)
                    if not finding and word_needles:
                        scrubbed = _scrub_public_package_metadata(data[:])
                        target = scrubbed if scrubbed is not None else data
                        finding = _scan_file(target, [], word_needles, False, user_path, credential)
                else:
                    finding = _scan_file(data, sub_needles, word_needles, check_user_path, user_path, credential)
                if finding == "identifier":
                    raise SystemExit(f"Build-host identifier in {rel}")
                if finding == "user_path":
                    raise SystemExit(f"Absolute user-directory path in AGY code: {rel}")
                if finding == "credential":
                    raise SystemExit(f"Possible credential in {rel} (value not printed)")
    print(f"Privacy checks passed for {total} app files.")


if __name__ == "__main__":
    audit(Path(sys.argv[1]))
