import type { ContentPage, Site } from '@tsugo/core'

import { type Group, isGroup, listOf, makeMenu, trailOf } from '@tsugo/plugins/docs/menu'
import { isBelow } from '@tsugo/plugins/docs/paths'

/** The address of the text of a page: /docs/install.md. */
export const markdownOf = (path: string) => (path === '/' ? '/index.md' : `${path}.md`)

/** The line of the component that shows the cards. */
const CARDS = /^<Pages\s*\/>$/gm

/** One file for each page, with its text as the author wrote it. The cards of an overview are a list of links here. */
export function makeMarkdown({ content, url }: Site, root: string, start: string): Record<string, string> {
  const pages = content.filter(({ path }) => isBelow(path, root))
  const menu = makeMenu(content, root, start)

  return Object.fromEntries(pages.map(page => {
    const { path, title, description, sections, source } = page
    const hasHeading = sections.some(({ depth }) => depth === 1)
    const list = listFor(menu, page).map(item => lineOf(item, url)).join('\n')
    const text = page.isEmpty ? list : source.replace(CARDS, () => list)

    const parts = [...(hasHeading ? [] : [`# ${title}`, description]), text]

    return [markdownOf(path).slice(1), `${parts.filter(Boolean).join('\n\n')}\n`]
  }))
}

function listFor(menu: Group[], page: ContentPage): Group['items'] {
  const group = trailOf(menu, page.path).at(-1)

  if (!group) return []

  const items = group.items.filter(item => isGroup(item) || item.path !== page.path)

  return group === menu[0] && group.index?.path === page.path ? [...items, ...menu.slice(1)] : items
}

function lineOf(item: ContentPage | Group, url: string): string {
  const page = isGroup(item) ? item.index : item
  const { path } = page ?? listOf(item as Group)[0]!

  return `- [${item.title}](${url}${markdownOf(path)})${page?.description ? `: ${page.description}` : ''}`
}
