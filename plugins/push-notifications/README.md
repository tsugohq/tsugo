# @tsugo/plugins/push-notifications

Push notifications for a [tsugo](https://www.npmjs.com/package/@tsugo/core) app: the hook for the browser, the service worker, and `push.send` for the server, in TypeScript and Go.

You choose where to save the devices: a database, a file or another service.

## Start

```sh
pnpm add @tsugo/plugins
pnpm push-notifications keys
```

The command shows two keys. The public one goes in the config, and the private one only in the environment of the server.

```ts
// tsugo.config.ts
import { defineConfig } from '@tsugo/core'
import { pushNotifications } from '@tsugo/plugins/push-notifications'

export default defineConfig({
  name: 'Shop',
  url: 'https://shop.example.com',
  output: 'server',
  plugins: [pushNotifications({ publicKey: 'BP4z…' })],
})
```

```sh
# .env.local
PUSH_PRIVATE_KEY=…
PUSH_CONTACT=mailto:you@example.com
```

The app must have `public/icon.png`, which makes it a PWA.

## In the browser

```tsx
// app/components/bell.tsx
'use client'

import { http } from '@tsugo/core/http'
import { usePushNotification } from '@tsugo/plugins/push-notifications/react'

export default function Bell() {
  const { status, turnOn, turnOff } = usePushNotification()

  async function join() {
    const device = await turnOn()

    if (device) await http.post('/devices', { body: device })
  }

  async function leave() {
    const device = await turnOff()

    if (device) await http.post('/devices/remove', { body: device })
  }

  if (status === 'install') return <p>In Safari, touch Share, and then "Add to Home Screen". Open the app from there.</p>

  if (status === 'blocked') return <p>Turn the notifications on in the settings of this device.</p>

  if (status === 'loading' || status === 'unsupported') return null

  return <button onClick={status === 'on' ? leave : join}>{status === 'on' ? 'Turn off' : 'Turn on'}</button>
}
```

| `status` | Meaning |
|---|---|
| `on`, `off` | The state of this device |
| `install` | An iPhone or iPad, where the app must first be on the home screen |
| `blocked` | The person said no. The app cannot ask again |
| `unsupported` | This browser has no push notifications |
| `loading` | The first moment |

The hook also gives `device`, the current one. Its address can change, so save it again at times.

## On the server

A device is JSON: `{ endpoint, keys: { p256dh, auth } }`. Save it with any other data, such as the user.

```ts
import { push } from '@tsugo/plugins/push-notifications'

const { sent, gone, failed } = await push.send(devices, {
  title: 'New order',
  body: 'Ana, $ 40',
  url: '/orders/7',
  badge: 3,
})

await store.remove(gone)
```

```go
import "go.tsugo.dev/sdk/push"

result, err := push.Send(c, devices, push.Message{
	Title: "New order",
	Body:  "Ana, $ 40",
	URL:   "/orders/7",
	Badge: new(3),
})

store.Remove(result.Gone)
```

- `gone` has the devices that removed the app or turned the notifications off. Delete them.
- `failed` has the ones that can work later. A device that fails does not stop the others.
- The devices come back with all their data, for example the `id` of your table. In Go, put `push.Device` in your struct.
- Other options: `tag` replaces an older notification, `ttl` is the time that it can wait, and `urgency` can save the battery.
- Only the server can send, because the private key is there.

## What a PWA needs, and what this package does

| The browser asks for | This plugin |
|---|---|
| On an iPhone, the app on the home screen (iOS 16.4 or later) | Gives the status `install` |
| The question only after a touch | Asks in `turnOn()`, so call it in a click |
| The public key as bytes | Changes the text to bytes |
| A notification for each message | The worker always shows one |
| HTTPS | Nothing to do on `localhost`. A phone needs a real address |

The number on the icon stays until you change it. To remove it when the person opens the app: `navigator.clearAppBadge?.()`.
