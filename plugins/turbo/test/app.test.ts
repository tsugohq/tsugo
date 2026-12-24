import { afterAll, expect, test } from 'bun:test'

import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'
import { turbo } from '@tsugo/turbo'
import { PROGRESS_BAR } from '@tsugo/turbo/progress_bar'

import { FILES, makeApp, removeApps, serve } from '@test/app'

afterAll(removeApps)

const ask = (path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, init)

test('each page has the script of Turbo, and the policy permits its style', async () => {
  const root = await makeApp()
  const { answer } = await serve(root)

  await checkTypes(root)

  const response = await answer(ask('/orders'))
  const html = await response.text()
  const [head] = html.split('</head>') as [string]
  const tag = /<script[^>]*data-turbo-track="reload"[^>]*>/.exec(head)![0]

  expect(tag).toMatch(/type="module"/)
  expect(tag).toMatch(/data-version="\w+"/)
  expect(html).toContain('<turbo-frame id="names">')
  expect(response.headers.get('content-security-policy')).toContain(`style-src 'self' 'sha256-${new Bun.CryptoHasher('sha256').update(PROGRESS_BAR).digest('base64')}'`)

  const script = await answer(ask(/src="([^"]+)"/.exec(tag)![1]!))

  expect(await script.text()).toContain('turbo:before-morph-element')
  expect(turbo().name).toBe('turbo')
})

test('a wrong value in a tag of Turbo stops the build', async () => {
  const root = await makeApp({ 'app/views/orders.tsx': 'export default () => <turbo-frame id="a" loading="never" />' })

  await serve(root)

  await expect(checkTypes(root)).rejects.toThrow('"never"')
})

test('a message waits for the page that the person sees', async () => {
  const { answer } = await serve(await makeApp())

  const added = await answer(ask('/orders', { method: 'POST', body: new URLSearchParams({ name: 'cup' }) }))
  const cookie = added.headers.get('set-cookie')!.split(';')[0]!
  const pageFor = async (visit: string) => (await answer(ask('/', { headers: { cookie, 'x-tsugo-visit': visit, 'sec-fetch-dest': 'empty' } }))).text()

  expect(await pageFor('prefetch')).not.toContain('Saved')
  expect(await pageFor('frame')).not.toContain('Saved')
  expect(await pageFor('page')).toContain('Saved')
})

test('a static site can use it too', async () => {
  const root = await makeApp({
    'tsugo.config.ts': FILES['tsugo.config.ts']!.replace("output: 'server',", ''),
    'app/views/index.tsx': 'export default () => <a href="/two">two</a>',
  })

  await Promise.all(['config/routes.ts', 'app/views/orders.tsx', 'app/views/outside.tsx', 'app/actions/pay.ts', 'app/actions/orders/create.ts'].map(name => Bun.file(`${root}/${name}`).delete()))

  await build(root)

  expect(await Bun.file(`${root}/out/index.html`).text()).toContain('data-turbo-track="reload"')
})
