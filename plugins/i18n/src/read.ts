import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { TsugoError } from '@tsugo/core/errors'
import type { Texts } from '@tsugo/plugins/i18n/types'

const FOLDER = 'config/locales'
const ENDINGS = ['yml', 'yaml', 'json']

/** The end of a key for a number: items_one, items_other, place_ordinal_two. */
const PLURAL = /(_ordinal)?_(zero|one|two|few|many|other)$/

/** Reads config/locales/pt.yml for each language. */
export function readLocales(root: string, languages: string[]): Record<string, Texts> {
  return Object.fromEntries(languages.map(language => [language, readLocale(root, language)]))
}

function readLocale(root: string, language: string): Texts {
  const name = ENDINGS.map(ending => `${FOLDER}/${language}.${ending}`).find(file => existsSync(join(root, file)))

  if (!name) throw new TsugoError(`The config has the language "${language}", but there is no ${FOLDER}/${language}.yml`)

  let value: unknown

  try {
    value = Bun.YAML.parse(readFileSync(join(root, name), 'utf8'))
  } catch (error) {
    throw new TsugoError(`${name} is not valid YAML: ${(error as Error).message}`)
  }

  // An empty file is a language that somebody will translate later.
  return value === null || value === undefined ? {} : textsOf(value, name, [])
}

function textsOf(value: unknown, file: string, path: string[]): Texts {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TsugoError(`${file} must have keys with texts, for example "title: Shop"`)

  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, itemOf(item, file, [...path, key])]))
}

function itemOf(item: unknown, file: string, path: string[]): Texts[string] {
  if (typeof item === 'string') return item

  if (typeof item === 'number') return String(item)

  if (Array.isArray(item) && item.every(one => typeof one === 'string')) return item

  if (typeof item === 'object' && item !== null && !Array.isArray(item)) return textsOf(item, file, path)

  throw new TsugoError(`${file}: "${path.join('.')}" is not a text. If it is one, write it in quotes: ${path.at(-1)}: '${item ?? ''}'`)
}

/** All the keys, for example cart.items. Another language can have more forms of a plural. */
export function keysOf(texts: Texts, before = ''): Set<string> {
  return new Set(Object.entries(texts).flatMap(([key, item]) => (typeof item === 'string' || Array.isArray(item) ? before + key.replace(PLURAL, '') : [...keysOf(item, `${before}${key}.`)])))
}

/** The keys of the first language, as TypeScript. */
export function typesOf(texts: Texts): string {
  const block = (item: Texts[string], indent: string): string => {
    if (typeof item === 'string') return 'string'

    if (Array.isArray(item)) return 'string[]'

    return `{\n${Object.entries(item).map(([key, value]) => `${indent}  ${JSON.stringify(key)}: ${block(value, `${indent}  `)}`).join('\n')}\n${indent}}`
  }

  return `interface Texts ${block(texts, '')}`
}
