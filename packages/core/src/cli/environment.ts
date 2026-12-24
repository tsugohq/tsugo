import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

type Environment = Record<string, string | undefined>

/**
 * The environment without the values that Bun read from the .env files when it started.
 * Bun does not say where a value comes from, so a value that is equal to the one of a file is from the file.
 * A process in another mode then reads its own files, for example .env.production.
 */
export function withoutFiles(env: Environment, root: string): Environment {
  const mode = env.NODE_ENV ?? 'development'
  const result = { ...env }

  for (const file of ['.env', `.env.${mode}`, '.env.local', `.env.${mode}.local`]) {
    const path = join(root, file)

    if (!existsSync(path)) continue

    for (const [name, value] of Object.entries(parseEnv(readFileSync(path, 'utf8')))) {
      if (env[name] === expand(value ?? '', env)) delete result[name]
    }
  }

  return result
}

/** Bun puts the other values in the text: URL=http://${HOST}/a. */
const expand = (text: string, env: Environment) => text.replace(/\$(?:\{(\w+)\}|(\w+))/g, (_, long, short) => env[long ?? short] ?? '')
