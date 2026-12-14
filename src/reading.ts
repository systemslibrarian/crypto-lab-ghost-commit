import {
  renderReadingSection,
  withReadingNotes,
  type ReadingData,
  type StudentExerciseCard,
} from 'crypto-lab-hidden-bit/experiments'

/** Five primary/official sources were read under the rollout cap. DOI records
 * and stable official URLs were rechecked on 14 December 2026. */
export const READING_DATA = {
  papers: {
    pushedByAccident: {
      url: 'https://www.usenix.org/conference/usenixsecurity23/presentation/krause',
      cite: 'Alexander Krause, Jan H. Klemmer, Nicolas Huaman, Dominik Wermke, Yasemin Acar and Sascha Fahl, “Pushed by Accident: A Mixed-Methods Study on Strategies of Handling Secret Information in Source Code Repositories,” 32nd USENIX Security Symposium (USENIX Security 23), 2023, pp. 2527–2544',
      short: 'Krause et al. (2023), official USENIX source; no DOI',
      library: 'CL21805',
      checkedUtc: '2026-12-14',
    },
    cloudBuckets: {
      doi: '10.1109/SP61157.2025.00009',
      cite: 'Soufian El Yadmani, Olga Gadyatskaya and Yury Zhauniarovich, “The File That Contained the Keys Has Been Removed: An Empirical Analysis of Secret Leaks in Cloud Buckets and Responsible Disclosure Outcomes,” 2025 IEEE Symposium on Security and Privacy (SP), 2025, pp. 3180–3198',
      short: 'El Yadmani, Gadyatskaya and Zhauniarovich (2025)',
      library: 'CL17626',
      checkedUtc: '2026-12-14',
    },
    legitimate: {
      doi: '10.1145/3196494.3196523',
      cite: 'Hammad Afzali, Santiago Torres-Arias, Reza Curtmola and Justin Cappos, “le-git-imate,” Proceedings of the 2018 on Asia Conference on Computer and Communications Security, 2018, pp. 469–482',
      short: 'Afzali et al. (2018)',
      library: 'CL13019',
      checkedUtc: '2026-12-14',
    },
    gitTransition: {
      url: 'https://git-scm.com/docs/hash-function-transition',
      cite: 'Git Project, “Hash Function Transition,” Git documentation',
      short: 'Git Project, official documentation; no DOI',
      library: 'GIT-HASH-TRANSITION',
      checkedUtc: '2026-12-14',
    },
    githubRemoval: {
      url: 'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository',
      cite: 'GitHub, “Removing sensitive data from a repository,” GitHub documentation',
      short: 'GitHub, official guidance; no DOI',
      library: 'GITHUB-SENSITIVE-DATA',
      checkedUtc: '2026-12-14',
    },
  },
  exhibits: {
    'panel-repo': [
      { paper: 'legitimate', why: 'The repository-security model separates Git object integrity and update authenticity from the secrecy of file contents committed into history.' },
      { paper: 'gitTransition', why: 'The object-format documentation gives the SHA-1 and SHA-256 identifier widths and transition boundary reproduced by the live repository selector.' },
    ],
    'panel-scan': [
      { paper: 'cloudBuckets', why: 'The empirical study follows removed secret-bearing files and disclosure outcomes, the same gap between current-state cleanup and exposure that this comparison illustrates.' },
    ],
    challenge: [
      { paper: 'pushedByAccident', why: 'The study distinguishes revocation or renewal, history cleanup and removal from current source; the challenge isolates why current-source removal alone leaves a reachable credential.' },
    ],
    'panel-fix': [
      { paper: 'githubRemoval', why: 'The official procedure puts credential revocation and coordinated history cleanup in separate steps and names the copies a rewrite cannot recall.' },
    ],
  },
  labels: {
    'panel-repo': 'Repository and object graph',
    'panel-scan': 'HEAD scan versus history walk',
    challenge: 'Challenge',
    'panel-fix': 'Delete versus revoke',
  },
} as const satisfies ReadingData

export function withReading(id: string, card: StudentExerciseCard): StudentExerciseCard {
  return withReadingNotes(READING_DATA, id, card)
}

export function readingSectionMarkup(): string {
  return renderReadingSection(READING_DATA, {
    exhibitOrder: ['panel-repo', 'panel-scan', 'challenge', 'panel-fix'],
  })
}
