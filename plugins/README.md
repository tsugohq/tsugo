# @tsugo/plugins

The plugins of [tsugo](https://www.npmjs.com/package/@tsugo/core).

```sh
pnpm add @tsugo/plugins
```

```ts
// tsugo.config.ts
import { defineConfig } from '@tsugo/core'
import { turbo } from '@tsugo/plugins/turbo'

export default defineConfig({
  name: 'Shop',
  url: 'https://example.com',
  output: 'server',
  plugins: [turbo()],
})
```

An app has only the plugins that it imports.

| Plugin | Use | It also needs |
|---|---|---|
| [`docs`](https://github.com/tsugohq/tsugo/tree/main/plugins/docs) | Documentation: two templates, four themes, search and components | |
| [`openapi`](https://github.com/tsugohq/tsugo/tree/main/plugins/openapi) | The reference of an API in the documentation, from an `openapi.yml` | |
| [`tailwind`](https://github.com/tsugohq/tsugo/tree/main/plugins/tailwind) | Tailwind CSS 4 | `tailwindcss @tailwindcss/node @tailwindcss/oxide` |
| [`postcss`](https://github.com/tsugohq/tsugo/tree/main/plugins/postcss) | Your own PostCSS plugins | |
| [`push-notifications`](https://github.com/tsugohq/tsugo/tree/main/plugins/push-notifications) | Push notifications for a PWA, from TypeScript and Go | |
| [`i18n`](https://github.com/tsugohq/tsugo/tree/main/plugins/i18n) | One page in many languages, with i18next and the language of each person | |
| [`openid-connect`](https://github.com/tsugohq/tsugo/tree/main/plugins/openid-connect) | Sign-in with OpenID Connect: Clowk, Google, Microsoft, Keycloak, Auth0, Okta and others | |
| [`turbo`](https://github.com/tsugohq/tsugo/tree/main/plugins/turbo) | Turbo 8: links and forms without a reload, and live pages | |
| [`anway`](https://github.com/tsugohq/tsugo/tree/main/plugins/anway) | [Anway](https://anway.clowk.in) workers: jobs, topics and cron | `@anway/client` |
| [`workers`](https://github.com/tsugohq/tsugo/tree/main/plugins/workers) | Workers for RabbitMQ, Kafka, Redis, BullMQ or your own server of messages | |

The documentation is at https://tsugo.dev/docs.
