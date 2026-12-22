import { expect, test } from 'bun:test'

import { comparePaths, paramsOf, pathOf, shapeOf } from '@tsugo/core/manifest/path'

test.each([
  ['index.tsx', '/'],
  ['about.tsx', '/about'],
  ['blog/index.tsx', '/blog'],
  ['blog/[slug].tsx', '/blog/:slug'],
  ['[team]/users/[id]/index.tsx', '/:team/users/:id'],
  ['v1.2/notes.tsx', '/v1.2/notes'],
])('%s is %s', (file, path) => {
  expect(pathOf(file)).toBe(path)
})

test.each(['[...all].tsx', '[a b].tsx', '(group)/a.tsx', 'a b.tsx', '[id.tsx', '[id]/[id].tsx', ':id.tsx'])('%s is refused', file => {
  expect(() => pathOf(file)).toThrow(file)
})

test('fixed names come before parameters', () => {
  const paths = ['/blog/:slug', '/:page', '/blog/new', '/blog', '/']

  expect(paths.sort(comparePaths)).toEqual(['/', '/blog', '/blog/new', '/blog/:slug', '/:page'])
})

test('parameters and shape', () => {
  expect(paramsOf('/:team/users/:id')).toEqual(['team', 'id'])
  expect(shapeOf('/a/:id')).toBe(shapeOf('/a/:slug'))
})
