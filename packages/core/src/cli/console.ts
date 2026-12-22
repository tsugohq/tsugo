import repl from 'node:repl'

import { prepare } from '@tsugo/core/build/prepare'
import { readSettings } from '@tsugo/core/config/load'
import { type Running, startDeps } from '@tsugo/core/runtime/deps'

/** A prompt with the settings and the deps of the app. ".reload" reads the changed files. */
export async function runConsole(root: string) {
  let running = await open(root)

  const names = () => ['settings', ...Object.keys(running.values)].join(', ')

  console.log(`You have: ${names()}\n.reload reads the app again, and .exit stops.`)

  const server = repl.start({ prompt: 'tsugo> ' })

  const setValues = () => Object.assign(server.context, { settings: running.settings }, running.values)

  setValues()

  server.defineCommand('reload', {
    help: 'Read the app again',

    async action() {
      try {
        const next = await open(root)

        await running.stop()

        running = next

        setValues()

        console.log(`You have: ${names()}`)
      } catch (error) {
        console.error(`✗ ${error instanceof Error ? error.message : error}`)
      }

      this.displayPrompt()
    },
  })

  server.on('exit', async () => {
    await running.stop()

    process.exit(0)
  })
}

async function open(root: string): Promise<Running & { settings: Record<string, string> }> {
  const { config, routes } = await prepare(root)
  const settings = readSettings(config, process.env)

  return { ...(await startDeps(routes.deps, settings)), settings }
}
