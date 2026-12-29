import { Agent, type IncomingMessage, request } from 'node:http'

import { socketOf, TO_SOCKET } from '@tsugo/core/bridge/socket'
import { EMPTY } from '@tsugo/core/runtime/reply'

/** Bytes. An action can write many cookies of 4 KB, and they come in a header. */
const MAX_HEADERS = 1024 * 1024

/** The connections to one Go program. With "isSocket", the answer can be a WebSocket. */
export type Line = { post: (headers: Record<string, string>, body: string | Uint8Array, signal: AbortSignal, isSocket?: boolean) => Promise<Response>; close: () => void }

/**
 * Sends requests through a socket. "fetch" cannot do it: Bun permits only 256 at the same time in the process,
 * so slow actions would stop all the others. The answer can be compressed already, and it stays as it is.
 */
export function openLine(socketPath: string): Line {
  const agent = new Agent({ keepAlive: true, maxSockets: Infinity })

  const post: Line['post'] = (headers, body, signal, isSocket) => {
    const { promise, resolve, reject } = Promise.withResolvers<Response>()

    const all = { ...headers, ...(isSocket && TO_SOCKET), 'content-length': Buffer.byteLength(body) }
    const until = isSocket ? new AbortController() : undefined
    const stop = () => until?.abort(signal.reason)

    if (until) signal.addEventListener('abort', stop)

    const outgoing = request({ socketPath, agent, signal: until?.signal ?? signal, maxHeaderSize: MAX_HEADERS, method: 'POST', headers: all }, answer => resolve(responseOf(answer, signal)))

    // The WebSocket lives longer than the request, and its end is not a stop: Go still runs "Close".
    outgoing.on('upgrade', (answer, stream) => {
      signal.removeEventListener('abort', stop)
      resolve(socketOf(headers['x-tsugo-action']!, stream, headersOf(answer)))
    })

    // As with "fetch", the reason of the stop is the error.
    outgoing.on('error', error => reject(signal.aborted ? signal.reason : error))
    outgoing.end(body)

    return promise
  }

  return { post, close: () => agent.destroy() }
}

function headersOf({ rawHeaders }: IncomingMessage): Headers {
  const headers = new Headers()

  // The other list of Node joins two lines with the same name.
  for (let i = 0; i < rawHeaders.length; i += 2) headers.append(rawHeaders[i]!, rawHeaders[i + 1]!)

  return headers
}

function responseOf(answer: IncomingMessage, signal: AbortSignal): Response {
  const status = answer.statusCode!
  const headers = headersOf(answer)

  if (!EMPTY.has(status)) return new Response(streamOf(answer, signal), { status, headers })

  answer.resume()

  return new Response(null, { status, headers })
}

function streamOf(answer: IncomingMessage, signal: AbortSignal): ReadableStream<Uint8Array> {
  let isOver = false

  return new ReadableStream({
    start(stream) {
      const fail = (error: unknown) => {
        if (!isOver) stream.error(signal.aborted ? signal.reason : error)

        isOver = true
      }

      answer.on('data', (part: Uint8Array) => {
        if (isOver) return

        stream.enqueue(part)

        // The browser reads more slowly than Go writes.
        if ((stream.desiredSize ?? 1) <= 0) answer.pause()
      })

      answer.on('end', () => {
        if (!isOver) stream.close()

        isOver = true
      })

      answer.on('error', fail)

      // It also comes after a good end. Before it, the browser must see that the answer is not complete.
      answer.on('close', () => fail(new Error('The Go program stopped in the middle of an answer')))
    },

    pull: () => void answer.resume(),

    cancel() {
      isOver = true

      answer.destroy()
    },
  })
}
