def recover(oracle) -> bytes:
    info = oracle.info()
    prefix = info["credential_prefix"].encode("ascii")
    length = len(prefix) + info["credential_suffix_bits"] // 4  # 13 + 24 hex digits = 37 bytes
    cursor = info["head"]
    seen_trees = set()
    seen_blobs = set()

    def inspect_tree(root):
        # Read one snapshot: a tree lists files (blobs) and folders (trees).
        stack = [root]
        while stack:
            tree_id = stack.pop()
            if tree_id in seen_trees:
                continue  # Git reuses an unchanged folder, so skip trees already read
            seen_trees.add(tree_id)
            for entry in oracle.tree(tree_id):
                if entry["kind"] == "tree":
                    stack.append(entry["oid"])
                    continue
                blob_id = entry["oid"]
                if blob_id in seen_blobs:
                    continue  # the same file bytes have the same id in every commit
                seen_blobs.add(blob_id)
                contents = oracle.blob(blob_id)
                start = contents.find(prefix)
                if start >= 0 and start + length <= len(contents):
                    return contents[start:start + length]
        return b""

    # Deleting the line made new commits, but each commit still names its parent,
    # and the older commits still name the old file bytes. Walk back from HEAD.
    for _ in range(info["commit_query_limit"]):
        commit = oracle.commit(cursor)
        found = inspect_tree(commit["tree"])
        if found:
            return found
        if not commit["parents"]:
            break  # the first commit has no parent
        cursor = commit["parents"][0]

    return prefix + b"0" * 24  # not found: a placeholder of the right length
