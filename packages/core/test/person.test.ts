import { afterAll, beforeAll, expect, test } from 'bun:test'

import { isOfPerson } from '@tsugo/core/client/person'

import { closeBrowser, openBrowser } from '@test/browser'

beforeAll(() => openBrowser())
afterAll(closeBrowser)

test('a list belongs to the person after they choose another option', () => {
  document.body.innerHTML = '<select id="one"><option>a</option><option selected>b</option></select><select id="none"><option>a</option><option>b</option></select><select id="many" multiple><option selected>a</option><option>b</option></select>'

  for (const name of ['one', 'none', 'many']) {
    const list = document.querySelector<HTMLSelectElement>(`#${name}`)!
    const isChosen = () => isOfPerson('selected', list.options[0]!)

    expect([name, isChosen()]).toEqual([name, false])

    list.options[name === 'one' ? 0 : 1]!.selected = true

    expect([name, isChosen()]).toEqual([name, true])
  }

  expect(isOfPerson('selected', document.createElement('option'))).toBe(false)
  expect(isOfPerson('class', document.querySelector('option')!)).toBe(false)
})
