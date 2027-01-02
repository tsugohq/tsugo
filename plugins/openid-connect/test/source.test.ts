import { afterAll, expect, spyOn, test } from 'bun:test'

import { createCookies } from '@tsugo/core/runtime/cookies'
import { Session } from '@tsugo/core/runtime/session'
import { currentUser, finishSignIn, oidcProviderName, setOIDCProvider, signIn, signOut } from '@tsugo/plugins/openid-connect'
import { ID_TOKEN } from '@tsugo/plugins/openid-connect/finish'
import { options } from '@tsugo/plugins/openid-connect/options'

import { startProvider } from '@test/provider'

const provider = startProvider('secret', { hasEnd: true, claims: { sub: 'u1' }, info: { sub: 'u1', name: 'Ana' } })
const cookiesOf = createCookies({ now: 'a-secret-of-32-characters-or-more!' }, { secure: false })

afterAll(() => {
  options.endSession = false
  provider.stop()
})

/** The context of a request that a hook already saw. The options are the ones of the source, so the test can change them. */
function contextFor(address: string, route: string, session = new Session(), cookies = cookiesOf()) {
  const request = new Request(address)
  const ctx = { request, route, session, cookies, query: new URL(address).searchParams, url: 'http://main.test', response: { headers: new Headers() } }

  setOIDCProvider(ctx as never, { issuer: provider.issuer, clientId: 'shop', clientSecret: 'secret', url: 'http://a.test/' })

  return ctx as never as Parameters<typeof finishSignIn>[0]
}

test('the provider of a hook is the same at the start, at the callback and at the sign-out', async () => {
  options.endSession = true

  const first = contextFor('http://a.test/auth/sign_in?provider=staff&return_to=/orders', '/auth/sign_in')
  const sent = await signIn(first)
  const address = provider.accept(sent.headers.get('location')!)

  expect(oidcProviderName(first)).toBe('staff')
  expect(address).toStartWith('http://a.test/auth/callback?')

  const second = contextFor(address, '/auth/callback', first.session, first.cookies as never)

  expect(oidcProviderName(second)).toBe('staff')
  expect(await finishSignIn(second)).toMatchObject({ user: { id: 'u1', name: 'Ana' }, returnTo: '/orders', provider: 'staff', tokens: { access_token: 'access' } })

  const third = contextFor('http://a.test/auth/sign_out', '/auth/sign_out', first.session, first.cookies as never)

  expect(oidcProviderName(third)).toBe('staff')
  expect(currentUser(third)?.name).toBe('Ana')
  expect(third.cookies.encrypted.get(ID_TOKEN)).toStartWith('ey')

  const { searchParams } = new URL((await signOut(third)).headers.get('location')!)

  expect(searchParams.get('post_logout_redirect_uri')).toBe('http://a.test/')
  expect(currentUser(third)).toBeNull()
})

test('a hook that gives another provider at the callback is a mistake of the app', async () => {
  const first = contextFor('http://a.test/auth/sign_in', '/auth/sign_in')
  const second = contextFor(provider.accept((await signIn(first)).headers.get('location')!), '/auth/callback', first.session, first.cookies as never)

  setOIDCProvider(second, { issuer: provider.issuer, clientId: 'other' })

  await expect(finishSignIn(second)).rejects.toThrow('oidcProviderName(ctx)')
})

test('the sign-out works when the provider does not answer', async () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  const ctx = contextFor('http://a.test/auth/sign_out', '/auth/sign_out')

  ctx.session.set('oidc', { user: { id: 'u1', email: null, email_verified: false, name: null, picture: null }, issuer: 'http://127.0.0.1:1', clientId: 'x' })
  setOIDCProvider(ctx, { issuer: 'http://127.0.0.1:1', clientId: 'x' })

  expect((await signOut(ctx)).headers.get('location')).toBe('/')
  expect(warn).toHaveBeenCalledTimes(1)

  warn.mockRestore()
})
