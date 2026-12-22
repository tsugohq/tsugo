# Tsugo

A web framework where a file is a route. It makes static sites, and apps with a server.

```sh
pnpm add tsugo react react-dom
```

`tsugo.config.ts`:

```ts
import { defineConfig } from 'tsugo'

export default defineConfig({ name: 'My site', url: 'https://example.com' })
```

`app/views/index.tsx`:

```tsx
export default function HomePage() {
  return <h1>Hello</h1>
}
```

Then run `pnpm tsugo dev`. You need [Bun](https://bun.sh) 1.4.5 or later.

This is an early version. The names can change before 1.0.
