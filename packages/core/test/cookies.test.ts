import { afterAll, describe, expect, test } from 'bun:test'

import { createServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'
import { createCookies } from '@tsugo/core/runtime/cookies'

import { buildStatic, makeApp, removeApps, routesFile, SECRET, SERVER } from '@test/app'

afterAll(removeApps)

const open = createCookies({ now: SECRET }, { secure: true, host: 'www.example.com' })

const requestWith = (cookie: string) => new Request('https://example.com', { headers: { cookie } })
const written = (jar: ReturnType<typeof open>) => jar.save(new Response()).headers.getSetCookie()

/** What the browser sends in the next request. */
const sentBack = (jar: ReturnType<typeof open>) => open(requestWith(written(jar).map(line => line.split(';')[0]).join('; ')))

describe('one cookie', () => {
  test('has safe options, and the app can change each one', () => {
    const jar = open()

    jar.set('theme', 'dark')
    jar.set('lang', 'pt', { httpOnly: false, secure: false, sameSite: 'strict', path: '/docs', domain: 'all', maxAge: 60.7, expires: new Date(0) })
    jar.set('other', 'a', { sameSite: 'none', domain: 'a.example.com' })

    expect(written(jar)).toEqual([
      'theme=dark; Path=/; HttpOnly; Secure; SameSite=Lax',
      'lang=pt; Max-Age=60; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Domain=example.com; Path=/docs; SameSite=Strict',
      'other=a; Domain=a.example.com; Path=/; HttpOnly; Secure; SameSite=None',
    ])
  })

  test('keeps any text, and "get" gives the new value at once', () => {
    const jar = open(requestWith('theme=light; bad=100%; a=b=c; theme=second'))

    expect([jar.get('theme'), jar.get('bad'), jar.get('a'), jar.get('nothing')]).toEqual(['light', '100%', 'b=c', undefined])

    jar.set('theme', 'olá; "x"\n')

    expect(jar.get('theme')).toBe('olá; "x"\n')
    expect(sentBack(jar).get('theme')).toBe('olá; "x"\n')
  })

  test('the last change of the same place wins, and "delete" removes it', () => {
    const jar = open(requestWith('theme=light'))

    jar.set('theme', 'dark')
    jar.delete('theme')
    jar.delete('theme', { path: '/docs' })

    expect(jar.get('theme')).toBeUndefined()
    expect(written(jar)).toEqual(['theme=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax', 'theme=; Max-Age=0; Path=/docs; HttpOnly; Secure; SameSite=Lax'])
  })

  test('"all" gives no domain where a browser would refuse it', () => {
    for (const host of ['localhost', '127.0.0.1']) {
      const jar = createCookies({ now: SECRET }, { secure: false, host })()

      jar.set('a', 'b', { domain: 'all' })

      expect(written(jar)).toEqual(['a=b; Path=/; HttpOnly; SameSite=Lax'])
    }
  })
})

describe('signed and encrypted', () => {
  test('keep any value, and only "encrypted" hides it', () => {
    const jar = open()

    jar.signed.set('cart', { items: [1, 2] })
    jar.encrypted.set('secret', { items: [3] })

    const [cart, secret] = written(jar)

    expect(Buffer.from(cart!.slice(5).split('.')[0]!, 'base64url').toString()).toContain('"items":[1,2]')
    expect(Buffer.from(secret!.slice(7).split(';')[0]!, 'base64url').toString()).not.toContain('items')

    for (const each of [jar, sentBack(jar)]) {
      expect(each.signed.get<{ items: number[] }>('cart')?.items).toEqual([1, 2])
      expect(each.encrypted.get('secret')).toEqual({ items: [3] })
    }
  })

  test.each(['signed', 'encrypted'] as const)('a changed value reads as nothing: %s', kind => {
    const jar = open()

    jar[kind].set('user', 'ana')

    const text = written(jar)[0]!.slice(5).split(';')[0]!
    const changed = (text[0] === 'A' ? 'B' : 'A') + text.slice(1)
    const other = createCookies({ now: `${SECRET}2` }, { secure: true })
    const read = (cookie: string, from = open) => from(requestWith(cookie))[kind].get('user')

    expect(read(`user=${text}`)).toBe('ana')
    expect([read(`user=${changed}`), read('user='), read('user=ana'), read('user=.'), read(`user=${text}`, other)]).toEqual([undefined, undefined, undefined, undefined, undefined])

    // The value of one cookie is not good for another name, or for the other kind.
    expect(open(requestWith(`admin=${text}`))[kind].get('admin')).toBeUndefined()
    expect(open(requestWith(`user=${text}`))[kind === 'signed' ? 'encrypted' : 'signed'].get('user')).toBeUndefined()
  })

  test.each(['signed', 'encrypted'] as const)('during a change of the key, the old one still reads: %s', kind => {
    const NEW = `${SECRET}2`
    const before = open()

    before[kind].set('user', 'ana')

    const [old] = written(before)[0]!.split(';') as [string]
    const during = createCookies({ now: NEW, old: SECRET }, { secure: true })
    const jar = during(requestWith(old))

    expect(jar[kind].get('user')).toBe('ana')

    // What it writes needs only the new key.
    jar[kind].set('user', 'bia')

    const [next] = written(jar)[0]!.split(';') as [string]
    const after = createCookies({ now: NEW }, { secure: true })

    expect([after(requestWith(next))[kind].get('user'), after(requestWith(old))[kind].get('user')]).toEqual(['bia', undefined])
  })

  test('an old value reads as nothing, also if somebody kept it', async () => {
    const jar = open()

    jar.signed.set('a', 1, { maxAge: 0.02 })
    jar.signed.set('b', 1, { expires: new Date(Date.now() - 1000) })
    jar.signed.set('c', 1, { maxAge: 60 })

    const next = sentBack(jar)

    await Bun.sleep(30)

    expect(['a', 'b', 'c'].map(name => next.signed.get(name))).toEqual([undefined, undefined, 1])
  })

  test('"permanent" is for 400 days, in each kind', () => {
    const jar = open()

    jar.permanent.set('a', 'b')
    jar.permanent.signed.set('c', 1)
    jar.permanent.encrypted.set('d', 2, { path: '/x' })

    expect(written(jar).every(line => line.includes('Max-Age=34560000;'))).toBe(true)
    expect([sentBack(jar).get('a'), sentBack(jar).signed.get('c'), sentBack(jar).encrypted.get('d')]).toEqual(['b', 1, 2])
  })
})

test('the session stays apart, and mistakes have a clear error', () => {
  const jar = open(requestWith('__Host-session=x; session=y; a=b'))

  expect(jar.all()).toEqual({ a: 'b' })
  expect(jar.get('session')).toBeUndefined()

  expect(() => jar.set('session', 'x')).toThrow('belongs to the session')
  expect(() => jar.set('a b', 'x')).toThrow('is not a name for a cookie')
  expect(() => jar.set('a', 1 as never)).toThrow('needs a text')
  expect(() => jar.set('a', 'x', { path: '/; Domain=evil.com' })).toThrow('not valid')
  expect(() => jar.set('a', 'x', { sameSite: 'none', secure: false })).toThrow('works only with "secure"')
  expect(() => jar.encrypted.set('a', 'x'.repeat(4000))).toThrow('a browser accepts 4096')
  expect(written(jar)).toEqual([])
})

test('actions, hooks and pages use them, next to the session', async () => {
  const root = await makeApp({
    'tsugo.config.ts': SERVER,
    'config/routes.ts': routesFile("post('/add', 'add')", "post('/stop', 'stop')"),
    'app/hooks/index.ts': 'export const before = [{ action: ({ cookies }) => cookies.set("seen", "yes") }]',
    'app/actions/add.ts': 'export default ({ cookies, session }) => { session.set("id", 1); cookies.encrypted.set("cart", [1]) }',
    'app/actions/stop.ts': 'export default () => Response.redirect("https://example.com/", 303)',
    'app/views/index.tsx': 'export const load = ({ cookies }) => ({ cart: cookies.encrypted.get("cart"), seen: cookies.get("seen") })\nexport default data => <p>{JSON.stringify(data).replaceAll(\'"\', "")}</p>',
  })

  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const server = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: SECRET })

  const added = await server.fetch(new Request('https://example.com/add', { method: 'POST' }))
  const cookies = added.headers.getSetCookie()

  expect(cookies.map(line => line.split('=')[0]).sort()).toEqual(['__Host-session', 'cart', 'seen'])

  const page = await server.fetch(new Request('https://example.com/', { headers: { cookie: cookies.map(line => line.split(';')[0]).join('; ') } }))

  expect(await page.text()).toContain('{cart:[1],seen:yes}')
  expect((await server.fetch(new Request('https://example.com/stop', { method: 'POST' }))).headers.getSetCookie()).toHaveLength(1)

  await server.stop()
})

test('a static site has no cookies', async () => {
  const root = await makeApp({ 'app/views/index.tsx': 'export const load = ({ cookies }) => { cookies.set("a", "b") }\nexport default () => null' })

  await expect(buildStatic(root)).rejects.toThrow('"cookies" needs a server')
})
