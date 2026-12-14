#!/usr/bin/env python3
"""Run a student Ghost Commit recovery program against fresh local games."""

from __future__ import annotations

import argparse
import importlib.util
from pathlib import Path

from oracle import judge, new_game


def load_recover(path: Path):
    spec = importlib.util.spec_from_file_location("student_recovery", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    recover = getattr(module, "recover", None)
    if not callable(recover):
        raise TypeError("The program must define recover(oracle) -> bytes.")
    return recover


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("program", nargs="?", default="solutions/history_walk.py")
    parser.add_argument("--trials", type=int, default=10)
    args = parser.parse_args()
    if not 1 <= args.trials <= 100:
        parser.error("--trials must be from 1 through 100")
    path = Path(args.program)
    if not path.is_absolute():
        path = Path(__file__).parent / path
    recover = load_recover(path)
    wins = 0
    for trial in range(1, args.trials + 1):
        oracle = new_game()
        result = judge(oracle, recover(oracle))
        wins += int(result["won"])
        print(f"trial {trial}: {'WIN' if result['won'] else 'LOSS'} {result}")
    print(f"successes: {wins}/{args.trials}")
    return 0 if wins == args.trials else 1


if __name__ == "__main__":
    raise SystemExit(main())
