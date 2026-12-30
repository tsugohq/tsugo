# Tests

Starts a [tsugo](https://www.npmjs.com/package/@tsugo/core) app for its tests in [Vitest](https://vitest.dev).

`tsugo new` makes an app with its tests. For an app that exists:

```sh
pnpm tsugo test setup
```

This command adds the packages, the scripts, a first test and this file. It does not replace your files.

```ts
// vitest.config.ts
import { vitest } from '@tsugo/core/testing'
import { defineConfig } from 'vitest/config'

export default defineConfig({ plugins: [vitest()] })
```

```json
// package.json
{ "scripts": { "test": "bun --bun vitest run", "test:watch": "bun --bun vitest" } }
```

For a component, use [Testing Library](https://testing-library.com), with `// @vitest-environment happy-dom` in the first line of the test file.

```ts
// test/orders.test.ts
import { tsugo } from '@tsugo/core/testing'
import { expect, test } from 'vitest'

const app = await tsugo()

test('creates an order', async () => {
  const order = await app.http.post('/orders', { body: { size: 1 } })

  expect(order).toMatchObject({ ok: true, data: { size: 1 } })
})

test('shows the orders', async () => {
  const page = await app.get('/orders')

  expect(page.status).toBe(200)
  expect(await page.text()).toContain('Orders')
})
```

`app.http` is a person outside the app, so an action with `origin: 'app'` answers 404. `app.internal` is the `http` that a worker receives. It calls that action too, also from the worker:

```ts
test('the worker seals the order', async () => {
  expect(await app.internal.post('/seal', { body: { id: '1' } })).toMatchObject({ ok: true })

  await perform({ job: seal('1'), http: app.internal } as Worker<typeof seal>)
})
```

A WebSocket works in the same way. `next` waits for a message, in the order of the app:

```ts
test('answers in the chat', async () => {
  const socket = await app.socket('/chat')

  socket.send('hello')

  expect(await socket.next()).toBe('hello')

  await socket.close()
})
```

- `app.http` is the `http` of an action. It runs actions in TypeScript and Go.
- `app.get` opens a page, and gives a `Response`. It does not follow a redirect.
- `app.socket` opens a WebSocket with the session of the person. If the app refuses it, the error has the status.
- Each `await tsugo()` is a new person, without a session. It keeps its cookies.
- All the test files use one app, and so the same database. The app starts only if a test asks for it.
- The app has its own process, so `vi.mock` does not change it.
- The values for the tests, such as the address of a database, are in `.env.test`.
