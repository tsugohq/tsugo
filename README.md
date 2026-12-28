# tsugo

A web framework where a file is a route. It makes static sites, and apps with a server.

- TypeScript is the default language. An action can also be a Go file.
- `config/routes.ts` has the methods and addresses of the actions, as in Rails.
- A page sends JavaScript to the browser only when it has an island.
- The output is a folder of files, or one executable.
- `dev` shows each change at once, and keeps the state of the page.
- Installed apps (PWA) are included. Documentation, Tailwind and PostCSS are plugins.

```tsx
export default function HomePage() {
  return <h1>Hello</h1>
}
```

This file is `app/views/index.tsx`, and it answers `/`.

## Start

```sh
pnpm dlx @tsugo/cli new my-app
```

`npx`, `yarn dlx` and `bunx` work too. You need [Bun](https://bun.sh) 1.4.5 or later.

## Plugins

An app installs only the plugins that it uses, and imports them in `tsugo.config.ts`.

| Package | Use |
|---|---|
| `@tsugo/docs` | Documentation: two templates, four themes, search and components |
| `@tsugo/tailwind` | Tailwind CSS 4 |
| `@tsugo/postcss` | Your own PostCSS plugins |
| `@tsugo/push-notifications` | Push notifications for a PWA, from TypeScript and Go |
| `@tsugo/turbo` | Turbo 8: links and forms without a reload, and live pages |
| `@tsugo/anway` | [Anway](https://anway.clowk.in) workers: jobs, topics and cron |

## Memory

A complete app: pages, sessions, live pages with Redis, Postgres, documentation, Tailwind, and actions in TypeScript and in Go.

| | `docker stats` | RSS of the processes |
|---|---|---|
| After the start | 16 MB | 61 MB: 51 for the server, 10 for Go |
| Under load, 100 connections | 116 to 160 MB | |
| Without requests, after the load | 65 to 82 MB | 113 to 130 MB: 90 to 106 for the server, 23 for Go |

Measured on 2026-12-25 in Docker on Linux (arm64), with 2 cores and three clean starts. Postgres and Redis are not in the numbers. An app without a `.go` file has no second process. The workers of `@tsugo/anway` are not in the numbers.

## Tests

`@tsugo/testing` starts the real app for the tests in Vitest: [how to use it](packages/testing/README.md).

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

```sh
make tag patch         # or minor, or major. It asks before the push
make tag patch YES=1   # pushes without a question
make tag patch DRY=1   # only shows the next version and its commits
```

It pushes the tag `vX.Y.Z` for npm and the tag `packages/core/go/vX.Y.Z` for the Go module. GitHub Actions then runs
the checks and publishes all the packages with that version.

A commit on `main` with a subject such as `tag(patch): fix a typo` does the same after CI passes.

To publish a tag from your computer: `npm login`, and then `pnpm publish:npm 0.3.0`. It skips a package that is on npm
already.

## License

MIT
