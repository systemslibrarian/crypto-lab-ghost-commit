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
  CREDENTIAL_PREFIX,
  CREDENTIAL_SUFFIX_BYTES,
  OBJECT_QUERY_LIMIT,
  createGhostCommitRecoveryChallenge,
} from './challenge/history-recovery'
import { withReading } from './reading'

export const PYTHON_STARTER = starter
export const PYTHON_HISTORY_WALK = solution

const exercise: StudentExercise<Uint8Array> = {
  id: 'ghost-commit-history-recovery',
  label: 'Recover the deleted credential from older commits',
  description:
    'Start at HEAD, the newest commit. Follow the parent links back in time, read each commit’s trees (folders) and blobs (file contents), and return the credential that HEAD no longer contains.',
  inputHint:
    `Return exactly ${CREDENTIAL_LENGTH} bytes: the prefix ${CREDENTIAL_PREFIX} and then ${CREDENTIAL_SUFFIX_BYTES * 2} lowercase hex digits.`,
  apiHint:
    `recover(oracle) may call info() once, commit(oid) up to ${COMMIT_QUERY_LIMIT} times, and tree(oid) and blob(oid) up to ${OBJECT_QUERY_LIMIT} times together. Ask only for an id that an earlier answer gave you.`,
  metric: {
    kind: 'recovery',
    explanation:
      `Success rate: the share of fresh games in which your program returned the exact planted credential. In every game the lab’s scanner also confirms that the credential is in an older commit and not in HEAD. A guess of the ${CREDENTIAL_SUFFIX_BYTES * 2} hex digits without reading the history wins with probability 2⁻⁹⁶, because there are 16²⁴ = 2⁹⁶ of them.`,
  },
  card: withReading('challenge', {
    construction:
      `The lab’s own Git object code builds the six commits of the billing service from the exhibits above. In every game it plants a new credential, ${CREDENTIAL_PREFIX} and ${CREDENTIAL_SUFFIX_BYTES * 2} random hex digits (96 bits), and picks SHA-1 or SHA-256 object ids at random.`,
    game:
      'You get only the id of HEAD. In HEAD the credential is gone: one commit replaced it and the next deleted the file. Follow the parent links back from HEAD, and read trees and blobs, until a blob still holds it.',
    budget:
      `One info() call, ${COMMIT_QUERY_LIMIT} commit() calls, and ${OBJECT_QUERY_LIMIT} tree() and blob() calls together. A wrong id, an id that no earlier answer gave you, or one call more than allowed ends the game as an error, never as a win.`,
    predict:
      'How many commits back from HEAD will your program find the credential? What success rate do you expect, and what rate would a program get that reads only HEAD?',
  }),
  starter: 'async function attack(_oracle) { return new Uint8Array(37); }',
  python: {
    starter,
    apiHint:
      'def recover(oracle) -> bytes. info() gives a dictionary with head, the object format and the limits. commit(oid) gives a dictionary with tree, parents and message. tree(oid) gives a list of entries, each with mode, name, kind ("tree" or "blob") and oid. blob(oid) gives the file’s bytes. Every oid is a lowercase hex string.',
  },
  worked: {
    source: 'async function attack(_oracle) { return new Uint8Array(37); }',
    pythonSource: solution,
    title: 'Walk back through the parent commits',
    prediction: 'It returns the exact credential in every game (10 of 10), two commits back from HEAD.',
    explanation:
      'Removing the line and deleting the file made new commits. They did not change any older commit, tree or blob: Git never edits an object, it only adds new ones. So the parent links lead back from HEAD to a commit whose tree still names the old config.py blob, and that blob still holds the credential. The solution follows the first parent back from HEAD, reads every tree and blob of each commit (it skips ids it has already read, because Git reuses unchanged objects), and searches each blob for the prefix. No hash is broken here: this is not a collision or preimage attack. The fix is not in Git: revoke the key at the service that issued it, as the exhibit “The fix, and the four things that are not” shows.',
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
    goal: 'Write a Python program that finds a deleted credential in the older commits of a Git repository.',
    intro:
      'The newest commit, HEAD, no longer contains the credential. But every commit names its parent, and the older commits still name the old file. Your program gets only the id of HEAD and follows these links back to the credential.',
    rules:
      `Each game builds the same six commits again, with a new random credential and SHA-1 or SHA-256 ids. You win a game when you return the exact credential, all ${CREDENTIAL_LENGTH} bytes. In every game the lab’s scanner also confirms that the credential is in an older commit and not in HEAD. A wrong id, a call over the limits, a wrong return type, an exception or more than 4 seconds ends the game as an error, never as a win.`,
    runtimeHint:
      'Every game runs your program again from a fresh start, with a new repository. Python runs in your browser, apart from the page. If a game takes more than 4 seconds, Python is stopped, and the next run starts it again.',
    traceHint:
      'The record of the last game lists every call your program made and what it got back. The credential appears in it only if your program read the old blob that holds it.',
    languages: ['python'],
    classroom: {
      title: 'A classroom experiment',
      steps: [
        'Run the starter. Write down HEAD and the object format that info() gives.',
        'Follow each commit’s first parent back from HEAD and list the files in its tree.',
        'Read the trees inside trees too. Note which blob ids appear in more than one commit, and why Git reuses them.',
        'Explain why deleting the file in a new commit, or moving the repository to SHA-256 ids, does not make the credential safe again.',
      ],
      handIn:
        'Hand in your Python program, the exported experiment JSON of a 10-game run, and one sentence on the difference between deleting a credential from the code and revoking it.',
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
