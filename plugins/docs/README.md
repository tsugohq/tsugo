# @tsugo/docs

Documentation pages for a [tsugo](https://www.npmjs.com/package/@tsugo/core) site: two templates, four themes, search and components.

```ts
import { docs } from '@tsugo/docs'
import { defineConfig } from '@tsugo/core'

export default defineConfig({
  name: 'My site',
  url: 'https://example.com',
  plugins: [docs({ template: 'topbar', theme: 'paper' })],
})
```

The pages are the `.mdx` files in `content/docs`. The icons are from [Lucide](https://lucide.dev) (ISC license, in `src/icons.LICENSE`).
