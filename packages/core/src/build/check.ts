import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { AS_LIVE } from '@tsugo/core/build/types'
import { TsugoError } from '@tsugo/core/errors'
import { NO_CALL } from '@tsugo/core/runtime/http'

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

  const child = Bun.spawn([process.execPath, '--bun', await compilerOf(root), '-p', folder, '--listFiles', '--pretty', 'false'], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])

  const lines = out.split('\n').filter(line => line && !/^\S+\.(d\.)?[cm]?tsx?$/.test(line))

  if (code) throw new TsugoError(explain(lines, err, await Bun.file(join(folder, 'check.ts')).text()))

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

function explain(lines: string[], err: string, check: string): string {
  const isHooks = lines.some(line => line.startsWith('.tsugo/check.ts'))

  const comments = check.split('\n')

  // In the check file, the line before each check is a comment with the file of the app.
  const named = lines.map(line => line.replace(/^\.tsugo\/check\.ts\((\d+),\d+\)/, (_, at: string) => comments[Number(at) - 2]!.slice(3)))

  const isLive = named.some(line => line.includes(` ${AS_LIVE}: `))
  const title = isLive ? 'A live page asks for a value that nobody gives:' : isHooks ? 'A function asks for a value that its hooks do not give:' : 'The types are not correct:'

  return `${title}\n  ${named.join('\n  ') || err}${hintOf(named)}`
}

/** The most frequent mistakes. One of them: the function of an action reads the data of the browser from the context. */
function hintOf(lines: string[]): string {
  const text = lines.join('\n')

  if (/Property 'call' does not exist on type/.test(text)) return `\n\n${NO_CALL}`

  const [, live] = new RegExp(`^(app/views/\\S+) ${AS_LIVE}: `, 'm').exec(text) ?? []

  if (live) return `\n\nA person opens a live page by its address, so nobody gives it a value. If ${live} is a component that a page imports, change its name to ${live.replace(/(\.web)?\.tsx$/, '.client.tsx')}.`

  const [, missing] = /^app\/actions\/\S+\.tsx?: error TS2322[^]*?Property '(\w+)' is missing/m.exec(text) ?? []
  const [, unknown] = /^app\/actions\/\S+: error TS2339: Property '(\w+)' does not exist on type 'Action[<']/m.exec(text) ?? []
  const name = missing ?? unknown

  if (!name || name === 'input') return ''

  return `\n\nIf "${name}" comes from the browser, it is in "input", after a check with a schema:\n\n  export const schema = z.object({ ${name}: z.string() })\n\n  export default function name({ input }: Action<typeof schema>) {\n    return input.${name}\n  }`
}
