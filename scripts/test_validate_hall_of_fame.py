"""Exercise the data-validation workflow's command without network access."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).with_name("validate-hall-of-fame.py").resolve()
MEMBER = {
    "id": "example-user",
    "name": "Example User",
    "github": "https://github.com/example-user",
    "tier": "Contributor",
}


class HallOfFameValidationTests(unittest.TestCase):
    def run_validator(self, contents=None):
        with tempfile.TemporaryDirectory() as directory:
            if contents is not None:
                Path(directory, "hall-of-fame.json").write_text(contents, encoding="utf-8")
            return subprocess.run(
                [sys.executable, str(SCRIPT)], cwd=directory,
                capture_output=True, text=True, check=False,
            )

    def assert_invalid(self, data, message):
        result = self.run_validator(json.dumps(data))
        self.assertEqual(result.returncode, 1)
        self.assertIn(message, result.stderr)

    def test_valid_entries(self):
        for data in ([], [MEMBER], [dict(MEMBER, name="Élodie")]):
            with self.subTest(data=data):
                result = self.run_validator(json.dumps(data))
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_wrong_top_level(self):
        self.assert_invalid({}, "expected an array")

    def test_non_object_entry(self):
        self.assert_invalid([None], "entry 1: expected an object")

    def test_missing_or_invalid_required_fields(self):
        for field in MEMBER:
            for value in (None, " ", 123):
                with self.subTest(field=field, value=value):
                    self.assert_invalid([dict(MEMBER, **{field: value})], f"{field} must be a non-empty string")

    def test_invalid_profile_urls(self):
        for url in ("http://github.com/example-user", "https://example.org/example-user",
                    "https://github.com/example-user/repo", "https://github.com/"):
            with self.subTest(url=url):
                self.assert_invalid([dict(MEMBER, github=url)], "HTTPS GitHub profile URL")

    def test_duplicate_id(self):
        self.assert_invalid([MEMBER, dict(MEMBER, id="EXAMPLE-USER", github="https://github.com/other-user")], "duplicate contributor id")

    def test_duplicate_profile_ignores_case_and_trailing_slash(self):
        self.assert_invalid([MEMBER, dict(MEMBER, id="other-user", github="https://github.com/Example-User/")], "duplicate GitHub profile")

    def test_bad_json(self):
        result = self.run_validator("[")
        self.assertEqual(result.returncode, 1)
        self.assertIn("hall-of-fame.json:", result.stderr)

    def test_missing_file(self):
        result = self.run_validator()
        self.assertEqual(result.returncode, 1)
        self.assertIn("hall-of-fame.json:", result.stderr)


if __name__ == "__main__":
    unittest.main()
