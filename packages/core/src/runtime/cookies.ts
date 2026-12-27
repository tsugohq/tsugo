import { TsugoError } from '@tsugo/core/errors'
import { createEncrypter, createSigner } from '@tsugo/core/runtime/seal'

export type CookieOptions = {
  /** Seconds. Without it and without "expires", the cookie goes away with the browser. */
  maxAge?: number
  expires?: Date

  /** The default is "/", which is the complete site. */
  path?: string

  /** "all" is for the site and its subdomains. Without it, only this host gets the cookie. */
  domain?: 'all' | (string & {})

  /** With false, the JavaScript of the page can read the cookie. The default is true. */
  httpOnly?: boolean

  /** Only over HTTPS. The default is true when the "url" of the app has https. */
  secure?: boolean

  /** When a link on another site sends the cookie. The default is "lax". */
  sameSite?: 'lax' | 'strict' | 'none'
}

type Writer<V> = {
  /** The browser gets it with the answer. In the same request, "get" already gives the new value. */
  set: (name: string, value: V, options?: CookieOptions) => void
}

export type SealedCookies = Writer<unknown> & {
  /** The value, or undefined if there is none, if it is too old, or if somebody changed it. */
  get: <T = unknown>(name: string) => T | undefined
}

/**
 * The cookies of the browser. The session has its own, and this does not show it.
 *
 * @example
 * cookies.set('theme', 'dark', { httpOnly: false })
 * cookies.encrypted.set('cart', { items: [1, 2] }, { maxAge: 3600 })
 * cookies.permanent.signed.set('device', id)
 *
 * const cart = cookies.encrypted.get<Cart>('cart')
 */
export type Cookies = Writer<string> & {
  get: (name: string) => string | undefined

  /** Use the same path and domain that "set" had. */
  delete: (name: string, options?: Pick<CookieOptions, 'path' | 'domain'>) => void

  /** The browser can read the value, but it cannot change it. */
  signed: SealedCookies

  /** The browser cannot read the value, and cannot change it. */
  encrypted: SealedCookies

  /** For 400 days, the longest time that a browser accepts. */
  permanent: Writer<string> & { signed: Writer<unknown>; encrypted: Writer<unknown> }
}

export type CookieJar = Cookies & {
  /** All the plain values, for a Go action. */
  all: () => Record<string, string>

  /** Puts the changes in the answer. */
  save: (response: Response) => Response
}

/** A browser drops a longer one, and says nothing. */
const MAX_COOKIE = 4096

const LONGEST = 400 * 24 * 60 * 60

const OF_SESSION = new Set(['session', '__Host-session'])

const NAME = /^[\w!#$%&'*+.^`|~-]+$/
const TEXT = /^[\x20-\x3a\x3c-\x7e]*$/

type Site = { secure: boolean; host?: string }

/** Gives the function that opens the cookies of a request. Without a secret, the site is static. */
export function createCookies(secret: string | undefined, { secure, host }: Site): (request?: Request) => CookieJar {
  const keepers = secret === undefined ? undefined : { signed: createSigner(secret, 'tsugo signed cookie 1'), encrypted: createEncrypter(secret, 'tsugo encrypted cookie 1') }

  return request => {
    const values = readCookies(request)
    const changes = new Map<string, string>()

    const needServer = () => {
      if (!keepers) throw new TsugoError('"cookies" needs a server, and the output is "static"')

      return keepers
    }

    const write = (name: string, value: string, options: CookieOptions) => {
      needServer()
      checkName(name)

      const domain = options.domain === 'all' ? shared(host) : options.domain
      const { path = '/', sameSite = 'lax', httpOnly = true, maxAge, expires } = options
      const isSecure = options.secure ?? secure

      if (sameSite === 'none' && !isSecure) throw new Error(`The cookie "${name}" has sameSite "none", which works only with "secure" and HTTPS`)

      if (!TEXT.test(path) || !TEXT.test(domain ?? '')) throw new Error(`The cookie "${name}" has a path or a domain that is not valid`)

      if (name.length + value.length > MAX_COOKIE) throw new Error(`The cookie "${name}" has ${name.length + value.length} bytes, and a browser accepts ${MAX_COOKIE}. Keep only an ID, and the rest in the database.`)

      const parts = [
        `${name}=${value}`,
        maxAge !== undefined && `Max-Age=${Math.floor(maxAge)}`,
        expires && `Expires=${expires.toUTCString()}`,
        domain && `Domain=${domain}`,
        `Path=${path}`,
        httpOnly && 'HttpOnly',
        isSecure && 'Secure',
        `SameSite=${sameSite[0]!.toUpperCase()}${sameSite.slice(1)}`,
      ]

      changes.set([name, domain, path].join(' '), parts.filter(Boolean).join('; '))
    }

    const sealed = (kind: 'signed' | 'encrypted'): SealedCookies => ({
      get<T>(name: string) {
        const text = values.get(name)
        const found = text === undefined ? null : needServer()[kind].open(text, name)

        if (!Array.isArray(found)) return undefined

        const [value, until] = found as [T, number]

        // The browser must drop an old cookie. A person who kept a copy cannot use it.
        return until && until < Date.now() ? undefined : value
      },

      set(name, value, options = {}) {
        const text = needServer()[kind].seal([value, untilOf(options)], name)

        write(name, text, options)
        values.set(name, text)
      },
    })

    const plain: Writer<string> = {
      set(name, value, options = {}) {
        if (typeof value !== 'string') throw new Error(`cookies.set("${name}") needs a text. For another value, use cookies.signed or cookies.encrypted.`)

        write(name, encodeURIComponent(value), options)
        values.set(name, encodeURIComponent(value))
      },
    }

    const signed = sealed('signed')
    const encrypted = sealed('encrypted')

    return {
      ...plain,
      signed,
      encrypted,
      permanent: { ...forLong(plain), signed: forLong(signed), encrypted: forLong(encrypted) },

      get: name => decode(values.get(name)),

      delete(name, options = {}) {
        write(name, '', { ...options, maxAge: 0 })
        values.delete(name)
      },

      all: () => Object.fromEntries([...values].map(([name, value]) => [name, decode(value)!])),

      save(response) {
        if (!changes.size) return response

        const result = new Response(response.body, response)

        for (const cookie of changes.values()) result.headers.append('set-cookie', cookie)

        return result
      },
    }
  }
}

const forLong = <V>({ set }: Writer<V>): Writer<V> => ({ set: (name, value, options) => set(name, value, { ...options, expires: undefined, maxAge: LONGEST }) })

/** The moment when the value is too old, or 0. As in a browser, "maxAge" wins. */
const untilOf = ({ maxAge, expires }: CookieOptions) => (maxAge === undefined ? (expires?.getTime() ?? 0) : Date.now() + maxAge * 1000)

/** A browser refuses a domain without a dot, such as localhost, and an IP address. */
const shared = (host = '') => (/\.[a-z][\w-]*$/i.test(host) ? host.replace(/^www\./, '') : undefined)

function checkName(name: string) {
  if (OF_SESSION.has(name)) throw new Error(`The cookie "${name}" belongs to the session. Use session.set, or another name.`)

  if (!NAME.test(name)) throw new Error(`"${name}" is not a name for a cookie. Use letters, numbers, "-" and "_".`)
}

function readCookies(request?: Request): Map<string, string> {
  const values = new Map<string, string>()

  for (const part of request?.headers.get('cookie')?.split(';') ?? []) {
    const at = part.indexOf('=')
    const name = part.slice(0, at).trim()

    // With two of the same name, the browser sends the more exact path first.
    if (at > 0 && !OF_SESSION.has(name) && !values.has(name)) values.set(name, part.slice(at + 1).trim())
  }

  return values
}

/** Another program can write a "%" that means nothing. */
function decode(text: string | undefined): string | undefined {
  try {
    return text && decodeURIComponent(text)
  } catch {
    return text
  }
}
