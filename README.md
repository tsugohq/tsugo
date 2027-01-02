# tsugo

A web framework where a file is a route. It makes static sites, and apps with a server.

- TypeScript is the default language. An action can also be a Go file.
- `config/routes.ts` has the methods and addresses of the actions, as in Rails.
- A page sends JavaScript to the browser only when it has an island.
- An action can open a WebSocket, in TypeScript and in Go, with the same hooks and session as the others.
- The output is a folder of files, or one executable.
- `dev` shows each change at once, and keeps the state of the page.
- Installed apps (PWA) are included. Documentation, Tailwind and PostCSS are plugins.

```tsx
export default function HomePage() {
  return <h1>Hello</h1>
}
```

This file is `app/views/index.tsx`, and it answers `/`.

```ts
import { socket } from '@tsugo/core'

export default function echo() {
  return socket(connection => ({
    message: data => connection.send(data),
  }))
}
```

This file is `app/actions/echo.ts`, and it opens a WebSocket at `/echo`.

## Start

```sh
npm i -g @tsugo/cli
tsugo new my-app
```

Without a global command, use `npx @tsugo/cli new my-app`. You need [Bun](https://bun.sh) 1.4.5 or later.

## Plugins

All of them are in one package, `@tsugo/plugins`. An app has only the ones that it imports in `tsugo.config.ts`.

| Plugin | Use |
|---|---|
| `@tsugo/plugins/docs` | Documentation: two templates, four themes, search and components |
| `@tsugo/plugins/openapi` | The reference of an API in the documentation, from an `openapi.yml` |
| `@tsugo/plugins/tailwind` | Tailwind CSS 4 |
| `@tsugo/plugins/postcss` | Your own PostCSS plugins |
| `@tsugo/plugins/push-notifications` | Push notifications for a PWA, from TypeScript and Go |
| `@tsugo/plugins/i18n` | One page in many languages, with i18next and the language of each person |
| `@tsugo/plugins/openid-connect` | Sign-in with OpenID Connect: Clowk, Google, Microsoft, Keycloak, Auth0, Okta and others |
| `@tsugo/plugins/turbo` | Turbo 8: links and forms without a reload, and live pages |
| `@tsugo/plugins/anway` | [Anway](https://anway.clowk.in) workers: jobs, topics and cron |
| `@tsugo/plugins/workers` | Workers for RabbitMQ, Kafka, Redis, BullMQ or your own server of messages |

## Memory

A complete app: pages, sessions, live pages with Redis, Postgres, documentation, Tailwind, and actions in TypeScript and in Go.

| | `docker stats` | RSS of the processes |
|---|---|---|
| After the start | 16 MB | 61 MB: 51 for the server, 10 for Go |
| Under load, 100 connections | 116 to 160 MB | |
| Without requests, after the load | 65 to 82 MB | 113 to 130 MB: 90 to 106 for the server, 23 for Go |

Measured on 2026-12-25 in Docker on Linux (arm64), with 2 cores and three clean starts. Postgres and Redis are not in the numbers. An app without a `.go` file has no second process. The workers of `@tsugo/plugins/anway` are not in the numbers.

## Examples

- [`examples/site`](examples/site): a static site with a blog, documentation and an island.
- [`examples/app`](examples/app): accounts, a protected area, Postgres, and a room where people write to each other over a WebSocket in Go. `pnpm e2e` runs it in Docker.
- [`examples/openid-connect`](examples/openid-connect): sign-in with a provider of OpenID Connect, and the name, the email and the photo of the person.

## Tests

`@tsugo/core/testing` starts the real app for the tests in Vitest: [how to use it](packages/core/src/testing/README.md).

## Work on this repository

You need Bun 1.4.5, Go 1.27, Node 24 and pnpm.

| Command | Use |
|---|---|
| `pnpm install` | Installs the packages |
| `pnpm check` | Runs lint, types and tests. The tests must cover 90% or more. CI does not run the tests that depend on the speed or the processes of a computer (`local` in `packages/core/test`), so run it before a release |
| `pnpm e2e` | Uses `examples/app` in Docker, with Postgres and a browser |

The documentation is at https://tsugo.dev/docs, and its source is in `tsugohq/tsugo-lp`. The plan is in `docs/plan.md`, and the changes of each version are in `CHANGELOG.md`.

## Release

Before the tag, write the version and the date in `CHANGELOG.md`.

There are three workflows, and only the first one tests:

| Workflow | When | What |
|---|---|---|
| `ci` | Each push to `main` | `pnpm check` and the example site |
| `tag` | `ci` is green, and the commit is `tag(patch): …` | Makes the tags, and starts `release` |
| `release` | A tag `vX.Y.Z` | Publishes on npm, if `ci` is green on the same commit |

The best way is a commit on `main`, because the version exists only after `ci` is green. It must be the last commit of the push:

```sh
git commit -m "tag(patch): fix a typo"   # or minor, major, or an exact version such as tag(0.9.0)
```

You can also make the tag from your computer. `release` then waits for `ci`, and stops if it is red:

```sh
make tag patch         # or minor, or major. It asks before the push
make tag patch YES=1   # pushes without a question
make tag patch DRY=1   # only shows the next version and its commits
```

The two ways push the tag `vX.Y.Z` for npm and the tag `packages/core/go/vX.Y.Z` for the Go module.

To publish a tag from your computer: `npm login`, and then `pnpm publish:npm 0.3.0`. It skips a package that is on npm
already.

## Brand

The logo, the dog, the colors and the guide in PDF are in [`brand/`](brand).

## License

MIT
