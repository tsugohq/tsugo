import { expect, test } from 'bun:test'

import type { ContentPage, Section } from 'tsugo'

import { docs } from '@tsugo/docs/index'
import { makeMenu } from '@tsugo/docs/menu'
import { type Entry, find, makeIndex } from '@tsugo/docs/search'

const page = (path: string, title: string, order: number | null = null, sections: Section[] = []): ContentPage => ({ path, title, order, sections, description: '', data: {} })

const index: Entry[] = [
  ['/docs/install', 'Instalação', '', 'Como instalar o pacote no computador'],
  ['/docs/install#linux', 'Instalação', 'Linux', 'Use o gerenciador de pacotes'],
  ['/docs/config', 'Config', '', `${'palavra '.repeat(40)}pacote no fim do texto`],
]

test('accents and capital letters do not matter', () => {
  expect(find(index, 'INSTALACAO')[0]!.href).toBe('/docs/install')
  expect(find(index, 'instalação linux')[0]!.href).toBe('/docs/install#linux')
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
  const menu = makeMenu([page('/docs', 'Start'), page('/docs/a', 'A'), page('/docs/z', 'Last', 1), page('/docs/m', 'Middle', 2), page('/docs/big-ideas/b', 'B'), page('/docs/z/c', 'C'), page('/docs/m/d', 'D'), page('/blog/x', 'X')], '/docs')

  expect(menu.map(({ title, pages }) => [title, pages.map(({ title }) => title)])).toEqual([
    ['', ['Start', 'A']],
    ['Last', ['C']],
    ['Middle', ['D']],
    ['Big ideas', ['B']],
  ])
})

test('a wrong path stops', () => {
  expect(() => docs({ path: 'docs' })).toThrow('"docs" is not a valid path')
})
