"""Keep one verified pre-change backup of the packaged macOS app."""
import ctypes
import os
from pathlib import Path
import plistlib
import subprocess
from tempfile import TemporaryDirectory


def backup(project):
    live = project / "release/AGY-darwin-arm64/AGY.app"
    if not live.exists():
        print("No packaged app yet. Keeping any existing backup.")
        return

    contents = live / "Contents"
    try:
        with (contents / "Info.plist").open("rb") as stream:
            info = plistlib.load(stream)
    except (OSError, plistlib.InvalidFileException, ValueError) as exc:
        raise SystemExit(
            f"Incomplete or unreadable AGY release ({exc}). Keeping the previous backup."
        ) from None
    if (not isinstance(info, dict)
            or info.get("CFBundleIdentifier") != "com.local.agy-tui"
            or not os.access(contents / "MacOS/AGY", os.X_OK)
            or not (contents / "Resources/app/dist/index.html").is_file()
            or not (contents / "Resources/app/dist-server/server/index.js").is_file()
            or not (contents / "Resources/app/electron/main.mjs").is_file()):
        raise SystemExit("Incomplete AGY release. Keeping the previous backup.")

    latest = project / "backups/latest/AGY.app"
    latest.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=latest.parent, prefix=".staging-") as temp:
        staged = Path(temp) / "AGY.app"
        subprocess.run(["/bin/cp", "-cRp", live, staged], check=True)
        subprocess.run(["/usr/bin/diff", "-qr", "--no-dereference", live, staged], check=True)
        if latest.exists():
            # Atomically exchange the two bundles on the same macOS volume.
            # TemporaryDirectory then removes the superseded copy, not the new one.
            swap = ctypes.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True).renamex_np
            swap.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
            if swap(os.fsencode(staged), os.fsencode(latest), 0x2):  # RENAME_SWAP
                errno = ctypes.get_errno()
                raise OSError(errno, os.strerror(errno))
        else:
            staged.rename(latest)
    print(f"Verified app backup: {latest}")


if __name__ == "__main__":
    backup(Path(__file__).resolve().parents[1])
