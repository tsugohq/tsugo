import { join } from 'node:path'

import type { Message } from '@tsugo/core/testing/app/process'

export type Running = { address: string; site: string; key: string }

const SCRIPT = join(import.meta.dir, 'process.ts')

/** Starts the app when the first test asks for it, and only one time for all the test files. */
export function createStarter(root: string) {
  let app: { ready: Promise<Message>; stop: () => Promise<void> } | undefined

  function start() {
    const { promise: ready, resolve } = Promise.withResolvers<Message>()

    const child = Bun.spawn([process.execPath, SCRIPT], {
      cwd: root,
      env: process.env,
      stdio: ['ignore', 'inherit', 'inherit'],
      ipc: message => resolve(message as Message),
    })

    void child.exited.then(code => resolve({ error: `The process of the app stopped with the code ${code}` }))

    const stop = async () => {
      child.kill('SIGTERM')

      await child.exited
    }

    return { ready, stop }
  }

  /** The next test that asks gets a new app, with the new code. */
  const stop = async () => {
    const old = app

    app = undefined

    await old?.stop()
  }

  // Each test file has its own process, so it asks over HTTP. No other program knows the path.
  const path = `/${crypto.randomUUID()}`

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 0,

    async fetch(request) {
      if (new URL(request.url).pathname !== path) return new Response(null, { status: 404 })

      app ??= start()

      return Response.json(await app.ready)
    },
  })

  const close = async () => {
    await stop()
    await server.stop(true)
  }

  return { address: server.url.origin + path, stop, close }
}
