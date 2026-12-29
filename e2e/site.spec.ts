import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const SITE = 'http://localhost:4175/ndesho'
const PAGES = ['', 'developers.html', 'ai.html', 'leaderboard.html', 'architecture.html', 'translators.html', 'security.html', 'agents.html', 'adding.html', 'setup.html']

for (const width of [375, 1280]) {
  test(`every page loads cleanly at ${width} pixels`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const bad: string[] = []
    page.on('pageerror', (e) => bad.push(e.message))
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`) })
    const links = new Set<string>()
    for (const p of PAGES) {
      await page.goto(`${SITE}/${p}`, { waitUntil: 'networkidle' })
      await expect(page.locator('h1')).toHaveCount(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${p} scrolls sideways`).toBeLessThanOrEqual(0)
      for (const href of await page.locator('a').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href)))
        if (href.startsWith(SITE)) links.add(href.split('#')[0])
      if (process.env.SHOTS) {
        mkdirSync(process.env.SHOTS, { recursive: true })
        await page.screenshot({ path: `${process.env.SHOTS}/${p || 'home'}-${width}.png` })
      }
    }
    for (const href of links) expect((await page.request.get(href)).status(), href).toBe(200)
    expect(bad).toEqual([])
  })
}

test('search finds words and treats data as text', async ({ page }) => {
  const entry = (lang: string, text: string) => ({ id: 'rain-noun', en: 'rain', pos: 'noun', meaning: 'water that falls from the sky', lang, text, dialect: null })
  await page.route('**/data/sn.json', (r) => r.fulfill({ json: [entry('sn', 'mvura'), entry('sn', '<img src=x onerror=alert(1)>')] }))
  await page.goto(`${SITE}/`)
  await page.getByLabel(/Search in any/).fill('mvu')
  const first = page.locator('#results li').first()
  await expect(first).toContainText('rain noun')
  await expect(first.locator('strong').first()).toHaveText('mvura')
  await expect(first).toContainText('waiting for translators')
  await expect(page.locator('#results img')).toHaveCount(0)
  await page.getByLabel(/Search in any/).fill('zzzz')
  await expect(page.getByText('No match')).toBeVisible()
})

test('the leaderboard switches language and period', async ({ page }) => {
  await page.route('**/data/leaderboard.json', (r) => r.fulfill({ json: { people: { sn: { week: [{ nickname: 'Test', points: 18, words: 1 }], all: [] }, nd: { week: [], all: [] } },
    agents: { sn: { week: [{ name: 'Owls', model: 'test-model', accepted: 4, decided: 5, rate: 80 }], all: [] }, nd: { week: [], all: [] } } } }))
  await page.goto(`${SITE}/leaderboard.html`)
  await expect(page.getByRole('row', { name: /Test 1 18/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /Owls \(test-model\) 4 80%/ })).toBeVisible()
  await page.getByRole('button', { name: 'Ndebele' }).click()
  await expect(page.getByText('No points this week yet')).toBeVisible()
})

test('the demo starts from the public site', async ({ page }) => {
  await page.goto(`${SITE}/`)
  await page.getByRole('link', { name: 'Try the demo' }).click()
  await expect(page.getByRole('button', { name: 'Translate a new word' })).toBeVisible({ timeout: 20_000 })
})
