import type { ReactNode } from 'react'

import '@/site.css'

type OutageProps = { status: string; title: string; children: ReactNode }

/** A complete page with no layout, because the server does not answer when a person sees it. An island does not work here. */
export default function Outage({ status, title, children }: OutageProps) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>{title}</title>
      </head>

      <body>
        <main className="center">
          <h1>{status}</h1>

          <p>{children}</p>

          <a href="/">Try again</a>
        </main>
      </body>
    </html>
  )
}
