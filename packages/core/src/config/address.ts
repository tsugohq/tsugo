import type { Secret } from '@tsugo/core/config/define'
import { TsugoError } from '@tsugo/core/errors'

/** The address of dev, when the variable has no value. */
export const LOCAL = 'http://localhost:3000'

/** The build writes this in place of an address that only the server will know. No real site can have it. */
export const AT_START = 'https://address-at-start.invalid'

/** The public address of the app. With env('APP_URL') it comes from the environment. */
export function readUrl(url: string | Secret, env: Record<string, string | undefined>, otherwise?: string): string {
  if (typeof url === 'string') return url

  const value = env[url.env] || otherwise

  if (!value) throw new TsugoError(`${url.env} (url) has no value. It is the public address of the app, for example https://example.com`)

  if (!isOrigin(value)) throw new TsugoError(`${url.env} (url) has the value "${value}", which is not an address with no path, such as https://example.com`)

  return new URL(value).origin
}

export function isOrigin(value: string): boolean {
  if (!URL.canParse(value)) return false

  const { protocol, pathname, search, hash } = new URL(value)

  return /^https?:$/.test(protocol) && pathname === '/' && !search && !hash
}
