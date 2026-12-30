import type { ReactElement } from 'react'

import { TsugoError } from '@tsugo/core/errors'
import type { PluginServer, PluginStart } from '@tsugo/core/plugin'
import type { Assets } from '@tsugo/core/runtime/assets'
import { isJsx, partToHtml } from '@tsugo/core/runtime/jsx'
import { personRequest } from '@tsugo/core/runtime/person'
import type { Sealer } from '@tsugo/core/runtime/seal'
import { closeAll, isHeard, type Message, namesOfAll, sendToAll, TIMES } from '@tsugo/plugins/turbo/listeners'
import { messengerOf, startMessenger } from '@tsugo/plugins/turbo/messenger'
import { ndb } from '@tsugo/plugins/turbo/ndb'
import { redis } from '@tsugo/plugins/turbo/redis'
import { closeSockets, PURPOSE, socket, ticketFor, useSealer } from '@tsugo/plugins/turbo/socket'
import { eventsOf } from '@tsugo/plugins/turbo/sse'

const REFRESH = /^\s*<turbo-stream(?=[^>]*\saction=["']?refresh\b)[^>]*>\s*(?:<template>\s*<\/template>\s*)?<\/turbo-stream>\s*$/
const REFRESH_TAG = /<turbo-stream(?=[^>]*\saction=["']?refresh\b)(?![^>]*\srequest-id=)/g

/** The start of a message of tsugo between two copies of the server. All other texts are the name of a channel. */
const SEALED = 'tsugo1.'
const REFRESH_ALL = '<turbo-stream action="refresh"></turbo-stream>'

/** The number of this process and of the message. During a new connection the browser can get the same one two times. */
const start = crypto.randomUUID().slice(0, 8)
let count = 0

const nextId = () => `${start}-${++count}`

let assets: Assets = { css: [], islands: {}, scripts: [] }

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
  if (!isHeard(name) && !others) return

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

  if (!isHeard(name)) return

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

  sendToAll(name, text, id)
}

async function connectCopies(config: NonNullable<PluginStart['config']>, sealer: Sealer) {
  const messenger = messengerOf(await config())

  if (!messenger) return

  const receive = (text: string) => {
    incoming = incoming.then(() => receiveText(text, sealer)).catch(error => console.error('A live change from another copy of the server failed', error))
  }

  // Texts can be lost before this, so the open pages update.
  const refreshAll = () => {
    for (const name of namesOfAll()) deliver({ name, html: REFRESH_ALL, id: nextId() })
  }

  others = { ...startMessenger(messenger, receive, refreshAll), sealer }
}

export const server: Required<PluginServer> = {
  answer(name, { request }, file) {
    if (typeof name !== 'string' || !name) throw new TsugoError(`${file} must return the name of the channel, for example "orders", or a Response such as notFound()`)

    return request.headers.get('accept')?.startsWith('application/json') ? ticketFor(name) : eventsOf(name)
  },

  socket,

  /** From go.tsugo.dev/sdk/turbo. */
  receive(message) {
    const { name, html } = message as { name: string; html: string }

    share({ name, html, person: numberOf(personRequest()), id: nextId() })
  },

  async start(app) {
    assets = app.assets
    others = undefined

    useSealer(await app.sealer?.(PURPOSE))

    if (app.config && app.sealer) await connectCopies(app.config, await app.sealer('tsugo turbo 1'))
  },

  stop() {
    others?.stop()

    for (const { timer } of joined.values()) clearTimeout(timer)

    joined.clear()

    closeSockets()
    closeAll()
  },
}
