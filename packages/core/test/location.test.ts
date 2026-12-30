import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'

import { createElement } from 'react'

import { closeBrowser, openBrowser } from '@test/browser'

// React chooses its way of work when it loads, so the browser must be there first.
beforeAll(() => openBrowser({ url: 'https://example.com/' }))

afterAll(closeBrowser)

beforeEach(() => {
  document.body.innerHTML = ''

  history.replaceState(null, '', '/orders/42?month=1&x=y#top')
})

/** An island as the server writes it, with a component that shows all the values. */
async function show(name: string, first: string, address?: string) {
  const { hydrate } = await import('@tsugo/core/client/hydrate')
  const { useLocation, useParams, useSearchParams } = await import('@tsugo/core/location')
  const renders: string[] = []

  const Where = () => {
    const { pathname, search, hash } = useLocation()
    const [query] = useSearchParams()
    const text = [pathname, search, hash, useParams().id, query.get('month')].join(' ')

    renders.push(text)

    return createElement('p', null, text)
  }

  const element = document.createElement('tsugo-island')

  Object.assign(element.dataset, { name, id: 'i', props: '{}', params: '{"id":"42"}' }, address && { address })

  element.innerHTML = `<p>${first}</p>`
  document.body.append(element)

  Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true })

  hydrate(name, Where as never)

  await Bun.sleep(20)

  return { renders, text: () => element.textContent }
}

test('starts with the address of the server, and then has the address of the browser', async () => {
  const { renders, text } = await show('static', '/orders/42   42 ', '/orders/42')

  expect(renders[0]).toBe('/orders/42   42 ')
  expect(text()).toBe('/orders/42 ?month=1&x=y #top 42 1')
})

test('setSearchParams changes only the given names, in all the islands', async () => {
  const { setSearchParams } = await import('@tsugo/core/location')
  const first = '/orders/42 ?month=1&amp;x=y #top 42 1'
  const [one, two] = [await show('one', first), await show('two', first)]
  const { length } = history

  setSearchParams({ month: 2, tag: ['a', 'b'], x: null })

  await Bun.sleep(20)

  expect(location.search).toBe('?month=2&tag=a&tag=b')
  expect(one.text()).toBe('/orders/42 ?month=2&tag=a&tag=b #top 42 2')
  expect(two.text()).toBe(one.text())
  expect(history.length).toBe(length + 1)

  setSearchParams({ month: '', tag: undefined }, { replace: true })

  expect(location.search).toBe('')
  expect(history.length).toBe(length + 1)
})

test('the same value makes no new step for the button "back"', async () => {
  const { setSearchParams } = await import('@tsugo/core/location')

  history.replaceState(null, '', '/?month=1')

  const { length } = history

  setSearchParams({ month: 1 })

  expect(history.length).toBe(length)
})

const matches: Array<[pattern: `/${string}`, address: string, params: Record<string, string> | undefined]> = [
  ['/', '/', {}],
  ['/', '/orders', undefined],
  ['/orders', '/orders', {}],
  ['/orders', '/orders/', {}],
  ['/orders', '/orders/42', undefined],
  ['/orders/:id', '/orders/42', { id: '42' }],
  ['/orders/:id', '/orders', undefined],
  ['/orders/:id', '/orders/a%2Fb%20c', { id: 'a/b c' }],
  ['/orders/:id', '/orders/100%', { id: '100%' }],
  ['/orders/:id/edit', '/orders/42/edit', { id: '42' }],
  ['/caf\u00e9', '/caf%C3%A9', {}],
  ['/files/*path', '/files/a/b.txt', { path: 'a/b.txt' }],
  ['/files/*path', '/files', undefined],
  ['/docs/*', '/docs', {}],
  ['/docs/*', '/docs/guides/pages', {}],
  ['/docs/*', '/docsearch', undefined],
]

test.each(matches)('%s and the address %s', async (pattern, address, params) => {
  const { matchPath } = await import('@tsugo/core/client/match')

  expect(matchPath(pattern, address)?.params).toEqual(params as never)
})

/** An island with one component, and the values that it showed. */
async function run<T>(name: string, use: () => T) {
  const { hydrate } = await import('@tsugo/core/client/hydrate')
  const seen: T[] = []

  const Part = () => {
    seen.push(use())

    return null
  }

  const element = document.createElement('tsugo-island')

  Object.assign(element.dataset, { name, id: name, props: '{}', params: '{}' })
  document.body.append(element)

  Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true })

  hydrate(name, Part as never)

  await Bun.sleep(20)

  return seen
}

test('useMatch follows the address', async () => {
  const { useMatch } = await import('@tsugo/core/location')
  const seen = await run('match', () => useMatch('/orders/:id')?.params.id)

  history.pushState(null, '', '/cart')
  dispatchEvent(new Event('popstate'))

  await Bun.sleep(20)

  expect([seen[0], seen.at(-1)]).toEqual(['42', undefined])
})

test('useNavigation tells what the page waits for, also to an island that starts late', async () => {
  const { setNavigation } = await import('@tsugo/core/client/navigation')
  const { useNavigation } = await import('@tsugo/core/location')
  const seen = await run('waits', () => useNavigation().state)

  setNavigation('submitting')

  await Bun.sleep(20)

  const late = await run('late', () => useNavigation().state)

  setNavigation('idle')

  await Bun.sleep(20)

  expect(seen).toEqual(['idle', 'submitting', 'idle'])
  expect(late.slice(-2)).toEqual(['submitting', 'idle'])
})

test('useNavigate asks first, and then the browser opens the page', async () => {
  const { NAVIGATE } = await import('@tsugo/core/client/events')
  const { useNavigate } = await import('@tsugo/core/location')
  const [navigate] = await run('moves', useNavigate)
  const asked: unknown[] = []
  const opened: string[] = []
  const mocks = [spyOn(location, 'assign'), spyOn(location, 'replace')].map((mock, i) => mock.mockImplementation(address => void opened.push(`${['assign', 'replace'][i]} ${address}`)))
  const back = spyOn(history, 'go').mockImplementation(steps => void opened.push(`go ${steps}`))
  let isTaken = false

  const answer = (event: Event) => {
    asked.push((event as CustomEvent).detail)

    if (isTaken) event.preventDefault()
  }

  addEventListener(NAVIGATE, answer)

  navigate!('?month=2')
  navigate!('/cart', { replace: true })
  navigate!('#list')
  navigate!(-1)

  isTaken = true

  navigate!('/orders')

  expect(() => navigate!('javascript:alert(1)')).toThrow('navigate() cannot open')

  removeEventListener(NAVIGATE, answer)
  ;[...mocks, back].forEach(mock => mock.mockRestore())

  expect(opened).toEqual(['assign https://example.com/orders/42?month=2', 'replace https://example.com/cart', 'assign https://example.com/orders/42?month=1&x=y#list', 'go -1'])

  expect(asked).toEqual([
    { href: 'https://example.com/orders/42?month=2', replace: false },
    { href: 'https://example.com/cart', replace: true },
    { href: 'https://example.com/orders', replace: false },
  ])
})
