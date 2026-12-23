import { TsugoError } from '@tsugo/core/errors'

/** Gives the function of a Go file: report.go has the function Report. */
export function readGo(file: string, source: string): string {
  const code = source.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/`[^`]*`/g, '``')
  const name = pascal(file.split('/').at(-1)!.replace(/_?\.go$/, ''))

  // Without this message, an action that was open to other sites would be closed, and nobody would know why.
  if (/^\/\/tsugo:/m.test(code)) throw new TsugoError(`${file} has a "//tsugo:" comment. The method and the origin of an action are now in config/routes.ts.`)

  if (!new RegExp(`^func ${name}\\(`, 'm').test(code)) {
    throw new TsugoError(`${file} must have the function ${name}. Its method is not in the name: write it in config/routes.ts.`)
  }

  if (!code.includes('"go.tsugo.dev/sdk"')) throw new TsugoError(`${file} must have this import: import "go.tsugo.dev/sdk"`)

  return name
}

/** Go refuses [id].go, so a parameter is id_.go in Go. Gives the name that TypeScript uses. */
export function goPath(file: string): string {
  if (file.includes('[')) throw new TsugoError(`app/actions/${file}: Go does not accept "[" in a path. Write id_ for the parameter "id".`)

  return file.replaceAll(/([^/]+)_(?=\/|\.go$)/g, '[$1]')
}

const pascal = (name: string) => name.replaceAll(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, letter: string) => letter.toUpperCase())
