import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { AS_LIVE } from '@tsugo/core/build/types'
import { TsugoError } from '@tsugo/core/errors'
import { NO_CALL } from '@tsugo/core/runtime/http'
import { closest, didYouMean } from '@tsugo/core/suggest'

/** Runs TypeScript on the app and on .tsugo/check.ts. A wrong type stops the build. */
export async function checkTypes(root: string): Promise<void> {
  if (!existsSync(join(root, 'tsconfig.json'))) throw new TsugoError('There is no tsconfig.json. The build checks the types with it.')

  const folder = join(root, '.tsugo')

  await Bun.write(
    join(folder, 'tsconfig.json'),
    JSON.stringify({
      extends: '../tsconfig.json',
      compilerOptions: { noEmit: true, strict: true, skipLibCheck: true },
      files: ['check.ts', 'types.d.ts'],
      include: ['../app/**/*.ts', '../app/**/*.tsx', '../config/**/*.ts', '../tsugo.config.ts'],
    }),
  )

  // In a file and not a pipe: on Linux, Bun can end the program before all the text is in the pipe.
  const list = Bun.file(join(folder, 'check.txt'))

  // Bun writes over the old text, and does not remove the rest of it.
  await list.write('')

  const child = Bun.spawn([process.execPath, '--bun', await compilerOf(root), '-p', folder, '--listFiles', '--pretty', 'false'], { cwd: root, stdout: list, stderr: 'pipe' })
  const [err, code] = await Promise.all([new Response(child.stderr).text(), child.exited])
  const out = await list.text()

  const lines = out.split('\n').filter(line => line && !/^\S+\.(d\.)?[cm]?tsx?$/.test(line))

  if (code) throw new TsugoError(explain(await explainAddresses(root, lines), err, await Bun.file(join(folder, 'check.ts')).text()))

  // A check that TypeScript did not read would pass without a check.
  if (!out.includes('.tsugo/check.ts')) throw new Error('TypeScript did not read .tsugo/check.ts')
}

async function compilerOf(root: string): Promise<string> {
  let file: string

  try {
    file = Bun.resolveSync('typescript/package.json', root)
  } catch {
    throw new TsugoError('The build checks the types, and TypeScript is not installed. Run: pnpm add -D typescript')
  }

  // TypeScript 7 has the command "tsc". The package that keeps version 6 next to it has "tsc6".
  const { bin } = (await Bun.file(file).json()) as { bin: Record<string, string> }

  return join(dirname(file), bin.tsc ?? bin.tsc6!)
}

/** TypeScript says that "/order" is not a URL. This says that there is no action with that address. */
async function explainAddresses(root: string, lines: string[]): Promise<string[]> {
  const types = await Bun.file(join(root, '.tsugo/types.d.ts')).text()

  // The build writes a GET action as "/orders", and the others as "POST /orders".
  const actions = [...types.matchAll(/^ +"((?:[A-Z]+ )?\/[^"]*)": /gm)].map(([, name]) => (name!.startsWith('/') ? `GET ${name}` : name!))
  const result: string[] = []
  let isExplained = false

  for (const line of lines) {
    // The lines with a space at the start belong to the error before them.
    if (isExplained && line.startsWith(' ')) continue

    const text = await addressError(root, line, actions)

    isExplained = text !== undefined

    result.push(text ?? line)
  }

  return result
}

async function addressError(root: string, line: string, actions: string[]): Promise<string | undefined> {
  const [, file, row, column] = /^(.+)\((\d+),(\d+)\): error TS(?:2345|2769):/.exec(line) ?? []

  if (!file) return undefined

  const rows = (await Bun.file(join(root, file)).text()).split('\n').slice(Number(row) - 1)
  const before = rows[0]!.slice(0, Number(column) - 1)
  const [, name] = /\bhttp\.(get|post|put|patch|delete|destroy)\(\s*$/.exec(before) ?? []
  const [, path] = /^["'`](\/[^"'`]*)["'`]/.exec(rows[0]!.slice(before.length)) ?? []

  if (!name || !path) return undefined

  const wanted = `${name === 'destroy' ? 'DELETE' : name.toUpperCase()} ${path}`

  if (actions.includes(wanted)) return undefined

  const callOf = (action: string) => {
    const [method, address] = action.split(' ') as [string, string]

    // The person sees the name that the code already has.
    return `http.${method === 'DELETE' && name === 'destroy' ? name : method.toLowerCase()}('${address}')`
  }

  const others = actions.filter(action => action.endsWith(` ${path}`))
  const [method] = wanted.split(' ')
  const near = closest(path, actions.filter(action => action.startsWith(`${method} `)).map(action => action.split(' ')[1]!)).map(address => `${method} ${address}`)
  const help = path.includes('?') ? '\n    Put the part after "?" in "query".' : didYouMean((others.length ? others : near).map(callOf))

  return `${file}(${row},${column}): there is no action ${wanted}${help}`
}

function explain(lines: string[], err: string, check: string): string {
  const isHooks = lines.some(line => line.startsWith('.tsugo/check.ts'))

  const comments = check.split('\n')

  // In the check file, the line before each check is a comment with the file of the app.
  const named = lines.map(line => line.replace(/^\.tsugo\/check\.ts\((\d+),\d+\)/, (_, at: string) => comments[Number(at) - 2]!.slice(3)))

  const isLive = named.some(line => line.includes(` ${AS_LIVE}: `))
  const isBoot = isHooks && named.some(line => line.startsWith('config/initializers/'))
  const isErrors = isHooks && named.some(line => line.startsWith('config/errors.ts'))
  const title = isErrors ? 'It must have a default function, which returns the function that gets each error:' : isLive ? 'A live page asks for a value that nobody gives:' : isBoot ? 'An initializer must have a default function, and it receives only the settings and the deps:' : isHooks ? 'A function asks for a value that its hooks do not give:' : 'The types are not correct:'

  return `${title}\n  ${named.join('\n  ') || err}${hintOf(named)}`
}

/** The most frequent mistakes. One of them: the function of an action reads the data of the browser from the context. */
function hintOf(lines: string[]): string {
  const text = lines.join('\n')

  if (/Property 'del' does not exist on type 'Http\b/.test(text)) return '\n\n"http.del" is now "http.delete".'

  if (/Property 'call' does not exist on type/.test(text)) return `\n\n${NO_CALL}`

  const [, live] = new RegExp(`^(app/views/\\S+) ${AS_LIVE}: `, 'm').exec(text) ?? []

  if (live) return `\n\nA person opens a live page by its address, so nobody gives it a value. If ${live} is a component that a page imports, move it out of app/views, for example to app/components/${basename(live)}.`

  const [, missing] = /^app\/actions\/\S+\.tsx?(?: \(\w+\))?: error TS2322[^]*?Property '(\w+)' is missing/m.exec(text) ?? []
  const [, unknown] = /^app\/actions\/\S+: error TS2339: Property '(\w+)' does not exist on type 'Action[<']/m.exec(text) ?? []
  const name = missing ?? unknown

  if (!name || name === 'input') return ''

  const [, part] = /^app\/actions\/\S+\.tsx? \((\w+)\): /m.exec(text) ?? []

  if (part) return `\n\nIf "${name}" comes from the browser, it is in "input", after a check with a schema:\n\n  export const schemas = { ${part}: z.object({ ${name}: z.string() }) }\n\n  export function ${part}({ input }: Action<typeof schemas.${part}>) {\n    return input.${name}\n  }`

  return `\n\nIf "${name}" comes from the browser, it is in "input", after a check with a schema:\n\n  export const schema = z.object({ ${name}: z.string() })\n\n  export default function name({ input }: Action<typeof schema>) {\n    return input.${name}\n  }`
}
