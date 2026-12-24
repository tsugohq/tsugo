import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { Glob } from 'bun'

import { TEST_PACKAGES, TEST_SCRIPTS } from '@tsugo/cli/files'
import { install } from '@tsugo/cli/install'
import { type Env, type Manager, managerOf } from '@tsugo/cli/manager'
import { Mistake } from '@tsugo/cli/mistake'
import { pick } from '@tsugo/cli/versions'

const HELP = `Usage: tsugo test setup [options]

Adds Vitest to this app: the packages, vitest.config.ts, the scripts and a first test.
It does not replace your files, and you can run it again.

  --skip-install    Only write the files
`

const CONFIG = join(import.meta.dir, '../template/base/vitest.config.ts')

const FIRST_TEST = `import { tsugo } from '@tsugo/testing/vitest'
import { expect, test } from 'vitest'

const app = await tsugo()

test('the first page opens', async () => {
  const page = await app.get('/')

  // A redirect is correct too, for example to a sign-in page.
  expect(page.status).toBeLessThan(400)
})
`

const LOCKFILES: Array<[file: string, manager: Manager['name']]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['package-lock.json', 'npm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
]

type Package = {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  scripts?: Record<string, string>
}

/** What the command did, and what the person must do. */
type Report = { done: string[]; notes: string[] }

export async function runTest(args: string[], root: string, env: Env = process.env): Promise<void> {
  const { positionals, values } = readArguments(args)

  if (values.help) return console.log(HELP)

  if (positionals.join(' ') !== 'setup') throw new Mistake(`The command is "tsugo test setup".\n\n${HELP}`)

  const version = await checkApp(root)
  const manager = managerIn(root, env)
  const report: Report = { done: [], notes: [] }

  const hasNewPackages = await changePackage(root, version, report)

  await changeTypes(root, report)
  await addConfig(root, report)
  await addTest(root, report)

  for (const line of report.done) console.log(`✓ ${line}`)

  if (!report.done.length) console.log('✓ Nothing to add')

  for (const note of report.notes) console.log(`\n! ${note}`)

  const steps = [manager.run('test')]

  if (hasNewPackages && values['skip-install']) steps.unshift(manager.install)

  if (hasNewPackages && !values['skip-install']) await install(manager.install, root, env)

  console.log(`\nRun the tests:\n\n  ${steps.join('\n  ')}\n`)
}

function readArguments(args: string[]) {
  try {
    return parseArgs({ args, allowPositionals: true, options: { 'skip-install': { type: 'boolean' }, 'help': { type: 'boolean', short: 'h' } } })
  } catch (error) {
    throw new Mistake(`${error instanceof Error ? error.message : error}\n\n${HELP}`)
  }
}

/** Gives the version for @tsugo/testing. All the packages of tsugo must have the same one. */
async function checkApp(root: string): Promise<string> {
  const file = Bun.file(join(root, 'package.json'))
  const app: Package = (await file.exists()) ? await file.json() : {}

  if (!app.dependencies?.['@tsugo/core'] && !app.devDependencies?.['@tsugo/core']) throw new Mistake('This folder is not a tsugo app. To make one, with its tests: tsugo new my-app')

  const { version } = await Bun.file(join(import.meta.dir, '../package.json')).json()
  const core = Bun.file(join(root, 'node_modules/@tsugo/core/package.json'))
  const installed = (await core.exists()) ? (await core.json()).version : version

  if (installed !== version) throw new Mistake(`This command is version ${version}, and the app has @tsugo/core ${installed}. Give all the @tsugo packages of the app the same version, and run the command again.`)

  return version
}

/** The lockfile of the app is the best sign. With none or many, it is the program that started the command. */
function managerIn(root: string, env: Env): Manager {
  const names = [...new Set(LOCKFILES.filter(([file]) => existsSync(join(root, file))).map(([, name]) => name))]

  if (names.length !== 1 || env.npm_config_user_agent?.startsWith(`${names[0]}/`)) return managerOf(env)

  return managerOf({ ...env, npm_config_user_agent: `${names[0]}/0.0.0` })
}

async function changePackage(root: string, version: string, { done, notes }: Report): Promise<boolean> {
  const path = join(root, 'package.json')
  const text = await Bun.file(path).text()
  const app = JSON.parse(text) as Package
  const range = (app.dependencies?.['@tsugo/core'] ?? app.devDependencies?.['@tsugo/core'])?.startsWith('^') ? `^${version}` : version

  const packages = Object.entries({ ...pick(...TEST_PACKAGES), '@tsugo/testing': range }).filter(([name]) => !app.dependencies?.[name] && !app.devDependencies?.[name])
  const scripts = Object.entries(TEST_SCRIPTS).filter(([name]) => !app.scripts?.[name])

  for (const [name, script] of Object.entries(TEST_SCRIPTS)) {
    const own = app.scripts?.[name]

    if (own && !own.includes('vitest')) notes.push(`package.json has its own script "${name}". Vitest starts with: ${script}`)
  }

  if (packages.length) {
    const all = Object.entries({ ...app.devDependencies, ...Object.fromEntries(packages) })

    app.devDependencies = Object.fromEntries(all.sort(([a], [b]) => (a < b ? -1 : 1)))

    done.push(`package.json: ${packages.map(([name]) => name).join(', ')}`)
  }

  if (scripts.length) {
    app.scripts = { ...app.scripts, ...Object.fromEntries(scripts) }

    done.push(`package.json: the scripts ${scripts.map(([name]) => `"${name}"`).join(' and ')}`)
  }

  if (packages.length || scripts.length) {
    const indent = /^[ \t]+(?=")/m.exec(text)?.[0] ?? '  '

    await Bun.write(path, `${JSON.stringify(app, null, indent)}\n`)
  }

  return packages.length > 0
}

/** Changes only the line "include", because this file can have comments. */
async function changeTypes(root: string, { done, notes }: Report) {
  const path = join(root, 'tsconfig.json')
  const file = Bun.file(path)

  if (!(await file.exists())) return

  const text = await file.text()
  const include = includeIn(text)

  // Without "include", TypeScript reads all the files.
  if (!include) return

  const missing = ['test', 'vitest.config.ts'].filter(name => !include.some(pattern => covers(pattern, name)))

  if (!missing.length) return

  const added = missing.map(name => JSON.stringify(name))

  // At the start of the list, because a comment can follow the last item. Each item keeps the space of the first one.
  const changed = text.replace(/("include"\s*:\s*\[)(\s*)/, (_, start, space) => start + added.map(name => `${space}${name}`).join(space ? ',' : ', ') + (include.length ? `,${space || ' '}` : space))
  const result = includeIn(changed)

  if (result && Bun.deepEquals(result, [...missing, ...include])) {
    await Bun.write(path, changed)

    done.push(`tsconfig.json: ${missing.join(' and ')} in "include"`)
  } else {
    notes.push(`Add ${added.join(' and ')} to "include" in tsconfig.json`)
  }
}

function includeIn(text: string): string[] | undefined {
  try {
    return (Bun.JSONC.parse(text) as { include?: string[] }).include
  } catch {
    return undefined
  }
}

function covers(pattern: string, name: string): boolean {
  const path = pattern.replace(/^\.\//, '')

  return path === '.' || path === name || path.startsWith(`${name}/`) || new Glob(path).match(name.includes('.') ? name : `${name}/a.test.ts`)
}

async function addConfig(root: string, { done, notes }: Report) {
  const [own] = [...new Glob('vitest.config.*').scanSync(root)]
  const text = await Bun.file(CONFIG).text()

  if (!own) {
    await Bun.write(join(root, 'vitest.config.ts'), text)

    done.push('vitest.config.ts')
  } else if (!(await Bun.file(join(root, own)).text()).includes('@tsugo/testing/vitest/config')) {
    notes.push(`${own} is yours, so it did not change. Add the plugin of tsugo:\n\n${text.trim().replaceAll(/^(?=.)/gm, '  ')}`)
  }
}

/** Only for an app without tests, and with a first page. */
async function addTest(root: string, { done }: Report) {
  const has = (pattern: string) => !new Glob(pattern).scanSync(root).next().done

  if (has('test/**/*.{test,spec}.*') || !has('app/views/index.*')) return

  await Bun.write(join(root, 'test/app.test.ts'), FIRST_TEST)

  done.push('test/app.test.ts')
}
