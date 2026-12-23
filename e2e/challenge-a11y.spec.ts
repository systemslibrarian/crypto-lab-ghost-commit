import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

for (const width of [1280, 380, 320]) {
  test(`Challenge and reading pass WCAG A/AA at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('./#challenge')
    await expect(page.locator('#student-code')).toBeVisible()
    await expect(page.locator('#further-reading')).toBeVisible()
    await expect(page.locator('body')).not.toHaveCSS('overflow-x', 'scroll')

    const results = await new AxeBuilder({ page })
      .include('#challenge')
      .include('#further-reading')
      .withTags(WCAG)
      .analyze()
    expect(results.violations).toEqual([])
  })
}
