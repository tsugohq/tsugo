# tsugo

A web framework where a file is a route. It makes static sites, and apps with a server.

```sh
pnpm dlx @tsugo/cli new my-app
```

`npx`, `yarn dlx` and `bunx` work too. The first page is `app/views/index.tsx`:

```tsx
export default function HomePage() {
  return <h1>Hello</h1>
}
```

You need [Bun](https://bun.sh) 1.4.5 or later. The documentation is at https://tsugo.dev/docs.

This is an early version. The names can change before 1.0.
