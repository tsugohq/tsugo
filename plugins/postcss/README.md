# @tsugo/plugins/postcss

[PostCSS](https://postcss.org) plugins for a [tsugo](https://www.npmjs.com/package/@tsugo/core) app.

```ts
import { postcss } from '@tsugo/plugins/postcss'
import mixins from 'postcss-mixins'
import { defineConfig } from '@tsugo/core'

export default defineConfig({ name: 'My site', url: 'https://example.com', plugins: [postcss([mixins()])] })
```
