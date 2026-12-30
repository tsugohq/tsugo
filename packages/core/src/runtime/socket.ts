import type { keepPerson } from '@tsugo/core/runtime/person'

/** What arrives on a WebSocket: text, or bytes. */
export type Message = string | Uint8Array<ArrayBuffer>

/** One WebSocket of an action. After its end, the two functions do nothing. */
export type Connection = {
  send: (data: string | ArrayBuffer | Uint8Array) => void

  /** The usual code is 1000. An app can use the numbers from 4000 to 4999 for its own reasons. */
  close: (code?: number, reason?: string) => void
}

export type SocketHandlers = {
  message?: (data: Message) => unknown

  /** The connection ended, from one side or the other. */
  close?: () => unknown
}

type Handlers = SocketHandlers | void

type Open = (connection: Connection) => Handlers | Promise<Handlers>

/** Closes the connection with an error that did not come from one of the functions. */
type Fail = (error: unknown) => void

type OpenInside = (connection: Connection, fail: Fail) => Handlers | Promise<Handlers>

/** What the port calls. */
export type Events = {
  open: (connection: Connection, fail: Fail) => Promise<void>
  message: (data: Message) => unknown
  close: () => Promise<void>

  /** Instead of "open": nobody will open this WebSocket. */
  refuse?: () => void
}

/** A request that is not a WebSocket gets this status. */
const NEEDS_UPGRADE = 426

/** The close code of a server that stops. */
const LEAVES = 1001

/** Milliseconds. A "close" of the app that never ends must not stop the stop. */
const PATIENCE = 3000

/** "refuse" runs instead of "open", when a hook or the server does not permit the connection. */
export class SocketResponse extends Response {
  constructor(readonly open: OpenInside, readonly refuse = () => {}) {
    super('This address needs a WebSocket', { status: NEEDS_UPGRADE, headers: { 'upgrade': 'websocket', 'content-type': 'text/plain; charset=utf-8' } })
  }
}

/**
 * The answer of an action that keeps the connection open. The function runs one time for each connection, after the hooks
 * and the action, so its variables belong to one browser.
 *
 * @example
 * export default ({ params }: Action) => socket(connection => ({
 *   message: data => connection.send(data),
 * }))
 */
export function socket(open: Open): Response {
  return new SocketResponse(connection => open(connection))
}

export const isUpgrade = ({ method, headers }: Request) => method === 'GET' && headers.get('upgrade')?.toLowerCase() === 'websocket'

const accepted = new WeakMap<Request, Events>()

/** The events of a request that must become a WebSocket now. Undefined for all the others. */
export const eventsOf = (request: Request): Events | undefined => accepted.get(request)

/** The WebSockets of one app. It gets `keep` from the server, because an island can import @tsugo/core, and a browser has no AsyncLocalStorage. */
export function createSockets(keep: typeof keepPerson) {
  const connections = new Set<Connection>()
  const working = new Set<Promise<void>>()
  let isClosed = false

  function eventsFor({ open, refuse }: SocketResponse): Events {
    const { promise: ready, resolve } = Promise.withResolvers<Handlers>()
    const { promise: ended, resolve: end } = Promise.withResolvers<void>()

    // The port calls these functions later, but they still belong to the request that opened the connection.
    const inRequest = keep()

    let own: Connection
    let handlers: Handlers

    return {
      refuse,

      async open(connection, fail) {
        own = connection

        // The action was still running when the server began to stop.
        if (isClosed) {
          refuse()
          resolve()

          return connection.close(LEAVES)
        }

        connections.add(connection)
        working.add(ended)

        try {
          handlers = await inRequest(() => open(connection, fail))
        } finally {
          resolve(handlers)
        }
      },

      // A message can arrive while "open" waits, for example for the database.
      message: data => inRequest(() => (handlers ? handlers.message?.(data) : ready.then(late => late?.message?.(data)))),

      async close() {
        connections.delete(own)

        try {
          const late = await ready

          await inRequest(() => late?.close?.())
        } finally {
          end()
          working.delete(ended)
        }
      },
    }
  }

  return {
    /** Remembers what the action returned, if the browser asked for a WebSocket. The hooks can still refuse it. */
    remember(value: Response, request: Request) {
      if (value instanceof SocketResponse && isUpgrade(request)) accepted.set(request, eventsFor(value))
    },

    /** "response" is the last answer. Another one, for example of a hook or of an error, refuses the WebSocket. */
    decide(request: Request, response: Response) {
      if (response.status === NEEDS_UPGRADE) return

      accepted.get(request)?.refuse?.()
      accepted.delete(request)
    },

    /** Closes all of them, and waits for the "close" of the app, because it can use the deps. */
    async close() {
      isClosed = true

      for (const connection of connections) connection.close(LEAVES)

      let timer: ReturnType<typeof setTimeout> | undefined

      await Promise.race([Promise.all(working), new Promise(done => (timer = setTimeout(done, PATIENCE)))])

      clearTimeout(timer)
    },
  }
}
