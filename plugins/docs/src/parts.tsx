import type { ReactNode } from 'react'
import type { ContentPage, Load } from '@tsugo/core'

import ContentsList from '@tsugo/docs/contents.client'
import CopyButton from '@tsugo/docs/copy.client'
import { Glyph } from '@tsugo/docs/glyph'
import { Icon, iconOf } from '@tsugo/docs/icon'
import { type Group, makeMenu, makeTabs, pagesOf } from '@tsugo/docs/menu'
import ModeIsland from '@tsugo/docs/mode.client'
import type { DocsOptions, Labels } from '@tsugo/docs/options'
import SearchIsland from '@tsugo/docs/search.client'

export { Icon } from '@tsugo/docs/icon'
export type { Group, Tab } from '@tsugo/docs/menu'

export type Options = Omit<DocsOptions, 'labels'> & Required<Pick<DocsOptions, 'path' | 'theme' | 'mode'>> & { index: string; labels: Labels }

/** All that the parts need. A layout exports it as its own `load`. */
export function load({ content, page, options }: Load & { options: Options }) {
  const menu = makeMenu(content, options.path, options.labels.start)
  const tabs = makeTabs(menu, options.path)
  const list = menu.flatMap(pagesOf)
  const at = list.findIndex(({ path }) => path === page?.path)
  const group = menu.find(group => pagesOf(group).some(({ path }) => path === page?.path))
  const tab = tabs.find(({ groups }) => groups.includes(group!))

  return { menu, tabs, tab: tab!, group: group!, options, page: page!, previous: list[at - 1], next: list[at + 1] }
}

export type DocsData = ReturnType<typeof load>

type With<Name extends keyof DocsData> = Pick<DocsData, Name>

// Before the first paint, so that a page does not start in the other mode.
const SAVED_MODE = `{ const mode = localStorage.getItem('tsugo-docs-mode'); if (mode) document.documentElement.style.colorScheme = mode }`

/** The box around a template. It has the colors of the theme. */
export function Frame({ options: { theme, mode }, className, children }: With<'options'> & { className: string; children: ReactNode }) {
  return (
    <div className={`tsugo-docs ${className}`} data-theme={theme} data-mode={mode}>
      {mode === 'system' && <script dangerouslySetInnerHTML={{ __html: SAVED_MODE }} />}

      {children}
    </div>
  )
}

/** The logo or the name, and the version. */
export function BrandLink({ options: { brand, path } }: With<'options'>) {
  const { name = 'Docs', logo, logoDark, href = '/', version } = brand ?? {}

  return (
    <div className="docs-brand">
      <a href={brand ? href : path}>
        {logo && <img src={logo} alt={name} data-only={logoDark && 'light'} />}
        {logo && logoDark && <img src={logoDark} alt={name} data-only="dark" />}
        {!logo && name}
      </a>

      {version && <span className="docs-version">{version}</span>}
    </div>
  )
}

/** The search field, with its window. With "tabs", a person can search in only one section. */
export function Search({ options: { index, labels }, tabs = [] }: With<'options'> & Partial<With<'tabs'>>) {
  const { search, all, noResults, searchError } = labels
  const sections = tabs.map(({ folder, title }) => ({ folder, title }))

  return <SearchIsland index={index} labels={{ search, all, noResults, searchError }} sections={sections} />
}

/** The button that opens the menu on a small screen. */
export function MenuButton({ options: { labels } }: With<'options'>) {
  return (
    <button type="button" className="docs-icon-button docs-open" popoverTarget="docs-menu" aria-label={labels.menu}>
      <Glyph name="menu" />
    </button>
  )
}

/** Light or dark. Only if the config lets the person choose. */
export function ModeButton({ options: { mode, labels } }: With<'options'>) {
  return mode === 'system' ? <ModeIsland label={labels.mode} /> : null
}

export function Links({ options: { links = [] } }: With<'options'>) {
  return links.map(({ title, href }) => <a key={href} href={href}>{title}</a>)
}

export function ActionLink({ options: { action } }: With<'options'>) {
  return action ? <a className="docs-action" href={action.href}>{action.title}</a> : null
}

export function Note({ options: { note } }: With<'options'>) {
  return note ? <p className="docs-note">{note}</p> : null
}

/** One tab for each first folder. */
export function Tabs({ tabs, tab: current }: With<'tabs' | 'tab'>) {
  return (
    <nav className="docs-sections" aria-label="Sections">
      {tabs.map(({ folder, title, index, first }) => (
        <a key={folder} href={first.path} aria-current={folder === current.folder ? 'true' : undefined}>
          <PageIcon page={index} other="folder" />

          {title}
        </a>
      ))}
    </nav>
  )
}

type MenuProps = With<'page' | 'options'> & {
  /** The groups to show: all of them, or only those of a tab. */
  groups: Group[]

  /** Each group opens and closes. */
  folds?: boolean

  /** What comes after the list. */
  children?: ReactNode
}

/** The list of pages, by folder. On a small screen it is a drawer. */
export function Menu({ groups, page, options: { labels }, folds, children }: MenuProps) {
  const Part = folds ? FoldingGroup : OpenGroup

  return (
    <div id="docs-menu" popover="auto">
      <nav aria-label={labels.menu}>
        {groups.map(group => <Part key={group.folder} group={group} current={page.path} overview={labels.overview} />)}
      </nav>

      {children}
    </div>
  )
}

/** The place of the page: Docs / Guides / Pages. */
export function Crumbs({ tab, group, page, options }: With<'tab' | 'group' | 'page' | 'options'>) {
  const names = [tab.title, group.title, page.title]

  return (
    <nav className="docs-crumbs" aria-label="Breadcrumb">
      <a href={options.path}>{options.labels.home}</a>

      {names.filter((name, i) => name !== names[i + 1]).map(name => <span key={name} aria-current={name === page.title ? 'page' : undefined}>{name}</span>)}
    </nav>
  )
}

/** Copies the text of the page, for example to ask an AI about it. */
export function CopyPage({ options }: With<'options'>) {
  return <CopyButton from=".docs-body" label={options.labels.copy} />
}

/** The title and the description, for a text without its own "# title". */
export function Title({ page: { title, description, sections } }: With<'page'>) {
  return (
    <>
      {!sections.some(({ depth }) => depth === 1) && <h1>{title}</h1>}

      {description && <p className="docs-lead">{description}</p>}
    </>
  )
}

/** The headings of the page. */
export function Contents({ page, options }: With<'page' | 'options'>) {
  const headings = page.sections.filter(({ depth }) => depth === 2 || depth === 3)
  const top = Math.min(...headings.map(({ depth }) => depth))

  if (headings.length < 2) return null

  return (
    <nav className="docs-contents" aria-label={options.labels.contents}>
      <strong>
        <Glyph name="text" />

        {options.labels.contents}
      </strong>

      <ContentsList headings={headings.map(({ id, title, depth }) => ({ id, title, level: depth - top }))} />
    </nav>
  )
}

/** The links to the previous and the next page. */
export function NextLinks({ previous, next, options: { labels } }: With<'previous' | 'next' | 'options'>) {
  return (
    <nav className="docs-next" aria-label={`${labels.previous}, ${labels.next}`}>
      {previous && (
        <a href={previous.path} rel="prev">
          <small>{labels.previous}</small>

          <strong>{previous.title}</strong>
        </a>
      )}

      {next && (
        <a href={next.path} rel="next">
          <small>{labels.next}</small>

          <strong>{next.title}</strong>
        </a>
      )}
    </nav>
  )
}

type GroupProps = { group: Group; current: string; overview: string }

function FoldingGroup({ group, current, overview }: GroupProps) {
  const isCurrent = pagesOf(group).some(({ path }) => path === current)

  return (
    <details open={isCurrent}>
      <summary>
        <PageIcon page={group.index} other="folder" />

        <span>{group.title}</span>

        <Glyph name="chevron" />
      </summary>

      <GroupPages group={group} current={current} overview={overview} />
    </details>
  )
}

function OpenGroup({ group, current, overview }: GroupProps) {
  return (
    <section>
      <strong>{group.title}</strong>

      <GroupPages group={group} current={current} overview={overview} />
    </section>
  )
}

function GroupPages({ group, current, overview }: GroupProps) {
  return (
    <ul>
      {pagesOf(group).map(page => (
        <li key={page.path}>
          <a href={page.path} aria-current={page.path === current ? 'page' : undefined}>
            <PageIcon page={page} />

            {page === group.index && page.title === group.title ? overview : page.title}
          </a>
        </li>
      ))}
    </ul>
  )
}

function PageIcon({ page, other }: { page?: ContentPage; other?: 'folder' }) {
  const name = iconOf(page) ?? other

  return name ? <Icon name={name} /> : null
}
