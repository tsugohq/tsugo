# my-app

Made with [tsugo](https://tsugo.dev). A file in `app/views` is a page: `app/views/index.tsx` is `/`. A file in `app/actions` is a function that the browser calls, in TypeScript or in Go.

| Command | Use |
|---|---|
| `RUN_DEV` | Work on it, at http://localhost:3000 |
| `RUN_BUILD` | Make `out/` |
| `RUN_START` | Run what the build made. It needs the values of `.env.example` |
| `RUN_TEST` | Run the tests in `test/`, with [Vitest](https://vitest.dev) |
| `docker compose up --build` | Run the production image. First, copy `.env.example` to `.env`, and write the secret |

You need [Bun](https://bun.sh) 1.4.5 or later, and [Go](https://go.dev/dl) 1.27 or later. The documentation is at https://tsugo.dev/docs.
