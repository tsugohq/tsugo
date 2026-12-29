import { TsugoError } from '@tsugo/core/errors'

/** The code without comments of many lines and without texts. */
const plain = (source: string) => source.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/`[^`]*`/g, '``')

const nameOf = (file: string) => pascal(file.split('/').at(-1)!.replace(/_?\.go$/, ''))

const has = (code: string, name: string) => new RegExp(`^func ${name}\\(`, 'm').test(code)

/**
 * The functions of a Go file with many actions, or an empty list. It has the name of its folder, orders/orders.go,
 * because two files of one folder cannot both have the function Create.
 */
export function manyInGo(file: string, source: string): string[] {
  const [name, folder] = file.split('/').reverse()
  const code = plain(source)

  if (name !== `${folder}.go` || has(code, nameOf(file))) return []

  return [...code.matchAll(/^func ([A-Z]\w*)\(\s*\w+ \*tsugo\.Ctx\[/gm)].map(([, name]) => name!)
}

/** Gives the function of a Go file: report.go has the function Report. */
export function readGo(file: string, source: string, name = nameOf(file)): string {
  const code = plain(source)

  // Without this message, an action that was open to other sites would be closed, and nobody would know why.
  if (/^\/\/tsugo:/m.test(code)) throw new TsugoError(`${file} has a "//tsugo:" comment. The method and the origin of an action are now in config/routes.ts.`)

  if (!has(code, name)) {
    throw new TsugoError(`${file} must have the function ${name}. Its method is not in the name: write it in config/routes.ts.`)
  }

  if (!code.includes('"go.tsugo.dev/sdk"')) throw new TsugoError(`${file} must have this import: import "go.tsugo.dev/sdk"`)

  return name
}

/** Gives the function of an initializer: 1_listener.go has the function Listener. The number is only for the order. */
export function readGoInitializer(file: string, source: string): string {
  const name = nameOf(file.replace(/([^/]+)$/, short => short.replace(/^\d+_?/, '')))

  if (!name) throw new TsugoError(`${file}: the name of the file is the name of its function, so it needs a letter`)

  if (!has(plain(source), name)) throw new TsugoError(`${file} must have this function: func ${name}(ctx context.Context) error`)

  return name
}

/** Go refuses [id].go, so a parameter is id_.go in Go. Gives the name that TypeScript uses. */
export function goPath(file: string): string {
  if (file.includes('[')) throw new TsugoError(`app/actions/${file}: Go does not accept "[" in a path. Write id_ for the parameter "id".`)

  return file.replaceAll(/([^/]+)_(?=\/|\.go$)/g, '[$1]')
}

const pascal = (name: string) => name.replaceAll(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, letter: string) => letter.toUpperCase())
