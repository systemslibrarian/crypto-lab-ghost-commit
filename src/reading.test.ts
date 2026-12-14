import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { READING_DATA, readingSectionMarkup, withReading } from './reading'

const EXPECTED = [
  '10.1145/3196494.3196523',
  'https://git-scm.com/docs/hash-function-transition',
  '10.1109/SP61157.2025.00009',
  'https://www.usenix.org/conference/usenixsecurity23/presentation/krause',
  'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository',
] as const

describe('Ghost Commit Further reading data', () => {
  it('pins the reviewed five-source set and verification date', () => {
    const entries = Object.values(READING_DATA.papers)
    expect(entries.map((paper) => 'doi' in paper ? paper.doi : paper.url)).toEqual([
      'https://www.usenix.org/conference/usenixsecurity23/presentation/krause',
      '10.1109/SP61157.2025.00009',
      '10.1145/3196494.3196523',
      'https://git-scm.com/docs/hash-function-transition',
      'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository',
    ])
    expect(entries.map((paper) => paper.library)).toEqual([
      'CL21805',
      'CL17626',
      'CL13019',
      'GIT-HASH-TRANSITION',
      'GITHUB-SENSITIVE-DATA',
    ])
    expect(entries.every((paper) => paper.checkedUtc === '2026-12-14')).toBe(true)
  })

  it('maps only to real page exhibits and keeps note prose free of decimal fractions', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    for (const [id, notes] of Object.entries(READING_DATA.exhibits)) {
      expect(html).toContain(`id="${id}"`)
      for (const note of notes) expect(note.why).not.toMatch(/\b\d+\.\d+\b/)
    }
  })

  it('renders visible DOI text from the shared renderer in exhibit order', () => {
    const markup = readingSectionMarkup()
    let previous = -1
    for (const value of EXPECTED) {
      const visible = value.startsWith('http') ? 'Official source (no DOI)' : `doi:${value}`
      const index = markup.indexOf(visible, previous + 1)
      expect(index).toBeGreaterThan(previous)
      previous = index
    }
  })

  it('derives the Challenge note from the same data module', () => {
    const card = withReading('challenge', {
      construction: 'construction', game: 'game', budget: 'budget', predict: 'predict',
    })
    expect(card.notes).toHaveLength(1)
    expect(card.notes?.[0]).toContain('Pushed by Accident')
    expect(card.links?.[0]).toEqual({
      href: 'https://www.usenix.org/conference/usenixsecurity23/presentation/krause',
      label: 'Krause et al. (2023), official USENIX source; no DOI, official source (no DOI)',
    })
  })
})
