import type { ReactNode } from 'react'
import type { ContentPage, Load } from '@tsugo/core'

import { AssistantLinks } from '@tsugo/plugins/docs/assistants'
import ContentsList from '@tsugo/plugins/docs/contents.client'
import CopyButton from '@tsugo/plugins/docs/copy.client'
import FilterIsland from '@tsugo/plugins/docs/filter.client'
import { Glyph } from '@tsugo/plugins/docs/glyph'
import { Icon, iconOf } from '@tsugo/plugins/docs/icon'
import { markdownOf } from '@tsugo/plugins/docs/markdown'
import { type Group, isGroup, listOf, makeMenu, makeTabs, trailOf } from '@tsugo/plugins/docs/menu'
import ModeIsland from '@tsugo/plugins/docs/mode.client'
import type { DocsOptions, Labels, Link } from '@tsugo/plugins/docs/options'
import { Pages, PlaceContext } from '@tsugo/plugins/docs/pages'
import { SAVED_MODE } from '@tsugo/plugins/docs/saved_mode'
import SearchIsland from '@tsugo/plugins/docs/search.client'
import SearchButtonIsland from '@tsugo/plugins/docs/search_button.client'

export { Icon } from '@tsugo/plugins/docs/icon'
export { Pages } from '@tsugo/plugins/docs/pages'
export type { Group, Tab } from '@tsugo/plugins/docs/menu'

type WithDefault = 'path' | 'theme' | 'mode' | 'align' | 'icons' | 'breadcrumb' | 'markdown' | 'overview' | 'filter' | 'assistants'

export type Options = Omit<DocsOptions, 'labels'> & Required<Pick<DocsOptions, WithDefault>> & { index: string; labels: Labels }

/** All that the parts need. A layout exports it as its own `load`. */
export function load({ content, page, options, fullUrl }: Load & { options: Options }) {
  const menu = makeMenu(content, options.path, options.labels.start)
  const tabs = makeTabs(menu)
  const list = menu.flatMap(listOf)
  const at = list.findIndex(({ path }) => path === page?.path)
  const trail = trailOf(menu, page?.path)
  const tab = tabs.find(({ folder }) => folder === trail[0]?.folder)

  return { menu, tabs, tab: tab!, trail, group: trail.at(-1)!, options, page: page!, address: fullUrl, previous: list[at - 1], next: list[at + 1] }
}

export type DocsData = ReturnType<typeof load>

type With<Name extends keyof DocsData> = Pick<DocsData, Name>

type FrameProps = With<'options' | 'menu' | 'trail' | 'page'> & { className: string; children: ReactNode }

/** The box around a template. It has the colors of the theme. */
export function Frame({ options: { theme, mode, align }, menu, trail, page, className, children }: FrameProps) {
  return (
    <div className={`tsugo-docs ${className}`} data-theme={theme} data-mode={mode} data-align={align} data-wide={isWide(page) || undefined}>
      {mode === 'system' && <script dangerouslySetInnerHTML={{ __html: SAVED_MODE }} />}

      <PlaceContext value={{ menu, trail, page }}>{children}</PlaceContext>
    </div>
  )
}

/** "wide: true" at the top of a page: the text has all the space, and the headings are not next to it. */
const isWide = ({ data }: ContentPage) => data.wide === true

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

/** The same field in a second place, for a layout that moves it on a wide screen. It opens the window of <Search>. */
export function SearchButton({ options: { labels } }: With<'options'>) {
  return <SearchButtonIsland label={labels.search} />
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
  return links.map(link => <OutLink key={link.href} {...link} />)
}

export function ActionLink({ options: { action } }: With<'options'>) {
  return action ? <OutLink {...action} className="docs-action" /> : null
}

/** A link to another site has an arrow. */
function OutLink({ title, href, className }: Link & { className?: string }) {
  return (
    <a href={href} className={className}>
      {title}

      {/^https?:/.test(href) && <Glyph name="out" />}
    </a>
  )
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

type MenuProps = With<'page' | 'trail' | 'options'> & {
  /** The groups to show: all of them, or only those of a tab. */
  groups: Group[]

  /** Each group opens and closes. */
  folds?: boolean

  /** What comes after the list. */
  children?: ReactNode
}

/** The list of pages, by folder. On a small screen it is a drawer. */
export function Menu({ groups, page, trail, options, folds, children }: MenuProps) {
  const { labels, filter, icons } = options
  const Part = folds ? FoldingGroup : OpenGroup
  const shared = { current: page.path, trail, overview: labels.overview, hasAllIcons: icons === 'all' }

  return (
    <div id="docs-menu" popover="auto">
      {filter && <FilterIsland labels={{ filter: labels.filter, noResults: labels.noResults }} />}

      <nav aria-label={labels.menu}>
        {partsOf(groups).map(({ section, groups }) => (
          <div key={groups[0]!.folder} className="docs-part">
            {section && <strong className="docs-section">{section}</strong>}

            {groups.map(group => <Part key={group.folder} group={group} {...shared} />)}
          </div>
        ))}
      </nav>

      {children}
    </div>
  )
}

/** The folders that are together below one heading. */
function partsOf(groups: Group[]) {
  const parts: Array<{ section?: string; groups: Group[] }> = []

  for (const group of groups) {
    const last = parts.at(-1)

    if (last && last.section === group.section) last.groups.push(group)
    else parts.push({ section: group.section, groups: [group] })
  }

  return parts
}

/** The place of the page: Docs / Guides / Pages. */
export function Crumbs({ trail, page, options: { path, labels, breadcrumb } }: With<'trail' | 'page' | 'options'>) {
  if (!breadcrumb) return null

  const folders = trail.filter(({ folder, index }) => folder !== path && index !== page)

  return (
    <nav className="docs-crumbs" aria-label="Breadcrumb">
      <a href={path}>{labels.home}</a>

      {folders.map(({ folder, title, index }) => (index ? <a key={folder} href={index.path}>{title}</a> : <span key={folder}>{title}</span>))}

      <span aria-current="page">{page.title}</span>
    </nav>
  )
}

/** Copies the page, for example to ask an AI about it. With "markdown", it is the text that the author wrote. */
export function CopyPage({ options: { markdown, labels }, page }: With<'options' | 'page'>) {
  if (markdown && !page.isGuarded) return <CopyButton file={markdownOf(page.path)} label={labels.copy} />

  return <CopyButton from=".docs-body" label={labels.copy} />
}

/** The links below the title: copy the text, see the text, ask an assistant about it, and change the file. */
export function PageActions({ options: { markdown, edit, labels, assistants }, page, address }: With<'options' | 'page'> & Partial<With<'address'>>) {
  const text = markdown && !page.isGuarded ? markdownOf(page.path) : null
  const source = edit && page.file ? `${edit.replace(/\/$/, '')}/${page.file}` : null

  if (!text && !source) return null

  return (
    <div className="docs-actions">
      {text && <CopyButton file={text} label={labels.copyMarkdown} />}

      {text && (
        <a className="docs-button" href={text} target="_blank" aria-label={labels.viewMarkdown}>
          <Glyph name="file" />

          <span>{labels.viewMarkdown}</span>
        </a>
      )}

      {text && address && assistants.length > 0 && (
        <>
          <button type="button" className="docs-button docs-open-in" popoverTarget="docs-assistants" aria-label={labels.openIn}>
            <Glyph name="spark" />

            <span>{labels.openIn}</span>
          </button>

          <div id="docs-assistants" popover="auto">
            <AssistantLinks names={assistants} question={labels.question.replace('{url}', () => new URL(text, address).href)} />
          </div>
        </>
      )}

      {source && (
        <a className="docs-button" href={source} aria-label={labels.edit}>
          <Glyph name="pencil" />

          <span>{labels.edit}</span>
        </a>
      )}
    </div>
  )
}

/** The cards of a folder, if its index page has no text of its own. A layout puts it after the text. */
export function Overview({ options: { overview }, trail, page }: With<'options' | 'trail' | 'page'>) {
  return overview && page.isEmpty && trail.at(-1)?.index === page ? <Pages /> : null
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

/** The headings of the page, next to the text on a wide screen. */
export function Contents({ page, options: { labels } }: With<'page' | 'options'>) {
  const headings = headingsOf(page)

  if (headings.length < 2 || isWide(page)) return null

  return (
    <nav className="docs-contents" aria-label={labels.contents}>
      <strong>
        <Glyph name="text" />

        {labels.contents}
      </strong>

      <ContentsList headings={headings} />
    </nav>
  )
}

/** The headings of the page on a small screen: a line above the text that opens. */
export function SmallContents({ page, options: { labels } }: With<'page' | 'options'>) {
  const headings = headingsOf(page)

  if (headings.length < 2 || isWide(page)) return null

  return (
    <details className="docs-headings">
      <summary>
        <span>{labels.contents}</span>

        <Glyph name="chevron" />
      </summary>

      <ul>
        {headings.map(({ id, title, level }) => (
          <li key={id} data-level={level}>
            <a href={`#${id}`}>{title}</a>
          </li>
        ))}
      </ul>
    </details>
  )
}

function headingsOf({ sections }: ContentPage) {
  const headings = sections.filter(({ depth }) => depth === 2 || depth === 3)
  const top = Math.min(...headings.map(({ depth }) => depth))

  return headings.map(({ id, title, depth }) => ({ id, title, level: depth - top }))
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

type GroupProps = { group: Group; current: string; trail: Group[]; overview: string; hasAllIcons: boolean }

function FoldingGroup(props: GroupProps) {
  const { group, trail } = props

  return (
    <details open={trail.includes(group)}>
      <summary>
        <PageIcon page={group.index} other="folder" />

        <FolderName {...props} />
      </summary>

      <GroupItems {...props} />
    </details>
  )
}

function OpenGroup(props: GroupProps) {
  return (
    <section>
      <strong>{props.group.title}</strong>

      <GroupItems {...props} />
    </section>
  )
}

function FolderName({ group }: GroupProps) {
  return (
    <>
      <span>{group.title}</span>

      <Badge page={group.index} />

      <Glyph name="chevron" />
    </>
  )
}

function GroupItems(props: GroupProps) {
  const { group, current, overview, hasAllIcons } = props
  const { index, items } = group

  const line = (page: ContentPage, title = page.title) => (
    <li key={page.path}>
      <a href={page.path} aria-current={page.path === current ? 'page' : undefined}>
        {hasAllIcons && <PageIcon page={page} />}

        <span>{title}</span>

        {page !== index && <Badge page={page} />}
      </a>
    </li>
  )

  return (
    <ul>
      {index && line(index, index.title === group.title ? overview : index.title)}

      {items.map(item => (isGroup(item) ? <InnerGroup key={item.folder} {...props} group={item} /> : line(item)))}
    </ul>
  )
}

/** A folder in another folder. It opens and closes in all the templates. */
function InnerGroup(props: GroupProps) {
  const { group, trail, hasAllIcons } = props

  return (
    <li>
      <details open={trail.includes(group)}>
        <summary>
          {hasAllIcons && <PageIcon page={group.index} />}

          <FolderName {...props} />
        </summary>

        <GroupItems {...props} />
      </details>
    </li>
  )
}

/** A small word next to a line of the menu: "badge: New" at the top of the file. CSS can find it by its word. */
function Badge({ page }: { page?: ContentPage }) {
  const badge = page?.data.badge ? String(page.data.badge) : null

  return badge && <span className="docs-badge" data-badge={badge}>{badge}</span>
}

function PageIcon({ page, other }: { page?: ContentPage; other?: 'folder' }) {
  const name = iconOf(page) ?? other

  return name ? <Icon name={name} /> : null
}
