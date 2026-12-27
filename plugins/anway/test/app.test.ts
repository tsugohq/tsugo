import { afterAll, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import Anway from '@anway/client'

import { createDev, type DevEvent } from '@tsugo/core/adapters/dev'
import { openServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'

import { makeApp, removeApps, SECRET, writeFiles } from '@test/app'

afterAll(removeApps)

/** The program of the Anway server. CI does not have it: ANWAY_SERVER=/path/to/anway pnpm test. */
const program = process.env.ANWAY_SERVER

test('the example compiles, and a job with other arguments stops the build', async () => {
  const root = await makeApp()

  await prepare(root)
  await checkTypes(root)

  await writeFiles(root, { 'app/jobs/welcome.ts': `
    import Anway from '@anway/client'

    export const welcome = (userId: number): Anway.Job<[number]> => new Anway.Job('email.welcome', [userId])
    export const report = (month: number): Anway.Job<[number]> => new Anway.Job('report', [month])` })

  await expect(checkTypes(root)).rejects.toThrow('app/workers/email/welcome.ts')
})

test('dev shows a mistake in the config, and does not need a server for the pages', async () => {
  const root = await makeApp({ 'config/anway.ts': 'export default {}' })
  const events: DevEvent[] = []
  const dev = await createDev(root, event => events.push(event))
  const get = async () => (await dev.fetch(new Request('http://localhost/'))).text()

  expect(await get()).toContain('app/workers did not start: config/anway.ts must give the &quot;client&quot;')

  process.env.ANWAY_URL = 'tcp://127.0.0.1:1'

  await writeFiles(root, { 'config/anway.ts': `import Anway from '@anway/client'\nexport default ({ anway }: { anway: Anway.Client }) => ({ client: anway, workers: { main: new Anway.Worker() } })`, 'app/workers/billing/sweep.ts': 'export default () => {}' })

  for (let i = 0; i < 300 && !(await get()).includes('home'); i++) await Bun.sleep(20)

  expect(await get()).toContain('home')

  await dev.close()

  delete process.env.ANWAY_URL
})

test.if(Boolean(program))('with a real server: a push, a bulk, a topic and a cron, on two workers', async () => {
  const data = mkdtempSync(join(tmpdir(), 'tsugo-anway-'))
  const child = Bun.spawn([program!, '-bind', '127.0.0.1:17419', '-web', '127.0.0.1:17420', '-data-dir', data, '-conf-dir', data], { stdout: 'ignore', stderr: 'ignore', env: { ANWAY_API_TOKEN: 't' } })
  const log = spyOn(console, 'error').mockImplementation(() => {})

  process.env.ANWAY_URL = 'tcp://127.0.0.1:17419'

  const { manifest, assets, config, entry } = await prepare(await makeApp())
  const input = { modules: (await import(entry)).modules, manifest, assets, config: JSON.parse(JSON.stringify(config)) }
  const { url, tasks, close } = await openServer(input, '/nothing', { PORT: '0', HOST: 'localhost', SESSION_SECRET: SECRET }, { hasPages: true, folders: ['workers'] })
  const { sent } = globalThis as unknown as { sent: string[] }

  const until = async (isTrue: () => boolean) => {
    for (let i = 0; i < 250 && !isTrue(); i++) await Bun.sleep(20)

    expect(isTrue()).toBe(true)
  }

  const schedules = async () => ((await (await fetch('http://127.0.0.1:17420/api/v1/schedules', { headers: { authorization: 'Bearer t' } })).json()) as { cron: Array<{ jobtype: string }> }).cron

  await Bun.sleep(500)

  expect(await (await fetch(new URL('/signup', url))).json()).toEqual({ event: 'o1', jobs: 1, duplicate: false })

  await until(() => sent.length === 5)

  expect(sent.toSorted()).toEqual(['report 12.0 false', 'stock o1', 'welcome ANA', 'welcome BIA', 'welcome EVA'])
  expect(await schedules()).toMatchObject([{ jobtype: 'billing.sweep', queue: 'billing', tag: 'shop' }])

  const client = new Anway.Client()

  await client.push(new Anway.Job('email.welcome', ['nobody'], { queue: 'mailers', retry: 0 }))
  await until(() => log.mock.calls.length > 0)

  expect(String(log.mock.calls[0]![1])).toContain('There is no such person')

  await client.close()
  await close()
  await tasks.done

  child.kill()

  await child.exited

  log.mockRestore()
  rmSync(data, { recursive: true, force: true })

  delete process.env.ANWAY_URL
})
