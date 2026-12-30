# @tsugo/plugins/anway

[Anway](https://anway.clowk.in/docs/nodejs/) workers in a [tsugo](https://www.npmjs.com/package/@tsugo/core) app with a server. The app uses `@anway/client` as its documentation shows it, and this package runs the files of `app/workers`.

| File | Use |
|---|---|
| `app/deps/anway.ts` | The connection. All the app can push and publish. |
| `app/jobs/` | What the app sends: normal functions that make an `Anway.Job`. |
| `app/workers/` | What the app receives. One file is one event. |
| `config/anway.ts` | The workers, with their queues. |

## Start

```sh
pnpm add @tsugo/plugins @anway/client
```

You need an Anway server 0.6 or later, with its address in `ANWAY_URL`.

```ts
// tsugo.config.ts
import { anway } from '@tsugo/plugins/anway'
import { defineConfig } from '@tsugo/core'

export default defineConfig({
  name: 'Shop',
  url: 'https://shop.example.com',
  output: 'server',
  plugins: [anway()],
})
```

```ts
// app/deps/anway.ts
import Anway from '@anway/client'
import { dep } from '@tsugo/core'

export default dep({
  start: () => new Anway.Client(),
  stop: anway => anway.close(),
})
```

## Send a job

A job is a function that makes an `Anway.Job`. Its event, arguments, queue and retries are in one place.

```ts
// app/jobs/welcome.ts
import Anway from '@anway/client'

export const welcome = (userId: string): Anway.Job<[string]> =>
  new Anway.Job('email.welcome', [userId], { queue: 'mailers', retry: 5 })
```

The function does not know how the job goes out, so it works with each method of the client:

```ts
// app/actions/signup.ts
import type { Action } from '@tsugo/core'
import { z } from 'zod'

import { welcome } from '@/jobs/welcome'

export const schema = z.object({ id: z.string() })

export default async function signup({ input, anway }: Action<typeof schema>) {
  const tomorrow = new Date(Date.now() + 86_400_000)

  await anway.push(welcome(input.id))
  await anway.push(welcome(input.id).runAt(tomorrow))
  await anway.pushBulk(['ana', 'bia'].map(id => welcome(id)))
  await anway.publish('user.created', [{ id: input.id }], { id: input.id })
}
```

## Receive a job

The path of the file is the event: `app/workers/email/welcome.ts` gets `email.welcome`. The function gets the job, a signal, the settings, the deps by name, and `http` for the actions of the app.

```ts
// app/workers/email/welcome.ts
import type { Worker } from '@tsugo/plugins/anway'

import type { welcome } from '@/jobs/welcome'

export default async function perform({ job, mailer }: Worker<typeof welcome>) {
  const [userId] = job.args

  await mailer.send(userId, 'Welcome')
}
```

With `Worker<typeof welcome>`, the build stops if the job and the worker do not agree on the arguments. If an error leaves the function, it goes to the log, and Anway tries the job again. Anway can deliver a job more than one time, so the work must give the same result the second time.

A topic and a cron are in `options`:

```ts
// app/workers/stock/reserve.ts
import type { Options, Worker } from '@tsugo/plugins/anway'

export const options: Options = { queue: 'stock', topics: ['user.created'], retry: 10 }

export default async function perform({ job, signal }: Worker<[{ id: string }]>) {
  await fetch(`https://stock.example.com/${job.args[0].id}`, { method: 'POST', signal })
}
```

```ts
// app/workers/billing/sweep.ts
import type { Options, Worker } from '@tsugo/plugins/anway'

export const options: Options = { queue: 'billing', cron: '15 3 * * *' }

export default async function perform({ mailer }: Worker) {
  await mailer.send('owner', 'The bills are ready')
}
```

| Option | Use |
|---|---|
| `topics`, `cron` | What starts the function, without a push. A cron is in UTC. |
| `queue`, `retry`, `reserveFor` | For the jobs of `topics` and `cron`. A job that the app pushes has its own. |
| `event` | Another name for the event. |

## Call an action

A worker also receives `http`, the same as in an action. It calls an action of the app, in TypeScript or in Go, for example for a Go library. It needs no port, so it works with `./server workers` too:

```ts
export default async function perform({ job, http, signal }: Worker<typeof seal>) {
  const sealed = await http.post('/seal', { body: { id: job.args[0] }, signal })

  if (!sealed.ok) throw new Error(`seal: ${sealed.status}`)
}
```

- **Always look at `ok`.** `http` does not throw when the action fails. Without this line, the job ends as if the work were done, and nothing tries again.
- The call has no person and no session, and the hooks of the address run. A hook that asks for a sign-in refuses it, so give the action an address without that hook.
- An action has an address, so other programs can call it. If only the app must call it, say it in `config/routes.ts`. For all the others, the answer is then 404:

```ts
post('/seal', 'seal', { origin: 'app' })
```

## The workers

```ts
// config/anway.ts
import Anway from '@anway/client'
import type { Initializer } from '@tsugo/core'

export default ({ anway }: Initializer) => ({
  client: anway,
  tag: 'shop',

  workers: {
    fast: new Anway.Worker({ tag: 'shop', hostname: 'fast', queues: ['mailers', 'stock', 'billing'], concurrency: 20 }),
    heavy: new Anway.Worker({ tag: 'shop', hostname: 'heavy', queues: ['reports'], concurrency: 2 }),
  },
})
```

- The queue decides which worker runs a job. A queue that no worker has keeps its jobs, and nothing gives an error, so look at the Anway console after you add one.
- All the [options of `Anway.Worker`](https://anway.clowk.in/docs/nodejs/workers/) work, and also `worker.use()`. Do not call `on` or `run`: tsugo does it.
- Anway saves the autoscale of a worker by its `hostname` and `tag`, so give each worker its own `hostname`.
- tsugo sends the cron of all the files in one message, for the `tag`. An entry that you remove from the code goes away. No other program can send a cron with the same `tag`.
- A topic that you remove from the code stays on the server. Remove it one time, for example in `tsugo console`: `await anway.unsubscribe({ topic, queue, event })`.

## Run

`tsugo dev` runs the pages and all the workers. The program of `tsugo build` needs a command:

| Command | What runs |
|---|---|
| `./server` | The pages |
| `./server workers` | All the workers, without a port |
| `./server workers heavy` | One worker |
| `./server all` | The pages and all the workers, for a small app |

- The workers of one program share one thread. A job with much computing stops the others, and with `all` also the pages. Put it in a program of its own.
- At a stop, a job has 25 seconds to finish, and then its `signal` aborts. Docker waits only 10 seconds, so use `docker stop -t 40`.
- With [`@tsugo/plugins/turbo`](https://github.com/tsugohq/tsugo/tree/main/plugins/turbo), a worker can call `Turbo.broadcast`. If it is not in the program that has the pages, the app needs a `config/turbo.ts` with Redis or ndb.

## Test

`perform` is a function, so a test calls it with its own parts, without a server:

```ts
await perform({ job: welcome('ana'), mailer, signal: new AbortController().signal } as Worker<typeof welcome>)
```

`await tsugo()` from `@tsugo/core/testing` does not run the workers. For a worker that calls an action, its `app.internal` is the `http` to give: `perform({ …, http: app.internal })`.
