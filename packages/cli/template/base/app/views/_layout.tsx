import type { Layout } from '@tsugo/core'

import '@/site.css'

export default function RootLayout({ children }: Layout) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="icon" href="/icon.svg" />
      </head>

      <body>{children}</body>
    </html>
  )
}
