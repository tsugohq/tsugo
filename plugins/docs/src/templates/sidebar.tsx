import type { Layout } from '@tsugo/core'

import '@tsugo/docs/docs.css'
import '@tsugo/docs/templates/sidebar.css'

import { ActionLink, BrandLink, Contents, Frame, Links, type load, Menu, MenuButton, ModeButton, NextLinks, Note, Search, Title } from '@tsugo/docs/parts'

export { load } from '@tsugo/docs/parts'

/**
 * All the pages at the left. It has only the public parts, so an app can copy it and change it.
 * It uses <div>, because the CSS of an app often changes each <header> and <footer>.
 */
export default function SidebarLayout({ children, ...docs }: Layout<typeof load>) {
  return (
    <Frame {...docs} className="docs-sidebar">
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
        <article className="docs-body">
          <Title {...docs} />

          {children}
        </article>

        <NextLinks {...docs} />
      </main>

      <Contents {...docs} />
    </Frame>
  )
}
