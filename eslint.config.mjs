import stylistic from '@stylistic/eslint-plugin'
import react from 'eslint-plugin-react'
import tseslint from 'typescript-eslint'

const blocks = ['if', 'for', 'while', 'do', 'switch', 'try', 'function', 'class', 'export']
const variables = ['const', 'let', 'var']

export default tseslint.config(
  { ignores: ['**/node_modules/', '**/.tsugo/', '**/out/', '**/.tmp/', '**/.tmp-*/'] },

  ...tseslint.configs.recommended,

  {
    files: ['**/*.{ts,tsx,mjs}'],

    plugins: { '@stylistic': stylistic, react },

    rules: {
      '@stylistic/padding-line-between-statements': [
        'warn',
        { blankLine: 'always', prev: '*', next: ['return', ...blocks] },
        { blankLine: 'always', prev: blocks, next: '*' },
        { blankLine: 'always', prev: variables, next: '*' },
        { blankLine: 'any', prev: variables, next: variables },
        { blankLine: 'always', prev: 'import', next: '*' },
        { blankLine: 'any', prev: 'import', next: 'import' },
        { blankLine: 'any', prev: 'singleline-export', next: 'singleline-export' },
      ],

      '@typescript-eslint/triple-slash-reference': ['error', { path: 'always' }],
      'no-restricted-imports': ['error', { patterns: [{ regex: '^\\.\\.?/', message: 'Use @/ in an app, and the name of the package in a package.' }] }],

      'curly': ['warn', 'multi-line'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'no-inline-comments': 'warn',
      'no-var': 'error',
      'prefer-const': 'warn',
      'react/jsx-no-comment-textnodes': 'error',
    },
  },

  // Only a namespace can add types to tsugo from another package.
  { files: ['{packages,plugins}/*/src/**'], rules: { '@typescript-eslint/no-namespace': ['error', { allowDeclarations: true }] } },

  { files: ['**/types.d.ts'], rules: { '@typescript-eslint/no-empty-object-type': 'off' } },

  { files: ['**/cli/**', '**/adapters/server.ts', '**/adapters/log.ts', 'scripts/**'], rules: { 'no-console': 'off' } },
)
