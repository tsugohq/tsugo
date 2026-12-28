import '@/app.css'

import type { Layout, Load } from '@tsugo/core'

export function load({ session }: Load) {
  return { isSignedIn: session.get('userId') !== undefined }
}

export default function AppLayout({ isSignedIn, children }: Layout<typeof load>) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>

      <body>
        <header className="top">
          <a href="/" className="brand">Notes</a>

          {isSignedIn ? (
            <nav>
              <a href="/notes">Notes</a>
              <a href="/room">Room</a>

              <form method="post" action="/sign-out">
                <button className="quiet">Sign out</button>
              </form>
            </nav>
          ) : (
            <a href="/sign-in">Sign in</a>
          )}
        </header>

        <main>{children}</main>
      </body>
    </html>
  )
}
