import type { ContentPage } from '@tsugo/core'

import { isBelow } from '@tsugo/plugins/docs/paths'

export type Group = {
  /** The address of the folder. */
  folder: string
  title: string

  /** The index page of the folder. */
  index?: ContentPage

  /** The other pages of the folder. */
  pages: ContentPage[]

  /** The pages and the folders inside, in the order of the menu. */
  items: Array<ContentPage | Group>

  /** The heading above this folder and its neighbors: "section: Build" in the index page of a first folder. */
  section?: string
}

/** One tab for each first folder. The pages without a folder are the first tab. */
export type Tab = { folder: string; title: string; index?: ContentPage; first: ContentPage; groups: Group[] }

export const isGroup = (item: ContentPage | Group): item is Group => 'folder' in item

/** The first folders, with their own folders inside. "start" is the title of the pages without a folder. */
export function makeMenu(content: ContentPage[], root: string, start: string): Group[] {
  const pages = content.filter(({ path }) => isBelow(path, root))
  const folders = [...new Set(pages.flatMap(({ path }) => foldersOf(path)))].filter(folder => isBelow(folder, root))

  const groupOf = (folder: string, depth: number): Group => {
    const index = pages.find(({ path }) => path === folder)

    // guides/index.mdx is the first page of the group "guides", and not a page of the folder above.
    const own = pages.filter(({ path }) => path !== folder && parentOf(path) === folder && !folders.includes(path))
    const inside = depth ? foldersIn(folder).map(other => groupOf(other, depth + 1)) : []

    return {
      folder,
      title: index?.title ?? (folder === root ? start : nameOf(folder)),
      index,
      pages: own,
      items: [...own, ...inside].sort(compareItems),
      section: depth === 1 && index?.data.section ? String(index.data.section) : undefined,
    }
  }

  const foldersIn = (folder: string) => folders.filter(other => other !== folder && parentOf(other) === folder)
  const first = { ...groupOf(root, 0), title: start }
  const others = foldersIn(root).map(folder => groupOf(folder, 1)).sort(compareItems)

  return bySection([first, ...others].filter(group => listOf(group).length))
}

/** All the pages of a folder, in the order of the menu. */
export const listOf = ({ index, items }: Group): ContentPage[] => [...(index ? [index] : []), ...items.flatMap(item => (isGroup(item) ? listOf(item) : [item]))]

/** The folders from the first one to the one that has the page. */
export function trailOf(groups: Group[], path: string | undefined): Group[] {
  const group = groups.find(group => listOf(group).some(page => page.path === path))

  return group ? [group, ...trailOf(group.items.filter(isGroup), path)] : []
}

export function makeTabs(menu: Group[]): Tab[] {
  // The tab already has the name of the folder, so it needs no heading of a section.
  return menu.map(group => ({ folder: group.folder, title: group.title, index: group.index, first: listOf(group)[0]!, groups: [{ ...group, section: undefined }] }))
}

/** Brings the folders of one section together, at the place of the first one. */
function bySection(groups: Group[]): Group[] {
  return groups.flatMap((group, i) => {
    if (!group.section) return [group]

    const all = groups.filter(({ section }) => section === group.section)

    return groups.indexOf(all[0]!) === i ? all : []
  })
}

function compareItems(a: ContentPage | Group, b: ContentPage | Group) {
  return orderOf(a) - orderOf(b) || pathOf(a).localeCompare(pathOf(b))
}

const orderOf = (item: ContentPage | Group) => (isGroup(item) ? item.index?.order : item.order) ?? Infinity
const pathOf = (item: ContentPage | Group) => (isGroup(item) ? item.folder : item.path)

/** /a/b/c is in /a/b and in /a. */
function foldersOf(path: string): string[] {
  const parent = parentOf(path)

  return parent === '/' ? [parent] : [parent, ...foldersOf(parent)]
}

function parentOf(path: string) {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}

function nameOf(folder: string) {
  const name = folder.split('/').at(-1)!.replaceAll(/[-_]/g, ' ')

  return name.charAt(0).toUpperCase() + name.slice(1)
}
