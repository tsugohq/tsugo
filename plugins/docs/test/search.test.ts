import { expect, test } from 'bun:test'

import type { ContentPage, Section } from '@tsugo/core'

import { docs } from '@tsugo/plugins/docs/index'
import { makeMenu, makeTabs } from '@tsugo/plugins/docs/menu'
import { type Entry, find, makeIndex, markWords } from '@tsugo/plugins/docs/search'

const page = (path: string, title: string, order: number | null = null, sections: Section[] = []): ContentPage => ({ path, title, order, sections, description: '', data: {}, file: null, isEmpty: false, isGuarded: false })

const index: Entry[] = [
  ['/docs/install', 'Instalação', '', 'Como instalar o pacote no computador'],
  ['/docs/install#linux', 'Instalação', 'Linux', 'Use o gerenciador de pacotes'],
  ['/docs/config', 'Config', '', `${'palavra '.repeat(40)}pacote no fim do texto`],
]

test('accents and capital letters do not matter', () => {
  expect(find(index, 'INSTALACAO')[0]!.href).toBe('/docs/install')
  expect(find(index, 'instalação linux')[0]!.href).toBe('/docs/install#linux')
})

test('marks the words, also with accents', () => {
  expect(markWords('A Instalação', 'instalacao inst')).toEqual([{ text: 'A ', isWord: false }, { text: 'Instalação', isWord: true }])
  expect(markWords('one', '')).toEqual([{ text: 'one', isWord: false }])
})

test('all the words must be there', () => {
  expect(find(index, 'pacote linux').map(({ href }) => href)).toEqual(['/docs/install#linux'])
  expect(find(index, 'pacote windows')).toEqual([])
  expect(find(index, '   ')).toEqual([])
})

test('special characters are only text', () => {
  expect(find(index, '.*')).toEqual([])
  expect(find(index, '(')).toEqual([])
})

test('the excerpt shows the word, or the start of the text', () => {
  expect(find(index, 'fim')[0]!.excerpt).toMatch(/^….*pacote no fim do texto$/)
  expect(find(index, 'linux')[0]!.excerpt).toBe('Use o gerenciador de pacotes')
})

test('the index has only the pages of the documentation', () => {
  const sections = [
    { id: '', title: '', depth: 0, text: 'Intro' },
    { id: 'a', title: 'A', depth: 2, text: 'Text' },
  ]

  expect(makeIndex([page('/docs/x', 'X', null, sections), page('/docsy', 'Y', null, sections)], '/docs')).toEqual([
    ['/docs/x', 'X', '', 'Intro'],
    ['/docs/x#a', 'X', 'A', 'Text'],
  ])
})

test('the menu has one group for each folder', () => {
  const menu = makeMenu([page('/docs', 'Start'), page('/docs/a', 'A'), page('/docs/z', 'Last', 1), page('/docs/m', 'Middle', 2), page('/docs/big-ideas/b', 'B'), page('/docs/z/c', 'C'), page('/docs/m/d', 'D'), page('/blog/x', 'X')], '/docs', 'First')

  expect(menu.map(({ title, pages }) => [title, pages.map(({ title }) => title)])).toEqual([
    ['First', ['A']],
    ['Last', ['C']],
    ['Middle', ['D']],
    ['Big ideas', ['B']],
  ])
})

test('the tabs are the first folders', () => {
  const menu = makeMenu([page('/', 'Start'), page('/api', 'API'), page('/api/users/list', 'List'), page('/deep/er/x', 'X')], '/', 'First')

  expect(makeTabs(menu).map(({ folder, title, first, groups }) => [folder, title, first.path, groups[0]!.items.length])).toEqual([
    ['/', 'First', '/', 0],
    ['/api', 'API', '/api', 1],
    ['/deep', 'Deep', '/deep/er/x', 1],
  ])
})

test('a wrong path or name stops', () => {
  expect(() => docs({ template: 'side' as 'sidebar' })).toThrow('docs(): "template" can be sidebar, topbar, and not "side"')
  expect(() => docs({ theme: 'red' as 'navy' })).toThrow('"theme" can be')

  expect(() => docs({ path: 'docs' })).toThrow('"docs" is not a valid path')
})
