# @tsugo/tailwind

[Tailwind CSS](https://tailwindcss.com) 4 for a [tsugo](https://www.npmjs.com/package/@tsugo/core) app.

```ts
import { tailwind } from '@tsugo/tailwind'
import { defineConfig } from '@tsugo/core'

export default defineConfig({ name: 'My site', url: 'https://example.com', plugins: [tailwind()] })
```

Then write `@import 'tailwindcss';` in a CSS file of the app.
