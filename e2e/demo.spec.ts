import { expect, type Page, test } from '@playwright/test'

// The demo runs the real database rules, so these tests cover app and rules together.
const be = async (page: Page, name: string) => {
  await page.getByLabel(/You are/).selectOption({ label: name })
  await page.getByRole('button', { name: 'Translate', exact: true }).click()
}
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
const shot = (page: Page, name: string) => process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : null

async function answer(page: Page, text: string, record = false) {
  await page.getByRole('button', { name: 'Translate a new word' }).click()
  await page.getByLabel('In Shona').fill(text)
  if (record) {
    await page.getByRole('button', { name: 'Record' }).click()
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: 'Stop' }).click()
    await expect(page.getByLabel('Your recording')).toBeVisible()
  }
  await shot(page, record ? '2-answer-recorded' : 'answer')
  await page.getByRole('button', { name: 'Send answer' }).click()
}

async function approve(page: Page, clips: number) {
  await page.getByRole('button', { name: /Check and listen/ }).click()
  const ok = page.getByRole('button', { name: 'Approve translation' })
  if (clips) {
    await expect(ok).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Clear and correct' })).toBeDisabled()
    await page.locator('.listen audio').evaluate((a: HTMLAudioElement) => a.play())
    await page.getByRole('button', { name: 'Clear and correct' }).click()
    await shot(page, '4-check')
  }
  await ok.click()
}

test('three people disagree, compare, check the voice and finish a word', async ({ page }) => {
  await page.goto('http://localhost:4173')
  await be(page, 'Tariro')
  await page.getByRole('button', { name: 'Shona' }).click()
  await shot(page, '1-home')
  await answer(page, 'imba', true)
  await expect(page.getByText('Other answers stay hidden')).toBeVisible()
  await be(page, 'Themba'); await answer(page, 'imba')
  await expect(page.getByText('Other answers stay hidden')).toBeVisible()
  await be(page, 'Rudo'); await answer(page, 'musha')

  await expect(page.getByText('The answers differ')).toBeVisible()
  await expect(page.getByLabel('Why is this right?')).toBeVisible()
  await shot(page, '3-compare')
  await noSideScroll(page)
  await page.getByRole('radio', { name: /imba/ }).check()
  await page.getByRole('button', { name: 'Send my choice' }).click()
  await expect(page.getByText('Waiting for the others to compare')).toBeVisible()
  for (const name of ['Tariro', 'Themba']) {
    await be(page, name)
    await page.getByRole('button', { name: /Compare answers/ }).click()
    await page.getByRole('button', { name: 'Send my choice' }).click()
    await expect(page.getByText('The answers differ')).toBeHidden()
  }

  await be(page, 'Tariro'); await approve(page, 0)
  await expect(page.getByText('Waiting for the others to check')).toBeVisible()
  await be(page, 'Themba'); await approve(page, 1)
  await expect(page.getByText('Waiting for the others to check')).toBeVisible()
  await be(page, 'Rudo'); await approve(page, 1)
  await expect(page.getByText('It is now in the dictionary')).toBeVisible()
  await shot(page, '5-accepted')

  await page.getByRole('button', { name: 'Dictionary' }).click()
  await expect(page.locator('.entries strong')).toHaveText('imba')
  await page.getByRole('button', { name: 'Leaderboard' }).click()
  await expect(page.getByRole('row', { name: /Tariro 1 18/ })).toBeVisible()
  await shot(page, '6-leaderboard')
  await noSideScroll(page)
})

test('the demo can be finished without a microphone', async ({ page }) => {
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('blocked')) })
  await page.goto('http://localhost:4173')
  await page.getByRole('button', { name: 'Translate a new word' }).click()
  await page.getByLabel('In Shona').fill('imba')
  await page.getByRole('button', { name: 'Record' }).click()
  await expect(page.getByText('The microphone is blocked')).toBeVisible()
  await page.getByRole('button', { name: 'Use a test sound' }).click()
  await page.getByRole('button', { name: 'Send answer' }).click()
  await expect(page.getByText('Other answers stay hidden')).toBeVisible()
})

test('a word agreed by newcomers waits for a trusted check, and a lead can pause someone', async ({ page }) => {
  await page.goto('http://localhost:4173')
  await be(page, 'Themba')
  await page.getByRole('button', { name: 'Shona' }).click()
  await answer(page, 'imba', true)
  for (const name of ['Rudo', 'Sipho']) {
    await expect(page.getByText('Other answers stay hidden')).toBeVisible()
    await be(page, name); await answer(page, 'imba')
  }
  await page.locator('.listen audio').evaluate((a: HTMLAudioElement) => a.play())
  await page.getByRole('button', { name: 'Clear and correct' }).click()
  await page.getByRole('button', { name: 'Approve translation' }).click()
  await expect(page.getByText('Waiting for the others to check')).toBeVisible()
  await be(page, 'Themba'); await approve(page, 0)
  await expect(page.getByText('Waiting for the others to check')).toBeVisible()
  await be(page, 'Rudo'); await approve(page, 1)
  await expect(page.getByText('A trusted translator will take a last look')).toBeVisible()

  await be(page, 'Tariro')
  await page.getByRole('button', { name: 'Lead', exact: true }).click()
  await expect(page.getByText('1 word is waiting for a trusted check')).toBeVisible()
  await shot(page, '7-lead')
  await noSideScroll(page)
  await page.getByRole('button', { name: 'Translate', exact: true }).click()
  await page.getByRole('button', { name: 'Translate a new word' }).click()
  await expect(page.getByText('Is this translation correct?')).toBeVisible()
  await page.locator('.listen audio').evaluate((a: HTMLAudioElement) => a.play())
  await page.getByRole('button', { name: 'Clear and correct' }).click()
  await shot(page, '8-review')
  await page.getByRole('button', { name: 'Translation is correct' }).click()
  await expect(page.getByLabel('In Shona')).toBeVisible()
  await page.getByRole('button', { name: 'Dictionary' }).click()
  await expect(page.locator('.entries strong')).toHaveText('imba')

  await page.getByRole('button', { name: 'Lead', exact: true }).click()
  const sipho = page.getByRole('listitem').filter({ hasText: 'Sipho' })
  await sipho.getByRole('button', { name: 'Pause' }).click()
  await page.getByLabel(/Why pause Sipho/).fill('Testing')
  await page.getByRole('button', { name: 'Pause account' }).click()
  await expect(sipho.getByText('Paused: Testing')).toBeVisible()
  await be(page, 'Sipho')
  await expect(page.getByText(/Your account is paused.*Testing/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Translate a new word' })).toBeDisabled()
})

test('a person creates an agent team, and people judge what it suggests', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('http://localhost:4173')
  await be(page, 'Tariro')
  await page.getByRole('button', { name: 'Shona' }).click()
  await answer(page, 'imba')
  await expect(page.getByText('Other answers stay hidden')).toBeVisible()

  await page.getByRole('button', { name: 'You', exact: true }).click()
  await page.getByRole('button', { name: 'Create a team' }).click()
  await page.getByLabel(/Team name/).fill('Owls')
  await page.getByLabel(/AI model/).fill('test-model')
  await page.getByLabel(/I may share/).check()
  await shot(page, '9-create-team')
  await page.getByRole('button', { name: 'Create team' }).click()
  const key = await page.getByLabel('Team key').inputValue()
  expect(key).toMatch(/^ndesho_[0-9a-f]{64}$/)
  await page.getByRole('button', { name: 'Copy key' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key)
  await page.getByRole('button', { name: 'Send pretend suggestions' }).click()
  await expect(page.getByText('Pretend agents sent 41 suggestions')).toBeVisible()
  await noSideScroll(page)
  await page.getByRole('button', { name: 'I have saved it' }).click()
  await expect(page.getByText('41 of 100 used today')).toBeVisible()
  await expect(page.getByLabel('Team key')).toHaveCount(0)
  await shot(page, '10-team')

  await be(page, 'Themba'); await answer(page, 'imba')
  await expect(page.getByText('Other answers stay hidden')).toBeVisible()
  await expect(page.getByText('pretend word')).toHaveCount(0)
  await be(page, 'Rudo'); await answer(page, 'musha')
  await expect(page.getByRole('heading', { name: 'AI suggestions' })).toBeVisible()
  await shot(page, '11-suggestion')
  await noSideScroll(page)
  await page.getByRole('button', { name: /Use pretend word/ }).click()
  await expect(page.getByLabel('Your new answer')).toHaveValue(/pretend word/)
  await page.getByRole('button', { name: 'Send my choice' }).click()
  await expect(page.getByText('The answers differ')).toBeVisible() // an explanation is required

  await be(page, 'Tariro')
  await page.getByRole('button', { name: 'Lead', exact: true }).click()
  await page.getByRole('button', { name: 'Add solar panel' }).click()
  await expect(page.getByText('solar panel')).toHaveCount(0)
  await shot(page, '12-lead-agents')
  await noSideScroll(page)
  const owls = page.getByRole('listitem').filter({ hasText: 'Owls' })
  await owls.getByRole('button', { name: 'Pause team' }).click()
  await page.getByLabel(/Why pause Owls/).fill('Testing')
  await page.getByRole('button', { name: 'Pause team' }).click()
  await expect(owls.getByText('Paused by a lead')).toBeVisible()
  await page.getByRole('button', { name: 'Leaderboard' }).click()
  await page.getByRole('button', { name: 'AI agents' }).click()
  await expect(page.getByText('No suggestions accepted yet')).toBeVisible()
})
