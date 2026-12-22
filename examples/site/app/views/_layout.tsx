import type { Layout } from 'tsugo'

import '@/site.css'

export default function RootLayout({ children }: Layout) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>

      <body>
        <header>
          <a href="/">Tsugo</a>

          <nav>
            <a href="/docs">Docs</a>
            <a href="/blog">Blog</a>
          </nav>
        </header>

        {children}
      </body>
    </html>
  )
}
