import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { afterAll, expect, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { createServer } from '@tsugo/core/adapters/server'
import { build } from '@tsugo/core/build/build'
import { prepare } from '@tsugo/core/build/prepare'

import { buildStatic, type Files, makeApp, page, read, removeApps, routesFile, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const outage = (text: string) => `import '@/site.css'\nexport default () => <html lang="en"><head><title>${text}</title></head><body><main>${text}</main></body></html>`

const files: Files = {
  'tsugo.config.ts': SERVER,
  'tsconfig.json': TSCONFIG,
  'config/routes.ts': routesFile("get('/data', 'data')", "get('/own', 'own')"),
  'app/hooks/old.ts': "export const before = [{ action: ({ session }) => { session.set('seen', 'yes'); return new Response(null, { status: 406 }) } }]",
  'app/actions/data.ts': 'export default () => Response.json({ ok: false }, { status: 406 })',
  'app/actions/own.ts': "export default () => new Response('<p>mine</p>', { status: 406, headers: { 'content-type': 'text/html' } })",
  'app/site.css': 'main { color: #123456 } .a::after { content: "</style>" }',
  'app/views/_layout.tsx': 'export default ({ children }) => <html><head></head><body id="layout">{children}</body></html>',
  'app/views/index.tsx': page('home'),
  'app/views/old/index.tsx': page('old'),
  'app/views/_406.tsx': page('Your browser is too old'),
}

async function serve(all: Files) {
  const root = await makeApp(all)
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const server = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: SECRET })

  return { ...server, ask: (path: string, accept = 'text/html', method = 'GET') => server.fetch(new Request(`https://example.com${path}`, { method, headers: { accept } })) }
}

test('a person who gets 406 sees the page of the app, and a program does not', async () => {
  const { ask, stop } = await serve(files)
  const old = await ask('/old')
  const html = await old.text()

  expect(old.status).toBe(406)
  expect(html).toContain('<body id="layout"><p>Your browser is too old</p>')

  // The hook changed the session, and the page of the error must not lose it.
  expect(old.headers.getSetCookie().join()).toContain('session')

  expect([(await ask('/old', 'application/json')).status, await (await ask('/old', 'application/json')).text()]).toEqual([406, ''])
  expect(await (await ask('/data')).text()).toContain('Your browser is too old')
  expect(await (await ask('/data', '*/*')).json()).toEqual({ ok: false })
  expect(await (await ask('/own')).text()).toBe('<p>mine</p>')
  expect(await (await ask('/old', 'text/html', 'HEAD')).text()).toBe('')

  await stop()
})

test('without the page, or when it fails, the first answer goes to the person', async () => {
  const none = await serve(Object.fromEntries(Object.entries(files).filter(([name]) => !name.endsWith('_406.tsx'))))
  const broken = await serve({ ...files, 'app/views/_406.tsx': 'export default () => { throw new Error("second") }' })

  expect([(await none.ask('/old')).status, await (await none.ask('/old')).text()]).toEqual([406, ''])

  const error = console.error

  console.error = () => {}

  const answer = await broken.ask('/old')

  console.error = error

  expect([answer.status, await answer.text()]).toEqual([406, ''])

  await none.stop()
  await broken.stop()
})

test('the build writes the pages for the proxy, with their styles and no script', async () => {
  const root = await makeApp({
    'tsugo.config.ts': SERVER,
    'tsconfig.json': TSCONFIG,
    'app/site.css': files['app/site.css']!,
    'app/views/index.tsx': page('home'),
    'app/views/_502.tsx': outage('We come back soon'),
    'app/views/_504.tsx': outage('This takes too long'),
  })

  await build(root)

  const html = await read(root, 'out/errors/502.html')

  expect(html).toContain('<main>We come back soon</main>')
  expect(html).toMatch(/<style>.*#123456/s)
  expect(html.match(/<\/style>/g)).toHaveLength(1)
  expect(html).not.toMatch(/<script|<link|_tsugo/)
  expect(await read(root, 'out/errors/504.html')).toContain('This takes too long')

  // Nobody can open them on the server that works.
  expect(existsSync(join(root, 'out/public/errors'))).toBe(false)
})

test('dev shows each page at its own address', async () => {
  const root = await makeApp({ ...files, 'app/views/_502.tsx': outage('We come back soon') })
  const dev = await createDev(root, () => {})
  const ask = async (status: number) => dev.fetch(new Request(`http://localhost/_tsugo/${status}`, { headers: { accept: 'text/html' } }))
  const [refused, away, none] = await Promise.all([406, 502, 504].map(ask))

  expect([refused!.status, await refused!.text()]).toEqual([406, expect.stringContaining('Your browser is too old')])
  expect([away!.status, await away!.text()]).toEqual([502, expect.stringMatching(/<link rel="stylesheet".*We come back soon/s)])
  expect(none!.status).toBe(404)

  await dev.close()
})

test.each([
  ['a layout is not there', page('text only'), 'must render <html>'],
  ['data', `export const load = () => ({})\n${outage('a')}`, 'exports "load"'],
  ['an error', 'export default () => { throw new Error("no request") }', 'does not render'],
])('a page for the proxy that cannot work stops the build: %s', async (_, text, message) => {
  const root = await makeApp({ 'tsugo.config.ts': SERVER, 'tsconfig.json': TSCONFIG, 'app/site.css': '', 'app/views/index.tsx': page('home'), 'app/views/_502.tsx': text })

  await expect(build(root)).rejects.toThrow(message)
})

test.each(['_406', '_502', '_504'])('%s needs a server', async name => {
  await expect(buildStatic(await makeApp({ 'app/views/index.tsx': page('home'), [`app/views/${name}.tsx`]: outage('a') }))).rejects.toThrow(`${name}.tsx needs a server`)
})
