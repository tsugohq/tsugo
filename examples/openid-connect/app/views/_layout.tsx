import '@/app.css'

import type { Layout, Load } from '@tsugo/core'
import { currentUser } from '@tsugo/plugins/openid-connect'

import PersonMenu from '@/components/person_menu.client'

export function load(ctx: Load) {
  return { person: currentUser(ctx), error: ctx.flash.error }
}

export default function RootLayout({ person, error, children }: Layout<typeof load>) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>

      <body>
        <header className="top">
          <a href="/">Panel</a>

          <PersonMenu user={person} />
        </header>

        <main>
          {error && <p className="error">{error}</p>}

          {children}
        </main>
      </body>
    </html>
  )
}
