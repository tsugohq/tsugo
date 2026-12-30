import { afterAll, expect, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'

import { makeApp, readExamples, removeApps, writeFiles } from '@test/app'

afterAll(removeApps)

const MAILER = `
  import { dep } from '@tsugo/core'

  export default dep({ start: () => ({ send: async (to: string, text: string) => void [to, text] }) })`

test('the examples of the README compile, and a value that the worker does not have stops the build', async () => {
  const examples = await readExamples()

  expect(Object.keys(examples)).toEqual(['tsugo.config.ts', 'app/deps/rabbit.ts', 'config/workers.ts', 'app/workers/email/welcome.ts'])

  const root = await makeApp({ ...examples, 'app/deps/mailer.ts': MAILER })

  await prepare(root)
  await checkTypes(root)

  await writeFiles(root, { 'app/workers/email/welcome.ts': "import type { Worker } from '@tsugo/plugins/workers'\n\nexport default ({ job }: Worker<{ data: string }>) => job" })
  await expect(checkTypes(root)).rejects.toThrow('app/workers/email/welcome.ts')
})

const CONFIG = `
  import { defineConfig } from '@tsugo/core'
  import { workers } from '@tsugo/plugins/workers'

  export default defineConfig({ name: 'Shop', url: 'http://localhost', output: 'server', plugins: [workers()] })`

test('dev shows a mistake in the config, and runs the workers after the correction', async () => {
  const all = globalThis as unknown as { seen?: string[] }

  all.seen = []

  const root = await makeApp({
    'tsugo.config.ts': CONFIG,
    'config/workers.ts': 'export default {}',
    'app/workers/email/welcome.ts': "import type { Worker } from '@tsugo/plugins/workers'\n\nexport default ({ data }: Worker<{ data: string }>) => void (globalThis as unknown as { seen: string[] }).seen.push(data)",
  })

  const dev = await createDev(root, () => {})
  const get = async () => (await dev.fetch(new Request('http://localhost/'))).text()

  expect(await get()).toContain('app/workers did not start: config/workers.ts must give at least one worker')

  await writeFiles(root, { 'config/workers.ts': `
    import type { Workers } from '@tsugo/plugins/workers'

    export default { main: async run => {
      await run('email.welcome', { data: 'ana' })

      return { stop: () => {} }
    } } satisfies Workers` })

  for (let i = 0; i < 300 && !(await get()).includes('home'); i++) await Bun.sleep(20)

  expect(await get()).toContain('home')
  expect(all.seen).toEqual(['ana'])

  await dev.close()

  delete all.seen
})
