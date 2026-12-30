import type { Layout } from '@tsugo/core'

import '@tsugo/plugins/docs/docs.css'
import '@tsugo/plugins/docs/templates/sidebar.css'

import {
  ActionLink,
  BrandLink,
  Contents,
  Crumbs,
  Frame,
  Links,
  type load,
  Menu,
  MenuButton,
  ModeButton,
  NextLinks,
  Note,
  Overview,
  PageActions,
  Search,
  SearchButton,
  SmallContents,
  Title,
} from '@tsugo/plugins/docs/parts'

export { load } from '@tsugo/plugins/docs/parts'

/**
 * All the pages at the left. The menu has only one field: with "filter", the search is at the right.
 * It has only the public parts, so an app can copy it and change it.
 * It uses <div>, because the CSS of an app often changes each <header> and <footer>.
 */
export default function SidebarLayout({ children, ...docs }: Layout<typeof load>) {
  const { filter } = docs.options

  return (
    <Frame {...docs} className={filter ? 'docs-sidebar docs-apart' : 'docs-sidebar'}>
      <div className="docs-side">
        <div className="docs-bar">
          <BrandLink {...docs} />

          <Search {...docs} />

          <MenuButton {...docs} />
        </div>

        <Menu {...docs} groups={docs.menu} folds>
          <div className="docs-foot">
            <Note {...docs} />

            <div>
              <Links {...docs} />

              <ActionLink {...docs} />

              <ModeButton {...docs} />
            </div>
          </div>
        </Menu>
      </div>

      <main className="docs-text">
        <Crumbs {...docs} />

        <article className="docs-body">
          <Title {...docs} />

          <PageActions {...docs} />

          <SmallContents {...docs} />

          {children}

          <Overview {...docs} />
        </article>

        <NextLinks {...docs} />
      </main>

      <div className="docs-right">
        {filter && <SearchButton {...docs} />}

        <Contents {...docs} />
      </div>
    </Frame>
  )
}
