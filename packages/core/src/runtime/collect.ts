import { createContext } from 'react'

/** What the islands of a page give to the page, because their HTML is made in a separate render. */
export type Collected = {
  /** The tags for <head>: title, meta and link. */
  head: Set<string>

  /** The scripts of the islands inside the children of an island. The outer island writes them. */
  scripts?: Set<string>
}

export const CollectedContext = createContext<Collected>({ head: new Set() })

/** React writes these tags before the other HTML. A stylesheet stays, because the browser must wait for it there. */
const HEAD_TAGS = /^(?:<title[^>]*>[^<]*<\/title>|<meta (?![^>]*itemprop=)[^>]*>|<link (?![^>]*rel="stylesheet")[^>]*>)+/i

/** Takes the tags for <head> out of the HTML of an island. */
export function takeHead(html: string, { head }: Collected): string {
  const [tags = ''] = HEAD_TAGS.exec(html) ?? []

  if (tags) head.add(tags)

  return html.slice(tags.length)
}
