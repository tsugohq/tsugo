import { afterAll, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { createDev } from '@tsugo/core/adapters/dev'
import { createServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { runRoutes } from '@tsugo/core/cli/routes'

import { type Files, makeApp, page, removeApps, TSCONFIG } from '@test/app'

afterAll(removeApps)

const FILES: Files = {
  'tsconfig.json': TSCONFIG,

  'tsugo.config.ts': `
    import { join } from 'node:path'
    export default { name: 'My app', url: 'https://example.com', output: 'server', plugins: [{ name: 'feeds', server: { folder: 'feeds', file: join(import.meta.dir, 'plugin.ts'), config: 'config/feeds.ts' } }] }`,

  'plugin.ts': `
    const life = ((globalThis as unknown as { life?: string[] }).life ??= [])
    export const answer = (value: unknown, { request }: { request: Request }, file: string) => Response.json({ value, file, path: new URL(request.url).pathname })
    export async function start({ assets, config, sealer }: { assets: object; config?: () => Promise<unknown>; sealer: (purpose: string) => Promise<{ seal: (value: unknown) => Promise<string> }> }) {
      if (config) life.push('config ' + await config() + ' ' + (await (await sealer('a')).seal(1)).length)
      life.push('start ' + ('islands' in assets))
    }
    export const stop = () => void life.push('stop')`,

  'config/routes.ts': "import { routes } from '@tsugo/core'\n\nexport default routes(({ subdomain }) => { subdomain('admin') })",
  'app/views/index.tsx': page('home'),
  'app/views/admin/index.tsx': page('admin'),
  'app/hooks/orders.ts': 'export const before = [{ action: ({ request }: { request: Request }) => request.headers.has("authorization") ? { user: "ana" } : new Response(null, { status: 401 }) }]',
  'app/feeds/orders/[id].ts': `
    import type { InArea } from '@tsugo/core'
    export default ({ user, params }: InArea<'/orders'>) => user + ' ' + params.id`,
  'app/feeds/admin/users.ts': 'export default () => "users"',
  'app/feeds/index.ts': 'export default () => new Response("own")',
}

test('a plugin answers for a folder of the app, and the hooks of the same address protect it', async () => {
  const root = await makeApp(FILES)
  const dev = await createDev(root, () => {})
  const get = (path: string, host = 'localhost', headers: Record<string, string> = {}) => dev.fetch(new Request(`http://${host}${path}`, { headers: { host, ...headers } }))

  expect((await get('/_feeds/orders/7')).status).toBe(401)
  expect(await (await get('/_feeds/orders/7', 'localhost', { authorization: 'x' })).json()).toEqual({ value: 'ana 7', file: 'app/feeds/orders/[id].ts', path: '/_feeds/orders/7' })
  expect(await (await get('/_feeds')).text()).toBe('own')
  expect((await get('/_feeds', 'localhost', { 'sec-fetch-site': 'cross-site' })).status).toBe(403)

  // Each host has its own session, so it has its own functions too.
  expect((await get('/_feeds/admin/users')).status).toBe(404)
  expect(await (await get('/_feeds/admin/users', 'admin.localhost')).json()).toMatchObject({ value: 'users' })

  await dev.close()

  // Dev can see the new files of the test as a change, and then it starts one more time.
  const { life } = globalThis as unknown as { life: string[] }

  expect(life.slice(-2)).toEqual(['start true', 'stop'])
  expect(life.filter(text => text === 'stop')).toHaveLength(life.length / 2)

  await checkTypes(root)
})

test('the file of the app for a plugin runs only when the server starts, and an error stops the start', async () => {
  const life = ((globalThis as unknown as { life?: string[] }).life ??= [])
  const config = `const life = (globalThis as unknown as { life: string[] }).life\nlife.push('file')\nif (process.env.NO_FEEDS) throw new Error('no address')\nexport default 7`
  const root = await makeApp({ ...FILES, 'config/feeds.ts': config })

  life.length = 0

  const { assets, config: settings, entry, manifest } = await prepare(root)

  expect(life).toEqual([])

  const start = async () => createServer({ modules: (await import(entry)).modules, manifest, assets, config: settings }, root, { SESSION_SECRET: 'a-secret-of-32-characters-or-more!' })

  const { stop, leave } = await start()

  expect(life).toEqual(['file', 'config 7 39', 'start true'])

  leave()

  await stop()

  // A function gets the deps, so the app has one client for both.
  const other = await prepare(await makeApp({ ...FILES, 'app/deps/db.ts': 'export default { start: () => "client" }', 'config/feeds.ts': 'export default async ({ db, settings }) => `${db} ${typeof settings}`' }))

  life.length = 0

  const second = await createServer({ modules: (await import(other.entry)).modules, manifest: other.manifest, assets, config: other.config }, root, { SESSION_SECRET: 'a-secret-of-32-characters-or-more!' })

  expect(life).toEqual(['config client object 39', 'start true'])

  await second.leave()
  await second.stop()

  // Dev shows the error, and works after the correction.
  process.env.NO_FEEDS = '1'

  const dev = await createDev(root, () => {})
  const response = await dev.fetch(new Request('http://localhost/', { headers: { host: 'localhost' } }))

  delete process.env.NO_FEEDS

  await dev.close()

  expect(response.status).toBe(500)
  expect(await response.text()).toContain('no address')

  await expect(prepare(await makeApp({ 'app/views/index.tsx': page('home'), 'plugin.ts': FILES['plugin.ts']!, 'tsugo.config.ts': FILES['tsugo.config.ts']!.replace("'server', plugins", "'static', plugins"), 'config/feeds.ts': config }))).rejects.toThrow('config/feeds.ts needs a server')
})

test('tsugo routes shows them', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {})

  await runRoutes(await makeApp(FILES))

  const text = log.mock.calls.join('\n')

  log.mockRestore()

  expect(text).toMatch(/GET\s+\/_feeds\/orders\/:id\s+app\/feeds\/orders\/\[id\]\.ts\s+hooks\/orders/)
})

test('a mistake in the folder stops the build', async () => {
  const wrong: Array<[Files, string]> = [
    [{ 'app/feeds/a.ts': 'export const old = 1' }, 'app/feeds/a.ts exports "old"'],
    [{ 'app/feeds/a.ts': 'export const before = []' }, 'app/feeds/a.ts must have a default function'],
    [{ 'app/feeds/a.tsx': 'export default () => 1' }, 'app/feeds/a.tsx must be a .ts file'],
    [{ 'app/feeds/orders/[name].ts': 'export default () => 1' }, 'Two files have the address /orders/:'],
  ]

  for (const [files, text] of wrong) await expect(prepare(await makeApp({ ...FILES, ...files }))).rejects.toThrow(text)

  const root = await makeApp({ ...FILES, 'app/feeds/a.ts': 'export default ({ nothing }: { nothing: string }) => nothing' })

  await prepare(root)
  await expect(checkTypes(root)).rejects.toThrow(join('app/feeds/a.ts'))
})
