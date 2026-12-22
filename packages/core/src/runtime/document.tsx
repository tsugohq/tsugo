import type { LayoutModule } from '@tsugo/core/runtime/types'

/** The layout of an app that has no _layout.tsx. */
export function defaultLayout(lang: string): LayoutModule {
  return {
    default: function Document({ children }) {
      return (
        <html lang={lang}>
          <head>
            <meta charSet="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
          </head>

          <body>{children}</body>
        </html>
      )
    },
  }
}
