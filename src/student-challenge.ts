import 'crypto-lab-hidden-bit/experiments/style.css'
import {
  mountStudentWorkspace,
  type StudentExercise,
  type StudentWorkspace,
} from 'crypto-lab-hidden-bit/experiments'

import starter from '../python/starters/recover.py?raw'
import solution from '../python/solutions/history_walk.py?raw'
import {
  COMMIT_QUERY_LIMIT,
  CREDENTIAL_LENGTH,
  OBJECT_QUERY_LIMIT,
  createGhostCommitRecoveryChallenge,
} from './challenge/history-recovery'
import { withReading } from './reading'

export const PYTHON_STARTER = starter
export const PYTHON_HISTORY_WALK = solution

const exercise: StudentExercise<Uint8Array> = {
  id: 'ghost-commit-history-recovery',
  label: 'Recover the credential from reachable history',
  description:
    'Walk backward from public HEAD, inspect reachable trees and blobs, and return the credential that the newest snapshot no longer contains.',
  inputHint:
    `Return exactly ${CREDENTIAL_LENGTH} UTF-8 bytes: the declared prefix followed by the fresh 96-bit lowercase-hex suffix.`,
  apiHint:
    'def recover(oracle) calls info(), then commit(oid), tree(oid) and blob(oid). Object reads are capability-bound: follow only ids returned by an earlier call.',
  metric: {
    kind: 'recovery',
    explanation:
      'Recovery success is the fraction of fresh six-commit repositories for which the returned bytes equal the planted credential, a full reachable-history scan finds it and a HEAD-only scan does not. A blind suffix guess succeeds with probability 2⁻⁹⁶.',
  },
  card: withReading('challenge', {
    construction:
      'The lab’s real Git object writer rebuilds the fixed six-commit billing-service scenario with a fresh 96-bit credential suffix and either SHA-1 or SHA-256 object ids.',
    game:
      'Starting only from public HEAD, follow commit parents and tree entries until a historical blob yields the deleted credential.',
    budget:
      `${COMMIT_QUERY_LIMIT} commit reads, ${OBJECT_QUERY_LIMIT} capability-bound tree/blob reads and one public info call. Invalid or unreachable calls consume their applicable allowance before failing closed.`,
    predict:
      'A complete parent-chain and tree walk should recover every fresh credential; guessing the suffix without reading history has probability 2⁻⁹⁶.',
  }),
  starter: 'async function attack(_oracle) { return new Uint8Array(37); }',
  python: {
    starter,
    apiHint:
      'def recover(oracle) -> bytes returns the exact UTF-8 credential. commit takes an object-id string; tree returns entry dictionaries; blob returns bytes.',
  },
  worked: {
    source: 'async function attack(_oracle) { return new Uint8Array(37); }',
    pythonSource: solution,
    title: 'Walk every reachable parent and tree',
    prediction: 'Exact credential recovery on every generated repository.',
    explanation:
      'Deleting the source line changes HEAD but does not mutate the older commit, tree or blob. The solution treats object ids as capabilities, walks the complete parent chain, caches repeated objects and searches historical blob bytes for the declared fictional credential prefix. This demonstrates reachable-history exposure, not a hash preimage or collision attack.',
  },
  createGame: () => createGhostCommitRecoveryChallenge(),
}

export function mountGhostCommitChallenge(panel: HTMLElement): StudentWorkspace {
  panel.classList.add('student-workspace')
  return mountStudentWorkspace(panel, {
    exercises: [exercise],
    kind: 'Recover',
    level: 'Intermediate',
    heading: 'Challenge',
    kicker: 'STUDENT-WRITTEN PYTHON',
    goal: 'Recover a deleted credential from the immutable Git objects still reachable through public history.',
    intro:
      'The newest checkout is clean, but its parent chain still names the earlier file bytes. Your program follows the same public object graph as the live lab and measures whether it can recover the credential that deletion left behind.',
    rules:
      'Each trial rebuilds the fixed six-commit scenario with a fresh 96-bit credential suffix and a freshly selected Git object format. Start from HEAD, follow only returned object ids, and return the exact UTF-8 credential. The checker independently requires exact bytes, a matching reachable-history finding and a clean HEAD-only scan; malformed calls, wrong return types, exceptions and timeouts fail closed.',
    runtimeHint:
      'Every trial receives a fresh Python namespace and fresh in-memory repository. Python runs in an isolated worker with an external deadline; a timeout terminates it and a later Run starts clean.',
    traceHint:
      'The transcript contains only public commit, tree and blob objects requested by the program. It never prints the planted credential except when the program reads the historical blob that contains it.',
    languages: ['python'],
    classroom: {
      title: 'A classroom experiment',
      steps: [
        'Record HEAD and the selected digest width from info().',
        'Walk each commit’s first parent and inspect its root tree.',
        'Recursively follow tree entries, caching object ids Git reused.',
        'Explain why changing object format would not revoke an exposed credential.',
      ],
      handIn:
        'Submit your Python program, completed run identifier and successes, plus one sentence distinguishing source deletion from credential revocation.',
    },
    defaultTrials: 10,
    maxTrials: 20,
    pythonKit: {
      href: 'ghost-commit-python-kit.zip',
      label: 'Download the Python kit',
    },
    exportFilename: 'ghost-commit-history-recovery.json',
  })
}
