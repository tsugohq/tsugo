/** Runs the tests of all the packages, and stops if one covers less than 90% of its source. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'

import { Glob } from 'bun'

const MINIMUM = 90

// Milliseconds for a test or a hook. The 5 seconds of Bun are too few for a build on a slow computer.
const LIMIT = 60_000

// A suite makes builds, and Go compiles with all the cores. More suites at a time only take the time from each other.
const AT_ONCE = Math.max(2, Math.floor(availableParallelism() / 4))

// In "bun test", the name "vitest" is another one for "bun:test". A real Vitest runs this file, in packages/core/test/testing/vitest.test.ts.
const ONLY_IN_VITEST = 'src/testing/index.ts'

const root = join(import.meta.dir, '..')

type Count = { file: string; lines: number; linesHit: number; functions: number; functionsHit: number }

// The core takes the longest, and it is in the first group.
const packages = [...new Glob('{packages,plugins}/*/test').scanSync({ cwd: root, onlyFiles: false })].map(path => join(root, path, '..')).sort()
const waiting = [...packages.map(folder => () => measure(folder)), () => measureGo(join(root, 'packages/core/go'))]
const results: boolean[] = []

await Promise.all(Array.from({ length: AT_ONCE }, runNext))

process.exit(results.every(Boolean) ? 0 : 1)

async function runNext(): Promise<void> {
  for (let next = waiting.shift(); next; next = waiting.shift()) results.push(await next())
}

async function measure(folder: string): Promise<boolean> {
  const report = mkdtempSync(join(tmpdir(), 'tsugo-coverage-'))
  const command = [process.execPath, 'test', `--timeout=${LIMIT}`, '--coverage', '--coverage-reporter=lcov', `--coverage-dir=${report}`]
  const child = Bun.spawn(command, { cwd: folder, stdout: 'pipe', stderr: 'pipe' })
  const [output, code] = await Promise.all([new Response(child.stderr).text(), child.exited])

  const file = join(report, 'lcov.info')
  const counts = existsSync(file) ? read(await Bun.file(file).text(), folder) : []

  rmSync(report, { recursive: true, force: true })

  const lines = percent(counts, 'linesHit', 'lines')
  const functions = percent(counts, 'functionsHit', 'functions')
  const missing = filesOf(folder).filter(name => !counts.some(count => count.file === name) && !(folder.endsWith('/core') && name === ONLY_IN_VITEST))
  const isOk = code === 0 && lines >= MINIMUM && functions >= MINIMUM && !missing.length

  console.log(`${isOk ? '✓' : '✗'} ${relative(root, folder)}: ${lines.toFixed(1)}% of lines, ${functions.toFixed(1)}% of functions`)

  if (code) console.log(output.split('\n').filter(line => !line.startsWith('(pass)')).join('\n'))

  for (const name of missing) console.log(`    0% ${name}: no test loads it`)

  for (const count of counts) {
    const own = [percent([count], 'linesHit', 'lines'), percent([count], 'functionsHit', 'functions')]

    if (Math.min(...own) < MINIMUM) console.log(`    ${own.map(value => `${value.toFixed(0)}%`).join(' ')} ${count.file}`)
  }

  return isOk
}

async function measureGo(folder: string): Promise<boolean> {
  const child = Bun.spawn(['go', 'test', '-race', '-cover', './...'], { cwd: folder, stdout: 'pipe', stderr: 'pipe' })
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  const covered = Math.min(...[...output.matchAll(/coverage: ([\d.]+)%/g)].map(([, value]) => Number(value)), 100) * Number(output.includes('coverage: '))
  const isOk = code === 0 && covered >= MINIMUM

  console.log(`${isOk ? '✓' : '✗'} ${relative(root, folder)}: ${covered.toFixed(1)}% of statements`)

  if (code) console.log(output)

  return isOk
}

/** Only the source of this package: no tests, no bundles and no other package. */
function read(lcov: string, folder: string): Count[] {
  return lcov
    .split('end_of_record')
    .map(record => {
      const number = (name: string) => Number(new RegExp(`^${name}:(\\d+)`, 'm').exec(record)?.[1] ?? 0)
      const path = /^SF:(.+)$/m.exec(record)?.[1] ?? ''

      return { file: relative(folder, resolve(folder, path)), lines: number('LF'), linesHit: number('LH'), functions: number('FNF'), functionsHit: number('FNH') }
    })
    .filter(({ file }) => file.startsWith('src/') && !file.endsWith('.d.ts'))
}

/** A file with only types has no code to run. */
function filesOf(folder: string): string[] {
  return [...new Glob('src/**/*.{ts,tsx}').scanSync(folder)].filter(name => {
    const transpiler = new Bun.Transpiler({ loader: name.endsWith('x') ? 'tsx' : 'ts' })
    const code = transpiler.transformSync(readFileSync(join(folder, name), 'utf8'))

    // Without the types, a file with only types and names from other files has no code of its own.
    return code.replace(/^(import|export) .*(from )?"[^"]+";$/gm, '').trim() !== ''
  })
}

function percent(counts: Count[], hit: 'linesHit' | 'functionsHit', all: 'lines' | 'functions'): number {
  const total = counts.reduce((sum, count) => sum + count[all], 0)

  return total ? (counts.reduce((sum, count) => sum + count[hit], 0) / total) * 100 : 100
}
