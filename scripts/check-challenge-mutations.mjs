/** Tier-A Challenge mutations. Every acceptance-condition mutant must change
 * the production artifact and fail its named owning unit assertion. */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const temporary = mkdtempSync(join(tmpdir(), 'ghost-commit-challenge-mutations-'))
const sourceFile = 'src/challenge/history-recovery.ts'
const testFile = 'src/challenge/history-recovery.test.ts'
const original = readFileSync(join(root, sourceFile), 'utf8')

const contractOwner = 'pins the six-commit budget, 96-bit suffix and exact byte schema'
const evidenceOwner = 'checks exact equality, reachable-history evidence and clean HEAD independently'
const capabilityOwner = 'capability-binds commit, tree and blob reads to previously revealed links'
const recoveryOwner = 'accepts the complete public history walk and rejects a fixed control'
const schemaOwner = 'enforces the public-call budget and strict argument and return schemas'
const freshOwner = 'generates a fresh planted credential for every unseeded instance'
const explainOwner = 'explains the first failed condition in plain words'

const mutations = [
  ['suffix entropy reduced', 'export const CREDENTIAL_SUFFIX_BYTES = 12', 'export const CREDENTIAL_SUFFIX_BYTES = 11', contractOwner],
  ['commit budget enlarged', 'export const COMMIT_QUERY_LIMIT = 6', 'export const COMMIT_QUERY_LIMIT = 7', contractOwner],
  ['object budget enlarged', 'export const OBJECT_QUERY_LIMIT = 48', 'export const OBJECT_QUERY_LIMIT = 49', contractOwner],
  [
    'answer length boundary shifted',
    'const exact = answer.length === CREDENTIAL_LENGTH',
    'const exact = answer.length === CREDENTIAL_LENGTH - 1',
    evidenceOwner,
  ],
  [
    'answer byte equality inverted',
    'byte === encoder.encode(instance.secret)[index]',
    'byte !== encoder.encode(instance.secret)[index]',
    evidenceOwner,
  ],
  [
    'clean HEAD predicate inverted',
    'const cleanHead = !head.findings.some((finding) => finding.value === instance.secret)',
    'const cleanHead = head.findings.some((finding) => finding.value === instance.secret)',
    evidenceOwner,
  ],
  [
    'historical value match accepts other findings',
    '(finding) => finding.value === instance.secret && !finding.atHead,',
    '(finding) => finding.value !== instance.secret && !finding.atHead,',
    evidenceOwner,
  ],
  [
    'only HEAD findings accepted as history',
    '(finding) => finding.value === instance.secret && !finding.atHead,',
    '(finding) => finding.value === instance.secret && finding.atHead,',
    evidenceOwner,
  ],
  [
    'exact-answer condition removed from win',
    'won: exact && historicalMatch && cleanHead',
    'won: historicalMatch && cleanHead',
    recoveryOwner,
  ],
  [
    'history-evidence condition removed from win',
    'won: exact && historicalMatch && cleanHead',
    'won: exact && cleanHead',
    evidenceOwner,
  ],
  [
    'clean-HEAD condition removed from win',
    'won: exact && historicalMatch && cleanHead',
    'won: exact && historicalMatch',
    evidenceOwner,
  ],
  [
    'commit capability guard bypassed',
    'if (!revealedCommits.has(oid)) {',
    'if (false && !revealedCommits.has(oid)) {',
    capabilityOwner,
  ],
  [
    'tree capability guard bypassed',
    'if (!revealedTrees.has(oid)) {',
    'if (false && !revealedTrees.has(oid)) {',
    capabilityOwner,
  ],
  [
    'blob capability guard bypassed',
    'if (!revealedBlobs.has(oid)) {',
    'if (false && !revealedBlobs.has(oid)) {',
    capabilityOwner,
  ],
  [
    'short result accepted',
    "readBytes(raw, 'recover(oracle) result', { exact: CREDENTIAL_LENGTH })",
    "readBytes(raw, 'recover(oracle) result', { min: 1, max: CREDENTIAL_LENGTH })",
    contractOwner,
  ],
  [
    'planted credential fixed',
    'toHex(crypto.getRandomValues(new Uint8Array(CREDENTIAL_SUFFIX_BYTES)))',
    'toHex(new Uint8Array(CREDENTIAL_SUFFIX_BYTES))',
    freshOwner,
  ],
  [
    'object format fixed',
    "return crypto.getRandomValues(new Uint8Array(1))[0]! & 1 ? 'sha256' : 'sha1'",
    "return 'sha1' as HashAlgo",
    freshOwner,
  ],
  ['info leaks the credential', 'credential_prefix: CREDENTIAL_PREFIX,', 'credential_prefix: secret,', contractOwner],
  ['info may be called twice', 'if (infoCalls > 1) throw', 'if (infoCalls > 2) throw', schemaOwner],
  ['info accepts an argument', 'if (!noArgument(argument)) throw', 'if (false && !noArgument(argument)) throw', schemaOwner],
  [
    'object read limit raised by one',
    'if (objectCalls > OBJECT_QUERY_LIMIT) {',
    'if (objectCalls > OBJECT_QUERY_LIMIT + 1) {',
    schemaOwner,
  ],
  [
    'shared helper limit refuses before the game does',
    'publicLimit: OBJECT_QUERY_LIMIT + 2,',
    'publicLimit: OBJECT_QUERY_LIMIT + 1,',
    schemaOwner,
  ],
  [
    'uppercase object ids accepted',
    '!new RegExp(`^[0-9a-f]{${length}}$`).test(value)',
    // No $ before a backtick here: String.prototype.replace reads $` as a pattern.
    "!new RegExp(`^[0-9a-f]{${length}}`, 'i').test(value) || value.length !== length",
    schemaOwner,
  ],
  [
    'a commit read reveals every commit',
    'commit.parents.forEach((parent) => revealedCommits.add(parent))',
    'instance.repo.log.forEach((entry) => revealedCommits.add(entry.hash))',
    capabilityOwner,
  ],
  [
    'a commit read reveals every tree',
    'revealedTrees.add(commit.tree)',
    'instance.repo.log.forEach((entry) => revealedTrees.add(entry.tree))',
    capabilityOwner,
  ],
  [
    'a tree read reveals every blob',
    'else revealedBlobs.add(entry.oid)',
    'else instance.repo.store.entries().forEach(([oid]) => revealedBlobs.add(oid))',
    capabilityOwner,
  ],
  ['judge reports a win for every answer', 'won: result.won,', 'won: true,', recoveryOwner],
  ['a loss shown with the win title', 'title: result.won ? WON_TITLE : LOST_TITLE,', 'title: WON_TITLE,', recoveryOwner],
  ['win sentence for an exact but unconfirmed answer', '  if (result.won) {', '  if (result.exact) {', explainOwner],
  [
    'history sentence and HEAD sentence swapped',
    'if (!result.historicalMatch) return',
    'if (!result.cleanHead) return',
    explainOwner,
  ],
]

function run(command, args) {
  return spawnSync(command, args, {
    cwd: temporary,
    encoding: 'utf8',
    timeout: 600_000,
    maxBuffer: 32 * 1024 * 1024,
  })
}

function requirePass(command, args, label) {
  const result = run(command, args)
  if (result.error || result.status !== 0) {
    throw new Error(`${label}\n${result.stdout}\n${result.stderr}`)
  }
  return result
}

function artifactHash() {
  const dist = join(temporary, 'dist')
  const files = []
  const walk = (directory) => {
    for (const entry of readdirSync(directory).sort()) {
      const path = join(directory, entry)
      if (statSync(path).isDirectory()) walk(path)
      else files.push(path)
    }
  }
  walk(dist)
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(relative(dist, file))
    hash.update(readFileSync(file))
  }
  return hash.digest('hex')
}

const build = () => {
  requirePass('npm', ['run', 'build'], 'production build failed')
  return artifactHash()
}
const test = () => run('npx', ['vitest', 'run', testFile])
const restore = () => writeFileSync(join(temporary, sourceFile), original)
const skipped = new Set([
  '.git', 'node_modules', 'dist', 'coverage', 'test-results', 'playwright-report',
  'mutation-logs', '__pycache__',
])
const evidence = {
  recordedAt: new Date().toISOString(),
  source: sourceFile,
  expectedMutationCount: mutations.length,
  baselinePassed: false,
  baselineArtifactSha256: '',
  sourceSha256: createHash('sha256').update(original).digest('hex'),
  mutations: [],
  restored: false,
  restoredArtifactSha256: '',
  allKilled: false,
}

try {
  cpSync(root, temporary, {
    recursive: true,
    filter: (path) => !relative(root, path).split(/[\\/]/).some((part) => skipped.has(part)),
  })
  symlinkSync(join(root, 'node_modules'), join(temporary, 'node_modules'), 'dir')

  const baselineTest = test()
  if (baselineTest.status !== 0) {
    throw new Error(`baseline focused test failed\n${baselineTest.stdout}\n${baselineTest.stderr}`)
  }
  evidence.baselinePassed = true
  evidence.baselineArtifactSha256 = build()

  for (const [name, before, after, owner] of mutations) {
    restore()
    const current = readFileSync(join(temporary, sourceFile), 'utf8')
    if (current.split(before).length !== 2) {
      throw new Error(`${name}: mutation anchor must occur exactly once`)
    }
    writeFileSync(join(temporary, sourceFile), current.replace(before, after))
    const mutantArtifactSha256 = build()
    if (mutantArtifactSha256 === evidence.baselineArtifactSha256) {
      throw new Error(`${name}: production artifact did not change`)
    }
    const result = test()
    const output = (result.stdout + result.stderr).replace(/\x1b\[[0-9;]*m/g, '')
    if (result.status === 0 || !output.includes(owner) || !/AssertionError|expected|Error:/.test(output)) {
      throw new Error(`${name}: named owner did not kill the mutant\n${output}`)
    }
    evidence.mutations.push({ name, owner, mutantArtifactSha256, killed: true })
    console.log(`KILLED: ${name} (${owner}).`)
  }

  restore()
  const restoredTest = test()
  evidence.restoredArtifactSha256 = build()
  evidence.restored = restoredTest.status === 0
    && evidence.restoredArtifactSha256 === evidence.baselineArtifactSha256
    && readFileSync(join(temporary, sourceFile), 'utf8') === original
    && readFileSync(join(root, sourceFile), 'utf8') === original
  if (!evidence.restored) {
    throw new Error('restoration did not return the exact source, artifact and passing test')
  }
  evidence.allKilled = evidence.mutations.length === mutations.length
  writeFileSync(
    join(root, 'mutation-evidence-challenge.json'),
    `${JSON.stringify(evidence, null, 2)}\n`,
  )
  console.log(`All ${mutations.length} Challenge mutations were killed; exact artifact and focused tests restored.`)
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
