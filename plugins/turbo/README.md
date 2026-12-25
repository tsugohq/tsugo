# @tsugo/turbo

[Turbo 8](https://turbo.hotwired.dev) for a [tsugo](https://www.npmjs.com/package/@tsugo/core) app: links and forms change the page without a reload, and an open page changes when the data changes. Links also work on a static site.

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

Each link and each form now uses Turbo. A page gets one script of 29 kB (gzip). Without the plugin, a page without islands sends no JavaScript.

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
    <turbo-frame id={`message_${id}`} refresh="morph">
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

## Example: all the people see the change

`return` is for the person who clicked. `Turbo.broadcast` is for all the people who have the page open.

This function says who can listen, and to what. The name of its file is the name in `<turbo-channel>`. It gets the same context as a page, and `app/hooks/messages.ts` protects it as it protects `/messages`.

```ts
// app/channels/messages.ts
import type { Channel } from '@tsugo/turbo'

export default function messages({ session }: Channel) {
  return `team:${session.get('team')}`
}
```

The page of the last example gets one more tag:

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

      <turbo-channel name="messages" />

      <div id="messages">
        {messages.map(message => <Message key={message.id} {...message} />)}
      </div>

      <NewMessage error={error} />
    </main>
  )
}
```

The action sends the message to the team, and an empty form to the person:

```tsx
// app/actions/messages/create.tsx
import type { Action } from '@tsugo/core'
import { Turbo } from '@tsugo/turbo'
import { z } from 'zod'

import { Message } from '@/components/message'
import { NewMessage } from '@/components/new_message'
import { createMessage } from '@/models/message'

export const schema = z.object({ text: z.string().trim().min(3) })

export default async function create({ input, session }: Action<typeof schema>) {
  const message = await createMessage(input.text)

  Turbo.broadcast(
    `team:${session.get('team')}`,

    <turbo-stream action="append" target="messages">
      <template><Message {...message} /></template>
    </turbo-stream>,
  )

  return (
    <turbo-stream action="replace" target="new_message">
      <template><NewMessage /></template>
    </turbo-stream>
  )
}
```

In Go, the tag is text. This one updates the page of all who listen to `orders`:

```go
// app/actions/orders/sync.go
package orders

import (
	"go.tsugo.dev/sdk"
	"go.tsugo.dev/sdk/turbo"
)

func Sync(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (tsugo.None, error) {
	return tsugo.None{}, turbo.Broadcast(c, "orders", `<turbo-stream action="refresh"></turbo-stream>`)
}
```

### Which tag to send

- **`refresh`** is the simplest. Each browser loads its own page again, with its own session, and changes only the different parts. The text that a person writes stays. Use it for a dashboard. Many refreshes together become a few page loads, and the person who made the change does not get it.
- **`append`, `replace` and the others** send the HTML, with no page load. All get the same HTML, so do not put in it something that only one person can see. An element that `append` adds must have an `id`.

### The connection

- A hidden tab has no connection. When the person looks at it again, the page updates itself. After a lost connection it does the same.
- Each 5 minutes the browser asks again, so the hooks run again. If the session ended, the page goes to the sign-in.
- Call `Turbo.broadcast` after the transaction. Before that, a page that loads again reads the old data.
- **For now, a message goes only to the people on the same copy of the server.** With two or more copies, the others do not get it.
- With HTTP/1.1, a browser opens about 6 connections to a site, and each `<turbo-channel>` uses one. Put a proxy with HTTP/2 in front of the app if a page has more than one or two.

The tag has the attribute `connected` while it listens. This CSS tells the person that the data can be old:

```css
turbo-channel:not([connected])::after {
  content: 'No connection. The data can be old.';
  animation: turbo-channel-late 0s 3s both;
}

@keyframes turbo-channel-late {
  from { visibility: hidden }
}
```

## Example: a dashboard with boxes

The page opens immediately. A slow box arrives later, and a box at the end of the page loads only when the person sees it.

```tsx
// app/views/dashboard/index.tsx
export default function Dashboard() {
  return (
    <main>
      <title>Dashboard</title>

      <turbo-channel name="dashboard" />

      <turbo-frame id="sales" src="/dashboard/sales" refresh="morph">Loading…</turbo-frame>

      <turbo-frame id="stock" src="/dashboard/stock" refresh="morph" loading="lazy">Loading…</turbo-frame>
    </main>
  )
}
```

A box is a normal page that has a frame with the same `id`. The hooks of `/dashboard` protect it too.

```tsx
// app/views/dashboard/sales.tsx
import type { Load, Page } from '@tsugo/core'

import { salesOf } from '@/models/sale'

export async function load({ session }: Load) {
  return { total: await salesOf(session.get('team')) }
}

export default function Sales({ total }: Page<typeof load>) {
  return (
    <turbo-frame id="sales">
      <h2>Sales</h2>
      <p>{total}</p>
    </turbo-frame>
  )
}
```

```tsx
// app/views/dashboard/stock.tsx
import type { Page } from '@tsugo/core'

import { countStock } from '@/models/stock'

export async function load() {
  return { count: await countStock() }
}

export default function Stock({ count }: Page<typeof load>) {
  return (
    <turbo-frame id="stock">
      <h2>Stock</h2>
      <p>{count}</p>
    </turbo-frame>
  )
}
```

```ts
// app/channels/dashboard.ts
export default function dashboard() {
  return 'dashboard'
}
```

After a sale, only the box of the sales loads again. The message has no data, so each person gets the box from their own session:

```tsx
// app/actions/sales/create.tsx
import { type Action, redirect } from '@tsugo/core'
import { Turbo } from '@tsugo/turbo'
import { z } from 'zod'

import { createSale } from '@/models/sale'

export const schema = z.object({ price: z.coerce.number().positive() })

export default async function create({ input, session }: Action<typeof schema>) {
  await createSale(session.get('team'), input.price)

  Turbo.broadcast(
    'dashboard',

    <turbo-stream action="replace" method="morph" target="sales">
      <template><turbo-frame id="sales" src="/dashboard/sales" refresh="morph" /></template>
    </turbo-stream>,
  )

  return redirect('/dashboard', 303)
}
```

- **`refresh="morph"`** keeps the old content of the box until the new one arrives. It also keeps the text that a person writes in it. Without it, the box shows "Loading…" again.
- Put it also on a frame without `src` that can open a form, as `Message` above. Then a refresh of the page does not close the form.
- Many changes together become a few requests, and the box always shows the last one.
- If all the people can see the same data, send the content in the `<template>`, without `src`. Then no browser makes a request.
- The server makes the complete page of a box, with its layout, and the browser uses only the frame.

## What it adds to Turbo

| Part | What occurs |
|---|---|
| Islands | They start on a new page, a frame and a stream, and stop when they go. After "back", they start again from their props |
| Forms | A form with errors keeps its text, and a second click does not send it again |
| Frames | If the session ends, or a redirect goes to a page without the frame, the complete page opens. With only a wrong `id`, the frame shows "Content missing" and the console has the reason |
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
- The two `<meta>` tags of the layout above are from Turbo. Without them, a form that goes back to its page replaces the complete page. A `refresh` changes only the different parts, also without them.
- An island that must stay from page to page goes in an element with an `id` and `data-turbo-permanent`.
- Use `window.Turbo` in an island. An import of `@hotwired/turbo` there starts a second copy.
- `Message` and `NewMessage` above are components of the server. Put `'use client'` in a file only if it needs React in the browser.
- Without JavaScript, the browser loads the page again after an error, and the text in the form is lost.
