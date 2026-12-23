import { TsugoError } from '@tsugo/core/errors'

export type GoFunction = { method: string; name: string }

export type GoSource = { functions: GoFunction[]; anyOrigin: boolean }

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

/** Finds the actions of a Go file: report.go has Report for POST, and GetReport, PutReport, PatchReport or DeleteReport. */
export function readGo(file: string, source: string): GoSource {
  const code = source.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/`[^`]*`/g, '``')
  const names = new Set([...code.matchAll(/^func ([A-Z]\w*)\(/gm)].map(match => match[1]!))
  const own = nameOf(file)

  const functions = METHODS.map(method => ({ method, name: method === 'POST' ? own : pascal(method.toLowerCase()) + own })).filter(({ name }) => names.has(name))

  if (!functions.length) throw new TsugoError(`${file} must have the function ${own}, for POST, or a function such as Get${own}`)

  if (!code.includes('"go.tsugo.dev/sdk"')) throw new TsugoError(`${file} must have this import: import "go.tsugo.dev/sdk"`)

  const origin = /^\/\/tsugo:origin (.*)$/m.exec(code)?.[1]

  if (origin !== undefined && origin !== 'any') throw new TsugoError(`${file}: "//tsugo:origin" can only be "any"`)

  return { functions, anyOrigin: origin === 'any' }
}

/** Go refuses [id].go, so a parameter is id_.go in Go. Gives the name that TypeScript uses. */
export function goPath(file: string): string {
  if (file.includes('[')) throw new TsugoError(`app/actions/${file}: Go does not accept "[" in a path. Write id_ for the parameter "id".`)

  return file.replaceAll(/([^/]+)_(?=\/|\.go$)/g, '[$1]')
}

const nameOf = (file: string) => pascal(file.split('/').at(-1)!.replace(/_?\.go$/, ''))

const pascal = (name: string) => name.replaceAll(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, letter: string) => letter.toUpperCase())
