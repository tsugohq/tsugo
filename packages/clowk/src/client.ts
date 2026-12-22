import { createRemoteJWKSet, errors, type JWTPayload, jwtVerify } from 'jose'

const API = 'https://api.clowk.dev/api/v1'
const TIMEOUT = 10_000

/** A page and its islands can use the same refresh token at the same time, but each token works once. */
const SHARED_FOR = 30_000

export type ClowkUser = {
  id: string
  email: string | null
  emailVerified: boolean
  name: string | null
  avatarUrl: string | null
}

/** What the cookie of the app keeps. The access token is not here, because it is long. */
export type ClowkSession = { user: ClowkUser; refresh?: string; expires: number }

export type ClowkFlow = { state: string; returnTo: string }

export type ClowkOptions = {
  /** The value of CLOWK_PUBLISHABLE_KEY. There is no secret key. */
  publishableKey: string

  /** The page after the sign-in, if the user did not come from a page. */
  afterSignIn?: string

  /** The page after the sign-out. */
  afterSignOut?: string

  /** Only for tests, or for another server of Clowk. */
  api?: string
}

/** Clowk did not answer. This is not the same as an answer that says no. */
export class ClowkUnavailable extends Error {
  override name = 'ClowkUnavailable'
}

export type Clowk = {
  afterSignIn: string
  afterSignOut: string

  /** The address of the instance, for example https://my-app.clowk.dev. */
  instance: () => Promise<string>

  /** Gives null if the token is not valid for this app. */
  verify: (token: string) => Promise<ClowkSession | null>

  /** Changes the token of the callback for a session that can continue. */
  exchange: (token: string) => Promise<ClowkSession | null>

  /** Gives null if Clowk ended the session. */
  refresh: (refreshToken: string) => Promise<ClowkSession | null>

  revoke: (refreshToken: string) => Promise<void>
}

/** Starts the connection. A wrong key stops the server, but a Clowk that does not answer does not. */
export async function connectClowk({ publishableKey, afterSignIn = '/', afterSignOut = '/', api = API }: ClowkOptions): Promise<Clowk> {
  const shared = new Map<string, Promise<ClowkSession | null>>()

  let found: Promise<{ url: string; keys: ReturnType<typeof createRemoteJWKSet> }> | undefined

  async function find() {
    const response = await ask(`${api}/instances/search?query=${encodeURIComponent(`publishable_key:${publishableKey}`)}`)

    if (!response.ok) throw new Error(`Clowk does not know this publishable key (${response.status})`)

    const url = addressOf(await response.json())

    return { url, keys: createRemoteJWKSet(new URL('/.well-known/jwks.json', url), { timeoutDuration: TIMEOUT }) }
  }

  /** One lookup for all requests. A lookup that failed does not stay. */
  function instance() {
    found ??= find().catch(error => {
      found = undefined

      throw error
    })

    return found
  }

  async function ask(url: string, body?: object): Promise<Response> {
    const init: RequestInit = {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'x-clowk-publishable-key': publishableKey },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT),
    }

    const response = await fetch(url, init).catch(cause => {
      throw new ClowkUnavailable('Clowk does not answer', { cause })
    })

    if (response.status >= 500 || response.status === 429) throw new ClowkUnavailable(`Clowk answered ${response.status}`)

    return response
  }

  async function verify(token: string): Promise<ClowkSession | null> {
    const { keys } = await instance()

    try {
      const { payload } = await jwtVerify(token, keys, { algorithms: ['RS256'], issuer: 'clowk', audience: publishableKey, requiredClaims: ['sub', 'exp'] })

      return { user: userOf(payload), expires: payload.exp! * 1000 }
    } catch (cause) {
      if (isRefusal(cause)) return null

      throw new ClowkUnavailable('The keys of Clowk did not arrive', { cause })
    }
  }

  /** Asks for a pair of tokens, and checks the new access token too. */
  async function pair(path: string, body: object): Promise<ClowkSession | null> {
    const response = await ask(`${api}/sessions/${path}`, body)

    if (!response.ok) return null

    const answer = (await response.json()) as { access_token: string; refresh_token?: string }
    const session = await verify(answer.access_token)

    return session && { ...session, refresh: answer.refresh_token }
  }

  function refresh(refreshToken: string) {
    const known = shared.get(refreshToken)

    if (known) return known

    const result = pair('refresh', { refresh_token: refreshToken })
    const forget = () => shared.delete(refreshToken)

    shared.set(refreshToken, result)

    // Without an answer, the next request can try again.
    result.then(() => setTimeout(forget, SHARED_FOR).unref(), forget)

    return result
  }

  await instance().catch(error => {
    if (!(error instanceof ClowkUnavailable)) throw error

    console.warn(`${error.message}. The next sign-in tries again.`)
  })

  return {
    afterSignIn,
    afterSignOut,
    instance: async () => (await instance()).url,
    verify,
    exchange: token => pair('exchange', { token }),
    refresh,

    async revoke(refreshToken) {
      await ask(`${api}/sessions/revoke`, { refresh_token: refreshToken })
    },
  }
}

/** The token is wrong, and not the network. */
function isRefusal(error: unknown): boolean {
  return error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout) && error.code !== 'ERR_JOSE_GENERIC'
}

function userOf(payload: JWTPayload): ClowkUser {
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null)

  return {
    id: payload.sub!,
    email: text(payload.email),
    emailVerified: payload.email_verified === true,
    name: text(payload.name),
    avatarUrl: text(payload.avatar_url),
  }
}

type Instance = { url?: string; subdomain_url?: string; instance_url?: string; host?: string; subdomain?: string }

/** The same names, in the same order, as the clowk gem. */
function addressOf(body: Instance & { instance?: Instance; data?: Instance }): string {
  const { url, subdomain_url, instance_url, host, subdomain } = body.instance ?? body.data ?? body
  const address = url ?? subdomain_url ?? instance_url ?? (host && `https://${host}`) ?? (subdomain && `https://${subdomain}.clowk.dev`)

  if (!address) throw new Error('Clowk did not send the address of the instance')

  return address.replace(/\/$/, '')
}
