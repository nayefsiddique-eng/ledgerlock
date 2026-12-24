"""Create submission/ledgerlock_clean_source.zip from git-tracked files, excluding submission/*.zip."""
from __future__ import annotations

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_ZIP = ROOT / "submission" / "ledgerlock_clean_source.zip"


def main() -> int:
    OUT_ZIP.parent.mkdir(parents=True, exist_ok=True)
    if OUT_ZIP.exists():
        OUT_ZIP.unlink()
    cmd = [
        "git",
        "-C",
        str(ROOT),
        "archive",
        "--format=zip",
        f"--output={OUT_ZIP}",
        "HEAD",
        "--",
        ".",
        ":(exclude)submission/*.zip",
    ]
    subprocess.run(cmd, check=True)
    print(f"Built {OUT_ZIP} ({OUT_ZIP.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
