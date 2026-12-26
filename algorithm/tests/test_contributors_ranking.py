import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "contributors_ranking.py"
)


def contributor(additions=0, deletions=0, commits=0):
    return {
        "total_additions": additions,
        "total_deletions": deletions,
        "total_commits": commits,
    }


class ContributorRankingTests(unittest.TestCase):

    def run_ranking(self, dataset, commands="exit\n", *, expected_exit_code=0):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "owasp_global_stats.json"

            path.write_text(
                json.dumps(dataset),
                encoding="utf-8",
            )

            result = subprocess.run(
                [sys.executable, str(SCRIPT)],
                cwd=directory,
                input=commands,
                capture_output=True,
                text=True,
                timeout=15,
            )

            self.assertEqual(
                result.returncode, expected_exit_code, result.stderr
            )
            self.assertEqual(result.stderr, "")

            return result.stdout

    def test_empty_dataset(self):
        output = self.run_ranking({}, expected_exit_code=1)
        self.assertIn(
            "No contributors found", output
        )

    def test_organization_only(self):
        output = self.run_ranking(
            {"OWASPFoundation": contributor(100, 20, 5)},
            expected_exit_code=1,
        )
        self.assertIn(
            "No contributors found", output
        )

    def test_zero_line_contributor(self):
        output = self.run_ranking(
            {"alice": contributor(commits=3)},
            "alice\nexit\n",
        )
        self.assertIn("100.0%", output)
        self.assertIn("Tier : No Certificate", output)

    def test_multiple_zero_line_contributors(self):
        output = self.run_ranking({
            "alice": contributor(commits=3),
            "bob": contributor(commits=5),
        })
        self.assertIn(
            "No eligible contributors", output
        )
        self.assertIn("100.0%", output)

    def test_normal_contributor(self):
        output = self.run_ranking(
            {"alice": contributor(100, 20, 5)},
            "alice\nexit\n",
        )
        self.assertIn("1.000000", output)
        self.assertIn("Highest contributor tier", output)

    def test_mixed_population(self):
        output = self.run_ranking(
            {
                "alice": contributor(100, 20, 5),
                "bob": contributor(commits=3),
            },
            "alice\nbob\nexit\n",
        )
        self.assertIn("50.0%", output)
        self.assertIn("Tier : No Certificate", output)
        self.assertIn("Highest contributor tier", output)

    def test_unknown_username(self):
        output = self.run_ranking(
            {"alice": contributor(100, 20, 5)},
            "unknown-user\nexit\n",
        )
        self.assertIn(
            "was not found in the dataset", output
        )

    def test_outlier_classification(self):
        dataset = {
            f"user-{i}": contributor(100, 20, 5)
            for i in range(20)
        }

        dataset["outlier"] = contributor(
            10000000, 1000000, 10000
        )

        output = self.run_ranking(
            dataset,
            "outlier\nexit\n",
        )

        self.assertIn(
            "Exceptional contributor", output
        )


if __name__ == "__main__":
    unittest.main()
