import { afterAll, afterEach, beforeAll, expect, mock, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act, createElement, type ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { ContentPage, Load, Section } from 'tsugo'

import { docs } from '@tsugo/docs/index'

const section = (id: string, title: string, depth: number): Section => ({ id, title, depth, text: `${title} text` })

const page = (path: string, title: string, order: number, sections: Section[] = []): ContentPage => ({ path, title, order, sections, description: '', data: {} })

const content = [
  page('/docs', 'Start', 1),
  page('/docs/install', 'Install', 2, [section('mac', 'On a Mac', 2), section('brew', 'Homebrew', 3), section('deep', 'Hidden', 4)]),
  page('/docs/guides', 'Guides', 3),
  page('/docs/guides/pages', 'Pages', 1),
]

const original = globalThis.fetch

let root: Root | undefined

beforeAll(() => {
  GlobalRegistrator.register({ url: 'http://localhost/docs' })

  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

afterEach(async () => {
  await act(async () => root?.unmount())

  root = undefined
  globalThis.fetch = original
})

afterAll(async () => {
  await Bun.sleep(50)
  await GlobalRegistrator.unregister()
})

async function show(element: ReactNode) {
  const { createRoot } = await import('react-dom/client')
  const container = document.body.appendChild(document.createElement('div'))

  root = createRoot(container)

  await act(async () => root!.render(element))

  return container
}

const click = (element: Element | null) => act(async () => (element as HTMLElement).click())

test('the layout has the menu, the headings, the text and the next pages', async () => {
  const { default: Layout, load } = await import('@tsugo/docs/layout')
  const data = load({ content, page: content[1]!, options: { path: '/docs', index: '/docs/search.json', search: 'Find' } } as unknown as Load & Parameters<typeof load>[0])
  const view = await show(createElement(Layout, { ...data, children: 'The text' }))

  expect(view.querySelector('main')!.textContent).toContain('The text')
  expect(view.querySelector('[aria-current=page]')!.textContent).toBe('Install')
  expect([...view.querySelectorAll('.docs-contents a')].map(link => link.getAttribute('href'))).toEqual(['#mac', '#brew'])
  expect(view.querySelector('[rel=prev]')!.textContent).toBe('← Start')
  expect(view.querySelector('[rel=next]')!.textContent).toBe('Guides →')
  expect(view.querySelector('.docs-search')!.textContent).toContain('Find')
  expect(view.querySelector('#docs-menu section:nth-of-type(2) strong a')!.getAttribute('href')).toBe('/docs/guides')
})

test('a page with one heading has no list of headings', async () => {
  const { Contents } = await import('@tsugo/docs/parts')

  expect((await show(createElement(Contents, { page: content[0]!, options: { path: '/docs', index: '' } }))).innerHTML).toBe('')
})

test('the components for the text', async () => {
  const { Callout, Card, Cards, pre: Pre, Steps, Tab, table: Table, Tabs } = await import('@tsugo/docs/components')

  const view = await show(
    <>
      <Callout type="warning" title="Careful">Text</Callout>
      <Callout>Only text</Callout>

      <Steps>One</Steps>

      <Cards>
        <Card title="Install" href="/docs/install">Start</Card>
      </Cards>

      <Table />
      <Pre>code</Pre>

      <Tabs>
        <Tab label="Mac">brew</Tab>
        <Tab label="Linux">apt</Tab>
        not a tab
      </Tabs>
    </>,
  )

  expect([...view.querySelectorAll('aside')].map(({ dataset, textContent }) => [dataset.type, textContent])).toEqual([['warning', 'CarefulText'], ['info', 'Only text']])
  expect(view.querySelector('.docs-steps')!.textContent).toBe('One')
  expect(view.querySelector('.docs-cards a')!.getAttribute('href')).toBe('/docs/install')
  expect(view.querySelector('.docs-table table')).not.toBeNull()
  expect([...view.querySelectorAll('.docs-tabs label')].map(({ textContent }) => textContent)).toEqual(['Mac', 'Linux'])
  expect([...view.querySelectorAll<HTMLInputElement>('.docs-tabs input')].map(({ checked }) => checked)).toEqual([true, false])
  expect(view.querySelector('.docs-tabs')!.textContent).not.toContain('not a tab')
})

test('the button copies the code of its block', async () => {
  const { pre: Pre } = await import('@tsugo/docs/components')
  const writeText = mock(async () => {})

  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

  const view = await show(<Pre>pnpm install</Pre>)

  await click(view.querySelector('button'))

  expect(writeText).toHaveBeenCalledWith('pnpm install')
  expect(view.querySelector('button')!.textContent).toBe('✓')

  await act(() => Bun.sleep(1550))

  expect(view.querySelector('button')!.textContent).toBe('⧉')
})

async function openSearch(answer: () => Response) {
  const { default: Search } = await import('@tsugo/docs/search.client')

  globalThis.fetch = mock(async () => answer()) as unknown as typeof fetch

  const view = await show(createElement(Search, { index: '/docs/search.json', label: 'Search' }))

  const type = (text: string) =>
    act(async () => {
      const input = view.querySelector('input')!

      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

  return { view, type, dialog: view.querySelector('dialog')! }
}

const press = (key: string, keys: object) => act(async () => void dispatchEvent(new KeyboardEvent('keydown', { key, ...keys })))

test('the search opens with the keyboard, reads the index one time and goes to the first result', async () => {
  const { view, type, dialog } = await openSearch(() => Response.json([['/docs/install', 'Install', '', 'How to install'], ['/docs/install#mac', 'Install', 'On a Mac', 'Use a terminal']]))

  await press('k', {})

  expect(dialog.open).toBe(false)

  await press('k', { metaKey: true })

  expect(dialog.open).toBe(true)

  await type('install')

  expect([...view.querySelectorAll('li strong')].map(({ textContent }) => textContent)).toEqual(['Install', 'Install › On a Mac'])

  await type('nothing here')

  expect(view.querySelector('dialog > p')!.textContent).toBe('0: nothing here')

  await act(async () => void view.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))

  expect(dialog.open).toBe(true)

  await type('terminal')

  const assign = mock()

  location.assign = assign

  await act(async () => void view.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))

  expect(assign).toHaveBeenCalledWith('/docs/install#mac')
  expect(dialog.open).toBe(false)

  await click(view.querySelector('.docs-search'))
  await click(view.querySelector('li a'))

  expect(dialog.open).toBe(false)

  await click(view.querySelector('.docs-search'))
  await click(dialog)

  expect(dialog.open).toBe(false)
  expect(globalThis.fetch).toHaveBeenCalledTimes(1)
})

test('the search says when it cannot read the index, and tries again', async () => {
  let status = 500

  const { view, dialog } = await openSearch(() => Response.json([], { status }))

  await click(view.querySelector('.docs-search'))

  expect(view.querySelector('[role=alert]')).not.toBeNull()

  status = 200

  await act(async () => dialog.close())
  await click(view.querySelector('.docs-search'))

  expect(view.querySelector('[role=alert]')).toBeNull()
})

test('docs() names its files, and makes the index of the search', () => {
  const plugin = docs({ layout: 'app/docs/layout.tsx', components: 'app/docs/parts.tsx' })
  const files = plugin.files!({ name: 'a', url: 'https://a.com', content })

  expect(plugin.layouts![0]).toMatchObject({ path: '/docs', file: 'app/docs/layout.tsx', options: { index: '/docs/search.json' } })
  expect(plugin.components!.at(-1)).toBe('app/docs/parts.tsx')
  expect(JSON.parse(files['docs/search.json']!)).toContainEqual(['/docs/install#mac', 'Install', 'On a Mac', 'On a Mac text'])
  expect(docs({ path: '/' }).layouts![0]).toMatchObject({ path: '/', options: { index: '/search.json' } })
})
