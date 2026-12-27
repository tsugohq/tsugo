import type { CookieOptions, Cookies } from '@tsugo/core/runtime/cookies'

/** The Go program sends its changes here. The browser never receives this header. */
export const COOKIES_HEADER = 'x-tsugo-cookies'

type Change = {
  name: string

  /** Without it, the cookie goes away. */
  value?: unknown
  kind?: 'signed' | 'encrypted'
  isPermanent?: boolean
  options?: Omit<CookieOptions, 'expires'> & { expires?: string }
}

/** Makes the changes of a Go action, in the order of its lines. */
export function cookiesFrom(headers: Headers, cookies: Cookies): void {
  const text = headers.get(COOKIES_HEADER)

  if (!text) return

  for (const { name, value, kind, isPermanent, options: { expires, ...others } = {} } of JSON.parse(Buffer.from(text, 'base64').toString()) as Change[]) {
    const options = { ...others, ...(expires ? { expires: new Date(expires) } : {}) }
    const jar = isPermanent ? cookies.permanent : cookies

    if (value === undefined) cookies.delete(name, options)
    else if (kind) jar[kind].set(name, value, options)
    else jar.set(name, value as string, options)
  }
}
