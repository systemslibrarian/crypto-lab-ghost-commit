# Ghost Commit Python kit

Write `recover(oracle) -> bytes` and return the exact UTF-8 credential left in reachable Git history.

The game exposes one `info()` call, at most six `commit(oid)` calls, and at most 48 capability-bound `tree(oid)` / `blob(oid)` reads. Start at the returned HEAD. A commit reveals only its root tree and parents; a tree reveals only its own entries. Each trial rebuilds the six-commit scenario with a fresh 96-bit credential suffix and randomly selects SHA-1 or SHA-256 object ids.

Run the supplied solution or your starter without dependencies:

```sh
python3 run_game.py solutions/history_walk.py --trials 10
python3 run_game.py starters/recover.py --trials 1
```

The checker requires exact returned bytes, a matching reachable historical value, and a clean newest snapshot. This models why source deletion does not revoke a credential; it is not a hash collision or preimage exercise.
