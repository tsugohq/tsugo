import { afterAll, beforeAll, expect, test } from 'bun:test'

import { createPreview } from '@tsugo/core/adapters/preview'
import { build } from '@tsugo/core/build/build'

import { makeApp, page, removeApps } from '@test/app'

let serve: Awaited<ReturnType<typeof createPreview>>

beforeAll(async () => {
  const root = await makeApp({
    'app/views/index.tsx': page('home'),
    'app/views/docs/index.tsx': page('docs'),
    'app/views/docs/a.tsx': page('a'),
    'app/views/old.tsx': 'import { redirect } from "@tsugo/core"\nexport const load = () => redirect("/docs")\nexport default () => null',
    'public/a.css': 'body {}',
  })

  await build(root)

  serve = await createPreview(root)
})

afterAll(removeApps)

test.each([
  ['/', 200, 'home'],
  ['/docs', 200, 'docs'],
  ['/docs/a', 200, '<p>a</p>'],
  ['/a.css', 200, 'body {}'],
  ['/nothing', 404, '404'],
  ['/_redirects', 404, '404'],
  ['/%2e%2e%2ftsugo.config.ts', 404, '404'],
  ['/..%2f.tsugo%2fconfig.json', 404, '404'],
  ['/%', 404, '404'],
  ['/%00', 404, '404'],
])('%s answers %d', async (path, status, text) => {
  const response = await serve(new Request(`http://localhost${path}`))

  expect(response.status).toBe(status)
  expect(await response.text()).toContain(text)
})

test.each([
  ['/docs/', 307, '/docs'],
  ['/docs/a/?b=1', 307, '/docs/a?b=1'],
  ['/nothing/', 404, null],
  ['//docs/', 404, null],
])('%s, with a slash at the end, answers %d', async (path, status, location) => {
  const response = await serve(new Request(`http://localhost${path}`))

  expect([response.status, response.headers.get('location')]).toEqual([status, location])
})

test('a redirect', async () => {
  const response = await serve(new Request('http://localhost/old'))

  expect(response.status).toBe(302)
  expect(response.headers.get('location')).toBe('/docs')
})
