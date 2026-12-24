"""Standalone offline verifier for LEDGERLOCK Payment Passports.

Usage:
    python scripts/verify_passport.py path/to/passport.json
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.common.passport import verify_payment_passport


def main() -> None:
    if len(sys.argv) < 2:
        print("Usage: python scripts/verify_passport.py <passport.json>", file=sys.stderr)
        sys.exit(2)

    p_path = Path(sys.argv[1])
    passport = json.loads(p_path.read_text(encoding="utf-8-sig"))
    result = verify_payment_passport(passport)
    print(json.dumps(result, indent=2))
    if not result["valid"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
