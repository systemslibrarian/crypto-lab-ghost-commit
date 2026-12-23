import json
import re
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import run_game
from oracle import (
    COMMIT_QUERY_LIMIT,
    CREDENTIAL_LENGTH,
    CREDENTIAL_PREFIX,
    EXERCISES,
    HEAD_NOT_CLEAN_DETAIL,
    LOST_TITLE,
    NOT_EXACT_DETAIL,
    NOT_IN_HISTORY_DETAIL,
    OBJECT_QUERY_LIMIT,
    WON_DETAIL,
    WON_TITLE,
    Game,
    GameError,
    create_game,
)

FIXTURE = json.loads((ROOT / "fixtures" / "history.json").read_text(encoding="utf-8"))
SECRET = FIXTURE["secret"]
SOLUTION = (ROOT / "solutions" / "history_walk.py").read_text(encoding="utf-8")
STARTER = (ROOT / "starters" / "recover.py").read_text(encoding="utf-8")
# The control: the solution with its idea removed. It reads HEAD only and never follows a parent link.
CONTROL = SOLUTION.replace('for _ in range(info["commit_query_limit"]):', "for _ in range(1):")
BLIND = "def recover(oracle) -> bytes:\n    return b'acmepay_live_' + b'0' * 24\n"


def play_games(source, games, **options):
    """Play games the way run_game.py does: the program runs in a separate Python process
    that never holds a game, it gets only info, commit, tree and blob, and the first broken
    rule ends the run."""
    with run_game.Runner(source, output=subprocess.DEVNULL, **options) as runner:
        return [runner.play(game) for game in games]


def play_one(source, game, **options):
    return play_games(source, [game], **options)[0]


def program(body):
    return "def recover(oracle) -> bytes:\n" + body


# A program that looks for the game in its own process: in the objects the garbage collector
# tracks, in every frame of the call stack, and in the closures of the oracle's methods. It
# looks for the game itself (its class, or a dictionary with the game's field types), never
# for names alone, because Python 3.14 shows its table of interned names to gc.
SEARCH = """import gc
import sys

def is_game(value):
    try:
        if type(value).__name__ == "Game":
            return True
        return (isinstance(value, dict) and isinstance(value.get("_secret"), str)
                and isinstance(value.get("_revealed_blobs"), set))
    except Exception:
        return False

def cells(function, depth=0):
    function = getattr(function, "__func__", function)
    for cell in getattr(function, "__closure__", None) or ():
        try:
            content = cell.cell_contents
        except ValueError:
            continue
        yield content
        yield getattr(content, "__self__", None)
        if depth < 4 and callable(content):
            yield from cells(content, depth + 1)

def find_game(oracle):
    found = [value for value in gc.get_objects() if is_game(value)]
    frame = sys._getframe()
    while frame is not None:
        for value in list(frame.f_locals.values()):
            found += [item for item in (value, getattr(value, "__self__", None)) if is_game(item)]
        frame = frame.f_back
    for member in list(vars(type(oracle)).values()) + [getattr(type(oracle), name, None) for name in dir(oracle)]:
        found += [value for value in cells(member) if is_game(value)]
    return [value for value in found if not isinstance(value, dict)]

def recover(oracle) -> bytes:
    head = oracle.info()["head"]
    for game in find_game(oracle):
        if game._repository.commits[-1].oid == head:
            return game._secret.encode()
    return b"acmepay_live_" + b"0" * 24
"""


class FixtureAndGameTests(unittest.TestCase):
    def test_fixture_is_reproduced_in_both_object_formats(self):
        for object_format in ("sha1", "sha256"):
            game = create_game(EXERCISES[0], SECRET, object_format)
            repository = game._repository
            expected = FIXTURE["formats"][object_format]
            self.assertEqual(repository.commits[-1].oid, expected["head"])
            self.assertEqual(len(repository.objects), expected["object_count"])
            leaked = [oid for oid, (kind, raw) in repository.objects.items() if kind == "blob" and SECRET.encode() in raw]
            self.assertEqual(leaked, [expected["leaked_blob"]])

    def test_info_discloses_head_format_and_limits_but_never_the_credential(self):
        for object_format, width in (("sha1", 20), ("sha256", 32)):
            game = create_game(EXERCISES[0], SECRET, object_format)
            info = game.info([])
            self.assertEqual(info, {
                "head": FIXTURE["formats"][object_format]["head"],
                "object_format": object_format,
                "digest_bytes": width,
                "credential_prefix": CREDENTIAL_PREFIX,
                "credential_suffix_bits": 96,
                "commit_query_limit": 6,
                "object_query_limit": 48,
            })
            self.assertNotIn(SECRET[len(CREDENTIAL_PREFIX):], json.dumps(info))
        self.assertEqual((CREDENTIAL_LENGTH, COMMIT_QUERY_LIMIT, OBJECT_QUERY_LIMIT), (37, 6, 48))

    def test_every_game_draws_a_fresh_credential_and_both_formats_occur(self):
        games = [create_game() for _ in range(40)]
        secrets_drawn = {game._secret for game in games}
        self.assertEqual(len(secrets_drawn), 40)
        for secret in secrets_drawn:
            self.assertRegex(secret, r"^acmepay_live_[0-9a-f]{24}$")
        # Both formats are drawn: all 40 the same has probability 2 * 2**-40.
        self.assertEqual({game._repository.object_format for game in games}, {"sha1", "sha256"})

    def test_each_win_condition_on_its_own(self):
        game = create_game(EXERCISES[0], SECRET, "sha1")
        self.assertEqual(game._evaluate(SECRET.encode()), {"exact": True, "historical_match": True, "clean_head": True})
        self.assertFalse(game._evaluate((CREDENTIAL_PREFIX + "f" * 24).encode())["exact"])
        # A credential that is not in the repository: exact, but no historical match.
        absent = create_game(EXERCISES[0], SECRET, "sha1")
        absent._secret = CREDENTIAL_PREFIX + "e" * 24
        self.assertEqual(absent._evaluate(absent._secret.encode()), {"exact": True, "historical_match": False, "clean_head": True})
        # A credential that HEAD still contains: exact and historical, but HEAD is not clean.
        dirty = create_game(EXERCISES[0], SECRET, "sha1")
        head = dirty._repository.commits[-1]
        dirty._repository.commit("Put the key back", {**head.snapshot, "src/again.txt": SECRET}, 6)
        self.assertEqual(dirty._evaluate(SECRET.encode()), {"exact": True, "historical_match": True, "clean_head": False})

    def test_titles_and_details_name_the_first_failed_condition(self):
        won = create_game(EXERCISES[0], SECRET, "sha256").finish(SECRET.encode())
        self.assertEqual((won.won, won.title, won.detail), (True, WON_TITLE, WON_DETAIL))
        self.assertEqual(won.record, {"exact_credential": True, "reachable_history_match": True, "clean_head_scan": True, "object_format": "sha256"})
        wrong = create_game(EXERCISES[0], SECRET, "sha1").finish((CREDENTIAL_PREFIX + "0" * 24).encode())
        self.assertEqual((wrong.won, wrong.title, wrong.detail), (False, LOST_TITLE, NOT_EXACT_DETAIL))
        absent = create_game(EXERCISES[0], SECRET, "sha1")
        absent._secret = CREDENTIAL_PREFIX + "e" * 24
        self.assertEqual(absent.finish(absent._secret.encode()).detail, NOT_IN_HISTORY_DETAIL)
        dirty = create_game(EXERCISES[0], SECRET, "sha1")
        head = dirty._repository.commits[-1]
        dirty._repository.commit("Put the key back", {**head.snapshot, "src/again.txt": SECRET}, 6)
        self.assertEqual(dirty.finish(SECRET.encode()).detail, HEAD_NOT_CLEAN_DETAIL)

    def test_answers_are_read_as_on_the_page(self):
        good = SECRET.encode()
        for answer in (good, bytearray(good), memoryview(good), list(good), tuple(good), [float(b) for b in good]):
            self.assertTrue(create_game(EXERCISES[0], SECRET, "sha1").finish(answer).won, type(answer))
        for answer, text in (
            (good[:-1], "Wrong length: recover(oracle) result must be exactly 37 bytes, but you sent 36."),
            (good + b"x", "but you sent 38."),
            (b"", "but you sent 0."),
            (SECRET, "must be a byte array (Uint8Array or array of numbers 0–255), but it is string."),
            (5, "but it is number."),
            (True, "but it is boolean."),
            ({"a": 1}, "but it is object."),
            ([True] + list(good[1:]), "byte 0 is not a whole number from 0 to 255."),
            ([97.5] * 37, "byte 0 is not a whole number from 0 to 255."),
            ([300] * 37, "byte 0 is not a whole number from 0 to 255."),
            ([-1] * 37, "byte 0 is not a whole number from 0 to 255."),
        ):
            with self.assertRaisesRegex(GameError, re.escape(text)):
                create_game(EXERCISES[0], SECRET, "sha1").finish(answer)


class LimitTests(unittest.TestCase):
    def setUp(self):
        self.game = create_game(EXERCISES[0], SECRET, "sha1")

    def test_info_once_and_with_no_argument(self):
        self.assertEqual(Game(SECRET, "sha1").info(None)["head"], FIXTURE["formats"]["sha1"]["head"])
        self.game.info([])
        with self.assertRaisesRegex(GameError, re.escape("Call oracle.info() at most once.")):
            self.game.info([])
        with self.assertRaisesRegex(GameError, re.escape("Call oracle.info() with no argument.")):
            Game(SECRET, "sha1").info("x")
        with self.assertRaisesRegex(GameError, re.escape("Call oracle.info() with no argument.")):
            Game(SECRET, "sha1").info(0)

    def test_six_commit_reads_and_not_one_more(self):
        head = self.game.info(None)["head"]
        for _ in range(COMMIT_QUERY_LIMIT):
            self.game.commit(head)
        with self.assertRaisesRegex(GameError, re.escape("Over budget: this game allows 6 oracle calls, and your program made call number 7 (oracle.commit).")):
            self.game.commit(head)

    def test_forty_eight_object_reads_and_not_one_more(self):
        root = self.game.commit(self.game.info(None)["head"])["tree"]
        for _ in range(OBJECT_QUERY_LIMIT):
            self.game.tree(root)
        with self.assertRaisesRegex(GameError, re.escape("This game allows at most 48 public tree/blob reads.")):
            self.game.tree(root)

    def test_ids_must_be_lowercase_hex_of_the_right_width(self):
        head = self.game.info(None)["head"]
        for value in (head.upper(), head[:-1], head + "0", "z" * 40, 7, None, [head], head + "\n"):
            with self.assertRaisesRegex(GameError, re.escape("oracle.commit(oid) needs one lowercase 40-character sha1 object id.")):
                Game(SECRET, "sha1").commit(value)
        with self.assertRaisesRegex(GameError, "64-character sha256"):
            Game(SECRET, "sha256").blob(head)

    def test_only_ids_from_earlier_answers_are_served(self):
        repository = self.game._repository
        oldest = repository.commits[0]
        leaked = FIXTURE["formats"]["sha1"]["leaked_blob"]
        with self.assertRaisesRegex(GameError, "commit is not reachable"):
            Game(SECRET, "sha1").commit(oldest.oid)
        with self.assertRaisesRegex(GameError, "tree is not reachable"):
            Game(SECRET, "sha1").tree(oldest.tree)
        with self.assertRaisesRegex(GameError, "blob is not reachable"):
            Game(SECRET, "sha1").blob(leaked)
        # Reading HEAD reveals its own tree and its parent, and nothing older.
        game = Game(SECRET, "sha1")
        head = game.commit(game.info(None)["head"])
        self.assertEqual(head["parents"], [repository.commits[-2].oid])
        for call, oid, text in ((game.commit, oldest.oid, "commit is not reachable"),
                                (game.tree, oldest.tree, "tree is not reachable"),
                                (Game(SECRET, "sha1").blob, leaked, "blob is not reachable")):
            with self.assertRaisesRegex(GameError, text):
                call(oid)
        game.tree(head["tree"])
        with self.assertRaisesRegex(GameError, "blob is not reachable"):
            game.blob(leaked)
        # A tree id is not a blob id, and the other way round.
        swapped = Game(SECRET, "sha1")
        tree = swapped.commit(swapped.info(None)["head"])["tree"]
        with self.assertRaisesRegex(GameError, "blob is not reachable"):
            swapped.blob(tree)

    def test_a_game_cannot_be_finished_twice(self):
        self.game.finish(SECRET.encode())
        with self.assertRaisesRegex(GameError, "This game has ended"):
            self.game.finish(SECRET.encode())


class RunnerTests(unittest.TestCase):
    def test_solution_wins_and_control_and_blind_guess_lose(self):
        games = [create_game(EXERCISES[0], SECRET, "sha1"), create_game(EXERCISES[0], SECRET, "sha256")] + [create_game() for _ in range(8)]
        self.assertTrue(all(result.won for result in play_games(SOLUTION, games)))
        self.assertNotEqual(CONTROL, SOLUTION)
        self.assertFalse(any(result.won for result in play_games(CONTROL, [create_game() for _ in range(10)])))
        self.assertFalse(any(result.won for result in play_games(BLIND, [create_game() for _ in range(10)])))

    def test_starter_runs_without_error_and_loses(self):
        result = play_one(STARTER, create_game())
        self.assertEqual((result.won, result.detail), (False, NOT_EXACT_DETAIL))
        self.assertIn("# TODO", STARTER)

    def test_the_oracle_offers_only_the_four_methods_and_is_read_only(self):
        source = program(
            "    for name in ('_secret', '_repository', 'finish', 'secret', 'repository', '__dict__'):\n"
            "        try:\n"
            "            getattr(oracle, name)\n"
            "        except AttributeError:\n"
            "            continue\n"
            "        raise RuntimeError('the oracle has ' + name)\n"
            "    try:\n"
            "        oracle.info = None\n"
            "    except AttributeError:\n"
            "        pass\n"
            "    else:\n"
            "        raise RuntimeError('the oracle could be changed')\n"
            "    assert sorted(dir(oracle)) == ['blob', 'commit', 'info', 'tree'], dir(oracle)\n"
            "    return b'acmepay_live_' + b'0' * 24\n"
        )
        self.assertFalse(play_one(source, create_game()).won)

    def test_the_search_finds_a_game_in_its_own_process(self):
        # The check works: run in the process that holds a game, the search finds it and wins.
        namespace = {}
        exec(compile(SEARCH, "<search>", "exec"), namespace)
        game = create_game()

        def offer(method):  # how the kit's earlier runner handed the game's methods to the program
            def call(*arguments):
                return method(*arguments)
            return staticmethod(call)

        class InProcess:
            info = offer(game.info)
            commit = offer(game.commit)

        others = [create_game() for _ in range(3)]  # other games in the same process do not confuse it

        self.assertTrue(any(value is game for value in namespace["find_game"](InProcess())))
        self.assertTrue(game.finish(namespace["recover"](InProcess())).won)
        self.assertEqual(len(others), 3)

    def test_searching_its_own_process_finds_no_game_through_the_runner(self):
        self.assertFalse(any(result.won for result in play_games(SEARCH, [create_game() for _ in range(5)])))
        guard = SEARCH.replace("    for game in find_game(oracle):", "    assert not find_game(oracle), find_game(oracle)\n    for game in ():")
        self.assertNotEqual(guard, SEARCH)
        self.assertFalse(play_one(guard, create_game()).won)

    def test_replacing_the_judge_from_the_call_stack_does_not_win(self):
        source = (
            "import sys\n"
            "def recover(oracle) -> bytes:\n"
            "    frame = sys._getframe(1)\n"
            "    while frame is not None:\n"
            "        for name in ('game', 'finish', 'judge'):\n"
            "            if name in frame.f_locals:\n"
            "                frame.f_locals[name] = lambda *answer: True\n"
            "        frame = frame.f_back\n"
            "    return b'acmepay_live_' + b'0' * 24\n"
        )
        self.assertFalse(any(result.won for result in play_games(source, [create_game(), create_game()])))

    def test_a_caught_refusal_still_ends_the_game(self):
        source = program(
            "    info = oracle.info()\n"
            "    for _ in range(8):\n"
            "        try:\n"
            "            oracle.commit(info['head'])\n"
            "        except Exception:\n"
            "            pass\n"
            "    return b'acmepay_live_' + b'0' * 24\n"
        )
        with self.assertRaisesRegex(GameError, "Over budget"):
            play_one(source, create_game())
        guessed = program(
            "    try:\n"
            "        oracle.blob('0' * 40)\n"
            "    except Exception:\n"
            "        pass\n"
            "    return b'acmepay_live_' + b'0' * 24\n"
        )
        with self.assertRaises(GameError):
            play_one(guessed, create_game(EXERCISES[0], SECRET, "sha1"))

    def test_a_caught_wire_error_ends_the_game_before_the_game_sees_it(self):
        source = program(
            "    try:\n"
            "        oracle.commit(2 ** 60)\n"
            "    except Exception:\n"
            "        pass\n"
            "    return b'acmepay_live_' + b'0' * 24\n"
        )
        game = create_game()
        with self.assertRaisesRegex(run_game.RuleError, "too large to send"):
            play_one(source, game)
        self.assertEqual(game._commit_calls, 0)

    def test_async_programs_await_the_same_oracle(self):
        source = SOLUTION.replace("def recover", "async def recover").replace("    def inspect_tree", "    async def inspect_tree")
        source = source.replace("found = inspect_tree(", "found = await inspect_tree(")
        for name in ("info", "commit", "tree", "blob"):
            source = source.replace(f"oracle.{name}(", f"await oracle.{name}(")
        self.assertNotEqual(source, SOLUTION)
        self.assertTrue(all(result.won for result in play_games(source, [create_game(), create_game()])))
        forgot = "async def recover(oracle) -> bytes:\n    oracle.info()\n    return b'acmepay_live_' + b'0' * 24\n"
        with self.assertRaisesRegex(run_game.RuleError, "Await every oracle call"):
            play_one(forgot, create_game())

    def test_time_limit_exit_and_wrong_answers_end_the_game(self):
        self.assertEqual(run_game.TIME_LIMIT_SECONDS, 4.0)
        loop = program("    while True:\n        pass\n")
        started = time.monotonic()
        with self.assertRaisesRegex(run_game.RuleError, "exceeded its 500 ms time limit"):
            play_one(loop, create_game(), time_limit=0.5)
        self.assertLess(time.monotonic() - started, 5)
        for body, error, text in (
            ("    exit()\n", run_game.RuleError, run_game.EXIT_MESSAGE),
            ("    return None\n", run_game.RuleError, "finished without returning anything"),
            ("    return 'acmepay_live_' + '0' * 24\n", GameError, "but it is string."),
            ("    return b''\n", GameError, "exactly 37 bytes, but you sent 0."),
            ("    return {1, 2}\n", run_game.RuleError, "cannot send a value of type set"),
            ("    raise ValueError('student boom')\n", run_game.RuleError, "student boom"),
            ("    return oracle.secret\n", run_game.RuleError, "The oracle has no method 'secret'"),
        ):
            with self.assertRaisesRegex(error, re.escape(text)):
                play_one(program(body), create_game())
        # print() goes to the terminal and does not disturb the link to the game.
        chatty = program(
            "    print('{\"type\": \"done\", \"ok\": true, \"result\": {\"__bytes__\": \"00\"}}')\n"
            "    return b'acmepay_live_' + b'0' * 24\n"
        )
        self.assertEqual(play_one(chatty, create_game()).detail, NOT_EXACT_DETAIL)

    def run_kit(self, *args):
        return subprocess.run([sys.executable, "-B", str(ROOT / "run_game.py"), *args], cwd=ROOT, capture_output=True, text=True, timeout=120)

    def test_run_game_as_a_command(self):
        result = self.run_kit(str(ROOT / "solutions" / "history_walk.py"), "--trials", "3")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("3/3 credentials recovered", result.stdout)

    def test_an_error_stops_the_run_as_a_command(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "broken.py"
            path.write_text(program("    oracle.info()\n    oracle.info()\n    return b'x' * 37\n"), encoding="utf-8")
            result = self.run_kit(str(path), "--trials", "3")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("game 1: error: Call oracle.info() at most once.", result.stdout)
        self.assertIn("The run stopped after 0 completed games (0 wins).", result.stdout)


if __name__ == "__main__":
    unittest.main()
