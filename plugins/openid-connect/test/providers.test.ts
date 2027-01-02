import { afterAll, expect, spyOn, test } from 'bun:test'

import { checkTypes } from '@tsugo/core/build/check'

import { type Answer, configWith, type Files, makeApp, removeApps, serve, SITE, titleOf } from '@test/app'
import { ANA, type Mistakes, startProvider } from '@test/provider'

const stops: Array<() => unknown> = []

afterAll(async () => {
  for (const stop of stops) await stop()

  removeApps()
})

function provide(secret: string | null = 'secret', mistakes: Mistakes = {}) {
  const provider = startProvider(secret, mistakes)

  stops.push(provider.stop)

  return provider
}

async function start(files: Files, env: Record<string, string> = {}) {
  const root = await makeApp(files)
  const app = await serve(root, env)

  stops.push(app.stop)

  return { ...app, root }
}

const envOf = ({ issuer }: { issuer: string }) => ({ OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'shop', OIDC_CLIENT_SECRET: 'secret' })

type Browser = { open: (to: string, options?: Record<string, string>) => Promise<Answer> }

const enter = async ({ open }: Browser, { accept }: ReturnType<typeof provide>, from = '/auth/sign_in') => open(provider(await open(from), accept))

const provider = ({ to }: Answer, accept: (address: string) => string) => accept(to!)

const userOf = async ({ open }: Browser, site = '') => JSON.parse((await open(`${site}/auth/user`)).html).user

test('the address "userinfo" gives what the token does not have, and the sign-in works without it', async () => {
  const main = provide('secret', { claims: { sub: 'u1' }, info: { sub: 'u1', email: 'ana@example.com', email_verified: 'true', given_name: 'Ana', family_name: 'Lima', picture: 'data:image/png;base64,AA' }, methods: ['client_secret_post'] })
  const { browser } = await start({}, envOf(main))
  const first = browser()

  await enter(first, main)

  expect(await userOf(first)).toEqual({ id: 'u1', email: 'ana@example.com', email_verified: true, name: 'Ana Lima', picture: null })

  main.mistakes.info = null

  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  const second = browser()

  await enter(second, main)

  expect(warn).toHaveBeenCalledTimes(1)
  warn.mockRestore()

  expect(await userOf(second)).toEqual({ id: 'u1', email: null, email_verified: false, name: null, picture: null })
})

test('the options choose the addresses, the scopes and a public client, and the sign-out goes to the provider', async () => {
  const main = provide(null, { hasEnd: true })
  const options = `{ issuer: '${main.issuer}', clientId: 'spa', clientSecret: false, path: '/conta', scopes: ['openid', 'email'], params: { prompt: 'select_account', state: 'x' }, afterSignIn: '/account', afterSignOut: '/bye', endSession: true }`
  const { browser } = await start({ 'tsugo.config.ts': configWith(options), 'app/hooks/account.ts': "import { signedIn } from '@tsugo/plugins/openid-connect'\n\nexport const before = [{ action: signedIn }]\n" })
  const { open, jar } = browser()
  const { to } = await open('/conta/sign_in')
  const { searchParams } = new URL(to!)

  expect(Object.fromEntries(searchParams)).toMatchObject({ client_id: 'spa', scope: 'openid email', prompt: 'select_account', redirect_uri: `${SITE}/conta/callback` })
  expect(searchParams.getAll('state')).not.toContain('x')
  expect((await open(main.accept(to!))).to).toBe('/account')
  expect([...jar.keys()].sort()).toEqual(['oidc_id_token', 'session'])

  const out = await open('/conta/sign_out', { method: 'POST' })
  const end = new URL(out.to!)

  expect([out.status, end.origin + end.pathname, jar.size]).toEqual([303, `${main.issuer}/logout`, 0])
  expect(end.searchParams.get('post_logout_redirect_uri')).toBe(`${SITE}/bye`)
  expect(end.searchParams.get('id_token_hint')).toMatch(/^ey/)

  // Nobody is in, so there is nothing to end.
  expect((await open('/conta/sign_out', { method: 'POST' })).to).toBe('/bye')
})

test('the app replaces the callback, and keeps its own values', async () => {
  const main = provide()

  const { browser, root } = await start({
    'app/session.d.ts': 'declare namespace Tsugo {\n  interface Session {\n    accountId: string\n  }\n}\n',
    'config/routes.ts': "import { routes } from '@tsugo/core'\n\nexport default routes(({ get }) => {\n  get('/auth/callback', 'auth/callback')\n})\n",
    'app/actions/auth.ts': `import { type Action, redirect } from '@tsugo/core'
import { finishSignIn, SignInError } from '@tsugo/plugins/openid-connect'

export async function callback(ctx: Action) {
  try {
    const { user, claims, tokens, returnTo } = await finishSignIn(ctx)

    ctx.session.set('accountId', \`\${user.id} \${claims.sub} \${tokens.access_token}\`)

    return redirect(returnTo)
  } catch (error) {
    if (error instanceof SignInError) return new Response(error.code, { status: 400 })

    throw error
  }
}
`,
    'app/actions/id.ts': "import type { Action } from '@tsugo/core'\n\nexport default ({ session }: Action) => ({ id: session.get('accountId'), name: session.get('oidc')?.user.name })\n",
  }, envOf(main))

  const one = browser()

  await enter(one, main)

  expect(JSON.parse((await one.open('/id')).html)).toEqual({ id: 'u1 u1 access', name: 'Ana' })
  expect((await one.open('/auth/callback?state=nothing-like-this-one')).html).toBe('expired')

  await checkTypes(root)
})

const TENANTS = (a: string, b: string, area = 'index'): Files => ({
  'tsugo.config.ts': configWith('{ runtime: true }'),

  [`app/hooks/${area}.ts`]: `import { type Context, notFound } from '@tsugo/core'
import { setOIDCProvider } from '@tsugo/plugins/openid-connect'

const TENANTS: Record<string, string> = { 'a.test': '${a}', 'b.test': '${b}' }

async function byTenant(ctx: Context) {
  const host = ctx.request.headers.get('host')!
  const issuer = TENANTS[host]

  if (!issuer) return notFound()

  setOIDCProvider(ctx, { issuer, clientId: 'shop', clientSecret: 'secret', url: \`http://\${host}\` })
}

export const before = [{ action: byTenant }]
`,
})

test('white label: a hook gives the provider of each customer, and a cookie of one does not open the other', async () => {
  const [a, b] = [provide(), provide('secret', { claims: { ...ANA, sub: 'u2', name: 'Bia' } })]
  const { browser, root } = await start(TENANTS(a.issuer, b.issuer))
  const one = browser()
  const { to } = await one.open('http://a.test/auth/sign_in?return_to=/account')

  expect(new URL(to!).searchParams.get('redirect_uri')).toBe('http://a.test/auth/callback')
  expect((await one.open(a.accept(to!))).to).toBe('/account')
  expect(titleOf(await one.open('http://a.test/account'))).toBe('Ana')
  expect((await userOf(one, 'http://a.test')).id).toBe('u1')

  const copy = browser(new Map(one.jar))

  expect(await userOf(copy, 'http://b.test')).toBeNull()
  expect((await copy.open('http://b.test/account')).status).toBe(303)
  expect((await one.open('http://c.test/auth/sign_in')).status).toBe(404)

  await checkTypes(root)
})

test('without the hook, a page says what is missing, and it does not show the person', async () => {
  const [a, b] = [provide(), provide()]
  const { browser } = await start(TENANTS(a.issuer, b.issuer, 'auth'))
  const one = browser()
  const { to } = await one.open('http://a.test/auth/sign_in')

  await one.open(a.accept(to!))

  const log = spyOn(console, 'error').mockImplementation(() => {})
  const answer = await one.open('http://a.test/account')
  const text = Bun.inspect(log.mock.calls)

  log.mockRestore()

  expect(answer.status).toBe(500)
  expect(text).toContain('Put the hook in app/hooks/index.ts')
})

test('a type of person has its own provider, and its name stays until the sign-out', async () => {
  const [staff, client] = [provide('secret', { claims: { ...ANA, name: 'Staff' } }), provide()]

  const { browser } = await start({
    'app/hooks/index.ts': `import type { Context } from '@tsugo/core'
import { oidcProviderName, setOIDCProvider } from '@tsugo/plugins/openid-connect'

function byType(ctx: Context) {
  if (oidcProviderName(ctx) === 'staff') setOIDCProvider(ctx, { issuer: '${staff.issuer}', clientId: 'panel', clientSecret: 'secret' })
}

export const before = [{ action: byType }]
`,
  }, envOf(client))

  const [one, two] = [browser(), browser()]

  await enter(one, staff, '/auth/sign_in?provider=staff&return_to=/account')
  await enter(two, client, '/auth/sign_in?provider=%3Cb%3E')

  expect(titleOf(await one.open('/account'))).toBe('Staff')
  expect(titleOf(await two.open('/account'))).toBe('Ana')
})

test('a wrong issuer is an error with its address, and the next person tries again', async () => {
  const main = provide()
  const { browser } = await start({ 'tsugo.config.ts': configWith("{ issuer: 'http://127.0.0.1:1', clientId: 'x', clientSecret: false }") })
  const log = spyOn(console, 'error').mockImplementation(() => {})

  expect((await browser().open('/auth/sign_in')).status).toBe(500)
  expect(Bun.inspect(log.mock.calls)).toContain('http://127.0.0.1:1 gave no correct answer')

  log.mockClear()

  const secure = await start({}, { ...envOf(main), APP_URL: 'https://shop.test' })

  expect((await secure.browser().open('https://shop.test/auth/sign_in')).status).toBe(500)
  expect(Bun.inspect(log.mock.calls)).toContain('needs https')

  log.mockRestore()
})
