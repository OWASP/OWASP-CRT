"""Validate the Hall of Fame data consumed by the About page."""

import json
import re
import sys
from pathlib import Path


PROFILE = re.compile(r"https://github\.com/[A-Za-z0-9-]+/?")
REQUIRED = ("id", "name", "github", "tier")


def validate(data):
    if not isinstance(data, list):
        raise ValueError("expected an array of contributors")

    ids = set()
    profiles = set()
    for index, entry in enumerate(data, start=1):
        if not isinstance(entry, dict):
            raise ValueError(f"entry {index}: expected an object")
        for field in REQUIRED:
            value = entry.get(field)
            if not isinstance(value, str) or not value.strip():
                raise ValueError(f"entry {index}: {field} must be a non-empty string")

        if not PROFILE.fullmatch(entry["github"]):
            raise ValueError(f"entry {index}: github must be an HTTPS GitHub profile URL")

        contributor_id = entry["id"].strip().lower()
        profile = entry["github"].rstrip("/").lower()
        if contributor_id in ids:
            raise ValueError(f"entry {index}: duplicate contributor id {entry['id']!r}")
        if profile in profiles:
            raise ValueError(f"entry {index}: duplicate GitHub profile {entry['github']!r}")
        ids.add(contributor_id)
        profiles.add(profile)


def main():
    path = Path("hall-of-fame.json")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        validate(data)
    except (OSError, UnicodeError, ValueError) as exc:
        print(f"{path}: {exc}", file=sys.stderr)
        return 1
    print(f"{path}: validated {len(data)} contributors")
    return 0


if __name__ == "__main__":
    sys.exit(main())
