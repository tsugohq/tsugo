import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { connectClowk } from '@tsugo/clowk'
import { createServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'

import { KEY, startClowk } from '@test/fake_clowk'

const root = join(import.meta.dir, 'fixture')
const page = { accept: 'text/html' }

let clowk: Awaited<ReturnType<typeof startClowk>>
let app: Awaited<ReturnType<typeof createServer>>
let warnings: ReturnType<typeof spyOn>[]

async function startApp(api = clowk.api, key = KEY) {
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)

  return createServer({ modules, manifest, assets, config }, join(root, 'public'), {
    SESSION_SECRET: 'a-secret-of-32-characters-or-more!',
    CLOWK_PUBLISHABLE_KEY: key,
    CLOWK_API: api,
  })
}

beforeAll(async () => {
  warnings = [spyOn(console, 'warn').mockImplementation(() => {}), spyOn(console, 'error').mockImplementation(() => {})]
  clowk = await startClowk()
  app = await startApp()
})

beforeEach(() => {
  Object.assign(clowk.state, { calls: [], refused: false, down: false, life: 3600 })
})

afterAll(async () => {
  for (const warning of warnings) warning.mockRestore()

  await app.stop()
  await clowk.stop()
})

/** Keeps the cookie, as a browser does. */
function browser() {
  let cookie = ''

  const ask = async (path: string, init: RequestInit = {}) => {
    const response = await app.fetch(new Request(`https://app.test${path}`, { ...init, headers: { ...page, cookie, ...init.headers } }))
    const [next] = response.headers.getSetCookie()

    if (next) cookie = next.split(';')[0]!

    return response
  }

  /** Goes to Clowk and comes back with a token. */
  const signIn = async (returnTo = '', token?: string, state?: string) => {
    const start = await ask(`/clowk/sign-in${returnTo && `?return_to=${encodeURIComponent(returnTo)}`}`)
    const callback = new URL(new URL(start.headers.get('location')!).searchParams.get('redirect_uri')!)

    callback.searchParams.set('token', token ?? (await clowk.token()))

    if (state !== undefined) callback.searchParams.set('state', state)

    return ask(callback.pathname + callback.search)
  }

  return { ask, signIn }
}

const text = async (response: Response | Promise<Response>) => (await response).text()
const placeOf = (response: Response) => response.headers.get('location')

test('a visitor goes to Clowk, and comes back to the page that they wanted', async () => {
  const { ask, signIn } = browser()
  const closed = await ask('/notes?tag=a')

  expect(placeOf(closed)).toBe('/clowk/sign-in?return_to=%2Fnotes%3Ftag%3Da')

  const start = new URL(placeOf(await ask(placeOf(closed)!))!)

  expect(start.origin + start.pathname).toBe(`${clowk.api}/sign-in`)
  expect(start.searchParams.get('redirect_uri')).toStartWith('https://app.test/clowk/oauth/callback?state=')
  expect(placeOf(await signIn('/notes?tag=a'))).toBe('/notes?tag=a')
  expect(await text(ask('/notes'))).toContain('Notes of ana@example.com')
  expect(await text(ask('/'))).toContain('Hello Ana')
  expect(placeOf(await browser().ask('/clowk/sign-up'))).toContain('/sign-up?redirect_uri=')
})

test('an API call without a session gets 401, and with a token it works', async () => {
  const post = (authorization?: string) => browser().ask('/notes', { method: 'POST', headers: { accept: 'application/json', ...(authorization ? { authorization } : {}) } })

  expect((await post()).status).toBe(401)
  expect((await post('Bearer x.y.z')).status).toBe(401)
  expect(await (await post(`Bearer ${await clowk.token()}`)).json()).toEqual({ id: 'user_1', email: 'ana@example.com' })
})

test('a sign-in page after a POST does not try to come back to it', async () => {
  expect(placeOf(await browser().ask('/notes', { method: 'POST' }))).toBe('/clowk/sign-in')
})

const wrongTokens: Array<[string, Parameters<typeof clowk.token>[0]]> = [
  ['of another app', { audience: 'pk_other_app' }],
  ['of another issuer', { issuer: 'evil' }],
  ['with another key', { forged: true }],
  ['that is old', { life: -10 }],
]

test.each(wrongTokens)('refuses a token %s', async (_, options) => {
  const { ask, signIn } = browser()

  expect(placeOf(await signIn('/notes', await clowk.token(options)))).toBe('/')
  expect(await text(ask('/'))).toContain('The sign-in did not work')
  expect((await ask('/notes')).status).toBe(303)
})

test('refuses a token without a signature, and one signed with the public key as a secret', async () => {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const claims = encode({ sub: 'user_1', iss: 'clowk', aud: KEY, exp: Date.now() })

  for (const alg of ['none', 'HS256']) {
    expect(placeOf(await browser().signIn('/notes', `${encode({ alg, kid: 'one' })}.${claims}.${alg === 'none' ? '' : 'AAAA'}`))).toBe('/')
  }
})

test('refuses a callback that this browser did not start', async () => {
  expect(placeOf(await browser().signIn('/notes', undefined, 'another-state'))).toBe('/')
  expect(placeOf(await browser().signIn('/notes', undefined, ''))).toBe('/')
  expect(placeOf(await browser().ask(`/clowk/oauth/callback?token=${await clowk.token()}`))).toBe('/')
})

test('one callback works one time', async () => {
  const { ask } = browser()
  const start = await ask('/clowk/sign-in')
  const { pathname, search } = new URL(new URL(placeOf(start)!).searchParams.get('redirect_uri')!)
  const callback = `${pathname}${search}&token=${await clowk.token()}`

  expect(placeOf(await ask(callback))).toBe('/notes')
  expect(placeOf(await ask(callback))).toBe('/')
})

test.each(['https://evil.com/', '//evil.com', '/\\evil.com', '/.//evil.com', 'javascript:alert(1)', 'http://app.test/notes'])('does not go to %s after the sign-in', async address => {
  expect(placeOf(await browser().signIn(address))).toBe('/notes')
})

test('asks Clowk again when the access token ends, one time for many requests', async () => {
  const { ask, signIn } = browser()

  clowk.state.life = 30

  await signIn()

  clowk.state.life = 3600
  clowk.state.calls = []

  const pages = await Promise.all([ask('/notes'), ask('/notes'), ask('/')])

  expect(pages.map(({ status }) => status)).toEqual([200, 200, 200])
  expect(clowk.state.calls).toEqual(['/sessions/refresh'])
  expect((await ask('/notes')).status).toBe(200)
  expect(clowk.state.calls).toEqual(['/sessions/refresh'])
})

test('when Clowk ended the session, the app ends it too', async () => {
  const { ask, signIn } = browser()

  clowk.state.life = 30

  await signIn()

  clowk.state.refused = true

  expect((await ask('/notes')).status).toBe(303)

  clowk.state.refused = false

  expect((await ask('/notes')).status).toBe(303)
})

test('when Clowk does not answer, the user is not signed out', async () => {
  const { ask, signIn } = browser()

  clowk.state.life = 30

  await signIn()

  clowk.state.down = true

  expect((await ask('/notes')).status).toBe(503)
  expect(await text(ask('/'))).toContain('Hello visitor')

  clowk.state.down = false

  expect((await ask('/notes')).status).toBe(200)
})

test('without the exchange, the first token is the session until it ends', async () => {
  const { ask, signIn } = browser()

  clowk.state.refused = true
  clowk.state.life = 61

  await signIn()

  expect((await ask('/notes')).status).toBe(200)

  await Bun.sleep(1100)

  expect((await ask('/notes')).status).toBe(303)
})

test('sign-out ends the session here and in Clowk', async () => {
  const { ask, signIn } = browser()

  await signIn()

  clowk.state.calls = []

  expect(placeOf(await ask('/clowk/sign-out', { method: 'POST' }))).toBe('/')
  expect(clowk.state.calls).toEqual(['/sessions/revoke'])
  expect((await ask('/notes')).status).toBe(303)
  expect((await ask('/clowk/sign-out')).status).toBe(405)

  await signIn()

  clowk.state.down = true

  expect(placeOf(await ask('/clowk/sign-out', { method: 'POST' }))).toBe('/')
  expect((await ask('/notes')).status).toBe(303)
})

test('a wrong key stops the server, and a Clowk that does not answer does not', async () => {
  await expect(startApp(clowk.api, 'pk_wrong')).rejects.toThrow('app/deps/clowk.ts did not start: Clowk does not know this publishable key')

  clowk.state.down = true

  const late = await connectClowk({ publishableKey: KEY, api: clowk.api })

  await expect(late.instance()).rejects.toThrow('Clowk answered 503')

  clowk.state.down = false

  expect(await late.instance()).toBe(clowk.api)
  expect((await late.verify(await clowk.token()))?.user).toEqual({ id: 'user_1', email: 'ana@example.com', emailVerified: true, name: 'Ana', avatarUrl: null })

  const nowhere = await connectClowk({ publishableKey: KEY, api: 'http://localhost:1' })

  await expect(nowhere.verify('x')).rejects.toThrow('Clowk does not answer')
})

test.each([
  [{ url: 'https://a.test/' }, 'https://a.test'],
  [{ data: { host: 'b.test' } }, 'https://b.test'],
  [{ subdomain: 'c' }, 'https://c.clowk.dev'],
])('reads the address in %j', async (body, address) => {
  using server = Bun.serve({ port: 0, fetch: () => Response.json(body) })

  expect(await (await connectClowk({ publishableKey: KEY, api: String(server.url) })).instance()).toBe(address)
})

test('stops when the answer has no address, or when the keys do not arrive', async () => {
  using empty = Bun.serve({ port: 0, fetch: () => Response.json({}) })
  using broken = Bun.serve({ port: 0, fetch: request => (request.url.includes('jwks') ? new Response('no', { status: 500 }) : Response.json({ url: String(broken.url) })) })

  await expect(connectClowk({ publishableKey: KEY, api: String(empty.url) })).rejects.toThrow('did not send the address')

  const { verify } = await connectClowk({ publishableKey: KEY, api: String(broken.url) })

  await expect(verify(await clowk.token())).rejects.toThrow('The keys of Clowk did not arrive')
})

test('the types of the pieces are correct in an app', () => checkTypes(root), 20000)
