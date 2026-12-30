import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const folder = join(import.meta.dir, '.tmp')

export const removeApps = () => rmSync(folder, { recursive: true, force: true })

export type Files = Record<string, string>

export const SECRET = 'a-secret-of-32-characters-or-more!'

/** The app of the README: a job, a topic, a cron, and two workers. */
export const FILES: Files = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, noUncheckedIndexedAccess: true, module: 'esnext', moduleResolution: 'bundler', target: 'esnext', lib: ['esnext', 'dom'], jsx: 'react-jsx', skipLibCheck: true, allowImportingTsExtensions: true, noEmit: true, types: ['bun'], paths: { '@/*': ['./app/*'] } } }),

  'tsugo.config.ts': `
    import { defineConfig } from '@tsugo/core'
    import { anway } from '@tsugo/plugins/anway'

    export default defineConfig({ name: 'Shop', url: 'http://localhost', output: 'server', plugins: [anway()] })`,

  'config/anway.ts': `
    import Anway from '@anway/client'
    import type { Initializer } from '@tsugo/core'

    export default ({ anway }: Initializer) => ({
      client: anway,
      tag: 'shop',

      workers: {
        fast: new Anway.Worker({ tag: 'shop', hostname: 'fast', queues: ['mailers', 'stock', 'billing'], concurrency: 10 }),
        heavy: new Anway.Worker({ tag: 'shop', hostname: 'heavy', queues: ['reports'], concurrency: 2 }),
      },
    })`,

  'app/deps/anway.ts': `
    import Anway from '@anway/client'
    import { dep } from '@tsugo/core'

    export default dep({ start: () => new Anway.Client(), stop: anway => anway.close() })`,

  'app/deps/mailer.ts': `
    import { dep } from '@tsugo/core'

    const all = globalThis as unknown as { sent?: string[] }

    export default dep({ start: () => ({ sent: (all.sent ??= []) }) })`,

  'app/jobs/welcome.ts': `
    import Anway from '@anway/client'

    export const welcome = (userId: string): Anway.Job<[string]> =>
      new Anway.Job('email.welcome', [userId], { queue: 'mailers', retry: 5 })

    export const report = (month: number): Anway.Job<[number]> => new Anway.Job('report', [month], { queue: 'reports' })`,

  'app/workers/email/welcome.ts': `
    import type { Worker } from '@tsugo/plugins/anway'

    import type { welcome } from '@/jobs/welcome'

    export default async function perform({ job, mailer }: Worker<typeof welcome>) {
      const [userId] = job.args

      if (userId === 'nobody') throw new Error('There is no such person')

      mailer.sent.push('welcome ' + userId.toUpperCase())
    }`,

  'app/workers/report.ts': `
    import type { Worker } from '@tsugo/plugins/anway'

    import type { report } from '@/jobs/welcome'

    export default async function perform({ job, mailer, signal }: Worker<typeof report>) {
      mailer.sent.push('report ' + job.args[0].toFixed(1) + ' ' + signal.aborted)
    }`,

  'app/workers/stock/reserve.ts': `
    import type { Options, Worker } from '@tsugo/plugins/anway'

    export const options: Options = { queue: 'stock', topics: ['order.paid'], retry: 10 }

    export default async function perform({ job, mailer }: Worker<[{ id: string }]>) {
      mailer.sent.push('stock ' + job.args[0].id)
    }`,

  'app/workers/billing/sweep.ts': `
    import type { Options, Worker } from '@tsugo/plugins/anway'

    export const options: Options = { queue: 'billing', cron: '15 3 * * *' }

    export default async function perform({ mailer }: Worker) {
      mailer.sent.push('sweep')
    }`,

  'app/actions/signup.ts': `
    import type { Action } from '@tsugo/core'

    import { report, welcome } from '@/jobs/welcome'

    export default async function signup({ anway }: Action) {
      await anway.push(welcome('ana'))
      await anway.pushBulk(['bia', 'eva'].map(id => welcome(id)))
      await anway.push(report(12))

      return anway.publish('order.paid', [{ id: 'o1' }], { id: 'o1' })
    }`,

  'app/views/index.tsx': 'export default () => <p>home</p>',
}

/** The app is inside the package, so that it finds the packages. */
export async function makeApp(files: Files = {}): Promise<string> {
  mkdirSync(folder, { recursive: true })

  const root = mkdtempSync(join(folder, 'app-'))

  await writeFiles(root, { ...FILES, ...files })

  return root
}

export async function writeFiles(root: string, files: Files) {
  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(join(root, name), text)))
}
