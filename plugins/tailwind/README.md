# @tsugo/plugins/tailwind

[Tailwind CSS](https://tailwindcss.com) 4 for a [tsugo](https://www.npmjs.com/package/@tsugo/core) app.

```sh
pnpm add @tsugo/plugins
pnpm add -D tailwindcss @tailwindcss/node @tailwindcss/oxide
```

```ts
import { tailwind } from '@tsugo/plugins/tailwind'
import { defineConfig } from '@tsugo/core'

export default defineConfig({ name: 'My site', url: 'https://example.com', plugins: [tailwind()] })
```

Then write `@import 'tailwindcss';` in a CSS file of the app.
