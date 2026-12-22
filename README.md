# Tsugo

A web framework where a file is a route. It makes static sites, and apps with a server.

- TypeScript is the default language. An action can also be a Go file.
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

## Plugins

An app installs only the plugins that it uses, and imports them in `tsugo.config.ts`.

| Package | Use |
|---|---|
| `@tsugo/docs` | Documentation: two templates, four themes, search and components |
| `@tsugo/tailwind` | Tailwind CSS 4 |
| `@tsugo/postcss` | Your own PostCSS plugins |

## Work on this repository

You need Bun 1.4.5, Go 1.27, Node 24 and pnpm.

| Command | Use |
|---|---|
| `pnpm install` | Installs the packages |
| `pnpm check` | Runs lint, types and tests. The tests must cover 90% or more |
| `pnpm e2e` | Uses `examples/app` in Docker, with Postgres and a browser |

The documentation is at https://tsugo.clowk.dev/docs, and its source is in `tsugohq/tsugo-lp`. The plan is in `docs/plan.md`.

## Release

Push a tag, for example `v0.3.0`. The tag is the version of all the packages.

To publish from your computer: `npm login`, and then `pnpm release 0.3.0`. The two ways skip a package that is
on npm already.

## License

MIT
