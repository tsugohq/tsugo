/** The versions in a new app. A test compares them with the versions that tsugo itself uses. */
export const VERSIONS = {
  'react': '^19.3.1',
  'react-dom': '^19.3.1',
  'zod': '^4.6.7',
  'tailwindcss': '^4.3.5',
  'typescript': '^7.1.2',
  '@types/react': '^19.3.4',
  '@types/react-dom': '^19.3.0',
}

type Name = keyof typeof VERSIONS

export const pick = (...names: Name[]) => Object.fromEntries(names.map(name => [name, VERSIONS[name]]))
