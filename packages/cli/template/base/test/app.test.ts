import { tsugo } from '@tsugo/testing/vitest'
import { expect, test } from 'vitest'

const app = await tsugo()

test('the first page opens, with its layout', async () => {
  const page = await app.get('/')
  const html = await page.text()

  expect(page.status).toBe(200)
  expect(html).toContain('<html lang="en">')
  expect(html).toContain('my-app')
})

test('an address that does not exist is a 404', async () => {
  const page = await app.get('/nothing')

  expect(page.status).toBe(404)
  expect(await page.text()).toContain('This page does not exist')
})
