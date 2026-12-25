import { tsugo } from '@tsugo/testing/vitest'
import { expect, test } from 'vitest'

test('a message of one person is on the page of another one', async () => {
  const ana = await tsugo()
  const bob = await tsugo()

  await ana.http.post('/messages', { body: { text: 'Hi, Bob' } })

  const page = await bob.get('/messages')

  expect(await page.text()).toContain('Hi, Bob')
})
