import { createContext, use } from 'react'
import type { ContentPage } from '@tsugo/core'

import { Card, Cards } from '@tsugo/plugins/docs/cards'
import { iconOf } from '@tsugo/plugins/docs/icon'
import { type Group, isGroup, listOf } from '@tsugo/plugins/docs/menu'

/** The place of the page in the menu, for the components of its text. Frame gives it. */
export const PlaceContext = createContext<{ menu: Group[]; trail: Group[]; page: ContentPage } | null>(null)

/** A card for each page of the folder, and a heading for each folder inside. */
export function Pages() {
  const place = use(PlaceContext)

  if (!place) throw new Error('<Pages /> must be in the text of a page that docs() shows, inside its <Frame>')

  const { menu, trail, page } = place
  const group = trail.at(-1)!
  const pages = group.pages.filter(({ path }) => path !== page.path)

  // The first page of all shows the first folders, and not all that they have.
  const isFirst = group === menu[0] && page.path === group.index?.path
  const folders = isFirst ? menu.slice(1) : []
  const inside = group.items.filter(isGroup)

  return (
    <>
      <PageCards items={[...pages, ...folders]} />

      {inside.map(folder => (
        <section key={folder.folder} className="docs-folder">
          <h2>{folder.index ? <a href={folder.index.path}>{folder.title}</a> : folder.title}</h2>

          {folder.index?.description && <p>{folder.index.description}</p>}

          <PageCards items={folder.items} />
        </section>
      ))}
    </>
  )
}

function PageCards({ items }: { items: Group['items'] }) {
  if (!items.length) return null

  return (
    <Cards>
      {items.map(item => {
        const page = isGroup(item) ? item.index : item
        const { path } = page ?? listOf(item as Group)[0]!

        return <Card key={path} title={item.title} href={path} icon={iconOf(page)}>{page?.description}</Card>
      })}
    </Cards>
  )
}
