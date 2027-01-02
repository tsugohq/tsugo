import { afterAll, expect, spyOn, test } from 'bun:test'

import { createServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { runRoutes } from '@tsugo/core/cli/routes'

import { type Files, makeApp, page, read, removeApps, routesFile, SECRET, TSCONFIG } from '@test/app'

afterAll(removeApps)

const config = (output = 'server', more = '') => `
import { join } from 'node:path'
import { defineConfig, type Plugin } from '@tsugo/core'

const gate: Plugin = {
  name: 'gate',
  env: ['GATE_KEY'],
  routes: {
    file: join(import.meta.dir, 'gate.ts'),
    actions: [
      { method: 'GET', path: '/gate/in', name: 'enter', origin: 'any' },
      { method: 'GET', path: '/gate/who', name: 'who' },
      { method: 'POST', path: '/gate/out', name: 'leave' },
      { method: 'GET', path: '/gate/page', name: 'who' },
    ],
  },
}

export default defineConfig({ name: 'Test', url: 'https://example.com', output: '${output}', plugins: [gate${more}] })
`

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': config(),
  'gate.ts': `import type { Context } from '@tsugo/core'

export const enter = () => new Response('enter')
export const who = ({ session, route }: Context) => ({ route, word: (session as unknown as { get: (name: string) => string }).get('word') ?? 'none' })
export const leave = () => new Response('leave')
`,
  'app/views/index.tsx': page('home'),
}

const ENV = { SESSION_SECRET: SECRET, GATE_KEY: 'x' }

async function serve(files: Files = {}, env: Record<string, string> = ENV) {
  const root = await makeApp({ ...FILES, ...files })
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const { fetch } = await createServer({ modules, manifest, assets, config }, root, env)

  const ask = (path: string, method = 'GET', headers: Record<string, string> = {}) => fetch(new Request(`https://example.com${path}`, { method, headers: { host: 'example.com', ...headers } }))

  return { ask, root }
}

test('a plugin brings actions, and only those with an open origin accept another site', async () => {
  const { ask, root } = await serve()
  const other = { 'sec-fetch-site': 'cross-site' }

  expect(await (await ask('/gate/in', 'GET', other)).text()).toBe('enter')
  expect(await (await ask('/gate/who')).json()).toEqual({ route: '/gate/who', word: 'none' })
  expect((await ask('/gate/who', 'GET', other)).status).toBe(403)
  expect((await ask('/gate/out', 'POST', other)).status).toBe(403)
  expect(await (await ask('/gate/out', 'POST')).text()).toBe('leave')
  expect((await ask('/gate/out')).status).toBe(405)

  await checkTypes(root)

  const types = await read(root, '.tsugo/types.d.ts')

  expect(types).toContain('"/gate/who": Call<Part<typeof import(')

  // config/routes.ts cannot name them.
  expect(types).not.toContain('"gate/who"')
})

test('a line, a file and a page of the app replace the action of the plugin, and the hooks run for the others', async () => {
  const { ask, root } = await serve({
    'config/routes.ts': routesFile("get('/gate/in', 'mine')"),
    'app/actions/mine.ts': "export default () => new Response('mine')",
    'app/views/gate/page.tsx': page('my page'),
    'app/hooks/gate.ts': `import type { Context } from '@tsugo/core'

export const before = [{ action: ({ request }: Context) => (request.headers.has('x-stop') ? new Response(null, { status: 401 }) : undefined) }]`,
  })

  expect(await (await ask('/gate/in')).text()).toBe('mine')
  expect(await (await ask('/gate/page')).text()).toContain('my page')
  expect((await ask('/gate/who', 'GET', { 'x-stop': '1' })).status).toBe(401)
  expect((await ask('/gate/who')).status).toBe(200)

  const log = spyOn(console, 'log').mockImplementation(() => {})

  await runRoutes(root)

  const text = log.mock.calls.join('\n')

  log.mockRestore()

  expect(text).toMatch(/GET +\/gate\/who +the plugin "gate" \(who\) +hooks\/gate/)
  expect(text).toMatch(/GET +\/gate\/in +app\/actions\/mine\.ts/)
})

test('a missing variable stops the start, and a static site cannot have the plugin', async () => {
  await expect(serve({}, { SESSION_SECRET: SECRET })).rejects.toThrow('GATE_KEY (the plugin "gate")')
  await expect(prepare(await makeApp({ ...FILES, 'tsugo.config.ts': config('static') }))).rejects.toThrow('The plugin "gate" needs a server')
  await expect(prepare(await makeApp({ ...FILES, 'tsugo.config.ts': config('server', ", { ...gate, name: 'other' }") }))).rejects.toThrow('Two files have the address GET /gate/in')
  await expect(prepare(await makeApp({ ...FILES, 'tsugo.config.ts': config().replace("'/gate/in'", "'gate/in'") }))).rejects.toThrow('The plugin "gate" has the address "gate/in"')
})
