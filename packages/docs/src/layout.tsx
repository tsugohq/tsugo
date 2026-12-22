import type { Layout } from 'tsugo'

import '#docs/docs.css'

import { Contents, type load, Menu, MenuButton, NextLinks, Search } from '#docs/parts.tsx'

export { load } from '#docs/parts.tsx'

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
