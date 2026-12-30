import { afterEach, expect, spyOn, test } from 'bun:test'

import { withPerson } from '@tsugo/core/runtime/person'
import { createSealer } from '@tsugo/core/runtime/seal'
import { readSse, type SseEvent } from '@tsugo/core/runtime/sse'
import { Turbo } from '@tsugo/plugins/turbo/hub'
import { listenersOf, TIMES } from '@tsugo/plugins/turbo/listeners'
import type { Messenger } from '@tsugo/plugins/turbo/messenger'
import { answer, receive, start, stop } from '@tsugo/plugins/turbo/server'

const usual = { ...TIMES }

afterEach(() => {
  stop()

  Object.assign(TIMES, usual)
})

const request = new Request('http://localhost/')
const own = new Request('http://localhost/', { headers: { 'x-turbo-request-id': 'own-1' } })

const listen = (name: string) => answer(name, { request }, 'app/channels/a.ts') as Response

/** The events that arrived until now. */
function read(response: Response) {
  const events: SseEvent[] = []

  const ended = (async () => {
    for await (const event of readSse(response.body!)) events.push(event)
  })()

  const messages = () => events.filter(({ event }) => event === 'message').map(({ data }) => data)

  return { events, ended, messages }
}

test('a tag goes to the channel, and nobody makes the HTML when no page listens', async () => {
  let times = 0

  const Counted = () => {
    times++

    return <i>{times}</i>
  }

  start({ assets: { css: [], islands: {}, scripts: [] } })

  const send = (name: string) => Turbo.broadcast(name, <turbo-stream action="update" target="a"><template><Counted /></template></turbo-stream>)

  send('a')

  const pages = [read(listen('a')), read(listen('a')), read(listen('b'))]

  send('a')
  await Bun.sleep(10)

  expect(times).toBe(1)
  expect(pages.map(({ messages }) => messages())).toEqual([['<turbo-stream action="update" target="a"><template><i>1</i></template></turbo-stream>'], ['<turbo-stream action="update" target="a"><template><i>1</i></template></turbo-stream>'], []])

  // Each message has its own number, and it is the same for all.
  const [first, second] = pages.map(({ events }) => events.at(-1)!.id)

  expect(first).toMatch(/^[\da-f]{8}-\d+$/)
  expect(second).toBe(first!)
})

test('refreshes join, and the number of the person stays only when it is correct', async () => {
  TIMES.join = 20

  const page = read(listen('a'))
  const refresh = (from: Request) => withPerson(from, () => receive({ name: 'a', html: '<turbo-stream action="refresh"></turbo-stream>' }))
  const [plain, numbered] = ['<turbo-stream action="refresh"></turbo-stream>', '<turbo-stream request-id="own-1" action="refresh"></turbo-stream>']

  for (const from of [own, own, own]) refresh(from)

  await Bun.sleep(30)

  expect(page.messages()).toEqual([numbered, numbered])

  for (const from of [own, request]) refresh(from)

  await Bun.sleep(60)

  expect(page.messages()).toEqual([numbered, numbered, plain])

  // Nobody listens to it.
  receive({ name: 'other', html: plain })
})

test('a browser that does not read leaves, and also one that asks for no new connection', async () => {
  const silent = listen('a')

  expect(listenersOf('a')).toBe(1)

  for (let i = 0; i < 300; i++) receive({ name: 'a', html: `<b>${i}</b>` })

  expect(listenersOf('a')).toBe(0)
  await expect(silent.text()).rejects.toThrow('does not read')

  Object.assign(TIMES, { ping: 5, life: -60_000 + 40 })

  const page = read(listen('a'))

  await page.ended

  expect(page.events.map(({ event }) => event).slice(0, 2)).toEqual(['open', 'ping'])
  expect(listenersOf('a')).toBe(0)

  // The person closed the page.
  await listen('a').body!.cancel()

  expect(listenersOf('a')).toBe(0)
})

test('a server that stops ends all, and sends nothing after that', async () => {
  const page = read(listen('a'))
  const refresh = () => receive({ name: 'a', html: '<turbo-stream action="refresh"></turbo-stream>' })

  refresh()
  refresh()
  await Bun.sleep(5)
  stop()
  await page.ended

  expect(page.messages()).toHaveLength(1)
})

test('a mistake has a clear message', async () => {
  const log = spyOn(console, 'error').mockImplementation(() => {})
  const page = read(listen('a'))

  const Broken = (): never => {
    throw new Error('broken')
  }

  expect(() => Turbo.broadcast('', <br />)).toThrow('needs the name of a channel')
  expect(() => Turbo.broadcast('a', 'text' as never)).toThrow('needs a <turbo-stream>')
  expect(() => listen(undefined as never)).toThrow('app/channels/a.ts must return the name of the channel')

  Turbo.broadcast('a', <Broken />)
  await Bun.sleep(10)

  expect(log.mock.calls[0]![0]).toBe('Turbo.broadcast("a", …)')
  expect(page.messages()).toEqual([])

  log.mockRestore()
})

test('with other copies, each change goes out encrypted, and a text from outside is the name of a channel', async () => {
  const log = spyOn(console, 'error').mockImplementation(() => {})
  const sent: string[] = []
  let get: Parameters<Messenger['subscribe']>

  const messenger: Messenger = { publish: text => sent.push(text), subscribe: (...values) => void (get = values) }
  const sealer = (purpose: string) => createSealer({ now: 'a-secret-of-32-characters-or-more!' }, purpose)
  const [mine, wrong] = await Promise.all([sealer('tsugo turbo 1'), sealer('other')])
  const change = { name: 'a', html: '<b>two</b>', id: 'other-1' }

  await start({ assets: { css: [], islands: {}, scripts: [] }, config: async () => messenger, sealer })

  const page = read(listen('a'))

  // From Go, and for a channel that nobody listens to here.
  receive({ name: 'a', html: '<b>one</b>' })
  Turbo.broadcast('b', <i>secret</i>)

  await Bun.sleep(20)

  expect(page.messages()).toEqual(['<b>one</b>'])
  expect(sent).toHaveLength(2)
  expect(sent.join()).not.toContain('secret')
  expect(await mine.open(sent[1]!.replace('tsugo1.', ''))).toMatchObject({ name: 'b', html: '<i>secret</i>' })

  // Its own text, one of another copy, one with another secret, a trigger, and a new connection.
  for (const text of [sent[0]!, `tsugo1.${await mine.seal(change)}`, `tsugo1.${await wrong.seal(change)}`, 'a', '<b>evil</b>']) get![0](text)

  await Bun.sleep(20)

  expect(page.messages()).toEqual(['<b>one</b>', '<b>two</b>', '<turbo-stream action="refresh"></turbo-stream>'])
  expect(page.events.at(-2)!.id).toBe('other-1')
  expect(log.mock.calls.map(([text]) => text)).toEqual(['A copy of the server with another SESSION_SECRET sent a live change. This copy cannot read it.'])

  // A long message of Go does not go out after a short one.
  receive({ name: 'b', html: 'long'.repeat(500_000) })
  receive({ name: 'b', html: 'short' })

  await Bun.sleep(100)

  expect(sent.slice(2).map(text => text.length > 100_000)).toEqual([true, false])

  get![1]()
  await Bun.sleep(TIMES.join + 50)

  expect(page.messages()).toHaveLength(4)

  // Development can have no messenger.
  await start({ assets: { css: [], islands: {}, scripts: [] }, config: async () => undefined, sealer })
  receive({ name: 'a', html: '<b>alone</b>' })
  await Bun.sleep(20)

  expect(sent).toHaveLength(4)

  log.mockRestore()
})
