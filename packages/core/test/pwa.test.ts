import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { createDev } from '@tsugo/core/adapters/dev'
import { createServer } from '@tsugo/core/adapters/server'
import { build } from '@tsugo/core/build/build'
import { prepare } from '@tsugo/core/build/prepare'
import { runRoutes } from '@tsugo/core/cli/routes'

import { CONFIG, exists, type Files, makeApp, page, read, removeApps, SECRET, SERVER } from '@test/app'

const withPwa = (values: string, config = CONFIG) => config.replace('})', `, pwa: ${values} })`)
const home: Files = { 'app/views/index.tsx': page('home') }

/** A one-pixel PNG, made larger. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const png = (width: number, height = width) => new Bun.Image(PIXEL).resize(width, height, { fit: 'fill' }).png().bytes()

let icon: Uint8Array

beforeAll(async () => {
  icon = await png(600)
})

afterAll(removeApps)

async function pwaApp(files: Files = {}, images: Record<string, Uint8Array> = { 'public/icon.png': icon }) {
  const root = await makeApp({ ...home, ...files })

  await Promise.all(Object.entries(images).map(([name, bytes]) => Bun.write(join(root, name), bytes)))

  return root
}

const sizeOf = async (path: string) => {
  const { width, height, format } = await new Bun.Image(await Bun.file(path).arrayBuffer()).metadata()

  return [format, width, height]
}

/** Runs the worker as a browser does, with a network that can be off. */
async function startWorker(source: string, answer: (request: Request) => Response) {
  const saved = new Map<string, Map<string, Response>>([['tsugo-old', new Map()], ['other', new Map()]])
  const listeners = new Map<string, (event: object) => void>()
  const asked: Array<{ path: string; credentials?: string }> = []
  const network = { isOn: true }
  const state = { removed: false }
  const pathOf = (input: Request | string) => (typeof input === 'string' ? input : new URL(input.url).pathname)

  const load = async (input: Request | string, init?: RequestInit) => {
    asked.push({ path: pathOf(input), credentials: init?.credentials })

    if (!network.isOn) throw new TypeError('no network')

    return answer(typeof input === 'string' ? new Request(`https://example.com${input}`, init) : input)
  }

  const caches = {
    keys: async () => [...saved.keys()],
    delete: async (name: string) => saved.delete(name),
    match: async (input: Request | string) => [...saved.values()].map(cache => cache.get(pathOf(input))).find(Boolean)?.clone(),

    async open(name: string) {
      const cache = saved.get(name) ?? new Map<string, Response>()
      const put = async (input: Request | string, response: Response) => void cache.set(pathOf(input), response)

      saved.set(name, cache)

      return { put, addAll: (paths: string[]) => Promise.all(paths.map(async path => put(path, await load(path)))) }
    },
  }

  const self = {
    addEventListener: (name: string, run: (event: object) => void) => listeners.set(name, run),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: { unregister: async () => (state.removed = true) },
  }

  new Function('self', 'caches', 'fetch', 'location', source)(self, caches, load, { origin: 'https://example.com' })

  const send = async (name: string, event: object = {}) => {
    let result: Promise<unknown> | undefined

    const keep = (value: Promise<unknown>) => (result = value)

    listeners.get(name)?.({ ...event, waitUntil: keep, respondWith: keep })

    return result
  }

  /** Gives undefined if the worker leaves the request to the browser. */
  const ask = (path: string, values: { mode?: string; destination?: string; method?: string } = {}) => {
    const url = new URL(path, 'https://example.com').href

    return send('fetch', { request: Object.defineProperties(new Request(url, { method: values.method }), { mode: { value: values.mode }, destination: { value: values.destination ?? '' } }) }) as Promise<Response | undefined>
  }

  return { saved, asked, network, state, send, ask }
}

test('an app with an icon is a PWA', async () => {
  const root = await pwaApp()

  await build(root)

  const html = await read(root, 'out/index.html')
  const manifest = await Bun.file(join(root, 'out/manifest.webmanifest')).json()

  expect(manifest).toMatchObject({ id: '/', name: 'Test', short_name: 'Test', lang: 'en', start_url: '/', scope: '/', display: 'standalone', background_color: '#ffffff' })
  expect(manifest).not.toHaveProperty('theme_color')
  expect(manifest.icons.map(({ sizes, purpose }: { sizes: string; purpose?: string }) => [sizes, purpose])).toEqual([['192x192', undefined], ['512x512', undefined]])
  expect(await sizeOf(join(root, 'out', manifest.icons[0].src))).toEqual(['png', 192, 192])
  expect(await sizeOf(join(root, 'out', manifest.icons[1].src))).toEqual(['png', 512, 512])

  const head = html.slice(0, html.indexOf('</head>'))
  const apple = /<link rel="apple-touch-icon" href="([^"]+)"/.exec(head)![1]!
  const script = /<script async="" src="([^"]+)"/.exec(head)![1]!

  expect(await sizeOf(join(root, 'out', apple))).toEqual(['png', 180, 180])
  expect(await read(root, `out${script}`)).toContain(`register('/sw.js')`)
  expect(head).toContain('<link rel="manifest" href="/manifest.webmanifest"/>')
  expect(head).toContain('<meta name="apple-mobile-web-app-title" content="Test"/>')
  expect(head).not.toContain('theme-color')

  expect(await read(root, 'out/_offline.html')).toContain('You are offline')
  expect(await read(root, 'out/sitemap.xml')).not.toContain('offline')
}, 30000)

test('the config and the other images change the PWA', async () => {
  const values = '{ shortName: "T", description: "A test", color: { light: "#fff", dark: "#000" }, background: "#123456", start: "/app", display: "minimal-ui", statusBar: "black-translucent" }'
  const root = await pwaApp(
    { 'tsugo.config.ts': withPwa(values), 'public/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>', 'app/views/_offline.tsx': page('no network here') },
    { 'public/icon.png': icon, 'public/icon-maskable.png': await png(512) },
  )

  await build(root)

  const html = await read(root, 'out/index.html')
  const manifest = await Bun.file(join(root, 'out/manifest.webmanifest')).json()

  expect(manifest).toMatchObject({ short_name: 'T', description: 'A test', theme_color: '#fff', background_color: '#123456', start_url: '/app', display: 'minimal-ui' })
  expect(manifest.icons[2]).toMatchObject({ purpose: 'maskable', sizes: '512x512' })
  expect(html).toContain('<meta name="theme-color" content="#000" media="(prefers-color-scheme: dark)"/>')
  expect(html).toContain('content="black-translucent"')
  expect(html).toMatch(/<link rel="icon" type="image\/svg\+xml" href="\/_tsugo\/icon-\w+\.svg"/)
  expect(await read(root, 'out/_offline.html')).toContain('no network here')

  const lines: string[] = []
  const log = spyOn(console, 'log').mockImplementation(line => void lines.push(line))

  await runRoutes(root)

  log.mockRestore()

  expect(lines.join('\n')).toContain('app/views/_offline.tsx')
}, 30000)

test('one color goes to the manifest and to the page, and public/ can replace the worker', async () => {
  const root = await pwaApp({ 'tsugo.config.ts': withPwa('{ color: "#abc" }'), 'public/sw.js': '// my worker' })

  await build(root)

  expect(await read(root, 'out/index.html')).toContain('<meta name="theme-color" content="#abc"/>')
  expect(await read(root, 'out/manifest.webmanifest')).toContain('"theme_color": "#abc"')
  expect(await read(root, 'out/sw.js')).toBe('// my worker')
}, 30000)

test('an app without an icon is not a PWA', async () => {
  const root = await makeApp(home)

  await build(root)

  expect(await read(root, 'out/index.html')).not.toContain('manifest')

  for (const name of ['manifest.webmanifest', 'sw.js', '_offline.html']) expect(await exists(root, `out/${name}`)).toBe(false)
}, 30000)

test('with "pwa: false", the worker of an old version removes itself', async () => {
  const root = await pwaApp({ 'tsugo.config.ts': withPwa('false') })

  await build(root)

  expect(await read(root, 'out/index.html')).not.toContain('manifest')
  expect(await exists(root, 'out/manifest.webmanifest')).toBe(false)

  const { saved, state, send } = await startWorker(await read(root, 'out/sw.js'), () => new Response())

  await send('install')
  await send('activate')

  expect([...saved.keys()]).toEqual(['other'])
  expect(state.removed).toBe(true)
}, 30000)

test('the server answers the offline page without the hooks and without the user', async () => {
  const root = await pwaApp({
    'tsugo.config.ts': SERVER,
    'app/hooks/index.ts': 'export const before = [{ action: () => new Response(null, { status: 401 }) }]',
    'app/views/_offline.tsx': page('You are offline'),
    'app/views/_layout.tsx': 'export const load = ({ session }) => ({ id: session.get("id") ?? "nobody" })\nexport default ({ id, children }) => <html><body>{id}{children}</body></html>',
  })

  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const server = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: SECRET })
  const offline = await server.fetch(new Request('https://example.com/_offline'))

  expect(offline.status).toBe(200)
  expect((await offline.text()).split("<body>")[1]).toMatch(/nobody.*You are offline/)
  expect((await server.fetch(new Request('https://example.com/'))).status).toBe(401)

  await server.stop()
}, 30000)

test('development shows the PWA, but removes the worker', async () => {
  const root = await pwaApp()
  const dev = await createDev(root, () => {})
  const get = (path: string) => dev.fetch(new Request(`http://localhost${path}`))
  const html = await (await get('/')).text()
  const manifest = await get('/manifest.webmanifest')

  expect(html).toContain('rel="manifest"')
  expect(html).not.toContain('/_tsugo/pwa-')
  expect(manifest.headers.get('content-type')).toContain('application/manifest+json')
  expect((await get((await manifest.json()).icons[0].src)).status).toBe(200)
  expect(await (await get('/sw.js')).text()).toContain('unregister()')
  expect(await (await get('/_offline')).text()).toContain('You are offline')

  await dev.close()
}, 30000)

describe('the worker', () => {
  const start = async () => {
    const root = await pwaApp({ 'app/views/index.tsx': `import '@/a.css'\n${page('home')}`, 'app/a.css': 'p { color: red }', 'tsconfig.json': '{"compilerOptions":{"jsx":"react-jsx","paths":{"@/*":["./app/*"]}}}' })

    await build(root)

    const css = /href="([^"]+\.css)"/.exec(await read(root, 'out/index.html'))![1]!
    const worker = await startWorker(await read(root, 'out/sw.js'), ({ url }) => new Response(`text of ${new URL(url).pathname}`, { status: url.endsWith('missing.js') ? 404 : 200 }))

    await worker.send('install')
    await worker.send('activate')

    return { ...worker, css }
  }

  test('saves the offline page without cookies, and removes the old files of tsugo only', async () => {
    const { saved, asked, css } = await start()

    expect(asked).toEqual([{ path: '/_offline', credentials: 'omit' }, { path: css, credentials: undefined }])
    expect([...saved.keys()]).toEqual(['other', expect.stringMatching(/^tsugo-\w+$/)])
  }, 30000)

  test('never saves a page, and shows the offline page without a network', async () => {
    const { saved, network, ask } = await start()

    expect(await (await ask('/account', { mode: 'navigate' }))!.text()).toBe('text of /account')

    network.isOn = false

    expect(await (await ask('/account', { mode: 'navigate' }))!.text()).toBe('text of /_offline')
    expect([...saved.values()].flatMap(cache => [...cache.keys()])).not.toContain('/account')
  }, 30000)

  test('saves the files with a hash, and leaves all other requests to the browser', async () => {
    const { network, ask, css } = await start()
    const file = { destination: 'script' }

    expect(await (await ask('/_tsugo/a.js', file))!.text()).toBe('text of /_tsugo/a.js')
    expect((await ask('/_tsugo/missing.js', file))!.status).toBe(404)

    network.isOn = false

    expect(await (await ask('/_tsugo/a.js', file))!.text()).toBe('text of /_tsugo/a.js')
    expect(await (await ask(css, { destination: 'style' }))!.text()).toBe(`text of ${css}`)
    expect(ask('/_tsugo/missing.js', file)).rejects.toThrow('no network')

    expect(await ask('/api/orders')).toBeUndefined()
    expect(await ask('/_tsugo/events')).toBeUndefined()
    expect(await ask('/notes', { method: 'POST', mode: 'navigate' })).toBeUndefined()
    expect(await ask('https://other.com/_tsugo/a.js', file)).toBeUndefined()
  }, 30000)

  test('does not start with an offline page that is not correct', async () => {
    const root = await pwaApp()

    await build(root)

    const { send } = await startWorker(await read(root, 'out/sw.js'), () => new Response(null, { status: 500 }))

    expect(send('install')).rejects.toThrow('The offline page is not available')
  }, 30000)
})

const refused: Array<[string, Files, () => Promise<Record<string, Uint8Array>>, string]> = [
  ['the config has pwa, and there is no icon', { 'tsugo.config.ts': withPwa('{}') }, async () => ({}), 'there is no public/icon.png'],
  ['the icon is small', {}, async () => ({ 'public/icon.png': await png(100) }), 'This one is a png of 100 × 100. If the app is not a PWA, write "pwa: false"'],
  ['the icon is not square', {}, async () => ({ 'public/icon.png': await png(600, 700) }), '600 × 700'],
  ['the icon is not an image', {}, async () => ({ 'public/icon.png': new TextEncoder().encode('text') }), 'This file is not an image'],
  ['the offline page has no PWA', { 'app/views/_offline.tsx': page('x') }, async () => ({}), 'Add public/icon.png'],
  ['the offline page is in a subfolder', { 'app/views/a/_offline.tsx': page('x') }, async () => ({}), '_offline.tsx can only be in app/views'],
  ['the offline page goes to another page', { 'app/views/_offline.tsx': 'import { redirect } from "@tsugo/core"\nexport const load = () => redirect("/")\nexport default () => null' }, async () => ({ 'public/icon.png': icon }), 'The offline page answered 30'],
  ['a wrong value', { 'tsugo.config.ts': withPwa('{ colour: "#fff" }') }, async () => ({}), 'pwa'],
]

test.each(refused)('the build stops: %s', async (_, files, images, message) => {
  await expect(build(await pwaApp(files, await images()))).rejects.toThrow(message)
}, 30000)
