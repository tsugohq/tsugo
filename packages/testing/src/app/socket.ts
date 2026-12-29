export type Message = string | Uint8Array

/** One WebSocket of a person. The messages that arrive wait for "next", in their order. */
export type TestSocket = {
  send: (data: string | ArrayBuffer | Uint8Array<ArrayBuffer>) => void

  /** The next message. If the connection ended and no message waits, it fails with the code and the reason. */
  next: () => Promise<Message>

  /** Ends the connection. Then "close" runs in the app, and it can still work after this. */
  close: (code?: number, reason?: string) => Promise<void>
}

type Waiting = { resolve: (message: Message) => void; reject: (error: Error) => void }

/** Bun also accepts headers, and the types of a browser do not have them. */
type Open = new (url: string, options: { headers: Record<string, string> }) => WebSocket

/** Gives the connection when it is open. "path" is only for the messages of the errors. */
export function openSocket(url: string, path: string, headers: Record<string, string>): Promise<TestSocket> {
  const { promise, resolve, reject } = Promise.withResolvers<TestSocket>()
  const { promise: closed, resolve: end } = Promise.withResolvers<void>()

  const messages: Message[] = []
  const waiting: Waiting[] = []
  let failure: Error | undefined

  const socket = new (WebSocket as unknown as Open)(url, { headers })

  socket.binaryType = 'arraybuffer'

  socket.onopen = () => resolve({
    send: data => socket.send(data),

    async next() {
      if (messages.length) return messages.shift()!

      if (failure) throw failure

      return new Promise<Message>((done, fail) => waiting.push({ resolve: done, reject: fail }))
    },

    close(code = 1000, reason) {
      socket.close(code, reason)

      return closed
    },
  })

  socket.onmessage = ({ data }) => {
    const message = typeof data === 'string' ? data : new Uint8Array(data as ArrayBuffer)
    const first = waiting.shift()

    if (first) first.resolve(message)
    else messages.push(message)
  }

  // The status is in the text of the error, and a refused WebSocket has nothing more.
  socket.onerror = event => {
    const [status] = /\d{3}$/.exec((event as ErrorEvent).message ?? '') ?? []

    reject(new Error(status ? `The app refused the WebSocket ${path} with the status ${status}` : `The WebSocket ${path} did not open`))
  }

  socket.onclose = ({ code, reason }) => {
    failure = new Error(`The WebSocket ${path} is closed: ${[code, reason].filter(Boolean).join(' ')}`)

    for (const { reject: fail } of waiting.splice(0)) fail(failure)

    end()
  }

  return promise
}
