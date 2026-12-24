# @tsugo/testing

Tests for a [tsugo](https://www.npmjs.com/package/@tsugo/core) app: its actions, pages and components. It brings Vitest, Testing Library and happy-dom.

```sh
pnpm add -D @tsugo/testing
```

```ts
// vitest.config.ts
import { defineConfig, tsugo } from '@tsugo/testing/vitest/config'

export default defineConfig({ plugins: [tsugo()] })
```

```json
{ "scripts": { "test": "vitest run", "test:watch": "vitest" } }
```

Add `test` and `vitest.config.ts` to `include` in `tsconfig.json`.

## Actions and pages

```ts
// test/orders.test.ts
import { expect, test, tsugo } from '@tsugo/testing/vitest'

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

## Components

```tsx
// test/components/counter.test.tsx
import Counter from '@/components/counter'
import { fireEvent, render, screen } from '@tsugo/testing/react'
import { expect, test } from '@tsugo/testing/vitest'

test('adds one', () => {
  render(<Counter />)

  fireEvent.click(screen.getByRole('button'))

  expect(screen.getByRole('button').textContent).toBe('1')
})
```

A test file that imports `@tsugo/testing/react` has a browser, and each test starts with an empty screen.

## Configuration

- The values for the tests, such as the address of a database, are in `.env.test`.
- The other options are the ones of Vitest, in `vitest.config.ts`.
