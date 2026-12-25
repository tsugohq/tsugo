import type { ReactElement } from 'react'

import { TsugoError } from '@tsugo/core/errors'
import type { PluginServer, PluginStart } from '@tsugo/core/plugin'
import type { Assets } from '@tsugo/core/runtime/assets'
import { isJsx, partToHtml } from '@tsugo/core/runtime/jsx'
import { personRequest } from '@tsugo/core/runtime/person'
import type { Sealer } from '@tsugo/core/runtime/seal'
import { messengerOf, startMessenger } from '@tsugo/turbo/messenger'
import { ndb } from '@tsugo/turbo/ndb'
import { redis } from '@tsugo/turbo/redis'

/** Milliseconds. After "life", the browser asks again, so the hooks see a session that ended. */
export const TIMES = { life: 5 * 60_000, ping: 25_000, join: 500 }

/** The browser opens the new connection first. This one is for a browser that does not do it. */
const EXTRA_LIFE = 60_000

/** Messages that wait for one slow browser. After that it must connect again. */
const MOST_WAITING = 200

const REFRESH = /^\s*<turbo-stream(?=[^>]*\saction=["']?refresh\b)[^>]*>\s*(?:<template>\s*<\/template>\s*)?<\/turbo-stream>\s*$/
const REFRESH_TAG = /<turbo-stream(?=[^>]*\saction=["']?refresh\b)(?![^>]*\srequest-id=)/g

type Listener = { send: (event: string) => void; close: () => void }

type Message = { name: string; html: string; person?: string; id: string }

/** The start of a message of tsugo between two copies of the server. All other texts are the name of a channel. */
const SEALED = 'tsugo1.'
const REFRESH_ALL = '<turbo-stream action="refresh"></turbo-stream>'

/** The number of this process and of the message. During a new connection the browser can get the same one two times. */
const start = crypto.randomUUID().slice(0, 8)
let count = 0

const nextId = () => `${start}-${++count}`

let assets: Assets = { css: [], islands: {}, scripts: [] }

const channels = new Map<string, Set<Listener>>()

/** The work of each channel, so that a slow component does not change the order. */
const queues = new Map<string, Promise<void>>()

/** The channels that had a refresh a moment ago, and the next one that waits. */
const joined = new Map<string, { timer: ReturnType<typeof setTimeout>; next?: Message }>()

/** The other copies of the server, if the app has config/turbo.ts. */
let others: (ReturnType<typeof startMessenger> & { sealer: Sealer }) | undefined

/** One after the other, so that the order stays. */
let incoming = Promise.resolve()

/** Sends a tag to all who listen to the channel. Call it after the transaction. */
export function broadcast(name: string, tag: ReactElement): void {
  if (typeof name !== 'string' || !name) throw new TsugoError('Turbo.broadcast needs the name of a channel: Turbo.broadcast("orders", <turbo-stream action="refresh" />)')

  if (!isJsx(tag)) throw new TsugoError(`Turbo.broadcast("${name}", …) needs a <turbo-stream>`)

  // Nobody sees it, so the server does not make the HTML. It does not know who listens to the other copies.
  if (!channels.has(name) && !others) return

  const person = numberOf(personRequest())

  const work = (queues.get(name) ?? Promise.resolve())
    .then(async () => share({ name, html: await partToHtml(tag, { params: {} }, assets), person, id: nextId() }))
    .catch(error => console.error(`Turbo.broadcast("${name}", …)`, error))
    .then(() => void (queues.get(name) === work && queues.delete(name)))

  queues.set(name, work)
}

export const Turbo = { broadcast, ndb, redis }

/** Turbo gives a number to each request. The browser that has this number ignores the refresh of its own change. */
function numberOf(request?: Request): string | undefined {
  const number = request?.headers.get('x-turbo-request-id')

  return number && /^[\w-]+$/.test(number) ? number : undefined
}

/** First to the people on this copy, so that they do not wait for the messenger. */
function share(message: Message) {
  deliver(message)

  const { publish, sealer } = others ?? {}

  publish?.(async () => SEALED + (await sealer!.seal({ ...message, from: start })))
}

/** A text from another copy, or from a program that is not tsugo, for example a trigger of a database. */
async function receiveText(text: string, sealer: Sealer) {
  if (!text.startsWith(SEALED)) return deliver({ name: text, html: REFRESH_ALL, id: nextId() })

  const message = (await sealer.open(text.slice(SEALED.length))) as (Message & { from: string }) | null

  if (!message) return console.error('A copy of the server with another SESSION_SECRET sent a live change. This copy cannot read it.')

  if (message.from !== start) deliver(message)
}

function deliver(message: Message) {
  const { name, html, person } = message

  if (!channels.has(name)) return

  if (!REFRESH.test(html)) return send(message)

  const wait = joined.get(name)

  if (!wait) {
    send(message)
    joined.set(name, { timer: setTimeout(endOfWait, TIMES.join, name) })

    return
  }

  // Two persons made a change, so both need the refresh.
  wait.next = { ...message, person: wait.next && wait.next.person !== person ? undefined : person }
}

/** 100 changes in a second become a few refreshes. The last one always goes out. */
function endOfWait(name: string) {
  const { next } = joined.get(name)!

  joined.delete(name)

  if (next) deliver(next)
}

function send({ name, html, person, id }: Message) {
  const text = person ? html.replace(REFRESH_TAG, tag => `${tag} request-id="${person}"`) : html
  const event = eventOf('message', text, id)

  for (const listener of channels.get(name) ?? []) listener.send(event)
}

const eventOf = (name: string, data: string, id?: string) => `event: ${name}\n${id ? `id: ${id}\n` : ''}${data.split(/\r\n|\r|\n/).map(line => `data: ${line}\n`).join('')}\n`

/** One open page. */
function listen(name: string): Response {
  const encoder = new TextEncoder()
  let listener: Listener
  let timers: Array<ReturnType<typeof setTimeout>>

  const leave = () => {
    const all = channels.get(name)

    timers.forEach(clearTimeout)
    all?.delete(listener)

    if (!all?.size) channels.delete(name)
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        leave()

        // A phone without a network does not read. The server would wait for it before it stops.
        if (controller.desiredSize! < 1) controller.error(new Error('The browser does not read'))
        else controller.close()
      }

      const send = (event: string) => {
        if (controller.desiredSize! < -MOST_WAITING) return close()

        controller.enqueue(encoder.encode(event))
      }

      listener = { send, close }

      // A proxy closes a silent connection, and the browser uses it to find a dead one.
      timers = [setInterval(send, TIMES.ping, eventOf('ping', '')), setTimeout(close, TIMES.life + EXTRA_LIFE)]

      if (!channels.has(name)) channels.set(name, new Set())

      channels.get(name)!.add(listener)
      send(eventOf('open', JSON.stringify(TIMES)))
    },

    cancel: leave,
  })

  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' } })
}

/** How many pages listen to a channel in this process. */
export const listenersOf = (name: string) => channels.get(name)?.size ?? 0

async function connectCopies(config: NonNullable<PluginStart['config']>, sealer: Sealer) {
  const messenger = messengerOf(await config())

  if (!messenger) return

  const receive = (text: string) => {
    incoming = incoming.then(() => receiveText(text, sealer)).catch(error => console.error('A live change from another copy of the server failed', error))
  }

  // Texts can be lost before this, so the open pages update.
  const refreshAll = () => {
    for (const name of channels.keys()) deliver({ name, html: REFRESH_ALL, id: nextId() })
  }

  others = { ...startMessenger(messenger, receive, refreshAll), sealer }
}

export const server: Required<PluginServer> = {
  answer(name, _, file) {
    if (typeof name === 'string' && name) return listen(name)

    throw new TsugoError(`${file} must return the name of the channel, for example "orders", or a Response such as notFound()`)
  },

  /** From go.tsugo.dev/sdk/turbo. */
  receive(message) {
    const { name, html } = message as { name: string; html: string }

    share({ name, html, person: numberOf(personRequest()), id: nextId() })
  },

  async start(app) {
    assets = app.assets
    others = undefined

    if (app.config && app.sealer) await connectCopies(app.config, await app.sealer('tsugo turbo 1'))
  },

  stop() {
    others?.stop()

    for (const { timer } of joined.values()) clearTimeout(timer)

    joined.clear()

    for (const listener of [...channels.values()].flatMap(all => [...all])) listener.close()
  },
}
