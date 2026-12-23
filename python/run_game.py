#!/usr/bin/env python3
"""Run your recover(oracle) program against fresh Ghost Commit games and count the wins.

    python3 run_game.py starters/recover.py
    python3 run_game.py solutions/history_walk.py --trials 20

As on the page, your program runs in a separate Python process. It receives an oracle
with the methods info, commit, tree and blob and nothing else: the game, its credential
and its limits stay in this process. Each game may take at most 4 seconds, and the first
broken rule ends the run, even when your program catches the error.
"""

import inspect
import json
import math
import os
import queue
import subprocess
import sys
import threading
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
ENTRY_POINTS = ("adversary", "forge", "recover", "predict", "build_input", "attack")  # as on the page
METHODS = ("info", "commit", "tree", "blob")  # every public method of the game except finish
MAX_TRIALS = 1_000
SAFE_INTEGER = 2**53 - 1
BYTES_TAG = "__bytes__"
TIME_LIMIT_SECONDS = 4.0
START_LIMIT_SECONDS = 60.0
PENDING_MESSAGE = "Await every oracle call before returning your answer."
NOTHING_MESSAGE = (
    "recover(oracle) finished without returning anything. End it with return, such as "
    "return credential, where credential holds the 37 bytes you found. Check that every path "
    "through your code reaches a return."
)
EXIT_MESSAGE = "Your program called exit(). Return the credential as bytes instead."
ENDED_MESSAGE = "Your program ended its Python process. Return the credential as bytes instead."
INVALID_MESSAGE = "The Python runner sent an invalid oracle request."
FILENAME = "<your program>"


class RuleError(Exception):
    """A broken rule outside the game itself: a value that cannot be sent, an error in your
    program or the time limit. The game ends with an error, the run stops, and the game is not scored."""


def time_limit_message(seconds):
    return f"Student code exceeded its {round(seconds * 1000)} ms time limit. The Python process was stopped."


def as_sent(value, depth=0):
    """Copy a value in the way the page sends it: plain JSON types, bytes as {"__bytes__": hex}."""
    if depth > 8:
        raise RuleError("Your value is nested too deeply (more than 8 levels).")
    if value is None or isinstance(value, bool):
        return None if value is None else bool(value)
    if isinstance(value, str):
        return str.__str__(value)
    if isinstance(value, int):
        number = int.__int__(value)
        if abs(number) > SAFE_INTEGER:
            raise RuleError(f"The number {number} is too large to send; send bytes instead.")
        return number
    if isinstance(value, float):
        number = float.__float__(value)
        if not math.isfinite(number):
            raise RuleError("Numbers sent to the lab must be finite.")
        return number
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {BYTES_TAG: bytes(memoryview(value)).hex()}
    if isinstance(value, (list, tuple)):
        items = list.__iter__(value) if isinstance(value, list) else tuple.__iter__(value)
        return [as_sent(item, depth + 1) for item in items]
    if isinstance(value, dict):
        copied = {}
        for key, item in dict.items(value):
            if not isinstance(key, str) or key == BYTES_TAG:
                raise RuleError(f"Dictionary keys must be plain strings; got {key!r}.")
            copied[str.__str__(key)] = as_sent(item, depth + 1)
        return copied
    if inspect.iscoroutine(value):
        value.close()
        raise RuleError("You passed or returned a coroutine. In an async program, write await before every oracle call.")
    raise RuleError(f"The lab cannot send a value of type {type(value).__name__}. Use bytes, int, str, list or dict.")


def from_wire(value):
    """Turn a JSON value back into Python values; {"__bytes__": hex} becomes bytes."""
    if isinstance(value, list):
        return [from_wire(item) for item in value]
    if isinstance(value, dict):
        if set(value) == {BYTES_TAG} and isinstance(value[BYTES_TAG], str):
            return bytes.fromhex(value[BYTES_TAG])
        return {key: from_wire(item) for key, item in value.items()}
    return value


# --- the separate process that runs your program ---------------------------------
# It never holds a game. Each oracle call is one JSON line to run_game.py's own
# process, which keeps the game, its credential and its limits, and one JSON line back.


def child_main():
    import io

    from labkit import helpers

    # The two processes talk over copies of the original stdin and stdout.
    # Your print() goes to the terminal (stderr), and input() reads nothing.
    link_in = os.fdopen(os.dup(0), "r", encoding="utf-8")
    link_out = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
    sys.stdin = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
    sys.stdout = sys.stderr

    def send(message):
        link_out.write(json.dumps(message) + "\n")
        link_out.flush()

    def receive():
        line = link_in.readline()
        if not line:
            raise SystemExit(0)
        return json.loads(line)

    def describe(error):
        if isinstance(error, RuleError):
            return str(error)[:500]
        line = None
        if isinstance(error, SyntaxError) and error.filename == FILENAME:
            line = error.lineno
        else:
            for frame in reversed(traceback.extract_tb(error.__traceback__)):
                if frame.filename == FILENAME:
                    line = frame.lineno
                    break
        text = f"{type(error).__name__}: {error}"
        return (f"Line {line}: {text}" if line is not None else text)[:500]

    compiled = {}

    def play_one(source, names):
        failures = []
        pending = set()

        def call(name, arguments):
            # The first broken rule ends the game, even when your program catches the error.
            if failures:
                raise failures[0]
            try:
                # As on the page: one argument arrives as itself, several (or none) as a list.
                argument = arguments[0] if len(arguments) == 1 else list(arguments)
                send({"type": "query", "method": name, "argument": as_sent(argument)})
                reply = receive()
                if reply.get("type") != "reply":
                    raise SystemExit(0)
                return from_wire(reply["value"])
            except BaseException as error:
                failures.append(error)
                raise

        def call_later(name, arguments):
            # As on the page, the call counts as started when it is made, and as
            # finished only when the program awaits it.
            async def complete():
                try:
                    return call(name, arguments)
                finally:
                    pending.discard(awaitable)

            awaitable = complete()
            pending.add(awaitable)
            return awaitable

        offered = ", ".join(names)

        class Oracle:
            """Your view of the game: info, commit, tree and blob, and nothing else."""

            __slots__ = ()

            def __getattr__(self, name):
                raise AttributeError(f"The oracle has no method {name!r}. This game offers: {offered}.")

            def __setattr__(self, name, value):
                raise AttributeError("The oracle is read-only.")

            def __dir__(self):
                return list(names)

            def __repr__(self):
                return f"<oracle: {offered}>"

        def method(name, asynchronous):
            def run(self, *arguments):
                return call_later(name, arguments) if asynchronous else call(name, arguments)

            run.__name__ = name
            return run

        try:
            if source not in compiled:
                compiled[source] = compile(source, FILENAME, "exec")
            namespace = {"__name__": "__student__"}
            namespace.update({name: getattr(helpers, name) for name in helpers.__all__})
            exec(compiled[source], namespace)
            entry = next((name for name in ENTRY_POINTS if callable(namespace.get(name))), None)
            if entry is None:
                raise RuleError("Define def recover(oracle) -> bytes: at the top level of your program.")
            program = namespace[entry]
            asynchronous = inspect.iscoroutinefunction(program)
            kind = type("Oracle", (Oracle,), {"__slots__": (), **{name: method(name, asynchronous) for name in names}})
            oracle = kind()
            namespace["oracle"] = oracle
            answer = program() if entry == "build_input" and not inspect.signature(program).parameters else program(oracle)
            if inspect.iscoroutine(answer):  # a program that starts with "async def"
                import asyncio

                answer = asyncio.run(answer)
            if failures:
                raise failures[0]
            if pending:
                raise RuleError(PENDING_MESSAGE)
            if answer is None:
                raise RuleError(NOTHING_MESSAGE)
            return {"type": "done", "ok": True, "result": as_sent(answer)}
        except SystemExit:
            return {"type": "done", "ok": False, "message": EXIT_MESSAGE}
        except BaseException as error:  # an exception in your program ends the game
            if not isinstance(error, RuleError):
                traceback.print_exception(type(error), error, error.__traceback__)
            return {"type": "done", "ok": False, "message": describe(error) or type(error).__name__}
        finally:
            for awaitable in tuple(pending):
                if inspect.getcoroutinestate(awaitable) == inspect.CORO_CREATED:
                    awaitable.close()

    send({"type": "ready"})
    while True:
        message = receive()
        if message.get("type") != "run":
            return
        send(play_one(message["source"], list(message.get("methods", []))))


# --- this process: it holds every game ----------------------------------------------


class Runner:
    """One separate Python process for a batch of games, as the page keeps one Python worker."""

    def __init__(self, source, time_limit=TIME_LIMIT_SECONDS, output=None):
        """`output` receives what the program prints (default: this terminal's stderr)."""
        self.source = source
        self.time_limit = time_limit
        self.process = subprocess.Popen(
            [sys.executable, "-B", str(HERE / "run_game.py"), "--child"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=output, cwd=str(HERE),
            text=True, encoding="utf-8", bufsize=1,
        )
        self.lines = queue.Queue()
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()
        if self._next(START_LIMIT_SECONDS, "Python did not start.").get("type") != "ready":
            self._stop(RuleError("The separate Python process did not start correctly."))

    def _read(self):
        for line in self.process.stdout:
            self.lines.put(line)
        self.lines.put(None)

    def _stop(self, error):
        self.close()
        raise error

    def _next(self, seconds, late):
        try:
            line = self.lines.get(timeout=max(0.0, seconds))
        except queue.Empty:
            self._stop(RuleError(late))
        if line is None:
            self._stop(RuleError(ENDED_MESSAGE))
        try:
            message = json.loads(line)
        except ValueError:
            self._stop(RuleError(INVALID_MESSAGE))
        if not isinstance(message, dict):
            self._stop(RuleError(INVALID_MESSAGE))
        return message

    def _send(self, message):
        try:
            self.process.stdin.write(json.dumps(message) + "\n")
            self.process.stdin.flush()
        except (BrokenPipeError, OSError, ValueError):
            self._stop(RuleError(ENDED_MESSAGE))

    def play(self, game):
        """Run the program once against `game` and return the game's result (won, title, detail).

        A broken rule raises an exception (the game's own refusal, or RuleError):
        the game ends with an error and is not scored.
        """
        names = list(METHODS)
        deadline = time.monotonic() + self.time_limit
        late = time_limit_message(self.time_limit)
        self._send({"type": "run", "source": self.source, "methods": names})
        while True:
            message = self._next(deadline - time.monotonic(), late)
            kind = message.get("type")
            if kind == "query":
                name = message.get("method")
                if name not in names:
                    self._stop(RuleError(INVALID_MESSAGE))
                try:
                    value = as_sent(getattr(game, name)(from_wire(message.get("argument"))))
                except Exception as error:  # the game ends at its first refusal
                    self._stop(error)
                self._send({"type": "reply", "value": value})
            elif kind == "done":
                if not message.get("ok"):
                    self._stop(RuleError(str(message.get("message", "Your program failed."))))
                try:
                    return game.finish(from_wire(message.get("result")))
                except Exception as error:
                    self._stop(error)
            else:
                self._stop(RuleError(INVALID_MESSAGE))

    def close(self):
        if self.process.poll() is None:
            self.process.kill()
        self.process.wait()
        self.reader.join(timeout=5)
        for stream in (self.process.stdin, self.process.stdout):
            try:
                stream.close()
            except OSError:
                pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def wilson(successes, trials):
    """The 95% Wilson interval for the true success rate, as on the page."""
    z = 1.959963984540054
    rate = successes / trials
    scale = 1 + z * z / trials
    center = (rate + z * z / (2 * trials)) / scale
    radius = z * math.sqrt(rate * (1 - rate) / trials + z * z / (4 * trials * trials)) / scale
    return max(0.0, center - radius), min(1.0, center + radius)


def main(argv=None):
    import argparse

    from oracle import EXERCISES, create_game

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("program", type=Path, help="the Python file with your recover(oracle)")
    parser.add_argument("--trials", type=int, default=10, help="how many fresh games to play (default 10)")
    args = parser.parse_args(argv)
    if not 1 <= args.trials <= MAX_TRIALS:
        parser.error(f"--trials must be from 1 to {MAX_TRIALS}")

    source = args.program.read_text(encoding="utf-8")
    wins = 0
    number = 1
    try:
        with Runner(source) as runner:
            for number in range(1, args.trials + 1):
                result = runner.play(create_game(EXERCISES[0]))
                wins += int(result.won)
                if args.trials <= 20:
                    print(f"game {number}: {'WIN ' if result.won else 'loss'}  {result.title} ({result.detail})")
    except Exception as error:
        print(f"game {number}: error: {error}")
        print(f"The run stopped after {number - 1} completed games ({wins} wins).")
        print("As on the page, an error ends the whole run and gives no success rate. Fix the program and run again.")
        return 1
    low, high = wilson(wins, args.trials)
    print(f"{wins}/{args.trials} credentials recovered; success rate {wins / args.trials:.2f}, 95% interval {low:.2f} to {high:.2f}")
    print("Each game planted a new random credential and chose SHA-1 or SHA-256 object ids at random.")
    return 0


if __name__ == "__main__":
    if sys.argv[1:] == ["--child"]:
        child_main()
    else:
        sys.exit(main())
