# @tsugo/docs

Documentation pages for a [Tsugo](https://www.npmjs.com/package/tsugo) site: menu, search and components.

```ts
import { docs } from '@tsugo/docs'
import { defineConfig } from 'tsugo'

export default defineConfig({ name: 'My site', url: 'https://example.com', plugins: [docs()] })
```

The pages are the `.mdx` files in `content/docs`.
