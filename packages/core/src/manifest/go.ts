import { TsugoError } from '@tsugo/core/errors'

export type GoFunction = { method: string; name: string }

export type GoSource = { functions: GoFunction[]; anyOrigin: boolean }

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

/**
 * Finds the actions of a Go file. report.go has the function Report, which is POST, or what "//tsugo:method GET" says.
 * For two methods with different code, there are also GetReport, PutReport, PatchReport and DeleteReport.
 */
export function readGo(file: string, source: string): GoSource {
  const code = source.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/`[^`]*`/g, '``')
  const names = new Set([...code.matchAll(/^func ([A-Z]\w*)\(/gm)].map(match => match[1]!))
  const own = nameOf(file)

  const methods = methodsOf(file, code, own)
  const others = METHODS.map(method => ({ method, name: pascal(method.toLowerCase()) + own }))
  const all = [...methods.map(method => ({ method, name: own })), ...others].filter(({ name }) => names.has(name))
  const functions = all.sort((a, b) => METHODS.indexOf(a.method) - METHODS.indexOf(b.method))
  const twice = functions.find(({ method }, i) => functions.findIndex(other => other.method === method) !== i)

  if (twice) throw new TsugoError(`${file} has two functions for ${twice.method}`)

  if (!functions.length) throw new TsugoError(`${file} must have the function ${own}`)

  if (!code.includes('"go.tsugo.dev/sdk"')) throw new TsugoError(`${file} must have this import: import "go.tsugo.dev/sdk"`)

  const origin = /^\/\/tsugo:origin (.*)$/m.exec(code)?.[1]

  if (origin !== undefined && origin !== 'any') throw new TsugoError(`${file}: "//tsugo:origin" can only be "any"`)

  return { functions, anyOrigin: origin === 'any' }
}

/** The line is above the function, as with the other instructions of Go: //tsugo:method GET */
function methodsOf(file: string, code: string, own: string): string[] {
  const lines = [...code.matchAll(/^\/\/tsugo:method\b(.*)$/gm)]

  if (!lines.length) return ['POST']

  const [{ index, 1: text = '' }] = lines as [RegExpExecArray]
  const methods = text.trim().split(/[\s,]+/)

  // Other comments can be between the line and the function.
  const next = code.slice(index).split('\n').find(line => !line.startsWith('//'))

  if (lines.length > 1 || !next?.startsWith(`func ${own}(`)) throw new TsugoError(`${file}: "//tsugo:method" must be one time in the file, directly above func ${own}`)

  if (!methods.every(method => METHODS.includes(method))) throw new TsugoError(`${file}: "//tsugo:method" can have ${METHODS.join(', ')}, for example: //tsugo:method GET`)

  return methods
}

/** Go refuses [id].go, so a parameter is id_.go in Go. Gives the name that TypeScript uses. */
export function goPath(file: string): string {
  if (file.includes('[')) throw new TsugoError(`app/actions/${file}: Go does not accept "[" in a path. Write id_ for the parameter "id".`)

  return file.replaceAll(/([^/]+)_(?=\/|\.go$)/g, '[$1]')
}

const nameOf = (file: string) => pascal(file.split('/').at(-1)!.replace(/_?\.go$/, ''))

const pascal = (name: string) => name.replaceAll(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, letter: string) => letter.toUpperCase())
