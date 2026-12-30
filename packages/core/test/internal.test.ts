import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { createDev } from '@tsugo/core/adapters/dev'
import { type Command, openServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { describeActions } from '@tsugo/core/build/describe'
import { prepare } from '@tsugo/core/build/prepare'
import { runRoutes } from '@tsugo/core/cli/routes'
import { loadConfig } from '@tsugo/core/config/load'
import type { Http } from '@tsugo/core/runtime/http'

import { type Files, makeApp, makeGoApp, page, removeApps, SECRET, SERVER, TSCONFIG } from '@test/app'

/** The worker of the test gives its "http" here, and the actions write what they saw. */
type Shared = { http?: Http; seen: unknown[]; free?: () => void }

const shared = globalThis as unknown as { internal: Shared }

const closing: Array<() => unknown> = []

let errors: string[] = []
let mock: { mockRestore: () => void }

beforeEach(() => {
  shared.internal = { seen: [] }
  errors = []
  mock = spyOn(console, 'error').mockImplementation((...values) => void errors.push(values.map(String).join(' ')))
})

afterEach(async () => {
  for (const close of closing.splice(0)) await close()

  mock.mockRestore()
})

afterAll(removeApps)

const ROUTES = `
  import { routes } from '@tsugo/core'

  export default routes(({ get, post, put, subdomain }) => {
    post('/seal', 'seal', { origin: 'app' })
    get('/keys/:id', 'keys', { origin: 'app' })
    put('/keys/:id', 'keys', { origin: 'app' })
    post('/both', 'both', { origin: 'app' })
    get('/both', 'both')

    subdomain('admin', () => post('/count', 'count', { origin: 'app' }))
  })`

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'config/routes.ts': ROUTES,
  'app/actions/seal.ts': `
    import type { Action } from '@tsugo/core'
    import { z } from 'zod'

    export const schema = z.object({ id: z.string() })

    export default function seal({ input, session, ip, requestId, url }: Action<typeof schema>) {
      if (input.id === 'broken') throw new Error('no key')

      return { sealed: input.id, user: session.get('id' as never) ?? null, ip, hasName: requestId.length > 0, url }
    }`,
  'app/actions/keys.ts': 'export default ({ params }: { params: Record<string, string> }) => ({ key: params.id })',
  'app/actions/both.ts': 'export default () => ({ both: true })',
  'app/actions/admin/count.ts': 'export default () => ({ count: 3 })',
  'app/views/index.tsx': `
    import type { Load, Page } from '@tsugo/core'

    export async function load({ http }: Load) {
      const sealed = await http.post('/seal', { body: { id: 'page' } })
      const count = await http.post('/admin/count')

      return { text: sealed.ok && count.ok ? sealed.data.sealed + ' ' + count.data.count : 'failed' }
    }

    export default ({ text }: Page<typeof load>) => <p>{'sealed ' + text}</p>`,
  'app/views/_404.tsx': page('nothing here'),
}

const WORKERS: Files = {
  'tsugo.config.ts': `
    import { join } from 'node:path'

    export default { name: 'My app', url: 'https://example.com', output: 'server', plugins: [{ name: 'jobs', tasks: { folder: 'workers', file: join(import.meta.dir, 'plugin.ts') } }] }`,
  'plugin.ts': `
    export function start({ context }: { context: { http: object } }) {
      const { promise, resolve } = Promise.withResolvers<void>()

      Object.assign((globalThis as unknown as { internal: object }).internal, { http: context.http })

      return { about: 'jobs', done: promise, stop: async () => { await (globalThis as unknown as { internal: { job?: Promise<unknown> } }).internal.job; resolve() } }
    }`,
  'app/workers/a.ts': 'export default () => 1',
}

const env = { ...process.env, SESSION_SECRET: SECRET, PORT: '0', HOST: 'localhost' }

async function open(root: string, command?: Command) {
  const { config, manifest, assets, entry, go } = await prepare(root)
  const { modules } = await import(entry)
  const { url, close } = await openServer({ modules, manifest, assets, config, go: go?.routes }, join(root, '.tsugo/go'), env, command)

  return { url, close }
}

test('from outside, an internal action is as one that does not exist', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  const { url, close } = await open(await makeApp(FILES))

  closing.push(close, () => log.mockRestore())

  const ask = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(new URL(path, url), { redirect: 'manual', ...init })

    return { status: response.status, allow: response.headers.get('allow'), text: await response.text() }
  }

  const lost = await ask('/lost', { method: 'POST' })
  const body = JSON.stringify({ id: 'a' })

  expect(lost.status).toBe(404)

  const callers: Record<string, string>[] = [
    {},
    { 'origin': 'https://example.com', 'sec-fetch-site': 'same-origin' },
    { origin: 'https://evil.com' },
    { 'x-tsugo-visit': 'page' },
  ]

  for (const headers of callers) expect(await ask('/seal', { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } })).toEqual(lost)

  // Another method, a "/" at the end and a form with a hidden method also say nothing.
  for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) expect((await ask('/seal', { method })).status).toBe(404)

  expect((await ask('/keys/1')).status).toBe(404)
  expect((await ask('/keys/1/')).status).toBe(404)
  expect((await ask('/keys/1', { method: 'POST', body: new URLSearchParams({ _method: 'put' }) })).status).toBe(404)
  expect((await ask('/seal', { headers: { accept: 'text/html' } })).text).toContain('nothing here')
  expect((await ask('/count', { method: 'POST', headers: { host: 'admin.example.com' } })).status).toBe(404)

  // The same address can have an open method, and only that one shows.
  expect((await ask('/both')).text).toBe('{"both":true}')
  expect(await ask('/both', { method: 'POST' })).toMatchObject({ status: 405, allow: 'GET' })

  // A page of the app can call them.
  expect((await ask('/')).text).toContain('sealed page 3')
})

test('dev says why the answer is 404, and the list of routes shows who can call it', async () => {
  const root = await makeApp(FILES)
  const hints: string[] = []
  const dev = await createDev(root, ({ hint }) => void (hint && hints.push(hint)))

  closing.push(dev.close)

  expect((await dev.fetch(new Request('http://localhost/seal', { method: 'POST' }))).status).toBe(404)
  expect((await dev.fetch(new Request('http://localhost/lost', { method: 'POST' }))).status).toBe(404)
  expect(hints).toEqual([expect.stringContaining('POST /seal has the origin "app"')])

  const lines: string[] = []
  const log = spyOn(console, 'log').mockImplementation(line => void lines.push(line.replaceAll(/ +/g, ' ')))

  await runRoutes(root)

  log.mockRestore()

  expect(lines).toContain('POST /seal app/actions/seal.ts only the app')
  expect(lines).toContain('GET /both app/actions/both.ts')
})

test('the server has the type of an internal action, and an island and the description of the API do not', async () => {
  const root = await makeApp(FILES)
  const { manifest } = await prepare(root)

  await checkTypes(root)

  expect((await describeActions(root, await loadConfig(root), manifest, ['/*'])).map(({ method, path }) => `${method} ${path}`)).toEqual(['GET /both'])

  const island = (call: string) => ({ ...FILES, 'app/save.client.tsx': `import { http } from '@tsugo/core/http'\nexport default () => <a onClick={() => ${call}} />` })
  const good = await makeApp(island("http.get('/both')"))

  await prepare(good)
  await checkTypes(good)

  for (const call of ["http.post('/seal', { body: { id: 'a' } })", "http.get('/keys/:id', { params: { id: '1' } })"]) {
    const wrong = await makeApp(island(call))

    await prepare(wrong)
    await expect(checkTypes(wrong)).rejects.toThrow('app/save.client.tsx')
  }
}, 120_000)

test.each([
  ["{ origin: 'app', maxBody: '1mb' }", '/seal has the origin "app", so "maxBody" does nothing'],
  ["{ origin: 'app', rate_limit: { to: 1, within: '1m' } }", '/seal has the origin "app", so "rate_limit" does nothing'],
  ["{ origin: 'server' }", '"origin" of /seal can only be "any" or "app"'],
])('a mistake in the line stops the build: %s', async (options, message) => {
  const root = await makeApp({ ...FILES, 'config/routes.ts': ROUTES.replace("{ origin: 'app' }", options) })

  await expect(prepare(root)).rejects.toThrow(message)
})

const GO: Files = {
  ...FILES,
  ...WORKERS,

  'config/routes.ts': ROUTES.replace("post('/both'", "post('/hash', 'hash', { origin: 'app' })\n    post('/both'"),

  'app/actions/hash.go': `package actions

import (
	"errors"
	"time"

	"go.tsugo.dev/sdk"
)

type HashInput struct {
	ID string \`json:"id"\`
}

type HashOutput struct {
	Hash string \`json:"hash"\`
}

func Hash(_ *tsugo.Ctx[tsugo.None], in HashInput) (out HashOutput, err error) {
	if in.ID == "broken" {
		return out, errors.New("no hash")
	}

	if in.ID == "slow" {
		time.Sleep(300 * time.Millisecond)
	}

	out.Hash = "go " + in.ID

	return out, nil
}
`,
}

/** The types of this file do not know the actions of the app in the test. */
const call = (path: string, id: string) => (shared.internal.http as unknown as { post: (path: string, options: object) => Promise<{ ok: boolean; status: number; data: unknown }> }).post(path, { body: { id } })

async function checkCalls(url: string) {
  expect(await call('/seal', 'a')).toMatchObject({ ok: true, data: { sealed: 'a', user: null, ip: '', hasName: true, url } })
  expect(await call('/hash', 'a')).toMatchObject({ ok: true, data: { hash: 'go a' } })
}

test('a worker calls the actions in TypeScript and Go, with and without the pages, and a stop waits for them', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  const root = await makeGoApp(GO)

  closing.push(() => log.mockRestore())

  for (const hasPages of [false, true]) {
    const { url, close } = await open(root, { hasPages, folders: ['workers'] })

    expect(url !== '').toBe(hasPages)

    await checkCalls('https://example.com')

    // The worker sees the failure, and the log has its reason.
    for (const [path, reason] of [['/seal', 'no key'], ['/hash', 'no hash']] as const) {
      expect(await call(path, 'broken')).toMatchObject({ ok: false, status: 500 })
      expect(errors.join('\n')).toContain(reason)
    }

    const job = call('/hash', 'slow')

    Object.assign(shared.internal, { job })

    await close()

    expect(await job).toMatchObject({ ok: true, data: { hash: 'go slow' } })
  }
}, 180_000)

test('a worker calls the actions in dev, and a failure has a status and a reason', async () => {
  const events: string[] = []
  const dev = await createDev(await makeGoApp(GO), ({ error }) => void (error && events.push(String(error))))

  closing.push(dev.close)

  // Dev can see the new files of the test as a change, and then it starts one more time.
  for (let i = 0; i < 300 && !(await call('/hash', 'a')).ok; i++) await Bun.sleep(20)

  await checkCalls('http://localhost')

  for (const [path, reason] of [['/seal', 'no key'], ['/hash', 'no hash']] as const) {
    expect(await call(path, 'broken')).toMatchObject({ ok: false, status: 500 })
    expect([...events, ...errors].join('\n')).toContain(reason)
  }
}, 180_000)
