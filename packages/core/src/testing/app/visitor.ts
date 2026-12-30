import { createHttp } from '@tsugo/core/runtime/http'
import type { Http } from '@tsugo/core/runtime/http_types'
import type { Message } from '@tsugo/core/testing/app/process'
import { openSocket, type TestSocket } from '@tsugo/core/testing/app/socket'
import type { Running } from '@tsugo/core/testing/app/starter'

/** The header with the key of the app. This file runs in Vitest, so it does not load the server. */
export const AS_APP = 'x-tsugo-test-app'

export type Visitor = {
  /** Sends a request to an action, in TypeScript or in Go: await app.http.post('/orders', { body: { size: 1 } }). */
  http: Http

  /**
   * The `http` that a worker receives. The app itself makes the request, without a person, so it also calls an action with the
   * origin "app".
   *
   * @example
   * await perform({ job, http: app.internal } as Worker<typeof seal>)
   */
  internal: Http

  /** Opens a page: await app.get('/orders?month=2026-12'). It does not follow a redirect, so a test can see it. */
  get: (address: string, options?: { headers?: HeadersInit }) => Promise<Response>

  /**
   * Opens a WebSocket of an action, in TypeScript or in Go, with the cookies of this person. It fails if the app refuses it.
   *
   * @example
   * const chat = await app.socket('/chat')
   *
   * chat.send('hi')
   * expect(await chat.next()).toBe('hi')
   */
  socket: (address: string) => Promise<TestSocket>
}

/** Asks for the app, which starts now if no test asked before. */
export async function findApp(starter: string): Promise<Running> {
  const message = (await (await fetch(starter)).json()) as Message

  if ('error' in message) throw new Error(`The app did not start:\n${message.error}`)

  return message
}

/** One person with one browser: it keeps its cookies, so it stays signed in. */
export function createVisitor({ address, site, key }: Running): Visitor {
  const jars = new Map<string, Map<string, string>>()

  const open = (to: string, own?: HeadersInit) => {
    const { host, origin, pathname, search } = new URL(to, site)
    const jar = jars.get(host) ?? new Map<string, string>()
    const headers = new Headers(own)

    jars.set(host, jar)

    // The app reads its public address here, and finds a subdomain.
    headers.set('host', host)

    if (jar.size && !headers.has('cookie')) headers.set('cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '))

    return { url: address + pathname + search, path: pathname, origin, headers, jar }
  }

  const send = async (to: string, init: RequestInit) => {
    const { url, headers, jar } = open(to, init.headers)
    const response = await fetch(url, { redirect: 'manual', ...init, headers })

    for (const cookie of response.headers.getSetCookie()) keep(jar, cookie)

    return response
  }

  return {
    http: createHttp(send),

    internal: createHttp((to, init) => {
      const headers = new Headers(init.headers)

      headers.set(AS_APP, key)

      return fetch(address + to, { redirect: 'manual', ...init, headers })
    }),

    get: (to, { headers } = {}) => send(to, { headers: { accept: 'text/html', ...Object.fromEntries(new Headers(headers)) } }),

    socket(to) {
      const { url, path, origin, headers } = open(to, {})

      return openSocket(url.replace('http', 'ws'), path, { ...Object.fromEntries(headers), origin })
    },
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
