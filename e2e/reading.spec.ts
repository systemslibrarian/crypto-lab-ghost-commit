import { expect, test } from '@playwright/test'

const EXPECTED = [
  'https://doi.org/10.1145/3196494.3196523',
  'https://git-scm.com/docs/hash-function-transition',
  'https://doi.org/10.1109/SP61157.2025.00009',
  'https://www.usenix.org/conference/usenixsecurity23/presentation/krause',
  'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository',
] as const

test('Further reading is initially visible outside main with pinned sources and matching DOI text', async ({ page }) => {
  await page.goto('.')
  const section = page.locator('#lecture-reading')
  await expect(section).toBeVisible()
  await expect(page.locator('main #lecture-reading')).toHaveCount(0)
  await expect(section.getByRole('heading', { name: 'Further reading' })).toBeVisible()
  await expect(section.locator('li')).toHaveCount(5)
  expect(await section.locator('li > a').evaluateAll(
    (links) => links.map((link) => (link as HTMLAnchorElement).href),
  )).toEqual(EXPECTED)
  for (const link of await section.locator('a[href^="https://doi.org/"]').all()) {
    const href = await link.getAttribute('href')
    await expect(link).toHaveText(`doi:${href!.replace('https://doi.org/', '')}`)
  }
})
