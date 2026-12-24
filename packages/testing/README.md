# @tsugo/testing

Starts a [tsugo](https://www.npmjs.com/package/@tsugo/core) app for its tests in [Vitest](https://vitest.dev).

`tsugo new` makes an app with its tests. For an app that exists:

```sh
pnpm tsugo test setup
```

This command adds the packages, the scripts, a first test and this file. It does not replace your files.

```ts
// vitest.config.ts
import { tsugo } from '@tsugo/testing/vitest/config'
import { defineConfig } from 'vitest/config'

export default defineConfig({ plugins: [tsugo()] })
```

```json
// package.json
{ "scripts": { "test": "bun --bun vitest run", "test:watch": "bun --bun vitest" } }
```

For a component, use [Testing Library](https://testing-library.com), with `// @vitest-environment happy-dom` in the first line of the test file.

```ts
// test/orders.test.ts
import { tsugo } from '@tsugo/testing/vitest'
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

- `app.http` is the `http` of an action. It runs actions in TypeScript and Go.
- `app.get` opens a page, and gives a `Response`. It does not follow a redirect.
- Each `await tsugo()` is a new person, without a session. It keeps its cookies.
- All the test files use one app, and so the same database. The app starts only if a test asks for it.
- The app has its own process, so `vi.mock` does not change it.
- The values for the tests, such as the address of a database, are in `.env.test`.
