import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test'

import { Session } from '@tsugo/core/runtime/session'
import { signedIn } from '@tsugo/plugins/openid-connect'

import { type Answer, makeApp, removeApps, serve, SITE, titleOf } from '@test/app'
import { ANA, startProvider } from '@test/provider'

afterAll(removeApps)

/** An error 500 writes in the log. */
async function quiet<T>(run: () => Promise<T>): Promise<{ result: T; log: string }> {
  const spies = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(console, 'warn').mockImplementation(() => {}), spyOn(console, 'log').mockImplementation(() => {})]
  const result = await run()
  const log = spies.flatMap(({ mock }) => mock.calls.flat()).map(item => Bun.inspect(item)).join('\n')

  for (const spy of spies) spy.mockRestore()

  return { result, log }
}

describe.each([['the bundle', false], ['the source', true]] as const)('with %s', (_, isSource) => {
  const provider = startProvider()

  let app: Awaited<ReturnType<typeof serve>>

  beforeAll(async () => {
    app = await serve(await makeApp(), { OIDC_ISSUER: provider.issuer, OIDC_CLIENT_ID: 'shop', OIDC_CLIENT_SECRET: 'secret' }, isSource)
  })

  afterEach(() => {
    for (const name of Object.keys(provider.mistakes)) delete provider.mistakes[name as keyof typeof provider.mistakes]
  })

  afterAll(async () => {
    await app.stop()
    provider.stop()
  })

  type Browser = ReturnType<typeof app.browser>

  async function enter({ open }: Browser, from = '/auth/sign_in'): Promise<Answer> {
    const { to } = await open(from)

    return open(provider.accept(to!), { 'sec-fetch-site': 'cross-site' })
  }

  test('a person signs in, comes back to the page that they wanted, and signs out', async () => {
    const browser = app.browser()
    const { open, jar } = browser
    const closed = await open('/account?tab=2')

    expect([closed.status, closed.to]).toEqual([303, '/auth/sign_in?return_to=%2Faccount%3Ftab%3D2'])

    const sent = await open(closed.to!)
    const { searchParams } = new URL(sent.to!)

    expect(Object.fromEntries(searchParams)).toMatchObject({ client_id: 'shop', redirect_uri: `${SITE}/auth/callback`, response_type: 'code', scope: 'openid email profile', code_challenge_method: 'S256' })
    expect(sent.headers.get('set-cookie')).toMatch(/^oidc_[\w-]{16}=.*Max-Age=600; Path=\/auth; HttpOnly; SameSite=Lax$/)

    const back = await open(provider.accept(sent.to!), { 'sec-fetch-site': 'cross-site' })

    expect([back.status, back.to]).toEqual([302, '/account?tab=2'])
    expect([...jar.keys()]).toEqual(['session'])
    expect(titleOf(await open('/account'))).toBe('Ana')

    const { html, headers } = await open('/auth/user')

    expect(JSON.parse(html)).toEqual({ user: { id: 'u1', email: ANA.email, email_verified: true, name: 'Ana', picture: ANA.picture } })
    expect(headers.get('cache-control')).toBe('private, no-store')

    expect((await open('/auth/sign_out', { 'method': 'POST', 'sec-fetch-site': 'cross-site' })).status).toBe(403)

    const out = await open('/auth/sign_out', { method: 'POST' })

    expect([out.status, out.to, jar.size]).toEqual([303, '/', 0])
    expect(JSON.parse((await open('/auth/user')).html)).toEqual({ user: null })
  })

  test('a program gets 401, and a form goes back to its page after the sign-in', async () => {
    const { open } = app.browser()

    expect((await open('/account', { accept: 'application/json' })).status).toBe(401)

    const request = new Request(`${SITE}/orders`, { method: 'POST', headers: { accept: 'text/html', host: 'shop.test', referer: `${SITE}/cart?a=1` } })
    const answer = signedIn({ request, session: new Session(), fullUrl: `${SITE}/orders` } as never) as Response

    expect([answer.status, answer.headers.get('location')]).toEqual([303, '/auth/sign_in?return_to=%2Fcart%3Fa%3D1'])
  })

  test('two tabs can sign in at the same time', async () => {
    const { open } = app.browser()
    const [one, two] = [await open('/auth/sign_in?return_to=/one'), await open('/auth/sign_in?return_to=/two')]

    expect((await open(provider.accept(one.to!))).to).toBe('/one')
    expect((await open(provider.accept(two.to!))).to).toBe('/two')
  })

  test.each(['https://evil.com', '//evil.com', '/\\evil.com', '/%09/evil.com/..//evil.com', 'javascript:alert(1)', `/${'a'.repeat(2000)}`])('a link cannot choose another site: %s', async page => {
    const { to } = await enter(app.browser(), `/auth/sign_in?${new URLSearchParams({ return_to: page })}`)

    expect(new URL(to!, SITE).origin).toBe(SITE)
    expect(to).not.toMatch(/^\/[/\\]/)
  })

  test('a callback without its start, or of another browser, signs nobody in', async () => {
    const first = app.browser()
    const address = provider.accept((await first.open('/auth/sign_in')).to!)
    const other = app.browser()
    const answer = await other.open(address)

    expect(answer.to).toBe('/')
    expect(titleOf(await other.open('/'))).toBe('Home: The sign-in expired. Try again.')
    expect(JSON.parse((await other.open('/auth/user')).html)).toEqual({ user: null })

    // The same address works one time. After that, the person is in, and sees no error.
    expect((await first.open(address)).to).toBe('/')
    expect((await first.open(address)).to).toBe('/')
    expect(titleOf(await first.open('/'))).toBe('Home')
  })

  test('the person can say no, and the page shows why', async () => {
    const { open } = app.browser()
    const state = new URL((await open('/auth/sign_in')).to!).searchParams.get('state')!

    await open(`/auth/callback?error=access_denied&state=${state}`)

    expect(titleOf(await open('/'))).toBe('Home: The sign-in was not accepted.')

    const next = new URL((await open('/auth/sign_in')).to!).searchParams.get('state')!

    await open(`/auth/callback?error=login_required&state=${next}`)

    expect(titleOf(await open('/'))).toBe('Home: The sign-in did not finish. Try again.')

    provider.mistakes.tokenError = 'invalid_grant'

    await enter({ open, jar: new Map() })

    expect(titleOf(await open('/'))).toBe('Home: The sign-in expired. Try again.')
  })

  test.each([
    ['another key', { hasWrongKey: true }],
    ['another nonce', { claims: { ...ANA, nonce: 'other' } }],
    ['another app', { claims: { ...ANA, aud: 'other' } }],
    ['another issuer', { claims: { ...ANA, iss: 'https://evil.com' } }],
    ['an old token', { claims: { ...ANA, exp: 1000 } }],
    ['a wrong secret', { tokenError: 'invalid_client' }],
  ])('the app refuses %s, and the log has the reason', async (_, mistakes) => {
    Object.assign(provider.mistakes, mistakes)

    const browser = app.browser()
    const { result, log } = await quiet(() => enter(browser))

    expect(result.status).toBe(500)
    expect(log).toContain(`OpenID Connect: ${provider.issuer} refused the sign-in`)
    expect(JSON.parse((await browser.open('/auth/user')).html)).toEqual({ user: null })
  })
})
