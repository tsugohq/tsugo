import { TsugoError } from '@tsugo/core/errors'

const load = () => Promise.all([import('@tailwindcss/node'), import('@tailwindcss/oxide')])

/** The app installs Tailwind, so an app that does not use it does not download it. */
export async function readLibrary(read = load) {
  try {
    const [{ compile }, { Scanner }] = await read()

    return { compile, Scanner }
  } catch (error) {
    throw new TsugoError(`tailwind() needs three packages in the app: tailwindcss, @tailwindcss/node and @tailwindcss/oxide. Add them, for example: pnpm add -D tailwindcss @tailwindcss/node @tailwindcss/oxide\n\n${error instanceof Error ? error.message : error}`)
  }
}
