import type { Layout } from 'tsugo'

export default function RootLayout({ children }: Layout) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="stylesheet" href="/site.css" />
      </head>

      <body>
        <nav>
          <a href="/">Home</a>
          <a href="/blog">Blog</a>
        </nav>

        <main>{children}</main>
      </body>
    </html>
  )
}
