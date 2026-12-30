import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import type { ActionShape, AppShape } from '@tsugo/core'
import type { OpenApiOptions } from '@tsugo/plugins/openapi'

const folder = join(import.meta.dir, '.tmp')

export const removeApps = () => rmSync(folder, { recursive: true, force: true })

export const SHOP = await Bun.file(join(import.meta.dir, 'shop.yml')).text()

/** The app is inside the package, so that it finds the packages. */
export async function makeApp(files: Record<string, string>): Promise<string> {
  mkdirSync(folder, { recursive: true })

  const root = mkdtempSync(join(folder, 'app-'))

  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(join(root, name), text)))

  return root
}

/** What the core says about an app with these actions. */
export const appWith = (actions: ActionShape[] = [], url = 'https://example.com'): AppShape => ({ name: 'Shop', url, actions: async () => actions })

/** The pages of the plugin for one file, by address. */
export async function pagesFor(text: string, options: OpenApiOptions = {}) {
  const { openapi } = await import('@tsugo/plugins/openapi')
  const { file = 'openapi.yml' } = options
  const pages = await openapi(options).pages!.make(await makeApp({ [file]: text }), appWith())

  return Object.fromEntries(pages.map(({ path, ...page }) => [path, page]))
}

/** A small file with one operation. */
export const oneOperation = (operation: object, others: object = {}) => JSON.stringify({ openapi: '3.0.3', info: { title: 'Small', version: '1' }, paths: { '/things': { post: operation } }, ...others })
