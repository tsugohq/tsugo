import type { Socket, SocketEvents } from '@tsugo/core/plugin'

type Data = { events: SocketEvents; socket?: Socket }

type Parts = {
  fetch: (request: Request, server: Bun.Server<Data>) => Response | Promise<Response>

  /** Who gets the WebSocket of this request. A Response refuses it, and undefined says that the address has none. */
  socketFor: (request: Request) => SocketEvents | Response | undefined | Promise<SocketEvents | Response | undefined>

  /** Gets the errors of a WebSocket, next to the log. */
  onError?: (error: unknown) => void
}

type Event = (events: SocketEvents, socket: Socket) => void | Promise<void>

type Options = { port: number; hostname: string; idleTimeout: number; maxRequestBodySize?: number }

/** Bytes. What a browser sends to a plugin is short. */
const MAX_MESSAGE = 64 * 1024

/** Bytes that wait for one slow browser. After that, the connection closes. */
const MAX_WAITING = 1024 * 1024

/** The close codes of WebSocket. */
const NOT_TEXT = 1003
const FAILED = 1011

const isSocket = ({ method, headers }: Request) => method === 'GET' && headers.get('upgrade')?.toLowerCase() === 'websocket'

/** Opens a port for the app. A request that asks for a WebSocket keeps its connection, and all the others are HTTP. */
export function openPort({ fetch, socketFor, onError, ...options }: Parts & Options) {
  const run = (connection: Bun.ServerWebSocket<Data>, event: Event) => runEvent(connection, event, onError)

  return Bun.serve<Data>({
    ...options,

    async fetch(request, server) {
      const events = isSocket(request) ? await socketFor(request) : undefined

      if (!events) return fetch(request, server)

      if (events instanceof Response) return events

      // After a correct upgrade, Bun already sent the answer.
      return server.upgrade(request, { data: { events } }) ? undefined : new Response(null, { status: 400 })
    },

    websocket: {
      maxPayloadLength: MAX_MESSAGE,
      backpressureLimit: MAX_WAITING,
      closeOnBackpressureLimit: true,

      open: connection => {
        connection.data.socket = { send: text => void connection.send(text), close: () => connection.close() }

        return run(connection, ({ open }, socket) => open(socket))
      },

      message: (connection, text) => (typeof text === 'string' ? run(connection, ({ message }, socket) => message(socket, text)) : connection.close(NOT_TEXT)),

      close: connection => run(connection, ({ close }, socket) => close(socket)),
    },
  })
}

/** An error closes one connection, and not the server. */
async function runEvent(connection: Bun.ServerWebSocket<Data>, event: Event, onError?: (error: unknown) => void) {
  const { events, socket } = connection.data

  try {
    await event(events, socket!)
  } catch (error) {
    console.error(error)
    onError?.(error)

    connection.close(FAILED)
  }
}
