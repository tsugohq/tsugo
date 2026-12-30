import type { Layout, Load } from '@tsugo/core'

import '@/site.css'
import '@/shell.css'

const LINKS = [
  { href: '/', title: 'Home' },
  { href: '/messages', title: 'Messages' },
]

export function load({ fullUrl }: Load) {
  return { path: new URL(fullUrl).pathname }
}

/** The shell of all the pages. Turbo makes each link and form change the page without a reload. */
export default function RootLayout({ path, children }: Layout<typeof load>) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="icon" href="/icon.svg" />

        <meta name="turbo-refresh-method" content="morph" />
        <meta name="turbo-refresh-scroll" content="preserve" />
      </head>

      <body>
        <header className="top">
          <a href="/" className="brand">my-app</a>

          <nav>
            {LINKS.map(({ href, title }) => (
              <a key={href} href={href} aria-current={href === path ? 'page' : undefined}>{title}</a>
            ))}
          </nav>
        </header>

        {children}
      </body>
    </html>
  )
}
