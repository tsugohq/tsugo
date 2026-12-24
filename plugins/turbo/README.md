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

## Example: a form that changes only parts of the page

The new message goes to the end of the list, and the form becomes empty. If the text is too short, the form shows the error and keeps the text. Without JavaScript, the same form loads the page again.

```ts
// config/routes.ts
import { routes } from '@tsugo/core'

export default routes(({ post, patch }) => {
  post('/messages', 'messages/create')
  patch('/messages/:id', 'messages/update')
})
```

```tsx
// app/components/message.tsx
type Props = { id: string; text: string }

export function Message({ id, text }: Props) {
  return (
    <turbo-frame id={`message_${id}`}>
      <p>{text}</p>
      <a href={`/messages/${id}/edit`}>Edit</a>
    </turbo-frame>
  )
}
```

```tsx
// app/components/new_message.tsx
export function NewMessage({ error }: { error?: string }) {
  return (
    <form id="new_message" method="post" action="/messages">
      <input name="text" aria-label="Message" aria-invalid={Boolean(error)} />
      {error && <p>{error}</p>}

      <button>Send</button>
    </form>
  )
}
```

```tsx
// app/views/messages/index.tsx
import type { Load, Page } from '@tsugo/core'

import { Message } from '@/components/message'
import { NewMessage } from '@/components/new_message'
import { listMessages } from '@/models/message'

export async function load({ errors }: Load) {
  return { messages: await listMessages(), error: errors.text?.[0] }
}

export default function Messages({ messages, error }: Page<typeof load>) {
  return (
    <main>
      <title>Messages</title>

      <div id="messages">
        {messages.map(message => <Message key={message.id} {...message} />)}
      </div>

      <NewMessage error={error} />
    </main>
  )
}
```

```tsx
// app/actions/messages/create.tsx
import type { Action } from '@tsugo/core'
import { z } from 'zod'

import { Message } from '@/components/message'
import { NewMessage } from '@/components/new_message'
import { createMessage } from '@/models/message'

export const schema = z.object({ text: z.string().trim().min(3) })

export default async function create({ input }: Action<typeof schema>) {
  const message = await createMessage(input.text)

  return (
    <>
      <turbo-stream action="append" target="messages">
        <template><Message {...message} /></template>
      </turbo-stream>

      <turbo-stream action="replace" target="new_message">
        <template><NewMessage /></template>
      </turbo-stream>
    </>
  )
}
```

The link "Edit" opens this page inside the frame of the message:

```tsx
// app/views/messages/[id]/edit.tsx
import { type Load, notFound, type Page } from '@tsugo/core'

import { findMessage } from '@/models/message'

export async function load({ params, errors }: Load) {
  const message = await findMessage(params.id!)

  return message ? { message, error: errors.text?.[0] } : notFound()
}

export default function EditMessage({ message, error }: Page<typeof load>) {
  return (
    <turbo-frame id={`message_${message.id}`}>
      <form method="post" action={`/messages/${message.id}`}>
        <input type="hidden" name="_method" value="patch" />
        <input name="text" aria-label="Message" defaultValue={message.text} />
        {error && <p>{error}</p>}

        <button>Save</button>
      </form>
    </turbo-frame>
  )
}
```

```ts
// app/actions/messages/update.ts
import { type Action, redirect } from '@tsugo/core'
import { z } from 'zod'

import { updateMessage } from '@/models/message'

export const schema = z.object({ text: z.string().trim().min(3) })

export default async function update({ params, input }: Action<typeof schema>) {
  await updateMessage(params.id!, input.text)

  return redirect('/messages', 303)
}
```

HTML has only `get` and `post`, so the field `_method` gives the form the method PATCH.

A Go action sends the same tags with `*http.Response` and the content type `text/vnd.turbo-stream.html`. Use `html.EscapeString` or `html/template` for each value of a person.

## What it adds to Turbo

| Part | What occurs |
|---|---|
| Islands | They start on a new page, a frame and a stream, and stop when they go. After "back", they start again from their props |
| Forms | A form with errors keeps its text, and a second click does not send it again |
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
- `Message` and `NewMessage` above are components of the server. Put `'use client'` in a file only if it needs React in the browser.
- Without JavaScript, the browser loads the page again after an error, and the text in the form is lost.
- Live updates for all the people on a page come later.
