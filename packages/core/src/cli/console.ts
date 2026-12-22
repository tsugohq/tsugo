import repl from 'node:repl'

import { prepare } from '@tsugo/core/build/prepare'
import { readSettings } from '@tsugo/core/config/load'
import { type Running, startDeps } from '@tsugo/core/runtime/deps'

type Streams = { input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream }

/** A prompt with the settings and the deps of the app. ".reload" reads the changed files. It ends with ".exit". */
export async function runConsole(root: string, streams: Streams = {}): Promise<void> {
  let running = await open(root)

  const write = (text: string) => (streams.output ?? process.stdout).write(`${text}\n`)
  const names = () => `You have: ${['settings', ...Object.keys(running.values)].join(', ')}`

  write(`${names()}\n.reload reads the app again, and .exit stops.`)

  const server = repl.start({ prompt: 'tsugo> ', ...streams })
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
        write(names())
      } catch (error) {
        write(`✗ ${error instanceof Error ? error.message : error}`)
      }

      this.displayPrompt()
    },
  })

  await new Promise(resolve => server.once('exit', resolve))
  await running.stop()
}

async function open(root: string): Promise<Running & { settings: Record<string, string> }> {
  const { config, routes } = await prepare(root)
  const settings = readSettings(config, process.env)

  return { ...(await startDeps(routes.deps, settings)), settings }
}
