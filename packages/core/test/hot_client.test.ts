import { afterAll, beforeAll, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { closeBrowser, openBrowser } from '@test/browser'

const folder = mkdtempSync(join(tmpdir(), 'tsugo-hot-'))
const original = globalThis.fetch

let answer: () => Response
let events: { onmessage: (event: { data: string }) => Promise<void>; onerror: () => void; onopen: () => void }

const reload = mock()

const html = (body: string, head = '', attributes = '') => `<!DOCTYPE html><html ${attributes}><head>${head}</head><body>${body}</body></html>`
const respond = (text: string, type = 'text/html') => () => new Response(text, { headers: { 'content-type': type } })
const island = (name: string, props: object) => `<tsugo-island data-name="${name}" data-id="i" data-props='${JSON.stringify(props)}'><p>${Object.values(props).join()}</p></tsugo-island>`

beforeAll(async () => {
  openBrowser({ url: 'http://localhost/', settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true, handleDisabledFileLoadingAsSuccess: true } })

  Object.assign(globalThis, {
    EventSource: class {
      constructor() {
        events = this as never
      }
    },
  })

  location.reload = reload
  document.documentElement.className = 'old'
  document.head.innerHTML = '<title>One</title><meta name="a" content="1">'
  document.body.innerHTML = `<h1>one</h1>${island('hello', { name: 'Ana' })}`

  const { startHot } = await import('@tsugo/core/client/hot/main')

  startHot('/events')

  document.dispatchEvent(new Event('DOMContentLoaded'))
})

beforeEach(() => {
  reload.mockClear()

  globalThis.fetch = mock(async () => answer()) as unknown as typeof fetch
})

afterAll(async () => {
  globalThis.fetch = original

  rmSync(folder, { recursive: true, force: true })

  await closeBrowser()
})

/** React does its work later, and a busy computer needs more time. */
async function shows(selector: string, text: string) {
  for (let i = 0; i < 200 && document.querySelector(selector)?.textContent !== text; i++) await Bun.sleep(10)

  expect(document.querySelector(selector)!.textContent).toBe(text)
}

const isStarted = () => Object.keys(document.querySelector('tsugo-island')!.firstElementChild!).some(key => key.startsWith('__reactFiber'))

const change = () => events.onmessage({ data: 'change' })

test('starts an island, changes its values, and then its code', async () => {
  const { createElement } = await import('react')
  const { hydrate } = await import('@tsugo/core/client/hot/hydrate')

  Object.defineProperty(document, 'readyState', { value: 'loading', configurable: true })

  hydrate('hello', (({ name }: { name: string }) => createElement('p', null, name)) as never)

  Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true })
  document.dispatchEvent(new Event('DOMContentLoaded'))

  for (let i = 0; i < 200 && !isStarted(); i++) await Bun.sleep(10)

  answer = respond(html(`<h1>two</h1>${island('hello', { name: 'Bob' })}`, '<title>Two</title>', 'class="new"'))

  await change()
  await shows('tsugo-island', 'Bob')

  expect(document.querySelector('h1')!.textContent).toBe('two')
  expect(document.title).toBe('Two')
  expect(document.querySelector('meta')).toBeNull()
  expect(document.documentElement.className).toBe('new')

  hydrate('hello', (({ name }: { name: string }) => createElement('p', null, `new ${name}`)) as never)

  await shows('tsugo-island', 'new Bob')

  // Another island in the same place, and then none.
  answer = respond(html(island('other', { a: 'server' })))

  await change()

  expect(document.querySelector('tsugo-island')!.textContent).toBe('server')

  // The HTML of the server has the new code too.
  answer = respond(html(island('hello', { name: 'Eva' }).replace('<p>', '<p>new ')))

  await change()
  await shows('tsugo-island', 'new Eva')

  for (let i = 0; i < 200 && !isStarted(); i++) await Bun.sleep(10)

  answer = respond(html('<h1>two</h1>'))

  await change()
  await change()

  expect(document.querySelector('tsugo-island')).toBeNull()
  expect(reload).not.toHaveBeenCalled()
})

test('an island waits while the page changes, and a second React loads the page again', async () => {
  const { hydrate } = await import('@tsugo/core/client/hot/hydrate')
  const mount = window.__tsugo.mount

  window.__tsugo.isBusy = true

  hydrate('waits', (() => null) as never)

  expect(window.__tsugo.islands.has('waits')).toBe(true)

  window.__tsugo.isBusy = false
  window.__tsugo.mount = () => {}

  hydrate('second', (() => null) as never)

  expect(reload).toHaveBeenCalledTimes(1)
  expect(window.__tsugo.islands.has('second')).toBe(false)

  window.__tsugo.mount = mount
})

test('keeps what the person did, and what a library added', async () => {
  answer = respond(html('<input id="a" value="1"><input id="b" type="checkbox"><textarea id="c">x</textarea><details><p>x</p></details><i>old</i>'))

  await change()

  document.querySelector<HTMLInputElement>('#a')!.value = 'typed'
  document.querySelector<HTMLInputElement>('#b')!.checked = true
  document.querySelector<HTMLTextAreaElement>('#c')!.value = 'typed'
  document.querySelector('details')!.open = true
  document.body.append(Object.assign(document.createElement('div'), { className: 'modal' }))
  document.head.append(document.createElement('style'))

  answer = respond(html('<input id="a" value="2"><input id="b" type="checkbox"><textarea id="c">y</textarea><details><p>y</p></details><div>new</div>'))

  await change()

  expect(document.querySelector<HTMLInputElement>('#a')!.value).toBe('typed')
  expect(document.querySelector<HTMLInputElement>('#b')!.checked).toBe(true)
  expect(document.querySelector<HTMLTextAreaElement>('#c')!.value).toBe('typed')
  expect(document.querySelector('details')!.open).toBe(true)
  expect(document.querySelector('details')!.textContent).toBe('y')
  expect(document.querySelectorAll('.modal')).toHaveLength(1)
  expect(document.querySelector('.modal')!.id).toBe('')
  expect(document.querySelector('i')).toBeNull()
  expect(document.querySelector('style')).not.toBeNull()
})

test('waits for the new CSS and runs the new scripts', async () => {
  const script = join(folder, 'a.js')

  await Bun.write(script, 'globalThis.hasRun = (globalThis.hasRun ?? 0) + 1')

  const { addToHead } = await import('@tsugo/core/client/hot/head')
  const next = new DOMParser().parseFromString(html('', '<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css">'), 'text/html')

  let isDone = false

  const adding = addToHead(next).then(remove => {
    isDone = true

    return remove
  })

  const [first, second] = document.querySelectorAll('link')

  first!.dispatchEvent(new Event('load'))
  second!.dispatchEvent(new Event('error'))

  const remove = await adding

  remove()

  expect(isDone).toBe(true)
  expect(document.querySelectorAll('link')).toHaveLength(2)

  answer = respond(html('', `<script type="module" src="file://${script}"></script>`))

  await change()
  await change()

  expect((globalThis as { hasRun?: number }).hasRun).toBe(1)
})

test('shows an error above the page, and hides it after the correction', async () => {
  answer = respond('<pre data-tsugo-error>bad &lt;code&gt;</pre>')

  await change()
  await change()

  const shown = document.querySelectorAll('tsugo-error')

  expect(shown).toHaveLength(1)
  expect(shown[0]!.shadowRoot!.querySelector('pre')!.textContent).toBe('bad <code>')

  answer = respond(html('<p>good</p>'))

  await change()

  expect(document.querySelector('tsugo-error')).toBeNull()
  expect(document.body.textContent).toBe('good')
})

test('changes that come together do the work only one more time', async () => {
  answer = respond(html('<p>last</p>'))

  await Promise.all([change(), change(), change()])
  await shows('p', 'last')

  expect(globalThis.fetch).toHaveBeenCalledTimes(2)
})

test('loads the page again when it is not possible to change it', async () => {
  const error = spyOn(console, 'error').mockImplementation(() => {})

  answer = respond('{}', 'application/json')
  await change()

  answer = () => {
    throw new Error('no network')
  }

  await change()

  await events.onmessage({ data: 'reload' })

  events.onopen()

  expect(reload).toHaveBeenCalledTimes(3)

  events.onerror()
  events.onopen()

  expect(reload).toHaveBeenCalledTimes(4)

  document.body.innerHTML = '<pre data-tsugo-error>first page</pre>'
  answer = respond(html('good'))
  await change()

  expect(reload).toHaveBeenCalledTimes(5)

  error.mockRestore()
})
