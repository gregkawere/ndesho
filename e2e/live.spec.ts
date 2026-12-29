import { expect, test } from '@playwright/test'
import { freshDb, Person } from '../server/test/helpers'

// Runs the real Supabase client against a stand-in server that uses the same database rules.
test('a dropped connection loses nothing', async ({ page, context }) => {
  const db = await freshDb()
  const me = await Person.join(db, 'tester')
  let clips = 0, cut = true
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const exp = Math.floor(Date.now() / 1000) + 3600
  const session = {
    access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: me.id, exp })}.x`, refresh_token: 'x', token_type: 'bearer',
    expires_in: 3600, expires_at: exp, user: { id: me.id, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' },
  }
  await context.addInitScript((s) => localStorage.setItem('sb-supabase-auth-token', s), JSON.stringify(session))
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
  await context.route('http://supabase.test/**', async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (req.method() === 'OPTIONS') return route.fulfill({ headers })
    if (path.startsWith('/storage/v1/object/recordings/')) {
      if (cut) return route.abort('internetdisconnected') // drops between the text and the voice
      clips++
      return route.fulfill({ headers, json: { Key: path, Id: '1' } })
    }
    try {
      return await route.fulfill({ headers, json: await me.call(path.split('/').pop()!, req.postDataJSON() ?? {}) })
    } catch (e) {
      return route.fulfill({ headers, status: 400, json: { message: (e as Error).message, code: 'P0001' } })
    }
  })

  await page.goto('http://localhost:4174')
  await page.getByRole('button', { name: 'Translate a new word' }).click()
  await page.getByLabel('In Shona').fill('imba')

  await page.reload() // the draft survives
  await page.getByRole('button', { name: 'Translate a new word' }).click()
  await expect(page.getByLabel('In Shona')).toHaveValue('imba')

  await page.getByRole('button', { name: 'Record' }).click()
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: 'Stop' }).click()
  await page.getByRole('button', { name: 'Send answer' }).click()
  await expect(page.getByText('Your translation is saved')).toBeVisible()
  await expect(page.getByText('No connection')).toBeVisible()

  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  cut = false
  await page.getByRole('button', { name: 'Send recording' }).click()
  await expect(page.getByText('Other answers stay hidden')).toBeVisible()
  expect(clips).toBe(1)
  expect((await db.query('select 1 from recordings')).rows).toHaveLength(1)
  expect((await db.query('select 1 from submissions')).rows).toHaveLength(1)
})
