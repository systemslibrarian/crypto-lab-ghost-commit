import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { EXHIBIT_NOTES, READING_LIST, withReading } from './reading'

/** Reading order: each entry's DOI, or its official source when it has none. */
const EXPECTED = [
  '10.1145/3196494.3196523',
  'https://git-scm.com/docs/hash-function-transition',
  '10.1007/978-3-319-63688-7_19',
  '10.14722/ndss.2019.23418',
  '10.1109/SP61157.2025.00009',
  '10.1002/j.1538-7305.1948.tb01338.x',
  'https://www.usenix.org/conference/usenixsecurity23/presentation/krause',
  'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository',
] as const

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

describe('Ghost Commit Further reading data', () => {
  it('pins the reviewed eight-source set and verification dates', () => {
    expect(READING_LIST.map((entry) => entry.doi ?? entry.officialSource)).toEqual(EXPECTED)
    expect(READING_LIST.map((entry) => entry.catalogId)).toEqual([
      'CL13019',
      null,
      'CL228',
      null,
      'CL17626',
      'CL18624',
      'CL21805',
      null,
    ])
    expect(READING_LIST.map((entry) => entry.checkedUtc)).toEqual([
      '2026-12-14',
      '2026-12-14',
      '2026-12-23',
      '2026-12-23',
      '2026-12-14',
      '2026-12-23',
      '2026-12-14',
      '2026-12-14',
    ])
  })

  it('maps only to real page exhibits and keeps note prose free of decimal fractions', () => {
    for (const [id, notes] of Object.entries(EXHIBIT_NOTES)) {
      expect(html).toContain(`id="${id}"`)
      for (const note of notes) {
        expect(note.why).not.toMatch(/\b\d+\.\d+\b/)
        expect(READING_LIST.some((entry) => (entry.doi ?? entry.officialSource) === note.paper)).toBe(true)
      }
    }
    for (const entry of READING_LIST) expect(entry.note).not.toMatch(/\b\d+\.\d+\b/)
  })

  it('writes visible DOI text into the generated page section in reading order', () => {
    const start = html.indexOf('<!-- BEGIN GENERATED FURTHER READING -->')
    const end = html.indexOf('<!-- END GENERATED FURTHER READING -->')
    expect(start).toBeGreaterThan(html.indexOf('</main>'))
    const markup = html.slice(start, end)
    let previous = -1
    for (const value of EXPECTED) {
      const visible = value.startsWith('http')
        ? `<a href="${value}" target="_blank" rel="noopener noreferrer">Official source (no DOI)</a>`
        : `<a href="https://doi.org/${value}" target="_blank" rel="noopener noreferrer">doi:${value}</a>`
      const index = markup.indexOf(visible, previous + 1)
      expect(index).toBeGreaterThan(previous)
      previous = index
    }
  })

  it('derives the Challenge note from the same reading list', () => {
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
