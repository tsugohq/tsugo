/** The versions in a new app. A test compares them with the versions that tsugo itself uses. */
export const VERSIONS = {
  'react': '^19.3.1',
  'react-dom': '^19.3.1',
  'zod': '^4.6.7',
  'tailwindcss': '^4.3.5',
  '@tailwindcss/node': '^4.3.5',
  '@tailwindcss/oxide': '^4.3.5',
  'typescript': '^7.1.2',
  'vite': '^8.4.5',
  'vitest': '^5.1.2',
  'happy-dom': '^21.0.4',
  '@testing-library/react': '^16.3.3',
  '@testing-library/dom': '^10.4.1',
  '@types/react': '^19.3.4',
  '@types/react-dom': '^19.3.0',
}

type Name = keyof typeof VERSIONS

export const pick = (...names: Name[]) => Object.fromEntries(names.map(name => [name, VERSIONS[name]]))
