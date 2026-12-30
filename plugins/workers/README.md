# @tsugo/plugins/workers

Workers in a [tsugo](https://www.npmjs.com/package/@tsugo/core) app with a server, for RabbitMQ, Kafka, Redis, BullMQ or your own server of messages. This plugin runs the files of `app/workers`, and knows no server. The library is in your app, in the version that you like.

For [Anway](https://anway.clowk.in), use [`@tsugo/plugins/anway`](https://github.com/tsugohq/tsugo/tree/main/plugins/anway), which also has topics and cron. An app has one of the two, because both use `app/workers`.

| File | Use |
|---|---|
| `config/workers.ts` | Receives the messages, with your library, and calls `run`. |
| `app/workers/` | What runs. One file is one name. |

## Start

```sh
pnpm add @tsugo/plugins
```

```ts
// tsugo.config.ts
import { defineConfig, env } from '@tsugo/core'
import { workers } from '@tsugo/plugins/workers'

export default defineConfig({
  name: 'Shop',
  url: 'https://shop.example.com',
  output: 'server',
  settings: { rabbitUrl: env('RABBIT_URL') },
  plugins: [workers()],
})
```

This example uses `rabbitmq-client`, in a dep of the app:

```ts
// app/deps/rabbit.ts
import { dep } from '@tsugo/core'
import { Connection } from 'rabbitmq-client'

export default dep({
  start: ({ settings }) => new Connection(settings.rabbitUrl),
  stop: rabbit => rabbit.close(),
})
```

## Receive

Each function of `config/workers.ts` is one worker. It starts to receive, calls `run` for each message, and returns how to stop:

```ts
// config/workers.ts
import type { Initializer } from '@tsugo/core'
import type { Workers } from '@tsugo/plugins/workers'

export default ({ rabbit }: Initializer): Workers => ({
  mailers(run) {
    const consumer = rabbit.createConsumer(
      { queue: 'mailers', concurrency: 20 },
      message => run(message.routingKey, { data: message.body, attempt: message.headers?.['x-delivery-count'] }),
    )

    consumer.on('error', error => console.error(error))

    return { stop: () => consumer.close() }
  },
})
```

`run` has two values:

1. **The name.** `email.welcome` runs `app/workers/email/welcome.ts`.
2. **What the function receives**, by name, as with a dep or a hook. The names are yours: `data`, `job`, `signal`. A name that the app already has, such as a dep, is an error. Only a value with the name `http` replaces the one of tsugo.

The function says in `Worker` what it needs:

```ts
// app/workers/email/welcome.ts
import type { Worker } from '@tsugo/plugins/workers'

type Welcome = { userId: string }

export default async function perform({ data, mailer }: Worker<{ data: Welcome }>) {
  await mailer.send(data.userId, 'Welcome')
}
```

- `run` gives what the function returns. If the function fails, the error goes to the log and to `config/errors.ts`, and `run` rejects. Your library then decides if the message comes again.
- A name without a file is an error too, so the message is not lost in silence.
- TypeScript cannot compare the message with `Worker`, because another program can send it. Check the data of a program that is not yours with a schema.
- Most servers can deliver a message more than one time, so the work must give the same result the second time.

A library that gives a loop also returns `done`, the promise of the loop. If it fails, the program stops, and Docker starts it again:

```ts
return { done, stop: () => stream.close() }
```

## Call an action

A worker also receives `http`, the same as in an action. It calls an action of the app, in TypeScript or in Go, for example for a Go library. It needs no port, so it works with `./server workers` too:

```ts
export default async function perform({ data, http }: Worker<{ data: Order }>) {
  const sealed = await http.post('/seal', { body: { id: data.id } })

  if (!sealed.ok) throw new Error(`seal: ${sealed.status}`)
}
```

- **Always look at `ok`.** `http` does not throw when the action fails. Without this line, the message ends as if the work were done, and nothing tries again.
- The call has no person and no session, and the hooks of the address run. A hook that asks for a sign-in refuses it, so give the action an address without that hook.
- An action has an address, so other programs can call it. If only the app must call it, say it in `config/routes.ts`. For all the others, the answer is then 404:

```ts
post('/seal', 'seal', { origin: 'app' })
```

## Run

`tsugo dev` runs the pages and all the workers. The program of `tsugo build` needs a command:

| Command | What runs |
|---|---|
| `./server` | The pages |
| `./server workers` | All the workers, without a port |
| `./server workers mailers` | One worker |
| `./server all` | The pages and all the workers, for a small app |

At a stop, tsugo calls the `stop` of each worker, and closes the deps after that. Docker waits only 10 seconds, so use `docker stop -t 40`.

## Test

`perform` is a function, so a test calls it with its own parts, without a server:

```ts
await perform({ data: { userId: 'ana' }, mailer } as Worker<{ data: Welcome }>)
```

`await tsugo()` from `@tsugo/core/testing` does not run the workers. For a worker that calls an action, its `app.internal` is the `http` to give: `perform({ …, http: app.internal })`.
