import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'

// React chooses its way of work when it loads, so the browser must be there first.
beforeAll(() => GlobalRegistrator.register())

afterAll(async () => {
  // React does its last work after the test.
  await Bun.sleep(50)
  await GlobalRegistrator.unregister()
})

const Hello = ({ name }: { name?: string }) => createElement('p', null, `Hello ${name}`)

const island = (name: string, person: string) => `<tsugo-island data-name="${name}" data-id="i" data-props='{"name":"${person}"}'><p>Hello ${person}</p></tsugo-island>`

test('starts each island with its name, after the page is complete', async () => {
  const { hydrate } = await import('@tsugo/core/client/hydrate')
  const errors = spyOn(console, 'error')

  document.body.innerHTML = island('hello', 'Ana') + island('hello', 'Bob') + island('other', 'Eva')

  Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true })

  hydrate('hello', Hello as never)

  await Bun.sleep(20)

  const started = [...document.querySelectorAll('tsugo-island')].map(element => Object.keys(element).some(key => key.startsWith('__reactContainer')))

  expect(started).toEqual([true, true, false])
  expect(errors).not.toHaveBeenCalled()

  errors.mockRestore()
})

test('waits while the page still loads', async () => {
  const { hydrate } = await import('@tsugo/core/client/hydrate')

  document.body.innerHTML = island('late', 'Ana')

  Object.defineProperty(document, 'readyState', { value: 'loading', configurable: true })

  hydrate('late', Hello as never)

  const element = document.querySelector('tsugo-island')!
  const isStarted = () => Object.keys(element).some(key => key.startsWith('__reactContainer'))

  expect(isStarted()).toBe(false)

  document.dispatchEvent(new Event('DOMContentLoaded'))

  expect(isStarted()).toBe(true)
})
