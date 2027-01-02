# tsugo: plan

Status: draft of 2026-12-22. The bridge test (M0) passed. M1, the static
version, works. Nothing is on npm yet.

> A file is a route, code appears only when you need it, and one config decides if the project
> becomes static files or a server.

tsugo (都合, "convenience") is a full-stack web framework. TypeScript is the default language, and
Go enters where it is useful.

## 1. Purpose

tsugo replaces two things in our own apps:

- Next.js, in landing pages and documentation sites where almost only the CSS changes.
- Bun + Hono + React connected by hand, in dashboards and admin areas.

It must keep the conventions of Rails, use little memory, and stay small. It gives the pieces. It
does not give features for one use case.

### What tsugo does not do

- tsugo has no code, package or documentation for one product. A product makes its own package, in its
  own repository, with the public names of `tsugo`.
- No code generators for the parts of an app, such as models or pages. `tsugo new` makes only the first files.
- No UI design system.
- No React Server Components and no incremental static regeneration.
- No Go in a static project.
- No server management. Other tools do the deploy to a server.

## 2. Names

| Item | Name |
|---|---|
| Repository | `github.com/tsugohq/tsugo` |
| npm | `@tsugo/core` (what an app imports), `@tsugo/cli` (the command `tsugo`), and the plugins |
| Site | `tsugo.dev`, from the repository `tsugo-lp` |
| Go module | `go.tsugo.dev/sdk` |
| Config | `tsugo.config.ts` |
| Build folder | `.tsugo/` |

The page `/sdk` of the site (`app/views/sdk.tsx` in the repository `tsugo-lp`) tells the Go tool where the module is.
The host `go.tsugo.dev` is the same site. Until version 0.3.2 the module was `tsugo.clowk.dev/go`. The
module is in a folder, so a release needs two tags: `v0.3.0` for npm, and `packages/core/go/v0.3.0` for
Go. An app does not need them, because the npm package has the module.

The Go import path must continue to work after a release. If the domain changes, each app that has
Go changes its imports. We accept this until version 1.0.

## 3. Structure of an app

```text
tsugo.config.ts      name, url, output, settings, plugins
config/routes.ts     the method and the address of the actions
config/initializers/ functions that run when the server starts, after the deps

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
import { defineConfig, env } from '@tsugo/core'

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
- The server renders the HTML. Only live files send JavaScript to the browser: `*.client.tsx`,
  `*.web.tsx`, or a file with `'use client'` at the top.
- The props of an island are plain data. Islands do not share a React context.
- Outside `app/views` no suffix is necessary: `'use client'` is sufficient.
- The end of the name is only for `.tsx`. In `app/views`, `.web.tsx` is a page that is all live, and
  `.client.tsx` is a component. `'use client'` in a page is the same as `.web.tsx`. `.server.tsx` is the
  same page as `.tsx`, but its code cannot go to the browser.
- The children of an island are HTML of the server. The browser keeps this HTML, and never renders it.
- A `.client.tsx` file has only a default component, and cannot read environment variables. The
  build stops in the two cases.
- `import '@/site.css'` in any file adds it to the one CSS file of the app.
- A layout never protects a page. Hooks do that.

### Data of a page

A page can export `load`. It has the same shape as an action.

```tsx
import { signedIn } from '@/lib/hooks'

export const before = [{ action: signedIn }]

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
- The layout of a plugin can ask for `folderPages`: a folder without an index page gets an empty page, and
  the layout fills it. `docs()` puts a card there for each page of the folder. A file always wins.
- We do not use Fumadocs. Its components share one React context in the whole page, and islands do not
  share a context.

### Actions

One file is one action, with a default function. The user decided this on 2026-12-23, after a list of
questions: `config/routes.ts` has the method and the address, as in Rails, and no comment or function
name has them.

```ts
import { routes } from '@tsugo/core'

export default routes(({ post, patch }) => {
  post('/orders', 'orders/create')
  patch('/orders/:id', 'orders/update')
  post('/subscribe', 'subscribe', { origin: 'any' })
})
```

- The second text is the file in `app/actions`, `.ts` or `.go`, without its extension.
- An action without a line is `GET`, at the address of its folder. Pages of other sites cannot call it
  or link to it, because it can be a mistake. A line with `get` opens it.
- A line replaces the address of the folder. One action can have more than one line.
- `{ origin: 'any' }` lets a browser on another site call an action that is not `GET`.
- `http.get('/report')` and `http.post('/orders', { body })` send a request to an action, in an island and
  in the context of the server. The options are `params`, `query`, `body` and `headers`. An address
  with `https://` is another server: the cookie of the user does not go there, and `schema` checks the answer.
  `as: 'sse'` and `as: 'streaming'` read an answer in parts. An action sends one with a normal `Response`.
- Go has the same in `c.HTTP.Post[Report]("/report", tsugo.Request{Body: in})`: the type replaces `as` and `schema`. A
  request to an action goes back to the TypeScript process through a private socket, with a key for that request, so
  the cookie of the user never goes to Go. To send a stream, the action gives a `*http.Response`.
- A Go action whose input is `*http.Request` reads the bytes itself, with any content type. The body goes to Go as a
  file of a form does, complete and after `maxBody`. The header `Cookie` stays in the TypeScript process.
- `url` is the public address of the app, and `fullUrl` is the address of the request.
- `resources('orders')` has `create`, `update` (PATCH) and `destroy`, because `index` and `show` are
  usually pages: ask for them with `only`. `resource('profile')` is the same without `:id`.
- `namespace('admin', () => { ... })` is before the address and the file, and `scope('/v1', ...)` only
  before the address.
- `constraints: { id: 'uuid' }` (or `'number'`, or a RegExp) gives a 404 for another format, before the
  hooks. A line, `resources` and `scope` accept it. Two routes with one address are still an error.
- `redirect('/old', '/new')` is a 301 and keeps the query. `/files/*path` has the rest of the address.
- `subdomain('admin')` shows `app/views/admin` and `app/actions/admin` at `admin.example.com`, and
  `example.com/admin` is a 404. The hooks follow the folder: `app/hooks/admin.ts`. Each host has its own
  session. Decided by the user on 2026-12-23.
- The verbs are `get`, `post`, `put`, `patch` and `destroy`, as in `resources()`. JavaScript does not accept `delete` as a
  name there, but `http.delete` and `c.HTTP.Delete` have the name of the method. `http.destroy` and `c.HTTP.Destroy` are the same functions.
- Pages stay in folders, and they are always `GET`.

```ts
import { z } from 'zod'

import { isOwner, signedIn } from '@/lib/hooks'

export const before = [
  { action: signedIn },
  { action: isOwner },
]

export const schema = z.object({
  confirm: z.literal('DELETE'),
})

export default async function deleteAccount({ user, accounts }: Action<typeof schema>) {
  await accounts.delete(user.id)

  return { ok: true }
}
```

- Without a line, `actions/api/v1/orders/[id].ts` is `/api/v1/orders/:id`. There is no separate concept for an API.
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
- A hook is `{ action, only, except, if, unless }`. Without a condition, it is for all. `only` and `except` have
  names of functions, for a file with many actions. There is no other form.
- A `before` hook can stop the request with a `Response`, or return an object that joins the context.
- A function that is in two levels runs one time.
- Two hooks that return the same key are an error.
- An action can add a check, but can never remove one.
- A hook file that protects no route stops the build.

### Deps

```ts
import { dep } from '@tsugo/core'

export default dep({
  start: ({ settings }) => new Mailer(settings.mailKey),
})
```

A dep is only for something that connects outside the app. The file name is its name. It starts with
the server, so that a wrong address stops the deploy and not the first user.

## 4. Output

| | `static` | `server` |
|---|---|---|
| Result | `out/` with HTML, `_headers`, `_redirects`, sitemap, robots | One executable, `public/`, and a Go binary if necessary. With `embed`, only the executable |
| Runs on | Cloudflare, or any file server | Docker |
| Go | Stops the build | Yes |
| Dynamic pages | Need a list of paths | Yes |

`embed` puts all in `out/server`, and a list adds files of the project, which `embedded()` reads.

- It is not the default, because a CDN or a proxy can send the files of `out/public`, and a layer of an
  image stays equal when only the code changes.
- Bun gives the same date to all the files in an executable, so their ETag comes from the content.
- Bun does not answer `Range` for a file in the executable, so tsugo does it. Safari needs it for a video.
- The system runs a program only from the disk. The Go program goes to the private folder of its socket, and
  tsugo removes it when the program is ready.

## 5. Architecture of the repository

```text
tsugo/
├── packages/
│   ├── cli/                 @tsugo/cli, only the command. Its code is in the core
│   │
│   └── core/                @tsugo/core, what an app imports
│       ├── go/              the Go module
│       │
│       └── src/
│           ├── config/      defineConfig, env, settings
│           ├── manifest/    reads the folders, finds conflicts
│           ├── build/       Bun.build, islands, MDX, types
│           ├── runtime/     router, hooks, input, SSR, deps
│           ├── adapters/    bun, static, worker
│           ├── bridge/      starts the Go process, talks by socket
│           └── cli/         dev, build, start, routes, console
│
├── plugins/                 the official plugins, one package each
│   ├── docs/                templates, themes, menu, search, components
│   ├── tailwind/
│   └── postcss/
│
├── examples/                site, app, openid-connect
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

The CLI is in TypeScript and runs on Bun. Each project installs its own version. `tsugo new` also works
outside a project: `pnpm dlx @tsugo/cli new my-app`. Its files are in `packages/cli/template`, and Yarn 2 and
later need `bin/tsugo.mjs`, because they start each command with Node.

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
to tsugo later, one by one, by a separate decision.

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

Done when `examples/site`, a landing page and documentation, runs on tsugo, and a test builds a site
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

- The Go module is in the npm package (`node_modules/@tsugo/core/go`), so the two sides have one version.
- The Go program describes its own types, and the build changes them to TypeScript.
- `report.go` has `func Report`. Its method and its address are in `config/routes.ts`, as for TypeScript.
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

### Next: small parts and the first real site

These come before the live pages, because a real site shows what is missing: SEO tags, a plugin for
the share image, the basics of a server (health check, compression, `ETag`), the first release on npm
(the CLI is `@tsugo/cli`), and one real site.

### After that: live pages

The goal: a dashboard stays open, something changes in the database, and the screen updates by itself,
with no refresh and no polling. Section 11 has the design. The tasks are on the board (`board/`), and
not here.

| Milestone | Result |
|---|---|
| M7: links | `@tsugo/turbo`: a link changes the page without a reload, and the islands work |
| M8: forms | An action returns a `<turbo-stream>`, and a form shows its result or its errors in the same place |
| M9: live | `app/channels` and `Turbo.broadcast`: all the open pages of a channel change, with SSE |
| M10: frames | A part of the page changes alone |
| M11: copies | Live pages with many copies of the server, and changes from any program |
| M12: proof | A dashboard with two browsers in the tests, the memory, and a guide |
| M13: WebSocket | Done on 2026-12-25. SSE stays for a proxy that does not permit it, and no app changes |

### A WebSocket in an action

Decided by the user on 2026-12-28: no new folder. A WebSocket starts as a `GET`, so an action returns it, as it returns `redirect()`:

```ts
// app/actions/agent/ws.ts, at /agent/ws
export default ({ settings }: Action) => socket(connection => {
  const other = new WebSocket(settings.ttsUrl)

  other.onmessage = ({ data }) => connection.send(data)

  return { message: data => other.send(data), close: () => other.close() }
})
```

`socket()` gives an answer with the status 426. The hooks, the session and the errors work with it as with all the others, and
`adapters/port.ts` upgrades the connection only if the last answer still has this status. A hook can so refuse it before or after the action.
The variables of the function are the state of one connection, so an app writes no class.

Measured on 2026-12-28 on a Mac, with a production server that forwards audio from another server: 300 more connections add 12 MB,
each with its own connection to the other server.

A program in Python or in another language stays a server of its own, and an action forwards to it. tsugo starts no other language than Go.

**In Go**, decided by the user on 2026-12-28: the same form as in TypeScript, with a function for each event, and not a loop over the messages.

```go
return tsugo.NewSocket(func(conn *tsugo.Connection) tsugo.Handlers {
	return tsugo.Handlers{Message: conn.Send, Close: func() { leave(conn) }}
}), nil
```

The browser stays connected to the TypeScript server. When it asks for a WebSocket, the call to the Go program asks for an upgrade too,
and the Unix connection of this call then carries the frames: one byte for the kind, four for the length, and the data
(`go/socket.go` and `src/bridge/socket.ts`). Go waits for an "open" frame, because a hook after the action can still refuse it.
The key of the call lives as long as the connection, so `c.HTTP` and the sealed cookies work. Go always reads, also when the function is slow,
so it sees when the browser leaves, and ends `c`. The Go module has no new dependency.

Measured on 2026-12-28 on a Mac: a message and its echo need 0.04 ms, and 0.02 ms in TypeScript. 300 connections add 9 MB to the Go program,
and it gives all its goroutines back when they close.

### Later

Actions in a Worker for static sites, slices, i18n, HTTP cache. Workers in Go: section 12 has the plan.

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

None for the first release. Section 11 has the ones for the live pages.

The repository is public since 2026-12-22.

## 11. Live pages with Turbo

Decided by the user on 2026-12-24, after a list of questions. It replaces the first design, which had
its own code for links, and the names `watch`, `changed` and `.frame.tsx`. Links, refresh, forms,
channels and frames are built (`plugins/turbo`, 2026-12-24), also for more than one copy of
the server. The channels use a WebSocket since 2026-12-25.

### The idea

`@tsugo/turbo` is an official plugin with Turbo 8 as a dependency. The page uses the tags of Turbo, so its
[handbook](https://turbo.hotwired.dev/handbook/introduction) is correct for tsugo too. tsugo adds only the
part that Turbo leaves to the server: who listens, and how a message goes to them.

| Piece | From | Use |
|---|---|---|
| `<turbo-frame>` | Turbo | A part of the page that changes alone |
| `<turbo-stream>` | Turbo | What changes: `append`, `replace`, `remove`, `refresh` and others |
| `<turbo-channel name="messages" />` | tsugo | The page listens |
| `app/channels/messages.ts` | tsugo | Who can listen, and to what |
| `Turbo.broadcast(name, tag)` | tsugo | Sends a tag to all who listen |

The rule to remember: `return` is for the person who clicked, and `Turbo.broadcast` is for all the people
in the channel.

Without the plugin, a page continues to send no JavaScript. The script has 29 kB (gzip), with Turbo.

### A complete example

A team chat. A person writes a message, and edits it in place.

```text
tsugo.config.ts
config/routes.ts
app/
├── hooks/messages.ts             who can enter
├── channels/messages.ts          who can listen
├── components/message.tsx        one message
├── components/new_message.tsx    the form
├── views/messages/index.tsx      GET   /messages
├── views/messages/[id]/edit.tsx  GET   /messages/7/edit
├── actions/messages/create.tsx   POST  /messages
└── actions/messages/update.tsx   PATCH /messages/7
```

```ts
// tsugo.config.ts
import { defineConfig } from '@tsugo/core'
import { turbo } from '@tsugo/turbo'

export default defineConfig({
  name: 'Chat',
  url: 'https://chat.example.com',
  output: 'server',
  plugins: [turbo()],
})
```

```ts
// config/routes.ts
import { routes } from '@tsugo/core'

export default routes(({ post, patch }) => {
  post('/messages', 'messages/create')
  patch('/messages/:id', 'messages/update')
})
```

```ts
// app/hooks/messages.ts: protects the pages, the actions and the channel. It gives "user".
import { signedIn } from '@/lib/hooks'

export const before = [{ action: signedIn }]
```

```ts
// app/channels/messages.ts
import type { Channel } from '@tsugo/turbo'

export default function messages({ user }: Channel<'/messages'>) {
  return `team:${user.teamId}`
}
```

```tsx
// app/components/message.tsx
type Props = { id: string; text: string }

export function Message({ id, text }: Props) {
  return (
    <turbo-frame id={`message_${id}`}>
      <p>{text}</p>
      <a href={`/messages/${id}/edit`}>Edit</a>
    </turbo-frame>
  )
}
```

```tsx
// app/components/new_message.tsx
export function NewMessage() {
  return (
    <form id="new_message" method="post" action="/messages">
      <input name="text" aria-label="Message" required />
      <button>Send</button>
    </form>
  )
}
```

```tsx
// app/views/messages/index.tsx
import type { Load, Page } from '@tsugo/core'

import { Message } from '@/components/message'
import { NewMessage } from '@/components/new_message'
import { listMessages } from '@/models/message'

export async function load({ db, user }: Load<'/messages'>) {
  return { messages: await listMessages(db, user.teamId) }
}

export default function Messages({ messages }: Page<typeof load>) {
  return (
    <main>
      <title>Messages</title>

      <turbo-channel name="messages" />

      <div id="messages">
        {messages.map(message => <Message key={message.id} {...message} />)}
      </div>

      <NewMessage />
    </main>
  )
}
```

```tsx
// app/views/messages/[id]/edit.tsx
import { type Load, notFound, type Page } from '@tsugo/core'

import { findMessage } from '@/models/message'

export async function load({ db, user, params }: Load<'/messages'>) {
  const message = await findMessage(db, user.teamId, params.id!)

  return message ? { message } : notFound()
}

export default function EditMessage({ message }: Page<typeof load>) {
  return (
    <turbo-frame id={`message_${message.id}`}>
      <form method="post" action={`/messages/${message.id}`}>
        <input type="hidden" name="_method" value="patch" />

        <input name="text" aria-label="Message" defaultValue={message.text} required />
        <button>Save</button>
        <a href="/messages">Cancel</a>
      </form>
    </turbo-frame>
  )
}
```

```tsx
// app/actions/messages/create.tsx
import type { Action } from '@tsugo/core'
import { Turbo } from '@tsugo/turbo'
import { z } from 'zod'

import { Message } from '@/components/message'
import { NewMessage } from '@/components/new_message'
import { createMessage } from '@/models/message'

export const schema = z.object({ text: z.string().trim().min(1) })

export default async function create({ db, user, input }: Action<typeof schema, '/messages'>) {
  const message = await createMessage(db, user.teamId, input.text)

  // For all the people in the channel.
  Turbo.broadcast(`team:${user.teamId}`,
    <turbo-stream action="append" target="messages">
      <template><Message {...message} /></template>
    </turbo-stream>
  )

  // Only for the person who sent the form: an empty form.
  return (
    <turbo-stream action="replace" target="new_message">
      <template><NewMessage /></template>
    </turbo-stream>
  )
}
```

```tsx
// app/actions/messages/update.tsx
import { type Action, notFound, redirect } from '@tsugo/core'
import { Turbo } from '@tsugo/turbo'
import { z } from 'zod'

import { Message } from '@/components/message'
import { updateMessage } from '@/models/message'

export const schema = z.object({ text: z.string().trim().min(1) })

export default async function update({ db, user, params, input }: Action<typeof schema, '/messages'>) {
  const message = await updateMessage(db, user.teamId, params.id!, input.text)

  if (!message) return notFound()

  Turbo.broadcast(`team:${user.teamId}`,
    <turbo-stream action="replace" target={`message_${message.id}`}>
      <template><Message {...message} /></template>
    </turbo-stream>
  )

  return redirect('/messages', 303)
}
```

In Go, the tag is text. Use `html/template` for each value of a person:

```go
turbo.Broadcast(c, "team:42", `<turbo-stream action="refresh"></turbo-stream>`)
```

### Rules

- An action can be a `.tsx` file and return a `<turbo-stream>`, or more than one. tsugo writes
  `Content-Type: text/vnd.turbo-stream.html`. If the browser has no Turbo, the action goes back to the page.
- HTML has only `get` and `post`. For the other methods, a form has `method="post"` and the hidden field `_method`, as in
  Rails, decided by the user on 2026-12-24. It also works without JavaScript. The core does this, also without the plugin.
- After an error, the form keeps its text, and the page shows `errors` from `load`. In a frame, the action goes back to
  the address of the frame. Without JavaScript, the browser loads the page again, and the text is lost.
- `Turbo.broadcast` sends the same HTML to all the people in the channel. For content that depends on the
  person, send `<turbo-stream action="refresh" />`: each browser gets its own page, with its own session.
- An element that `append` or `prepend` adds must have an `id`. Turbo uses it to remove a duplicate.
- Call `Turbo.broadcast` after the transaction. Before that, a page that loads again reads the old data.
- The person who made the change does not get the `refresh` of that change: the message has the number of
  the request.
- If the session ends in a frame, the complete page goes to the sign-in. It is the same for each redirect to a page without
  the frame. Without a redirect, the message of Turbo stays, because the `id` is wrong.

### Channels

- The folder gives the name: `app/channels/rooms/[id].ts` is `<turbo-channel name="rooms/7" />`, and `id` is
  in `params`. The function returns the name to listen to, or a `Response` such as `notFound()`.
- The hooks of the same address protect the channel: `app/hooks/messages.ts` runs for `messages`.
- The files are only `.ts`, as the hooks. A Go action can send to each channel.
- A static site has no server, so a file in `app/channels` stops the build.

### The connection

Decided by the user on 2026-12-24 and 2026-12-25: a WebSocket in the same server, and the browser only listens. A form or
an action sends. No other server is necessary: a WebSocket starts as a normal `GET`, and `Bun.serve` then keeps the connection.

1. The tab opens one WebSocket at `/_channels`, for all its channels. Turbo can open other pages, and it stays.
2. For each `<turbo-channel>`, the page asks `/_channels/messages` over HTTP. The hooks and the function run as for each request.
3. The answer is a ticket: the name of the channel, encrypted with `SESSION_SECRET`, for one minute.
4. The page sends the ticket on the WebSocket, and the server starts to send the messages.

The ticket is necessary because a WebSocket has the cookie of the moment when it opened. After a sign-out, and a sign-in of
another person in the same tab, it would give the channels of the first person. With a ticket, each copy of the server can also
answer the HTTP request, and not only the one that has the WebSocket.

If the ticket arrives and the WebSocket does not open, a proxy does not permit it. The channel then uses SSE for 5 minutes, and
tries again. During a deploy, an old page and a new server understand each other, and the opposite too.

**The part in the core** is `socket` in `PluginServer`, with `open`, `message` and `close`. `adapters/port.ts` opens the port for
the server, for dev and for the tests. The core knows nothing about channels: it finds the plugin from the folder, refuses another site, and
closes a connection that does not read or that has an error. The hooks do not run for the WebSocket, so a plugin must ask for a
ticket.

Measured on 2026-12-25 on a Mac, with a production server and 1,000 open pages with one channel: a WebSocket adds 14 to 18 kB for each
page, and SSE 2 to 6 kB. With three channels it is about 41 kB and 6 kB. A message arrives at all in 11 ms, and in 14 ms with SSE.

For the two:

- A hidden tab closes its connection. When the person looks at it again, it connects and does one `refresh`.
- After a lost connection it does the same, because the messages of that time are lost. The attribute
  `connected` lets the CSS show that there is no network.
- The connection ends when the server stops. Each 5 minutes the page asks again for each channel, before the old one ends, so the
  hooks run again and see a session that ended. The server ends each channel after 6 minutes.
- The first `refresh` goes out at once, and the next ones wait half a second, so 100 changes become a few page loads.
- A change between the HTML of a page and its connection does not show until the next message. Turbo in Rails has the same
  limit.

A WebSocket has its own check of the origin, because a browser lets another site open one. Chromium does not send
`Sec-Fetch-Site` with it, so only `Origin` counts.

### The adapter

It is in `plugins/turbo/src/client`. The tests run it with the real Turbo 8.0.23 in a real browser (macOS), and
in happy-dom for the CI.

| Problem | Correction |
|---|---|
| The islands of a new page, a frame or a stream do not start | A `MutationObserver` tells the islands. It waits a moment, because Turbo takes a permanent element out of the page |
| "Back" shows a copy with the HTML that React made | Before the copy, each island writes its first children in it, and React starts from the props |
| A `refresh` deletes the text in a field, or a modal of React | The same rules as the hot reload of dev. The form that the person sent becomes empty |
| A `refresh` can change the HTML inside an island | The island gets the new props, and React does the rest |
| A redirect to another host fails in `fetch` | The request has `X-Tsugo-Visit`. The server answers 204 with `X-Tsugo-Go`, and the browser goes there. The action runs one time |
| An island in a frame or a stream has no script, because they have no `<head>` | Each island has the address of its script, and the plugin loads it |
| A form with errors loses its text | `X-Tsugo-Errors` says that the page has errors, and only the different parts change |
| Turbo ignores a `refresh` while a page loads, and a `refresh` stops a form that waits | The plugin does the refresh itself, after the page and the form |
| `reload()` of a frame stops the request that waits, so a slow box with many changes never shows one | The plugin waits, and then loads the last one |
| A form in a box goes back to the page, and the box stays on its "Loading" | The plugin gives the box the `src` that the page has for it |
| `flash` disappears in a page that loads early | `X-Tsugo-Visit` says `page`, `frame` or `prefetch`, and only `page` uses the message |
| `csp` stops the style of the progress bar | The plugin gives the text, and the policy has its hash |
| "Back" after `setSearchParams` loads the page | The entry has the number of the same page, so Turbo does not get the event |
| After a deploy, two versions of React can be on a page | The tag of the script has the version of all the files, and Turbo does a normal load when it changes |

The core does not know Turbo. It has events for the islands, the page and the address (`client/events.ts`), and
the two headers (`runtime/visit.ts`).

Not tested: an iPhone.

### What the core needs

- Done: a plugin can have a folder of the app (`server` in the plugin), so `app/channels` exists only with this plugin. A Go
  action can send a message to a plugin.
- Done: a plugin can add a script for the browser, and start and update the islands from outside. An action can be `.tsx`.

### Database

Decided by the user on 2026-12-24: the messages stay in the memory, and tsugo has no code of a database. With two or
more copies of the server, `config/turbo.ts` gives a messenger with `publish` and `subscribe`:

- `@tsugo/turbo/redis` and `@tsugo/turbo/ndb` make one from a client. The app makes the client, so tsugo has no such
  dependency. Each one declares only the methods that it uses, so the typecheck of the app finds a change of the library.
- For all other systems, the app writes the two functions. The README has the example for Postgres.
- A copy sends a change first to its own people, and then to the messenger. It is encrypted with `SESSION_SECRET`, because
  others can write to the same Redis. A text that is not encrypted can only be the name of a channel, for a `refresh`.
- After a lost connection, all the open pages do one `refresh`, because Redis does not keep the messages.
- The file runs only when the server starts, so `tsugo build` needs no database.

### Open decisions

| Decision | Note |
|---|---|

## 12. Workers in Go

Status: a plan of 2026-12-29. Decided by the user on the same day: not now. The value is small today, because Anway does
this work alone, and a different Go app can receive the messages when it is necessary. Nothing here is built or tested, and
the names can change. Start with the open decisions at the end.

Today a function in `app/workers` is TypeScript. A `.go` file there stops the build, with a message that says so.

### When it is worth it

One of these must be true in a real app:

- A worker does heavy computing. In TypeScript it blocks the other messages of the same process.
- A worker needs a Go library, or code of `app/models` that is already in Go.

A slow query, an email or a request to another server is not a reason: TypeScript waits for them without a block.

### The form

TypeScript receives, and a Go function does the work. `config/workers.ts` does not change, so it is the same for each library
that receives messages. A `.go` file is next to the `.ts` files:

```go
// app/workers/email/welcome.go, for run('email.welcome', { data })
package email

type WelcomeInput struct {
	Data struct {
		UserID string `json:"userId" validate:"required"`
	} `json:"data"`
}

func Welcome(c *tsugo.Ctx[tsugo.None], in WelcomeInput) error {
	return mail.Send(c, in.Data.UserID, "Welcome")
}
```

- The function has the name of the file, as in a Go action. Two functions with the name `Perform` in one folder do not compile.
- `in` has the values that `config/workers.ts` gives to `run`, by name. They travel as JSON, so an object of a library, such as
  the `job` of BullMQ, cannot go to Go.
- The deps of the app do not go to Go, as in Go actions.
- An error of the function, a panic and an input that is not valid all reject the promise of `run`. The library then decides if
  the message comes again.

### What changes in the code

| Part | Change |
|---|---|
| `manifest/scan.ts` | `codeIn` accepts `.go` files for the tasks, and `tasksIn` reads the name of the function, as `actionsIn` does. `welcome.ts` and `welcome.go` together stop the build |
| `build/go.ts` | `buildGo` also gets the tasks, so an app with a Go worker and no Go action has a Go program. The generated `main` registers them |
| `packages/core/go` | A route for a worker: a name and no address, a function that returns only an error. `describe` checks its input |
| `runtime/connect.ts` | A task in Go gets a `default` function that calls the bridge with its name. The plugins see no difference |
| `adapters/server.ts` | `./server workers` starts the Go program too. The tasks already stop before the bridge closes, so a message can finish |

The name of a worker needs a prefix in the bridge, because an action is found by its name in the same list.

### Tests

- `run` calls the Go function in `tsugo dev`, with `./server all` and with `./server workers`.
- An error, a panic and a wrong input each reject the promise. No message is confirmed.
- A stop in the middle of a message waits for the Go function.
- If the Go program dies in the middle of a message, the promise rejects, and the next message starts the program again.
- An app with a Go worker and no Go action builds, also in Docker.
- A library that gives a value that is not JSON gets an error with the name of the worker.

### Not chosen

- **Go receives and does the work** (`config/workers.go`, with a Go library). No message passes through Bun. But there are two
  places for workers, and the stop, the errors and the logs need a second way. It is only for a very large number of messages,
  and then a different Go app is simpler.
- **Only documentation**: a program in `cmd/worker/main.go` that shares `app/models`. It works today with no change in tsugo,
  and the app writes the stop, the logs and the second program of the Dockerfile. It is the way until this plan is built.

### Open decisions

| Decision | Note |
|---|---|
| The type of `c` | `tsugo.Ctx` has cookies, flash and an answer, which a worker does not use. A smaller type is more correct, but it is one more name |
| `@tsugo/anway` | It has the same folder. A TypeScript worker there also exports `options`, and Go needs a form for them |
| Limit of messages at the same time | The library has it today. Heavy computing in Go can need one of its own |

## 13. Workers that call actions, and apps in a monorepo

Status: a plan of 2026-12-30, from the first use of tsugo 0.27.0 in a monorepo, with an Anway worker that needs a Go library.
Decided by the user on the same day: `http` in the worker, and `origin: 'app'`. All of it is built, after 0.27.0, and an app of
0.27.0 works without a change.

Section 12 waited for a worker that needs a Go library. This is that case, and 13.1 is a smaller answer to it: the worker stays
in TypeScript, and calls a Go action that exists.

### 13.1 A worker calls an action (built)

`./server workers` already started the Go program, but the worker had no way to call it. A `fetch` to the address of the app gave
`ECONNREFUSED`, because this command opens no port.

A worker now receives `http`, the same as in the context of an action, without the network. It works for Go and TypeScript, it has
its types, and there is no new name.

```ts
export default async function perform({ job, http, signal }: Worker<typeof seal>) {
  const sealed = await http.post('/seal', { body: { id: job.args[0] }, signal })

  if (!sealed.ok) throw new Error(`seal: ${sealed.status}`)
}
```

- `http` does not throw. A worker that does not look at `ok` confirms the job, and the work is lost. The READMEs say it first.
- The call has no person and no session, and the hooks of the address run, as when an action calls another one. A hook such as
  `signedIn` refuses the worker, so the action needs an address without it.
- A value with the name `http` that `config/workers.ts` already gives to `run` replaces this one, so no app breaks.
- `createApp` gives this `http`, and `startTasks` puts it in the context, so each plugin with `tasks` has it.
- In dev, an error of an action that the app called was lost, with the reason `network`. Now the terminal shows it, and the caller
  gets 500, as in production.

Not chosen: `go.seal({ id })`, which is shorter but only for Go, and an import of the Go file, because the build and the editor
both need a false module.

### 13.2 An action that only the app calls (built)

An action without a line in `config/routes.ts` is GET at the address of its folder. It refuses a browser on another site, but it
accepts `curl` and other servers (`runtime/origin.ts`). So an action for a worker was open to all by mistake.

```ts
post('/seal', 'seal', { origin: 'app' })
```

- The app has two routers, and only the one for its own requests has these actions. So another method gives 404 and not 405, and a
  "/" at the end or a hidden `_method` also say nothing.
- `Tsugo.InternalActions` has their addresses, and the `http` of an island does not accept them. `openapi()` does not show them.
- `maxBody` and `rate_limit` stop the build here, because a request of the app has no limit.
- **What stays open:** without the line, the action is still public. `tsugo routes` shows "only the app" next to the others.
- In a test, `app.http` is a person outside, so it gets 404 too. `app.internal` is the `http` of a worker.

Not chosen: a block `internal(...)`, which can come later for many actions, and a folder `app/actions/_internal`. The folder needs
no line, but then 13.1 has no address to call.

### 13.3 `tsugo new` in a workspace (built)

The Dockerfile of a new app copied its own folder and ran `pnpm install --frozen-lockfile`. In a workspace the lockfile is at the
root, so that build could not work.

- `tsugo new` looks for the workspace above the app, and if one of its patterns names the folder. If not, the app has its own
  lockfile, and nothing changes. For Yarn 2 and later, the new app has an empty `yarn.lock`, so it is never a part of one.
- The Dockerfile has the root as its context. With pnpm, `--filter shop...` installs and builds the app and the packages that it
  uses. With npm, Yarn 1 and Bun, it installs all, and builds only the app.
- `Dockerfile.dockerignore` is in place of `.dockerignore`: Docker reads the file of the root, but one with the name of the
  Dockerfile wins. It keeps the `.env` files of all the packages out. It needs BuildKit, the default since Docker 23.
- Found in the trial: with npm and Yarn 1, `tsugo new` itself stopped, because `@tsugo/core` is in the root and `go.mod` did not
  find it. Yarn 1 also ignores a package without a version.

Tested by hand on 2026-12-30, with the packages of this repository: a new app in a workspace of pnpm, npm, Yarn 1 and Bun builds
its image, and the Go action answers.

### 13.4 Vite 8 in a new app (built)

`vitest()` uses `resolve.tsconfigPaths`, which needs Vite 8, and Vitest 5 also accepts Vite 6 and 7. Another app of the workspace
had Vite 7, Vitest used that one, and each import with `@/` failed with "Cannot find package".

- `vite` is in `VERSIONS` and `TEST_PACKAGES`, so `tsugo new` and `tsugo test setup` add it.
- `vitest()` reads the version and shows a warning. It does not stop, and `vite` is not a peer of `@tsugo/core`, because an app
  without `@/` in its tests works with Vite 7 today.

## 14. Actions of a plugin, and sign-in with OpenID Connect

Each app that signs people in with a provider wrote the same three actions, a hook and a dep. A plugin could not bring an action,
so the documentation had the code to copy.

### 14.1 `routes` and `env` in a plugin (built)

- `routes: { file, actions }` names the functions of one module. The manifest has them next to the actions of the app, so the hooks,
  the types and `tsugo routes` need no special case.
- **The app wins.** A page, an action or a redirect with the same method and the same form of address replaces the one of the plugin.
  Two plugins with one address stop the build.
- `env` names the variables of the plugin. A value of the environment cannot be an option, because the build would write it in the
  executable.

### 14.2 `@tsugo/plugins/openid-connect` (built)

- **`openid-client` does the protocol.** It has the certification of the OpenID Foundation. We do not write the checks of a token.
- **The session has only the person.** An access token and an ID token do not fit in a cookie of 4 KB. An app that needs one writes its
  callback with `finishSignIn`.
- **One cookie for each sign-in**, and not the session, so two tabs can sign in at the same time.
- **`setOIDCProvider(ctx, …)` in a `before` hook** is for a white-label app. The session keeps the issuer and the client ID, and a page
  of another provider does not accept it. Without this check, a cookie of one customer works on the site of another.
- **The sign-out ends only the app**, as a default. `endSession: true` also ends the session at the provider, which can sign the
  person out of other apps.

Not built: refresh tokens, the back-channel logout, and a request object. No app needs them now.

Tested by hand on 2027-01-02 with Keycloak 26.8.4 in Docker and the executable of `examples/openid-connect`: sign-in, the values of the
person, and the sign-out with `endSession`.
