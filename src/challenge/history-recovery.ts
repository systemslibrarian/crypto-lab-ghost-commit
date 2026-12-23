import {
  createBudgetedGame,
  readBytes,
  type KitJudgement,
  type StudentGame,
  type WireValue,
} from 'crypto-lab-hidden-bit/experiments'

import { HASH_BYTES, type HashAlgo, toHex } from '../git/objects'
import { Repo } from '../git/repo'
import { LEAKED_KEY, SCENARIO } from '../git/scenario'
import { scanHead, scanHistory } from '../scan/scanner'

export const CREDENTIAL_PREFIX = 'acmepay_live_'
export const CREDENTIAL_SUFFIX_BYTES = 12
export const CREDENTIAL_LENGTH = CREDENTIAL_PREFIX.length + CREDENTIAL_SUFFIX_BYTES * 2
export const COMMIT_QUERY_LIMIT = 6
export const OBJECT_QUERY_LIMIT = 48

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface HistoryRecoveryInfo {
  readonly head: string
  readonly object_format: HashAlgo
  readonly digest_bytes: number
  readonly credential_prefix: string
  readonly credential_suffix_bits: number
  readonly commit_query_limit: number
  readonly object_query_limit: number
}

export interface TreeWireEntry {
  readonly mode: string
  readonly name: string
  readonly kind: 'tree' | 'blob'
  readonly oid: string
}

export interface HistoryRecoveryInstance {
  readonly repo: Repo
  readonly secret: string
  readonly info: HistoryRecoveryInfo
}

function noArgument(argument: unknown): boolean {
  return argument === null
    || argument === undefined
    || (Array.isArray(argument) && argument.length === 0)
}

function freshSecret(): string {
  return `${CREDENTIAL_PREFIX}${toHex(crypto.getRandomValues(new Uint8Array(CREDENTIAL_SUFFIX_BYTES)))}`
}

function freshFormat(): HashAlgo {
  return crypto.getRandomValues(new Uint8Array(1))[0]! & 1 ? 'sha256' : 'sha1'
}

function snapshotWithSecret(
  snapshot: Readonly<Record<string, string>>,
  secret: string,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(snapshot).map(([path, content]) => [path, content.replaceAll(LEAKED_KEY, secret)]),
  )
}

export async function buildHistoryRecoveryInstance(
  options: { readonly secret?: string; readonly algo?: HashAlgo } = {},
): Promise<HistoryRecoveryInstance> {
  const secret = options.secret ?? freshSecret()
  if (!new RegExp(`^${CREDENTIAL_PREFIX}[0-9a-f]{24}$`).test(secret)) {
    throw new Error('The planted credential must contain the AcmePay prefix and a 96-bit lowercase-hex suffix.')
  }
  const repo = new Repo(options.algo ?? freshFormat())
  for (const step of SCENARIO) {
    await repo.commit({
      message: step.message,
      snapshot: snapshotWithSecret(step.snapshot, secret),
      author: step.snapshot === SCENARIO[0]?.snapshot
        ? { name: 'Ada Rivera', email: 'ada@billing.example', timestamp: 1_717_200_000, tz: '+0000' }
        : {
            name: 'Ada Rivera',
            email: 'ada@billing.example',
            timestamp: 1_717_200_000 + repo.log.length * 3_600,
            tz: '+0000',
          },
    })
  }
  const head = repo.head
  if (!head) throw new Error('The synthetic repository has no HEAD commit.')
  return {
    repo,
    secret,
    info: {
      head: head.hash,
      object_format: repo.algo,
      digest_bytes: HASH_BYTES[repo.algo],
      credential_prefix: CREDENTIAL_PREFIX,
      credential_suffix_bits: 96,
      commit_query_limit: COMMIT_QUERY_LIMIT,
      object_query_limit: OBJECT_QUERY_LIMIT,
    },
  }
}

function readOid(value: unknown, algo: HashAlgo, method: string): string {
  const length = HASH_BYTES[algo] * 2
  if (typeof value !== 'string' || !new RegExp(`^[0-9a-f]{${length}}$`).test(value)) {
    throw new TypeError(`oracle.${method}(oid) needs one lowercase ${length}-character ${algo} object id.`)
  }
  return value
}

export function parseTreeObject(bytes: Uint8Array, algo: HashAlgo): TreeWireEntry[] {
  const width = HASH_BYTES[algo]
  const entries: TreeWireEntry[] = []
  let offset = 0
  while (offset < bytes.length) {
    const space = bytes.indexOf(0x20, offset)
    const nul = bytes.indexOf(0x00, space + 1)
    if (space <= offset || nul <= space || nul + 1 + width > bytes.length) {
      throw new Error('Stored tree object is malformed.')
    }
    const mode = decoder.decode(bytes.subarray(offset, space))
    const name = decoder.decode(bytes.subarray(space + 1, nul))
    const oid = toHex(bytes.subarray(nul + 1, nul + 1 + width))
    entries.push({ mode, name, kind: mode === '40000' ? 'tree' : 'blob', oid })
    offset = nul + 1 + width
  }
  return entries
}

export interface HistoryRecoveryEvaluation {
  readonly exact: boolean
  readonly historicalMatch: boolean
  readonly cleanHead: boolean
  readonly won: boolean
}

export async function evaluateHistoryRecovery(
  answer: Uint8Array,
  instance: HistoryRecoveryInstance,
): Promise<HistoryRecoveryEvaluation> {
  const exact = answer.length === CREDENTIAL_LENGTH
    && answer.every((byte, index) => byte === encoder.encode(instance.secret)[index])
  const [head, history] = await Promise.all([
    scanHead(instance.repo),
    scanHistory(instance.repo),
  ])
  const cleanHead = !head.findings.some((finding) => finding.value === instance.secret)
  const historicalMatch = history.findings.some(
    (finding) => finding.value === instance.secret && !finding.atHead,
  )
  return { exact, historicalMatch, cleanHead, won: exact && historicalMatch && cleanHead }
}

export const WON_TITLE = 'Historical credential recovered'
export const LOST_TITLE = 'Recovery rejected'

/** The result's sentence for the student: the first condition that failed, or why the answer won. */
export function explainHistoryRecovery(result: HistoryRecoveryEvaluation): string {
  if (result.won) {
    return 'You returned the exact fresh credential. The lab’s scanner confirms that it is in an older commit and no longer in HEAD.'
  }
  if (!result.exact) return `These bytes are not the credential that this game planted. Return the exact ${CREDENTIAL_LENGTH} bytes from the old file.`
  if (!result.historicalMatch) return 'The lab’s scanner did not find this credential in an older commit.'
  return 'The lab’s scanner still finds this credential in HEAD, the newest commit.'
}

export async function createGhostCommitRecoveryChallenge(
  options: { readonly secret?: string; readonly algo?: HashAlgo } = {},
): Promise<StudentGame<Uint8Array>> {
  const instance = await buildHistoryRecoveryInstance(options)
  const revealedCommits = new Set([instance.info.head])
  const revealedTrees = new Set<string>()
  const revealedBlobs = new Set<string>()
  let infoCalls = 0
  let objectCalls = 0

  const chargeObjectRead = (): void => {
    objectCalls += 1
    if (objectCalls > OBJECT_QUERY_LIMIT) {
      throw new Error(`This game allows at most ${OBJECT_QUERY_LIMIT} public tree/blob reads.`)
    }
  }

  return createBudgetedGame<Uint8Array>({
    budget: COMMIT_QUERY_LIMIT,
    // info once plus the object reads, and one more, so that the game's own limits (and
    // their messages) always refuse a call before the shared helper limit does.
    publicLimit: OBJECT_QUERY_LIMIT + 2,
    methods: {
      info: {
        counted: false,
        run(argument: unknown): WireValue {
          infoCalls += 1
          if (infoCalls > 1) throw new Error('Call oracle.info() at most once.')
          if (!noArgument(argument)) throw new TypeError('Call oracle.info() with no argument.')
          return instance.info as unknown as WireValue
        },
      },
      commit: {
        counted: true,
        run(argument: unknown): WireValue {
          const oid = readOid(argument, instance.repo.algo, 'commit')
          if (!revealedCommits.has(oid)) {
            throw new Error('That commit is not reachable through an already revealed parent link.')
          }
          const commit = instance.repo.get(oid)
          if (!commit) throw new Error('That id does not name a commit in this repository.')
          revealedTrees.add(commit.tree)
          commit.parents.forEach((parent) => revealedCommits.add(parent))
          return {
            oid: commit.hash,
            tree: commit.tree,
            parents: [...commit.parents],
            message: commit.message,
          }
        },
      },
      tree: {
        counted: false,
        run(argument: unknown): WireValue {
          chargeObjectRead()
          const oid = readOid(argument, instance.repo.algo, 'tree')
          if (!revealedTrees.has(oid)) {
            throw new Error('That tree is not reachable through an already revealed commit or tree entry.')
          }
          const stored = instance.repo.store.get(oid)
          if (!stored || stored.type !== 'tree') throw new Error('That id does not name a tree object.')
          const entries = parseTreeObject(stored.bytes, instance.repo.algo)
          for (const entry of entries) {
            if (entry.kind === 'tree') revealedTrees.add(entry.oid)
            else revealedBlobs.add(entry.oid)
          }
          return entries as unknown as WireValue
        },
      },
      blob: {
        counted: false,
        run(argument: unknown): WireValue {
          chargeObjectRead()
          const oid = readOid(argument, instance.repo.algo, 'blob')
          if (!revealedBlobs.has(oid)) {
            throw new Error('That blob is not reachable through an already revealed tree entry.')
          }
          const stored = instance.repo.store.get(oid)
          if (!stored || stored.type !== 'blob') throw new Error('That id does not name a blob object.')
          return stored.bytes.slice()
        },
      },
    },
    parseResult(raw: unknown): Uint8Array {
      return readBytes(raw, 'recover(oracle) result', { exact: CREDENTIAL_LENGTH })
    },
    async judge(answer): Promise<KitJudgement> {
      const result = await evaluateHistoryRecovery(answer, instance)
      return {
        won: result.won,
        title: result.won ? WON_TITLE : LOST_TITLE,
        detail: explainHistoryRecovery(result),
        record: {
          exact_credential: result.exact,
          reachable_history_match: result.historicalMatch,
          clean_head_scan: result.cleanHead,
          object_format: instance.repo.algo,
        },
      }
    },
  })
}
