import { tsugo } from '@tsugo/testing/vitest'
import { expect, test } from 'vitest'

const app = await tsugo()

test('Go says hello', async () => {
  const answer = await app.http.post('/hello', { body: { name: 'Ana' } })

  expect(answer).toMatchObject({ ok: true, data: { text: 'Hello, Ana' } })
})

test('Go refuses an empty name', async () => {
  const answer = await app.http.post('/hello', { body: { name: '' } })

  expect(answer).toMatchObject({ ok: false, errors: { name: [expect.any(String)] } })
})
