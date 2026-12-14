def recover(oracle) -> bytes:
    info = oracle.info()
    prefix = info["credential_prefix"].encode("ascii")
    cursor = info["head"]
    seen_trees = set()
    seen_blobs = set()

    def inspect_tree(root):
        stack = [root]
        while stack:
            tree_id = stack.pop()
            if tree_id in seen_trees:
                continue
            seen_trees.add(tree_id)
            for entry in oracle.tree(tree_id):
                if entry["kind"] == "tree":
                    stack.append(entry["oid"])
                    continue
                blob_id = entry["oid"]
                if blob_id in seen_blobs:
                    continue
                seen_blobs.add(blob_id)
                contents = oracle.blob(blob_id)
                start = contents.find(prefix)
                if start >= 0:
                    end = start + len(prefix) + 24
                    candidate = contents[start:end]
                    if len(candidate) == len(prefix) + 24:
                        return candidate
        return None

    for _ in range(info["commit_query_limit"]):
        commit = oracle.commit(cursor)
        found = inspect_tree(commit["tree"])
        if found is not None:
            return found
        parents = commit["parents"]
        if not parents:
            break
        cursor = parents[0]

    return b""
