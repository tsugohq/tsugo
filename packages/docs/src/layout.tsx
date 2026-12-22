import type { Layout } from 'tsugo'

import '@tsugo/docs/docs.css'

import { Contents, type load, Menu, MenuButton, NextLinks, Search } from '@tsugo/docs/parts'

export { load } from '@tsugo/docs/parts'

/** The layout of docs(). It has only the public parts, so an app can copy it and change it. */
export default function DocsLayout({ children, ...docs }: Layout<typeof load>) {
  return (
    <div className="tsugo-docs">
      <div className="docs-bar">
        <MenuButton {...docs} />

        <Search {...docs} />
      </div>

      <Menu {...docs} />

      <main className="docs-text">
        {children}

        <NextLinks {...docs} />
      </main>

      <Contents {...docs} />
    </div>
  )
}
