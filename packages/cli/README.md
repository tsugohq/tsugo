# @tsugo/cli

The command of [tsugo](https://www.npmjs.com/package/@tsugo/core). It makes a new app:

```sh
npm i -g @tsugo/cli
tsugo new my-app
```

Without a global command, use `npx @tsugo/cli new my-app`. The app has a server, with TypeScript and Go. For a site with no server, use `--static`. The other options are `--tailwind`, `--docs` and `--skip-install`.

| Command | What it does |
|---|---|
| `tsugo new` | Makes an app |
| `tsugo dev` | Runs the app, with reload |
| `tsugo build` | Makes the files of a static site, or one executable |
| `tsugo start` | Runs what the build made |
| `tsugo console` | Opens a prompt with the deps of the app |
| `tsugo routes` | Shows the pages and the actions |

An app installs `@tsugo/cli` at the same version as `@tsugo/core`. You need [Bun](https://bun.sh) 1.4.5 or later.
