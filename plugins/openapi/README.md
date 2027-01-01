# @tsugo/plugins/openapi

The reference of an API in the documentation of a [tsugo](https://www.npmjs.com/package/@tsugo/core) site, from an `openapi.yml`. The pages are a part of [`@tsugo/plugins/docs`](https://github.com/tsugohq/tsugo/tree/main/plugins/docs): the same menu, search, theme and `.md` files.

The pages only show the API. With [a sandbox](#try-it), a reader can also send a request.

## Start

```sh
pnpm add @tsugo/plugins
```

```ts
// tsugo.config.ts
import { defineConfig } from '@tsugo/core'
import { docs } from '@tsugo/plugins/docs'
import { openapi } from '@tsugo/plugins/openapi'

export default defineConfig({
  name: 'Shop',
  url: 'https://shop.example.com',
  plugins: [docs(), openapi({ file: 'openapi.yml', path: '/docs/api' })],
})
```

The first page has the servers and all the operations. Each tag is a folder of the menu, and each operation is a page, with its parameters, its body, its responses, and an example in cURL, and in [the languages](#languages) that you add. In `tsugo dev`, a change in the file changes the pages.

## Options

| Option | Default | Use |
|---|---|---|
| `file` | `'openapi.yml'` | The file, in YAML or JSON, from the folder of the app. |
| `routes` | `[]` | The actions of the app that go in the pages: `'/api/*'`, or a list. See [From your actions](#from-your-actions). |
| `path` | `'/docs/api'` | The address of the first page. It is inside the address of `docs()`. |
| `page` | `{}` | The values at the top of the first page, as in a file of `content/`: `title`, `icon`, `order`, `section`, `badge`. |
| `languages` | `[]` | The languages of the examples, after cURL. |
| `sandbox` | none | The address of a server for tests. Each operation then has [a button that sends a request](#try-it) to it. |

## From your actions

In an app with a server, the code already says what each action receives and returns. `routes` puts the actions of these addresses in the pages, in TypeScript and Go:

```ts
openapi({ routes: '/api/*' })
```

`'/api/*'` is all below `/api`, and `'/api/orders'` is only that address. Without `routes`, no action is in the pages.

| From the code | Where |
|---|---|
| The address, the method and the parameters | `config/routes.ts` |
| What it receives | `schema`, with its limits and its `.describe()`. In Go, the type of the input |
| What it returns | The type of the function. A function that returns nothing is a 204, and one that makes its own `Response` has no type |

The `openapi.yml` then has only what the code does not say. The app can be without the file.

```yaml
paths:
  /api/orders:
    post:
      summary: Make an order
      description: The person gets a receipt by email.
      responses:
        201:
          description: The order.
        409:
          description: The order is there already.
```

- The file wins in all that it has. The type of the answer goes to the first 2xx status that you write, here 201.
- An address below `routes` that the app does not have stops the build. Other addresses are added as they are.
- `x-internal: true` leaves out an action.
- The first part of the address after `/api` is the group in the menu. `tags` in the operation gives another one.
- The server of the examples is `url` of the app. If it comes from the environment, write `servers` in the file.

It reads the types with TypeScript 7, and the limits of a `schema` from a library with [Standard JSON Schema](https://standardschema.dev/json-schema), such as Zod 4. With another library, the pages have only the types.

## Languages

tsugo writes the examples, with the values of the file. cURL is always there, and `languages` adds others, in your order:

```ts
openapi({ languages: ['javascript', 'ruby', 'go'] })
```

The names are `javascript`, `python`, `go`, `ruby`, `rust` and `php`. The examples use `fetch` in JavaScript, `requests` in Python, `reqwest` in Rust, and what comes with the language in the others. A body that is not JSON, such as a file, has only cURL.

For your own SDK or another language, write the example in the operation:

```yaml
x-codeSamples:
  - lang: ruby
    label: Our SDK
    source: |
      Shop::Order.create(total: 49.9)
```

It comes after the others. If its name is the one of another example, such as `Ruby`, it replaces that one.

## Try it

With `sandbox`, each operation has the button "Try it". It opens a form with the values of the operation, sends a real request from the browser of the reader, and shows the answer:

```ts
openapi({ sandbox: 'https://api.sandbox.example.com/v1' })
```

All the requests go to this address, and never to the `servers` of the file. Without `sandbox`, no page sends a request.

- **The token** that the reader writes stays in the tab until it closes, and goes only to the sandbox. The code next to the form never has it. Give the sandbox its own tokens, and refuse there those of production.
- **CORS:** the API must accept the address of your documentation, or the browser stops the request. It needs `Access-Control-Allow-Origin` with that address, and `Access-Control-Allow-Headers` with `Authorization`, `Content-Type` and your own headers. It must also answer `OPTIONS` without a token.
- **`csp`:** the plugin adds the address of the sandbox to `connect`, so you write nothing.
- The form starts with each `example` and `default` of the file. An optional field without one is not in the body.
- It sends JSON, forms, files and text, and a file in the answer has a button to save it.
- An operation that needs a cookie or a certificate has no button, because the script of a page cannot send them.

## Many files

Each `openapi()` has its own file and its own address:

```ts
plugins: [
  docs(),
  openapi({ file: 'api/production.yml', path: '/docs/api' }),
  openapi({ file: 'api/staging.yml', path: '/docs/staging', page: { title: 'Staging' } }),
  openapi({ file: 'api/dev.yml', path: '/docs/dev', page: { title: 'Dev' } }),
]
```

In an app with a server, a hook protects one of them: `app/hooks/docs/staging.ts`. Then the search and the files for language models do not have its pages.

## Your own text

A file of `content/` with the same address replaces a page: `content/docs/api/index.mdx` is your own first page, and the menu keeps the operations. The descriptions in the OpenAPI file are Markdown.

## What it reads

- OpenAPI 3.0 and 3.1. A Swagger 2 file stops the build.
- A `$ref` to the same file. If the API is in many files, join them first: `npx @redocly/cli bundle`.
- `x-internal: true` leaves out an operation or an address, `x-displayName` is the title of a tag, and `x-codeSamples` has [your own examples](#languages).
- An operation is only in the folder of its first tag. The list of fields has at most four levels. `webhooks` and `callbacks` are not on the pages.
