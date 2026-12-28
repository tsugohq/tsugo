import { afterAll, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { AT_START } from '@tsugo/core/config/address'
import { openServer, type ServerInput } from '@tsugo/core/adapters/server'
import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { env } from '@tsugo/core/config/define'
import { parseConfig, readSettings } from '@tsugo/core/config/load'

import { exists, type Files, makeApp, page, read, removeApps, routesFile, SECRET, TSCONFIG } from '@test/app'

afterAll(removeApps)

const MAIN = join(import.meta.dir, '../../cli/bin/tsugo.mjs')

const configOf = (options: string) => `import { defineConfig, env } from '@tsugo/core'\n\nexport default defineConfig({ name: 'Test', output: 'server', ${options} })\n`

/** Opens a real port, because Bun has its own limit for a body. */
async function open(files: Files, values: Record<string, string> = {}, texts?: ServerInput['texts']) {
  const root = await makeApp({ 'tsconfig.json': TSCONFIG, 'tsugo.config.ts': configOf("url: 'https://example.com'"), 'app/views/index.tsx': page('Home'), ...files })
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const { url, close } = await openServer({ modules, manifest, config, assets, texts }, root, { SESSION_SECRET: SECRET, PORT: '0', HOST: '127.0.0.1', ...values })

  return { root, close, ask: (path: string, init?: RequestInit) => fetch(new URL(path, url), init) }
}

function quiet() {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  const error = spyOn(console, 'error').mockImplementation(() => {})

  return {
    error,

    restore() {
      log.mockRestore()
      error.mockRestore()
    },
  }
}

const ERRORS = `
import type { Initializer } from '@tsugo/core'

export default ({ settings }: Initializer) => {
  const sent: string[] = ((globalThis as Record<string, unknown>).sent = []) as string[]

  return async (error: unknown, { request }: { request?: Request }) => {
    await Bun.sleep(20)

    sent.push([settings.key, (error as Error).message, request && new URL(request.url).pathname].join(' '))
  }
}
`

const BROKEN: Files = {
  'tsugo.config.ts': configOf("url: 'https://example.com', settings: { key: 'K' }"),
  'config/routes.ts': routesFile("post('/bad', 'bad')", "post('/good', 'good')"),
  'app/actions/bad.ts': "export default () => { throw new Error('action') }",
  'app/actions/good.ts': "import { z } from 'zod'\n\nexport const schema = z.object({ a: z.string() })\n\nexport default () => ({ ok: true })",
  'app/views/page.tsx': "export const load = () => { throw new Error('page') }\n\nexport default () => <p />",
}

const sent = () => (globalThis as unknown as { sent: string[] }).sent

test('config/errors.ts gets the errors of pages and actions, and the server waits for it before it stops', async () => {
  const { error, restore } = quiet()
  const { root, ask, close } = await open({ ...BROKEN, 'config/errors.ts': ERRORS })

  await checkTypes(root)

  expect((await ask('/bad', { method: 'POST' })).status).toBe(500)
  expect((await ask('/page')).status).toBe(500)
  expect(await (await ask('/good', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).json()).toMatchObject({ ok: false })
  expect((await ask('/nothing')).status).toBe(404)

  // The answers did not wait for it.
  expect(sent()).toEqual([])

  await close()

  expect(sent()).toEqual(['K action /bad', 'K page /page'])

  // The log is the same as without the file.
  expect(error.mock.calls.map(([text]) => text)).toEqual([expect.stringMatching(/^POST \/bad id=/), expect.stringMatching(/^GET \/page id=/)])

  restore()
})

test('a problem in config/errors.ts goes to the log, and the answer is the same', async () => {
  const { error, restore } = quiet()
  const { ask, close } = await open({ ...BROKEN, 'config/errors.ts': "export default () => () => { throw new Error('no network') }" })

  expect(await (await ask('/bad', { method: 'POST' })).json()).toEqual({ ok: false, errors: {} })

  await close()

  expect(error.mock.calls.map(([text]) => text)).toContain('config/errors.ts failed')

  restore()
})

test('config/errors.ts must return a function', async () => {
  await expect(open({ 'config/errors.ts': 'export default () => {}' })).rejects.toThrow('config/errors.ts must return a function')
  await expect(open({ 'config/errors.ts': 'export const a = 1' })).rejects.toThrow('config/errors.ts must have a default function')

  const root = await makeApp({ 'tsconfig.json': TSCONFIG, 'tsugo.config.ts': configOf("url: 'https://example.com'"), 'app/views/index.tsx': page('Home'), 'config/errors.ts': 'export default () => {}' })

  await prepare(root)
  await expect(checkTypes(root)).rejects.toThrow('It must have a default function, which returns the function that gets each error:\n  config/errors.ts')

  await expect(prepare(await makeApp({ 'app/views/index.tsx': page('Home'), 'config/errors.ts': ERRORS }))).rejects.toThrow('config/errors.ts needs a server')
})

test('one build works at more than one address', async () => {
  const root = await makeApp({
    'tsconfig.json': TSCONFIG,
    'tsugo.config.ts': configOf("url: env('APP_URL')"),
    'app/views/index.tsx': "import type { Load } from '@tsugo/core'\n\nexport const load = ({ url }: Load) => ({ url })\n\nexport default ({ url }: { url: string }) => <p>{url}</p>",
    'content/start.md': '# Start',
  })

  // The command makes the same code as in production.
  await Bun.$`${process.execPath} ${MAIN} build`.cwd(root).env({ PATH: process.env.PATH! }).quiet()

  // The build has no address, and the server gives these files.
  for (const name of ['robots.txt', 'sitemap.xml', 'llms.txt']) expect(await exists(root, `out/public/${name}`)).toBe(false)

  const run = (address?: string) => Bun.spawn([`${root}/out/server`], { stdout: 'pipe', stderr: 'pipe', env: { SESSION_SECRET: SECRET, PORT: '0', HOST: '127.0.0.1', ...(address && { APP_URL: address }) } })

  const failed = async (address?: string) => {
    const child = run(address)

    return [await new Response(child.stderr).text(), await child.exited]
  }

  const start = async (address: string) => {
    const child = run(address)
    const { value } = await child.stdout.getReader().read()
    const origin = /http\S+/.exec(new TextDecoder().decode(value))![0]

    const textOf = async (path: string) => (await fetch(new URL(path, origin))).text()
    const robots = await fetch(new URL('/robots.txt', origin))
    const again = await fetch(new URL('/robots.txt', origin), { headers: { 'if-none-match': robots.headers.get('etag')! } })
    const result = { robots: await robots.text(), type: robots.headers.get('content-type'), again: again.status, sitemap: await textOf('/sitemap.xml'), llms: await textOf('/llms.txt'), home: await textOf('/') }

    child.kill()
    await child.exited

    return result
  }

  const [one, two, none, wrong] = await Promise.all([start('https://one.example.com'), start('https://two.example.com/'), failed(), failed('one.example.com')])

  expect(one).toMatchObject({ robots: 'User-agent: *\nAllow: /\n\nSitemap: https://one.example.com/sitemap.xml\n', type: expect.stringContaining('text/plain'), again: 304, home: expect.stringContaining('<p>https://one.example.com</p>') })
  expect(one.sitemap).toContain('<loc>https://one.example.com/start</loc>')
  expect(two).toMatchObject({ sitemap: expect.stringContaining('<loc>https://two.example.com/</loc>'), home: expect.stringContaining('<p>https://two.example.com</p>') })
  expect(JSON.stringify([one, two])).not.toContain(AT_START)
  expect(none).toEqual([expect.stringContaining('APP_URL (url) has no value'), 1])
  expect(wrong).toEqual([expect.stringContaining('APP_URL (url) has the value "one.example.com"'), 1])
}, 60_000)

test('a file of public/ stays, and a static site reads the address in the build', async () => {
  const own = await makeApp({ 'tsconfig.json': TSCONFIG, 'tsugo.config.ts': configOf("url: env('APP_URL')"), 'app/views/index.tsx': page('Home'), 'public/robots.txt': 'mine' })

  await build(own)

  expect(await read(own, 'out/public/robots.txt')).toBe('mine')

  const site = await makeApp({ 'tsugo.config.ts': configOf("url: env('SITE_ADDRESS')").replace("'server'", "'static'"), 'app/views/index.tsx': page('Home') })

  await expect(build(site)).rejects.toThrow('SITE_ADDRESS (url) has no value')

  process.env.SITE_ADDRESS = 'https://site.example.com'
  await build(site)

  expect(await read(site, 'out/robots.txt')).toContain('https://site.example.com/sitemap.xml')

  process.env.SITE_ADDRESS = 'https://site.example.com/path'
  await expect(build(site)).rejects.toThrow('is not an address with no path')

  delete process.env.SITE_ADDRESS
}, 60_000)

const SIZES: Files = {
  'tsugo.config.ts': configOf("url: 'https://example.com', maxBody: '100kb'"),
  'config/routes.ts': `import { routes } from '@tsugo/core'\n\nexport default routes(({ post, patch }) => {\n  post('/small', 'small', { maxBody: '1kb' })\n  post('/usual', 'usual')\n  post('/large', 'large', { maxBody: '1mb' })\n  patch('/form', 'form')\n  post('/inside', 'inside')\n})\n`,
  'app/actions/small.ts': 'export default async ({ request }) => (await request.text()).length',
  'app/actions/usual.ts': 'export default async ({ request }) => (await request.text()).length',
  'app/actions/large.ts': 'export default async ({ request }) => (await request.text()).length',
  'app/actions/form.ts': 'export default async ({ request }) => [...(await request.formData()).keys()]',
  'app/actions/inside.ts': "export default async ({ http }) => (await http.post('/small', { body: 'x'.repeat(5000) })).data",
}

test('each action has a limit for the body: its own, or the one of the config', async () => {
  const { error, restore } = quiet()
  const { ask, close } = await open(SIZES)
  const KB = 1024

  const send = async (path: string, size: number, isStream = false) => {
    const text = 'x'.repeat(size)
    const body = isStream ? new Response(text).body!.pipeThrough(new TransformStream()) : text

    return (await ask(path, { method: 'POST', body })).status
  }

  for (const isStream of [false, true]) {
    expect([await send('/small', KB, isStream), await send('/small', KB + 1, isStream)]).toEqual([200, 413])
    expect([await send('/usual', 100 * KB, isStream), await send('/usual', 100 * KB + 1, isStream)]).toEqual([200, 413])
    expect([await send('/large', KB * KB, isStream), await send('/large', KB * KB + 1, isStream)]).toEqual([200, 413])
  }

  expect(await (await ask('/small', { method: 'POST', body: 'x'.repeat(2000) })).json()).toEqual({ ok: false, errors: { input: ['The request is too large'] } })

  // A form with the hidden field.
  const form = (size: number) => ask('/form', { method: 'POST', body: new URLSearchParams({ _method: 'patch', a: 'x'.repeat(size) }) })

  expect(await (await form(10)).json()).toEqual(['a'])
  expect((await form(200 * KB)).status).toBe(413)

  // The app itself made this one.
  expect(await (await ask('/inside', { method: 'POST' })).json()).toBe(5000)

  // It is a mistake of the browser, and not of the app.
  expect(error).not.toHaveBeenCalled()

  await close()
  restore()
})

test('a size that is not correct stops the build', async () => {
  expect(parseConfig({ name: 'a', url: 'https://a.com' }).maxBody).toBe(10 * 1024 * 1024)
  expect(parseConfig({ name: 'a', url: 'https://a.com', maxBody: '1.5gb' }).maxBody).toBe(1.5 * 1024 ** 3)

  for (const maxBody of ['10', '10 mb', '0mb', 'mb', '-1mb', 10]) expect(() => parseConfig({ name: 'a', url: 'https://a.com', maxBody })).toThrow('maxBody')

  await expect(prepare(await makeApp({ ...SIZES, 'config/routes.ts': "import { routes } from '@tsugo/core'\n\nexport default routes(({ post }) => post('/small', 'small', { maxBody: '10' as '10mb' }))" }))).rejects.toThrow('"maxBody" of /small has the value "10"')
})

test('an optional setting can be without a value, and its type says it', async () => {
  const config = parseConfig({ name: 'a', url: 'https://a.com', settings: { dsn: env('DSN', { optional: true }), key: env('KEY') } })

  expect(readSettings(config, { KEY: 'k' })).toEqual({ key: 'k' })
  expect(readSettings(config, { KEY: 'k', DSN: '' })).toEqual({ key: 'k' })
  expect(readSettings(config, { KEY: 'k', DSN: 'd' })).toEqual({ key: 'k', dsn: 'd' })
  expect(() => readSettings(config, {})).toThrow('These settings have no value:\n  KEY (settings.key)')

  const typesOf = async (body: string) => {
    const root = await makeApp({
      'tsconfig.json': TSCONFIG,
      'tsugo.config.ts': configOf("url: 'https://example.com', settings: { dsn: env('DSN', { optional: true }), key: env('KEY') }"),
      'app/views/index.tsx': page('Home'),
      'app/actions/a.ts': `import type { Action } from '@tsugo/core'\n\nexport default ({ settings }: Action) => ${body}\n`,
    })

    await prepare(root)

    return checkTypes(root)
  }

  await typesOf('[settings.key.length, settings.dsn?.length]')
  await expect(typesOf('settings.dsn.length')).rejects.toThrow("'settings.dsn' is possibly 'undefined'")
})
