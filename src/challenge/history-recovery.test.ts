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
  OBJECT_QUERY_LIMIT,
  buildHistoryRecoveryInstance,
  createGhostCommitRecoveryChallenge,
  evaluateHistoryRecovery,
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

  for (let query = 0; query < info.commit_query_limit; query += 1) {
    const commit = asCommit(await game.oracles.commit!(cursor))
    const recovered = await inspectTree(commit.tree)
    if (recovered) return recovered
    if (commit.parents.length === 0) break
    cursor = commit.parents[0]!
  }
  return new Uint8Array()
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

      const control = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo })
      const wrong = utf8(`${CREDENTIAL_PREFIX}000000000000000000000000`)
      const rejected = await control.finish(control.parseResult(wrong))
      expect(rejected.won).toBe(false)
      expect(rejected.record).toMatchObject({ exact_credential: false })
    }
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

    const objectBudget = await createGhostCommitRecoveryChallenge({ secret: FIXED_SECRET, algo: 'sha1' })
    const objectHead = asInfo(await objectBudget.oracles.info!(undefined)).head
    const root = asCommit(await objectBudget.oracles.commit!(objectHead)).tree
    for (let query = 0; query < OBJECT_QUERY_LIMIT; query += 1) {
      await objectBudget.oracles.tree!(root)
    }
    await expect(objectBudget.oracles.tree!(root)).rejects.toThrow(/at most 49 calls|at most 48/)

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
