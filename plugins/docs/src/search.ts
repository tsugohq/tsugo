import type { ContentPage } from '@tsugo/core'

import { isBelow } from '@tsugo/plugins/docs/paths'

/** The event of the window that opens the search. */
export const OPEN_SEARCH = 'docs:search'

/** One entry for each section: address, title of the page, heading, text. */
export type Entry = [href: string, page: string, heading: string, text: string]

export type Result = { href: string; page: string; heading: string; excerpt: string }

export function makeIndex(content: ContentPage[], root: string): Entry[] {
  return content
    .filter(({ path }) => isBelow(path, root))
    .flatMap(({ path, title, description, sections }) =>
      sections.map(({ id, title: heading, text, depth }): Entry => {
        const isStart = depth <= 1

        return [isStart || !id ? path : `${path}#${id}`, title, isStart ? '' : heading, depth === 0 ? `${description} ${text}`.trim() : text]
      }),
    )
    .filter(([, , heading, text], i, all) => heading || text || all[i - 1]?.[1] !== all[i]![1])
}

/** Only the entries of one folder. A page of another folder in the list is not part of "/docs". */
export function inFolder(index: Entry[], folder: string, folders: string[]): Entry[] {
  const others = folders.filter(other => other !== folder && isBelow(other, folder))

  return index.filter(([href]) => {
    const path = href.split('#')[0]!

    return isBelow(path, folder) && !others.some(other => isBelow(path, other))
  })
}

/** Cuts a text where it has the words of the query, to show them in another color. */
export function markWords(text: string, query: string): Array<{ text: string; isWord: boolean }> {
  const whole = text.normalize('NFC')
  const words = wordsOf(query).sort((a, b) => b.length - a.length)
  const simple = plain(whole)
  const parts: Array<{ text: string; isWord: boolean }> = []

  let start = 0

  for (let at = 0; at < whole.length;) {
    const word = words.find(word => simple.startsWith(word, at))

    if (!word) {
      at++
      continue
    }

    if (at > start) parts.push({ text: whole.slice(start, at), isWord: false })

    parts.push({ text: whole.slice(at, at + word.length), isWord: true })
    at += word.length
    start = at
  }

  if (start < whole.length) parts.push({ text: whole.slice(start), isWord: false })

  return parts
}

/** Finds the sections that have all the words. A word in a title is worth more. */
export function find(index: Entry[], query: string, limit = 8): Result[] {
  const words = wordsOf(query)

  if (!words.length) return []

  return index
    .map(entry => ({ entry, score: scoreOf(entry, words) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ entry: [href, page, heading, text] }) => ({ href, page, heading, excerpt: excerptOf(text, words) }))
}

function scoreOf([, page, heading, text]: Entry, words: string[]): number {
  const fields: Array<[string, number]> = [[plain(heading), 6], [plain(page), 4], [plain(text), 1]]
  let total = 0

  for (const word of words) {
    let best = 0

    for (const [field, weight] of fields) {
      const at = field.indexOf(word)

      if (at < 0) continue

      const startsWord = at === 0 || /\W/.test(field[at - 1]!)

      best += startsWord ? weight * 2 : weight
    }

    if (!best) return 0

    total += best
  }

  // The start of a page comes before its sections when the two are equal.
  return heading ? total : total + 1
}

function excerptOf(text: string, words: string[]): string {
  const simple = plain(text)
  const places = words.map(word => simple.indexOf(word)).filter(i => i >= 0)
  const at = places.length ? Math.min(...places) - 40 : 0
  const start = at > 0 ? text.indexOf(' ', at) + 1 : 0
  const part = text.slice(start, start + 120)

  return `${start ? '…' : ''}${part}${start + 120 < text.length ? '…' : ''}`
}

export function wordsOf(query: string): string[] {
  return plain(query).split(/\s+/).filter(Boolean)
}

/** Without accents and capital letters: "Instalação" is "instalacao". The length stays the same. */
export function plain(text: string): string {
  return text.normalize('NFC').replace(/[^\0-\x7f]/g, letter => letter.normalize('NFD')[0]!).toLowerCase()
}
