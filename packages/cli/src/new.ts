import { existsSync, readdirSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { filesOf, type Options } from '@tsugo/cli/files'
import { type Env, find, managerOf } from '@tsugo/cli/manager'
import { Mistake } from '@tsugo/cli/mistake'

const HELP = `Usage: tsugo new <name> [options]

Makes the folder <name> with an app, and installs its packages. "tsugo new ." uses this folder.

  --server          An app with a server. Without it, the app is a static site
  --go              A server with an action in Go
  --tailwind        Tailwind CSS
  --docs            Documentation pages, in content/docs
  --skip-install    Only write the files

The program that starts it installs the packages: pnpm dlx, npx, yarn dlx or bunx.
`

const OPTIONS = {
  'server': { type: 'boolean' },
  'go': { type: 'boolean' },
  'tailwind': { type: 'boolean' },
  'docs': { type: 'boolean' },
  'skip-install': { type: 'boolean' },
  'help': { type: 'boolean', short: 'h' },
} as const

/** Makes a new app: the files, the packages and a git repository. */
export async function runNew(args: string[], cwd: string, env: Env = process.env): Promise<void> {
  const { positionals, values } = readArguments(args)

  if (values.help) return console.log(HELP)

  const [target, ...others] = positionals

  if (!target || others.length) throw new Mistake(`Give one name to the app.\n\n${HELP}`)

  const root = resolve(cwd, target)
  const name = basename(root)
  const manager = managerOf(env)
  const { server = false, go = false, tailwind = false, docs = false } = values
  const options: Options = { server: server || go, go, tailwind, docs, manager }

  checkName(name)
  checkFolder(root, target)

  if (go && !find('go', env)) throw new Mistake('--go needs Go. Install it from https://go.dev/dl, and run the command again.')

  const files = await filesOf(name, options)

  for (const [path, text] of Object.entries(files)) await Bun.write(join(root, path), text)

  console.log(`✓ ${Object.keys(files).length} files in ${relative(cwd, root) || '.'}/`)

  const steps = target === '.' ? [] : [`cd ${relative(cwd, root)}`]

  if (values['skip-install']) {
    steps.push(manager.install, ...(go ? ['go mod tidy'] : []))
  } else {
    await run(manager.install, root, env)

    // The Go module is in the npm package, so this is after the install.
    if (go) await run('go mod tidy', root, env)
  }

  await makeRepository(root, env)

  console.log(`\n✓ ${name} is ready:\n\n  ${[...steps, manager.run('dev')].join('\n  ')}\n`)
}

function readArguments(args: string[]) {
  try {
    return parseArgs({ args, allowPositionals: true, options: OPTIONS })
  } catch (error) {
    throw new Mistake(`${error instanceof Error ? error.message : error}\n\n${HELP}`)
  }
}

/** The folder gives its name to the package, and npm has rules for a name. */
function checkName(name: string) {
  if (/^[a-z0-9][a-z0-9._-]*$/.test(name) && name.length <= 214) return

  throw new Mistake(`"${name}" cannot be the name of an app. Use small letters, numbers and "-", for example: tsugo new my-app`)
}

/** A new repository from GitHub has only .git. All other files could be the work of the person. */
function checkFolder(root: string, target: string) {
  if (!existsSync(root)) return

  const files = readdirSync(root).filter(name => !['.git', '.DS_Store'].includes(name))

  if (files.length) throw new Mistake(`${target} is not empty: it has ${files.slice(0, 3).join(', ')}${files.length > 3 ? ' and more' : ''}. Choose another name.`)
}

async function run(command: string, cwd: string, env: Env) {
  console.log(`\n$ ${command}`)

  const child = Bun.spawn(command.split(' '), { cwd, env, stdio: ['inherit', 'inherit', 'inherit'] })

  if (await child.exited) throw new Mistake(`"${command}" failed. The files of the app are complete: correct the problem, and run it again in ${cwd}`)
}

/** Git is not necessary, so its absence is not an error. */
async function makeRepository(root: string, env: Env) {
  if (!find('git', env)) return

  const inside = Bun.spawn(['git', 'rev-parse', '--is-inside-work-tree'], { cwd: root, env, stdout: 'ignore', stderr: 'ignore' })

  if (await inside.exited) await Bun.spawn(['git', 'init', '--quiet'], { cwd: root, env, stdout: 'ignore', stderr: 'ignore' }).exited
}
