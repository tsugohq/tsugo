import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

import { openPort } from '@tsugo/core/adapters/port'
import { createSealer } from '@tsugo/core/runtime/seal'
import { listenersOf, TIMES } from '@tsugo/plugins/turbo/listeners'
import { answer, receive, socket as events, start, stop } from '@tsugo/plugins/turbo/server'
import { PURPOSE } from '@tsugo/plugins/turbo/socket'

import { makeApp, removeApps, serve } from '@test/app'
import { LIVE } from '@test/live'

const usual = { ...TIMES }
const SECRET = 'a-secret-of-32-characters-or-more!'
const sealer = (purpose: string) => createSealer({ now: SECRET }, purpose)

beforeAll(() => start({ assets: { css: [], islands: {}, scripts: [] }, sealer }))

afterEach(() => {
  stop()

  Object.assign(TIMES, usual)
})

afterAll(removeApps)

/** The side of the browser, without a network. */
function open() {
  const texts: string[] = []
  const state = { isClosed: false }
  const socket = { send: (text: string) => texts.push(text), close: () => void (state.isClosed = true) }

  void events!.open(socket)

  return { texts, state, socket, say: (text: string) => events!.message(socket, text) }
}

const ticketOf = async (name: string) => {
  const response = await answer(name, { request: new Request('http://localhost/', { headers: { accept: 'application/json' } }) }, 'app/channels/a.ts')

  expect(response.headers.get('cache-control')).toBe('no-store')

  return ((await response.json()) as { ticket: string }).ticket
}

const send = (name: string, html: string) => receive!({ name, html })

test('one connection has many channels, each one with its ticket', async () => {
  const { texts, state, socket, say } = open()
  const [first, second] = await Promise.all([ticketOf('team:a'), ticketOf('team:b')])

  expect(first).not.toContain('team')

  await say(`listen 1 ${first}`)
  await say(`listen 2 ${second}`)
  send('team:a', '<b>1\n2</b>')
  send('team:b', '<i>3</i>')
  send('team:c', '<i>4</i>')

  expect(texts.map(text => text.replace(/[\da-f]{8}-\d+/, 'id'))).toEqual(['open 300000 25000', 'listening 1', 'listening 2', 'message 1 id\n<b>1\n2</b>', 'message 2 id\n<i>3</i>'])

  await say('leave 1')
  await say('leave 9')

  expect([listenersOf('team:a'), listenersOf('team:b')]).toEqual([0, 1])

  // The person closed the tab.
  await events!.close(socket)
  await say('leave 2')

  expect([listenersOf('team:b'), state.isClosed]).toEqual([0, false])
})

test('a wrong ticket gives nothing, and the page can leave before its ticket is open', async () => {
  const { texts, say } = open()
  const other = await (await sealer('other')).seal({ name: 'team:a', until: Date.now() + 1000 })
  const late = await (await sealer(PURPOSE)).seal({ name: 'team:a', until: Date.now() - 1 })
  const good = await ticketOf('team:a')

  for (const [i, ticket] of [other, late, 'nothing'].entries()) await say(`listen ${i} ${ticket}`)

  expect(texts.slice(1)).toEqual(['ended 0', 'ended 1', 'ended 2'])

  const work = say(`listen 4 ${good}`)

  await say('leave 4')
  await work

  expect([texts.length, listenersOf('team:a')]).toEqual([4, 0])

  for (const text of ['', 'listen', 'listen 5', `listen x ${good}`, 'other 5', `listen 1234567890 ${good}`]) {
    const page = open()

    await page.say(text)

    expect(page.state.isClosed).toBe(true)
  }

  // The same number two times.
  const page = open()

  await page.say(`listen 1 ${good}`)
  await page.say(`listen 1 ${good}`)

  expect([page.state.isClosed, listenersOf('team:a')]).toEqual([true, 0])
})

test('one connection has a limit of channels, also with one good ticket', async () => {
  const { texts, say, state } = open()
  const good = await ticketOf('team:a')

  for (let i = 0; i < 205; i++) await say(`listen ${i} ${good}`)

  expect([listenersOf('team:a'), texts.at(-1), state.isClosed]).toEqual([200, 'ended 204', false])

  await say('leave 0')
  await say(`listen 300 ${good}`)

  expect(texts.at(-1)).toBe('listening 300')
})

test('a channel ends if the page does not ask again, and a connection without a channel closes', async () => {
  Object.assign(TIMES, { ping: 15, life: -60_000 + 25 })

  const { texts, state, say } = open()

  await say(`listen 1 ${await ticketOf('team:a')}`)
  await Bun.sleep(100)

  expect(texts.filter(text => text !== 'ping')).toEqual(['open -59975 15', 'listening 1', 'ended 1'])
  expect(texts).toContain('ping')
  expect(state.isClosed).toBe(true)
})

/** A person with a browser: it keeps the cookie, and has a WebSocket. */
async function person(copy: Awaited<ReturnType<typeof copyOf>>) {
  const origin = copy.server.url.origin
  const texts: string[] = []
  const socket = new WebSocket(`${origin.replace('http', 'ws')}/_channels`, { headers: { origin } } as never)

  socket.addEventListener('message', ({ data }) => texts.push(data as string))

  await new Promise(resolve => socket.addEventListener('open', resolve))

  let cookie = ''

  const post = async (path: string, values: Record<string, string> = {}) => {
    const response = await fetch(origin + path, { method: 'POST', headers: { cookie }, body: new URLSearchParams(values), redirect: 'manual' })

    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
  }

  const ask = (at = origin) => fetch(`${at}/_channels/chat`, { headers: { cookie, accept: 'application/json' }, redirect: 'manual' })

  const listen = async (key: number, at?: string) => {
    socket.send(`listen ${key} ${((await (await ask(at)).json()) as { ticket: string }).ticket}`)

    await Bun.sleep(30)
  }

  return { socket, post, ask, listen, messages: () => texts.filter(text => text.startsWith('message')).map(text => `${text.split(' ')[1]} ${/said \w+/.exec(text)?.[0]}`) }
}

async function copyOf() {
  const { answer, socketFor, leave } = await serve(await makeApp(LIVE))
  const server = openPort({ port: 0, hostname: 'localhost', idleTimeout: 0, fetch: answer, socketFor })

  return { server, close: () => Promise.all([leave(), server.stop(true)]) }
}

test('after another person enters in the same tab, the open connection gives only the channels of that person', async () => {
  const [copy, other] = await Promise.all([copyOf(), copyOf()])
  const [ana, bia] = await Promise.all([person(copy), person(copy)])

  expect((await ana.ask()).status).toBe(302)

  await ana.post('/enter', { team: 'red' })
  await bia.post('/enter', { team: 'blue' })
  await ana.listen(1)

  // The WebSocket is on one copy of the server, and the other one made the ticket.
  await bia.listen(1, other.server.url.origin)
  await ana.post('/chat', { text: 'said red' })
  await bia.post('/chat', { text: 'said blue' })
  await Bun.sleep(50)

  expect([ana.messages(), bia.messages()]).toEqual([['1 said red'], ['1 said blue']])

  // The page changes, and its connection stays.
  await ana.post('/leave')

  expect((await ana.ask()).status).toBe(302)

  ana.socket.send('leave 1')
  await ana.post('/enter', { team: 'blue' })
  await ana.listen(2)
  await bia.post('/chat', { text: 'said again' })
  await Bun.sleep(50)

  expect(ana.messages()).toEqual(['1 said red', '2 said again'])

  await Promise.all([copy.close(), other.close()])
})
