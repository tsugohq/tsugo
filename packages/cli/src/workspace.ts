import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

import { Glob, YAML } from 'bun'

import { findUp } from '@tsugo/cli/find_up'
import type { Manager } from '@tsugo/cli/manager'

/** Where the app is in a repository with many packages: "apps/shop", from the folder that has the lockfile. */
export type Workspace = { root: string; path: string }

/**
 * The workspace that the new app is a part of. One that does not name its folder is nothing: the app then has its own lockfile.
 * Yarn 2 and later also give nothing, because the app gets an empty yarn.lock.
 */
export function workspaceOf(app: string, { name, version }: Manager): Workspace | undefined {
  if (name === 'yarn' && !version.startsWith('1.')) return undefined

  const root = name === 'pnpm' ? findUp(dirname(app), 'pnpm-workspace.yaml') : findPackages(dirname(app))

  if (!root) return undefined

  const path = relative(root, app).replaceAll('\\', '/')

  return isNamed(path, patternsIn(root, name)) ? { root, path } : undefined
}

/** npm, Yarn 1 and Bun have the list in package.json, and a package between the two has none. */
function findPackages(start: string): string | undefined {
  for (let folder = findUp(start, 'package.json'); folder; folder = folder === dirname(folder) ? undefined : findUp(dirname(folder), 'package.json')) {
    if (patternsIn(folder, 'npm').length) return folder
  }

  return undefined
}

function patternsIn(root: string, name: Manager['name']): string[] {
  const read = (file: string) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '')

  if (name === 'pnpm') return (YAML.parse(read('pnpm-workspace.yaml')) as { packages?: string[] } | null)?.packages ?? []

  const { workspaces = [] } = JSON.parse(read('package.json')) as { workspaces?: string[] | { packages?: string[] } }

  return Array.isArray(workspaces) ? workspaces : workspaces.packages ?? []
}

/** With "!", a pattern takes a folder out. */
function isNamed(path: string, patterns: string[]): boolean {
  const fits = (pattern: string) => new Glob(pattern.replace(/^\.\//, '').replace(/\/$/, '')).match(path)

  return patterns.some(pattern => !pattern.startsWith('!') && fits(pattern)) && !patterns.some(pattern => pattern.startsWith('!') && fits(pattern.slice(1)))
}
