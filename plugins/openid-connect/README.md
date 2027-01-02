# @tsugo/plugins/openid-connect

Sign-in with OpenID Connect for a [tsugo](https://www.npmjs.com/package/@tsugo/core) app: Clowk, Google, Microsoft Entra ID, Keycloak, Auth0, Okta, and each provider that follows the standard.

The plugin brings the routes, checks the answer of the provider, and keeps the person in the session.

## Start

```sh
pnpm add @tsugo/plugins
```

```ts
// tsugo.config.ts
import { defineConfig, env } from '@tsugo/core'
import { oidc } from '@tsugo/plugins/openid-connect'

export default defineConfig({
  name: 'Panel',
  url: env('APP_URL'),
  output: 'server',
  plugins: [oidc()],
})
```

```sh
# .env.local
OIDC_ISSUER=https://myapp.clowk.dev
OIDC_CLIENT_ID=...
OIDC_CLIENT_SECRET=...
```

In the provider, write the redirect URI `http://localhost:3000/auth/callback`.

| Route | What it does |
|---|---|
| `GET /auth/sign_in` | Sends the person to the provider. `?return_to=/orders` is the page for after the sign-in |
| `GET /auth/callback` | The provider sends the person here |
| `GET /auth/user` | `{ user }` as JSON, or `{ user: null }` |
| `POST /auth/sign_out` | Ends the session |

A line of `config/routes.ts` with the same address replaces one.

## The person

```ts
// app/hooks/account.ts
import { signedIn } from '@tsugo/plugins/openid-connect'

export const before = [{ action: signedIn }]
```

The pages and the actions of `/account`, also in Go, receive `user`: `id`, `email`, `email_verified`, `name` and `picture`. In a public page, `currentUser(ctx)` gives the person or `null`.

```tsx
// app/components/account_button.client.tsx
import { useOIDC } from '@tsugo/plugins/openid-connect/react'

export default function AccountButton() {
  const oidc = useOIDC()

  if (oidc.status === 'loading') return null

  if (!oidc.user) return <button onClick={() => oidc.signIn()}>Sign in</button>

  return <button onClick={oidc.signOut}>{oidc.user.name}: sign out</button>
}
```

## A provider for each customer

`setOIDCProvider` in a `before` hook wins over the config, only for this request:

```ts
// app/hooks/index.ts
import { type Context, notFound } from '@tsugo/core'
import { setOIDCProvider } from '@tsugo/plugins/openid-connect'

import { findTenant } from '@/models/tenant'

async function byTenant(ctx: Context) {
  const tenant = await findTenant(ctx.request.headers.get('host') ?? '')

  if (!tenant) return notFound()

  setOIDCProvider(ctx, tenant)
}

export const before = [{ action: byTenant }]
```

With `oidc({ runtime: true })`, the server starts without the `OIDC_` variables.

## More

The documentation has the options, your own callback, white label, an example app, and a page for each provider: https://tsugo.dev/docs/server/openid-connect
