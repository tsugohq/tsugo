import { createHttp } from '@tsugo/core/runtime/http'
import type { Http } from '@tsugo/core/runtime/http_types'
import type { Message } from '@tsugo/testing/app/process'
import type { Running } from '@tsugo/testing/app/starter'

export type Visitor = {
  /** Sends a request to an action, in TypeScript or in Go: await app.http.post('/orders', { body: { size: 1 } }). */
  http: Http

  /** Opens a page: await app.get('/orders?month=2026-12'). It does not follow a redirect, so a test can see it. */
  get: (address: string, options?: { headers?: HeadersInit }) => Promise<Response>
}

/** Asks for the app, which starts now if no test asked before. */
export async function findApp(starter: string): Promise<Running> {
  const message = (await (await fetch(starter)).json()) as Message

  if ('error' in message) throw new Error(`The app did not start:\n${message.error}`)

  return message
}

/** One person with one browser: it keeps its cookies, so it stays signed in. */
export function createVisitor({ address, site }: Running): Visitor {
  const jars = new Map<string, Map<string, string>>()

  const send = async (to: string, init: RequestInit) => {
    const { host, pathname, search } = new URL(to, site)
    const jar = jars.get(host) ?? new Map<string, string>()
    const headers = new Headers(init.headers)

    jars.set(host, jar)

    // The app reads its public address here, and finds a subdomain.
    headers.set('host', host)

    if (jar.size && !headers.has('cookie')) headers.set('cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '))

    const response = await fetch(address + pathname + search, { redirect: 'manual', ...init, headers })

    for (const cookie of response.headers.getSetCookie()) keep(jar, cookie)

    return response
  }

  return {
    http: createHttp(send),
    get: (to, { headers } = {}) => send(to, { headers: { accept: 'text/html', ...Object.fromEntries(new Headers(headers)) } }),
  }
}

/** "Max-Age=0" removes a cookie, for example at the sign-out. */
function keep(jar: Map<string, string>, cookie: string) {
  const [pair = '', ...options] = cookie.split(';')
  const at = pair.indexOf('=')
  const name = pair.slice(0, at).trim()

  if (options.some(option => /^\s*max-age=(0|-\d+)\s*$/i.test(option))) {
    jar.delete(name)
  } else {
    jar.set(name, pair.slice(at + 1))
  }
}
