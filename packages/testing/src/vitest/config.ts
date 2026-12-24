import { join, resolve } from 'node:path'

import type { Plugin } from 'vite'

import { changeImports } from '@tsugo/testing/vitest/imports'

export { defineConfig } from 'vitest/config'

const FOLDER = join(import.meta.dir, '..')

/** The parts of an app that a test uses without an import, so Vitest cannot see that it needs them. */
const PARTS = ['app/**', 'config/**', 'content/**', 'public/**', 'tsugo.config.ts', 'go.mod', '**/*.go', 'package.json', 'vitest.config.*']

/** Prepares Vitest for a tsugo app: the paths of tsconfig.json, the folder test/, and the app for `await tsugo()`. */
export function tsugo(): Plugin {
  return {
    name: 'tsugo',
    enforce: 'pre',

    config: ({ test, root = process.cwd() }) => ({
      resolve: { tsconfigPaths: true },

      // The app writes here when it starts, and this must not start the tests again.
      server: { watch: { ignored: ['**/.tsugo/**', '**/out/**'] } },

      test: {
        include: test?.include ? [] : ['test/**/*.test.{ts,tsx}'],
        globalSetup: [join(import.meta.dir, 'global_setup.ts')],
        setupFiles: [join(import.meta.dir, 'setup.ts')],
        forceRerunTriggers: PARTS.map(part => `${escapeGlob(resolve(root))}/${part}`),

        // Bun reads this package itself, also when it is a link to another folder.
        server: { deps: { external: [new RegExp(`^${RegExp.escape(FOLDER)}/`)] } },
      },
    }),

    // With pnpm, an app does not see the packages of its packages.
    resolveId: id => (id === 'vitest' ? { id: Bun.resolveSync('vitest', FOLDER), external: true } : undefined),

    transform(code, id) {
      const text = id.includes('/node_modules/') ? undefined : changeImports(code)

      return text === undefined ? undefined : { code: text, map: null }
    },
  }
}

/** A folder can have a name such as "site (new)". */
function escapeGlob(path: string): string {
  return path.replaceAll(/[\\()[\]{}!*?+@|]/g, '\\$&')
}
