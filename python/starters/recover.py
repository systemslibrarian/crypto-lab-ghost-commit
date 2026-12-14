def recover(oracle) -> bytes:
    """Return the deleted credential's exact UTF-8 bytes."""
    info = oracle.info()

    # Available calls:
    # commit = oracle.commit(info["head"])
    # entries = oracle.tree(commit["tree"])
    # contents = oracle.blob(entries[0]["oid"])
    # Follow returned parents and tree entries; do not guess object ids.
    _ = info
    return b""
