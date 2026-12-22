# @tsugo/postcss

[PostCSS](https://postcss.org) plugins for a [Tsugo](https://www.npmjs.com/package/tsugo) app.

```ts
import { postcss } from '@tsugo/postcss'
import mixins from 'postcss-mixins'
import { defineConfig } from 'tsugo'

export default defineConfig({ name: 'My site', url: 'https://example.com', plugins: [postcss([mixins()])] })
```
