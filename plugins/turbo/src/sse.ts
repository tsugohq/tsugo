import { listen, TIMES } from '@tsugo/plugins/turbo/listeners'

/** Messages that wait for one slow browser. After that it must connect again. */
const MOST_WAITING = 200

const eventOf = (name: string, data: string, id?: string) => `event: ${name}\n${id ? `id: ${id}\n` : ''}${data.split(/\r\n|\r|\n/).map(line => `data: ${line}\n`).join('')}\n`

/** One page that listens to one channel over HTTP, for a browser that cannot have a WebSocket. */
export function eventsOf(name: string): Response {
  const encoder = new TextEncoder()
  let leave: () => void
  let timer: ReturnType<typeof setInterval>

  const stop = () => {
    clearInterval(timer)
    leave()
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        stop()

        // A phone without a network does not read. The server would wait for it before it stops.
        if (controller.desiredSize! < 1) controller.error(new Error('The browser does not read'))
        else controller.close()
      }

      const send = (event: string) => {
        if (controller.desiredSize! < -MOST_WAITING) return close()

        controller.enqueue(encoder.encode(event))
      }

      // A proxy closes a silent connection, and the browser uses it to find a dead one.
      timer = setInterval(send, TIMES.ping, eventOf('ping', ''))
      leave = listen(name, { send: (html, id) => send(eventOf('message', html, id)), close })

      send(eventOf('open', JSON.stringify(TIMES)))
    },

    cancel: stop,
  })

  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' } })
}
