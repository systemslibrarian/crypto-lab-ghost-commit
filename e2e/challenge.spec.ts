import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

const SOLUTION = readFileSync(
  new URL('../python/solutions/history_walk.py', import.meta.url),
  'utf8',
)
const STARTER = readFileSync(
  new URL('../python/starters/recover.py', import.meta.url),
  'utf8',
)
const NEGATIVE = `def recover(oracle) -> bytes:
    info = oracle.info()
    return info["credential_prefix"].encode() + b"0" * 24
`
// The control: the solution with its idea removed. It reads HEAD only and never follows a
// parent link, so it never sees the old blob and returns its placeholder.
const HEAD_ONLY = SOLUTION.replace('for _ in range(info["commit_query_limit"]):', 'for _ in range(1):')

async function runBatch(page: Page, source: string, trials: number): Promise<number> {
  await page.locator('#student-code').fill(source)
  await page.locator('#student-trials').fill(String(trials))
  await page.locator('#student-run').click()
  await expect(page.locator('#student-state')).toHaveAttribute('data-state', 'complete', {
    timeout: 240_000,
  })
  await expect(page.locator('#student-completed')).toHaveText(String(trials))
  return Number(await page.locator('#student-wins').textContent())
}

async function runForError(page: Page, source: string): Promise<void> {
  const previousId = await page.locator('#student-state').getAttribute('data-run-id')
  await page.locator('#student-code').fill(source)
  await page.locator('#student-run').click()
  if (previousId) {
    await expect(page.locator('#student-state')).not.toHaveAttribute('data-run-id', previousId, {
      timeout: 240_000,
    })
  }
  await expect(page.locator('#student-state')).toHaveAttribute('data-state', 'error', {
    timeout: 240_000,
  })
}

test.describe('Python Ghost Commit history-recovery Challenge', () => {
  test.setTimeout(360_000)

  test('uses the shared panel, exact callout, legacy redirects and lazy runtime', async ({ page }) => {
    const pyodideRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/pyodide/')) pyodideRequests.push(request.url())
    })
    await page.goto('.')
    await expect(page.locator('.cl-hero + .challenge-callout a')).toHaveText(
      '🎯 Challenge — write your own attack in Python and measure it →',
    )
    await page.locator('.challenge-callout a').click()
    await expect(page.locator('#challenge h2').first()).toHaveText('Challenge')
    await expect(page.locator('.challenge-kind')).toHaveText('Recover')
    await expect(page.locator('.challenge-level')).toHaveText('Intermediate')
    await expect(page.locator('#challenge')).toHaveAttribute('data-runner-release', '2026.12.10.1')
    await expect(page.locator('#challenge')).toHaveAttribute('data-pyodide-version', '314.0.8')
    await expect(page.locator('#student-code')).toHaveValue(/^def recover\(oracle\) -> bytes:/)
    expect(await page.locator('[data-challenge-part]').evaluateAll(
      (nodes) => nodes.map((node) => (node as HTMLElement).dataset.challengePart),
    )).toEqual(['title', 'goal', 'intro', 'reference', 'editor', 'execution', 'results', 'solution', 'share', 'kit'])
    await expect(page.locator('#student-python-kit a')).toHaveAttribute('href', 'ghost-commit-python-kit.zip')
    expect(pyodideRequests).toEqual([])

    for (const anchor of ['student-adversary', 'attack-challenge', 'challenge']) {
      await page.goto(`./#${anchor}`)
      await expect(page).toHaveURL(/#challenge$/)
      await expect(page.locator('#student-code')).toBeVisible()
    }
    expect(pyodideRequests).toEqual([])
  })

  test('recovers every fresh secret, rejects a blind control and preserves the result lifecycle', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('./#challenge')
    expect(await runBatch(page, SOLUTION, 10)).toBe(10)
    const firstId = await page.locator('#student-state').getAttribute('data-run-id')

    await page.locator('#student-code').dispatchEvent('input')
    await page.locator('#student-trials').dispatchEvent('input')
    await expect(page.locator('#student-state')).toHaveAttribute('data-run-id', firstId!)

    expect(await runBatch(page, NEGATIVE, 10)).toBe(0)
    const secondId = await page.locator('#student-state').getAttribute('data-run-id')
    expect(secondId).not.toBe(firstId)
    await expect(page.locator('#student-stat-explanation')).toContainText('2⁻⁹⁶')

    await page.locator('#student-run').click()
    await page.locator('#student-run').dispatchEvent('click')
    await expect(page.locator('#student-state')).toHaveAttribute('data-state', 'complete', { timeout: 240_000 })
    expect(await page.locator('#student-state').getAttribute('data-run-id')).not.toBe(secondId)

    await page.locator('#student-code').fill('def recover(oracle) -> bytes:\n    return (b"a", b"b")\n')
    await expect(page.locator('#student-state')).toHaveAttribute('data-state', 'retired')
    await expect(page.locator('#student-state')).toContainText('Run again')
  })

  test('the starter runs and loses, the HEAD-only control loses, and a caught refusal still ends the game', async ({ page }) => {
    expect(HEAD_ONLY).not.toBe(SOLUTION)
    await page.goto('./#challenge')
    await expect(page.locator('#student-code')).toHaveValue(STARTER)
    expect(await runBatch(page, STARTER, 10)).toBe(0)
    expect(await runBatch(page, HEAD_ONLY, 10)).toBe(0)

    await runForError(page, `def recover(oracle) -> bytes:
    info = oracle.info()
    for _ in range(8):
        try:
            oracle.commit(info["head"])
        except Exception:
            pass
    return info["credential_prefix"].encode() + b"0" * 24
`)
    await expect(page.locator('#student-state')).toContainText('Over budget')
    await runForError(page, `def recover(oracle) -> bytes:
    info = oracle.info()
    root = oracle.commit(info["head"])["tree"]
    for _ in range(49):
        oracle.tree(root)
    return info["credential_prefix"].encode() + b"0" * 24
`)
    await expect(page.locator('#student-state')).toContainText('This game allows at most 48 public tree/blob reads.')
  })

  test('names student exceptions, wrong return types and timeout recovery', async ({ page }) => {
    await page.goto('./#challenge')
    await runForError(page, 'def recover(oracle) -> bytes:\n    raise RuntimeError("student marker")\n')
    await expect(page.locator('#student-state')).toContainText('student marker')

    await runForError(page, 'def recover(oracle) -> bytes:\n    return "not bytes"\n')
    await expect(page.locator('#student-state')).toContainText('must be a byte array')

    await runForError(page, 'def recover(oracle) -> bytes:\n    return b"acmepay_live_"\n')
    await expect(page.locator('#student-state')).toContainText('must be exactly 37 bytes, but you sent 13')

    await runForError(page, 'def recover(oracle) -> bytes:\n    oracle.commit("HEAD")\n    return bytes(37)\n')
    await expect(page.locator('#student-state')).toContainText('needs one lowercase')

    await runForError(page, 'def recover(oracle) -> bytes:\n    while True:\n        pass\n')
    await expect(page.locator('#student-state')).toContainText(/time limit|timed out/i)

    expect(await runBatch(page, SOLUTION, 10)).toBe(10)
  })

  test('fails closed when the runtime cannot load and keeps the kit available', async ({ page }) => {
    await page.route('**/pyodide/pyodide.mjs', (route) => route.abort())
    await page.goto('./#challenge')
    await page.locator('#student-code').fill(SOLUTION)
    await page.locator('#student-run').click()
    await expect(page.locator('#student-state')).toHaveAttribute('data-state', 'error', { timeout: 120_000 })
    await expect(page.locator('#student-state')).toContainText(/Python|runtime|load/i)
    await expect(page.locator('#student-python-kit a')).toBeVisible()
  })

  test('rejects oversized share code and has zero axe violations', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('./#challenge')
    await page.locator('#student-code').fill(`def recover(oracle) -> bytes:\n    return b""\n#${'x'.repeat(9_000)}`)
    await page.locator('#student-share').click()
    await expect(page.locator('#student-share-status')).toContainText('too long')
    const results = await new AxeBuilder({ page })
      .include('#challenge')
      .include('#further-reading')
      .analyze()
    expect(results.violations).toEqual([])
  })
})
