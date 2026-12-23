# Ghost Commit Python kit

This kit is the Challenge from the Ghost Commit page, to run on your own computer. You write one
function, `recover(oracle) -> bytes`, that finds a deleted credential in the older commits of a
small Git repository. You need Python 3.10 or newer and nothing else.

## Start here

```sh
python3 run_game.py starters/recover.py              # the starter: it runs, and it loses
python3 run_game.py solutions/history_walk.py        # the worked solution: it wins every game
python3 run_game.py my_attack.py --trials 20         # your own program
```

Copy `starters/recover.py`, fill in the `# TODO`, and run it.

## The game

Each game builds the same six commits as the page: a small billing service. The second commit
adds the file `src/config.py` with an empty key, and the third commit puts an API key into it. The
fourth commit keeps the file as it is. The fifth commit replaces the key with
`os.environ[...]`, and the sixth commit, HEAD, deletes the file. So HEAD no longer contains the
key, but the older commits still name the old file.

In every game the key is new: the prefix `acmepay_live_` and 24 random lowercase hex digits
(96 bits). Every game also picks SHA-1 or SHA-256 object ids at random. AcmePay does not exist;
the key opens nothing.

Your program gets an `oracle` with four methods and nothing else:

| Call | You get | Limit |
| --- | --- | --- |
| `oracle.info()` | a dictionary: `head` (the id of HEAD), `object_format`, `digest_bytes`, `credential_prefix`, `credential_suffix_bits`, `commit_query_limit`, `object_query_limit` | once, with no argument |
| `oracle.commit(oid)` | a dictionary: `oid`, `tree` (the id of its root tree), `parents` (a list of ids), `message` | 6 calls |
| `oracle.tree(oid)` | a list of entries, each a dictionary: `mode`, `name`, `kind` (`"tree"` or `"blob"`), `oid` | 48 calls for `tree` and `blob` together |
| `oracle.blob(oid)` | the file's bytes | (see above) |

Every `oid` is a lowercase hex string: 40 characters for SHA-1, 64 for SHA-256. You may ask only
for an id that an earlier answer gave you: at the start you know HEAD only, a commit gives you its
tree and its parents, and a tree gives you the ids of its entries.

## How to win

Return exactly 37 bytes: the prefix `acmepay_live_` (13 bytes) and the 24 hex digits. Bytes, a
bytearray, or a list of 37 whole numbers from 0 to 255 all count. You win a game when these bytes
are exactly the key of that game. The game also checks, in every game, that the key is in an
older commit and not in HEAD (the page uses the lab's own scanner for this; the kit searches the
text of each commit's files).

These end the game as an error, never as a win, and stop the run:

- a wrong id, or an id that no earlier answer gave you;
- one call more than the limits above, or a second `info()` call;
- an answer of the wrong type or length;
- an exception in your program, or more than 4 seconds for one game.

The first broken rule ends the game even when your program catches the error, as on the page.

## What to expect

- The worked solution follows the first parent back from HEAD and finds the key two commits back:
  it wins every game.
- The same program that reads only HEAD (change `range(info["commit_query_limit"])` to `range(1)`)
  never finds the key and loses every game.
- A program that guesses the 24 hex digits without reading the history wins with probability
  2⁻⁹⁶ (there are 16²⁴ = 2⁹⁶ possible values).

This is not an attack on SHA-1 or SHA-256: no hash is broken. It shows that deleting a file in a
new commit leaves the old file in the history, and that the real fix is to revoke the key.

## What is in the kit

| File | What it does |
| --- | --- |
| `run_game.py` | plays fresh games against your program and counts the wins. Your program runs in a separate Python process and reaches the game only through the four methods. |
| `oracle.py` | the game: the six commits, the Git object ids, the limits and the judge. |
| `starters/recover.py` | a starting point with one `# TODO`. |
| `solutions/history_walk.py` | the worked solution, with comments. |
| `labkit/helpers.py` | the helpers that are also in scope on the page: `hex`, `xor`, `blocks`, `concat`, `equal`, `complement`, `fill`. |
| `fixtures/history.json` | object ids for one fixed key, made with the real `git` program; the page's tests and the kit's tests both check them. |
| `tests/test_kit.py` | the kit's own tests: `python3 -m unittest discover -s tests` |
