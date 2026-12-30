import { afterAll, afterEach, beforeAll, expect, mock, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act, createElement, type ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { ContentPage, Section } from '@tsugo/core'

import { docs, type DocsOptions } from '@tsugo/plugins/docs/index'
import { LABELS } from '@tsugo/plugins/docs/options'

const section = (id: string, title: string, depth: number): Section => ({ id, title, depth, text: `${title} text` })

const page = (path: string, title: string, order: number, sections: Section[] = []): ContentPage => ({ path, title, order, sections, description: '', data: {}, file: `content${path}.mdx`, isEmpty: false, isGuarded: false })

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
  const { load } = await import('@tsugo/plugins/docs/parts')
  const values = docs(options).layouts![0]!.options

  return load({ content: pages, page: pages[at]!, options: values, fullUrl: `https://example.com${pages[at]!.path}?a=1` } as unknown as Parameters<typeof load>[0])
}

const texts = (view: Element, selector: string) => [...view.querySelectorAll(selector)].map(({ textContent }) => textContent)

test('the sidebar template has all the groups, and opens the one of the page', async () => {
  const { default: Sidebar } = await import('@tsugo/plugins/docs/templates/sidebar')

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
  expect(texts(view, '#docs-menu summary')).toEqual(['Getting started', 'Guides'])
  expect([...view.querySelectorAll<HTMLDetailsElement>('#docs-menu details')].map(({ open }) => open)).toEqual([true, false])
  expect(texts(view, '#docs-menu details:last-of-type a')).toEqual(['Overview', 'Pages'])
  expect(texts(view, '#docs-menu [aria-current=page]')).toEqual(['Install'])
  expect(view.querySelector('article')!.textContent).toMatch(/^InstallHow to install.*The text$/)
  expect([...view.querySelectorAll('.docs-contents a')].map(link => link.getAttribute('href'))).toEqual(['#mac', '#brew'])
  expect(view.querySelector('[rel=prev]')!.textContent).toBe('PreviousStart')
  expect(view.querySelector('[rel=next]')!.textContent).toBe('NextGuides')
  expect(view.querySelector('.docs-search')!.textContent).toContain('Find')
  expect(view.querySelector('.docs-foot')!.textContent).toBe('build 1BlogSign in')
})

test('the topbar template has one tab for each folder, and the menu of the open tab', async () => {
  const { default: Topbar } = await import('@tsugo/plugins/docs/templates/topbar')
  const view = await show(createElement(Topbar, { ...(await dataOf({ template: 'topbar', mode: 'dark' }, 3)), children: 'The text' }))

  expect([...view.querySelectorAll('.docs-sections a')].map(link => [link.textContent, link.getAttribute('href'), link.getAttribute('aria-current')])).toEqual([
    ['Getting started', '/docs', null],
    ['Guides', '/docs/guides', 'true'],
  ])

  expect(texts(view, '#docs-menu a')).toEqual(['Overview', 'Pages'])
  expect(texts(view, '.docs-crumbs > *')).toEqual(['Docs', 'Guides', 'Pages'])
  expect(texts(view, '.docs-actions > :is(a, button)')).toEqual(['Copy as Markdown', 'View as Markdown', 'Open in'])
  expect(view.querySelector('.docs-head button')).toBeNull()
  expect(view.querySelector('.docs-brand a')!.getAttribute('href')).toBe('/docs')
  expect(view.querySelector('script')).toBeNull()
  expect(view.querySelector('.docs-action')).toBeNull()
})

test('a page can have an icon, and a wrong name stops', async () => {
  const { Menu } = await import('@tsugo/plugins/docs/parts')
  const withIcon = (icon: unknown) => [{ ...page('/docs', 'Start', 1), data: { icon } }]
  const menu = async (icon: unknown) => {
    const data = await dataOf({ icons: 'all' }, 0, withIcon(icon))

    return show(createElement(Menu, { ...data, groups: data.menu }))
  }

  expect((await menu('rocket')).querySelector('svg path')).not.toBeNull()
  expect((await menu('/cart.svg')).querySelector('.docs-icon-file')).not.toBeNull()

  const { iconOf } = await import('@tsugo/plugins/docs/icon')

  expect(() => iconOf(withIcon('rockt')[0])).toThrow('/docs: the icon "rockt" does not exist')
  expect(() => iconOf(withIcon(3)[0])).toThrow('the icon "3" does not exist')
})

test('a logo replaces the name, and can have a dark version', async () => {
  const { BrandLink } = await import('@tsugo/plugins/docs/parts')
  const data = await dataOf({ brand: { name: 'Acme', logo: '/a.svg', logoDark: '/b.svg', href: '/home' } })
  const view = await show(createElement(BrandLink, data))

  expect([...view.querySelectorAll('img')].map(image => [image.getAttribute('src'), image.alt, image.dataset.only])).toEqual([['/a.svg', 'Acme', 'light'], ['/b.svg', 'Acme', 'dark']])
  expect(view.querySelector('a')!.getAttribute('href')).toBe('/home')
})

test('a text with its own first heading does not get a second one', async () => {
  const { Title } = await import('@tsugo/plugins/docs/parts')
  const view = await show(createElement(Title, { page: page('/docs', 'Start', 1, [section('start', 'Start', 1)]) }))

  expect(view.innerHTML).toBe('')
})

test('a page with one heading has no list of headings', async () => {
  const { Contents } = await import('@tsugo/plugins/docs/parts')

  expect((await show(createElement(Contents, await dataOf({}, 0)))).innerHTML).toBe('')
})

test('the list of headings shows where the person is', async () => {
  const { default: ContentsList } = await import('@tsugo/plugins/docs/contents.client')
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
  const { default: Mode } = await import('@tsugo/plugins/docs/mode.client')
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
  const { Callout, Card, Cards, pre: Pre, Steps, Tab, table: Table, Tabs } = await import('@tsugo/plugins/docs/components')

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
  const { pre: Pre } = await import('@tsugo/plugins/docs/components')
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
  const { default: Search } = await import('@tsugo/plugins/docs/search.client')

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
  const files = plugin.files!({ name: 'a', url: 'https://a.com', content: content.map(page => ({ ...page, source: '' })) })

  expect(plugin.layouts![0]).toMatchObject({ path: '/docs', file: 'app/docs/layout.tsx', options: { index: '/docs/search.json' } })
  expect(plugin.components!.at(-1)).toBe('app/docs/parts.tsx')
  expect(JSON.parse(files['docs/search.json']!)).toContainEqual(['/docs/install#mac', 'Install', 'On a Mac', 'On a Mac text'])
  expect(docs({ path: '/' }).layouts![0]).toMatchObject({ path: '/', options: { index: '/search.json' } })
})

/** Three levels: /docs/guides/data/redis. The folder "data" has no index file, so its page has no file. */
const tree = [
  page('/docs', 'Start', 1),
  { ...page('/docs/api', 'API', 9), data: { section: 'Build' } },
  page('/docs/api/users', 'Users', 1),
  { ...page('/docs/guides', 'Guides', 2), data: { section: 'Build', icon: 'rocket' }, isEmpty: true },
  { ...page('/docs/guides/pages', 'Pages', 1), description: 'Files', data: { icon: 'file-text', badge: 'New' } },
  { ...page('/docs/guides/data', 'Data', 2), file: null, isEmpty: true },
  page('/docs/guides/data/redis', 'Redis', 1),
  page('/docs/help/faq', 'FAQ', 1),
]

async function sidebar(options: DocsOptions, path: string) {
  const { default: Sidebar } = await import('@tsugo/plugins/docs/templates/sidebar')

  return show(createElement(Sidebar, { ...(await dataOf(options, tree.findIndex(page => page.path === path), tree)), children: null }))
}

test('a folder in a folder is a third level, and a section is a heading above its folders', async () => {
  const view = await sidebar({}, '/docs/guides/data/redis')

  expect([...view.querySelectorAll('.docs-part')].map(part => [part.querySelector('.docs-section')?.textContent, texts(part, ':scope > details > summary > span:first-of-type')])).toEqual([
    [undefined, ['Getting started']],
    ['Build', ['Guides', 'API']],
    [undefined, ['Help']],
  ])

  expect(texts(view, 'li > details a')).toEqual(['Overview', 'Redis'])
  expect(texts(view, 'details[open] > summary > span')).toEqual(['Guides', 'Data'])
  expect(texts(view, '.docs-badge')).toEqual(['New'])
  expect([...view.querySelectorAll('.docs-crumbs a')].map(link => link.getAttribute('href'))).toEqual(['/docs', '/docs/guides', '/docs/guides/data'])
  expect(view.querySelector('[rel=prev]')!.getAttribute('href')).toBe('/docs/guides/data')
})

test('the menu has icons on the folders, or on all the lines', async () => {
  expect((await sidebar({}, '/docs')).querySelectorAll('#docs-menu li .docs-icon:first-child')).toHaveLength(0)
  expect((await sidebar({ icons: 'all' }, '/docs')).querySelectorAll('#docs-menu li a .docs-icon')).toHaveLength(2)
})

test('an index page without text shows a card for each page, and a heading for each folder inside', async () => {
  const view = await sidebar({}, '/docs/guides')

  expect([...view.querySelectorAll('.docs-card')].map(card => [card.getAttribute('href'), card.textContent])).toEqual([['/docs/guides/pages', 'PagesFiles'], ['/docs/guides/data/redis', 'Redis']])
  expect(view.querySelector('.docs-folder h2 a')!.getAttribute('href')).toBe('/docs/guides/data')

  expect((await sidebar({ overview: false }, '/docs/guides')).querySelector('.docs-card')).toBeNull()
  expect((await sidebar({}, '/docs/api')).querySelector('.docs-card')).toBeNull()
})

test('<Pages /> shows the cards in a text, and the first page shows the folders', async () => {
  const { Frame, Pages } = await import('@tsugo/plugins/docs/parts')
  const view = await show(createElement(Frame, { ...(await dataOf({}, 0, tree)), className: 'a', children: createElement(Pages) }))

  expect(texts(view, '.docs-card strong')).toEqual(['Guides', 'API', 'Help'])
  expect([...view.querySelectorAll('.docs-card')].map(card => card.getAttribute('href'))).toEqual(['/docs/guides', '/docs/api', '/docs/help/faq'])

  const { renderToString } = await import('react-dom/server')

  expect(() => renderToString(createElement(Pages))).toThrow('must be in the text of a page')
})

test('the links below the title: the text of the page, and its file', async () => {
  const hrefs = (view: Element) => [...view.querySelectorAll('.docs-actions > a')].map(link => link.getAttribute('href'))
  const edit = 'https://github.com/acme/site/edit/main/'

  expect(hrefs(await sidebar({ edit }, '/docs/api'))).toEqual(['/docs/api.md', 'https://github.com/acme/site/edit/main/content/docs/api.mdx'])
  expect(hrefs(await sidebar({ edit }, '/docs/guides/data'))).toEqual(['/docs/guides/data.md'])
  expect((await sidebar({ markdown: false, breadcrumb: false }, '/docs/api')).querySelector('.docs-actions, .docs-crumbs')).toBeNull()

  const { CopyPage, PageActions } = await import('@tsugo/plugins/docs/parts')
  const data = await dataOf({ edit }, 1, tree)
  const closed = { ...data, page: { ...data.page, isGuarded: true } }

  expect(hrefs(await show(createElement(PageActions, closed)))).toEqual([`${edit}content/docs/api.mdx`])
  expect((await show(createElement(CopyPage, closed))).querySelector('button')!.textContent).toBe('Copy page')
})

test('an assistant opens with a question about the text of the page', async () => {
  const links = (view: Element) => [...view.querySelectorAll('#docs-assistants a')].map(link => link.getAttribute('href')!)
  const all = links(await sidebar({}, '/docs/api'))

  expect(all.map(href => new URL(href).host)).toEqual(['chatgpt.com', 'claude.ai', 'www.perplexity.ai', 'grok.com', 'cursor.com'])
  expect(new URL(all[1]!).searchParams.get('q')).toBe('Read https://example.com/docs/api.md, and then help me with my questions about it.')

  const [own, ...others] = links(await sidebar({ assistants: ['claude'], labels: { question: 'Leia {url}' } }, '/docs/api'))

  expect(new URL(own!).searchParams.get('q')).toBe('Leia https://example.com/docs/api.md')
  expect(others).toEqual([])
  expect((await sidebar({ assistants: [] }, '/docs/api')).querySelector('.docs-open-in')).toBeNull()
  expect((await sidebar({ markdown: false }, '/docs/api')).querySelector('.docs-open-in')).toBeNull()
  expect(() => docs({ assistants: ['other' as 'claude'] })).toThrow('docs(): "assistants" can be chatgpt, claude, perplexity, grok, cursor, and not "other"')
})

test('a wide page has no headings next to it, and a badge says its word to the CSS', async () => {
  const { Contents, SmallContents } = await import('@tsugo/plugins/docs/parts')
  const wide = content.map(page => ({ ...page, data: { wide: true, badge: 'GET' } }))
  const data = await dataOf({}, 1, wide)

  expect((await show(createElement(Contents, data))).innerHTML).toBe('')
  expect((await show(createElement(SmallContents, data))).innerHTML).toBe('')

  const { default: Sidebar } = await import('@tsugo/plugins/docs/templates/sidebar')
  const view = await show(createElement(Sidebar, { ...data, children: null }))

  expect(view.querySelector('.tsugo-docs')!.getAttribute('data-wide')).toBe('true')
  expect(view.querySelector('.docs-badge')!.getAttribute('data-badge')).toBe('GET')
})

test('a link to another site has an arrow', async () => {
  const { Links } = await import('@tsugo/plugins/docs/parts')
  const view = await show(createElement(Links, await dataOf({ links: [{ title: 'Blog', href: '/blog' }, { title: 'GitHub', href: 'https://github.com' }] })))

  expect([...view.querySelectorAll('a')].map(link => link.querySelectorAll('svg').length)).toEqual([0, 1])
})

test('the headings of the page are also above the text, for a small screen', async () => {
  const { SmallContents } = await import('@tsugo/plugins/docs/parts')

  expect(texts(await show(createElement(SmallContents, await dataOf({}, 1))), 'details a')).toEqual(['On a Mac', 'Homebrew'])
  expect((await show(createElement(SmallContents, await dataOf({}, 0)))).innerHTML).toBe('')
})

test('the button copies the text of the file', async () => {
  const { default: Copy } = await import('@tsugo/plugins/docs/copy.client')
  const copied: string[] = []

  const write = async ([item]: ClipboardItem[]) => void copied.push(await (await item!.getType('text/plain')).text())
  const writeText = async (text: string) => void copied.push(text)

  Object.defineProperty(navigator, 'clipboard', { value: { write, writeText }, configurable: true })
  globalThis.fetch = mock(async () => new Response('# The text')) as unknown as typeof fetch

  const view = await show(createElement(Copy, { file: '/docs/a.md', label: 'Copy' }))

  await click(view.querySelector('button'))
  await act(() => Bun.sleep(20))

  expect(copied).toEqual(['# The text'])
  expect(view.querySelector('button')!.dataset.done).toBe('true')

  const { ClipboardItem } = globalThis

  Object.assign(globalThis, { ClipboardItem: undefined })

  await click(view.querySelector('button'))
  await act(() => Bun.sleep(20))

  Object.assign(globalThis, { ClipboardItem })

  expect(copied).toHaveLength(2)
})

test('with the filter, the search has a second field at the right, which opens the same window', async () => {
  globalThis.fetch = mock(async () => Response.json([])) as unknown as typeof fetch

  expect((await sidebar({}, '/docs')).querySelectorAll('.docs-search')).toHaveLength(1)

  const view = await sidebar({ filter: true, labels: { search: 'Find' } }, '/docs')
  const field = view.querySelector('.docs-right .docs-search')!

  expect(field.textContent).toContain('Find')
  expect(view.querySelectorAll('dialog')).toHaveLength(1)

  await click(field)

  expect(view.querySelector('dialog')!.open).toBe(true)
})

test('the field filters the menu, opens the folders, and puts them back', async () => {
  const view = await sidebar({ filter: true }, '/docs')
  const input = view.querySelector<HTMLInputElement>('.docs-menu-filter input')!

  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

  const shown = () => [...view.querySelectorAll('nav a')].filter(link => link.closest('#docs-menu') && !link.closest('[hidden]')).map(link => link.getAttribute('href'))
  const open = () => [...view.querySelectorAll<HTMLDetailsElement>('#docs-menu details')].filter(details => details.open).length
  const all = shown()

  expect(open()).toBe(1)

  await press('/', {})

  expect(document.activeElement).toBe(input)

  await type('rédis')

  expect(shown()).toEqual(['/docs/guides/data/redis'])
  expect(open()).toBe(2)

  await type('data')

  expect(shown()).toEqual(['/docs/guides/data', '/docs/guides/data/redis'])

  await type('nothing')

  expect(shown()).toEqual([])
  expect(view.querySelector('[role=status]')!.textContent).toBe('No results for “nothing”')

  await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))

  expect(shown()).toEqual(all)
  expect(open()).toBe(1)

  await type('redis')
  await act(async () => void document.dispatchEvent(new Event('tsugo:page')))

  expect(input.value).toBe('')
})

test('each page is also a text, with the cards as a list of links', () => {
  const sources: Record<string, string> = { '/docs': 'Hello.\n\n<Pages />\n\nBye.', '/docs/guides/pages': '# Own title' }
  const pages = tree.map(page => ({ ...page, source: sources[page.path] ?? '', sections: page.path === '/docs/guides/pages' ? [section('own', 'Own title', 1)] : [] }))
  const files = docs().files!({ name: 'a', url: 'https://a.com', content: pages })

  expect(files['docs.md']).toBe('# Start\n\nHello.\n\n- [Guides](https://a.com/docs/guides.md)\n- [API](https://a.com/docs/api.md)\n- [Help](https://a.com/docs/help/faq.md)\n\nBye.\n')
  expect(files['docs/guides.md']).toBe('# Guides\n\n- [Pages](https://a.com/docs/guides/pages.md): Files\n- [Data](https://a.com/docs/guides/data.md)\n')
  expect(files['docs/guides/pages.md']).toBe('# Own title\n')
  expect(Object.keys(docs({ markdown: false }).files!({ name: 'a', url: 'https://a.com', content: pages }))).toEqual(['docs/search.json'])
  expect(docs({ path: '/' }).files!({ name: 'a', url: 'https://a.com', content: [{ ...page('/', 'Home', 1), source: '' }] })['index.md']).toBe('# Home\n')
})

test('a wrong value stops', () => {
  expect(() => docs({ align: 'right' as 'left' })).toThrow('"align" can be center, left')
  expect(() => docs({ icons: 'none' as 'all' })).toThrow('"icons" can be folders, all')
  expect(() => docs({ edit: 'acme/site' })).toThrow('"edit" must be an address')
})
