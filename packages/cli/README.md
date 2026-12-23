# @tsugo/cli

The command of [tsugo](https://www.npmjs.com/package/@tsugo/core). Install it next to the framework, with
the same version:

```sh
pnpm add @tsugo/core react react-dom
pnpm add -D @tsugo/cli
```

| Command | What it does |
|---|---|
| `tsugo dev` | Runs the app, with reload |
| `tsugo build` | Makes the files of a static site, or one executable |
| `tsugo start` | Runs what the build made |
| `tsugo console` | Opens a prompt with the deps of the app |
| `tsugo routes` | Shows the pages and the actions |

You need [Bun](https://bun.sh) 1.4.5 or later.
