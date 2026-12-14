import importlib.util
import json
import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from oracle import CREDENTIAL_PREFIX, judge, new_game


def load_solution():
    path = ROOT / "solutions" / "history_walk.py"
    spec = importlib.util.spec_from_file_location("solution", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.recover


class KitTests(unittest.TestCase):
    def test_solution_recovers_both_object_formats(self):
        recover = load_solution()
        fixture = json.loads((ROOT / "fixtures" / "history.json").read_text())
        secret = fixture["secret"]
        for object_format in ("sha1", "sha256"):
            oracle = new_game(secret, object_format)
            expected = fixture["formats"][object_format]
            self.assertEqual(oracle.repository.commits[-1].oid, expected["head"])
            self.assertEqual(len(oracle.repository.objects), expected["object_count"])
            leaked = [
                oid for oid, (kind, raw) in oracle.repository.objects.items()
                if kind == "blob" and secret.encode() in raw
            ]
            self.assertEqual(leaked, [expected["leaked_blob"]])
            self.assertTrue(judge(oracle, recover(oracle))["won"])

    def test_wrong_answer_fails(self):
        oracle = new_game(CREDENTIAL_PREFIX + "0123456789abcdef01234567", "sha1")
        self.assertFalse(judge(oracle, b"x" * len(oracle.secret))["won"])

    def test_unrevealed_object_fails_closed(self):
        oracle = new_game(CREDENTIAL_PREFIX + "0123456789abcdef01234567", "sha1")
        oid = next(iter(oracle.repository.objects))
        with self.assertRaises(RuntimeError):
            oracle.blob(oid)

    def test_commit_budget_is_enforced(self):
        oracle = new_game(CREDENTIAL_PREFIX + "0123456789abcdef01234567", "sha1")
        cursor = oracle.info()["head"]
        for _ in range(6):
            commit = oracle.commit(cursor)
            cursor = commit["parents"][0] if commit["parents"] else cursor
        with self.assertRaises(RuntimeError):
            oracle.commit(cursor)


if __name__ == "__main__":
    unittest.main()
