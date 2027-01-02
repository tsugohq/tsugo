# Changelog

All the `@tsugo` packages and the Go module have the same version. Before 1.0, a minor version can break an app.

## 0.31.0 (2027-01-02)

### Added

- **Sign-in with OpenID Connect**: the plugin `oidc()` of `@tsugo/plugins/openid-connect`, for Clowk, Google, Microsoft Entra ID, Keycloak, Auth0, Okta and each provider that follows the standard. It reads `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`, and brings the routes `/auth/sign_in`, `/auth/callback`, `/auth/user` and `/auth/sign_out`. A line of `config/routes.ts` replaces one. `openIDConnect()` is the same function, with the long name.
  - The hook `signedIn` protects an address, `currentUser(ctx)` gives the person or `null`, and `useOIDC()` is for an island. The person has `id`, `email`, `email_verified`, `name` and `picture`.
  - `setOIDCProvider(ctx, …)` in a `before` hook gives the provider of a request, for a white-label app or for each type of person. A session of one provider is nobody for another.
  - `finishSignIn(ctx)` is for your own callback. It gives all the claims, and the tokens, which the session does not keep.
  - `endSession: true` also ends the session at the provider.
- **`routes` in a plugin**: actions with their addresses. The hooks of the app run for them, `tsugo routes` shows them, and the app can replace each one.
- **`env` in a plugin**: the variables that it needs. The server does not start if one has no value, and says which plugin asks for it.
- The example `examples/openid-connect`.

## 0.30.0 (2027-01-01)

### Added

- **An app in one file**: `embed: true` in `tsugo.config.ts` puts the files of `public/`, the scripts, the styles and the Go program in `out/server`. Then the server needs only this file, so it is easy to give with a download, with Homebrew or in an image. Without `embed`, the build makes the same files as before.
  - The Go program goes to a private folder of the temporary files when the server starts, because a system runs a program only from the disk. tsugo removes it at once.
- **Other files in the executable**: `embed: ['data/cities.json']` also adds files of the project, and `embedded('data/cities.json')` reads one. In dev and in a test, it is the file of the project. A name that is not a file stops the build.

## 0.29.0 (2026-12-31)

### Added

- **"Try it" in the reference of an API**: `openapi({ sandbox: 'https://api.sandbox.example.com/v1' })`. Each operation has a button that opens a form, sends a real request from the browser of the reader, and shows its status, its time, its headers and its body, or a button to save a file. All the requests go to this address, and never to the `servers` of the file. Without `sandbox`, no page sends a request, as before.
  - The token stays in the tab until it closes, goes only to the sandbox, and is never in the code next to the form. The request has no cookies.
  - The API must accept the address of the documentation with CORS.
  - An operation that needs a cookie or a certificate has no button, because the script of a page cannot send them.
- **`connect` in a plugin**: the addresses that its script sends requests to. An app with `csp` then permits them. `openapi()` uses it for the sandbox.

### Fixed

- In the cURL example of a form, a list of texts is the same field again (`-F 'tags=a' -F 'tags=b'`), as a form sends it. Before, it was one field with JSON.

## 0.28.2 (2026-12-31)

### Fixed

- **An answer of a Go action that is complete in the memory has its `Content-Length`**, so an old client that does not read parts (`Transfer-Encoding: chunked`) works, and a browser shows the progress. It is for a `*http.Response` whose `Body` is a `bytes.Reader`, a `bytes.Buffer` or a `strings.Reader`, up to 1 MB, also inside `io.NopCloser`. The app changes nothing. A stream, a file and a larger body go in parts, as before.
- A small text or JSON, below 1 KB, also has its `Content-Length` when the browser accepts gzip.

## 0.28.1 (2026-12-31)

### Added

- **A Go action receives the bytes of the request**, with any content type: `func Timestamp(c *tsugo.Ctx[tsugo.None], r *http.Request) (*http.Response, error)`. It is for a binary protocol, or for a webhook with a signature, which needs the exact body. `r` has the method, the public address, the headers and the body, and the action checks the content type itself. Before, a Go action read only a query, JSON and forms, and another content type got the status 400.
  - `maxBody` stops a body that is too large before Go receives it, and the hooks and `rate_limit` run as before.
  - The header `Cookie` does not go to Go, because it has the session. `c.Cookies` has the others.

## 0.28.0 (2026-12-30)

### Added

- **A worker calls an action of the app**, in TypeScript or in Go: `http.post('/seal', { body, signal })`, with the `http` that a function in `app/workers` now receives. It needs no port, so it also works with `./server workers`. The call has no person and no session, and the hooks of the address run. As in an action, `http` does not throw: look at `ok`, or the job ends as if the work were done.
- **`origin: 'app'`** in `config/routes.ts` is for an action that only the app calls, with `http` in an action, a page or a worker: `post('/seal', 'seal', { origin: 'app' })`. From outside, the address does not exist: 404 for a browser, `curl` and an island. An island that calls it stops the build, `openapi()` does not show it, and `tsugo routes` says "only the app".
- **`app.internal`** in a test, from `await tsugo()`, is the `http` that a worker receives, so it also calls an action with `origin: 'app'`.

### Changed

- `tsugo new` and `tsugo test setup` add Vite 8 to the `package.json`. An import with `@/` in a test needs it, but Vitest also accepts Vite 7, and in a workspace it can find the one of another app. Then `vitest()` now shows a warning with the version. Before, there was only "Cannot find package".
- **`tsugo new` in a workspace** of pnpm, npm, Yarn 1 or Bun writes a `Dockerfile` that starts from the root of the repository, where the lockfile is, and `compose.yml` uses it. Its `Dockerfile.dockerignore` keeps the `.env` files of all the packages out of the image. An app that you already have does not change.

### Fixed

- `tsugo new` and the first Go file of an app failed in a workspace of npm or Yarn 1, because `go.mod` did not find `@tsugo/core` in the root.
- In dev, an error in an action that the app called with `http` was lost: the caller got the reason `network`, and the terminal showed nothing. Now the terminal shows the error, and the caller gets the status 500, as in production.

## 0.27.0 (2026-12-30)

### Added

- **`useNavigate()`**, from `@tsugo/core/location`, gives an island a function that opens a page: `navigate('/orders')`, `navigate('/orders', { replace: true })`, or `navigate(-1)` for "back". With the plugin of Turbo the page changes without a reload, and without it the browser does a normal load.
- **`useNavigation()`** gives the `state` of the page: `'idle'`, `'loading'` or `'submitting'`. It needs the plugin of Turbo. A frame and a live refresh do not change it.
- **`useMatch('/orders/:id')`** gives the `params` if the address is like the pattern, or `null`. `/docs/*` accepts `/docs` and all that is below it.

### Changed

- The build stops if a file of the server uses `useNavigate` or `useNavigation`, as it does for `useState`.

## 0.26.0 (2026-12-30)

### Changed

- **There are three packages, and not twelve**: `@tsugo/core`, `@tsugo/cli` and `@tsugo/plugins`. The code of the plugins is the same, with a new address. The old packages stay at 0.25.1.
  - `@tsugo/turbo` is `@tsugo/plugins/turbo`. It is the same for `anway`, `docs`, `i18n`, `openapi`, `postcss`, `push-notifications`, `tailwind` and `workers`, and for the paths in them: `@tsugo/plugins/turbo/redis`.
  - `@tsugo/testing` is `@tsugo/core/testing`, for the tests and for `vitest.config.ts`. There, the plugin is now `vitest()`: `import { vitest } from '@tsugo/core/testing'`.
  - `tailwind()` needs `@tailwindcss/node` and `@tailwindcss/oxide` in the app, next to `tailwindcss`, so an app without Tailwind does not install them.

### Added

- **`env.development`, `env.test`, `env.staging` and `env.production`**, from `@tsugo/core`, say where the app runs, and `env.name` is the name. The server reads `TSUGO_ENV` when it starts, so one build is good for staging and production, and any other name works too. Without it, `tsugo dev` is `development`, a test is `test`, and a build is `production`. In Go, `os.Getenv("TSUGO_ENV")` has the same name. `env('APP_URL')` works as before.
- **`import tsugo from '@tsugo/core'`** has all of the library in one name: `tsugo.dep()`, `tsugo.redirect()`, `tsugo.env.production`, and the types, such as `tsugo.Action`. `import { dep } from '@tsugo/core'` works as before.

## 0.25.1 (2026-12-30)

### Fixed

- In 0.25.0, an island that imported a function from `@tsugo/core`, such as `invalid`, did not start in the browser.

## 0.25.0 (2026-12-30)

### Added

- **`@tsugo/i18n`**: one page in many languages, with i18next. `i18n.t('cart.title')` in a page, a model, an action or a hook gives the text in the language of the person, and `useI18n()` does it in an island. The language comes from the address (`/pt/cart`), the cookie, the session or the browser, in the order that you choose, before all the hooks. The texts are in `config/locales/pt.yml`, and a key that does not exist stops the build. The sitemap and the page have the addresses of the other languages.
- `layer` in a plugin: a module that runs around each request, before the routes. It can answer, change the language of the page, or show a page also at an address with a prefix. `types` in a plugin adds types to the namespace `Tsugo` of the app.
- **A limit of requests for each action**: `post('/orders', 'orders/create', { rate_limit: { to: 10, within: '3m' } })`, in TypeScript and Go. The next request gets the status 429 and `retry-after`. A `before` hook changes it with `rate_limit.set({ to, within, by })`, for example for each user. The count is in the memory of one server.

### Changed

- `rate_limit` is a name of the context, so a dep or a hook cannot use it.

### Fixed

- The functions of a WebSocket (`message` and `close`) run as the request that opened it, so they keep its values of `AsyncLocalStorage`.
- A request of the app to its own action had the limit of `maxBody` when the same address also had a `PUT`, `PATCH` or `DELETE`.

## 0.24.0 (2026-12-29)

### Added

- **A page for 406, 502 and 504**: `app/views/_406.tsx` is the page when a hook or an action refuses a person with the status 406. A program still gets the first answer. `_502.tsx` and `_504.tsx` are for the proxy, when the server does not answer: `tsugo build` writes them to `out/errors/502.html` and `504.html`, with the styles inside. They render `<html>` themselves, and have no layout, no `load` and no island. In dev, `/_tsugo/502` shows one.
- **More in a new app**: a first page with the shiba, which says what Go answers, the pages for 404, 406, 500, 502 and 504, which are yours to change, `.env.example`, and `compose.yml` next to the `Dockerfile`. `AGENTS.md` says which page of the documentation has each subject.
- **`/up` in a new app**: `tsugo new` writes the route in `config/routes.ts`, and the action in `app/actions/up.ts`. Change it, for example to look at the database. An app without this route has the same answer as before.

### Changed

- **`tsugo new my-app` makes an app with a server**, with an action in Go and a live page in TypeScript. It needs Go. For a site with no server, such as a landing page or a blog, use `--static`. The options `--server` and `--go` do not exist now: remove them from your command.

### Fixed

- `/up` answers also when the name of the server is not valid in an address. A container with a name such as `web.5185` got the status 400 from the check of Caddy, so the proxy sent nobody to it. Other addresses still get 400.

## 0.23.0 (2026-12-29)

### Added

- **Initializers in Go**: `config/initializers/listener.go` with `func Listener(ctx context.Context) error` runs when the Go program starts, and the server answers only after it. Use it for something heavy, such as a model or an index in the memory. `ctx` ends when the server stops. An error stops the start, with the name of the file, as in TypeScript.
- **Go packages that use C need no setting**: tsugo finds them and turns cgo on. `tsugo build` puts the shared libraries that come with a package in `out/lib`, and the program finds them there. Without a C compiler, or for another kind of computer, a message says which package needs it and what to do. `CGO_ENABLED` still wins.

### Changed

- An app with a Go package that can work with C or without it now uses C, if there is a compiler. For the earlier program, set `CGO_ENABLED=0`.

## 0.22.0 (2026-12-29)

### Added

- **`@tsugo/openapi`**: `openapi({ routes: '/api/*' })` makes the pages from the actions, in TypeScript and Go. The types and the `schema` of an action give what it receives and returns, and the `openapi.yml` has only what the code does not say: the titles, the texts, the other statuses and how to sign in. The file wins, and an address in it that the app does not have stops the build. Without `routes`, nothing changes. For the types, it needs TypeScript 7.
- `make` of `pages` in a plugin gets a second value, with the name of the app, its address and `actions()`, which describes the actions in JSON Schema.
- `tsugo new` writes an `AGENTS.md`: the commands, the folders and the rules of this app, for an AI that works on it.

### Fixed

- `new Response('text')` without a type, in an action or a hook, has the type `text/plain`. Before, the browser got `application/octet-stream`, and could save it as a file. Bytes that are not a text, and a stream that starts later, stay as they were.

## 0.21.1 (2026-12-29)

### Fixed

- **`@tsugo/openapi`**: the examples in JavaScript and Python read each answer as what the file says. Before, they read a text, a file or an empty answer as JSON, which is an error.
- **`@tsugo/openapi`**: when the first item of `security` is `{}`, the example has no key. A table in a description does not break its words on a phone.
- `/up` has the type `text/plain`.

## 0.21.0 (2026-12-29)

### Added

- **`@tsugo/openapi`**: the reference of an API in the pages of `docs()`, from an `openapi.yml`. Each tag is a folder, and each operation is a page with an example in cURL. `languages` adds JavaScript, Python, Go, Ruby, Rust and PHP. An app can have many files, each one with its address.
- **"Open in" in `docs()`**: a menu that opens ChatGPT, Claude, Perplexity, Grok or Cursor with a question about the page. `assistants` chooses them, and `assistants: []` has no menu.
- **`wide: true`** at the top of a page of `docs()` gives the text the space of the headings.
- **`pages` in a plugin**: content pages that it makes, for example from a file of the app. A page of the app with the same address replaces one.
- **A Go action receives files**: `Photo *multipart.FileHeader` in its input, the type of a form in `net/http`. In TypeScript it is a `File`.
- **`app.socket('/chat')` in `@tsugo/testing`** opens a WebSocket as the person of the test, with `send`, `next` and `close`.
- **`route` in the context**: the address as the app declares it, such as `/orders/:id`. A tool for metrics or traces uses it as a name. In Go, it is in `c.Values` when the struct declares it.

### Changed

- **`http` sends an object with a file as a form.** Before, it was JSON, and the file was lost.
- **The server starts in about half of the time**: `tsugo build` puts the bytecode in the executable, which has about 9 MB more.
- `route` is a name of tsugo now, so a dep cannot have it.

## 0.20.0 (2026-12-29)

### Added

- **`draft: true`** at the top of a content file. The page is in `tsugo dev`, and the build leaves it out: also of the sitemap, of the search of the docs and of the files for language models.
- **`paths({ content })`**: in a static site, the list of the pages can come from the content, for example one page for each tag.
- **`llms-full.txt`**, with the text of all the content pages in one file. `llms.txt` has its address, and goes to the `.md` files of `docs()`, which are smaller than the pages.

### Changed

- **`validate:"oneof=light dark"` in the input of a Go action is `'light' | 'dark'` in TypeScript**, and not `string`. With `omitempty`, the empty value is there too. A call with a `string` stops the build: check the value first, or give it that type.
- A content file with a `draft` that is not `true` or `false` stops the build. A file that already had `draft: true` was on the site, and now it is not.

## 0.19.1 (2026-12-29)

### Changed

- **`tsugo build` compiles the packages of Go one time, and not two.** Most of all in Docker, where the cache of Go is empty: with 2 cores, an app with 90 pages needed 15 seconds, and before 22.

## 0.19.0 (2026-12-29)

### Added

- **`@tsugo/workers`**, a new package: `app/workers` for RabbitMQ, Kafka, Redis, BullMQ or your own server of messages. `config/workers.ts` receives the messages with the library of your app, and calls `run('email.welcome', { data })`. The function gets each value by its name, next to the deps. The package has no library of a server in it.

### Changed

- **Two plugins that use the same folder stop the build**, for example `anway()` and `workers()`, which both use `app/workers`. Before, both ran all its files.

## 0.18.1 (2026-12-28)

### Changed

- **With `docs({ filter: true })`, the search is at the right**, above `On this page`, and the menu has only its filter. Before, the two fields were one above the other. On a window without a place at the right, the search is an icon next to the logo. Without `filter`, and in the template `topbar`, the search stays in its place.
- **On a wide screen, `On this page` is at the right side of the window**, and the text is in the middle between it and the menu. Before, it was next to the text. `align: 'left'` keeps it next to the text.
- `SearchButton` of `@tsugo/docs/parts` is a second field that opens the window of `<Search>`, for your own layout.

## 0.18.0 (2026-12-28)

### Added

- **The menu of `docs()` has three levels.** A folder in a folder opens and closes inside it, with a line at its left. Before, it was a separate group.
- **A folder without `index.mdx` has a page** with its name and a card for each of its pages. Before, it was a 404. An `index.mdx` with only values at the top uses them, and the cards come below. An `index.mdx` with text shows only its text, and `<Pages />` puts the cards in it.
- **Each page is also a text**, at its address with `.md`: `/docs/install.md`. Below the title there are links to copy it and to see it.
- **More in each page:** the place of the page above the title, `On this page` also on a phone, and an arrow on the links to other sites.
- **`section: Build`** at the top of the `index.mdx` of a first folder puts a heading above it in the menu. Folders with the same section are together. `badge: New` puts a small word next to a page.
- **New values of `docs()`:** `filter: true` adds a field above the menu (the key `/` goes to it), and `edit: 'https://github.com/acme/site/edit/main'` adds a link to the file of each page. `align`, `icons`, `breadcrumb`, `markdown` and `overview` change the rest.
- **For a plugin:** `folderPages` in a layout asks for the pages of the folders without an index page. A content page has `file`, `isEmpty` and `isGuarded`, and `files()` also gets its `source`.

What to know:

- The documentation looks different after the update. The text is in the middle of a wide screen, and the menu has icons only on the first folders. `docs({ align: 'left', icons: 'all' })` puts these two back. The names of the folders in the menu are not in capital letters now.
- Everybody can read the `.md` files. As in the search, a page with a `before` or `around` hook is not in them. `markdown: false` makes none.
- `docs({ overview: false })` makes no pages for the folders.
- Your own layout (`docs({ layout })`) must put `<Overview {...docs} />` after `{children}`, or the page of such a folder has only a title. `PageActions`, `Crumbs` and `SmallContents` are the other new pieces.

## 0.17.2 (2026-12-28)

### Added

- **`npm i -g @tsugo/cli`** gives the command `tsugo` in all folders: `tsugo new my-app`, and then `tsugo dev` in the app. In an app, it runs the `@tsugo/cli` of that app, so an old app keeps its version. Before, it stopped with "This folder has no @tsugo/core".
- Outside an app, `tsugo` shows its help and `tsugo --version` its version. In an app without `node_modules`, it says that the packages are not installed.

## 0.17.1 (2026-12-28)

There is no 0.17.0 on npm.

### Fixed

- **`tsugo build` on Linux** could stop with "TypeScript did not read .tsugo/check.ts", most of all in Docker and in an app with many files. The same build passed the next time.

## 0.16.0 (2026-12-28)

### Added

- **An action can open a WebSocket:** `return socket(connection => ({ message, close }))`. The function runs one time for each connection, so its variables belong to one browser. The hooks, `params`, `session`, the deps and `config/routes.ts` are the same as for each action, and a `Response` such as a 401 refuses the connection. It accepts and sends text and bytes.
- **The same in Go:** the action returns `tsugo.NewSocket(func(conn *tsugo.Connection) tsugo.Handlers { … })`. The hooks stay in TypeScript, and run before Go. `c` lives as long as the connection, so `c.HTTP` is still the same person. `Message` gets one message at a time, and `conn.Send` works from all the goroutines.
- **`maxMessage`** in `tsugo.config.ts` is the largest message that such a WebSocket accepts. The default is `1mb`.

What to know:

- The hooks run when the connection opens, and not for each message. A cookie or the session can change only before that.
- Another site cannot open it, also if the route has a `get` line.
- A request that is not a WebSocket gets the status 426.
- An error in a function closes only its connection, with the code 1011. The log and `config/errors.ts` get it with the request.
- When the server stops, or `tsugo dev` has a new version of the app, the connections close with the code 1001. The page must connect again.
- More than 16 MB that wait for a slow browser close its connection. In Go, also more than 16 MB that wait for `Message`.
- In Go, `c` already ended when `Close` runs. To write in the database there, use `context.WithoutCancel(c)`.

## 0.15.1 (2026-12-28)

There is no 0.15.0 on npm. This version prepares an app for production. It has the corrections of two security reviews.

### Security

- **A small form could stop the server.** The time to read a form grew with the square of the number of its names, so 350 KB blocked all the people for 7 seconds. 10 MB now takes less than half a second.
- **A page of `content/` with a hook was in files that everybody can read.** `llms.txt` had its title, and the search of `@tsugo/docs` had its complete text. A page with a `before` or `around` hook is not in them now, and the build shows which pages.
- **With Turbo, a redirect to `javascript:…` ran in the page**, if an action sent a person to an address that it did not check. A browser refuses such a redirect, and now the script does too.
- **A `HEAD` request to a Go action kept a connection and its memory until a restart**, if the answer was larger than some KB. The same happened with an answer 304, and with a channel of Turbo. Now nobody can fill the memory of the server with them.
- **The address of a device could fill the memory of the server with a very large answer** (`@tsugo/push-notifications`). Only the first letters of an error arrive now.
- A Go action that returns the answer of another server does not give its `Set-Cookie` or `X-Tsugo-*` headers to the browser.
- `keys.server.ts` stops the build if its code goes to the browser, as `report.server.tsx` already did.
- An empty value for `:team` in `http` and `c.HTTP` is an error. Before, `/:team/remove` became the address `/remove`.
- One connection of Turbo has at most 200 channels.
- An answer that writes a cookie is never `public` for a cache, also if `headers` in the config says it.
- An error outside the app never shows the error page of Bun, with folders and code. Before, `./server` without `NODE_ENV=production` could show it.
- `headers` for a folder are also for an address with an encoding that is not valid.

### Added

- **`ip` in the context, `request.ip`, and `c.IP` in Go:** the address of the person, also behind a proxy. A proxy in a private network, such as Caddy in Docker, needs no configuration. For a proxy of the internet: `ipHeader: "cf-connecting-ip"` in `tsugo.config.ts`.
- **`SESSION_SECRET_OLD`:** the new secret writes, and the old one only reads, so a change of the secret signs nobody out.
- **Each request has an ID**, in the log, in the header `x-request-id`, in the context as `requestId`, in Go as `c.RequestID`, and in the second value of `config/errors.ts`. If the proxy sends one, tsugo keeps it.
- **`logs: "json"`** in `tsugo.config.ts` writes each request and its errors as an object in one line.
- **A live refresh keeps what a script changed:** a class, another attribute or a new element stays, until the server changes it. Before, a refresh removed them. The hot reload of `tsugo dev` does the same.

### Changed

- `ip` and `requestId` are now names of tsugo: a dep or a hook cannot give a value with one of these names.
- The line of a request in the log has the ID at its end.
- `null`, or a text with a half of a character, in the JSON for a Go action is an error of the person (400 or 422), and not an error 500.
- A script that adds an element on `turbo:load` must look if it is there, because a refresh does not remove it now.

## 0.14.0 (2026-12-27)

### Added

- **One file in `app/actions` can have all the functions of a resource**, as a controller of Rails: `app/actions/orders.ts` with `index`, `show`, `create`, `update` and `destroy`. `resources("orders")` has a route for each one that the file exports. `schemas` has the schema of each function: `export const schemas = { create: z.object({ ... }) }`. The names in `config/routes.ts` are the same as for a folder, so `orders/cancel` is also the function `cancel`. A file with a default function is one action, as before.
- **The same in Go**, in `app/actions/orders/orders.go`: the file has the name of its folder, because one Go package cannot have two functions `Create`.
- **`only`, `except`, `if` and `unless` for a hook**, as in Rails: `{ action: loadOrder, except: ["index", "create"] }` in a file with many functions, and `{ action: closed, unless: ({ session }) => session.get("admin") }` in each file. A name that is not a function of the file stops the build.
- **`rescue` in hooks and actions:** a list that changes an error into an answer. It also gets `Invalid`, so an API can have its own format for data that is not valid.
- **`response` in the context of an action, a hook and `load`:** `response.status = 201` and `response.headers.set("x-total", "42")` change the answer, and the function still returns a normal value, so `http` keeps its type. A `Response` that the function returns also works, as before: its own status and headers win, and the other headers of `response` are added. In Go: `c.Response.Status` and `c.Response.Header`.
- **`config/errors.ts` sends the errors of the server to a service such as Sentry.** It returns a function that gets each error of a page, an action, a job of `app/workers` or a WebSocket, with the request if there is one. The log is the same as before. The server waits for it before it stops. `tsugo dev` and the tests do not run it.
- **`url: env("APP_URL")`:** the server reads its address when it starts, so one Docker image is good for staging and for production. The server then makes `robots.txt`, `sitemap.xml` and `llms.txt` itself. Without a value, `tsugo dev` uses `http://localhost:3000`, and the server does not start. A fixed address works as before.
- **`maxBody`** is the largest body that an action accepts: `maxBody: "20mb"` in `tsugo.config.ts`, and `post("/videos", "videos/create", { maxBody: "200mb" })` for one route. The default is still `10mb`.
- **`env("SENTRY_DSN", { optional: true })`** in `settings`: the app starts without the value, and its type is `string | undefined`.

### Changed

- **A hook has only one form: an object with `action`.** `export const before = [signedIn]` is now `export const before = [{ action: signedIn }]`, and the same for `after`, `around` and `rescue`. A function alone in the list stops the build, and the error shows the new line.
- The server does not compress an answer of less than 1 KB. Before, this was not true for the JSON of an action, which became larger.
- An address that does not exist answers with JSON if the request does not ask for `text/html`. Before, a `GET` always got the page 404.
- A request that is too large gets JSON with the status 413, and `tsugo dev` has the same limit as the server.
- `response` is now a name of tsugo: a dep or a hook cannot give a value with this name.
- `tsugo new` makes a server app with `url: env("APP_URL")`, so its `Dockerfile` has no `ARG APP_URL`.

## 0.13.0 (2026-12-27)

### Added

- **`cookies` in actions, hooks and `load`:** `cookies.get`, `cookies.set` and `cookies.delete`. `cookies.signed` and `cookies.encrypted` keep any value that the browser cannot change, and `cookies.permanent` keeps it for 400 days: `cookies.permanent.signed.set("device", id)`.
- **`c.Cookies` in Go**, with the same names: `c.Cookies.Encrypted.Set("cart", cart)` and `c.Cookies.Encrypted.Get[Cart]("cart")`.
- **A page of the app for an error 500:** `app/views/_500.tsx`, with the first layout. The page does not get the error, which is only in the log. In `tsugo dev`, `/_tsugo/500` shows it.
- **`headers` in `tsugo.config.ts`**, by address: `"*"` for all the answers, `"/admin/*"` for a folder, and `"/about"` for one address. The more exact line wins. A static site gets them in `_headers`.

### Changed

- A font that a CSS file uses is always a file of its own. A small one was inside the CSS before, so each page waited for all the fonts.
- The safe headers are in all the answers, also when the server refuses a WebSocket.
- `cookies` is now a name of the context. A dep or a hook with this name needs another one.

### Fixed

- More than 256 slow Go actions at the same time made the others wait.
- Many requests at the same moment could make the server wait for a Go program that was not stopped.
- A browser that leaves during a Go action is not an error in the log.
- `tsugo dev` did not send the headers of a hook on pages.

## 0.12.0 (2026-12-27)

### Added

- **The live channels use a WebSocket.** Each tab has one connection for all its `<turbo-channel>`, on the same port as the app, and it stays open when Turbo opens another page. An app changes nothing. If a proxy does not permit a WebSocket, the channels use HTTP, as before. The README has the configuration for nginx.
- A plugin can get the WebSockets of the app, with `socket` in its server file. It works with the server, `tsugo dev` and `@tsugo/testing`.
- **`@tsugo/anway`: jobs, topics and cron with [Anway](https://anway.clowk.in).** The client is a dep, so all the app can push and publish. One file in `app/workers` is one event, with a function `perform` that gets the job and the deps. `config/anway.ts` has the workers and their queues. TypeScript only, for now.
- **The built program has commands:** `./server` runs the pages, `./server workers` the workers, and `./server all` the two. `tsugo start` takes them too.
- A plugin can have a folder of the app with functions that have no address, with `tasks`.

### Fixed

- Two `<turbo-channel>` with the same name showed each message two times.

## 0.11.1 (2026-12-25)

### Added

- **`tsugo new --server` and `--go` show Turbo.** The layout is a shell with a menu, and links change the page without a reload. The page `/messages` is live: a message in one window shows in all the others. With `--go`, the messages and the action are in Go.

## 0.11.0 (2026-12-24)

### Added

- **Live pages with more than one copy of the server**, for example three containers. The file `config/turbo.ts` gives a messenger: `redis(new RedisClient(), { name: "shop" })` from `@tsugo/turbo/redis`, `ndb(connect(), { name: "shop" })` from `@tsugo/turbo/ndb`, or your own `publish` and `subscribe`. `Turbo.redis` and `Turbo.ndb` are the same functions. The app makes the client, so tsugo brings no library. Without the file, the messages stay in the memory, as before.
- `config/turbo.ts` can export a function, which gets the deps and the settings: `export default ({ ndb }: Initializer) => Turbo.ndb(ndb, { name: "shop" })`. So the app has one client for all.
- **`config/initializers/`.** Each file has a function that runs one time when the server starts, in the order of the names, after the deps: start a timer or a queue, fill a cache, or set up a library. It gets the deps and the settings, and can return a function that runs when the server stops. `tsugo console` does not run them.
- **`tsugo new` makes more of the app.** Empty folders have a `.keep`: `app/deps` and `config/initializers`, and for a server also `app/hooks` and `app/channels`. An app with a server has `@tsugo/turbo` on, with a `config/turbo.ts` that uses the memory and shows Redis and ndb in comments, and `config/initializers/zod.ts`, which sets the language of the error messages.
- Another program can update the open pages: it sends the name of a channel to the messenger, for example from a trigger of Postgres.
- A plugin can use a file of the app, with `config` in `server`. It runs only when the server starts.
- **A dashboard with boxes.** With `refresh="morph"`, a `<turbo-frame>` keeps its old content until the new one arrives, also when a message on a channel changes only this box. Many changes while a slow box loads become a few requests.

### Fixed

- A `<turbo-frame>` showed "Content missing" when the session ended, or when an action went to a page without this frame, for example after the person removed an item. Now the complete page opens.
- A `<turbo-frame>` with `src` stayed on its "Loading" when a form in it went back to the page that has the frame.

## 0.10.0 (2026-12-24)

### Added

- **`@tsugo/turbo`.** With `plugins: [turbo()]`, links and forms change the page without a reload, with Turbo 8. Islands start, stop and keep their state, a redirect to a checkout is a normal load, and `csp` stays on. `<turbo-frame>` and `<turbo-stream>` have types.
- **An action can be a `.tsx` file and return a `<turbo-stream>`**, or more than one. tsugo writes the content type. In a browser without JavaScript, the action goes back to the page. A Go action sends the same tags with `*http.Response`.
- **A form can use PATCH, PUT and DELETE**, also without JavaScript and without a plugin: `<form method="post">` with `<input type="hidden" name="_method" value="patch" />`. `tsugo dev` says when the field is missing.
- With Turbo, a form with errors keeps its text, and a second click does not send it again.
- **Live pages.** `<turbo-channel name="orders" />` listens, the function in `app/channels/orders.ts` says who can listen and to what, and `Turbo.broadcast("orders", <turbo-stream action="refresh" />)` changes the page of all who listen. In Go: `turbo.Broadcast(c, "orders", tag)`, from `go.tsugo.dev/sdk/turbo`. The hooks protect a channel as they protect a page. After a lost connection, the page updates itself. For now, a message goes only to the people who are on the same copy of the server.
- A plugin can have its own folder in `app/`, with `server`: each file is a function with an address, and the hooks of that address protect it.
- A plugin can add a script to each page, with `client`, and name the styles that the script adds, with `styles`.
- `tsugo dev` shows a warning when the answer of an action has the settings or the session, for example after `return ctx`.

## 0.9.1 (2026-12-24)

The versions 0.8.0 and 0.9.0 are not on npm. This version has their changes too.

### Added

- **`@tsugo/push-notifications`.** `usePushNotification()` asks the person and gives the device, the service worker shows the message, and `push.send(devices, message)` sends it from the server. In Go: `push.Send`, from `go.tsugo.dev/sdk/push`. You save the devices where you want.
- A plugin can add code to the service worker, with `worker`.
- **A message for the next page.** `flash.notice('Order saved')`, `flash.warning` and `flash.error` in an action or a hook, and `c.Flash.Notice("Order saved")` in Go. The next page that reads `flash` in `load` shows the message one time. The name `flash` is now reserved: a dep or a hook cannot use it.
- **`csp` in the config.** With `csp: true`, a browser runs and loads only what comes from the site itself, on a server, on a static site and in `tsugo dev`. Permit other addresses by type, also from variables: `csp: { scripts: env('CSP_SCRIPT_SRC') }`, with a comma between them. `tsugo new` turns it on. It is off in an app that exists.
- A plugin names its inline scripts in `scripts`, so that the policy permits them.

### Fixed

- A test that starts the app has 60 seconds, not 5, so it does not fail in a slow CI. `testTimeout` and `hookTimeout` in `vitest.config.ts` change this.

## 0.8.0 (2026-12-24)

### Added

- **`@tsugo/testing`, for the tests of an app.** In Vitest, `await tsugo()` gives the real app: `app.get('/orders')` opens a page, and `app.http.post('/orders')` runs an action in TypeScript or Go. The values for the tests are in `.env.test`.
- `tsugo new` makes an app with its tests: Vitest, Testing Library, and examples for a page, a component and an action in TypeScript or Go.
- `tsugo test setup` adds the same tools to an app that exists. It does not replace your files, and it can run again.
- **Tags for search engines and shared links.** From the `<title>` and the description of a page, tsugo makes the canonical address and the OpenGraph and Twitter tags. A tag that you write stays. `seo: false` in the config turns them off.
- `export const seo` in a page gives its own values: `title`, `description`, `image`, `type`, `canonical` and `index`. It can be a function that receives the data of `load`. With `index: false`, the page is not in the sitemap.
- `public/share.png` is the image of all the shared links. A page can have another one, also with `image:` in a content file.
- `GET /up` answers `ok` when the server works, for a proxy or a deploy. An app can have its own `/up`.
- The server compresses pages, JSON and text files. The build makes a Brotli and a gzip copy of the files, and each part of a stream goes at once.
- Pages and files have an ETag, so a browser does not download the same content again.

### Fixed

- `tsugo build` and `tsugo start` now read `.env.production` and `.env.production.local`. Before, they read the files of development, so a value of your computer could go into the production site. `tsugo dev` reads `.env.development` and `.env.development.local`. Each command also reads `.env` and `.env.local`, and a value of the shell wins over all the files.

### Changed

- In a new app, Git keeps `.env.example`.

## 0.7.2 (2026-12-23)

### Breaking changes

- `http.del` is now `http.delete`, and in Go `c.HTTP.Del` is `c.HTTP.Delete`. `http.destroy` and `c.HTTP.Destroy` do the same, so `const { destroy } = http` works.
- `del` in `config/routes.ts` is now `destroy`, the same word as in `resources()`: `destroy('/orders/:id', 'orders/destroy')`. The build shows the new line.

## 0.7.1 (2026-12-23)

### Added

- `'use client'` at the top of a component makes it live, with any file name: `app/components/counter.tsx`. Outside `app/views`, the suffixes `.client.tsx` and `.web.tsx` are now optional.

### Changed

- A wrong name gives a clear message, with the nearest correct name: `there is no file "@/components/counter". Did you mean "@/components/counter.web"?`. It is for files, packages, exports, the actions in `config/routes.ts`, and the addresses in `http`.

## 0.7.0 (2026-12-23)

### Breaking changes

- **`http` is in place of `call`,** with one function for each method: `http.get`, `http.post`, `http.put`, `http.patch` and `http.del`. `call('POST /orders/:id', { size }, { id })` is now `http.post('/orders/:id', { params: { id }, body: { size } })`, and the input of a GET is in `query`. In an island, the import is `@tsugo/core/http`. The build shows the new form.
- A live page that asks for a prop stops the build, because nobody gives it.
- `http` and `fullUrl` are values of the context, so they cannot be the name of a dep.
- A parameter that is `.` or `..` is an error, because it would change the address to another one.

### Added

- `http` also sends requests to other servers: `http.get('https://…', { schema })`. The cookie and the token of the user do not go there.
- `as` reads the answer as `json`, `text`, `blob`, `response`, `streaming` or `sse`.
- `headers`, `timeout`, `signal`, `retry`, `compress` and the other options of `fetch` (`init`).
- The result also has `status` and `headers`, and a failure has `reason` and `data`.
- Go actions have the same in `c.HTTP`: `c.HTTP.Post[Report]("/report", tsugo.Request{Body: in})`, for actions of the app and for other servers. The type says how to read the answer: a struct, `string`, `[]byte`, `*http.Response` or `tsugo.SSE`.
- A Go action can give a `*http.Response`: a stream, SSE, a file, or its own status and headers.
- A server keeps an SSE open. Another answer can wait 60 seconds without data, and not 10.
- `fullUrl` in the context: the public address of the request, with its path and its query. A Go action can ask for it too.

## 0.6.0 (2026-12-23)

### Added

- `.server.tsx`, an optional suffix for a view that is only for the server. `index.server.tsx` is the same page as `index.tsx`. It also works for `_layout`, `_404` and `_offline`.
- A live page: `app/views/counter.web.tsx` is `/counter`, and all of it works in the browser. `'use client'` at the top of a page does the same. Its layout stays on the server.
- The children of an island can be JSX of the server. The island can show, hide or move them, and they can contain other islands and `async` components.
- In other folders, `.web.tsx` is a second name for `.client.tsx`.
- The `title`, `meta` and `link` tags of an island go in `<head>`.
- `dev` and `build` stop when the code of a `.server.tsx` file goes to the browser.

### Breaking changes

- `app/views/report.web.tsx` was a page at `/report.web`, and `report.server.tsx` at `/report.server`. Now they are the page `/report`.

## 0.5.0 (2026-12-23)

### Breaking changes

- **The method of an action is in `config/routes.ts`.** An action without a line is `GET`, at the address of its folder. Before, it was `POST`.
- **One file is one action, with a default function.** `export function GET` in TypeScript and `GetReport` in Go stop the build.
- **`schema` is one schema.** An object with one schema for each method is not accepted.
- **`call('/orders')` is `GET`.** Before, it was `POST`. The other methods are in the name: `call('POST /orders')`.
- **The origin is in the line of the action:** `post('/subscribe', 'subscribe', { origin: 'any' })`. It replaces `export const origin = 'any'` and `//tsugo:origin any`.
- **Browser code in a server file stops `dev` and `build`.** Examples are `useState`, `useEffect` and `onClick` with a function, in a file that is not `.client.tsx`. Before, that code never ran, and there was no message.
- `query` is a value of the context, so it cannot be the name of a dep.

The steps to update an app are at https://tsugo.dev/docs/reference/changes.

### Added

- `config/routes.ts` with `get`, `post`, `put`, `patch` and `del`, for TypeScript and Go.
- `resources`, `resource`, `namespace` and `scope`, for many routes in one line.
- `constraints`: a parameter with a different format is a 404, and no hook or action runs.
- `redirect`, with a 301 that keeps the query.
- `*path`, for the rest of an address.
- `subdomain('admin')`: `admin.example.com` shows `app/views/admin` and `app/actions/admin`. In `dev` it is `admin.localhost`.
- `useLocation`, `useParams` and `useSearchParams` for islands, from `@tsugo/core/location`.
- `query` in the context of `load`, hooks and actions.
- `tsugo dev` makes `go.mod` and `go.sum`, or adds tsugo to the `go.mod` of the app.
- `tsugo dev` shows a hint when an action reads data that is in `input`, when it does not read the data that it received, and when it needs a line in `config/routes.ts`.
- The build shows a correct example when an action reads the data of the browser from the wrong place.

### Security

- A page of another site cannot call, or link to, an action without a line in `config/routes.ts`.

## 0.4.1 (2026-12-23)

### Added

- `tsugo new my-app` makes an app, with pnpm, npm, Yarn or Bun. The options are `--server`, `--go`, `--tailwind`, `--docs` and `--skip-install`.
- `@tsugo/core` brings the types of Bun, so an app does not install `@types/bun`.

### Fixed

- `/docs/` goes to `/docs`. Before, an address with a slash at the end was a 404.
- `tsugo build` can run while `tsugo dev` works in the same folder.

## 0.4.0 (2026-12-23)

### Breaking changes

- The Go module is `go.tsugo.dev/sdk`. Before, it was `tsugo.clowk.dev/go`. The name of the package is still `tsugo`.

The version 0.3.3 has the same code.

## 0.3.2 (2026-12-22)

The first version on npm.

- Static sites and apps with a server, from the same folders.
- Pages and layouts with React, `load`, and islands in `.client.tsx` files.
- Actions in TypeScript and Go, hooks, encrypted sessions, deps and a console.
- One executable for the server, in a small Docker image.
- Content in Markdown and MDX.
- Installed apps (PWA), from one icon.
- Hot reload that keeps the state of the islands.
- The plugins `@tsugo/docs`, `@tsugo/tailwind` and `@tsugo/postcss`.
