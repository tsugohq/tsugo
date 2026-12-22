# Tsugo: plan

Status: draft of 2026-12-22. The bridge test (M0) passed. M1, the static
version, works. Nothing is on npm yet.

> A file is a route, code appears only when you need it, and one config decides if the project
> becomes static files or a server.

Tsugo (都合, "convenience") is a full-stack web framework. TypeScript is the default language, and
Go enters where it is useful.

## 1. Purpose

Tsugo replaces two things in our own apps:

- Next.js, in landing pages and documentation sites where almost only the CSS changes.
- Bun + Hono + React connected by hand, in dashboards and admin areas.

It must keep the conventions of Rails, use little memory, and stay small. It gives the pieces. It
does not give features for one use case.

### What Tsugo does not do

- Tsugo has no code, package or documentation for one product. A product makes its own package, in its
  own repository, with the public names of `tsugo`.
- No code generators.
- No UI design system.
- No React Server Components and no incremental static regeneration.
- No Go in a static project.
- No server management. Other tools do the deploy to a server.

## 2. Names

| Item | Name |
|---|---|
| Repository | `github.com/tsugohq/tsugo` |
| npm | `tsugo`, `create-tsugo`, `@tsugo/*` |
| Site | `tsugo.clowk.dev` |
| Go module | `tsugo.clowk.dev/go` |
| Config | `tsugo.config.ts` |
| Build folder | `.tsugo/` |

The Go import path must continue to work after a release. If the domain changes, each app that has
Go changes its imports. We accept this until version 1.0.

## 3. Structure of an app

```text
tsugo.config.ts      name, url, output, settings, plugins

app/
├── views/           pages, _layout.tsx, .client.tsx islands
├── actions/         functions with input, .ts or .go
├── hooks/           before, after and around for an area
└── deps/            mail, database, other services

content/             .md and .mdx files become pages

public/              icon.png, images and fonts, with the same address: /photo.jpg
```

Only `tsugo.config.ts` and one view are necessary.

### Config

```ts
import { defineConfig, env } from 'tsugo'

import { docs } from '@tsugo/docs'

export default defineConfig({
  name: 'My app',
  url: 'https://example.com',
  output: 'static',

  settings: {
    mailKey: env('MAIL_KEY'),
  },

  plugins: [docs()],
})
```

- The build evaluates the config one time and writes the result as JSON.
- The result contains the names of the secrets, never their values.
- A server does not start if a setting is missing.
- A plugin can add layouts for content, components for MDX, files, and plugins for the bundler of
  Bun, and nothing more.
- The official plugins are in `plugins/`, one npm package each. The core does not know them, and an
  app installs only what it imports.

### Views

- `app/views/orders/[id]/index.tsx` is the page `/orders/:id`.
- `_layout.tsx` is the layout of its folder, and `app/views/_404.tsx` is the 404 page. No other file
  can start with `_`.
- The first layout renders `<html>`. A page renders its own `<title>` and `<meta>`, and React moves
  them to the `<head>`.
- The server renders the HTML. Only `*.client.tsx` files send JavaScript to the browser.
- The props of an island are plain data. Islands do not share a React context.
- A `.client.tsx` file has only a default component, and cannot read environment variables. The
  build stops in the two cases.
- `import '@/site.css'` in any file adds it to the one CSS file of the app.
- A layout never protects a page. Hooks do that.

### Data of a page

A page can export `load`. It has the same shape as an action.

```tsx
import { signedIn } from '@/lib/hooks'

export const before = [signedIn]

export async function load({ user, db, params }: Load) {
  const order = await db.orders.find(params.id, user.id)

  if (!order) return notFound()

  return { order }
}

export default function OrderPage({ order }: Page<typeof load>) {
  return <h1>Order {order.number}</h1>
}
```

- `load` can stop with a 404 or a redirect before the server sends HTML.
- In a static project, `load` runs during the build, and a page with `[slug]` exports `paths()` with
  the list of its pages.
- `load` never goes to the browser.
- A layout can have its own `load`. The layouts and the page load in parallel, and one never reads
  the result of another.

### Content

- `content/docs/install.mdx` is the page `/docs/install`. It uses the layouts of `app/views` that have
  the same address, and then the layouts of the plugins.
- `title`, `description` and `order` go at the top of the file. A page without a title stops the build.
- `load` receives all the content in `content`, for a list of posts for example.
- `docs()` is made of public pieces (`@tsugo/docs/parts`). An app can change the colors, replace a
  component, or write its own layout with the pieces that it wants.
- We do not use Fumadocs. Its components share one React context in the whole page, and islands do not
  share a context.

### Actions

One file is one action. The default function answers `POST`. A file can export `GET`, `POST` or
`DELETE` instead.

```ts
import { z } from 'zod'

import { isOwner, signedIn } from '@/lib/hooks'

export const before = [signedIn, isOwner]

export const schema = z.object({
  confirm: z.literal('DELETE'),
})

export default async function deleteAccount({ user, accounts }: Action<typeof schema>) {
  await accounts.delete(user.id)

  return { ok: true }
}
```

- `actions/api/v1/orders/[id].ts` is `/api/v1/orders/:id`. There is no separate concept for an API.
- An input that is not valid gives a 422 with `{ ok: false, errors: { field: [...] } }`, and the
  action does not run.
- The export is `schema` and the value is `input`. With one name, `Action<typeof input>` would point to
  the parameter of the function, and TypeScript would refuse it.
- A page and an action with the same `GET` path stop the build.
- Each action is a public endpoint. Only its hooks and its input protect it.

### Hooks

`before`, `after` and `around` go in the action or the page. For a rule that repeats, they go in
`app/hooks/`, where the file path is the URL path: `hooks/account.ts` protects all of `/account`,
views and actions, TypeScript and Go.

```text
around → before (area) → before (file) → input → action or load → after (file) → after (area)
```

- The arrays join from general to specific, one time, when the app starts.
- A `before` hook can stop the request with a `Response`, or return an object that joins the context.
- A function that is in two levels runs one time.
- Two hooks that return the same key are an error.
- An action can add a check, but can never remove one.
- A hook file that protects no route stops the build.

### Deps

```ts
import { dep } from 'tsugo'

export default dep({
  start: ({ settings }) => new Mailer(settings.mailKey),
})
```

A dep is only for something that connects outside the app. The file name is its name. It starts with
the server, so that a wrong address stops the deploy and not the first user.

## 4. Output

| | `static` | `server` |
|---|---|---|
| Result | `out/` with HTML, `_headers`, `_redirects`, sitemap, robots | One executable, and a Go binary if necessary |
| Runs on | Cloudflare, or any file server | Docker |
| Go | Stops the build | Yes |
| Dynamic pages | Need a list of paths | Yes |

## 5. Architecture of the repository

```text
tsugo/
├── packages/
│   ├── tsugo/               what an app installs: the CLI, the public names, and go/ (the Go module)
│   │
│   ├── core/                @tsugo/core, only for tsugo and the plugins
│   │   └── src/
│   │       ├── config/      defineConfig, env, settings
│   │       ├── manifest/    reads the folders, finds conflicts
│   │       ├── build/       Bun.build, islands, MDX, types
│   │       ├── runtime/     router, hooks, input, SSR, deps
│   │       ├── adapters/    bun, static, worker
│   │       ├── bridge/      starts the Go process, talks by socket
│   │       └── cli/         dev, build, start, routes, console
│   │
│   └── create-tsugo/
│
├── plugins/                 the official plugins, one package each
│   ├── docs/                templates, themes, menu, search, components
│   ├── tailwind/
│   └── postcss/
│
├── examples/                site, app
└── tests/                   runs the examples from start to end
```

Only `manifest/` reads the folders of an app. It writes `.tsugo/manifest.json`, and the build, the
runtime, `tsugo routes` and the Go `main.go` all read that file.

Rules:

1. `runtime` never imports `build` or `cli`.
2. `runtime` uses only `Request` and `Response`. Details of Bun and Workers stay in `adapters/`.
3. The core never imports a plugin.
4. Apps never import Hono, so that we can replace it.
5. All packages have the same version.
6. A folder becomes a package only when a second app needs it.
7. A package imports its own files by its name, for example `@tsugo/core/runtime/app`. `@/` belongs to
   the app. No import starts with `#`.
8. `build` always runs with `NODE_ENV=production`, set before Bun starts.
9. The tests cover 90% or more of the lines and functions of each package. `pnpm check` stops below
   that, and a file that no test loads counts as 0%.

The CLI is in TypeScript and runs on Bun. Each project installs its own version.

## 6. Libraries

| Job | Library |
|---|---|
| Router and HTTP | Hono |
| Input | Zod, through Standard Schema |
| Pages and islands | React 19, `Bun.build` |
| Markdown and code | `@mdx-js/mdx`, Shiki |
| Documentation | `@tsugo/docs`, our own small layout and search |
| Database | Drizzle, first candidate |
| Type check | TypeScript 7.1, the normal `tsc` command |
| Cloudflare | Wrangler |
| Go server | `net/http` |
| Go input | `go-playground/validator` |
| Go database | `pgx` and `sqlc` |

## 7. The Go bridge

1. The build writes a `main.go` with the list of Go actions from the manifest.
2. `go build` makes one binary. Each folder of actions is one normal Go package.
3. The TypeScript server starts the binary and calls it through a private Unix socket.
4. The area hooks run in TypeScript first. If they stop the request, Go is never called.
5. Types go in one direction only: Go to TypeScript.

### Acceptance criteria

1. A change from `report.ts` to `report.go` changes no page.
2. Hooks and the input check also protect Go actions.
3. `tsugo dev` compiles Go only when a `.go` file changes.
4. A project without `.go` files does not need Go.
5. The production image does not contain the Go toolchain.

### Go files

```go
package account

type ReportContext struct {
	User struct {
		ID string `json:"id"`
	} `json:"user"`
}

type ReportInput struct {
	Month string `json:"month" validate:"len=7"`
}

type ReportOutput struct {
	Total int `json:"total"`
}

func Report(c *tsugo.Ctx[ReportContext], in ReportInput) (ReportOutput, error) {
	return ReportOutput{Total: 42}, nil
}
```

- The function has the name of the file. Two actions can then be in one folder.
- A parameter is `id_.go` or `id_/` in Go, and `[id].ts` or `[id]/` in TypeScript. Both are `:id`.
  Go and its editor server refuse `[id].go`, and that file also breaks the other Go files in its
  folder.
- A field without `omitzero` is required, also when it is a `bool` or a number.

### Rules from the M0 test

1. A page calls an action by its path, through the generated client. It never imports the file. This
   is why the change to `.go` changes no page.
2. A call from `load` goes through the hooks of the action again.
3. Only the fields that the Go `Context` declares go to the Go process.
4. A hook with the type `any` gives nothing. If not, `export const before = []` turns the check off.
5. The build stops if `tsc` did not read the file with the hook check. `tsc` skips `.tsugo/`, because
   the name starts with a dot, and the check then passes without a check.
6. The Go side decodes each input field alone, so that it reports all the errors, as Zod does.
7. The Go side uses `encoding/json/v2`. An empty list is then `[]` and not `null`.
8. The build runs `tsc` with Bun, so a project does not need Node.
9. When the Go process dies, the next request starts it again.

### Result

One suite ran on the same app, with the action in TypeScript and then in Go: 20 tests passed in both,
and 2 more passed for Go only. Six builds that must stop because of the bridge stopped, and also one
with two files for the same route. A content mapper of TypeScript 7.1 was not used: it needs `.go` in
the import.

Measures on a Mac, with a small action and no database:

| Measure | Result |
|---|---|
| Full request with hooks and a Go action | about 0.04 ms |
| Complete build with Go, after the first one | about 1.5 s |
| Go binary | 13 MB |

### Limits that we know

- `z.string().length()` counts UTF-16 units and the Go validator counts characters. An emoji can give
  two different results.
- A Go `int64` above 2^53 loses precision in TypeScript.
- Not tested: streaming, and VS Code itself. The editor test used `gopls check`.

## 8. Milestones

The framework comes first. No milestone changes a repository other than this one. Existing apps move
to Tsugo later, one by one, by a separate decision.

### M0: bridge test (passed on 2026-12-22)

A small project, thrown away after the test: one page, one action in TypeScript, and the same action
in Go.

Done when:

- criteria 1 and 2 of section 7 pass in an automatic test;
- the build stops if the hooks do not give what the Go `Context` needs;
- we know how the editor behaves with two Go files in a folder and with `[id].go`.

If the test fails, Go becomes a separate service with a typed client, and the rest of the plan does
not change.

### M1: version 0.1, static (done on 2026-12-22)

Config, manifest, views, layouts, islands, `load`, content, `docs()`, and the commands `dev`,
`build`, `start` and `routes`.

| Part | State |
|---|---|
| Config, settings, manifest, views, layouts, `load`, `paths` | Done |
| Static output, sitemap, robots, 404, redirects | Done |
| `build`, `start`, `routes` | Done |
| CSS, CSS Modules, images and islands, with file names that have a hash | Done |
| `dev` with reload | Done |
| Content, `docs()`, search, `llms.txt` | Done |

Done when `examples/site`, a landing page and documentation, runs on Tsugo, and a test builds a site
with 200 pages, with:

- a menu, code blocks and a working search;
- sitemap, robots, 404 page and `llms.txt` made by the build;
- a static output that works on a local file server, with the Cloudflare files in it.

### M2: version 0.2, server

Done on 2026-12-22. Actions, input, hooks, deps, sessions, CSRF protection, the typed client, the
console and the Docker image work. `examples/app` is the small app, and `pnpm e2e` uses it in Docker
with Postgres, from packages that are outside the repository.

- A generated `.tsugo/check.ts` proves that the hooks of each page and action give what it asks for.
- The session is an encrypted cookie. The server keeps no list, so it cannot end one copy of a cookie.
- Sign-in is code of the app, or a package of another project.

Done when a small new app has sign-in, a protected area, a database and one form, and when tests
prove that a request without a session never reaches a protected action or page.

### M3: version 0.3, Go

Done on 2026-12-22. One suite runs on the same app with the action in TypeScript and in Go. The
end-to-end test uses a Go action with Postgres, and checks that the image has no Go tools.

- The Go module is in the npm package (`node_modules/tsugo/go`), so the two sides have one version.
- The Go program describes its own types, and the build changes them to TypeScript.
- `GetReport` in `report.go` answers `GET`. `//tsugo:origin any` opens the action to other sites.
- Not in Go: hooks, deps and files.

Done when the five criteria of section 7 pass in the automatic tests.

### M4: installed app (done on 2026-12-22)

A PWA is part of the core. An app with `public/icon.png` is one: the build makes the other sizes, the
manifest, the tags of the page and a worker.

- The worker never saves a page, because a page can have the data of a user. Without a connection it
  shows `app/views/_offline.tsx`.
- `dev` has no worker, and removes one that `start` left on the same port.
- `pwa: false` removes the worker from the browsers that have it.
- Not made: the first-screen images of the iPhone, notifications, and data without a connection.

### M5: official plugins (done on 2026-12-22)

- `@tsugo/docs`: the templates `sidebar` and `topbar`, and the themes `stone`, `violet`, `navy` and
  `paper`. The templates have only public pieces, so an app can start from a copy.
- `@tsugo/tailwind`: our own small plugin. `bun-plugin-tailwind` installs a second copy of Bun.
- `@tsugo/postcss`: for the plugins that an app already has.
- Only one plugin can load a `.css` file, so `tailwind()` and `postcss()` do not work together.
- The plugins stay in this repository until 1.0, because they change together with the core.

### M6: hot reload (done on 2026-12-22)

- The server sends one message after each build. The page gets its own new HTML, and `idiomorph`
  changes only the different parts. The islands use React Fast Refresh (`react-refresh`).
- In dev, each module and each package of an island has its own file, with a hash of its content. A
  file that did not change does not run again, so React and the contexts stay.
- If something is not possible, the page loads again. It never stays with an old version.
- `react-refresh` and `idiomorph` are only in dev. `build` does not use them.
- Bun 1.4.5 declares a default function two times with Fast Refresh. `repairRefresh` corrects it.

### Later

Change of page without a new load, as Turbo does in Rails: the code of the hot reload already puts
the HTML of the server in the page and keeps the islands, so it can be the base.

Actions in a Worker for static sites, server-sent events, WebSocket, slices, i18n, HTTP cache.

## 9. Risks

| Risk | Protection |
|---|---|
| Takes time from other products | No dates. Each version must work in a real example |
| Becomes too large | If a plugin can do it, it is not in the core |
| Security becomes our work | Closed defaults, known libraries, fast updates |
| Go and TypeScript do not share deps or transactions | Go gets no feature only to be equal to TypeScript |
| Two validators give different errors | One error format, tested with the same cases in both |
| Secrets go to the browser in the props of an island | Type check, and a test that searches the client files |
| A check passes because it did not run | Each check has a test that must fail |

## 10. Open decisions

| Decision | Recommendation | Before |
|---|---|---|
| Public repository | Private until one real app uses it | First real app |
