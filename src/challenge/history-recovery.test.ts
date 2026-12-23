import { describe, expect, it } from 'vitest'
import fixture from '../../python/fixtures/history.json'

import { utf8 } from '../git/objects'
import { Repo } from '../git/repo'
import { scanHead, scanHistory } from '../scan/scanner'
import {
  COMMIT_QUERY_LIMIT,
  CREDENTIAL_LENGTH,
  CREDENTIAL_PREFIX,
  CREDENTIAL_SUFFIX_BYTES,
  LOST_TITLE,
  OBJECT_QUERY_LIMIT,
  WON_TITLE,
  buildHistoryRecoveryInstance,
  createGhostCommitRecoveryChallenge,
  evaluateHistoryRecovery,
  explainHistoryRecovery,
  parseTreeObject,
  type HistoryRecoveryInstance,
} from './history-recovery'

const FIXED_SECRET = `${CREDENTIAL_PREFIX}0123456789abcdef01234567`

interface PublicInfo {
  readonly head: string
  readonly object_format: 'sha1' | 'sha256'
  readonly digest_bytes: number
  readonly credential_prefix: string
  readonly credential_suffix_bits: number
  readonly commit_query_limit: number
  readonly object_query_limit: number
}

interface CommitWire {
  readonly oid: string
  readonly tree: string
  readonly parents: string[]
  readonly message: string
}

interface TreeWire {
  readonly kind: 'tree' | 'blob'
  readonly oid: string
}

function asInfo(value: unknown): PublicInfo {
  return value as PublicInfo
}

function asCommit(value: unknown): CommitWire {
  return value as CommitWire
}

function asTree(value: unknown): TreeWire[] {
  return value as TreeWire[]
}

async function recoverFromPublicHistory(
  game: Awaited<ReturnType<typeof createGhostCommitRecoveryChallenge>>,
  commitsToRead?: number,
): Promise<Uint8Array> {
  const info = asInfo(await game.oracles.info!(undefined))
  const prefix = utf8(info.credential_prefix)
  const seenTrees = new Set<string>()
  const seenBlobs = new Set<string>()
  let cursor = info.head

  const inspectTree = async (root: string): Promise<Uint8Array | null> => {
    const stack = [root]
    while (stack.length > 0) {
      const oid = stack.pop()!
      if (seenTrees.has(oid)) continue
      seenTrees.add(oid)
      for (const entry of asTree(await game.oracles.tree!(oid))) {
        if (entry.kind === 'tree') {
          stack.push(entry.oid)
          continue
        }
        if (seenBlobs.has(entry.oid)) continue
        seenBlobs.add(entry.oid)
        const blob = await game.oracles.blob!(entry.oid) as Uint8Array
        for (let offset = 0; offset <= blob.length - CREDENTIAL_LENGTH; offset += 1) {
          if (!prefix.every((byte, index) => blob[offset + index] === byte)) continue
          return blob.slice(offset, offset + CREDENTIAL_LENGTH)
        }
      }
    }
    return null
  }

  for (let query = 0; query < (commitsToRead ?? info.commit_query_limit); query += 1) {
    const commit = asCommit(await game.oracles.commit!(cursor))
    const recovered = await inspectTree(commit.tree)
    if (recovered) return recovered
    if (commit.parents.length === 0) break
    cursor = commit.parents[0]!
  }
  return utf8(`${CREDENTIAL_PREFIX}${'0'.repeat(CREDENTIAL_SUFFIX_BYTES * 2)}`)
}

describe('Ghost Commit recovery Challenge', () => {
  it('pins the six-commit budget, 96-bit suffix and exact byte schema', async () => {
    expect(CREDENTIAL_SUFFIX_BYTES).toBe(12)
    expect(CREDENTIAL_LENGTH).toBe(37)
    expect(COMMIT_QUERY_LIMIT).toBe(6)
    expect(OBJECT_QUERY_LIMIT).toBe(48)

    for (const algo of ['sha1', 'sha256'] as const) {
      const game = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo })
      const info = asInfo(await game.oracles.info!(undefined))
      expect(info).toEqual({
        head: expect.stringMatching(new RegExp(`^[0-9a-f]{${algo === 'sha1' ? 40 : 64}}$`)),
        object_format: algo,
        digest_bytes: algo === 'sha1' ? 20 : 32,
        credential_prefix: CREDENTIAL_PREFIX,
        credential_suffix_bits: 96,
        commit_query_limit: 6,
        object_query_limit: 48,
      })
      expect(() => game.parseResult(new Array(CREDENTIAL_LENGTH - 1).fill(0))).toThrow(/exactly 37 bytes/)
      game.dispose?.()
    }
  })

  it('uses the real six-commit Git object graph and never publishes the credential in info', async () => {
    for (const algo of ['sha1', 'sha256'] as const) {
      const instance = await buildHistoryRecoveryInstance({ secret: FIXED_SECRET, algo })
      expect(instance.repo.log).toHaveLength(6)
      expect(instance.info.head).toBe(fixture.formats[algo].head)
      expect(instance.repo.store.size).toBe(fixture.formats[algo].object_count)
      expect(instance.repo.store.entries().find(([, object]) =>
        object.type === 'blob' && object.text.includes(FIXED_SECRET))?.[0],
      ).toBe(fixture.formats[algo].leaked_blob)
      expect(instance.repo.head?.snapshot['src/config.py']).toBeUndefined()
      expect(instance.repo.walkHistory()).toHaveLength(6)
      expect(JSON.stringify(instance.info)).not.toContain(FIXED_SECRET)

      const [head, history] = await Promise.all([
        scanHead(instance.repo),
        scanHistory(instance.repo),
      ])
      expect(head.findings.some((finding) => finding.value === FIXED_SECRET)).toBe(false)
      expect(history.findings.some(
        (finding) => finding.value === FIXED_SECRET && !finding.atHead,
      )).toBe(true)
    }
  })

  it('generates a fresh planted credential for every unseeded instance', async () => {
    const first = await buildHistoryRecoveryInstance()
    const second = await buildHistoryRecoveryInstance()
    expect(first.secret).toMatch(/^acmepay_live_[0-9a-f]{24}$/)
    expect(second.secret).toMatch(/^acmepay_live_[0-9a-f]{24}$/)
    expect(first.secret).not.toBe(second.secret)
    // Both object formats are drawn: forty games in one format has probability 2 × 2⁻⁴⁰.
    const formats = new Set<string>()
    for (let game = 0; game < 40; game += 1) formats.add((await buildHistoryRecoveryInstance()).repo.algo)
    expect([...formats].sort()).toEqual(['sha1', 'sha256'])
  })

  it('capability-binds commit, tree and blob reads to previously revealed links', async () => {
    const instance = await buildHistoryRecoveryInstance({ secret: FIXED_SECRET, algo: 'sha1' })
    const oldest = instance.repo.log[0]!
    const historicalBlob = instance.repo.store.entries().find(([, object]) =>
      object.type === 'blob' && object.text.includes(FIXED_SECRET))?.[0]
    expect(historicalBlob).toBeDefined()

    const commitGame = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    await commitGame.oracles.info!(undefined)
    await expect(commitGame.oracles.commit!(oldest.hash)).rejects.toThrow(/not reachable/)

    const treeGame = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    await treeGame.oracles.info!(undefined)
    await expect(treeGame.oracles.tree!(oldest.tree)).rejects.toThrow(/not reachable/)

    const blobGame = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    await blobGame.oracles.info!(undefined)
    await expect(blobGame.oracles.blob!(historicalBlob!)).rejects.toThrow(/not reachable/)

    // Reading HEAD reveals its own tree and its parent, and nothing older.
    const headHash = instance.repo.head!.hash
    const afterHead = async () => {
      const game = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
      const head = asCommit(await game.oracles.commit!(headHash))
      expect(head.parents).toEqual([instance.repo.log[4]!.hash])
      return { game, head }
    }
    const olderCommit = await afterHead()
    await expect(olderCommit.game.oracles.commit!(oldest.hash)).rejects.toThrow(/commit is not reachable/)
    const olderTree = await afterHead()
    await expect(olderTree.game.oracles.tree!(oldest.tree)).rejects.toThrow(/tree is not reachable/)
    const olderBlob = await afterHead()
    await olderBlob.game.oracles.tree!(olderBlob.head.tree)
    await expect(olderBlob.game.oracles.blob!(historicalBlob!)).rejects.toThrow(/blob is not reachable/)
  })

  it('accepts the complete public history walk and rejects a fixed control', async () => {
    for (const algo of ['sha1', 'sha256'] as const) {
      const solved = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo })
      const answer = await recoverFromPublicHistory(solved)
      expect(new TextDecoder().decode(answer)).toBe(FIXED_SECRET)
      const outcome = await solved.finish(solved.parseResult(answer))
      expect(outcome.won).toBe(true)
      expect(outcome.record).toEqual({
        exact_credential: true,
        reachable_history_match: true,
        clean_head_scan: true,
        object_format: algo,
      })

      expect(outcome.title).toBe(WON_TITLE)

      const control = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo })
      const wrong = utf8(`${CREDENTIAL_PREFIX}000000000000000000000000`)
      const rejected = await control.finish(control.parseResult(wrong))
      expect(rejected.won).toBe(false)
      expect(rejected.title).toBe(LOST_TITLE)
      expect(rejected.record).toMatchObject({ exact_credential: false })

      // The control: the same walk with its idea removed. It reads HEAD only and follows no parent.
      const headOnly = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo })
      const guess = await recoverFromPublicHistory(headOnly, 1)
      expect((await headOnly.finish(headOnly.parseResult(guess))).won).toBe(false)
    }
  })

  it('explains the first failed condition in plain words', () => {
    const base = { exact: true, historicalMatch: true, cleanHead: true }
    expect(explainHistoryRecovery({ ...base, won: true })).toBe(
      'You returned the exact fresh credential. The lab’s scanner confirms that it is in an older commit and no longer in HEAD.',
    )
    expect(explainHistoryRecovery({ ...base, exact: false, won: false })).toBe(
      'These bytes are not the credential that this game planted. Return the exact 37 bytes from the old file.',
    )
    expect(explainHistoryRecovery({ ...base, historicalMatch: false, won: false })).toBe(
      'The lab’s scanner did not find this credential in an older commit.',
    )
    expect(explainHistoryRecovery({ ...base, cleanHead: false, won: false })).toBe(
      'The lab’s scanner still finds this credential in HEAD, the newest commit.',
    )
  })

  it('checks exact equality, reachable-history evidence and clean HEAD independently', async () => {
    const instance = await buildHistoryRecoveryInstance({ secret: FIXED_SECRET, algo: 'sha256' })
    const short = await evaluateHistoryRecovery(
      utf8(FIXED_SECRET).slice(0, CREDENTIAL_LENGTH - 1),
      instance,
    )
    expect(short).toEqual({ exact: false, historicalMatch: true, cleanHead: true, won: false })
    const wrong = await evaluateHistoryRecovery(
      utf8(`${CREDENTIAL_PREFIX}ffffffffffffffffffffffff`),
      instance,
    )
    expect(wrong).toEqual({ exact: false, historicalMatch: true, cleanHead: true, won: false })

    const absentSecret = `${CREDENTIAL_PREFIX}eeeeeeeeeeeeeeeeeeeeeeee`
    const absent = await evaluateHistoryRecovery(
      utf8(absentSecret),
      { ...instance, secret: absentSecret } as HistoryRecoveryInstance,
    )
    expect(absent).toEqual({ exact: true, historicalMatch: false, cleanHead: true, won: false })

    const currentOnlyRepo = new Repo('sha1')
    await currentOnlyRepo.commit({
      message: 'Credential exists only at HEAD',
      snapshot: { 'src/current.txt': FIXED_SECRET },
      author: {
        name: 'Ada Rivera',
        email: 'ada@billing.example',
        timestamp: 1_717_200_000,
        tz: '+0000',
      },
    })
    const currentOnly = await evaluateHistoryRecovery(
      utf8(FIXED_SECRET),
      { ...instance, repo: currentOnlyRepo } as HistoryRecoveryInstance,
    )
    expect(currentOnly).toEqual({ exact: true, historicalMatch: false, cleanHead: false, won: false })

    await instance.repo.commit({
      message: 'Reintroduce the exposed credential',
      snapshot: { ...instance.repo.head!.snapshot, 'src/reintroduced.txt': FIXED_SECRET },
      author: {
        name: 'Ada Rivera',
        email: 'ada@billing.example',
        timestamp: 1_717_221_600,
        tz: '+0000',
      },
    })
    const dirtyHead = await evaluateHistoryRecovery(utf8(FIXED_SECRET), instance)
    expect(dirtyHead).toEqual({ exact: true, historicalMatch: true, cleanHead: false, won: false })
  })

  it('enforces the public-call budget and strict argument and return schemas', async () => {
    const duplicateInfo = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    await duplicateInfo.oracles.info!(undefined)
    await expect(duplicateInfo.oracles.info!(undefined)).rejects.toThrow(/at most once/)

    const infoArgument = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    await expect(infoArgument.oracles.info!('secret')).rejects.toThrow(/no argument/)

    const commitBudget = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    const head = asInfo(await commitBudget.oracles.info!(undefined)).head
    for (let query = 0; query < COMMIT_QUERY_LIMIT; query += 1) {
      await commitBudget.oracles.commit!(head)
    }
    await expect(commitBudget.oracles.commit!(head)).rejects.toThrow(/Over budget/)

    // After info(), 48 object reads are allowed, and the 49th is refused with the game's own message.
    const objectBudget = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    const objectHead = asInfo(await objectBudget.oracles.info!(undefined)).head
    const root = asCommit(await objectBudget.oracles.commit!(objectHead)).tree
    for (let query = 0; query < OBJECT_QUERY_LIMIT; query += 1) {
      await objectBudget.oracles.tree!(root)
    }
    await expect(objectBudget.oracles.tree!(root)).rejects.toThrow('This game allows at most 48 public tree/blob reads.')

    const upper = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    const upperHead = asInfo(await upper.oracles.info!(undefined)).head
    await expect(upper.oracles.commit!(upperHead.toUpperCase())).rejects.toThrow(
      'oracle.commit(oid) needs one lowercase 40-character sha1 object id.',
    )
    const swapped = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    const swappedTree = asCommit(await swapped.oracles.commit!(asInfo(await swapped.oracles.info!(undefined)).head)).tree
    await expect(swapped.oracles.blob!(swappedTree)).rejects.toThrow(/blob is not reachable/)

    const resultSchema = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    expect(() => resultSchema.parseResult('not bytes')).toThrow(/byte array/)
    expect(() => resultSchema.parseResult(new Array(CREDENTIAL_LENGTH).fill(-1))).toThrow(/0 to 255/)
  })

  it('parses SHA-1 and SHA-256 tree entries and refuses malformed storage bytes', async () => {
    for (const algo of ['sha1', 'sha256'] as const) {
      const instance = await buildHistoryRecoveryInstance({ secret: FIXED_SECRET, algo })
      const stored = instance.repo.store.get(instance.repo.head!.tree)!
      const entries = parseTreeObject(stored.bytes, algo)
      expect(entries.map((entry) => entry.name)).toEqual(['README.md', 'src'])
      expect(entries[1]).toMatchObject({ mode: '40000', kind: 'tree' })
      expect(entries.every((entry) => entry.oid.length === (algo === 'sha1' ? 40 : 64))).toBe(true)
    }
    expect(() => parseTreeObject(utf8('100644 broken'), 'sha1')).toThrow(/malformed/)
  })
})
