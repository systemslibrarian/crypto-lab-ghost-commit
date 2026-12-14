"""Dependency-free home oracle for Ghost Commit's reachable-history game."""

from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass


CREDENTIAL_PREFIX = "acmepay_live_"
COMMIT_QUERY_LIMIT = 6
OBJECT_QUERY_LIMIT = 48
BASE_TIMESTAMP = 1_717_200_000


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
        if object_format not in ("sha1", "sha256"):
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
        space = raw.index(b" ", offset)
        nul = raw.index(b"\0", space + 1)
        mode = raw[offset:space].decode()
        name = raw[space + 1:nul].decode()
        oid = raw[nul + 1:nul + 1 + width].hex()
        entries.append({"mode": mode, "name": name, "kind": "tree" if mode == "40000" else "blob", "oid": oid})
        offset = nul + 1 + width
    return entries


class Oracle:
    def __init__(self, repository: Repository, secret: str):
        self.repository = repository
        self.secret = secret
        self.info_calls = 0
        self.commit_calls = 0
        self.object_calls = 0
        self.revealed_commits = {repository.commits[-1].oid}
        self.revealed_trees: set[str] = set()
        self.revealed_blobs: set[str] = set()

    def info(self):
        self.info_calls += 1
        if self.info_calls > 1:
            raise RuntimeError("Call oracle.info() at most once.")
        repo = self.repository
        return {
            "head": repo.commits[-1].oid,
            "object_format": repo.object_format,
            "digest_bytes": repo.width,
            "credential_prefix": CREDENTIAL_PREFIX,
            "credential_suffix_bits": 96,
            "commit_query_limit": COMMIT_QUERY_LIMIT,
            "object_query_limit": OBJECT_QUERY_LIMIT,
        }

    def _read_oid(self, oid, method):
        expected = self.repository.width * 2
        if not isinstance(oid, str) or len(oid) != expected or any(c not in "0123456789abcdef" for c in oid):
            raise TypeError(f"oracle.{method}(oid) needs one lowercase {expected}-character object id.")
        return oid

    def commit(self, oid):
        self.commit_calls += 1
        if self.commit_calls > COMMIT_QUERY_LIMIT:
            raise RuntimeError(f"This game allows {COMMIT_QUERY_LIMIT} commit reads.")
        oid = self._read_oid(oid, "commit")
        if oid not in self.revealed_commits:
            raise RuntimeError("That commit is not reachable through an already revealed parent link.")
        commit = next((item for item in self.repository.commits if item.oid == oid), None)
        if commit is None:
            raise RuntimeError("That id does not name a commit in this repository.")
        self.revealed_trees.add(commit.tree)
        self.revealed_commits.update(commit.parents)
        return {"oid": commit.oid, "tree": commit.tree, "parents": list(commit.parents), "message": commit.message}

    def _charge_object(self):
        self.object_calls += 1
        if self.object_calls > OBJECT_QUERY_LIMIT:
            raise RuntimeError(f"This game allows at most {OBJECT_QUERY_LIMIT} public tree/blob reads.")

    def tree(self, oid):
        self._charge_object()
        oid = self._read_oid(oid, "tree")
        if oid not in self.revealed_trees:
            raise RuntimeError("That tree is not reachable through an already revealed commit or tree entry.")
        kind, raw = self.repository.objects.get(oid, (None, None))
        if kind != "tree":
            raise RuntimeError("That id does not name a tree object.")
        entries = parse_tree(raw, self.repository.width)
        for entry in entries:
            (self.revealed_trees if entry["kind"] == "tree" else self.revealed_blobs).add(entry["oid"])
        return entries

    def blob(self, oid):
        self._charge_object()
        oid = self._read_oid(oid, "blob")
        if oid not in self.revealed_blobs:
            raise RuntimeError("That blob is not reachable through an already revealed tree entry.")
        kind, raw = self.repository.objects.get(oid, (None, None))
        if kind != "blob":
            raise RuntimeError("That id does not name a blob object.")
        return raw


def new_game(secret: str | None = None, object_format: str | None = None):
    secret = secret or CREDENTIAL_PREFIX + secrets.token_hex(12)
    object_format = object_format or secrets.choice(("sha1", "sha256"))
    if len(secret) != len(CREDENTIAL_PREFIX) + 24 or not secret.startswith(CREDENTIAL_PREFIX):
        raise ValueError("secret must have the AcmePay prefix and a 96-bit lowercase-hex suffix")
    repository = Repository(object_format)
    for index, (message, snapshot) in enumerate(scenario(secret)):
        repository.commit(message, snapshot, index)
    return Oracle(repository, secret)


def judge(oracle: Oracle, answer) -> dict:
    exact = isinstance(answer, bytes) and answer == oracle.secret.encode()
    head_clean = all(oracle.secret not in value for value in oracle.repository.commits[-1].snapshot.values())
    history_match = any(
        oracle.secret in value
        for commit in oracle.repository.commits
        for value in commit.snapshot.values()
    )
    return {
        "won": exact and head_clean and history_match,
        "exact_credential": exact,
        "reachable_history_match": history_match,
        "clean_head_scan": head_clean,
    }
