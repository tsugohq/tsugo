import type { Socket, SocketEvents } from '@tsugo/core/plugin'
import { HEALTH } from '@tsugo/core/runtime/app'
import { callerOf, ID_HEADER, readCaller, setCaller } from '@tsugo/core/runtime/caller'
import { drop } from '@tsugo/core/runtime/drop'
import { type Connection, type Events, eventsOf, isUpgrade, type Message } from '@tsugo/core/runtime/socket'

/** An open WebSocket: of an action with its request, or of a plugin. */
type Data = { events: Events; limits: Limits; request?: Request }

/** Bytes: of one message that arrives, and of all that waits for a slow browser. A larger number closes the connection. */
type Limits = { message: number; waiting: number }

type Parts = {
  fetch: (request: Request, server: Bun.Server<Data>) => Response | Promise<Response>

  /** The plugin that gets the WebSocket of this request. A Response refuses it, and undefined says that no plugin has the address. */
  socketFor: (request: Request) => SocketEvents | Response | undefined | Promise<SocketEvents | Response | undefined>

  /** Gets the errors of a WebSocket. Without it, they go to the terminal. Only the one of an action has a request. */
  onError?: (error: unknown, request?: Request) => void

  /** See "ipHeader" in the config. */
  ipHeader?: string

  /** See "maxMessage" in the config. */
  maxMessage?: number
}

type Event = (events: Events) => unknown

type Options = { port: number; hostname: string; idleTimeout: number; maxRequestBodySize?: number }

/** What a browser sends to a plugin is short. */
const OF_PLUGIN: Limits = { message: 64 * 1024, waiting: 1024 * 1024 }

/** The default of tsugo.config.ts, 1mb. */
const MAX_MESSAGE = 1024 * 1024

/** An action can send audio or a file faster than the network. */
const MAX_WAITING = 16 * 1024 * 1024

/** The close codes of WebSocket. */
const NOT_TEXT = 1003
const TOO_LARGE = 1009
const FAILED = 1011

/** The server writes these itself. */
const OF_UPGRADE = ['upgrade', 'connection', 'content-type', 'content-length']

/** Opens a port for the app. A request that asks for a WebSocket keeps its connection, and all the others are HTTP. */
export function openPort({ fetch, socketFor, onError = error => console.error(error), ipHeader, maxMessage = MAX_MESSAGE, ...options }: Parts & Options) {
  const run = (connection: Bun.ServerWebSocket<Data>, event: Event) => runEvent(connection, event, onError)
  const ofAction: Limits = { message: maxMessage, waiting: MAX_WAITING }

  const upgrade = (server: Bun.Server<Data>, request: Request, data: Data, headers?: Headers) => {
    // Bun already sent the answer.
    if (server.upgrade(request, { data, headers })) return undefined

    data.events.refuse?.()

    return new Response(null, { status: 400 })
  }

  return Bun.serve<Data>({
    ...options,

    // The error page of Bun shows folders and code.
    development: false,

    error(error) {
      onError(error)

      return new Response('Something went wrong', { status: 500 })
    },

    async fetch(received, server) {
      const request = URL.canParse(received.url) ? received : healthOf(received)

      // The header "host" is missing or not valid.
      if (!request) return new Response(null, { status: 400 })

      setCaller(request, readCaller(request, server.requestIP(received)?.address, ipHeader))

      const ofPlugin = isUpgrade(request) ? await socketFor(request) : undefined

      if (ofPlugin instanceof Response) return ofPlugin

      if (ofPlugin) return upgrade(server, request, { events: textOnly(ofPlugin), limits: OF_PLUGIN })

      const response = withId(await fetch(request, server), callerOf(request).id)
      const events = eventsOf(request)

      if (!events) return response

      const headers = new Headers(response.headers)

      for (const name of OF_UPGRADE) headers.delete(name)

      drop(response)

      return upgrade(server, request, { events, limits: ofAction, request }, headers)
    },

    websocket: {
      // Bun has one limit for all the connections, and each one has its own below.
      maxPayloadLength: Math.max(maxMessage, OF_PLUGIN.message),
      backpressureLimit: MAX_WAITING,
      closeOnBackpressureLimit: true,

      open(connection) {
        connection.binaryType = 'uint8array'

        return run(connection, events => events.open(connectionOf(connection), error => failWith(connection, error, onError)))
      },

      message(connection, data) {
        if (Buffer.byteLength(data) > connection.data.limits.message) return connection.close(TOO_LARGE)

        return run(connection, events => events.message(data as Message))
      },

      close: connection => run(connection, events => events.close()),
    },
  })
}

/**
 * A proxy can ask with the name of the container, and "web.5185" is not valid: a last part with only numbers must be an
 * IPv4 address. The answer of /up does not depend on the host, so a server that works must not look broken.
 */
function healthOf({ url, method, headers: sent }: Request) {
  const path = url.replace(/^\w+:\/\/[^/?]*/, '').split('?')[0]

  if (path !== HEALTH || !['GET', 'HEAD'].includes(method)) return undefined

  const headers = new Headers(sent)

  headers.set('host', 'localhost')

  return new Request(`http://localhost${HEALTH}`, { method, headers })
}

function connectionOf(connection: Bun.ServerWebSocket<Data>): Connection {
  return {
    send(data) {
      connection.send(data)

      // This browser does not read, and what waits for it is in the memory.
      if (connection.getBufferedAmount() > connection.data.limits.waiting) connection.terminate()
    },

    close: (code, reason) => connection.close(code, reason),
  }
}

/** The events of a plugin get the socket each time, and never bytes. */
function textOnly({ open, message, close }: SocketEvents): Events {
  let socket: Socket
  let own: Connection

  return {
    async open(connection) {
      own = connection
      socket = { send: text => connection.send(text), close: () => connection.close() }

      await open(socket)
    },

    message: data => (typeof data === 'string' ? message(socket, data) : own.close(NOT_TEXT)),
    close: async () => close(socket),
  }
}

/** An error closes one connection, and not the server. */
async function runEvent(connection: Bun.ServerWebSocket<Data>, event: Event, onError: NonNullable<Parts['onError']>) {
  try {
    await event(connection.data.events)
  } catch (error) {
    failWith(connection, error, onError)
  }
}

function failWith(connection: Bun.ServerWebSocket<Data>, error: unknown, onError: NonNullable<Parts['onError']>) {
  onError(error, connection.data.request)

  connection.close(FAILED)
}

/** A person can send this ID with a problem, and the log has the same one. */
function withId(response: Response, id: string): Response {
  if (!response.headers.has(ID_HEADER)) response.headers.set(ID_HEADER, id)

  return response
}
