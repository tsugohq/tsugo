import { tsugo } from '@tsugo/testing/vitest'
import { expect, test } from 'vitest'

test('keeps the name in the session', async () => {
  const ana = await tsugo()

  await ana.http.post('/hello', { body: { name: 'Ana' } })

  const page = await ana.get('/')

  expect(await page.text()).toContain('Hello, Ana')
})

test('refuses an empty name', async () => {
  const app = await tsugo()
  const answer = await app.http.post('/hello', { body: { name: '' } })

  expect(answer).toMatchObject({ ok: false, errors: { name: ['Write your name'] } })
})
