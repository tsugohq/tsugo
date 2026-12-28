# tsugo

The short name of [@tsugo/cli](https://www.npmjs.com/package/@tsugo/cli), the command of the web framework
[tsugo](https://tsugo.dev). It makes a new app:

```sh
npx tsugo new my-app
```

`pnpm dlx`, `yarn dlx` and `bunx` work too. You need [Bun](https://bun.sh) 1.4.5 or later.

This package has no code of its own. An app does not install it: it has `@tsugo/cli`, and there `npx tsugo dev` already
works.
