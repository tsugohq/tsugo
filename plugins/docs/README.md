# @tsugo/plugins/docs

Documentation pages for a [tsugo](https://www.npmjs.com/package/@tsugo/core) site: two templates, four themes, search and components.

```ts
import { docs } from '@tsugo/plugins/docs'
import { defineConfig } from '@tsugo/core'

export default defineConfig({
  name: 'My site',
  url: 'https://example.com',
  plugins: [docs({ template: 'topbar', theme: 'paper' })],
})
```

A page can be in a folder of a folder, and a folder without an `index.mdx` gets a page with a card for each of its pages. Each page is also a text, at its address with `.md`, and the menu "Open in" gives that text to ChatGPT, Claude, Perplexity, Grok or Cursor. For the reference of an API, add [`@tsugo/plugins/openapi`](https://github.com/tsugohq/tsugo/tree/main/plugins/openapi).

The pages are the `.mdx` files in `content/docs`. The icons are from [Lucide](https://lucide.dev) (ISC license), and those of the assistants from [lobe-icons](https://github.com/lobehub/lobe-icons) (MIT license). Both are in `src/icons.LICENSE`.
