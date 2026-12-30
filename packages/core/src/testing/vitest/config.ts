import { join, resolve } from 'node:path'

import type { Plugin } from 'vitest/config'

import { useTestValues } from '@tsugo/core/testing/vitest/environment'

/** The parts of an app that a test uses without an import, so Vitest cannot see that it needs them. */
const PARTS = ['app/**', 'config/**', 'content/**', 'public/**', 'tsugo.config.ts', 'go.mod', '**/*.go', 'package.json', 'vitest.config.*']

// Milliseconds. The first test that asks for the app waits for its build, and the 5 seconds of Vitest are too few in a slow CI.
const LIMIT = 60_000

/** Prepares Vitest for a tsugo app: the paths of tsconfig.json, the folder test/, the values of .env.test, and the app for `await tsugo()`. */
export function vitest(): Plugin {
  // Without this plugin, Vitest reads this file itself, and then import.meta.dir has no value.
  const folder = join(import.meta.dir, '..')

  return {
    name: 'tsugo',

    config({ test, root = process.cwd() }) {
      useTestValues(resolve(root))

      return {
        resolve: { tsconfigPaths: true },

        // The app writes here when it starts, and this must not start the tests again.
        server: { watch: { ignored: ['**/.tsugo/**', '**/out/**'] } },

        test: {
          include: test?.include ? [] : ['test/**/*.test.{ts,tsx}'],
          testTimeout: test?.testTimeout ?? LIMIT,
          hookTimeout: test?.hookTimeout ?? LIMIT,
          globalSetup: [join(import.meta.dir, 'global_setup.ts')],
          forceRerunTriggers: PARTS.map(part => `${escapeGlob(resolve(root))}/${part}`),

          // Bun reads this folder itself, also when it is a link to another folder.
          server: { deps: { external: [new RegExp(`^${RegExp.escape(folder)}/`)] } },
        },
      }
    },
  }
}

/** A folder can have a name such as "site (new)". */
function escapeGlob(path: string): string {
  return path.replaceAll(/[\\()[\]{}!*?+@|]/g, '\\$&')
}
