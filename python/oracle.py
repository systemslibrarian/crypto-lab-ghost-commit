"""The take-home version of Ghost Commit's Challenge game, written with the standard library only.

It builds the same six-commit repository as the page, with real Git object ids (SHA-1 or
SHA-256), plants a fresh random credential in it, and offers the same four methods with the
same limits, refusals and results. run_game.py plays it against your program. Your program
runs in a separate Python process and reaches the game only through info, commit, tree and
blob, as on the page.
"""

from __future__ import annotations

import hashlib
import re
import secrets
from dataclasses import dataclass

EXERCISES = ("history-recovery",)

CREDENTIAL_PREFIX = "acmepay_live_"
CREDENTIAL_SUFFIX_BYTES = 12
CREDENTIAL_LENGTH = len(CREDENTIAL_PREFIX) + 2 * CREDENTIAL_SUFFIX_BYTES  # 37
COMMIT_QUERY_LIMIT = 6
OBJECT_QUERY_LIMIT = 48
BASE_TIMESTAMP = 1_717_200_000
FORMATS = ("sha1", "sha256")
WHERE = "recover(oracle) result"

WON_TITLE = "Historical credential recovered"
LOST_TITLE = "Recovery rejected"
WON_DETAIL = (
    "You returned the exact fresh credential. The lab’s scanner confirms that it is in an older "
    "commit and no longer in HEAD."
)
NOT_EXACT_DETAIL = (
    "These bytes are not the credential that this game planted. Return the exact 37 bytes from the old file."
)
NOT_IN_HISTORY_DETAIL = "The lab’s scanner did not find this credential in an older commit."
HEAD_NOT_CLEAN_DETAIL = "The lab’s scanner still finds this credential in HEAD, the newest commit."


README = """# billing-service

Internal billing service for the storefront. Deploys from main on every push.
Configuration lives in src/config.py; ask the payments team before changing it.
"""

APP = '''"""Entry point for the billing service."""


def charge(customer_id: str, cents: int) -> dict:
    """Build a charge request. Amounts are in the smallest currency unit."""
    return {"customer": customer_id, "amount": cents, "status": "pending"}
'''

CONFIG_PLACEHOLDER = '''"""Runtime configuration for the billing service."""

TIMEOUT_SECONDS = 30
RETRIES = 3
ACMEPAY_API_KEY = ""
'''

CONFIG_LEAKED = '''"""Runtime configuration for the billing service."""

TIMEOUT_SECONDS = 30
RETRIES = 3
ACMEPAY_API_KEY = "{secret}"
'''

CONFIG_FROM_ENV = '''"""Runtime configuration for the billing service."""

import os

TIMEOUT_SECONDS = 30
RETRIES = 3
ACMEPAY_API_KEY = os.environ["ACMEPAY_API_KEY"]
'''

REFUNDS_IMPORTING_CONFIG = '''"""Refund handling."""

from src.config import ACMEPAY_API_KEY


def refund(charge_id: str) -> dict:
    """Issue a full refund for a charge."""
    return {"charge": charge_id, "authorized": bool(ACMEPAY_API_KEY)}
'''

REFUNDS_FROM_ENV = '''"""Refund handling."""

import os


def refund(charge_id: str) -> dict:
    """Issue a full refund for a charge."""
    return {"charge": charge_id, "authorized": bool(os.environ["ACMEPAY_API_KEY"])}
'''


class GameError(Exception):
    """The game refused a call or an answer. The game ends with an error and is not scored."""


def scenario(secret: str):
    base = {"README.md": README, "src/app.py": APP}
    return [
        ("Initial commit", base),
        ("Add config module", {**base, "src/config.py": CONFIG_PLACEHOLDER}),
        ("Wire up AcmePay billing", {**base, "src/config.py": CONFIG_LEAKED.format(secret=secret)}),
        (
            "Add refund endpoint",
            {
                **base,
                "src/config.py": CONFIG_LEAKED.format(secret=secret),
                "src/refunds.py": REFUNDS_IMPORTING_CONFIG,
            },
        ),
        (
            "Read AcmePay key from the environment",
            {**base, "src/config.py": CONFIG_FROM_ENV, "src/refunds.py": REFUNDS_IMPORTING_CONFIG},
        ),
        ("Delete config.py", {**base, "src/refunds.py": REFUNDS_FROM_ENV}),
    ]


def object_id(kind: str, contents: bytes, object_format: str) -> str:
    preimage = kind.encode() + b" " + str(len(contents)).encode() + b"\0" + contents
    return hashlib.new(object_format, preimage).hexdigest()


@dataclass(frozen=True)
class Commit:
    oid: str
    tree: str
    parents: tuple[str, ...]
    message: str
    snapshot: dict[str, str]


class Repository:
    def __init__(self, object_format: str):
        if object_format not in FORMATS:
            raise ValueError("object_format must be sha1 or sha256")
        self.object_format = object_format
        self.width = hashlib.new(object_format).digest_size
        self.objects: dict[str, tuple[str, bytes]] = {}
        self.commits: list[Commit] = []

    def put(self, kind: str, contents: bytes) -> str:
        oid = object_id(kind, contents, self.object_format)
        self.objects.setdefault(oid, (kind, contents))
        return oid

    def _write_dir(self, node: dict) -> str:
        entries = []
        for name, contents in node.get("files", {}).items():
            entries.append(("100644", name, self.put("blob", contents.encode())))
        for name, child in node.get("dirs", {}).items():
            entries.append(("40000", name, self._write_dir(child)))

        def sort_key(item):
            mode, name, _ = item
            return (name + ("/" if mode == "40000" else "")).encode()

        raw = b"".join(
            mode.encode() + b" " + name.encode() + b"\0" + bytes.fromhex(oid)
            for mode, name, oid in sorted(entries, key=sort_key)
        )
        return self.put("tree", raw)

    def write_snapshot(self, snapshot: dict[str, str]) -> str:
        root = {"files": {}, "dirs": {}}
        for path, contents in snapshot.items():
            parts = path.split("/")
            node = root
            for part in parts[:-1]:
                node = node["dirs"].setdefault(part, {"files": {}, "dirs": {}})
            node["files"][parts[-1]] = contents
        return self._write_dir(root)

    def commit(self, message: str, snapshot: dict[str, str], index: int) -> Commit:
        tree = self.write_snapshot(snapshot)
        parents = (self.commits[-1].oid,) if self.commits else ()
        stamp = BASE_TIMESTAMP + index * 3_600
        text = f"tree {tree}\n"
        text += "".join(f"parent {parent}\n" for parent in parents)
        identity = f"Ada Rivera <ada@billing.example> {stamp} +0000\n"
        text += f"author {identity}committer {identity}\n{message}\n"
        oid = self.put("commit", text.encode())
        result = Commit(oid, tree, parents, message, dict(snapshot))
        self.commits.append(result)
        return result


def parse_tree(raw: bytes, width: int):
    entries = []
    offset = 0
    while offset < len(raw):
        space = raw.find(b" ", offset)
        nul = raw.find(b"\0", space + 1)
        if space <= offset or nul <= space or nul + 1 + width > len(raw):
            raise GameError("Stored tree object is malformed.")
        mode = raw[offset:space].decode()
        name = raw[space + 1:nul].decode()
        oid = raw[nul + 1:nul + 1 + width].hex()
        entries.append({"mode": mode, "name": name, "kind": "tree" if mode == "40000" else "blob", "oid": oid})
        offset = nul + 1 + width
    return entries


def read_answer(value) -> bytes:
    """The page's rule for the answer: bytes, or a list of whole numbers 0 to 255, exactly 37 of them."""
    if isinstance(value, (bytes, bytearray, memoryview)):
        data = bytes(value)
    elif isinstance(value, (list, tuple)):
        data = bytearray()
        for index, item in enumerate(value):
            number_like = isinstance(item, (int, float)) and not isinstance(item, bool)
            if not number_like or item != int(item) or not 0 <= item <= 255:
                raise GameError(f"{WHERE}: byte {index} is not a whole number from 0 to 255.")
            data.append(int(item))
        data = bytes(data)
    else:
        if isinstance(value, bool):
            kind = "boolean"
        elif isinstance(value, (int, float)):
            kind = "number"
        elif isinstance(value, str):
            kind = "string"
        else:
            kind = "object"
        raise GameError(f"{WHERE} must be a byte array (Uint8Array or array of numbers 0–255), but it is {kind}.")
    if len(data) != CREDENTIAL_LENGTH:
        raise GameError(f"Wrong length: {WHERE} must be exactly {CREDENTIAL_LENGTH} bytes, but you sent {len(data)}.")
    return data


@dataclass(frozen=True)
class Result:
    won: bool
    title: str
    detail: str
    record: dict


class Game:
    """One game. Its methods are what your program may call; the rest stays in run_game.py's process."""

    def __init__(self, secret: str | None = None, object_format: str | None = None):
        secret = CREDENTIAL_PREFIX + secrets.token_hex(CREDENTIAL_SUFFIX_BYTES) if secret is None else secret
        object_format = secrets.choice(FORMATS) if object_format is None else object_format
        if not re.fullmatch(re.escape(CREDENTIAL_PREFIX) + "[0-9a-f]{24}", secret):
            raise ValueError("The planted credential must contain the AcmePay prefix and a 96-bit lowercase-hex suffix.")
        self._secret = secret
        self._repository = Repository(object_format)
        for index, (message, snapshot) in enumerate(scenario(secret)):
            self._repository.commit(message, snapshot, index)
        self._info_calls = 0
        self._commit_calls = 0
        self._object_calls = 0
        self._revealed_commits = {self._repository.commits[-1].oid}
        self._revealed_trees: set[str] = set()
        self._revealed_blobs: set[str] = set()
        self._closed = False

    def _open(self):
        if self._closed:
            raise GameError("This game has ended. Start a fresh game.")

    def _read_oid(self, value, method):
        length = self._repository.width * 2
        algo = self._repository.object_format
        if not isinstance(value, str) or not re.fullmatch(f"[0-9a-f]{{{length}}}", value):
            raise GameError(f"oracle.{method}(oid) needs one lowercase {length}-character {algo} object id.")
        return value

    def _charge_object(self):
        self._object_calls += 1
        if self._object_calls > OBJECT_QUERY_LIMIT:
            raise GameError(f"This game allows at most {OBJECT_QUERY_LIMIT} public tree/blob reads.")

    def info(self, argument=None):
        """HEAD, the object format and the game's limits. Call it at most once, with no argument."""
        self._open()
        self._info_calls += 1
        if self._info_calls > 1:
            raise GameError("Call oracle.info() at most once.")
        if argument is not None and argument != []:
            raise GameError("Call oracle.info() with no argument.")
        repository = self._repository
        return {
            "head": repository.commits[-1].oid,
            "object_format": repository.object_format,
            "digest_bytes": repository.width,
            "credential_prefix": CREDENTIAL_PREFIX,
            "credential_suffix_bits": 8 * CREDENTIAL_SUFFIX_BYTES,
            "commit_query_limit": COMMIT_QUERY_LIMIT,
            "object_query_limit": OBJECT_QUERY_LIMIT,
        }

    def commit(self, oid):
        """One commit you have already reached: its id, root tree, parents and message."""
        self._open()
        self._commit_calls += 1
        if self._commit_calls > COMMIT_QUERY_LIMIT:
            raise GameError(
                f"Over budget: this game allows {COMMIT_QUERY_LIMIT} oracle calls, and your program made call "
                f"number {self._commit_calls} (oracle.commit). The game ends as an error, never a win."
            )
        oid = self._read_oid(oid, "commit")
        if oid not in self._revealed_commits:
            raise GameError("That commit is not reachable through an already revealed parent link.")
        commit = next((item for item in self._repository.commits if item.oid == oid), None)
        if commit is None:
            raise GameError("That id does not name a commit in this repository.")
        self._revealed_trees.add(commit.tree)
        self._revealed_commits.update(commit.parents)
        return {"oid": commit.oid, "tree": commit.tree, "parents": list(commit.parents), "message": commit.message}

    def tree(self, oid):
        """The entries of a tree you have already reached: mode, name, kind and oid of each."""
        self._open()
        self._charge_object()
        oid = self._read_oid(oid, "tree")
        if oid not in self._revealed_trees:
            raise GameError("That tree is not reachable through an already revealed commit or tree entry.")
        kind, raw = self._repository.objects.get(oid, (None, None))
        if kind != "tree":
            raise GameError("That id does not name a tree object.")
        entries = parse_tree(raw, self._repository.width)
        for entry in entries:
            (self._revealed_trees if entry["kind"] == "tree" else self._revealed_blobs).add(entry["oid"])
        return entries

    def blob(self, oid):
        """The bytes of a file version (a blob) you have already reached."""
        self._open()
        self._charge_object()
        oid = self._read_oid(oid, "blob")
        if oid not in self._revealed_blobs:
            raise GameError("That blob is not reachable through an already revealed tree entry.")
        kind, raw = self._repository.objects.get(oid, (None, None))
        if kind != "blob":
            raise GameError("That id does not name a blob object.")
        return raw

    def _evaluate(self, answer: bytes) -> dict:
        # The page checks the last two conditions with the lab's scanner; the kit searches the
        # text of each commit's files instead. In a real game both conditions always hold.
        exact = answer == self._secret.encode()
        commits = self._repository.commits
        clean_head = all(self._secret not in text for text in commits[-1].snapshot.values())
        history_match = any(
            self._secret in text for commit in commits[:-1] for text in commit.snapshot.values()
        )
        return {"exact": exact, "historical_match": history_match, "clean_head": clean_head}

    def finish(self, answer) -> Result:
        """Judge the answer once. A wrong type or length ends the game with an error, as on the page."""
        self._open()
        data = read_answer(answer)
        self._closed = True
        checks = self._evaluate(data)
        won = checks["exact"] and checks["historical_match"] and checks["clean_head"]
        if won:
            detail = WON_DETAIL
        elif not checks["exact"]:
            detail = NOT_EXACT_DETAIL
        elif not checks["historical_match"]:
            detail = NOT_IN_HISTORY_DETAIL
        else:
            detail = HEAD_NOT_CLEAN_DETAIL
        return Result(
            won=won,
            title=WON_TITLE if won else LOST_TITLE,
            detail=detail,
            record={
                "exact_credential": checks["exact"],
                "reachable_history_match": checks["historical_match"],
                "clean_head_scan": checks["clean_head"],
                "object_format": self._repository.object_format,
            },
        )


def create_game(exercise: str = EXERCISES[0], secret: str | None = None, object_format: str | None = None) -> Game:
    """A fresh game: a new random credential and a randomly chosen object format."""
    if exercise not in EXERCISES:
        raise ValueError(f"Unknown exercise {exercise!r}; choose one of {', '.join(EXERCISES)}.")
    return Game(secret, object_format)
