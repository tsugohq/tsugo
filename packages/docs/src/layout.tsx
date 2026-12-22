import type { ContentPage, Layout, Load } from 'tsugo'

import '#docs/docs.css'

import type { DocsOptions } from '#docs/index'
import { type Group, makeMenu } from '#docs/menu'
import Search from '#docs/search.client'

type Options = DocsOptions & { path: string; index: string }

export function load({ content, page, options }: Load & { options: Options }) {
  const menu = makeMenu(content, options.path)
  const list = menu.flatMap(({ index, pages }) => (index ? [index, ...pages] : pages))
  const at = list.findIndex(({ path }) => path === page?.path)

  return { menu, options, page: page!, previous: list[at - 1], next: list[at + 1] }
}

export default function DocsLayout({ children, menu, options, page, previous, next }: Layout<typeof load>) {
  const headings = page.sections.filter(({ depth }) => depth === 2 || depth === 3)
  const top = Math.min(...headings.map(({ depth }) => depth))
  const contents = options.contents ?? 'On this page'

  return (
    <div className="tsugo-docs">
      <div className="docs-bar">
        <button type="button" className="docs-open" popoverTarget="docs-menu">{options.menu ?? 'Menu'}</button>

        <Search index={options.index} label={options.search ?? 'Search'} />
      </div>

      <nav id="docs-menu" popover="auto" aria-label={options.menu ?? 'Menu'}>
        {menu.map(group => <MenuGroup key={group.title} group={group} current={page.path} />)}
      </nav>

      <main className="docs-text">
        {children}

        <nav className="docs-next" aria-label="Next and previous page">
          {previous && <PageLink page={previous} rel="prev" />}

          {next && <PageLink page={next} rel="next" />}
        </nav>
      </main>

      {headings.length > 1 && (
        <nav className="docs-contents" aria-label={contents}>
          <strong>{contents}</strong>

          <ul>
            {headings.map(({ id, title, depth }) => (
              <li key={id} data-level={depth - top}>
                <a href={`#${id}`}>{title}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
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

function PageLink({ page, rel }: { page: ContentPage; rel: 'prev' | 'next' }) {
  return (
    <a href={page.path} rel={rel}>{rel === 'prev' ? `← ${page.title}` : `${page.title} →`}</a>
  )
}
