import { afterAll, beforeAll, expect, test } from 'bun:test'

import { createServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'

import { type Files, makeApp, page, removeApps, routesFile, SECRET, SERVER } from '@test/app'

afterAll(removeApps)

type Options = { method?: string; body?: unknown; form?: Record<string, string> | URLSearchParams; headers?: Record<string, string>; user?: string }

async function start(files: Files, env: Record<string, string> = {}) {
  const root = await makeApp({ 'tsugo.config.ts': SERVER, ...files })
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const server = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: SECRET, ...env })

  const ask = (path: string, { method, body, form, headers = {}, user }: Options = {}) => {
    const all = new Headers({ host: 'example.com', ...headers })

    if (user) all.set('cookie', user)

    if (body !== undefined) all.set('content-type', 'application/json')

    const data = form ? new URLSearchParams(form) : body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)

    return server.fetch(new Request(`https://example.com${path}`, { method: method ?? (data ? 'POST' : 'GET'), body: data, headers: all }))
  }

  return { ...server, ask }
}

const cookieOf = (response: Response) => response.headers.getSetCookie()[0]?.split(';')[0] ?? ''

const log: string[] = ((globalThis as Record<string, unknown>).tsugoLog = [])

const files: Files = {
  'config/routes.ts': routesFile(
    "post('/sign-in', 'sign-in')",
    "post('/sign-out', 'sign-out')",
    "post('/account/delete', 'account/delete')",
    "post('/contact', 'contact')",
    "post('/api/items', 'api/items/create')",
    "get('/api/items/:id', 'api/items/show')",
    "destroy('/api/items/:id', 'api/items/show')",
    "post('/hook', 'hook', { origin: 'any' })",
    "post('/fail', 'fail')",
  ),
  'app/lib/hooks.ts': `
    import { redirect } from '@tsugo/core'
    export const signedIn = ({ request, session }) => {
      const id = session.get('userId')
      if (id) return { user: { id } }
      return request.method === 'GET' ? redirect('/sign-in') : Response.json({ ok: false }, { status: 401 })
    }
  `,
  'app/hooks/index.ts': `
    export const before = [{ action: () => { tsugoLog.push('before app') } }]
    export const after = [{ action: () => { tsugoLog.push('after app') } }]
    export const around = [{ action: async (ctx, next) => { tsugoLog.push('in'); const r = await next(); tsugoLog.push('out'); return r } }]
  `,
  'app/hooks/account.ts': 'import { signedIn } from "../lib/hooks"\nexport const before = [{ action: signedIn }]',
  'app/views/index.tsx': 'export default () => <p>home</p>',
  'app/views/account/index.tsx': 'import { signedIn } from "../../lib/hooks"\nexport const before = [{ action: signedIn }]\nexport const load = ({ user }) => { tsugoLog.push("PROTECTED"); return { id: user.id } }\nexport default ({ id }) => <p>PROTECTED {id}</p>',
  'app/views/account/[id].tsx': 'export const load = ({ params }) => { tsugoLog.push("PROTECTED"); return params }\nexport default ({ id }) => <p>PROTECTED {id}</p>',
  'app/views/form.tsx': 'export const load = ({ errors }) => ({ errors })\nexport default ({ errors }) => <p>{JSON.stringify(errors)}</p>',
  'app/views/lost.tsx': 'import { notFound } from "@tsugo/core"\nexport const load = () => notFound()\nexport default () => null',
  'app/views/broken.tsx': 'export default () => { throw new Error("password is hunter2") }',
  'app/views/_404.tsx': page('nothing here'),
  'content/account/secret.md': '# PROTECTED text',
  'app/actions/sign-in.ts': 'import { z } from "zod"\nexport const schema = z.object({ id: z.string() })\nexport default ({ input, session }) => { session.set("userId", input.id); return { ok: true } }',
  'app/actions/sign-out.ts': 'export default ({ session }) => session.clear()',
  'app/actions/account/delete.ts': `
    export const before = [{ action: ({ user }) => { tsugoLog.push('before file ' + user.id) } }]
    export const after = [{ action: () => { tsugoLog.push('after file') } }]
    export default ({ user }) => { tsugoLog.push('PROTECTED'); return { id: user.id } }
  `,
  'app/actions/contact.ts': `
    import { invalid, redirect } from '@tsugo/core'
    import { z } from 'zod'
    export const schema = z.object({ email: z.email(), tags: z.union([z.string(), z.array(z.string())]).optional() })
    export default async ({ input }) => {
      if (input.email === 'used@a.com') return invalid({ email: ['is in use'] })
      if (input.email === 'form@a.com') return redirect('/', 303)
      return input
    }
  `,
  'app/actions/api/items.ts': `
    import { z } from 'zod'
    export const schema = z.object({ page: z.coerce.number().default(1) })
    export default ({ input }) => input
  `,
  'app/actions/api/items/create.ts': 'export default async ({ request, input }) => ({ raw: await request.text(), input: input ?? null })',
  'app/actions/api/items/show.ts': 'export default ({ params }) => params',
  'app/actions/hook.ts': 'export default () => ({ ok: true })',
  'app/actions/hook.test.ts': 'throw new Error("a test is not a route")',
  'app/actions/fail.ts': 'export default () => { throw new Error("password is hunter2") }',
  'public/a.txt': 'public file',
}

let app: Awaited<ReturnType<typeof start>>
let user: string

beforeAll(async () => {
  app = await start(files)
  user = cookieOf(await app.ask('/sign-in', { body: { id: 'ana' } }))
  log.length = 0
})

test('without a session, no address arrives at a protected page or action', async () => {
  const reads = ['/account', '/account/', '//account', '/account/7', '/account/secret', '/ACCOUNT', '/%61ccount', '/account%2F7', '/account/../account', '/x/../account/7', '/account?a=1', '/account;x', '/account.html', '/account/secret.html']

  for (const path of reads) {
    for (const method of ['GET', 'HEAD']) {
      const response = await app.ask(path, { method })

      expect([path, (await response.text()).includes('PROTECTED')]).toEqual([path, false])
    }
  }

  for (const path of ['/account/delete', '/account/delete/', '//account/delete', '/account/%64elete']) {
    expect([401, 404]).toContain((await app.ask(path, { method: 'POST' })).status)
  }

  expect(log).not.toContain('PROTECTED')
  expect((await app.ask('/account')).headers.get('location')).toBe('/sign-in')
})

test('with a session, the same addresses work', async () => {
  expect(await (await app.ask('/account', { user })).text()).toContain('PROTECTED <!-- -->ana')
  expect(await (await app.ask('/account/secret', { user })).text()).toContain('PROTECTED text')
  expect(await (await app.ask('/account/delete', { user, method: 'POST' })).json()).toEqual({ id: 'ana' })
})

test('the order of the hooks', async () => {
  log.length = 0

  await app.ask('/account/delete', { user, method: 'POST' })

  expect(log).toEqual(['in', 'before app', 'before file ana', 'PROTECTED', 'after file', 'after app', 'out'])

  log.length = 0

  await app.ask('/account/delete', { method: 'POST' })

  expect(log).toEqual(['in', 'before app', 'out'])
})

test('a new SESSION_SECRET signs nobody out, while the old one is in SESSION_SECRET_OLD', async () => {
  const NEW = 'another-secret-of-32-characters-xx'
  const [during, after] = await Promise.all([start(files, { SESSION_SECRET: NEW, SESSION_SECRET_OLD: SECRET }), start(files, { SESSION_SECRET: NEW })])
  const next = cookieOf(await during.ask('/sign-in', { body: { id: 'ana' } }))

  const statusOf = async ({ ask }: typeof app, cookie: string) => (await ask('/account', { user: cookie })).status

  expect(await Promise.all([statusOf(during, user), statusOf(during, next), statusOf(after, next), statusOf(after, user)])).toEqual([200, 200, 200, 302])

  await Promise.all([during.stop(), after.stop()])
})

test('a changed cookie, or one of another secret, is no session', async () => {
  const other = await start(files, { SESSION_SECRET: 'another-secret-of-32-characters-xx' })
  const [name, value] = user.split('=')
  const foreign = cookieOf(await other.ask('/sign-in', { body: { id: 'ana' } }))

  // Each byte of the cookie, one at a time.
  for (let i = 0; i < Buffer.from(value!, 'base64url').length; i++) {
    const bytes = Buffer.from(value!, 'base64url')

    bytes[i]! ^= 1

    expect((await app.ask('/account', { user: `${name}=${bytes.toString('base64url')}` })).status).toBe(302)
  }

  for (const cookie of [`${name}=`, `${name}=x`, `${name}=eyJ1c2VySWQiOiJhbmEifQ`, foreign, user.replace('__Host-', '')]) {
    expect((await app.ask('/account', { user: cookie })).status).toBe(302)
  }

  await other.stop()
})

test('the cookie has the safe options, and its content is not readable', async () => {
  const [cookie] = (await app.ask('/sign-in', { body: { id: 'visible-id' } })).headers.getSetCookie()
  const bytes = Buffer.from(cookie!.split('=')[1]!.split(';')[0]!, 'base64url').toString('latin1')

  expect(cookie).toMatch(/^__Host-session=[\w-]+; Max-Age=1209600; Path=\/; HttpOnly; SameSite=Lax; Secure$/)
  expect(bytes).not.toContain('visible-id')
  expect((await app.ask('/', { user })).headers.getSetCookie()).toEqual([])
  expect((await app.ask('/sign-out', { user, method: 'POST' })).headers.getSetCookie()[0]).toContain('Max-Age=0')
})

test.each([
  [{ 'sec-fetch-site': 'same-origin' }, 200],
  [{ 'sec-fetch-site': 'none' }, 200],
  [{ 'sec-fetch-site': 'cross-site', 'origin': 'https://evil.com' }, 403],
  [{ 'sec-fetch-site': 'same-site', 'origin': 'https://blog.example.com' }, 403],
  [{ 'sec-fetch-site': 'cross-site' }, 403],
  [{ origin: 'https://evil.com' }, 403],
  [{ origin: 'null' }, 403],
  [{ origin: 'https://example.com.evil.com' }, 403],
  [{ origin: 'https://example.com' }, 200],
  [{}, 200],
])('a request from %j answers %d', async (headers, status) => {
  expect((await app.ask('/account/delete', { user, method: 'POST', headers: headers as Record<string, string> })).status).toBe(status)
  expect((await app.ask('/hook', { method: 'POST', headers: headers as Record<string, string> })).status).toBe(200)
})

test('input: JSON, form, query and the raw request', async () => {
  expect(await (await app.ask('/contact', { body: { email: 'a@b.com', other: 1 } })).json()).toEqual({ email: 'a@b.com' })
  expect(await (await app.ask('/contact', { form: new URLSearchParams([['email', 'a@b.com'], ['tags', '1'], ['tags', '2']]) })).json()).toEqual({ email: 'a@b.com', tags: ['1', '2'] })
  expect(await (await app.ask('/api/items?page=3')).json()).toEqual({ page: 3 })
  expect(await (await app.ask('/api/items', { body: '{"a": 1}' })).json()).toEqual({ raw: '{"a": 1}', input: null })
  expect(await (await app.ask('/api/items/a%20b', { method: 'DELETE' })).json()).toEqual({ id: 'a b' })
})

test('data that is not valid', async () => {
  const wrong = await app.ask('/contact', { body: { email: 'x' } })

  expect(wrong.status).toBe(422)
  expect(Object.keys((await wrong.json()).errors)).toEqual(['email'])
  expect((await app.ask('/contact', { body: '{' })).status).toBe(400)
  expect((await app.ask('/contact', { method: 'POST' })).status).toBe(422)
  expect((await app.ask('/contact', { body: '{"__proto__": {"email": "a@b.com"}}' })).status).toBe(422)
  expect(await (await app.ask('/contact', { body: { email: 'used@a.com' } })).json()).toEqual({ ok: false, errors: { email: ['is in use'] } })
})

test('a form without JavaScript goes back with the errors, one time', async () => {
  const headers = { accept: 'text/html', referer: 'https://example.com/form?a=1' }
  const response = await app.ask('/contact', { form: { email: 'used@a.com' }, headers })
  const cookie = cookieOf(response)

  expect([response.status, response.headers.get('location')]).toEqual([303, '/form?a=1'])

  const first = await app.ask('/form', { user: cookie })

  expect(await first.text()).toContain('is in use')
  expect(first.headers.getSetCookie()[0]).toContain('Max-Age=0')
  expect((await app.ask('/contact', { form: { email: 'form@a.com' }, headers })).headers.get('location')).toBe('/')
  expect((await app.ask('/contact', { form: { email: 'x' }, headers: { ...headers, referer: 'https://evil.com/' } })).status).toBe(422)
})

test('a slash at the end goes to the correct address', async () => {
  const known = await app.ask('/form/?a=1')

  expect([known.status, known.headers.get('location')]).toEqual([307, '/form?a=1'])
  expect((await app.ask('/account/7/')).headers.get('location')).toBe('/account/7')
  expect((await app.ask('/nothing/')).status).toBe(404)
  expect((await app.ask('//form/')).status).toBe(404)
  expect((await app.ask('/form/', { method: 'POST' })).status).toBe(404)
})

test('404, 405 and errors', async () => {
  const missing = await app.ask('/nothing', { headers: { accept: 'text/html' } })
  const wrongMethod = await app.ask('/api/items/1', { method: 'PUT' })

  expect([missing.status, await missing.text()]).toEqual([404, expect.stringContaining('nothing here')])
  expect(await (await app.ask('/lost')).text()).toContain('nothing here')
  expect((await app.ask('/lost')).status).toBe(404)
  expect((await app.ask('/nothing', { method: 'POST' })).headers.get('content-type')).toContain('json')
  expect([wrongMethod.status, wrongMethod.headers.get('allow')]).toEqual([405, 'GET, DELETE'])
  expect((await app.ask('/', { method: 'POST' })).status).toBe(405)
  expect((await app.ask('/hook.test', { method: 'POST' })).status).toBe(404)

  const original = console.error

  console.error = () => {}

  for (const [path, method] of [['/broken', 'GET'], ['/fail', 'POST']] as const) {
    const response = await app.ask(path, { method })

    expect([response.status, (await response.text()).includes('hunter2')]).toEqual([500, false])
  }

  console.error = original
})

test('files and headers', async () => {
  const response = await app.ask('/')

  expect(await (await app.ask('/a.txt')).text()).toBe('public file')
  expect((await app.ask('/%2e%2e%2ftsugo.config.ts')).status).toBe(404)
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(response.headers.get('cache-control')).toBe('private, no-cache')
})

test('deps start in order, arrive in the context, and stop in the other order', async () => {
  const dep = (name: string) => `import { dep } from '@tsugo/core'\nexport default dep({ start: ({ settings }) => { tsugoLog.push('start ${name}'); return settings.key + '${name}' }, stop: () => { tsugoLog.push('stop ${name}') } })`

  log.length = 0

  const { ask, stop } = await start({
    'tsugo.config.ts': SERVER.replace('})', ', settings: { key: { env: "KEY" } } })'),
    'app/deps/a.ts': dep('a'),
    'app/deps/b.ts': dep('b'),
    'app/actions/x.ts': 'export default ({ a, b }) => [a, b]',
  }, { KEY: 'k-' })

  expect(await (await ask('/x')).json()).toEqual(['k-a', 'k-b'])

  await stop()

  expect(log).toEqual(['start a', 'start b', 'stop b', 'stop a'])
})

const action = 'export default () => null'

const refused: Array<[string, Files, string, Record<string, string>?]> = [
  ['no SESSION_SECRET', { 'app/actions/a.ts': action }, 'SESSION_SECRET has no value', { SESSION_SECRET: '' }],
  ['a short SESSION_SECRET_OLD', { 'app/actions/a.ts': action }, 'it was never a SESSION_SECRET', { SESSION_SECRET_OLD: 'short' }],
  ['a short SESSION_SECRET', { 'app/actions/a.ts': action }, '32 characters', { SESSION_SECRET: 'short' }],
  ['a dep that fails', { 'app/actions/a.ts': action, 'app/deps/db.ts': 'export default { start: () => { throw new Error("no connection") } }' }, 'app/deps/db.ts did not start: no connection'],
  ['a dep without start', { 'app/actions/a.ts': action, 'app/deps/db.ts': 'export default {}' }, 'made with dep('],
  ['a dep with a name in use', { 'app/actions/a.ts': action, 'app/deps/session.ts': 'export default {}' }, 'already in use'],
  ['a hook file for nothing', { 'app/actions/a.ts': action, 'app/hooks/acount.ts': 'export const before = []' }, 'protects /acount, but'],
  ['a hook file with a wrong name inside', { 'app/actions/a.ts': action, 'app/hooks/a.ts': 'export const befor = []' }, 'exports "befor"'],
  ['an empty hook file', { 'app/actions/a.ts': action, 'app/hooks/a.ts': 'export {}' }, 'must export "before"'],
  ['a hook that is not a function', { 'app/actions/a.ts': `${action}\nexport const before = [undefined]` }, 'must have only objects'],
  ['a hook file that is not a list', { 'app/actions/a.ts': `${action}\nexport const before = { action: () => {} }` }, '"before" must be a list'],
  ['a hook that is only a function', { 'app/actions/a.ts': `${action}\nconst signedIn = () => {}\nexport const before = [signedIn]` }, 'Write { action: signedIn }'],
  ['a hook without a function', { 'app/actions/a.ts': `${action}\nexport const after = [{ action: undefined }]` }, '"after" needs a function in "action"'],
  ['a hook with a wrong key', { 'app/actions/a.ts': `${action}\nexport const around = [{ action: () => {}, when: () => true }]` }, '"around" has no value "when". It can have: action, only, except, if, unless'],
  ['a condition that is not a function', { 'app/actions/a.ts': `${action}\nexport const before = [{ action: () => {}, unless: undefined }]` }, '"unless" must be a function'],
  ['"only" for an address', { 'app/actions/a.ts': action, 'app/hooks/a.ts': 'export const before = [{ action: () => {}, only: ["show"] }]' }, 'with many functions. Here, use "if" or "unless"'],
  ['an action with a wrong export', { 'app/actions/a.ts': `${action}\nexport const shema = 1` }, 'exports "shema"'],
  ['an action without a function', { 'app/actions/a.ts': 'export const schema = { "~standard": {} }' }, 'must have a default function'],
  ['a method as the name of a function', { 'app/actions/a.ts': 'export const POST = () => 1' }, 'app/actions/a.ts exports "POST"'],
  ['an origin in the action', { 'app/actions/a.ts': `${action}\nexport const origin = "any"` }, 'are in config/routes.ts'],
  ['input that is not a schema', { 'app/actions/a.ts': `${action}\nexport const schema = 1` }, 'must be a schema'],
  ['a page and an action with one GET', { 'app/views/a.tsx': page('a'), 'app/actions/a.ts': action }, "both answer GET /a. The action is GET because no line in config/routes.ts names it. For POST, write: post('/a', 'a')"],
  ['a page and a line with one GET', { 'app/views/b.tsx': page('b'), 'app/actions/a.ts': action, 'config/routes.ts': routesFile("get('/b', 'a')") }, 'app/views/b.tsx and app/actions/a.ts both answer GET /b'],
  ['a line for a file that is not there', { 'app/actions/a.ts': action, 'config/routes.ts': routesFile("post('/a', 'b')") }, 'there is no app/actions/b.ts and no app/actions/b.go. The actions are: a'],
  ['two lines with one address', { 'app/actions/a.ts': action, 'app/actions/b.ts': action, 'config/routes.ts': routesFile("post('/x/:id', 'a')", "post('/x/:name', 'b')") }, 'Two files have the address POST /x/:'],
  ['a line and a folder with one address', { 'app/actions/a.ts': action, 'app/actions/b.ts': action, 'config/routes.ts': routesFile("get('/a', 'b')") }, 'Two files have the address GET /a'],
  ['another origin', { 'app/actions/a.ts': action, 'config/routes.ts': routesFile("post('/a', 'a', { origin: 'https://b.com' })") }, '"origin" of /a can only be "any"'],
  ['a routes file without routes()', { 'app/actions/a.ts': action, 'config/routes.ts': 'export default {}' }, 'must have: export default routes('],
]

test.each(refused)('the app stops: %s', async (_, wrong, message, env) => {
  await expect(start(wrong, env)).rejects.toThrow(message)
})

test('a hook cannot replace a value of the context', async () => {
  const { ask, stop } = await start({ 'app/actions/a.ts': `${action}\nexport const before = [{ action: function evil() { return { session: 1 } } }]` })
  const errors: unknown[] = []
  const original = console.error

  console.error = (...values) => void errors.push(...values)

  expect((await ask('/a')).status).toBe(500)

  console.error = original

  expect(String(errors)).toContain('The hook evil returns "session"')

  await stop()
})

test('fullUrl has the public address, and an action can send its own headers to another one', async () => {
  const { ask, stop } = await start({
    'app/actions/seen.ts': 'export default ({ request, query }) => ({ mine: request.headers.get("x-mine"), token: request.headers.get("authorization"), cache: query.get("cache") })',
    'app/actions/first.ts': 'export default async ({ http, url, fullUrl }) => ({ url, fullUrl, same: (await http.get("/seen")).data, other: (await http.get("/seen", { query: { cache: 1 }, headers: { "x-mine": "a", "Authorization": "Bearer b" } })).data })',
  })

  expect(await (await ask('/first?a=1&b=x%20y', { headers: { authorization: 'Bearer user' } })).json()).toEqual({
    url: 'https://example.com',
    fullUrl: 'https://example.com/first?a=1&b=x%20y',
    same: { mine: null, token: 'Bearer user', cache: null },
    other: { mine: 'a', token: 'Bearer b', cache: '1' },
  })

  await stop()
})

test('an action sends events, and another action reads them, stops them, or passes them on', async () => {
  const { ask, stop } = await start({
    'app/actions/progress.ts': `
      export default ({ request }) => new Response(new ReadableStream({
        async start(events) {
          request.signal.addEventListener('abort', () => { globalThis.progressStopped = true })
          events.enqueue(new TextEncoder().encode('data: 10\\n\\nevent: end\\ndata: 100\\n\\n'))
          if (!new URL(request.url).searchParams.has('open')) events.close()
        },
      }), { headers: { 'content-type': 'text/event-stream' } })
    `,
    'app/actions/all.ts': 'export default async ({ http }) => { const { data } = await http.get("/progress", { as: "sse" }); return await Array.fromAsync(data) }',
    'app/actions/pass.ts': 'export default async ({ http }) => (await http.get("/progress", { as: "response" })).data',
    'app/actions/open.ts': `
      export default async ({ http }) => {
        const stop = new AbortController()
        const { data } = await http.get('/progress', { as: 'sse', query: { open: 1 }, signal: stop.signal })
        const seen = []
        try { for await (const event of data) { seen.push(event.data); if (event.event === 'end') stop.abort() } } catch (error) { seen.push(error.name) }
        return seen
      }
    `,
    'app/actions/slow.ts': 'export default () => new Promise(() => {})',
    'app/actions/late.ts': 'export default async ({ http }) => (await http.get("/slow", { timeout: 20 })).reason',
  })

  const json = async (path: string) => (await ask(path)).json()

  expect(await json('/all')).toEqual([{ event: 'message', data: '10', id: '' }, { event: 'end', data: '100', id: '' }])
  expect(await json('/open')).toEqual(['10', '100', 'AbortError'])
  expect(globalThis).toHaveProperty('progressStopped', true)
  expect(await json('/late')).toBe('timeout')

  const passed = await ask('/pass')

  expect(passed.headers.get('content-type')).toBe('text/event-stream')
  expect(await passed.text()).toStartWith('data: 10')

  Reflect.deleteProperty(globalThis, 'progressStopped')

  await stop()
})

test('a page calls an action as the same user, and its hooks run too', async () => {
  const { ask, stop } = await start({
    'app/hooks/account.ts': 'export const before = [{ action: ({ session }) => session.get("id") ? { user: { id: session.get("id") } } : new Response(null, { status: 401 }) }]',
    'config/routes.ts': routesFile("post('/in', 'in')", "post('/account/total', 'account/total')"),
    'app/actions/in.ts': 'export default ({ session }) => { session.set("id", "ana") }',
    'app/actions/account/total.ts': 'import { z } from "zod"\nexport const schema = z.object({ month: z.string().length(7) })\nexport default ({ user, input }) => ({ of: user.id, month: input.month })',
    'app/views/index.tsx': 'export const load = async ({ http, url, query }) => { const { ok, status, data, errors } = await http.post("/account/total", { body: { month: query.get("m") } }); return { result: ok ? { ok, data } : { ok, status, errors }, url } }\nexport default ({ result, url }) => <pre data-url={url}>{JSON.stringify(result).replaceAll(`"`, "")}</pre>',
  })

  const user = cookieOf(await ask('/in', { method: 'POST' }))
  const text = async (path: string, user?: string) => /<pre.*<\/pre>/.exec(await (await ask(path, { user })).text())![0]

  expect(await text('/?m=2026-01')).toContain('{ok:false,status:401,errors:{}}')
  expect(await text('/?m=2026-01', user)).toBe('<pre data-url="https://example.com">{ok:true,data:{of:ana,month:2026-01}}</pre>')
  expect(await text('/?m=x', user)).toContain('{ok:false,status:422,errors:{month:[')

  await stop()
})

test.each(['orders/:id', '/orders/[id]', '/orders/', '/:id/:id', '/_tsugo/a', '/a b', '//a', ''])('the address %j is not valid in a line', async path => {
  await expect(start({ 'app/actions/a.ts': action, 'config/routes.ts': routesFile(`post('${path}', 'a')`) })).rejects.toThrow(`"${path}" is not a valid address`)
})

test('the lines of config/routes.ts, and GET for the other actions', async () => {
  const { ask, stop } = await start({
    'config/routes.ts': routesFile("post('/orders', 'orders/create')", "put('/orders/:id', 'orders/update')", "patch('/orders/:id', 'orders/update')", "get('/open', 'open')"),
    'app/hooks/orders.ts': 'export const before = [{ action: () => ({ from: "hook" }) }]',
    'app/actions/orders/create.ts': 'export default ({ from }) => ({ created: from })',
    'app/actions/orders/update.ts': 'export default ({ params, request }) => ({ ...params, method: request.method })',
    'app/actions/orders/[id]/total.ts': 'export default ({ params }) => params',
    'app/actions/open.ts': 'export default () => 1',
    'app/actions/report.ts': 'export default () => 2',
    'app/views/index.tsx': 'export const load = ({ http }) => http.get("/report")\nexport default ({ data }) => <p>report {data}</p>',
  })

  const json = async (path: string, method?: string) => (await ask(path, { method })).json()

  expect(await json('/orders', 'POST')).toEqual({ created: 'hook' })
  expect(await json('/orders/7', 'PATCH')).toEqual({ id: '7', method: 'PATCH' })
  expect(await json('/orders/7', 'PUT')).toEqual({ id: '7', method: 'PUT' })
  expect(await json('/orders/7/total')).toEqual({ id: '7' })

  // A line replaces the address of the folder, so this is /orders/:id, which has no GET.
  for (const path of ['/orders/create', '/orders/update']) expect((await ask(path)).status).toBe(405)

  expect((await ask('/report', { method: 'POST' })).status).toBe(405)

  // A link on another site, or in an email.
  const headers = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }

  expect((await ask('/report')).status).toBe(200)
  expect((await ask('/report', { headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(200)
  expect((await ask('/report', { headers })).status).toBe(403)
  expect((await ask('/report', { method: 'HEAD', headers })).status).toBe(403)
  expect((await ask('/open', { headers })).status).toBe(200)

  // The person comes from another site, and the page itself asks for the report.
  expect(await (await ask('/', { headers })).text()).toContain('report <!-- -->2')

  await stop()
})

test('the old "del" says the new line', async () => {
  const files = { 'app/actions/a.ts': action, 'config/routes.ts': "import { routes } from '@tsugo/core'\n\nexport default routes(({ del }) => del('/orders/:id', 'a'))\n" }

  await expect(start(files)).rejects.toThrow(`"del" is now "destroy". Write: destroy('/orders/:id', 'a')`)
})
