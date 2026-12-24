const OWN = '@tsugo/testing/vitest'
const REACT = '@tsugo/testing/react'
const BROWSER = '@tsugo/testing/vitest/browser'

const IMPORT = /\bimport\s*\{([^}]*)\}\s*from\s*(['"])@tsugo\/testing\/vitest\2/g

/**
 * Changes the imports of a test file, and keeps the number of its lines.
 * - Vitest moves vi.mock() above the imports only if "vi" comes from "vitest".
 * - React and Testing Library look for a browser when they load, so it must be there before them.
 */
export function changeImports(code: string): string | undefined {
  if (!code.includes(OWN) && !code.includes(REACT)) return undefined

  const text = code.replace(IMPORT, (_, list: string) => {
    const names = list.split(',').map(name => name.trim()).filter(Boolean)
    const own = names.filter(name => /^(tsugo\b|type Visitor\b)/.test(name))
    const others = names.filter(name => !own.includes(name))
    const lines = '\n'.repeat(list.split('\n').length - 1)

    return [own.length && `import { ${own.join(', ')} } from '${OWN}'`, `import { ${others.join(', ')} } from 'vitest'`].filter(Boolean).join('; ') + lines
  })

  return new RegExp(`from\\s*['"]${REACT}['"]`).test(text) ? `import '${BROWSER}'; ${text}` : text
}
