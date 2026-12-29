# @tsugo/openapi

The reference of an API in the documentation of a [tsugo](https://www.npmjs.com/package/@tsugo/core) site, from an `openapi.yml`. The pages are a part of [`@tsugo/docs`](https://www.npmjs.com/package/@tsugo/docs): the same menu, search, theme and `.md` files.

It only shows the API. No page sends a request.

## Start

```sh
pnpm add @tsugo/docs @tsugo/openapi
```

```ts
// tsugo.config.ts
import { defineConfig } from '@tsugo/core'
import { docs } from '@tsugo/docs'
import { openapi } from '@tsugo/openapi'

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
| `path` | `'/docs/api'` | The address of the first page. It is inside the address of `docs()`. |
| `page` | `{}` | The values at the top of the first page, as in a file of `content/`: `title`, `icon`, `order`, `section`, `badge`. |
| `languages` | `[]` | The languages of the examples, after cURL. |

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
