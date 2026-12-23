export type Env = Record<string, string | undefined>

export type Manager = {
  name: 'pnpm' | 'npm' | 'yarn' | 'bun'
  version: string
  install: string
  run: (script: string) => string
}

/** The program that started the command installs the packages: "pnpm dlx" gives pnpm, "npx" gives npm, "yarn dlx" gives Yarn. */
export function managerOf(env: Env): Manager {
  const [, name, version] = /^(pnpm|npm|yarn|bun)\/(\S+)/.exec(env.npm_config_user_agent ?? '') ?? []

  if (name === 'npm') return { name, version: version!, install: 'npm install', run: script => `npm run ${script}` }

  if (name === 'yarn') return { name, version: version!, install: 'yarn install', run: script => `yarn ${script}` }

  if (name === 'pnpm') return pnpm(version!)

  // Bun is always here, because it runs this file.
  if (name === 'bun' || !find('pnpm', env)) return { name: 'bun', version: Bun.version, install: 'bun install', run: script => `bun run ${script}` }

  return pnpm(Bun.spawnSync(['pnpm', '--version'], { env }).stdout.toString().trim())
}

const pnpm = (version: string): Manager => ({ name: 'pnpm', version, install: 'pnpm install', run: script => `pnpm ${script}` })

/** Looks for a program in the PATH. */
export const find = (program: string, { PATH = '' }: Env) => Bun.which(program, { PATH })
