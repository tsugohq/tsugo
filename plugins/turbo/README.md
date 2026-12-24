# @tsugo/turbo

[Turbo 8](https://turbo.hotwired.dev) for a [tsugo](https://www.npmjs.com/package/@tsugo/core) app: links and forms change the page without a reload. It works on a server and on a static site.

The [handbook of Turbo](https://turbo.hotwired.dev/handbook/introduction) is correct for tsugo too. This package connects Turbo to the islands, the sessions, `csp` and the hot reload.

## Start

```sh
pnpm add @tsugo/turbo
```

```ts
// tsugo.config.ts
import { defineConfig } from '@tsugo/core'
import { turbo } from '@tsugo/turbo'

export default defineConfig({
  name: 'Shop',
  url: 'https://shop.example.com',
  output: 'server',
  plugins: [turbo()],
})
```

Each link and each form now uses Turbo. A page gets one script of 27 kB (gzip). Without the plugin, a page without islands sends no JavaScript.

## Example: a list with a live filter

The list changes while the person writes. The field keeps the focus, and the address has the filter.

```tsx
// app/views/_layout.tsx
import type { ReactNode } from 'react'

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />

        <meta name="turbo-refresh-method" content="morph" />
        <meta name="turbo-refresh-scroll" content="preserve" />
      </head>

      <body>{children}</body>
    </html>
  )
}
```

```tsx
// app/components/filter.tsx
'use client'

export default function Filter({ value }: { value: string }) {
  return (
    <form
      action="/orders"
      data-turbo-frame="orders"
      data-turbo-action="replace"
      onInput={event => event.currentTarget.requestSubmit()}
    >
      <input name="q" aria-label="Filter" defaultValue={value} />
    </form>
  )
}
```

```tsx
// app/views/orders.tsx
import type { Load, Page } from '@tsugo/core'

import Filter from '@/components/filter'
import { findOrders } from '@/models/order'

export async function load({ query }: Load) {
  const text = query.get('q') ?? ''

  return { text, orders: await findOrders(text) }
}

export default function Orders({ text, orders }: Page<typeof load>) {
  return (
    <main>
      <title>Orders</title>

      <Filter value={text} />

      <turbo-frame id="orders">
        <ul>
          {orders.map(order => <li key={order.id}>{order.name}</li>)}
        </ul>
      </turbo-frame>
    </main>
  )
}
```

## What it adds to Turbo

| Part | What occurs |
|---|---|
| Islands | They start on a new page, a frame and a stream, and stop when they go. After "back", they start again from their props |
| Refresh with `morph` | An island gets its new props and keeps its state. The text that a person writes stays, and so does an open modal |
| Redirect to another site | It is a normal load, for example a checkout or a sign-in. The action runs one time |
| Messages of `flash` | They wait for the page that the person sees. A page that only loads early does not use them |
| `useLocation()` | It knows the new address, also in an element with `data-turbo-permanent` |
| `setSearchParams()` | "Back" changes the address and does not load the page |
| `csp` | It permits the progress bar of Turbo |
| Screen readers | They say the title of the new page |
| A new deploy | The next link does a normal load |

## Good to know

- `data-turbo="false"` on a link, a form or a part of the page gives the normal behavior.
- The two `<meta>` tags of the layout above are from Turbo. Without them, a refresh replaces the complete page.
- An island that must stay from page to page goes in an element with an `id` and `data-turbo-permanent`.
- Use `window.Turbo` in an island. An import of `@hotwired/turbo` there starts a second copy.
- An action answers with a redirect. An answer with `<turbo-stream>` from a `.tsx` action, and live updates, come later.
