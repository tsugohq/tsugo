import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'

import { HOT, ISLANDS, KEEP, LOCATION, PAGE } from '@tsugo/core/client/events'
import { PROGRESS_BAR } from '@tsugo/turbo/progress_bar'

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

  await import('@tsugo/turbo/client/main')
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

test('a form with errors changes only the different parts, one time', () => {
  document.body.innerHTML = '<turbo-frame id="list"></turbo-frame>'

  const { navigator } = (window as unknown as { Turbo: { session: { navigator: { currentVisit?: { refresh?: object } } } } }).Turbo.session
  const answer = (headers: Record<string, string>) => send('turbo:before-fetch-response', { fetchResponse: { response: new Response(null, { headers }) } })

  const renderOf = () => {
    const detail: { render?: unknown } = {}

    send('turbo:before-frame-render', detail, find('turbo-frame'))

    return detail.render
  }

  const refreshOf = () => {
    navigator.currentVisit = {}
    send('turbo:visit')

    return navigator.currentVisit.refresh
  }

  answer({ 'x-tsugo-errors': 'true' })

  expect([renderOf() === undefined, renderOf()]).toEqual([false, undefined])

  answer({ 'x-tsugo-errors': 'true' })

  expect([refreshOf(), refreshOf()]).toEqual([{ method: 'morph', scroll: 'preserve' }, undefined])

  answer({})

  expect([renderOf(), refreshOf()]).toEqual([undefined, undefined])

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
