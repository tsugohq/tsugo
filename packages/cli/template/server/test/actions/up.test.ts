import { tsugo } from '@tsugo/core/testing'
import { expect, test } from 'vitest'

const app = await tsugo()

test('says that the server works', async () => {
  expect(await app.http.get('/up')).toMatchObject({ ok: true, data: { ok: true } })
})
