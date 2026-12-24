import { withoutFiles } from '@tsugo/core/cli/environment'

/** Gives this process the values of .env.test, and takes out the ones of .env.development, such as the database of your computer. */
export function useTestValues(root: string) {
  // Bun read the files of development, before Vitest changed NODE_ENV.
  const env = { ...withoutFiles({ ...process.env, NODE_ENV: 'development' }, root), NODE_ENV: 'test' }

  // Bun reads the files only when it starts, so a new process reads them with its rules.
  const child = Bun.spawnSync([process.execPath, '-e', 'process.stdout.write(JSON.stringify(process.env))'], { cwd: root, env })
  const values = JSON.parse(child.stdout.toString()) as Record<string, string>

  for (const name of Object.keys(process.env)) {
    if (!(name in values)) delete process.env[name]
  }

  Object.assign(process.env, values)
}
