import type { ContentPage, Load } from 'tsugo'

import type { DocsOptions } from '@tsugo/docs/index'
import { type Group, makeMenu } from '@tsugo/docs/menu'
import SearchIsland from '@tsugo/docs/search.client'

export type { Group } from '@tsugo/docs/menu'

type Options = DocsOptions & { path: string; index: string }

/** All that the parts need. A layout exports it as its own `load`. */
export function load({ content, page, options }: Load & { options: Options }) {
  const menu = makeMenu(content, options.path)
  const list = menu.flatMap(({ index, pages }) => (index ? [index, ...pages] : pages))
  const at = list.findIndex(({ path }) => path === page?.path)

  return { menu, options, page: page!, previous: list[at - 1], next: list[at + 1] }
}

export type DocsData = ReturnType<typeof load>

/** The search field, with its window. */
export function Search({ options }: Pick<DocsData, 'options'>) {
  return <SearchIsland index={options.index} label={options.search ?? 'Search'} />
}

/** The button that opens the menu on a small screen. */
export function MenuButton({ options }: Pick<DocsData, 'options'>) {
  return <button type="button" className="docs-open" popoverTarget="docs-menu">{options.menu ?? 'Menu'}</button>
}

/** The list of pages, by folder. */
export function Menu({ menu, page, options }: Pick<DocsData, 'menu' | 'page' | 'options'>) {
  return (
    <nav id="docs-menu" popover="auto" aria-label={options.menu ?? 'Menu'}>
      {menu.map(group => <MenuGroup key={group.title} group={group} current={page.path} />)}
    </nav>
  )
}

/** The headings of the page. */
export function Contents({ page, options }: Pick<DocsData, 'page' | 'options'>) {
  const headings = page.sections.filter(({ depth }) => depth === 2 || depth === 3)
  const top = Math.min(...headings.map(({ depth }) => depth))
  const label = options.contents ?? 'On this page'

  if (headings.length < 2) return null

  return (
    <nav className="docs-contents" aria-label={label}>
      <strong>{label}</strong>

      <ul>
        {headings.map(({ id, title, depth }) => (
          <li key={id} data-level={depth - top}>
            <a href={`#${id}`}>{title}</a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** The links to the previous and the next page. */
export function NextLinks({ previous, next }: Pick<DocsData, 'previous' | 'next'>) {
  return (
    <nav className="docs-next" aria-label="Previous and next page">
      {previous && <a href={previous.path} rel="prev">{`← ${previous.title}`}</a>}

      {next && <a href={next.path} rel="next">{`${next.title} →`}</a>}
    </nav>
  )
}

function MenuGroup({ group, current }: { group: Group; current: string }) {
  return (
    <section>
      {group.title && <strong>{group.index ? <MenuLink page={group.index} current={current} /> : group.title}</strong>}

      <ul>
        {group.pages.map(page => (
          <li key={page.path}>
            <MenuLink page={page} current={current} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function MenuLink({ page: { path, title }, current }: { page: ContentPage; current: string }) {
  return (
    <a href={path} aria-current={path === current ? 'page' : undefined}>{title}</a>
  )
}
