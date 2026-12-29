import { afterAll, expect, spyOn, test } from 'bun:test'

import { createLog } from '@tsugo/core/adapters/log'
import { openServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { loadConfig } from '@tsugo/core/config/load'
import { readCaller, setCaller } from '@tsugo/core/runtime/caller'

import { type Files, makeApp, page, removeApps, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const configOf = (options: string) => SERVER.replace('})', `, ${options} })`)

const ipOf = (peer: string, headers: Record<string, string> = {}, header?: string) => readCaller(new Request('https://example.com', { headers }), peer, header).ip

const passed = (list: string) => ({ 'x-forwarded-for': list })

test.each([
  ['without a proxy', '203.0.113.7', {}, '203.0.113.7'],
  ['a person who writes the header', '203.0.113.7', passed('1.1.1.1'), '203.0.113.7'],
  ['a proxy on the same computer', '127.0.0.1', passed('203.0.113.7'), '203.0.113.7'],
  ['a proxy in Docker, with the IPv6 form', '::ffff:172.18.0.2', passed('203.0.113.7'), '203.0.113.7'],
  ['a false address before the real one', '10.0.0.2', passed('1.1.1.1, 203.0.113.7'), '203.0.113.7'],
  ['two proxies', '10.0.0.2', passed('1.1.1.1, 203.0.113.7, 10.0.0.9'), '203.0.113.7'],
  ['IPv6 with a port', '::1', passed('[2001:db8::7]:4711'), '2001:db8::7'],
  ['IPv4 with a port', 'fd00::2', passed('203.0.113.7:4711'), '203.0.113.7'],
  ['a person of the private network', '172.18.0.2', passed('192.168.0.20'), '192.168.0.20'],
  ['a text that is not an address', '10.0.0.2', passed('1.1.1.1, unknown'), '10.0.0.2'],
  ['a proxy that says nothing', '10.0.0.2', {}, '10.0.0.2'],
  ['an address of the internet that is almost private', '172.32.0.1', passed('1.1.1.1'), '172.32.0.1'],
])('finds the address: %s', (_, peer, headers, ip) => {
  expect(ipOf(peer, headers)).toBe(ip)
})

test('"ipHeader" reads the header of a proxy of the internet', () => {
  const headers = { 'cf-connecting-ip': '203.0.113.7', ...passed('203.0.113.7, 198.51.100.1') }

  expect(ipOf('10.0.0.2', headers)).toBe('198.51.100.1')
  expect(ipOf('10.0.0.2', headers, 'cf-connecting-ip')).toBe('203.0.113.7')
  expect(ipOf('198.51.100.1', headers, 'cf-connecting-ip')).toBe('203.0.113.7')
  expect(ipOf('10.0.0.2', { 'cf-connecting-ip': 'none' }, 'cf-connecting-ip')).toBe('10.0.0.2')
  expect(ipOf('10.0.0.2', passed('203.0.113.7'), 'cf-connecting-ip')).toBe('203.0.113.7')
})

test('keeps the ID of the proxy, and makes one if it is not safe for a log', () => {
  const idOf = (id: string) => readCaller(new Request('https://example.com', { headers: { 'x-request-id': id } })).id

  expect(idOf('01HZX-7:a/b')).toBe('01HZX-7:a/b')
  expect(idOf('')).toMatch(/^[\da-f-]{36}$/)
  expect(idOf('a b')).toMatch(/^[\da-f-]{36}$/)
  expect(idOf('a'.repeat(129))).toMatch(/^[\da-f-]{36}$/)
})

const ME = `
import type { Action } from '@tsugo/core'

export default ({ request, ip, requestId }: Action) => ({ ip, same: request.ip === ip, method: request.method, requestId })
`

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,

  'config/routes.ts': `
import { routes } from '@tsugo/core'

export default routes(({ get, post, destroy }) => {
  get('/me', 'me'); post('/me', 'me'); destroy('/me', 'me'); get('/through', 'through'); get('/broken', 'broken'); get('/other', 'other')
})
`,

  'config/errors.ts': `
import type { Initializer } from '@tsugo/core'

export default (_: Initializer) => {
  const sent: unknown[] = ((globalThis as Record<string, unknown>).reported = [])

  return (error: unknown, { request, requestId }: { request?: { ip: string }; requestId?: string }) => {
    sent.push([(error as Error).message, request?.ip, requestId])
  }
}
`,

  'app/actions/me.ts': ME,
  'app/actions/broken.ts': 'export default (): object => { throw new Error("broken") }',

  // The headers of an answer of fetch cannot change.
  'app/actions/other.ts': 'export default () => Response.redirect("https://example.com/there")',

  'app/actions/through.ts': `
import type { Action } from '@tsugo/core'

export default async ({ http }: Action) => (await http.get('/me')).data
`,

  'app/views/index.tsx': `
import type { Load, Page } from '@tsugo/core'

export const load = ({ ip, request }: Load) => ({ ip, same: request.ip })

export default ({ ip, same }: Page<typeof load>) => <p>{ip} {same}</p>
`,
}

async function open(files: Files = {}) {
  const root = await makeApp({ ...FILES, ...files })
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const { url, close } = await openServer({ modules, manifest, config, assets }, root, { SESSION_SECRET: SECRET, PORT: '0', HOST: '127.0.0.1' })

  return { root, close, ask: (path: string, init?: RequestInit) => fetch(new URL(path, url), { redirect: 'manual', ...init }) }
}

function record() {
  const lines: string[] = []
  const errors: unknown[][] = []
  const log = spyOn(console, 'log').mockImplementation(line => void lines.push(line))
  const error = spyOn(console, 'error').mockImplementation((...values) => void errors.push(values))

  return {
    lines,
    errors,

    stop() {
      log.mockRestore()
      error.mockRestore()
    },
  }
}

test('all the functions of a request have the same address and the same ID', async () => {
  const { root, ask, close } = await open()
  const { lines, errors, stop } = record()
  const headers = { ...passed('203.0.113.7'), 'x-request-id': 'abc-1' }
  const same = { ip: '203.0.113.7', same: true, requestId: 'abc-1' }

  await checkTypes(root)

  try {
    const me = await ask('/me', { headers })

    expect(me.headers.get('x-request-id')).toBe('abc-1')
    expect(await me.json()).toEqual({ ...same, method: 'GET' })

    // A body of unknown size and the hidden method each make a copy of the request.
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{}'))
        controller.close()
      },
    })

    expect(await (await ask('/me', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: stream })).json()).toEqual({ ...same, method: 'POST' })
    expect(await (await ask('/me', { method: 'POST', headers, body: new URLSearchParams({ _method: 'delete' }) })).json()).toEqual({ ...same, method: 'DELETE' })

    // The app asks itself for the same person.
    expect(await (await ask('/through', { headers })).json()).toEqual({ ...same, method: 'GET' })
    expect(await (await ask('/', { headers })).text()).toContain('203.0.113.7')

    const other = await ask('/other')

    expect([other.status, other.headers.get('x-request-id')?.length]).toEqual([302, 36])

    lines.length = 0

    expect((await ask('/broken?token=1', { headers })).status).toBe(500)
    expect(lines).toEqual([expect.stringMatching(/^GET \/broken 500 \d+ms id=abc-1$/)])
    expect(errors).toEqual([['GET /broken id=abc-1', expect.objectContaining({ message: 'broken' })]])
    expect((globalThis as Record<string, unknown>).reported).toEqual([['broken', '203.0.113.7', 'abc-1']])
  } finally {
    stop()

    await close()
  }
})

test('with logs: "json", each request and each error is an object in one line', async () => {
  const { ask, close } = await open({ 'tsugo.config.ts': configOf("logs: 'json', ipHeader: 'CF-Connecting-IP'") })
  const { lines, errors, stop } = record()

  try {
    const response = await ask('/me', { headers: { 'cf-connecting-ip': '203.0.113.9' } })

    expect(await response.json()).toMatchObject({ ip: '203.0.113.9' })
    expect(lines.map(line => JSON.parse(line))).toEqual([{ time: expect.any(String), level: 'info', method: 'GET', path: '/me', id: response.headers.get('x-request-id'), status: 200, ms: expect.any(Number) }])

    await ask('/broken?token=1', { headers: { 'x-request-id': 'abc-2' } })

    const [[line]] = errors as [[string]]

    expect(line).not.toContain('\n')
    expect(line).not.toContain('token')
    expect(JSON.parse(line)).toEqual({ time: expect.any(String), level: 'error', method: 'GET', path: '/broken', id: 'abc-2', error: 'Error: broken', stack: expect.stringContaining('broken.ts') })
  } finally {
    stop()

    await close()
  }
})

test('writes an error that has no request, or that is not an Error', () => {
  const { errors, stop } = record()
  const request = setCaller(new Request('https://example.com/a?b=1'), { ip: '', id: 'abc-3' })

  createLog('text').error('text')
  createLog('json').error({ code: 7 })
  createLog('json').error('text', request)

  stop()

  expect(errors[0]).toEqual(['text'])
  expect(JSON.parse(errors[1]![0] as string)).toEqual({ time: expect.any(String), level: 'error', error: '{\n  code: 7,\n}' })
  expect(JSON.parse(errors[2]![0] as string)).toMatchObject({ path: '/a', id: 'abc-3', error: 'text' })
})

test.each([
  ["logs: 'xml'", 'logs'],
  ["ipHeader: 'two words'", 'ipHeader: is not the name of a header'],
])('refuses %s', async (options, message) => {
  await expect(loadConfig(await makeApp({ 'tsugo.config.ts': configOf(options) }))).rejects.toThrow(message)
})

test('a dep cannot have the name "ip"', async () => {
  await expect(prepare(await makeApp({ 'app/deps/ip.ts': "import { dep } from '@tsugo/core'\n\nexport default dep(() => 1)", 'app/views/index.tsx': page('Home') }))).rejects.toThrow('the name "ip" is already in use by tsugo')
})

test('each function knows the address that the app declared, and not the one of the request', async () => {
  const { root, ask, close } = await open({
    'config/routes.ts': `import { routes } from '@tsugo/core'

export default routes(({ get, destroy, subdomain }) => {
  subdomain('admin')
  get('/orders/:id', 'show')
  destroy('/orders/:id', 'show')
  get('/files/*path', 'show')
  get('/admin/users/:id', 'show')
  get('/through/:id', 'ask')
})
`,
    'app/actions/show.ts': 'import type { Action } from "@tsugo/core"\nexport default ({ route }: Action) => ({ route })',
    'app/actions/ask.ts': 'import type { Action } from "@tsugo/core"\nexport default async ({ http, route, params }: Action) => [route, (await http.get("/orders/:id", { params: { id: params.id! } })).data]',
    'app/actions/me.ts': 'export default () => 1',
    'app/actions/through.ts': 'export default () => 1',
    'app/hooks/index.ts': 'import type { Context } from "@tsugo/core"\nexport const after = [{ action: ({ route }: Context, response: Response) => { response.headers.set("x-route", route) } }]',
    'app/views/posts/[id].tsx': 'import type { Load, Page } from "@tsugo/core"\nexport const load = ({ route }: Load) => ({ route })\nexport default ({ route }: Page<typeof load>) => <p>{route}</p>',
  })
  const { stop } = record()

  await checkTypes(root)

  try {
    const json = async (path: string, init?: RequestInit) => (await ask(path, init)).json()

    expect(await json('/orders/7')).toEqual({ route: '/orders/:id' })
    expect(await json('/orders/7', { method: 'POST', body: new URLSearchParams({ _method: 'delete' }) })).toEqual({ route: '/orders/:id' })
    expect(await json('/files/a/b')).toEqual({ route: '/files/*path' })
    expect(await json('/through/7')).toEqual(['/through/:id', { route: '/orders/:id' }])
    expect(await json('/users/7', { headers: { host: 'admin.example.com' } })).toEqual({ route: '/admin/users/:id' })

    const page = await ask('/posts/7')

    expect([page.headers.get('x-route'), await page.text()]).toEqual(['/posts/:id', expect.stringContaining('/posts/:id')])
  } finally {
    stop()
    await close()
  }
}, 60000)
