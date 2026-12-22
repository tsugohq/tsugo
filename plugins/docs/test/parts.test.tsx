import { afterAll, afterEach, beforeAll, expect, mock, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act, createElement, type ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { ContentPage, Section } from '@tsugo/core'

import { docs, type DocsOptions } from '@tsugo/docs/index'
import { LABELS } from '@tsugo/docs/options'

const section = (id: string, title: string, depth: number): Section => ({ id, title, depth, text: `${title} text` })

const page = (path: string, title: string, order: number, sections: Section[] = []): ContentPage => ({ path, title, order, sections, description: '', data: {} })

const content = [
  page('/docs', 'Start', 1),
  { ...page('/docs/install', 'Install', 2, [section('mac', 'On a Mac', 2), section('brew', 'Homebrew', 3), section('deep', 'Hidden', 4)]), description: 'How to install' },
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

/** What a template gets: the values of docs(), and the data of its `load`. */
async function dataOf(options: DocsOptions, at = 1, pages = content) {
  const { load } = await import('@tsugo/docs/parts')
  const values = docs(options).layouts![0]!.options

  return load({ content: pages, page: pages[at]!, options: values } as unknown as Parameters<typeof load>[0])
}

const texts = (view: Element, selector: string) => [...view.querySelectorAll(selector)].map(({ textContent }) => textContent)

test('the sidebar template has all the groups, and opens the one of the page', async () => {
  const { default: Sidebar } = await import('@tsugo/docs/templates/sidebar')

  const data = await dataOf({
    theme: 'violet',
    brand: { name: 'Acme', version: 'v1' },
    links: [{ title: 'Blog', href: '/blog' }],
    action: { title: 'Sign in', href: '/login' },
    note: 'build 1',
    labels: { search: 'Find' },
  })

  const view = await show(createElement(Sidebar, { ...data, children: 'The text' }))

  expect(view.querySelector<HTMLElement>('.tsugo-docs')!.dataset).toMatchObject({ theme: 'violet', mode: 'system' })
  expect(view.querySelector('.docs-brand')!.textContent).toBe('Acmev1')
  expect(texts(view, 'summary')).toEqual(['Getting started', 'Guides'])
  expect([...view.querySelectorAll('details')].map(({ open }) => open)).toEqual([true, false])
  expect(texts(view, 'details:last-of-type a')).toEqual(['Overview', 'Pages'])
  expect(texts(view, '[aria-current=page]')).toEqual(['Install'])
  expect(view.querySelector('main')!.textContent).toContain('InstallHow to installThe text')
  expect([...view.querySelectorAll('.docs-contents a')].map(link => link.getAttribute('href'))).toEqual(['#mac', '#brew'])
  expect(view.querySelector('[rel=prev]')!.textContent).toBe('PreviousStart')
  expect(view.querySelector('[rel=next]')!.textContent).toBe('NextGuides')
  expect(view.querySelector('.docs-search')!.textContent).toContain('Find')
  expect(view.querySelector('.docs-foot')!.textContent).toBe('build 1BlogSign in')
})

test('the topbar template has one tab for each folder, and the menu of the open tab', async () => {
  const { default: Topbar } = await import('@tsugo/docs/templates/topbar')
  const view = await show(createElement(Topbar, { ...(await dataOf({ template: 'topbar', mode: 'dark' }, 3)), children: 'The text' }))

  expect([...view.querySelectorAll('.docs-sections a')].map(link => [link.textContent, link.getAttribute('href'), link.getAttribute('aria-current')])).toEqual([
    ['Getting started', '/docs', null],
    ['Guides', '/docs/guides', 'true'],
  ])

  expect(texts(view, '#docs-menu a')).toEqual(['Overview', 'Pages'])
  expect(texts(view, '.docs-crumbs > *')).toEqual(['Docs', 'Guides', 'Pages'])
  expect(view.querySelector('.docs-head button')!.textContent).toBe('Copy page')
  expect(view.querySelector('.docs-brand a')!.getAttribute('href')).toBe('/docs')
  expect(view.querySelector('script')).toBeNull()
  expect(view.querySelector('.docs-action')).toBeNull()
})

test('a page can have an icon, and a wrong name stops', async () => {
  const { Menu } = await import('@tsugo/docs/parts')
  const withIcon = (icon: unknown) => [{ ...page('/docs', 'Start', 1), data: { icon } }]
  const menu = async (icon: unknown) => {
    const data = await dataOf({}, 0, withIcon(icon))

    return show(createElement(Menu, { ...data, groups: data.menu }))
  }

  expect((await menu('rocket')).querySelector('svg path')).not.toBeNull()
  expect((await menu('/cart.svg')).querySelector('.docs-icon-file')).not.toBeNull()

  const { iconOf } = await import('@tsugo/docs/icon')

  expect(() => iconOf(withIcon('rockt')[0])).toThrow('/docs: the icon "rockt" does not exist')
  expect(() => iconOf(withIcon(3)[0])).toThrow('the icon "3" does not exist')
})

test('a logo replaces the name, and can have a dark version', async () => {
  const { BrandLink } = await import('@tsugo/docs/parts')
  const data = await dataOf({ brand: { name: 'Acme', logo: '/a.svg', logoDark: '/b.svg', href: '/home' } })
  const view = await show(createElement(BrandLink, data))

  expect([...view.querySelectorAll('img')].map(image => [image.getAttribute('src'), image.alt, image.dataset.only])).toEqual([['/a.svg', 'Acme', 'light'], ['/b.svg', 'Acme', 'dark']])
  expect(view.querySelector('a')!.getAttribute('href')).toBe('/home')
})

test('a text with its own first heading does not get a second one', async () => {
  const { Title } = await import('@tsugo/docs/parts')
  const view = await show(createElement(Title, { page: page('/docs', 'Start', 1, [section('start', 'Start', 1)]) }))

  expect(view.innerHTML).toBe('')
})

test('a page with one heading has no list of headings', async () => {
  const { Contents } = await import('@tsugo/docs/parts')

  expect((await show(createElement(Contents, await dataOf({}, 0)))).innerHTML).toBe('')
})

test('the list of headings shows where the person is', async () => {
  const { default: ContentsList } = await import('@tsugo/docs/contents.client')
  const headings = ['one', 'two', 'three'].map(id => ({ id, title: id, level: 0 }))
  const tops: Record<string, number> = { one: -500, two: 10, three: 900 }

  for (const { id } of headings) {
    const heading = document.body.appendChild(document.createElement('h2'))

    heading.id = id
    heading.getBoundingClientRect = () => ({ top: tops[id] }) as DOMRect
  }

  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5000, configurable: true })

  const view = await show(createElement(ContentsList, { headings }))
  const current = () => view.querySelector('[aria-current]')!.textContent

  expect(current()).toBe('two')

  const scroll = () =>
    act(async () => {
      dispatchEvent(new Event('scroll'))

      await Bun.sleep(40)
    })

  tops.two = 800
  await scroll()

  expect(current()).toBe('one')

  Object.defineProperty(document.documentElement, 'scrollHeight', { value: innerHeight + 100, configurable: true })
  Object.defineProperty(globalThis, 'scrollY', { value: 100, configurable: true })
  await scroll()

  expect(current()).toBe('three')

  Object.defineProperty(globalThis, 'scrollY', { value: 0, configurable: true })
  headings.forEach(({ id }) => document.getElementById(id)!.remove())
})

test('the button changes the mode, and keeps the choice', async () => {
  const { default: Mode } = await import('@tsugo/docs/mode.client')
  const view = await show(createElement(Mode, { label: 'Mode' }))
  const { style } = document.documentElement
  const first = matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark'

  await click(view.querySelector('button'))

  expect([style.colorScheme, localStorage.getItem('tsugo-docs-mode')]).toEqual([first, first])

  await click(view.querySelector('button'))

  expect(style.colorScheme).toBe(first === 'dark' ? 'light' : 'dark')

  style.colorScheme = ''
  localStorage.clear()
})

test('the components for the text', async () => {
  const { Callout, Card, Cards, pre: Pre, Steps, Tab, table: Table, Tabs } = await import('@tsugo/docs/components')

  const view = await show(
    <>
      <Callout type="warning" title="Careful">Text</Callout>
      <Callout>Only text</Callout>

      <Steps>One</Steps>

      <Cards>
        <Card title="Install" href="/docs/install" icon="rocket">Start</Card>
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
  expect(view.querySelector('.docs-cards svg')).not.toBeNull()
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
  expect(view.querySelector('button')!.dataset.done).toBe('true')

  await act(() => Bun.sleep(1550))

  expect(view.querySelector('button')!.dataset.done).toBeUndefined()
})

async function openSearch(answer: () => Response) {
  const { default: Search } = await import('@tsugo/docs/search.client')

  globalThis.fetch = mock(async () => answer()) as unknown as typeof fetch

  const view = await show(createElement(Search, { index: '/docs/search.json', labels: LABELS, sections: [{ folder: '/docs', title: 'Start' }, { folder: '/docs/api', title: 'API' }] }))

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

  expect(view.querySelector('dialog > p')!.textContent).toBe('No results for “nothing here”')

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

test('the arrows choose a result, and the filter shows only one section', async () => {
  const { view, type, dialog } = await openSearch(() => Response.json([['/docs/install', 'Install', '', 'the text'], ['/docs/api/users#list', 'Users', 'List', 'the text']]))
  const active = () => view.querySelector('[aria-selected=true]')?.getAttribute('href')
  const arrow = (key: string) => act(async () => void view.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))

  await press('k', { ctrlKey: true })
  await arrow('ArrowDown')
  await type('text')

  expect(active()).toBe('/docs/install')
  expect(texts(view, 'mark')).toEqual(['text', 'text'])

  await arrow('ArrowDown')

  expect(active()).toBe('/docs/api/users#list')
  expect(view.querySelector('input')!.getAttribute('aria-activedescendant')).toBe('docs-result-1')

  await arrow('ArrowDown')

  expect(active()).toBe('/docs/install')

  await arrow('ArrowUp')

  expect(active()).toBe('/docs/api/users#list')

  await act(async () => void view.querySelector('li a')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true })))

  expect(active()).toBe('/docs/install')

  const [all, start, api] = view.querySelectorAll('.docs-filter button')

  await click(api!)

  expect(texts(view, 'li strong')).toEqual(['Users › List'])

  await click(start!)

  expect(texts(view, 'li strong')).toEqual(['Install'])

  await click(all!)

  expect(view.querySelectorAll('li')).toHaveLength(2)

  await press('k', { ctrlKey: true })

  expect(dialog.open).toBe(false)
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
