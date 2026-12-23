import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'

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
