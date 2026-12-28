import type { Duplex } from 'node:stream'

import { type Message, SocketResponse } from '@tsugo/core/runtime/socket'

/** The headers that ask the Go program for a WebSocket. */
export const TO_SOCKET = { connection: 'Upgrade', upgrade: 'tsugo' }

/** The other half is go/socket.go. A frame has one byte for its kind, four for the length, and then the data. */
const HEAD = 5

const OPEN = 0
const TEXT = 1
const BYTES = 2
const CLOSE = 3
const ERROR = 4

/** The WebSocket of a Go function. */
export class GoSocket extends SocketResponse {
  /** When Go closed its side, also after the "Close" of the app. */
  ended!: Promise<void>
}

/** The Go function starts only with "open", because a hook can still refuse the connection. */
export function socketOf(name: string, stream: Duplex, headers: Headers): GoSocket {
  const { promise: ended, resolve } = Promise.withResolvers<void>()

  // After an error, "close" comes too.
  stream.on('error', () => {})
  stream.on('close', () => resolve())

  const response = new GoSocket((connection, fail) => {
    let isLeaving = false

    const failed = (reason: string) => fail(new Error(`${name} (Go): ${reason}`))

    stream.on('data', readFrames((kind, data) => {
      switch (kind) {
        case TEXT:
          return connection.send(data.toString())

        case BYTES:
          return connection.send(data)

        case CLOSE:
          return connection.close(data.readUInt16BE() || undefined, data.toString('utf8', 2))

        case ERROR:
          return failed(data.toString())
      }
    }))

    void ended.then(() => {
      if (!isLeaving) failed('the program stopped')
    })

    stream.write(frameOf(OPEN))

    return {
      message: (data: Message) => void stream.write(frameOf(typeof data === 'string' ? TEXT : BYTES, data)),

      close() {
        isLeaving = true

        stream.write(frameOf(CLOSE))

        return ended
      },
    }
  }, () => stream.destroy())

  // The other ones are for the connection between the two processes.
  for (const [name, value] of headers) {
    if (name.startsWith('x-tsugo-')) response.headers.set(name, value)
  }

  response.ended = ended

  return response
}

function frameOf(kind: number, data: Message = ''): Buffer {
  const content = Buffer.from(data as string)
  const head = Buffer.alloc(HEAD, kind)

  head.writeUInt32BE(content.length, 1)

  return Buffer.concat([head, content])
}

/** The parts of a stream come with any size. This gives complete frames. */
export function readFrames(onFrame: (kind: number, data: Buffer) => void): (part: Buffer) => void {
  let parts: Buffer[] = []
  let size = 0
  let needed = HEAD

  return part => {
    parts.push(part)

    size += part.length

    // Without this check, a large frame would be copied again with each part.
    if (size < needed) return

    let all = Buffer.concat(parts)

    needed = HEAD

    while (all.length >= HEAD) {
      const end = HEAD + all.readUInt32BE(1)

      if (all.length < end) {
        needed = end

        break
      }

      onFrame(all[0]!, all.subarray(HEAD, end))

      all = all.subarray(end)
    }

    parts = [all]
    size = all.length
  }
}
