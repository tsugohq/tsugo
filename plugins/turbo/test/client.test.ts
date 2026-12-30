import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, type Mock, spyOn, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'

import { HOT, ISLANDS, KEEP, LOCATION, PAGE } from '@tsugo/core/client/events'
import { blockLine } from '@tsugo/plugins/turbo/client/line'
import { PROGRESS_BAR } from '@tsugo/plugins/turbo/progress_bar'

/** Sends an event as Turbo does, and tells if the plugin stopped it. */
function send(name: string, detail: object = {}, target: EventTarget = document) {
  const event = new CustomEvent(name, { detail, bubbles: true, cancelable: true })

  target.dispatchEvent(event)

  return event.defaultPrevented
}

/** The number of times that an event arrives. */
function count(target: EventTarget, name: string) {
  const seen = { times: 0 }

  target.addEventListener(name, () => void seen.times++)

  return seen
}

const find = <T extends HTMLElement>(name: string) => document.querySelector<T>(name)!

const island = (name: string, value: string, children = '') => `<tsugo-island data-name="${name}" data-props='{"value":"${value}"}'>${children && `<tsugo-slot>${children}</tsugo-slot>`}</tsugo-island>`

const elementFrom = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.firstElementChild as HTMLElement

const change = (old: Element, next?: Element) => send('turbo:before-morph-element', { currentElement: old, newElement: next }, old)

const attribute = (name: string, attributeName: string) => send('turbo:before-morph-attribute', { attributeName, mutationType: 'update' }, find(name))

beforeAll(async () => {
  const { setTimeout, clearTimeout, queueMicrotask } = globalThis

  GlobalRegistrator.register({ url: 'http://localhost/first' })
  Object.assign(globalThis, { setTimeout, clearTimeout, queueMicrotask })

  await import('@tsugo/plugins/turbo/client/main')
})

afterAll(() => GlobalRegistrator.unregister())

beforeEach(async () => {
  document.body.innerHTML = '<p id="server"></p>'

  send('turbo:render', { renderMethod: 'replace' })

  await Bun.sleep(5)
})

test('the policy permits the exact style of Turbo, and the hot reload does not remove it', () => {
  const style = document.head.querySelector('style')!

  expect(style.textContent).toBe(PROGRESS_BAR)
  expect(style.hasAttribute(KEEP)).toBe(true)

  style.remove()
  send('turbo:load')

  expect(style.isConnected).toBe(true)

  document.dispatchEvent(new Event(HOT))
})

test('new and old islands start and stop, and other changes do nothing', async () => {
  const islands = count(document, ISLANDS)

  document.body.append(document.createElement('p'), 'text')

  await Bun.sleep(5)

  expect(islands.times).toBe(0)

  document.body.append(elementFrom(`<div>${island('a', '1')}</div>`))

  await Bun.sleep(5)

  expect(islands.times).toBe(1)

  document.body.lastElementChild!.remove()

  await Bun.sleep(5)

  expect(islands.times).toBe(2)
})

test('an island gets its new props and children, and React changes the rest', async () => {
  document.body.innerHTML = `<main>${island('a', '1', '<b>one</b>')}</main>`

  send('turbo:before-cache')

  const old = find('tsugo-island')

  expect([old.dataset.copy, old.dataset.children]).toEqual(['', '<b>one</b>'])
  expect(change(old, elementFrom(island('a', '2', '<b>two</b>')))).toBe(true)
  expect(old.dataset.props).toBe('{"value":"2"}')

  // Another island in the same place is a new element.
  expect(change(old, elementFrom(island('b', '3')))).toBe(true)

  await Bun.sleep(5)

  expect(old.isConnected).toBe(false)
  expect(find('tsugo-island').dataset.name).toBe('b')
  expect(change(find('tsugo-island'))).toBe(false)
})

test('a refresh keeps the modal of an island, and removes what the server removed', () => {
  const modal = document.createElement('div')
  const pages = count(document, PAGE)

  document.body.append(modal)
  send('turbo:before-render', { renderMethod: 'morph' })

  expect(modal.id).toBe('tsugo-added-0')
  expect(change(modal)).toBe(true)
  expect(change(find('#server'))).toBe(false)

  send('turbo:render', { renderMethod: 'morph' })

  expect(modal.hasAttribute('id')).toBe(false)
  expect(change(modal)).toBe(true)
  expect(pages.times).toBe(1)
})

test('a refresh keeps the text of the person, but not in the form that they sent', () => {
  document.body.innerHTML = '<form><input id="in" value="old"></form><input id="out" value="old">'

  for (const name of ['#in', '#out']) {
    expect(attribute(name, 'value')).toBe(false)

    find<HTMLInputElement>(name).value = 'new'

    expect(attribute(name, 'value')).toBe(true)
    expect(attribute(name, 'class')).toBe(false)
  }

  const formSubmission = { formElement: find('form') }

  send('turbo:submit-end', { success: true, fetchResponse: { redirected: false }, formSubmission })

  expect(attribute('#in', 'value')).toBe(true)

  send('turbo:submit-end', { success: true, fetchResponse: { redirected: true, response: new Response(null, { headers: { 'x-tsugo-errors': 'true' } }) }, formSubmission })

  expect(attribute('#in', 'value')).toBe(true)

  send('turbo:submit-end', { success: true, fetchResponse: { redirected: true, response: new Response() }, formSubmission })

  expect([attribute('#in', 'value'), attribute('#out', 'value')]).toEqual([false, true])

  send('turbo:render', { renderMethod: 'morph' })

  expect(attribute('#in', 'value')).toBe(true)
})

/** Turbo gives the function that changes the frame, and a part of the plugin can put another one there. */
function rendersAsUsual(frame: Element, html: string): boolean {
  let isUsual = false

  const detail = {
    newFrame: elementFrom(html),

    render: (...parts: Element[]) => {
      isUsual = parts.length === 2
    },
  }

  send('turbo:before-frame-render', detail, frame)
  detail.render(frame, detail.newFrame)

  return isUsual
}

test('a form with errors changes only the different parts, one time', () => {
  document.body.innerHTML = '<turbo-frame id="list"></turbo-frame>'

  const { navigator } = (window as unknown as { Turbo: { session: { navigator: { currentVisit?: { refresh?: object } } } } }).Turbo.session
  const answer = (headers: Record<string, string>) => send('turbo:before-fetch-response', { fetchResponse: { response: new Response(null, { headers }) } })

  /** True if Turbo changes the frame as usual, and not only the different parts. */
  const isUsual = () => rendersAsUsual(find('turbo-frame'), '<turbo-frame></turbo-frame>')

  const refreshOf = () => {
    navigator.currentVisit = {}
    send('turbo:visit')

    return navigator.currentVisit.refresh
  }

  answer({ 'x-tsugo-errors': 'true' })

  expect([isUsual(), isUsual()]).toEqual([false, true])

  answer({ 'x-tsugo-errors': 'true' })

  expect([refreshOf(), refreshOf()]).toEqual([{ method: 'morph', scroll: 'preserve' }, undefined])

  answer({})

  expect([isUsual(), refreshOf()]).toEqual([true, undefined])

  navigator.currentVisit = undefined
})

test('a form that waits for its answer does not go again, but a filter does', () => {
  document.body.innerHTML = '<form id="post" method="post"></form><form id="get"></form>'

  const isStopped = (name: string) => {
    const event = new Event('submit', { bubbles: true, cancelable: true })

    // Turbo must not send it in this test.
    find(name).addEventListener('submit', event => event.stopImmediatePropagation(), { once: true })
    find(name).dispatchEvent(event)

    return event.defaultPrevented
  }

  expect(isStopped('#post')).toBe(false)

  for (const name of ['#post', '#get']) find(name).setAttribute('aria-busy', 'true')

  expect([isStopped('#post'), isStopped('#get')]).toEqual([true, false])
})

test('a form in a frame says the address of the frame', () => {
  document.body.innerHTML = '<form id="out"></form><turbo-frame id="a" src="/notes/1/edit" disabled><form id="in"></form></turbo-frame>'

  const from = (name: string, method: string) => {
    const headers: Record<string, string> = {}

    send('turbo:before-fetch-request', { fetchOptions: { method, headers } }, find(name))

    return headers['x-tsugo-from']
  }

  expect([from('#in', 'POST'), from('#out', 'POST'), from('#in', 'GET')]).toEqual(['http://localhost/notes/1/edit', location.href, undefined])
})

test('a redirect to a page without the frame opens the page, and a mistake stays', () => {
  document.body.innerHTML = '<turbo-frame id="a" src="/first" disabled></turbo-frame>'

  const visits: unknown[] = []
  const visit = (address: string, { action }: { action: string }) => void visits.push([address, action])

  const answer = (url: string, redirected: boolean) => send('turbo:frame-missing', { response: { url, redirected }, visit }, find('#a'))

  expect(answer('http://localhost/enter', false)).toBe(false)
  expect(find('#a').hasAttribute('src')).toBe(true)

  expect(answer('http://localhost/enter', true)).toBe(true)
  expect(answer(location.href, true)).toBe(true)

  expect(visits).toEqual([['http://localhost/enter', 'advance'], [location.href, 'replace']])
  expect(find('#a').hasAttribute('src')).toBe(false)
})

test('a frame of a complete page brings only its address', async () => {
  document.body.innerHTML = '<turbo-frame id="a" src="/first" disabled><b>old</b></turbo-frame>'

  const frame = find<HTMLElement & { src: string }>('#a')

  expect(rendersAsUsual(frame, '<turbo-frame id="a">new</turbo-frame>')).toBe(true)
  expect(rendersAsUsual(frame, '<turbo-frame id="a" src="/first">Loading</turbo-frame>')).toBe(true)
  expect(rendersAsUsual(frame, '<turbo-frame id="a" src="/box">Loading</turbo-frame>')).toBe(false)

  await Bun.sleep(5)

  expect(frame.getAttribute('src')).toBe('/box')
  expect(frame.textContent).toBe('old')
})

test('a frame in a morph loads again one time, after the request that waits', async () => {
  document.body.innerHTML = '<turbo-frame id="a" src="/box" refresh="morph" disabled></turbo-frame><turbo-frame id="b" src="/box" disabled></turbo-frame>'

  const frame = find<HTMLElement & { reload: () => Promise<void> }>('#a')
  const reload = spyOn(frame, 'reload').mockResolvedValue()

  // Without refresh="morph", with another address, and without an address, the new frame replaces the old one.
  expect(change(find('#b'), elementFrom('<turbo-frame id="b" src="/box"></turbo-frame>'))).toBe(false)
  expect(change(frame, elementFrom('<turbo-frame id="a" src="/other"></turbo-frame>'))).toBe(false)
  expect(change(frame, elementFrom('<turbo-frame id="a">text</turbo-frame>'))).toBe(false)

  frame.setAttribute('busy', '')

  for (let i = 0; i < 3; i++) expect(change(frame, elementFrom('<turbo-frame id="a" src="http://localhost/box"></turbo-frame>'))).toBe(true)

  await Bun.sleep(200)

  expect(reload).toHaveBeenCalledTimes(0)

  frame.removeAttribute('busy')

  await Bun.sleep(200)

  expect(reload).toHaveBeenCalledTimes(1)
})

test('the server knows why Turbo asks for a page', () => {
  const visitOf = (headers: Record<string, string>) => {
    send('turbo:before-fetch-request', { fetchOptions: { headers } })

    return headers['x-tsugo-visit']
  }

  expect([visitOf({}), visitOf({ 'Turbo-Frame': 'list' }), visitOf({ 'X-Sec-Purpose': 'prefetch', 'Turbo-Frame': 'list' })]).toEqual(['page', 'frame', 'prefetch'])
})

test('an address outside opens, but not while the pointer is only on the link', () => {
  const opened: string[] = []
  const answer = (headers: Record<string, string>) => new Response(null, { status: 204, headers })
  const receive = (response: Response) => send('turbo:before-fetch-response', { fetchResponse: { response } })

  Object.defineProperty(location, 'assign', { value: (address: string) => opened.push(address), configurable: true })

  expect(receive(answer({}))).toBe(false)
  expect(receive(answer({ 'x-tsugo-go': 'https://pay.example.com/1', 'x-tsugo-visit': 'page' }))).toBe(true)
  expect(opened).toEqual(['https://pay.example.com/1'])

  const early = answer({ 'x-tsugo-go': 'https://pay.example.com/2', 'x-tsugo-visit': 'prefetch' })

  expect(receive(early)).toBe(true)
  expect(opened).toHaveLength(1)

  receive(early)

  expect(opened).toEqual(['https://pay.example.com/1', 'https://pay.example.com/2'])
})

test('the islands know the new address, and "back" on the same page does not arrive at Turbo', () => {
  const { restorationIdentifier } = (window as unknown as { Turbo: { session: { history: { restorationIdentifier: string } } } }).Turbo.session.history
  const addresses = count(window, LOCATION)
  const later = count(window, 'popstate')

  send('turbo:load')

  expect(addresses.times).toBe(1)

  dispatchEvent(new PopStateEvent('popstate', { state: { turbo: { restorationIdentifier } } }))

  expect([addresses.times, later.times]).toEqual([2, 0])
})

test('a screen reader gets the title of a new page, but not of the first one or of a refresh', async () => {
  const announcer = () => document.querySelector('tsugo-announcer')

  document.title = 'Orders'

  send('turbo:load')

  expect(announcer()).toBeNull()

  history.pushState(null, '', '/orders')
  send('turbo:load')

  expect(announcer()!.getAttribute('role') ?? announcer()!.role).toBe('status')

  await Bun.sleep(130)

  expect(announcer()!.textContent).toBe('Orders')

  send('turbo:load')

  expect(document.querySelectorAll('tsugo-announcer')).toHaveLength(1)

  send('turbo:before-cache')

  expect(announcer()).toBeNull()
})

type Turbo = { visit: (address: string, options: { refresh: object }) => void; recentRequests: Set<string>; navigator: { currentVisit?: object } }

let turbo: Turbo
let visits: Mock<Turbo['visit']>

const encoder = new TextEncoder()
const oldFetch = globalThis.fetch

type Connection = { path: string; send: (event: string, data?: string, id?: string) => void; end: () => void; isStopped: () => boolean }

let connections: Connection[] = []
let answer: (() => Response) | undefined

/** The server, without a network. */
const serverFetch = ((path: string, { signal }: { signal: AbortSignal }) => {
  if (answer) return Promise.resolve(answer())

  let controller: ReadableStreamDefaultController<Uint8Array>

  const body = new ReadableStream<Uint8Array>({
    start(own) {
      controller = own
    },
  })

  signal.addEventListener('abort', () => controller.error(signal.reason))

  connections.push({
    path,
    send: (event, data = '', id = '') => controller.enqueue(encoder.encode(`event: ${event}\nid: ${id}\ndata: ${data}\n\n`)),
    end: () => controller.close(),
    isStopped: () => signal.aborted,
  })

  return Promise.resolve({ ok: true, status: 200, type: 'basic', body } as Response)
}) as unknown as typeof fetch

const times = (life = 60_000, ping = 60_000) => JSON.stringify({ life, ping })
const channel = () => document.querySelector('turbo-channel')!
const isConnected = () => channel().hasAttribute('connected')
const append = (text: string) => `<turbo-stream action="append" target="list"><template><p>${text}</p></template></turbo-stream>`
const list = () => [...document.querySelectorAll('#list p')].map(({ textContent }) => textContent)

async function open(name = 'orders', life?: number, ping?: number) {
  document.body.innerHTML = `<div id="list"></div><turbo-channel name="${name}"></turbo-channel>`

  await Bun.sleep(5)

  connections[0]!.send('open', times(life, ping))

  await Bun.sleep(5)
}

type Line = { address: string; sent: string[]; say: (text: string) => void; end: () => void }

let lines: Line[] = []
let isRefused = false

/** A WebSocket without a network. A proxy can refuse it. */
class TestSocket {
  static readonly OPEN = 1

  readyState = 1
  readonly sent: string[] = []
  readonly #listeners = new Map<string, (event: object) => void>()

  constructor(address: URL) {
    const line = { address: address.href, sent: this.sent, say: (text: string) => this.#listeners.get('message')?.({ data: text }), end: () => this.close() }

    lines.push(line)
    setTimeout(() => (isRefused ? this.close() : line.say('open 60000 60000')))
  }

  send(text: string) {
    this.sent.push(text)
  }

  close() {
    if (this.readyState === 3) return

    this.readyState = 3
    this.#listeners.get('close')?.({})
  }

  addEventListener(name: string, listener: (event: object) => void) {
    this.#listeners.set(name, listener)
  }

  removeEventListener(name: string) {
    this.#listeners.delete(name)
  }
}

describe('channels with a WebSocket', () => {
  const oldSocket = globalThis.WebSocket
  let asked: string[] = []

  const ticketFetch = ((path: string, { headers }: { headers: { accept: string } }) => {
    asked.push(`${path} ${headers.accept}`)

    if (answer) return Promise.resolve(answer())

    return Promise.resolve(Response.json({ ticket: `for-${path.split('/').at(-1)}` }))
  }) as unknown as typeof fetch

  const show = (state: string) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    send('visibilitychange')
  }

  const page = async (...names: string[]) => {
    document.body.innerHTML = `<div id="list"></div>${names.map(name => `<turbo-channel name="${name}"></turbo-channel>`).join('')}`

    await Bun.sleep(10)
  }

  const states = () => [...document.querySelectorAll('turbo-channel')].map(element => element.hasAttribute('connected'))

  /** The server accepts all the tickets that it did not see. */
  const accept = (line: Line, life?: number) => {
    if (life) line.say(`open ${life} 60000`)

    for (const text of line.sent) if (text.startsWith('listen ')) line.say(`listening ${text.split(' ')[1]}`)
  }

  beforeAll(() => {
    turbo = (window as unknown as { Turbo: { session: Turbo } }).Turbo.session
    visits = spyOn(turbo, 'visit').mockImplementation(() => {})
    globalThis.fetch = ticketFetch
    globalThis.WebSocket = TestSocket as unknown as typeof WebSocket
  })

  afterEach(async () => {
    document.body.innerHTML = ''

    await Bun.sleep(5)
    lines.at(-1)?.end()

    lines = []
    asked = []
    answer = undefined

    visits.mockClear()
  })

  afterAll(() => {
    globalThis.fetch = oldFetch
    globalThis.WebSocket = oldSocket

    visits.mockRestore()
  })

  test('all the channels of the tab use one connection, also after the page changes', async () => {
    await page('orders', 'rooms/7')

    const [line] = lines as [Line]

    expect(line.address).toBe('ws://localhost/_channels')
    expect(asked).toEqual(['/_channels/orders application/json', '/_channels/rooms/7 application/json'])
    expect(states()).toEqual([false, false])

    accept(line)

    const keys = line.sent.map(text => text.split(' ')[1]!)

    expect(line.sent).toEqual([`listen ${keys[0]} for-orders`, `listen ${keys[1]} for-7`])
    expect(states()).toEqual([true, true])

    line.say(`message ${keys[0]} w-1\n${append('one\ntwo')}`)
    line.say(`message ${keys[1]} w-1\n${append('one\ntwo')}`)
    line.say(`message 999 w-2\n${append('old page')}`)
    line.say('ping')
    await Bun.sleep(20)

    // The two channels brought the same message, and the last one is from a page that is not open now.
    expect(list()).toEqual(['one\ntwo'])

    await page('other')
    accept(line)

    expect(lines).toHaveLength(1)
    expect(line.sent.slice(2).map(text => text.replace(/\d+/, 'n'))).toEqual(['listen n for-other', 'leave n', 'leave n'])
    expect([states(), visits.mock.calls.length]).toEqual([[true], 0])
  })

  test('it asks again before the time ends, and the old channel leaves after the new one', async () => {
    await page()
    await page('orders')

    accept(lines[0]!, 30)
    await Bun.sleep(50)

    expect(asked).toHaveLength(2)
    expect(lines[0]!.sent.map(text => text.split(' ')[0])).toEqual(['listen', 'listen'])
    expect([states(), visits.mock.calls.length]).toEqual([[true], 0])
  })

  test('a lost connection, a channel that the server ends, and a hidden tab', async () => {
    await page('orders')
    accept(lines[0]!)
    lines[0]!.end()

    expect(states()).toEqual([true])
    await Bun.sleep(5)
    expect(states()).toEqual([false])

    dispatchEvent(new Event('online'))
    await Bun.sleep(10)
    accept(lines[1]!)
    await Bun.sleep(170)

    // Messages can be lost, so the page updates.
    expect([states(), visits.mock.calls.length]).toEqual([[true], 1])

    lines[1]!.say(`ended ${lines[1]!.sent[0]!.split(' ')[1]}`)
    await Bun.sleep(5)

    expect(states()).toEqual([false])

    dispatchEvent(new Event('online'))
    await Bun.sleep(10)
    accept(lines[1]!)

    await Bun.sleep(170)

    expect([states(), lines.length, visits.mock.calls.length]).toEqual([[true], 2, 2])

    show('hidden')
    await Bun.sleep(10)

    // The connection closed too.
    expect(states()).toEqual([false])

    show('visible')
    await Bun.sleep(10)

    expect(lines).toHaveLength(3)
  })

  test('a silent connection ends', async () => {
    await page('orders')
    lines[0]!.say('open 60000 10')
    accept(lines[0]!)
    await Bun.sleep(40)

    expect(states()).toEqual([false])
  })

  test('during a deploy, the old version of the server can answer with events', async () => {
    const text = `event: open\ndata: ${times()}\n\nid: old-1\ndata: ${append('from the old one')}\n\n`
    const body = new ReadableStream<Uint8Array>({ start: controller => controller.enqueue(encoder.encode(text)) })

    answer = () => ({ ok: true, status: 200, type: 'basic', headers: new Headers({ 'content-type': 'text/event-stream' }), body }) as Response

    await page('orders')
    await Bun.sleep(20)

    expect([states(), list(), lines[0]!.sent]).toEqual([[true], ['from the old one'], []])
  })

  test('if a proxy does not permit it, the channel uses HTTP', async () => {
    isRefused = true

    await page('orders')
    await Bun.sleep(5)

    expect(asked).toEqual(['/_channels/orders application/json', '/_channels/orders text/event-stream'])

    await page('other')

    expect([lines.length, asked.at(-1)]).toEqual([1, '/_channels/other text/event-stream'])
  })
})

describe('channels without a WebSocket', () => {
  beforeAll(() => {
    blockLine()

    turbo = (window as unknown as { Turbo: { session: Turbo } }).Turbo.session
    visits = spyOn(turbo, 'visit').mockImplementation(() => {})
    globalThis.fetch = serverFetch
  })

  afterEach(async () => {
    document.body.innerHTML = ''

    await Bun.sleep(10)

    connections = []
    answer = undefined

    visits.mockClear()
  })

  afterAll(() => {
    globalThis.fetch = oldFetch

    visits.mockRestore()
  })

  test('it listens while it is on the page', async () => {
    await open('rooms/7')

    expect([connections[0]!.path, isConnected(), visits.mock.calls.length]).toEqual(['/_channels/rooms/7', true, 0])

    connections[0]!.send('message', append('one'), 'x-1')
    await Bun.sleep(20)

    expect(list()).toEqual(['one'])

    // A refresh changes the page to the HTML of the server, and Turbo moves an element for a moment.
    const element = channel()

    element.removeAttribute('connected')
    expect(isConnected()).toBe(true)

    element.remove()
    document.body.append(element)
    await Bun.sleep(10)

    expect([connections.length, connections[0]!.isStopped()]).toEqual([1, false])

    element.setAttribute('name', 'rooms/8')
    await Bun.sleep(10)

    expect(connections.map(({ path, isStopped }) => [path, isStopped()])).toEqual([['/_channels/rooms/7', true], ['/_channels/rooms/8', false]])

    element.remove()
    await Bun.sleep(10)

    expect(connections[1]!.isStopped()).toBe(true)
  })

  test('it asks for a new connection before the old one ends, and shows each message one time', async () => {
    await open('orders', 30)
    await Bun.sleep(50)

    expect(connections).toHaveLength(2)

    const [old, next] = connections as [Connection, Connection]

    next.send('open', times())
    await Bun.sleep(5)

    for (const connection of [old, next]) connection.send('message', append('one'), 'y-1')

    old.send('message', append('two'), 'y-2')
    await Bun.sleep(20)
    old.end()
    await Bun.sleep(170)

    expect(list()).toEqual(['one', 'two'])
    expect([isConnected(), visits.mock.calls.length]).toEqual([true, 0])
  })

  test('after silence or an error of the server, it tries again and updates the page', async () => {
    await open('orders', 60_000, 10)
    await Bun.sleep(40)

    expect([connections[0]!.isStopped(), isConnected()]).toEqual([true, false])

    answer = () => new Response(null, { status: 503 })
    dispatchEvent(new Event('online'))
    await Bun.sleep(10)

    answer = undefined
    dispatchEvent(new Event('online'))
    await Bun.sleep(10)

    connections[1]!.send('open', times())
    await Bun.sleep(200)

    expect(isConnected()).toBe(true)
    expect(visits.mock.calls).toEqual([[location.href, { action: 'replace', shouldCacheSnapshot: false, refresh: { method: 'morph', scroll: 'preserve' } }] as never])
  })

  test('it stops after a refusal, and the page loads again only if it listened before', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})

    answer = () => new Response(null, { status: 404 })
    document.body.innerHTML = '<turbo-channel name="nothing"></turbo-channel>'
    await Bun.sleep(170)

    expect(log.mock.calls).toEqual([['<turbo-channel name="nothing"> cannot listen: 404']])
    expect(visits).not.toHaveBeenCalled()

    answer = undefined
    await open()
    answer = () => ({ ok: false, status: 0, type: 'opaqueredirect', body: null }) as Response
    connections[0]!.end()
    await Bun.sleep(5)
    dispatchEvent(new Event('online'))
    await Bun.sleep(200)

    expect(log).toHaveBeenCalledTimes(1)
    expect(visits).toHaveBeenCalledTimes(1)

    log.mockRestore()
  })

  test('a refresh waits for the page and for a form, and the browser ignores its own', async () => {
    const refresh = async (attributes = '') => {
      document.body.insertAdjacentHTML('beforeend', `<turbo-stream action="refresh" ${attributes}></turbo-stream>`)

      await Bun.sleep(170)
    }

    turbo.recentRequests.add('own')
    await refresh('request-id="own"')

    expect(visits).not.toHaveBeenCalled()

    turbo.navigator.currentVisit = {}
    await refresh('request-id="other"')
    await refresh()

    expect(visits).not.toHaveBeenCalled()

    turbo.navigator.currentVisit = undefined
    document.body.innerHTML = '<form aria-busy="true"></form>'
    await Bun.sleep(70)

    expect(visits).not.toHaveBeenCalled()

    document.body.innerHTML = '<meta name="turbo-refresh-method" content="replace">'
    await Bun.sleep(70)

    expect(visits.mock.calls.map(([, { refresh }]) => refresh)).toEqual([{ method: 'replace', scroll: 'preserve' }])

    await refresh('method="morph" scroll="reset"')

    expect(visits.mock.calls[1]![1].refresh).toEqual({ method: 'morph', scroll: 'reset' })
  })
})

describe('what the page waits for', () => {
  type Navigator = { currentVisit?: object; formSubmission?: object }

  let navigator: Navigator
  let now: () => string

  beforeAll(async () => {
    const { session } = await import('@hotwired/turbo')
    const { navigationNow } = await import('@tsugo/core/client/navigation')

    navigator = (session as unknown as { navigator: Navigator }).navigator
    now = navigationNow
  })

  afterEach(() => {
    send('turbo:load')

    delete navigator.currentVisit
    delete navigator.formSubmission
  })

  const answer = (redirected: boolean, contentType: string) => ({ redirected, contentType, response: new Response() })

  const forms: Array<[title: string, isSafe: boolean, end: object, first: string, then: string]> = [
    ['a form that goes to a page', false, { success: true, fetchResponse: answer(true, 'text/html; charset=utf-8') }, 'submitting', 'loading'],
    ['a form that asks for a page', true, { success: true, fetchResponse: answer(false, 'text/html') }, 'loading', 'loading'],
    ['a form that gets streams', false, { success: true, fetchResponse: answer(false, 'text/vnd.turbo-stream.html') }, 'submitting', 'idle'],
    ['a form with an error of the server', false, { success: false, fetchResponse: answer(false, 'text/html') }, 'submitting', 'idle'],
    ['a form without a network', false, { success: false }, 'submitting', 'idle'],
  ]

  test.each(forms)('%s', (_, isSafe, end, first, then) => {
    const formSubmission = { isSafe, formElement: document.createElement('form') }

    navigator.formSubmission = formSubmission

    send('turbo:submit-start', { formSubmission })

    expect(now()).toBe(first)

    send('turbo:submit-end', { formSubmission, ...end })

    expect(now()).toBe(then)
  })

  test('a form of a frame, a live refresh and a frame that changes the address do not count', () => {
    navigator.formSubmission = {}

    send('turbo:submit-start', { formSubmission: { isSafe: false } })

    expect(now()).toBe('idle')

    for (const visit of [{ refresh: { method: 'morph' } }, { refresh: {}, willRender: false }]) {
      navigator.currentVisit = visit

      send('turbo:visit')

      expect(now()).toBe('idle')
    }
  })

  test('a visit that the app stops, and a page that the browser gives back, do not wait', () => {
    const stop = (event: Event) => event.preventDefault()
    const wait = () => send('turbo:visit')

    navigator.currentVisit = { refresh: {}, willRender: true }

    wait()

    expect(now()).toBe('loading')

    document.addEventListener('turbo:before-visit', stop)
    send('turbo:before-visit')
    document.removeEventListener('turbo:before-visit', stop)

    expect(now()).toBe('idle')

    wait()
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }))

    expect(now()).toBe('loading')

    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))

    expect(now()).toBe('idle')
  })
})
