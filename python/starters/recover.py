def recover(oracle) -> bytes:
    """Return the deleted credential as exactly 37 bytes: the prefix and 24 hex digits."""
    info = oracle.info()  # call info() once, with no argument
    print("HEAD:", info["head"], "format:", info["object_format"])

    head = oracle.commit(info["head"])
    print("HEAD commit:", head["message"], "tree:", head["tree"], "parents:", head["parents"])

    # What the three other calls return:
    #   oracle.commit(oid) -> {"oid": ..., "tree": ..., "parents": [...], "message": ...}
    #   oracle.tree(oid)   -> a list of entries {"mode": ..., "name": ..., "kind": "tree" or "blob", "oid": ...}
    #   oracle.blob(oid)   -> the file's bytes
    # You may only ask for ids that an earlier answer gave you.

    # TODO: find the credential and return its 37 bytes.
    # This placeholder has the right length but almost never wins.
    return info["credential_prefix"].encode("ascii") + b"0" * 24
