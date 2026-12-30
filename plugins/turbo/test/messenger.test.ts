import { afterEach, beforeEach, expect, type Mock, spyOn, test } from 'bun:test'

import Turbo, * as All from '@tsugo/plugins/turbo'
import { type Messenger, messengerOf, startMessenger, WAITS } from '@tsugo/plugins/turbo/messenger'
import { ndb } from '@tsugo/plugins/turbo/ndb'
import { redis } from '@tsugo/plugins/turbo/redis'

const usual = { ...WAITS }

let log: Mock<typeof console.error>

beforeEach(() => {
  Object.assign(WAITS, { again: 10, publish: 30 })

  log = spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  Object.assign(WAITS, usual)

  log.mockRestore()
})

/** Starts a messenger, and keeps what it brings. */
function open(messenger: Messenger) {
  const texts: string[] = []
  const seen = { connected: 0 }

  return { texts, seen, ...startMessenger(messenger, text => void texts.push(text), () => void seen.connected++) }
}

test('the default export has the two functions, or nothing', () => {
  const messenger = { publish: () => {}, subscribe: () => {} }

  expect(messengerOf(undefined)).toBeUndefined()
  expect(messengerOf(messenger)).toBe(messenger)
  expect(() => messengerOf({ publish: () => {} })).toThrow('config/turbo.ts must have a default export with "publish" and "subscribe"')
})

test('after an error it subscribes again, and an old subscription brings nothing', async () => {
  const given: Array<{ receive: (text: string) => void; connected: () => void; signal: AbortSignal }> = []

  const one = open({
    publish: () => {},

    subscribe(receive, connected, signal) {
      given.push({ receive, connected, signal })

      if (given.length < 4) throw new Error('lost')

      connected()
    },
  })

  await Bun.sleep(80)

  expect(given).toHaveLength(4)
  expect(log).toHaveBeenCalledTimes(1)

  given[0]!.receive('old')
  given[0]!.connected()
  given[3]!.receive('new')

  expect(one.texts).toEqual(['new'])
  expect(one.seen.connected).toBe(1)

  one.stop()

  expect(given[3]!.signal.aborted).toBe(true)
})

test('the order stays, and a messenger that does not answer stops nothing', async () => {
  const sent: string[] = []

  const one = open({
    async publish(text) {
      await (text === 'never' ? new Promise(() => {}) : Bun.sleep(text === 'slow' ? 10 : 0))

      sent.push(text)
    },

    subscribe: () => {},
  })

  for (const text of ['slow', 'fast', 'never', 'last']) one.publish(() => text)

  await Bun.sleep(100)

  expect(sent).toEqual(['slow', 'fast', 'last'])
  expect(log.mock.calls.map(([text]) => String(text).slice(0, 34))).toEqual(['config/turbo.ts: "publish" failed,'])

  // During a long problem, only some texts wait.
  one.publish(() => 'never')

  for (let i = 0; i < 500; i++) one.publish(() => `${i}`)

  await Bun.sleep(150)

  expect(sent).toHaveLength(3 + 199)

  one.stop()
})

/** Redis with the parts of the client that tsugo uses. */
function fakeRedis() {
  type Listener = Awaited<ReturnType<Parameters<typeof redis>[0]['duplicate']>> & { channel?: string; receive?: (text: string) => void; isClosed?: boolean }

  const listeners: Listener[] = []

  return {
    listeners,

    async publish(channel: string, text: string) {
      for (const one of listeners) if (one.channel === channel) one.receive?.(text)
    },

    async duplicate() {
      const one: Listener = {
        connected: false,
        onconnect: null,
        onclose: null,

        async subscribe(channel, receive) {
          one.onconnect?.()

          Object.assign(one, { channel, receive })
        },

        close: () => void Object.assign(one, { isClosed: true, receive: undefined }),
      }

      listeners.push(one)

      return one
    },
  }
}

test('Redis: each app has its channel, and a new connection subscribes again', async () => {
  const client = fakeRedis()
  const [ana, bia, other] = [open(redis(client, { name: 'shop' })), open(redis(client, { name: 'shop' })), open(redis(client, { name: 'blog' }))]

  await Bun.sleep(5)

  ana.publish(() => 'one')

  await Bun.sleep(5)

  expect([ana.texts, bia.texts, other.texts]).toEqual([['one'], ['one'], []])

  // Bun connects again, without a subscription.
  client.listeners[0]!.onconnect!()
  client.listeners[1]!.onclose!(new Error('closed'))

  await Bun.sleep(40)

  bia.publish(() => 'two')

  await Bun.sleep(5)

  expect([ana.texts, bia.texts]).toEqual([['one', 'two'], ['one', 'two']])
  expect([ana.seen.connected, bia.seen.connected]).toEqual([2, 2])

  for (const one of [ana, bia, other]) one.stop()

  await Bun.sleep(5)

  expect(client.listeners.map(({ isClosed }) => isClosed)).toEqual([true, true, true, true, true])
})

/** ndb with the parts of the client that tsugo uses. */
function fakeNdb() {
  const streams: Record<string, Array<{ id: string; doc: object }>> = {}
  const state = { isDown: false }

  const stream = (name: string) => ({
    async append(doc: object) {
      const all = (streams[name] ??= [])

      all.push({ id: String(all.length + 1), doc })
    },

    async read({ after, signal }: { after: string; signal: AbortSignal }) {
      for (;;) {
        signal.throwIfAborted()

        if (state.isDown) throw new Error('down')

        const next = (streams[name] ?? []).filter(({ id }) => Number(id) > Number(after))

        if (next.length) return next

        await Bun.sleep(1)
      }
    },

    async revRange() {
      if (state.isDown) throw new Error('down')

      if (!streams[name]) throw Object.assign(new Error('unknown'), { code: 'unknown_collection' })

      return streams[name].slice(-1)
    },
  })

  return { streams, state, stream }
}

test('ndb: all the copies get each text one time, from the moment that they listen', async () => {
  const client = fakeNdb()
  const ana = open(ndb(client, { name: 'shop' }))

  await Bun.sleep(5)

  ana.publish(() => 'one')

  await Bun.sleep(10)

  const bia = open(ndb(client, { name: 'shop' }))

  await Bun.sleep(10)

  bia.publish(() => 'two')

  await Bun.sleep(10)

  expect([ana.texts, bia.texts, Object.keys(client.streams)]).toEqual([['one', 'two'], ['two'], ['turbo_shop']])

  client.state.isDown = true

  await Bun.sleep(30)

  client.state.isDown = false

  await Bun.sleep(30)

  ana.publish(() => 'three')

  await Bun.sleep(10)

  expect([ana.texts.at(-1), bia.texts, ana.seen.connected]).toEqual(['three', ['two', 'three'], 2])

  ana.stop()
  bia.stop()
})

test('each way to import gives the same functions', () => {
  const functions = { broadcast: Turbo.broadcast, ndb, redis }

  expect(Turbo).toEqual(functions)
  expect(All.Turbo).toBe(Turbo)
  expect(All).toMatchObject(functions)
})
