import { TsugoError } from '@tsugo/core/errors'
import { fillPath } from '@tsugo/core/manifest/path'
import { formOf } from '@tsugo/core/runtime/form'
import type { AnyOptions, As, Failure, Http, Query, Reason, Result } from '@tsugo/core/runtime/http_types'
import { type Errors, errorsOf } from '@tsugo/core/runtime/input'
import { readSse } from '@tsugo/core/runtime/sse'

export type { Http, Result } from '@tsugo/core/runtime/http_types'

type Send = (path: string, init: RequestInit) => Promise<Response>

/** The context also has the simple function below "http", for the Go program. */
export const TO_APP = Symbol('tsugo.toApp')

/** Another server can be slow or silent, and the person waits. */
const TIMEOUT = 30_000
const TRY_AGAIN = new Set([408, 429, 500, 502, 503, 504])
const LONGEST_WAIT = 30_000

/** A browser reads "//other.com" and "/\\other.com" as another server. */
const OWN = /^\/(?![/\\])/

const ACCEPT: Record<As, string> = { json: 'application/json', sse: 'text/event-stream', text: '*/*', blob: '*/*', response: '*/*', streaming: '*/*' }

/** "send" brings a request to an action of the app. For another server it is always fetch, without the cookie of the user. */
export function createHttp(send: Send): Http {
  const by = (method: string) => async (to: string | URL, options: AnyOptions = {}): Promise<Result<unknown>> => {
    const { params = {}, query, retry = 0, signal } = options
    const isOwn = typeof to === 'string' && OWN.test(to)
    const address = withQuery(isOwn ? fillPath(to, params) : completeUrl(to), query)

    if (retry && options.body instanceof ReadableStream) throw new TsugoError('A stream goes only one time, so a request with it cannot have "retry"')

    for (let tries = 0; ; tries++) {
      const result = await once(isOwn ? send : fetch, method, address, options, isOwn ? 0 : TIMEOUT)

      if (result.ok || tries >= retry || !canTryAgain(result)) return result

      // "aborted" is the answer when the wait stops.
      if (!(await wait(pause(tries, result.headers), signal))) return failure('aborted')
    }
  }

  return { get: by('GET'), post: by('POST'), put: by('PUT'), patch: by('PATCH'), delete: by('DELETE'), destroy: by('DELETE'), head: by('HEAD') } as Http
}

async function once(send: Send, method: string, address: string, options: AnyOptions, limit: number): Promise<Result<unknown>> {
  const { as = 'json', timeout = limit, signal, init, schema } = options
  const clock = new AbortController()
  const timer = timeout ? setTimeout(() => clock.abort(), timeout) : undefined

  try {
    const response = await send(address, { ...init, method, ...(await bodyOf(options, as)), signal: signal ? AbortSignal.any([signal, clock.signal]) : clock.signal })

    // Response.error() of a browser without a connection.
    if (!response.status) return failure('network')

    const { status, headers } = response

    if (!response.ok) {
      const data = as === 'response' ? response : await contentOf(response)

      return { ok: false, status, headers, reason: 'status', errors: errorsIn(data), data }
    }

    const data = method === 'HEAD' ? undefined : await dataOf(response, as)

    if (!schema || as !== 'json') return { ok: true, status, headers, data }

    const checked = await schema['~standard'].validate(data)

    return checked.issues ? { ok: false, status, headers, reason: 'schema', errors: errorsOf(checked.issues), data } : { ok: true, status, headers, data: checked.value }
  } catch (error) {
    if (error instanceof TsugoError) throw error

    return failure(signal?.aborted ? 'aborted' : clock.signal.aborted ? 'timeout' : 'network')
  } finally {
    // A stream started in time, and can now be open for hours.
    clearTimeout(timer)
  }
}

function dataOf(response: Response, as: As): unknown {
  switch (as) {
    case 'text':
      return response.text()

    case 'blob':
      return response.blob()

    case 'response':
      return response

    case 'streaming':
      return iterable(response.body ?? new Blob().stream())

    case 'sse':
      return readSse(response.body ?? new Blob().stream())

    default:
      return contentOf(response)
  }
}

/** JSON as a value, other content as text, and undefined for an empty answer. */
async function contentOf(response: Response): Promise<unknown> {
  const text = await response.text()

  if (!text) return undefined

  if (!/[/+]json\b/i.test(response.headers.get('content-type') ?? '')) return text

  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** Safari reads a stream with a reader, but not always with "for await". */
function iterable(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  if (Symbol.asyncIterator in stream) return stream

  return Object.assign(stream as ReadableStream<Uint8Array>, {
    async* [Symbol.asyncIterator]() {
      const reader = (stream as ReadableStream<Uint8Array>).getReader()

      try {
        for (let part = await reader.read(); !part.done; part = await reader.read()) yield part.value
      } finally {
        await reader.cancel().catch(() => {})
      }
    },
  })
}

function errorsIn(data: unknown): Errors {
  const errors = typeof data === 'object' && data !== null && 'errors' in data ? data.errors : undefined

  // Another server can have its own format, for example a list.
  return typeof errors === 'object' && errors !== null && !Array.isArray(errors) && Object.values(errors).every(Array.isArray) ? (errors as Errors) : {}
}

const failure = (reason: Reason): Failure => ({ ok: false, status: 0, reason, headers: new Headers(), errors: {}, data: undefined })

const canTryAgain = ({ reason, status }: Failure) => reason === 'network' || reason === 'timeout' || (reason === 'status' && TRY_AGAIN.has(status))

/** The server can say how long to wait. If not: 0.3 s, 0.6 s, 1.2 s, and so on. */
function pause(tries: number, headers: Headers): number {
  const after = headers.get('retry-after')
  const asked = after ? (Number(after) * 1000 || Date.parse(after) - Date.now()) : 0

  return Math.min(asked > 0 ? asked : 300 * 2 ** tries, LONGEST_WAIT)
}

function wait(time: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise(done => {
    if (signal?.aborted) return done(false)

    const stop = () => {
      clearTimeout(timer)
      done(false)
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      done(true)
    }, time)

    signal?.addEventListener('abort', stop, { once: true })
  })
}

function completeUrl(to: string | URL): string {
  const url = URL.parse(String(to))

  if (url?.protocol !== 'https:' && url?.protocol !== 'http:') throw new TsugoError(`"${to}" is not an address. An action of the app starts with "/", and another server with "https://".`)

  return url.href
}

function withQuery(address: string, values?: Query): string {
  if (!values) return address

  const query = new URLSearchParams()

  for (const [name, value] of values instanceof FormData || values instanceof URLSearchParams ? values.entries() : Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null) query.append(name, String(item))
    }
  }

  if (!query.size) return address

  const [path, hash] = address.split('#')

  return `${path}${path!.includes('?') ? '&' : '?'}${query}${hash === undefined ? '' : `#${hash}`}`
}

async function bodyOf({ body: given, headers: own, compress }: AnyOptions, as: As): Promise<RequestInit> {
  const headers = new Headers(own)

  if (!headers.has('accept')) headers.set('accept', ACCEPT[as])

  if (given === undefined) return { headers }

  const body = formOf(given) ?? given
  const isRaw = typeof body === 'string' || [FormData, URLSearchParams, Blob, ArrayBuffer, ReadableStream].some(type => body instanceof type) || ArrayBuffer.isView(body)

  if (!isRaw && !headers.has('content-type')) headers.set('content-type', 'application/json')

  const content = (isRaw ? body : JSON.stringify(body)) as BodyInit

  if (!compress) return content instanceof ReadableStream ? { headers, body: content, duplex: 'half' } as RequestInit : { headers, body: content }

  const packed = new Response(content)
  const type = packed.headers.get('content-type')

  if (type && !headers.has('content-type')) headers.set('content-type', type)

  headers.set('content-encoding', compress)

  const stream = packed.body!.pipeThrough(new CompressionStream(compress))

  if (body instanceof ReadableStream) return { headers, body: stream, duplex: 'half' } as RequestInit

  // Many servers ask for the length, and Safari cannot send a stream.
  return { headers, body: await new Response(stream).arrayBuffer() }
}

/** Version 0.7 has "http" in place of "call". */
export const NO_CALL = `"call" is now "http", with one function for each method:\n\n  call('/orders', { page: 2 })                 http.get('/orders', { query: { page: 2 } })\n  call('POST /orders/:id', { size }, { id })   http.post('/orders/:id', { params: { id }, body: { size } })\n\nIn an island: import { http } from '@tsugo/core/http'`
