# @tsugo/plugins/i18n

One page in many languages, for a [tsugo](https://www.npmjs.com/package/@tsugo/core) app, with [i18next](https://www.i18next.com). `i18n.t()` gives the text in the language of the person who asks, in a page, a model, an action or a hook.

## Start

```sh
pnpm add @tsugo/plugins
```

```ts
// tsugo.config.ts
import { defineConfig } from '@tsugo/core'
import { i18n } from '@tsugo/plugins/i18n/plugin'

export default defineConfig({
  name: 'Shop',
  url: 'https://shop.example.com',
  output: 'server',
  plugins: [i18n({ languages: ['en', 'pt'] })],
})
```

```yaml
# config/locales/pt.yml, and the same keys in en.yml
cart:
  title: Seu carrinho
  items_one: '{{count}} item'
  items_other: '{{count}} itens'
```

```tsx
// app/views/cart.tsx
import { i18n } from '@tsugo/plugins/i18n'

export default () => <h1>{i18n.t('cart.title')}</h1>
```

`/cart` is in English and `/pt/cart` is in Portuguese. A key that does not exist stops the build.

## Use

| Code | Use |
|---|---|
| `i18n.t('cart.title')` | In the server: the language of the request |
| `const { t, i18n, language } = useI18n()` | In an island. It renders again when the language changes |
| `await i18n.changeLanguage('pt')` | In a hook, for this request. In an island, for the browser |
| `i18n.getFixedT('pt')` | In a worker, where there is no person |
| `localePath('/cart')`, `localePath('/cart', 'pt')` | The address in the language of now, and the link that chooses one |

`detect` says where the language comes from, and the first one with an answer wins. This is the default:

```ts
i18n({ languages: ['en', 'pt'], detect: ['url', 'cookie', 'session', 'browser'] })
```

Without `url`, all the languages have the same address.

[The documentation](https://tsugo.dev/docs/guides/translations) has all of it.
