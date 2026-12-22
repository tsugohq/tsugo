import type { Layout } from '@tsugo/core'

import '@tsugo/docs/docs.css'
import '@tsugo/docs/templates/topbar.css'

import { ActionLink, BrandLink, Contents, CopyPage, Crumbs, Frame, Links, type load, Menu, MenuButton, ModeButton, NextLinks, Note, Search, Tabs, Title } from '@tsugo/docs/parts'

export { load } from '@tsugo/docs/parts'

/**
 * One tab for each first folder. It has only the public parts, so an app can copy it and change it.
 * It uses <div>, because the CSS of an app often changes each <header> and <footer>.
 */
export default function TopbarLayout({ children, ...docs }: Layout<typeof load>) {
  return (
    <Frame {...docs} className="docs-topbar">
      <div className="docs-top">
        <div className="docs-bar">
          <BrandLink {...docs} />

          <nav className="docs-links" aria-label="Main">
            <Links {...docs} />
          </nav>

          <Search {...docs} />

          <ModeButton {...docs} />

          <ActionLink {...docs} />

          <MenuButton {...docs} />
        </div>

        <Tabs {...docs} />
      </div>

      <Menu {...docs} groups={docs.tab.groups}>
        <div className="docs-foot">
          <Links {...docs} />

          <Note {...docs} />
        </div>
      </Menu>

      <main className="docs-text">
        <div className="docs-head">
          <Crumbs {...docs} />

          <CopyPage {...docs} />
        </div>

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
