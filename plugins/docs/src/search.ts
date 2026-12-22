import type { ContentPage } from 'tsugo'

import { isBelow } from '@tsugo/docs/paths'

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

/** Finds the sections that have all the words. A word in a title is worth more. */
export function find(index: Entry[], query: string, limit = 8): Result[] {
  const words = plain(query).split(/\s+/).filter(Boolean)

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

/** Without accents and capital letters: "Instalação" is "instalacao". The length stays the same. */
function plain(text: string): string {
  return text.normalize('NFC').replace(/[^\0-\x7f]/g, letter => letter.normalize('NFD')[0]!).toLowerCase()
}
