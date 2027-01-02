import type { Context } from '@tsugo/core'
import type { Secret } from '@tsugo/core/config/define'

import { options } from '@tsugo/plugins/openid-connect/options'
import type { OIDCProvider } from '@tsugo/plugins/openid-connect/types'

/** What the browser keeps between the start of a sign-in and its end, in a cookie that only the app can read. */
export type Started = {
  state: string
  nonce: string
  verifier: string
  returnTo: string
  issuer: string
  clientId: string
  provider?: string
}

/** A provider with all its values. */
export type Chosen = Required<Omit<OIDCProvider, 'clientSecret'>> & { clientSecret?: string; isChosen: boolean }

const NAME = /^[\w.-]{1,64}$/

/** The provider that a hook gave to a request. */
const given = new WeakMap<Request, OIDCProvider>()

/**
 * Gives the provider of this request, in place of the one in tsugo.config.ts. Call it in a "before" hook that runs for the routes of
 * the plugin and for each page that reads the person: app/hooks/index.ts.
 *
 * @example
 * async function byTenant(ctx: Context) {
 *   const tenant = await findTenant(ctx.db, ctx.request.headers.get('host'))
 *
 *   if (!tenant) return notFound()
 *
 *   setOIDCProvider(ctx, { issuer: tenant.issuer, clientId: tenant.clientId, clientSecret: tenant.clientSecret })
 * }
 *
 * export const before = [{ action: byTenant }]
 */
export function setOIDCProvider({ request }: Pick<Context, 'request'>, provider: OIDCProvider): void {
  for (const name of ['issuer', 'clientId'] as const) {
    if (typeof provider[name] !== 'string' || !provider[name]) throw new Error(`setOIDCProvider() needs "${name}"`)
  }

  if (provider.scopes && !provider.scopes.includes('openid')) throw new Error('setOIDCProvider(): "scopes" must have "openid"')

  given.set(request, provider)
}

export const givenTo = (request: Request) => given.get(request)

/**
 * The name in /auth/sign_in?provider=staff. It stays the same until the sign-out, also at the callback, so a hook can choose by it.
 * It comes from the address, so compare it with the names that you know.
 */
export function oidcProviderName({ query, cookies, session, route }: Pick<Context, 'query' | 'cookies' | 'session' | 'route'>): string | undefined {
  if (route === `${options.path}/sign_in`) return nameIn(query)

  if (route === `${options.path}/callback`) return startedOf({ query, cookies })?.provider

  return session.get('oidc')?.provider
}

export function nameIn(query: URLSearchParams): string | undefined {
  const name = query.get('provider')

  return name && NAME.test(name) ? name : undefined
}

/** Each sign-in has its own cookie, so two tabs can sign in at the same time. */
export const cookieOf = (state: string) => `oidc_${state.slice(0, 16)}`

export function startedOf({ query, cookies }: Pick<Context, 'query' | 'cookies'>): Started | undefined {
  const state = query.get('state')

  if (!state || !/^[\w-]{16,}$/.test(state)) return undefined

  const started = cookies.encrypted.get<Started>(cookieOf(state))

  return started?.state === state ? started : undefined
}

/** The provider of a hook, or the one of the config. */
export function chosenFor({ request, url }: Pick<Context, 'request' | 'url'>): Chosen {
  const { scopes, params } = options
  const own = given.get(request)

  if (own) return { scopes, params, ...own, url: own.url ? new URL(own.url).origin : url, isChosen: true }

  const { issuer, clientId, clientSecret } = configured()

  if (!issuer || !clientId) throw new Error(`oidc() has no provider for ${new URL(request.url).pathname}. With "runtime", a "before" hook must call setOIDCProvider(ctx, { issuer, clientId, clientSecret }). Put it in app/hooks/index.ts, and it runs for all the addresses.`)

  return { issuer, clientId, clientSecret, scopes, params, url, isChosen: false }
}

/** With "runtime", the variables can be without a value. */
export function configured() {
  const { issuer, clientId, clientSecret } = options

  return { issuer: valueOf(issuer), clientId: valueOf(clientId), clientSecret: clientSecret ? valueOf(clientSecret) : undefined }
}

const valueOf = (value: string | Secret) => (typeof value === 'string' ? value : process.env[value.env])

/** One issuer can have a "/" at the end in one place and not in the other. */
export const isSameIssuer = (a: string, b: string) => a.replace(/\/$/, '') === b.replace(/\/$/, '')
